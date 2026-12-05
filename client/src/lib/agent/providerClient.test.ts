import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviderLLM, listModels, resetPromptModeCache, testConnection } from './providerClient';
import { LLMError } from './llm';
import type { ChatMessage, ToolDef } from './types';

const tools: ToolDef[] = [{ type: 'function', function: { name: 'auto_layout', description: 'Tidy the map', parameters: { type: 'object', properties: {} } } }];
const msgs: ChatMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'tidy up' }];
const json = (data: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: h });
const proxyOk = (tool = true) => json({ content: tool ? null : 'OK', tool_calls: tool ? [{ id: 't1', type: 'function', function: { name: 'auto_layout', arguments: '{}' } }] : undefined });
const call = (f: ReturnType<typeof vi.fn>, i = 0) => f.mock.calls[i] as unknown as [string, RequestInit];

beforeEach(() => resetPromptModeCache());

describe('createProviderLLM: routing', () => {
  it('cloud providers go through /api/agent/chat with the key in X-API-Key and the provider in the body', async () => {
    const f = vi.fn(async () => proxyOk());
    const r = await createProviderLLM({ provider: 'openai', key: 'sk-1', model: 'gpt-4.1', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools });
    const [url, init] = call(f);
    expect(url).toBe('/api/agent/chat');
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('sk-1');
    expect(JSON.parse(init.body as string)).toMatchObject({ provider: 'openai', model: 'gpt-4.1', tool_choice: 'auto', tools: [{ function: { name: 'auto_layout' } }] });
    expect(r.tool_calls![0]!.function.name).toBe('auto_layout');
  });

  it('sends no key header when only a server key exists', async () => {
    const f = vi.fn(async () => proxyOk());
    await createProviderLLM({ provider: 'xai', model: 'grok-4.7', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools });
    expect((call(f)[1].headers as Record<string, string>)['X-API-Key']).toBeUndefined();
  });

  it('falls back to the provider default model', async () => {
    const f = vi.fn(async () => proxyOk());
    await createProviderLLM({ provider: 'anthropic', key: 'k', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools });
    expect(JSON.parse(call(f)[1].body as string).model).toBe('claude-sonnet-4-5');
  });

  it('Ollama is called directly on localhost, never through the proxy', async () => {
    const f = vi.fn(async () => json({ choices: [{ message: { content: 'hello' } }] }));
    const r = await createProviderLLM({ provider: 'ollama', model: 'llama3.1', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools: [] });
    const [url, init] = call(f);
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(r.content).toBe('hello');
  });

  it('a custom URL on localhost is direct; a public custom URL goes through the proxy', async () => {
    const f1 = vi.fn(async () => json({ choices: [{ message: { content: 'a' } }] }));
    await createProviderLLM({ provider: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm', fetchImpl: f1 as unknown as typeof fetch })({ messages: msgs, tools: [] });
    expect(call(f1)[0]).toBe('http://127.0.0.1:8000/v1/chat/completions');
    const f2 = vi.fn(async () => proxyOk(false));
    await createProviderLLM({ provider: 'custom', baseUrl: 'https://llm.example.com/v1', model: 'm', key: 'k', fetchImpl: f2 as unknown as typeof fetch })({ messages: msgs, tools: [] });
    expect(call(f2)[0]).toBe('/api/agent/chat');
    expect(JSON.parse(call(f2)[1].body as string).baseUrl).toBe('https://llm.example.com/v1');
  });

  it('refuses an unsafe direct URL before any request', async () => {
    const f = vi.fn();
    await expect(createProviderLLM({ provider: 'ollama', baseUrl: 'http://192.168.1.9:11434/v1', model: 'm', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools: [] }))
      .rejects.toMatchObject({ status: 400 });
    expect(f).not.toHaveBeenCalled();
  });

  it('explains an unreachable local server', async () => {
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(createProviderLLM({ provider: 'lmstudio', model: 'm', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools: [] }))
      .rejects.toMatchObject({ code: 'network', message: expect.stringContaining('LM Studio') });
  });
});

describe('createProviderLLM: errors and backoff', () => {
  it('maps 401 to an LLMError(401) so the Fix key state shows', async () => {
    const f = vi.fn(async () => json({ error: { message: 'bad key', code: 'auth', status: 401 } }, 401));
    await expect(createProviderLLM({ provider: 'openai', key: 'x', fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools })).rejects.toMatchObject({ status: 401, code: 'auth', message: 'bad key' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries 429 with backoff (honouring Retry-After) and then succeeds', async () => {
    const sleeps: number[] = [];
    let n = 0;
    const f = vi.fn(async () => (++n < 3 ? json({ error: { message: 'slow', code: 'rate_limit', status: 429, retryAfter: 2 } }, 429) : proxyOk()));
    const r = await createProviderLLM({ provider: 'openai', key: 'k', fetchImpl: f as unknown as typeof fetch, sleep: async (ms) => { sleeps.push(ms); } })({ messages: msgs, tools });
    expect(r.tool_calls).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([2000, 2000]);
  });

  it('uses exponential backoff without Retry-After and gives up after the retry budget', async () => {
    const sleeps: number[] = [];
    const f = vi.fn(async () => json({ error: { message: 'slow', code: 'rate_limit', status: 429 } }, 429));
    await expect(createProviderLLM({ provider: 'openai', key: 'k', fetchImpl: f as unknown as typeof fetch, sleep: async (ms) => { sleeps.push(ms); } })({ messages: msgs, tools }))
      .rejects.toMatchObject({ status: 429 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(2000);
  });

  it('does not retry other errors', async () => {
    const f = vi.fn(async () => json({ error: { message: 'nope', code: 'bad_request', status: 400 } }, 400));
    await expect(createProviderLLM({ provider: 'openai', key: 'k', fetchImpl: f as unknown as typeof fetch, sleep: async () => {} })({ messages: msgs, tools })).rejects.toBeInstanceOf(LLMError);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('createProviderLLM: prompt mode', () => {
  const envelope = (content: string) => json({ content });

  it('switches to prompt mode when the model reports no tool support, then remembers it', async () => {
    const bodies: Record<string, unknown>[] = [];
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string); bodies.push(b);
      return b.tools ? json({ error: { message: 'does not support tools', code: 'tools_unsupported', status: 400 } }, 400)
        : envelope(JSON.stringify({ content: '', tool_calls: [{ name: 'auto_layout', arguments: '{}' }] }));
    });
    const llm = createProviderLLM({ provider: 'custom', baseUrl: 'https://llm.example.com/v1', model: 'tiny', key: 'k', fetchImpl: f as unknown as typeof fetch });
    const r = await llm({ messages: msgs, tools });
    expect(r.tool_calls![0]!.function.name).toBe('auto_layout');
    expect(bodies[0]!.tools).toBeDefined();
    expect(bodies[1]!.tools).toBeUndefined();
    expect(bodies[1]!.schema).toMatchObject({ schema: { type: 'object', required: ['content', 'tool_calls'] } });
    await llm({ messages: msgs, tools });
    expect(f).toHaveBeenCalledTimes(3); // the second turn went straight to prompt mode
  });

  it('promptMode: true never sends native tools', async () => {
    const f = vi.fn(async () => envelope('{"content":"done","tool_calls":[]}'));
    const r = await createProviderLLM({ provider: 'openai', key: 'k', promptMode: true, fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools });
    expect(r).toEqual({ content: 'done', tool_calls: undefined });
    expect(JSON.parse(call(f)[1].body as string).tools).toBeUndefined();
  });

  it('repairs once, then fails with invalid_output (422)', async () => {
    const f = vi.fn(async () => envelope('sure, I will tidy that'));
    await expect(createProviderLLM({ provider: 'openai', key: 'k', promptMode: true, fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools }))
      .rejects.toMatchObject({ status: 422, code: 'invalid_output' });
    expect(f).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(call(f, 1)[1].body as string);
    expect(retry.messages.at(-1).content).toContain('not valid');
  });

  it('accepts the repaired answer on the retry', async () => {
    let n = 0;
    const f = vi.fn(async () => envelope(++n === 1 ? 'oops' : '```json\n{"content":"","tool_calls":[{"name":"auto_layout","arguments":{}}]}\n```'));
    const r = await createProviderLLM({ provider: 'openai', key: 'k', promptMode: true, fetchImpl: f as unknown as typeof fetch })({ messages: msgs, tools });
    expect(r.tool_calls![0]!.function).toEqual({ name: 'auto_layout', arguments: '{}' });
  });
});

describe('listModels / testConnection', () => {
  it('lists models via /api/agent/models with the key header', async () => {
    const f = vi.fn(async () => json({ models: ['a', 'b'] }));
    expect(await listModels({ provider: 'openai', key: 'k', fetchImpl: f as unknown as typeof fetch })).toEqual(['a', 'b']);
    const [url, init] = call(f);
    expect(url).toBe('/api/agent/models');
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('k');
    expect(JSON.parse(init.body as string).provider).toBe('openai');
  });
  it('lists Ollama models straight from localhost', async () => {
    const f = vi.fn(async () => json({ data: [{ id: 'llama3.1:8b' }, { id: 'qwen2.5' }] }));
    expect(await listModels({ provider: 'ollama', fetchImpl: f as unknown as typeof fetch })).toEqual(['llama3.1:8b', 'qwen2.5']);
    expect(call(f)[0]).toBe('http://localhost:11434/v1/models');
  });
  it('surfaces a rejected key on /models', async () => {
    const f = vi.fn(async () => json({ error: { message: 'no', code: 'auth', status: 401 } }, 401));
    await expect(listModels({ provider: 'openai', key: 'bad', fetchImpl: f as unknown as typeof fetch })).rejects.toMatchObject({ status: 401 });
  });
  it('testConnection returns latency and model, and throws normalised errors', async () => {
    const f = vi.fn(async () => proxyOk(false));
    const r = await testConnection({ provider: 'groq', key: 'k', fetchImpl: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, model: 'llama-3.3-70b-versatile', reply: 'OK' });
    const bad = vi.fn(async () => json({ error: { message: 'bad key', code: 'auth', status: 401 } }, 401));
    await expect(testConnection({ provider: 'groq', key: 'k', fetchImpl: bad as unknown as typeof fetch })).rejects.toMatchObject({ status: 401 });
  });
});
