/**
 * Browser-side client for the multi-provider map agent.
 * Routing: cloud providers go through the app's own proxy (/api/agent/*, no CORS, key sent per request);
 * Ollama, LM Studio and custom URLs on localhost are called directly from the browser.
 * Errors are normalised (see lib/providers/adapters.ts): 401 = bad key, 429 = back off.
 */
import { AGENT_BASE, LLMError } from './llm';
import type { LLMClient, LLMResponse, ChatMessage, ToolDef } from './types';
import { runPromptMode } from './promptTools';
import {
  buildChatRequest, buildModelsRequest, mapError, parseChatResponseFor, parseModelsResponse,
  type ChatRequest, type StructuredSpec,
} from '../providers/adapters';
import { getProvider, type ProviderId } from '../providers/registry';
import { UrlError, isBrowserDirectUrl, validateBaseUrl } from '../providers/security';
import { apiFetch } from '../cloud/turnstile';

export interface ProviderLLMOptions {
  provider: ProviderId;
  key?: string;
  model?: string;
  baseUrl?: string;
  /** Always use prompt mode (JSON envelope) instead of native tool calling. */
  promptMode?: boolean;
  /** Proxy base, default /api/agent. */
  endpoint?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** Called with the wait (ms) before each 429/503 retry, so the UI can show 'waiting 12s'. */
  onWait?: (ms: number) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Models that rejected native tools this session: "provider:model". */
const promptModels = new Set<string>();
export function resetPromptModeCache() { promptModels.clear(); }

export function effectiveModel(provider: ProviderId, model?: string): string {
  return (model && model.trim()) || getProvider(provider).defaultModel;
}

/** True when this provider/URL must be called from the browser rather than the server proxy. */
export function isDirect(provider: ProviderId, baseUrl?: string): boolean {
  const info = getProvider(provider);
  return !!info.local || (!!info.needsBaseUrl && isBrowserDirectUrl(baseUrl));
}

function toError(e: { status: number; code: string; message: string; retryAfter?: number }): LLMError {
  return new LLMError(e.message, e.status, e.code, e.retryAfter);
}

async function readError(res: Response, json: unknown): Promise<LLMError> {
  const err = (json as { error?: { message?: string; code?: string; status?: number; retryAfter?: number } | string } | null)?.error;
  if (err && typeof err === 'object' && err.code) {
    return new LLMError(err.message || `Request failed (${res.status})`, err.status ?? res.status, err.code, err.retryAfter);
  }
  return toError(mapError(res.status, json, undefined, res.headers.get('retry-after')));
}

interface Transport {
  fetchImpl: typeof fetch;
  endpoint: string;
}

async function callOnce(opts: ProviderLLMOptions, req: ChatRequest, tr: Transport): Promise<LLMResponse> {
  const info = getProvider(opts.provider);
  if (isDirect(opts.provider, opts.baseUrl)) {
    let target: string;
    try {
      const base = opts.baseUrl || info.baseUrl || '';
      validateBaseUrl(base, { mode: 'browser' });
      target = base;
    } catch (e) {
      throw new LLMError(e instanceof UrlError ? e.message : 'Invalid base URL', 400, 'bad_request');
    }
    const up = buildChatRequest({ ...req, baseUrl: target }, opts.key || undefined);
    let res: Response;
    try { res = await tr.fetchImpl(up.url, { method: 'POST', headers: up.headers, body: up.body }); }
    catch { throw new LLMError(`Could not reach ${info.label} at ${target}. Is it running, and does it allow requests from this page (CORS)?`, 502, 'network'); }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw toError(mapError(res.status, json, undefined, res.headers.get('retry-after')));
    try { return parseChatResponseFor(req, json); } catch (e) { throw toError(e as never); }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.key) headers['X-API-Key'] = opts.key;
  let res: Response;
  try {
    res = await tr.fetchImpl(`${tr.endpoint}/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: opts.provider,
        baseUrl: opts.baseUrl || undefined,
        model: req.model,
        messages: req.messages,
        tools: req.tools,
        tool_choice: req.tools?.length ? 'auto' : undefined,
        temperature: req.temperature,
        schema: req.schema,
      }),
    });
  } catch {
    throw new LLMError('Could not reach the app server. Check your connection.', 502, 'network');
  }
  const json = await res.json().catch(() => null) as ({ content?: string | null; tool_calls?: LLMResponse['tool_calls'] } & Record<string, unknown>) | null;
  if (!res.ok) throw await readError(res, json);
  if (!json) throw new LLMError('Empty response from the app server', 502, 'upstream');
  return { content: json.content ?? null, tool_calls: json.tool_calls?.length ? json.tool_calls : undefined };
}

/** Retry 429/503 with backoff (honouring Retry-After); everything else surfaces immediately. */
async function withBackoff<T>(fn: () => Promise<T>, opts: ProviderLLMOptions): Promise<T> {
  const max = opts.maxRetries ?? 2;
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (e) {
      const retryable = e instanceof LLMError && (e.status === 429 || e.status === 503);
      if (!retryable || attempt >= max) throw e;
      const wait = e.retryAfter !== undefined ? Math.min(e.retryAfter * 1000, 20_000) : Math.min(1000 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250);
      opts.onWait?.(wait);
      await sleep(wait);
    }
  }
}

/** An LLMClient (the agent loop's interface) backed by any configured provider. */
export function createProviderLLM(opts: ProviderLLMOptions): LLMClient {
  const tr: Transport = { fetchImpl: opts.fetchImpl ?? ((...a) => apiFetch(...a)), endpoint: opts.endpoint ?? AGENT_BASE };
  const model = effectiveModel(opts.provider, opts.model);
  const request = (messages: ChatMessage[], tools?: ToolDef[], schema?: StructuredSpec): ChatRequest => ({
    provider: opts.provider, baseUrl: opts.baseUrl, model, messages, tools, temperature: 0.2, schema,
  });
  const chat = (req: ChatRequest) => withBackoff(() => callOnce(opts, req, tr), opts);
  const cacheKey = `${opts.provider}:${model}`;

  return async ({ messages, tools }) => {
    const viaPrompt = () => runPromptMode(
      ({ messages: m, schema }) => chat(request(m, undefined, { name: 'agent_step', schema })),
      messages, tools,
    );
    if (!tools.length) return chat(request(messages));
    if (opts.promptMode || promptModels.has(cacheKey)) return viaPrompt();
    try {
      return await chat(request(messages, tools));
    } catch (e) {
      if (e instanceof LLMError && e.code === 'tools_unsupported') {
        promptModels.add(cacheKey);
        return viaPrompt();
      }
      throw e;
    }
  };
}

export interface ListModelsOptions {
  provider: ProviderId;
  key?: string;
  baseUrl?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

/** The provider's /models list (via the proxy for cloud providers, direct for localhost). */
export async function listModels(opts: ListModelsOptions): Promise<string[]> {
  const info = getProvider(opts.provider);
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => apiFetch(...a));
  if (isDirect(opts.provider, opts.baseUrl)) {
    const base = opts.baseUrl || info.baseUrl || '';
    try { validateBaseUrl(base, { mode: 'browser' }); } catch (e) { throw new LLMError(e instanceof UrlError ? e.message : 'Invalid base URL', 400, 'bad_request'); }
    const up = buildModelsRequest(opts.provider, opts.key || undefined, base);
    let res: Response;
    try { res = await doFetch(up.url, { method: 'GET', headers: up.headers }); }
    catch { throw new LLMError(`Could not reach ${info.label} at ${base}`, 502, 'network'); }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw toError(mapError(res.status, json, undefined, res.headers.get('retry-after')));
    return parseModelsResponse(opts.provider, json);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.key) headers['X-API-Key'] = opts.key;
  let res: Response;
  try {
    res = await doFetch(`${opts.endpoint ?? AGENT_BASE}/models`, { method: 'POST', headers, body: JSON.stringify({ provider: opts.provider, baseUrl: opts.baseUrl || undefined }) });
  } catch { throw new LLMError('Could not reach the app server. Check your connection.', 502, 'network'); }
  const json = await res.json().catch(() => null) as { models?: string[] } | null;
  if (!res.ok) throw await readError(res, json);
  return Array.isArray(json?.models) ? json!.models! : [];
}

export interface TestResult { ok: true; ms: number; model: string; reply: string }

/** One tiny round trip to prove the key, URL and model work. Throws a normalised LLMError otherwise. */
export async function testConnection(opts: ProviderLLMOptions): Promise<TestResult> {
  const model = effectiveModel(opts.provider, opts.model);
  const tr: Transport = { fetchImpl: opts.fetchImpl ?? ((...a) => apiFetch(...a)), endpoint: opts.endpoint ?? AGENT_BASE };
  const t0 = Date.now();
  const res = await callOnce({ ...opts, model }, {
    provider: opts.provider, baseUrl: opts.baseUrl, model, temperature: 0,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
  }, tr);
  return { ok: true, ms: Date.now() - t0, model, reply: (res.content ?? '').trim().slice(0, 40) };
}
