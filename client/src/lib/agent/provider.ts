import { LLMError } from './llm';
import { AGENT_BASE } from './llm';
import { PROVIDERS, DEFAULT_PROVIDER, getProvider, isProviderId, type ProviderId } from '../providers/registry';

/** Per-provider keys, JSON in localStorage: {"openai":"sk-…","xai":"xai-…"}. Never exported with a canvas. */
export const KEYS_STORAGE = 'canvasgpt_keys';
/** Last-used provider plus per-provider model, base URL and prompt-mode flag. No secrets. */
export const CONFIG_STORAGE = 'canvasgpt_agent_config';
/** User opted into the offline rules engine (no model). */
export const OFFLINE_OK_STORAGE = 'canvasgpt_offline_ok';
/** Pre-multi-provider keys, migrated on load. */
export const LEGACY_XAI_KEY = 'canvasgpt_xai_key';
export const LEGACY_XAI_MODEL = 'canvasgpt_xai_model';

export type KeyMap = Partial<Record<ProviderId, string>>;

export interface AgentConfig {
  /** The last-used provider. */
  provider: ProviderId;
  models: Partial<Record<ProviderId, string>>;
  baseUrls: Partial<Record<ProviderId, string>>;
  /** Use the JSON-envelope "prompt mode" instead of native tool calling. */
  promptMode: Partial<Record<ProviderId, boolean>>;
}

export const emptyConfig = (): AgentConfig => ({ provider: DEFAULT_PROVIDER, models: {}, baseUrls: {}, promptMode: {} });

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const readJson = (s: Store, k: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s.getItem(k) ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  } catch { return {}; }
};

function pick<T>(raw: unknown, ok: (v: unknown) => v is T): Partial<Record<ProviderId, T>> {
  const out: Partial<Record<ProviderId, T>> = {};
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (isProviderId(k) && ok(v)) out[k] = v;
  return out;
}
const isStr = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/**
 * Move the old single-provider settings (canvasgpt_xai_key / canvasgpt_xai_model) into the new
 * layout and delete them. Idempotent; an existing new-format value wins. Returns true if anything moved.
 */
export function migrateLegacyAgentStorage(s: Store): boolean {
  const legacyKey = (s.getItem(LEGACY_XAI_KEY) ?? '').trim();
  const legacyModel = (s.getItem(LEGACY_XAI_MODEL) ?? '').trim();
  if (!legacyKey && !legacyModel && s.getItem(LEGACY_XAI_KEY) === null && s.getItem(LEGACY_XAI_MODEL) === null) return false;
  const keys = pick(readJson(s, KEYS_STORAGE), isStr);
  const rawCfg = readJson(s, CONFIG_STORAGE);
  const cfg: AgentConfig = {
    provider: isProviderId(rawCfg.provider) ? rawCfg.provider : DEFAULT_PROVIDER,
    models: pick(rawCfg.models, isStr),
    baseUrls: pick(rawCfg.baseUrls, isStr),
    promptMode: pick(rawCfg.promptMode, isBool),
  };
  if (legacyKey && !keys.xai) keys.xai = legacyKey;
  if (legacyModel && !cfg.models.xai) cfg.models.xai = legacyModel;
  if (legacyKey && !isProviderId(rawCfg.provider)) cfg.provider = 'xai';
  s.setItem(KEYS_STORAGE, JSON.stringify(keys));
  s.setItem(CONFIG_STORAGE, JSON.stringify(cfg));
  s.removeItem(LEGACY_XAI_KEY);
  s.removeItem(LEGACY_XAI_MODEL);
  return true;
}

export function loadAgentStorage(s: Store | null | undefined): { keys: KeyMap; config: AgentConfig } {
  if (!s) return { keys: {}, config: emptyConfig() };
  migrateLegacyAgentStorage(s);
  const rawCfg = readJson(s, CONFIG_STORAGE);
  return {
    keys: pick(readJson(s, KEYS_STORAGE), isStr),
    config: {
      provider: isProviderId(rawCfg.provider) ? rawCfg.provider : DEFAULT_PROVIDER,
      models: pick(rawCfg.models, isStr),
      baseUrls: pick(rawCfg.baseUrls, isStr),
      promptMode: pick(rawCfg.promptMode, isBool),
    },
  };
}

export function saveKeys(s: Store, keys: KeyMap) {
  const clean: KeyMap = {};
  for (const [k, v] of Object.entries(keys)) if (isProviderId(k) && v && v.trim()) clean[k] = v.trim();
  if (Object.keys(clean).length) s.setItem(KEYS_STORAGE, JSON.stringify(clean));
  else s.removeItem(KEYS_STORAGE);
}

export function saveConfig(s: Store, config: AgentConfig) { s.setItem(CONFIG_STORAGE, JSON.stringify(config)); }

/** Everything the gate needs to decide whether the agent can run. */
export interface ProviderState {
  keys: KeyMap;
  config: AgentConfig;
  /** Providers whose server (env) key exists, from /api/agent/status. null until probed. */
  serverKeys: Record<string, boolean> | null;
  /** Local servers (Ollama, LM Studio) that answered a probe. */
  localReachable: Record<string, boolean | null>;
}

export function isProviderConfigured(id: ProviderId, st: ProviderState): boolean {
  const info = getProvider(id);
  if (st.keys[id]?.trim()) return true;
  if (st.serverKeys?.[id] === true) return true;
  if (info.local) return st.localReachable[id] === true;
  if (info.needsBaseUrl) return !!st.config.baseUrls[id]?.trim() && !!st.config.models[id]?.trim();
  return false;
}

/** The provider requests go to: the last-used one if configured, else the first configured one. */
export function resolveActiveProvider(st: ProviderState): ProviderId | null {
  if (isProviderConfigured(st.config.provider, st)) return st.config.provider;
  return PROVIDERS.find((p) => isProviderConfigured(p.id, st))?.id ?? null;
}

/** True for any configured provider (a browser key, a server key, a reachable local model, or a custom endpoint). */
export function hasConfiguredProvider(st: ProviderState): boolean {
  return resolveActiveProvider(st) !== null;
}

export function isAgentUnlocked(st: ProviderState & { offlineOk?: boolean }): boolean {
  return hasConfiguredProvider(st) || !!st.offlineOk;
}

export function isProviderAuthError(e: unknown): e is LLMError {
  if (!(e instanceof LLMError)) return false;
  // Shared Gemini daily caps use 403 + user_cap/site_cap — not a bad key.
  if (e.code === 'user_cap' || e.code === 'site_cap') return false;
  return e.status === 401 || e.status === 403;
}

export function readOfflineOk(): boolean {
  if (typeof localStorage === 'undefined') return false;
  const v = localStorage.getItem(OFFLINE_OK_STORAGE);
  return v === '1' || v === 'true';
}

export function writeOfflineOk(ok: boolean): void {
  if (typeof localStorage === 'undefined') return;
  if (ok) localStorage.setItem(OFFLINE_OK_STORAGE, '1');
  else localStorage.removeItem(OFFLINE_OK_STORAGE);
}

export interface SharedGeminiStatus {
  available: boolean;
  requiresSignIn: boolean;
  signedIn: boolean;
  userRemaining: number | null;
  userLimit: number;
}

export interface AgentStatusPayload {
  providers: Record<string, boolean>;
  sharedGemini: SharedGeminiStatus | null;
}

/** Which providers have a server-side key (booleans only, from GET /api/agent/status). Failures mean "none". */
export async function fetchServerKeyStatus(fetchImpl: typeof fetch = (...a) => fetch(...a), base: string = AGENT_BASE): Promise<Record<string, boolean>> {
  const full = await fetchAgentStatus(fetchImpl, base);
  return full.providers;
}

export async function fetchAgentStatus(fetchImpl: typeof fetch = (...a) => fetch(...a), base: string = AGENT_BASE): Promise<AgentStatusPayload> {
  try {
    const res = await fetchImpl(`${base}/status`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) return { providers: {}, sharedGemini: null };
    const j = await res.json() as {
      providers?: Record<string, unknown>;
      sharedGemini?: Partial<SharedGeminiStatus>;
    };
    const providers: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(j.providers ?? {})) if (isProviderId(k)) providers[k] = v === true;
    const sg = j.sharedGemini;
    const sharedGemini: SharedGeminiStatus | null = sg
      ? {
          available: !!sg.available,
          requiresSignIn: sg.requiresSignIn !== false,
          signedIn: !!sg.signedIn,
          userRemaining: typeof sg.userRemaining === 'number' ? sg.userRemaining : null,
          userLimit: typeof sg.userLimit === 'number' ? sg.userLimit : 0,
        }
      : null;
    return { providers, sharedGemini };
  } catch {
    return { providers: {}, sharedGemini: null };
  }
}

let statusPromise: Promise<AgentStatusPayload> | null = null;
/** Probed once per page load and cached. */
export function getServerKeyStatus(fetchImpl?: typeof fetch): Promise<Record<string, boolean>> {
  if (!statusPromise) statusPromise = fetchAgentStatus(fetchImpl);
  return statusPromise.then((s) => s.providers);
}
export function getAgentStatus(fetchImpl?: typeof fetch): Promise<AgentStatusPayload> {
  if (!statusPromise) statusPromise = fetchAgentStatus(fetchImpl);
  return statusPromise;
}
export function resetServerKeyStatus(): void { statusPromise = null; }

/** Is a local model server (Ollama, LM Studio) answering at its base URL? Short timeout; never throws. */
export async function probeLocalProvider(id: ProviderId, baseUrl?: string, fetchImpl: typeof fetch = (...a) => fetch(...a), timeoutMs = 2000): Promise<boolean> {
  const info = getProvider(id);
  const base = (baseUrl || info.baseUrl || '').replace(/\/+$/, '');
  if (!base) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/models`, { signal: ctrl.signal });
    return res.ok;
  } catch { return false; } finally { clearTimeout(timer); }
}
