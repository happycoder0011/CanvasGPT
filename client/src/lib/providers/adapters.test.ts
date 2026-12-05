import { describe, expect, it } from 'vitest';
import {
  buildChatRequest, buildModelsRequest, geminiSchema, mapError, parseChatResponse, parseChatResponseFor, parseModelsResponse,
  ProviderError, type ChatRequest,
} from './adapters';
import { PROVIDERS, getProvider, type ProviderId } from './registry';
import type { ChatMessage, ToolDef } from '../agent/types';

const tools: ToolDef[] = [{
  type: 'function',
  function: {
    name: 'create_block', description: 'Create a note',
    parameters: { type: 'object', properties: { content: { type: 'string' }, kind: { type: 'string', enum: ['idea', 'quote'] } }, required: ['content'], additionalProperties: false },
  },
}, { type: 'function', function: { name: 'auto_layout', description: 'Tidy', parameters: { type: 'object', properties: {} } } }];

const convo: ChatMessage[] = [
  { role: 'system', content: 'You are a note agent.' },
  { role: 'user', content: 'Habits compound.' },
  { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'create_block', arguments: '{"content":"Habits compound"}' } }] },
  { role: 'tool', tool_call_id: 'c1', content: '{"ok":true,"id":"abc123"}' },
];

const base = (provider: ProviderId, extra: Partial<ChatRequest> = {}): ChatRequest => ({ provider, model: getProvider(provider).defaultModel || 'm', messages: convo, tools, temperature: 0.2, ...extra });
const body = (u: { body?: string }) => JSON.parse(u.body ?? '{}');

describe('OpenAI-compatible adapter (OpenAI, xAI, Groq, OpenRouter, Mistral, DeepSeek, Ollama, LM Studio, Custom)', () => {
  const urls: Record<string, string> = {
    xai: 'https://api.x.ai/v1/chat/completions',
    openai: 'https://api.openai.com/v1/chat/completions',
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
    mistral: 'https://api.mistral.ai/v1/chat/completions',
    deepseek: 'https://api.deepseek.com/v1/chat/completions',
    ollama: 'http://localhost:11434/v1/chat/completions',
    lmstudio: 'http://localhost:1234/v1/chat/completions',
  };
  for (const [id, url] of Object.entries(urls)) {
    it(`${id}: posts tools to ${url} with a bearer key`, () => {
      const up = buildChatRequest(base(id as ProviderId), 'k-123');
      expect(up.method).toBe('POST');
      expect(up.url).toBe(url);
      expect(up.headers.Authorization).toBe('Bearer k-123');
      const b = body(up);
      expect(b.model).toBeTruthy();
      expect(b.tools).toHaveLength(2);
      expect(b.tool_choice).toBe('auto');
      expect(b.messages).toHaveLength(4);
      expect(b.stream).toBe(false);
    });
  }

  it('custom: uses the supplied base URL (trailing slash trimmed) and omits Authorization without a key', () => {
    const up = buildChatRequest(base('custom', { baseUrl: 'https://llm.example.com/v1/', model: 'my-model' }), undefined);
    expect(up.url).toBe('https://llm.example.com/v1/chat/completions');
    expect(up.headers.Authorization).toBeUndefined();
  });

  it('openrouter adds an app title header', () => {
    expect(buildChatRequest(base('openrouter'), 'k').headers['X-Title']).toBe('CanvasGPT');
  });

  it('omits temperature for OpenAI reasoning models but keeps it for others', () => {
    expect(body(buildChatRequest(base('openai', { model: 'gpt-5' }), 'k')).temperature).toBeUndefined();
    expect(body(buildChatRequest(base('openai', { model: 'o3-mini' }), 'k')).temperature).toBeUndefined();
    expect(body(buildChatRequest(base('openai', { model: 'gpt-4.1' }), 'k')).temperature).toBe(0.2);
  });

  it('structured output: json_schema where supported, json_object + prompt for DeepSeek/Groq, prompt-only for custom', () => {
    const schema = { name: 'step', schema: { type: 'object', properties: { a: { type: 'string' } } } };
    const msgs: ChatMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }];
    const oa = body(buildChatRequest({ ...base('openai'), messages: msgs, tools: undefined, schema }, 'k'));
    expect(oa.response_format).toMatchObject({ type: 'json_schema', json_schema: { name: 'step', schema: schema.schema } });
    expect(oa.tools).toBeUndefined();
    const ds = body(buildChatRequest({ ...base('deepseek'), messages: msgs, tools: undefined, schema }, 'k'));
    expect(ds.response_format).toEqual({ type: 'json_object' });
    expect(ds.messages[0].content).toContain('JSON Schema');
    const cu = body(buildChatRequest({ ...base('custom', { baseUrl: 'https://x.example.com/v1' }), messages: msgs, tools: undefined, schema }, undefined));
    expect(cu.response_format).toBeUndefined();
    expect(cu.messages[0].content).toContain('JSON Schema');
  });

  it('parses tool calls, array content, missing ids and object arguments', () => {
    const r = parseChatResponse('openai', { choices: [{ message: { content: [{ type: 'text', text: 'hi' }], tool_calls: [{ function: { name: 'auto_layout', arguments: { x: 1 } } }] } }] });
    expect(r.content).toBe('hi');
    expect(r.tool_calls![0]).toMatchObject({ id: 'call_0', type: 'function', function: { name: 'auto_layout', arguments: '{"x":1}' } });
  });

  it('turns an OpenRouter-style 200 + error body into a normalised error', () => {
    expect(() => parseChatResponse('openrouter', { error: { message: 'No auth credentials found', code: 401 } })).toThrowError(expect.objectContaining({ status: 401, code: 'auth' }));
    expect(() => parseChatResponse('openai', { choices: [] })).toThrow(ProviderError);
  });

  it('lists models from /models', () => {
    const up = buildModelsRequest('openai', 'k');
    expect(up).toMatchObject({ method: 'GET', url: 'https://api.openai.com/v1/models' });
    expect(up.headers.Authorization).toBe('Bearer k');
    const ids = parseModelsResponse('openai', { data: [{ id: 'gpt-4o' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-4.1' }, { id: 'gpt-4o' }] });
    expect(ids).toEqual(['gpt-4.1', 'gpt-4o']);
    expect(parseModelsResponse('ollama', { data: [{ id: 'llama3.1:8b' }] })).toEqual(['llama3.1:8b']);
  });
});

describe('Anthropic adapter', () => {
  it('converts the conversation: system split out, tool_use + tool_result blocks, tools as input_schema', () => {
    const up = buildChatRequest(base('anthropic'), 'sk-ant-1');
    expect(up.url).toBe('https://api.anthropic.com/v1/messages');
    expect(up.headers['x-api-key']).toBe('sk-ant-1');
    expect(up.headers['anthropic-version']).toBe('2023-06-01');
    expect(up.headers.Authorization).toBeUndefined();
    const b = body(up);
    expect(b.system).toBe('You are a note agent.');
    expect(b.max_tokens).toBeGreaterThan(0);
    expect(b.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(b.messages[1].content[0]).toEqual({ type: 'tool_use', id: 'c1', name: 'create_block', input: { content: 'Habits compound' } });
    expect(b.messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'c1' });
    expect(b.tools[0]).toMatchObject({ name: 'create_block', input_schema: { type: 'object' } });
    expect(b.tool_choice).toEqual({ type: 'auto' });
  });

  it('merges consecutive tool results into one user turn', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'a', type: 'function', function: { name: 'x', arguments: '{}' } },
        { id: 'b', type: 'function', function: { name: 'y', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', content: '1' },
      { role: 'tool', tool_call_id: 'b', content: '2' },
    ];
    const b = body(buildChatRequest(base('anthropic', { messages: msgs }), 'k'));
    expect(b.messages).toHaveLength(3);
    expect(b.messages[2].content).toHaveLength(2);
  });

  it('forces a "respond" tool for structured output and returns its input as JSON text', () => {
    const schema = { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } };
    const req = base('anthropic', { tools: undefined, schema });
    const b = body(buildChatRequest(req, 'k'));
    expect(b.tool_choice).toEqual({ type: 'tool', name: 'respond' });
    const r = parseChatResponseFor(req, { content: [{ type: 'tool_use', id: 't', name: 'respond', input: { ok: true } }] });
    expect(JSON.parse(r.content!)).toEqual({ ok: true });
    expect(r.tool_calls).toBeUndefined();
  });

  it('parses text and tool_use blocks into OpenAI-shaped output', () => {
    const r = parseChatResponse('anthropic', { content: [{ type: 'text', text: 'Adding' }, { type: 'tool_use', id: 'tu1', name: 'create_block', input: { content: 'x' } }] });
    expect(r.content).toBe('Adding');
    expect(r.tool_calls![0]).toMatchObject({ id: 'tu1', function: { name: 'create_block', arguments: '{"content":"x"}' } });
  });

  it('lists models with the version header', () => {
    const up = buildModelsRequest('anthropic', 'k');
    expect(up.url).toBe('https://api.anthropic.com/v1/models?limit=200');
    expect(up.headers['anthropic-version']).toBe('2023-06-01');
    expect(parseModelsResponse('anthropic', { data: [{ id: 'claude-b' }, { id: 'claude-a' }] })).toEqual(['claude-a', 'claude-b']);
  });
});

describe('Gemini adapter', () => {
  it('builds generateContent with systemInstruction, functionCall/functionResponse parts and cleaned declarations', () => {
    const up = buildChatRequest(base('gemini', { model: 'models/gemini-2.5-flash' }), 'AIza-1');
    expect(up.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(up.headers['x-goog-api-key']).toBe('AIza-1');
    const b = body(up);
    expect(b.systemInstruction.parts[0].text).toBe('You are a note agent.');
    expect(b.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user']);
    expect(b.contents[1].parts[0]).toEqual({ functionCall: { name: 'create_block', args: { content: 'Habits compound' } } });
    expect(b.contents[2].parts[0].functionResponse).toEqual({ name: 'create_block', response: { ok: true, id: 'abc123' } });
    const decl = b.tools[0].functionDeclarations;
    expect(decl[0].parameters).toEqual({ type: 'OBJECT', properties: { content: { type: 'STRING' }, kind: { type: 'STRING', enum: ['idea', 'quote'] } }, required: ['content'] });
    expect(decl[1].parameters).toBeUndefined();
    expect(JSON.stringify(b)).not.toContain('additionalProperties');
  });

  it('uses responseSchema for structured output', () => {
    const b = body(buildChatRequest(base('gemini', { tools: undefined, schema: { schema: { type: 'object', properties: { a: { type: ['string', 'null'] } }, additionalProperties: false } } }), 'k'));
    expect(b.generationConfig.responseMimeType).toBe('application/json');
    expect(b.generationConfig.responseSchema).toEqual({ type: 'OBJECT', properties: { a: { type: 'STRING', nullable: true } } });
    expect(b.tools).toBeUndefined();
  });

  it('parses text and functionCall parts, carrying thought signatures through the tool call id', () => {
    const r = parseChatResponse('gemini', { candidates: [{ content: { parts: [{ text: 'ok' }, { functionCall: { name: 'auto_layout', args: {} }, thoughtSignature: 'SIG' }] } }] });
    expect(r.content).toBe('ok');
    expect(r.tool_calls![0]!.function).toEqual({ name: 'auto_layout', arguments: '{}' });
    const back = body(buildChatRequest(base('gemini', { messages: [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: null, tool_calls: r.tool_calls },
    ] }), 'k'));
    expect(back.contents[1].parts[0].thoughtSignature).toBe('SIG');
  });

  it('reports blocked prompts and empty candidates', () => {
    expect(() => parseChatResponse('gemini', { promptFeedback: { blockReason: 'SAFETY' } })).toThrowError(expect.objectContaining({ code: 'blocked' }));
    expect(() => parseChatResponse('gemini', { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] })).toThrowError(expect.objectContaining({ code: 'blocked' }));
  });

  it('lists only generateContent models and strips the models/ prefix', () => {
    const up = buildModelsRequest('gemini', 'k');
    expect(up.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');
    expect(parseModelsResponse('gemini', { models: [
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    ] })).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro']);
  });

  it('geminiSchema handles anyOf, const and nested items', () => {
    expect(geminiSchema({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toEqual({ type: 'STRING', nullable: true });
    expect(geminiSchema({ const: 'x', type: 'string' })).toEqual({ type: 'STRING', enum: ['x'] });
    expect(geminiSchema({ type: 'array', items: { type: 'object', properties: { n: { type: 'number' } }, additionalProperties: false } })).toEqual({ type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'NUMBER' } } } });
  });
});

describe('error mapping', () => {
  const cases: [number, unknown, string, number][] = [
    [401, { error: { message: 'Incorrect API key provided' } }, 'auth', 401],
    [403, { error: { message: 'forbidden' } }, 'auth', 401],
    [400, { error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, 'auth', 401],
    [429, { error: { message: 'Rate limit reached' } }, 'rate_limit', 429],
    [402, { error: { message: 'Insufficient credits' } }, 'billing', 402],
    [404, { error: { message: 'The model `gpt-9` does not exist' } }, 'model_not_found', 404],
    [400, { error: { message: "model 'foo' not found" } }, 'model_not_found', 404],
    [400, { error: { message: 'tools is not supported with this model' } }, 'tools_unsupported', 400],
    [400, { error: { message: 'registry.ollama.ai/library/gemma does not support tools' } }, 'tools_unsupported', 400],
    [529, { error: { message: 'Overloaded' } }, 'upstream', 503],
    [500, { error: { message: 'boom' } }, 'upstream', 502],
    [422, { error: 'bad shape' }, 'bad_request', 400],
  ];
  for (const [status, json, code, out] of cases) {
    it(`${status} ${JSON.stringify(json).slice(0, 50)} → ${out}/${code}`, () => {
      const e = mapError(status, json);
      expect(e.code).toBe(code);
      expect(e.status).toBe(out);
    });
  }
  it('reads Retry-After on 429', () => {
    expect(mapError(429, {}, 'x', '7').retryAfter).toBe(7);
    expect(mapError(429, {}, 'x', 'soon').retryAfter).toBeUndefined();
  });
});

describe('registry', () => {
  it('has the ten requested providers plus custom, each with a default model unless user-supplied', () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual(['xai', 'openai', 'anthropic', 'gemini', 'groq', 'openrouter', 'mistral', 'deepseek', 'ollama', 'lmstudio', 'custom']);
    for (const p of PROVIDERS.filter((x) => !x.needsBaseUrl)) expect(p.defaultModel).toBeTruthy();
  });
});
