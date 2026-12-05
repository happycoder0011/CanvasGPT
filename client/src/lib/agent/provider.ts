import { AGENT_ENDPOINT, LLMError } from './llm';

/** Browser key for the map agent (today: xAI / Grok). Never exported with a canvas. */
export const XAI_KEY_STORAGE = 'canvasgpt_xai_key';
export const XAI_MODEL_STORAGE = 'canvasgpt_xai_model';
/** User opted into the offline rules engine (no model). */
export const OFFLINE_OK_STORAGE = 'canvasgpt_offline_ok';

/**
 * A provider is configured when the user has a browser key, or the server
 * proxy has one of its own. Today that is xAI/Grok (`canvasgpt_xai_key` or
 * `XAI_API_KEY`). When more providers are added, extend this helper (and
 * `ProviderConfig`) rather than checking keys in the UI.
 */
export interface ProviderConfig {
  /** Browser-stored key (xAI today; later any configured provider key). */
  browserKey?: string | null;
  /** True when a probe of `/api/agent/chat` found a server-side key. */
  serverKey?: boolean | null;
}

export function hasBrowserProviderKey(key?: string | null): boolean {
  return !!(key && key.trim());
}

export function hasConfiguredProvider(config: ProviderConfig): boolean {
  return hasBrowserProviderKey(config.browserKey) || config.serverKey === true;
}

export function isAgentUnlocked(config: ProviderConfig & { offlineOk?: boolean }): boolean {
  return hasConfiguredProvider(config) || !!config.offlineOk;
}

export function isProviderAuthError(e: unknown): e is LLMError {
  return e instanceof LLMError && (e.status === 401 || e.status === 403);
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

/**
 * POST `/api/agent/chat` with no browser key and a deliberately invalid body.
 * The proxy checks for a key first, then validates the body, so:
 *   - 401 / 403 → no server key
 *   - 400 or 2xx → a server key is present (auth passed, body rejected or handled)
 *   - anything else (404, 5xx, network) → unknown; treat as no server key
 * The result is cached for the lifetime of the page.
 */
export async function probeServerProvider(
  fetchImpl: typeof fetch = fetch,
  endpoint: string = AGENT_ENDPOINT,
): Promise<boolean> {
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Provider': 'xai' },
      body: JSON.stringify({}),
    });
    if (res.status === 401 || res.status === 403) return false;
    if (res.status === 400 || (res.status >= 200 && res.status < 300)) return true;
    return false;
  } catch {
    return false;
  }
}

let probePromise: Promise<boolean> | null = null;

export function getServerProvider(fetchImpl?: typeof fetch): Promise<boolean> {
  if (!probePromise) probePromise = probeServerProvider(fetchImpl);
  return probePromise;
}

/** Test hook: drop the cached probe so the next call hits the network again. */
export function resetServerProviderProbe(): void {
  probePromise = null;
}
