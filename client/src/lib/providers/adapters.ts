/**
 * Provider adapters: build the upstream request for a provider, parse its answer into the
 * OpenAI-shaped `{content, tool_calls}` the agent loop speaks, and map errors to one set of codes.
 * Pure functions, no network. Shared by the browser (local models) and the proxy (everything else).
 */
import type { ChatMessage, LLMResponse, ToolCall, ToolDef } from '../agent/types.js';
import { NO_TEMPERATURE_RE, getProvider, type ProviderId } from './registry.js';

export type ErrorCode =
  | 'auth' | 'rate_limit' | 'bad_request' | 'tools_unsupported' | 'model_not_found'
  | 'billing' | 'blocked' | 'upstream' | 'network' | 'timeout' | 'invalid_output';

export interface NormalizedError {
  /** HTTP-like status: 401 means a bad key, 429 means back off. */
  status: number;
  code: ErrorCode;
  message: string;
  retryAfter?: number;
}

export class ProviderError extends Error implements NormalizedError {
  constructor(public status: number, public code: ErrorCode, message: string, public retryAfter?: number) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface StructuredSpec {
  name?: string;
  schema: Record<string, unknown>;
}

export interface ChatRequest {
  provider: ProviderId;
  baseUrl?: string;
  model: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: unknown;
  temperature?: number;
  maxTokens?: number;
  /** Ask for one JSON object matching this schema instead of free text (used when tools are off). */
  schema?: StructuredSpec;
}

export interface UpstreamRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}

const ANTHROPIC_VERSION = '2023-06-01';
const SIG_MARK = '~sig~';

export function resolveBase(provider: ProviderId, baseUrl?: string): string {
  const info = getProvider(provider);
  const base = (info.needsBaseUrl ? baseUrl : (info.local ? baseUrl || info.baseUrl : info.baseUrl)) ?? '';
  return base.replace(/\/+$/, '');
}

const normSchema = (s: StructuredSpec['schema'] | StructuredSpec): StructuredSpec =>
  ('schema' in s && typeof s.schema === 'object' && s.schema ? (s as StructuredSpec) : { name: 'response', schema: s as Record<string, unknown> });

function schemaPrompt(spec: StructuredSpec): string {
  return `Reply with exactly one JSON object and nothing else (no prose, no code fences) that matches this JSON Schema:\n${JSON.stringify(spec.schema)}`;
}

function withSchemaPrompt(messages: ChatMessage[], spec: StructuredSpec): ChatMessage[] {
  const extra = schemaPrompt(spec);
  const [first, ...rest] = messages;
  if (first?.role === 'system') return [{ ...first, content: `${first.content ?? ''}\n\n${extra}` }, ...rest];
  return [{ role: 'system', content: extra }, ...messages];
}

const parseJson = (s: string | null | undefined): unknown => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };

// ─────────────────────────────── request builders ───────────────────────────────

export function buildChatRequest(req: ChatRequest, key: string | undefined): UpstreamRequest {
  const info = getProvider(req.provider);
  const base = resolveBase(req.provider, req.baseUrl);
  if (info.kind === 'anthropic') return buildAnthropic(req, key, base);
  if (info.kind === 'gemini') return buildGemini(req, key, base);
  return buildOpenAI(req, key, base);
}

function buildOpenAI(req: ChatRequest, key: string | undefined, base: string): UpstreamRequest {
  const info = getProvider(req.provider);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (req.provider === 'openrouter') headers['X-Title'] = 'CanvasGPT';
  let messages = req.messages;
  const body: Record<string, unknown> = { model: req.model, stream: false };
  const temp = req.temperature;
  if (typeof temp === 'number' && !(req.provider === 'openai' && NO_TEMPERATURE_RE.test(req.model))) body.temperature = temp;
  if (req.maxTokens) body.max_tokens = req.maxTokens;
  if (req.tools?.length) {
    body.tools = req.tools;
    body.tool_choice = req.toolChoice ?? 'auto';
  } else if (req.schema) {
    const spec = normSchema(req.schema);
    if (info.structured === 'json_schema') {
      body.response_format = { type: 'json_schema', json_schema: { name: spec.name || 'response', schema: spec.schema, strict: false } };
    } else {
      if (info.structured === 'json_object') body.response_format = { type: 'json_object' };
      messages = withSchemaPrompt(messages, spec);
    }
  }
  body.messages = messages;
  return { url: `${base}/chat/completions`, method: 'POST', headers, body: JSON.stringify(body) };
}

function buildAnthropic(req: ChatRequest, key: string | undefined, base: string): UpstreamRequest {
  const system: string[] = [];
  const out: { role: 'user' | 'assistant'; content: Record<string, unknown>[] }[] = [];
  const push = (role: 'user' | 'assistant', block: Record<string, unknown>) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(block);
    else out.push({ role, content: [block] });
  };
  for (const m of req.messages) {
    if (m.role === 'system') { if (m.content) system.push(m.content); continue; }
    if (m.role === 'user') { push('user', { type: 'text', text: m.content || ' ' }); continue; }
    if (m.role === 'assistant') {
      if (m.content) push('assistant', { type: 'text', text: m.content });
      for (const c of m.tool_calls ?? []) push('assistant', { type: 'tool_use', id: c.id, name: c.function.name, input: parseJson(c.function.arguments) });
      continue;
    }
    push('user', { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content ?? '' });
  }
  if (!out.length) out.push({ role: 'user', content: [{ type: 'text', text: ' ' }] });
  const body: Record<string, unknown> = { model: req.model, max_tokens: req.maxTokens ?? 4096, messages: out };
  if (system.length) body.system = system.join('\n\n');
  if (typeof req.temperature === 'number') body.temperature = Math.min(1, Math.max(0, req.temperature));
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters }));
    body.tool_choice = { type: 'auto' };
  } else if (req.schema) {
    const spec = normSchema(req.schema);
    body.tools = [{ name: 'respond', description: 'Return the structured answer.', input_schema: spec.schema }];
    body.tool_choice = { type: 'tool', name: 'respond' };
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'anthropic-version': ANTHROPIC_VERSION };
  if (key) headers['x-api-key'] = key;
  return { url: `${base}/messages`, method: 'POST', headers, body: JSON.stringify(body) };
}

const GEMINI_SCHEMA_KEYS = new Set(['type', 'format', 'description', 'nullable', 'enum', 'properties', 'required', 'items', 'minItems', 'maxItems', 'minimum', 'maximum']);

/** Reduce a JSON Schema to the OpenAPI subset Gemini accepts (upper-case types, no additionalProperties/$ref/anyOf). */
export function geminiSchema(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  let s = input as Record<string, unknown>;
  const alt = (s.anyOf ?? s.oneOf) as Record<string, unknown>[] | undefined;
  if (Array.isArray(alt) && alt.length) {
    const nonNull = alt.find((a) => a && a.type !== 'null') ?? alt[0]!;
    s = { ...nonNull, ...(alt.some((a) => a && a.type === 'null') ? { nullable: true } : {}), description: s.description ?? nonNull.description };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'const') { out.enum = [v]; continue; }
    if (!GEMINI_SCHEMA_KEYS.has(k)) continue;
    if (k === 'type') {
      const types = (Array.isArray(v) ? v : [v]).filter((t) => t !== 'null');
      if (Array.isArray(v) && v.includes('null')) out.nullable = true;
      if (types[0]) out.type = String(types[0]).toUpperCase();
    } else if (k === 'properties') {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) props[pk] = geminiSchema(pv);
      out.properties = props;
    } else if (k === 'items') out.items = geminiSchema(v);
    else if (k === 'required') { if (Array.isArray(v) && v.length) out.required = v; }
    else out[k] = v;
  }
  if (out.type === 'OBJECT' && out.properties && Object.keys(out.properties as object).length === 0) delete out.properties;
  if (!out.type && out.properties) out.type = 'OBJECT';
  return out;
}

function buildGemini(req: ChatRequest, key: string | undefined, base: string): UpstreamRequest {
  const system: string[] = [];
  const contents: { role: 'user' | 'model'; parts: Record<string, unknown>[] }[] = [];
  const names = new Map<string, string>();
  const push = (role: 'user' | 'model', part: Record<string, unknown>) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(part);
    else contents.push({ role, parts: [part] });
  };
  for (const m of req.messages) {
    if (m.role === 'system') { if (m.content) system.push(m.content); continue; }
    if (m.role === 'user') { push('user', { text: m.content || ' ' }); continue; }
    if (m.role === 'assistant') {
      if (m.content) push('model', { text: m.content });
      for (const c of m.tool_calls ?? []) {
        names.set(c.id, c.function.name);
        const sig = c.id.includes(SIG_MARK) ? c.id.slice(c.id.indexOf(SIG_MARK) + SIG_MARK.length) : undefined;
        push('model', { functionCall: { name: c.function.name, args: parseJson(c.function.arguments) }, ...(sig ? { thoughtSignature: sig } : {}) });
      }
      continue;
    }
    const parsed = parseJson(m.content);
    const response = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length ? parsed : { result: m.content ?? '' };
    push('user', { functionResponse: { name: names.get(m.tool_call_id ?? '') ?? 'tool', response } });
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: ' ' }] });
  const generationConfig: Record<string, unknown> = {};
  if (typeof req.temperature === 'number') generationConfig.temperature = req.temperature;
  if (req.maxTokens) generationConfig.maxOutputTokens = req.maxTokens;
  const body: Record<string, unknown> = { contents, generationConfig };
  if (system.length) body.systemInstruction = { parts: [{ text: system.join('\n\n') }] };
  if (req.tools?.length) {
    body.tools = [{
      functionDeclarations: req.tools.map((t) => {
        const parameters = geminiSchema(t.function.parameters);
        return { name: t.function.name, description: t.function.description, ...(parameters.properties ? { parameters } : {}) };
      }),
    }];
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
  } else if (req.schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = geminiSchema(normSchema(req.schema).schema);
  }
  const model = encodeURIComponent(req.model.replace(/^models\//, ''));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers['x-goog-api-key'] = key;
  return { url: `${base}/models/${model}:generateContent`, method: 'POST', headers, body: JSON.stringify(body) };
}

export function buildModelsRequest(provider: ProviderId, key: string | undefined, baseUrl?: string): UpstreamRequest {
  const info = getProvider(provider);
  const base = resolveBase(provider, baseUrl);
  const headers: Record<string, string> = {};
  if (info.kind === 'anthropic') {
    headers['anthropic-version'] = ANTHROPIC_VERSION;
    if (key) headers['x-api-key'] = key;
    return { url: `${base}/models?limit=200`, method: 'GET', headers };
  }
  if (info.kind === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
    return { url: `${base}/models?pageSize=200`, method: 'GET', headers };
  }
  if (key) headers.Authorization = `Bearer ${key}`;
  return { url: `${base}/models`, method: 'GET', headers };
}

// ─────────────────────────────── response parsers ───────────────────────────────

export function parseChatResponse(provider: ProviderId, json: unknown): LLMResponse {
  const kind = getProvider(provider).kind;
  const j = (json ?? {}) as Record<string, unknown>;
  if (kind === 'anthropic') return parseAnthropic(j, false);
  if (kind === 'gemini') return parseGemini(j);
  return parseOpenAI(j);
}

/** Anthropic with a forced `respond` tool returns the structured object as text JSON. */
export function parseChatResponseFor(req: Pick<ChatRequest, 'provider' | 'tools' | 'schema'>, json: unknown): LLMResponse {
  if (getProvider(req.provider).kind === 'anthropic') return parseAnthropic((json ?? {}) as Record<string, unknown>, !req.tools?.length && !!req.schema);
  return parseChatResponse(req.provider, json);
}

function textOf(c: unknown): string | null {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    const t = c.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('');
    return t || null;
  }
  return null;
}

function parseOpenAI(j: Record<string, unknown>): LLMResponse {
  const err = j.error as { message?: string; code?: unknown } | string | undefined;
  if (err) {
    const msg = typeof err === 'string' ? err : err.message || 'Provider error';
    const code = typeof err === 'object' ? Number(err.code) : NaN;
    throw mapError(Number.isFinite(code) && code >= 400 ? code : 502, { error: err }, msg);
  }
  const choice = (j.choices as { message?: Record<string, unknown>; finish_reason?: string }[] | undefined)?.[0];
  const msg = choice?.message;
  if (!msg) throw new ProviderError(502, 'upstream', 'Empty response from model');
  const rawCalls = (msg.tool_calls as { id?: string; function?: { name?: string; arguments?: unknown } }[] | undefined) ?? [];
  const tool_calls: ToolCall[] = rawCalls.filter((c) => c.function?.name).map((c, i) => ({
    id: c.id || `call_${i}`,
    type: 'function',
    function: {
      name: c.function!.name!,
      arguments: typeof c.function!.arguments === 'string' ? c.function!.arguments : JSON.stringify(c.function!.arguments ?? {}),
    },
  }));
  const content = textOf(msg.content);
  if (!content && !tool_calls.length && choice?.finish_reason === 'length') throw new ProviderError(502, 'upstream', 'Model ran out of tokens before answering');
  return { content, tool_calls: tool_calls.length ? tool_calls : undefined };
}

function parseAnthropic(j: Record<string, unknown>, forced: boolean): LLMResponse {
  const blocks = (j.content as { type: string; text?: string; id?: string; name?: string; input?: unknown }[] | undefined) ?? [];
  if (!Array.isArray(j.content)) throw new ProviderError(502, 'upstream', 'Empty response from model');
  if (forced) {
    const use = blocks.find((b) => b.type === 'tool_use');
    if (use) return { content: JSON.stringify(use.input ?? {}) };
  }
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  const tool_calls: ToolCall[] = blocks.filter((b) => b.type === 'tool_use' && b.name).map((b, i) => ({
    id: b.id || `call_${i}`, type: 'function', function: { name: b.name!, arguments: JSON.stringify(b.input ?? {}) },
  }));
  return { content: text || null, tool_calls: tool_calls.length ? tool_calls : undefined };
}

function parseGemini(j: Record<string, unknown>): LLMResponse {
  const cand = (j.candidates as { content?: { parts?: Record<string, unknown>[] }; finishReason?: string }[] | undefined)?.[0];
  const feedback = j.promptFeedback as { blockReason?: string } | undefined;
  if (!cand) throw new ProviderError(400, 'blocked', feedback?.blockReason ? `Request blocked by Gemini (${feedback.blockReason})` : 'Empty response from model');
  const parts = cand.content?.parts ?? [];
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text as string).join('');
  const tool_calls: ToolCall[] = [];
  parts.forEach((p, i) => {
    const fc = p.functionCall as { name?: string; args?: unknown } | undefined;
    if (!fc?.name) return;
    const sig = typeof p.thoughtSignature === 'string' ? `${SIG_MARK}${p.thoughtSignature}` : '';
    tool_calls.push({ id: `call_${i}${sig}`, type: 'function', function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } });
  });
  if (!text && !tool_calls.length && cand.finishReason && cand.finishReason !== 'STOP') {
    throw new ProviderError(400, 'blocked', `Gemini stopped without an answer (${cand.finishReason})`);
  }
  return { content: text || null, tool_calls: tool_calls.length ? tool_calls : undefined };
}

export function parseModelsResponse(provider: ProviderId, json: unknown): string[] {
  const kind = getProvider(provider).kind;
  const j = (json ?? {}) as Record<string, unknown>;
  let ids: string[] = [];
  if (kind === 'gemini') {
    const models = (j.models as { name?: string; supportedGenerationMethods?: string[] }[] | undefined) ?? [];
    ids = models
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter((id) => id && !/embed|aqa|imagen|veo|tts|image/i.test(id));
  } else {
    const data = ((j.data ?? j.models) as { id?: string; name?: string }[] | undefined) ?? [];
    ids = data.map((m) => m.id ?? m.name ?? '').filter(Boolean);
    if (provider === 'openai') ids = ids.filter((id) => !/embed|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|davinci|babbage|search/i.test(id));
  }
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

// ─────────────────────────────────── errors ───────────────────────────────────

const TOOLS_UNSUPPORTED_RE = /(tools?|function[ _-]?calling|tool_choice).{0,60}(not supported|unsupported|not available|does not support|isn't supported|invalid)|does not support (tools?|function)|tool use is not supported/i;
const BAD_KEY_RE = /api key not valid|api_key_invalid|invalid api key|incorrect api key|invalid x-api-key|invalid_api_key|authentication/i;

function errorMessage(json: unknown, fallback: string): string {
  const j = json as { error?: unknown; message?: unknown } | null;
  const e = j?.error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  if (typeof j?.message === 'string') return j.message;
  return fallback;
}

/** Map any upstream failure onto one status/code set. 401 = bad key (feeds Fix key), 429 = back off. */
export function mapError(status: number, json: unknown, fallback = `Request failed (${status})`, retryAfterHeader?: string | null): ProviderError {
  const message = errorMessage(json, fallback);
  const ra = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfter = Number.isFinite(ra) && ra >= 0 ? ra : undefined;
  if (status === 401 || status === 403) return new ProviderError(401, 'auth', message);
  if (status === 400 && BAD_KEY_RE.test(message) && !/model/i.test(message)) return new ProviderError(401, 'auth', message);
  if (status === 429) return new ProviderError(429, 'rate_limit', message, retryAfter);
  if (status === 402) return new ProviderError(402, 'billing', message);
  if (status === 404 || (status === 400 && /model.{0,40}(not found|does not exist|not exist)|unknown model|no such model/i.test(message))) {
    return new ProviderError(404, 'model_not_found', message);
  }
  if (status === 400 && TOOLS_UNSUPPORTED_RE.test(message)) return new ProviderError(400, 'tools_unsupported', message);
  if (status === 529 || status === 503) return new ProviderError(503, 'upstream', message, retryAfter);
  if (status >= 500) return new ProviderError(502, 'upstream', message);
  if (status >= 400) return new ProviderError(400, 'bad_request', message);
  return new ProviderError(502, 'upstream', message);
}
