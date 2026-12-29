/**
 * Runtime-agnostic core of /api/agent/{chat,models,status}. The Cloudflare Pages Functions and the
 * Express dev server both call `handleAgent` and only wrap the result in their own Response type.
 *
 * Keys arrive per request (X-API-Key) and are forwarded upstream; nothing is stored or logged.
 * Server-side env vars are a fallback only. Outbound calls go to a fixed host allowlist, or to a
 * validated public https URL for the "custom" provider (private networks are refused).
 */
import { buildChatRequest, buildModelsRequest, mapError, parseChatResponseFor, parseModelsResponse, ProviderError, type ChatRequest, type StructuredSpec, type UpstreamRequest } from './adapters.js';
import { ALLOWED_HOSTS, DEFAULT_PROVIDER, PROVIDERS, getProvider, isProviderId, type ProviderId } from './registry.js';
import { UrlError, validateBaseUrl } from './security.js';
import type { ChatMessage, ToolDef } from '../agent/types.js';

export interface ProxyEnv {
  XAI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  /**
   * Shared GEMINI_API_KEY for the map agent. Default: enabled when GEMINI_API_KEY is set.
   * Set to "0" or "false" to disable agent use of the shared key (inline AI still uses it).
   * Explicit "1"/"true" also enables.
   */
  AGENT_ALLOW_SHARED_GEMINI?: string;
  [k: string]: string | undefined;
}

/** Shared Gemini for the map agent when the server key exists (unless explicitly denied). */
export function sharedGeminiAllowed(env: ProxyEnv): boolean {
  if (!(env.GEMINI_API_KEY || '').trim()) return false;
  const flag = (env.AGENT_ALLOW_SHARED_GEMINI ?? '').trim();
  if (!flag) return true;
  if (/^(0|false|no|off)$/i.test(flag)) return false;
  return /^(1|true|yes|on)$/i.test(flag);
}

export interface HeaderBag { get(name: string): string | null }

export interface ProxyInput {
  action: 'chat' | 'models' | 'status';
  headers: HeaderBag;
  body?: unknown;
  env: ProxyEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ProxyOutput { status: number; body: unknown; headers?: Record<string, string> }

const MODEL_RE = /^[\w.:/@+-]{1,128}$/;
const MAX_BODY_CHARS = 2_000_000;

export function serverKeyFor(provider: ProviderId, env: ProxyEnv): string | undefined {
  const info = getProvider(provider);
  if (!info.envKey) return undefined;
  if (provider === 'gemini' && !sharedGeminiAllowed(env)) return undefined;
  return (env[info.envKey] ?? '').trim() || undefined;
}

/** True when the request would spend the server GEMINI_API_KEY (no browser key). */
export function usesSharedGeminiKey(provider: ProviderId, headers: HeaderBag, env: ProxyEnv): boolean {
  if (provider !== 'gemini') return false;
  if (!sharedGeminiAllowed(env)) return false;
  const header = (headers.get('X-API-Key') ?? '').trim();
  return !header;
}

export function serverKeyStatus(env: ProxyEnv): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const p of PROVIDERS) if (p.envKey) out[p.id] = !!serverKeyFor(p.id, env);
  return out;
}

const fail = (status: number, code: string, message: string, provider?: string, retryAfter?: number): ProxyOutput =>
  ({ status, body: { error: { message, code, status, provider, ...(retryAfter !== undefined ? { retryAfter } : {}) } } });

const failFrom = (e: ProviderError, provider: string, key?: string): ProxyOutput =>
  fail(e.status, e.code, scrub(e.message, key), provider, e.retryAfter);

function scrub(text: string, key?: string): string {
  let t = text.slice(0, 500);
  if (key && key.length >= 6) t = t.split(key).join('***');
  return t;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

interface Resolved { provider: ProviderId; baseUrl?: string; key?: string }

function resolve(input: ProxyInput, body: Record<string, unknown>): Resolved | ProxyOutput {
  const raw = body.provider ?? DEFAULT_PROVIDER;
  if (!isProviderId(raw)) return fail(400, 'bad_request', 'Unknown provider');
  const info = getProvider(raw);
  if (info.local) return fail(400, 'bad_request', `${info.label} runs on your machine: the browser calls it directly, not the proxy`, raw);
  let baseUrl: string | undefined;
  if (info.needsBaseUrl) {
    try { baseUrl = validateBaseUrl(typeof body.baseUrl === 'string' ? body.baseUrl : '', { mode: 'server' }); }
    catch (e) { return fail(400, 'bad_request', e instanceof UrlError ? e.message : 'Invalid base URL', raw); }
  } else if (!ALLOWED_HOSTS.has(new URL(info.baseUrl!).host)) {
    return fail(400, 'bad_request', 'Host is not allowed', raw);
  }
  const header = (input.headers.get('X-API-Key') ?? '').trim();
  if (/[\r\n]/.test(header) || header.length > 600) return fail(400, 'bad_request', 'Invalid API key header', raw);
  const key = header || serverKeyFor(raw, input.env);
  if (!key && !info.keyOptional) return fail(401, 'auth', `No ${info.label} API key. Add one in Settings → Map agent.`, raw);
  return { provider: raw, baseUrl, key };
}

async function callUpstream(up: UpstreamRequest, input: ProxyInput, allowedHost: string, provider: string, key?: string): Promise<{ ok: true; json: unknown } | ProxyOutput> {
  if (new URL(up.url).host !== allowedHost) return fail(400, 'bad_request', 'Host is not allowed', provider);
  const doFetch = input.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), input.timeoutMs ?? 55_000);
  let res: Response;
  try {
    res = await doFetch(up.url, { method: up.method, headers: up.headers, body: up.body, redirect: 'manual', signal: ctrl.signal });
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return aborted ? fail(504, 'timeout', 'The provider took too long to answer', provider) : fail(502, 'network', `Could not reach ${getProvider(provider).label}`, provider);
  } finally {
    clearTimeout(timer);
  }
  if (res.status >= 300 && res.status < 400) return fail(502, 'upstream', 'The provider redirected the request; refusing to follow', provider);
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (!res.ok) return failFrom(mapError(res.status, json, json ? undefined : `Request failed (${res.status})`, res.headers.get('retry-after')), provider, key);
  if (json === null) return fail(502, 'upstream', 'Unexpected (non-JSON) response from the provider', provider);
  return { ok: true, json };
}

function parseChatBody(body: Record<string, unknown>): ChatRequest | ProxyOutput {
  const model = body.model;
  if (typeof model !== 'string' || !MODEL_RE.test(model) || model.includes('..') || model.startsWith('/')) return fail(400, 'bad_request', 'Invalid model');
  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 200 || !messages.every((m) => isObj(m) && typeof m.role === 'string')) {
    return fail(400, 'bad_request', 'Invalid messages');
  }
  const tools = body.tools;
  if (tools !== undefined && (!Array.isArray(tools) || tools.length > 64)) return fail(400, 'bad_request', 'Invalid tools');
  const schema = body.schema;
  if (schema !== undefined && !isObj(schema)) return fail(400, 'bad_request', 'Invalid schema');
  return {
    provider: DEFAULT_PROVIDER,
    model,
    messages: messages as ChatMessage[],
    tools: tools as ToolDef[] | undefined,
    toolChoice: body.tool_choice,
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
    schema: schema as StructuredSpec | undefined,
  };
}

export async function handleAgent(input: ProxyInput): Promise<ProxyOutput> {
  if (input.action === 'status') return { status: 200, body: { providers: serverKeyStatus(input.env) } };
  const body = input.body;
  if (!isObj(body)) return fail(400, 'bad_request', 'Body must be JSON');
  if (JSON.stringify(body).length > MAX_BODY_CHARS) return fail(413, 'bad_request', 'Request is too large');
  const r = resolve(input, body);
  if ('status' in r) return r;
  const info = getProvider(r.provider);
  const host = new URL(r.baseUrl ?? info.baseUrl!).host;

  if (input.action === 'models') {
    const up = buildModelsRequest(r.provider, r.key, r.baseUrl);
    const out = await callUpstream(up, input, host, r.provider, r.key);
    if (!('ok' in out)) return out;
    return { status: 200, body: { models: parseModelsResponse(r.provider, out.json) } };
  }

  const parsed = parseChatBody(body);
  if ('status' in parsed) return parsed;
  const req: ChatRequest = { ...parsed, provider: r.provider, baseUrl: r.baseUrl };
  const out = await callUpstream(buildChatRequest(req, r.key), input, host, r.provider, r.key);
  if (!('ok' in out)) return out;
  try {
    const res = parseChatResponseFor(req, out.json);
    return { status: 200, body: { content: res.content, tool_calls: res.tool_calls, provider: r.provider, model: req.model } };
  } catch (e) {
    if (e instanceof ProviderError) return failFrom(e, r.provider, r.key);
    return fail(502, 'upstream', 'Could not read the provider response', r.provider);
  }
}
