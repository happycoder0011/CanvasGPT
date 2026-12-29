import { describe, expect, it, vi } from 'vitest';
import { handleAgent, serverKeyFor, serverKeyStatus, type ProxyEnv } from './proxy';

const headers = (h: Record<string, string> = {}) => ({ get: (n: string) => h[n] ?? h[n.toLowerCase()] ?? null });
const msgs = [{ role: 'user', content: 'hi' }];
const okOpenAI = () => new Response(JSON.stringify({ choices: [{ message: { content: 'hello', tool_calls: [{ id: 't', type: 'function', function: { name: 'auto_layout', arguments: '{}' } }] } }] }), { status: 200 });

function run(over: Partial<Parameters<typeof handleAgent>[0]> & { body?: unknown }, fetchImpl: typeof fetch = vi.fn(async () => okOpenAI()) as unknown as typeof fetch) {
  return handleAgent({ action: 'chat', headers: headers(), env: {}, fetchImpl, ...over } as Parameters<typeof handleAgent>[0]);
}
const chat = (extra: Record<string, unknown> = {}) => ({ provider: 'openai', model: 'gpt-4.1', messages: msgs, ...extra });

describe('proxy: forwarding keys', () => {
  it('forwards the per-request key upstream, normalises the answer, and never echoes the key', async () => {
    const f = vi.fn(async () => okOpenAI());
    const out = await run({ body: chat(), headers: headers({ 'X-API-Key': 'sk-secret-123456' }) }, f as unknown as typeof fetch);
    expect(out.status).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret-123456');
    expect(init.redirect).toBe('manual');
    expect(out.body).toMatchObject({ content: 'hello', provider: 'openai', model: 'gpt-4.1', tool_calls: [{ function: { name: 'auto_layout' } }] });
    expect(JSON.stringify(out)).not.toContain('sk-secret');
  });

  it('uses the right wire format per provider (Anthropic, Gemini)', async () => {
    const fa = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'yo' }] })));
    const a = await run({ body: chat({ provider: 'anthropic', model: 'claude-sonnet-4-5' }), headers: headers({ 'X-API-Key': 'k-ant' }) }, fa as unknown as typeof fetch);
    expect(a.body).toMatchObject({ content: 'yo' });
    expect((fa.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe('https://api.anthropic.com/v1/messages');
    const fg = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hey' }] } }] })));
    const g = await run({ body: chat({ provider: 'gemini', model: 'gemini-2.5-flash' }), headers: headers({ 'X-API-Key': 'k-gem' }) }, fg as unknown as typeof fetch);
    expect(g.body).toMatchObject({ content: 'hey' });
    expect((fg.mock.calls[0] as unknown as [string, RequestInit])[0]).toContain('gemini-2.5-flash:generateContent');
  });

  it('falls back to server env keys, and a browser key wins over env', async () => {
    const f = vi.fn(async () => okOpenAI());
    const env: ProxyEnv = { OPENAI_API_KEY: 'env-key-openai' };
    await run({ body: chat(), env }, f as unknown as typeof fetch);
    expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>).Authorization).toBe('Bearer env-key-openai');
    await run({ body: chat(), env, headers: headers({ 'X-API-Key': 'browser-key' }) }, f as unknown as typeof fetch);
    expect(((f.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>).Authorization).toBe('Bearer browser-key');
  });

  it('defaults to xAI when no provider is sent (older clients)', async () => {
    const f = vi.fn(async () => okOpenAI());
    await run({ body: { model: 'grok-4.7', messages: msgs }, headers: headers({ 'X-API-Key': 'xk' }) }, f as unknown as typeof fetch);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('https://api.x.ai/v1/chat/completions');
  });

  it('returns 401 (auth) without calling upstream when no key exists', async () => {
    const f = vi.fn(async () => okOpenAI());
    const out = await run({ body: chat() }, f as unknown as typeof fetch);
    expect(out.status).toBe(401);
    expect(out.body).toMatchObject({ error: { code: 'auth', provider: 'openai' } });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('proxy: server env fallbacks and status', () => {
  it('reports booleans for XAI, OPENAI, ANTHROPIC and GEMINI only', () => {
    expect(serverKeyStatus({ XAI_API_KEY: 'a', OPENAI_API_KEY: ' ' })).toEqual({ xai: true, openai: false, anthropic: false, gemini: false });
  });
  it('hands out shared Gemini when the key is set, unless AGENT_ALLOW_SHARED_GEMINI denies it', () => {
    expect(serverKeyFor('gemini', { GEMINI_API_KEY: 'g' })).toBe('g');
    expect(serverKeyFor('gemini', { GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: '1' })).toBe('g');
    expect(serverKeyFor('gemini', { GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: '0' })).toBeUndefined();
    expect(serverKeyFor('gemini', { GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: 'false' })).toBeUndefined();
  });
  it('status needs no body and never contains key material', async () => {
    const out = await handleAgent({ action: 'status', headers: headers(), env: { XAI_API_KEY: 'sekrit-value' } });
    expect(out.status).toBe(200);
    expect(JSON.stringify(out.body)).not.toContain('sekrit');
    expect(out.body).toEqual({ providers: { xai: true, openai: false, anthropic: false, gemini: false } });
  });
});

describe('proxy: SSRF and allowlist', () => {
  const blocked = [
    'http://api.example.com/v1', 'https://169.254.169.254/latest', 'https://localhost:8080/v1', 'https://127.0.0.1/v1',
    'https://10.0.0.1/v1', 'https://192.168.1.5', 'https://[::1]/v1', 'https://2130706433/v1', 'https://metadata.google.internal',
    'https://user:pw@api.example.com/v1', '', 'ftp://x.example.com',
  ];
  for (const baseUrl of blocked) {
    it(`custom provider refuses ${JSON.stringify(baseUrl)} without any outbound call`, async () => {
      const f = vi.fn(async () => okOpenAI());
      const out = await run({ body: { provider: 'custom', baseUrl, model: 'm', messages: msgs } }, f as unknown as typeof fetch);
      expect(out.status).toBe(400);
      expect(f).not.toHaveBeenCalled();
    });
  }

  it('accepts a public https custom URL', async () => {
    const f = vi.fn(async () => okOpenAI());
    const out = await run({ body: { provider: 'custom', baseUrl: 'https://llm.example.com/v1', model: 'my-model', messages: msgs }, headers: headers({ 'X-API-Key': 'k' }) }, f as unknown as typeof fetch);
    expect(out.status).toBe(200);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('https://llm.example.com/v1/chat/completions');
  });

  it('ignores a client-supplied baseUrl for known providers (fixed allowlisted host)', async () => {
    const f = vi.fn(async () => okOpenAI());
    await run({ body: chat({ baseUrl: 'https://evil.example.com/v1' }), headers: headers({ 'X-API-Key': 'k' }) }, f as unknown as typeof fetch);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('refuses local providers (they are browser-direct) and unknown providers', async () => {
    const f = vi.fn(async () => okOpenAI());
    expect((await run({ body: chat({ provider: 'ollama' }) }, f as unknown as typeof fetch)).status).toBe(400);
    expect((await run({ body: chat({ provider: 'lmstudio' }) }, f as unknown as typeof fetch)).status).toBe(400);
    expect((await run({ body: chat({ provider: 'evil' }) }, f as unknown as typeof fetch)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('does not follow redirects (a 302 to an internal host is an error)', async () => {
    const f = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } }));
    const out = await run({ body: chat(), headers: headers({ 'X-API-Key': 'k' }) }, f as unknown as typeof fetch);
    expect(out.status).toBe(502);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('rejects header-injection keys, bad models, bad messages, oversize bodies and non-JSON bodies', async () => {
    const f = vi.fn(async () => okOpenAI());
    const F = f as unknown as typeof fetch;
    expect((await run({ body: chat(), headers: headers({ 'X-API-Key': 'a\r\nHost: evil' }) }, F)).status).toBe(400);
    expect((await run({ body: chat({ model: '../../etc' }), headers: headers({ 'X-API-Key': 'k' }) }, F)).status).toBe(400);
    expect((await run({ body: chat({ model: 'a b' }), headers: headers({ 'X-API-Key': 'k' }) }, F)).status).toBe(400);
    expect((await run({ body: chat({ messages: [] }), headers: headers({ 'X-API-Key': 'k' }) }, F)).status).toBe(400);
    expect((await run({ body: chat({ tools: new Array(65).fill({}) }), headers: headers({ 'X-API-Key': 'k' }) }, F)).status).toBe(400);
    expect((await run({ body: chat({ messages: [{ role: 'user', content: 'x'.repeat(2_100_000) }] }), headers: headers({ 'X-API-Key': 'k' }) }, F)).status).toBe(413);
    expect((await run({ body: null }, F)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('proxy: error normalisation', () => {
  const upstream = (status: number, json: unknown, h: Record<string, string> = {}) => vi.fn(async () => new Response(JSON.stringify(json), { status, headers: h })) as unknown as typeof fetch;
  const withKey = { 'X-API-Key': 'sk-leaky-key-999' };

  it('401 from the provider → 401 auth (feeds Fix key), with the key scrubbed from the message', async () => {
    const out = await run({ body: chat(), headers: headers(withKey) }, upstream(401, { error: { message: 'Incorrect API key provided: sk-leaky-key-999.' } }));
    expect(out.status).toBe(401);
    expect(out.body).toMatchObject({ error: { code: 'auth', status: 401 } });
    expect(JSON.stringify(out.body)).not.toContain('sk-leaky-key-999');
  });
  it('429 → 429 with retryAfter', async () => {
    const out = await run({ body: chat(), headers: headers(withKey) }, upstream(429, { error: { message: 'slow down' } }, { 'retry-after': '3' }));
    expect(out).toMatchObject({ status: 429, body: { error: { code: 'rate_limit', retryAfter: 3 } } });
  });
  it('Gemini "API key not valid" (HTTP 400) → 401', async () => {
    const out = await run({ body: chat({ provider: 'gemini', model: 'gemini-2.5-flash' }), headers: headers(withKey) }, upstream(400, { error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }));
    expect(out.status).toBe(401);
  });
  it('tools unsupported is a distinct code so the client can switch to prompt mode', async () => {
    const out = await run({ body: chat(), headers: headers(withKey) }, upstream(400, { error: { message: 'This model does not support tools' } }));
    expect(out.body).toMatchObject({ error: { code: 'tools_unsupported' } });
  });
  it('network failures and timeouts', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect((await run({ body: chat(), headers: headers(withKey) }, down)).status).toBe(502);
    const hang = vi.fn((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch;
    expect((await run({ body: chat(), headers: headers(withKey), timeoutMs: 20 }, hang)).status).toBe(504);
  });
  it('non-JSON upstream bodies are a 502', async () => {
    const html = vi.fn(async () => new Response('<html>oops</html>', { status: 200 })) as unknown as typeof fetch;
    expect((await run({ body: chat(), headers: headers(withKey) }, html)).status).toBe(502);
  });
});

describe('proxy: model listing', () => {
  it('lists models through the proxy using the per-request key', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4.1' }] })));
    const out = await handleAgent({ action: 'models', headers: headers({ 'X-API-Key': 'k' }), body: { provider: 'openai' }, env: {}, fetchImpl: f as unknown as typeof fetch });
    expect(out).toEqual({ status: 200, body: { models: ['gpt-4.1', 'gpt-4o'] } });
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe('https://api.openai.com/v1/models');
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe('GET');
  });
  it('applies the same SSRF rules to the custom provider', async () => {
    const f = vi.fn();
    const out = await handleAgent({ action: 'models', headers: headers(), body: { provider: 'custom', baseUrl: 'https://10.0.0.1/v1' }, env: {}, fetchImpl: f as unknown as typeof fetch });
    expect(out.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('maps a bad key on /models to 401', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'invalid' } }), { status: 401 }));
    const out = await handleAgent({ action: 'models', headers: headers({ 'X-API-Key': 'bad' }), body: { provider: 'anthropic' }, env: {}, fetchImpl: f as unknown as typeof fetch });
    expect(out.status).toBe(401);
  });
});
