import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE_OK_STORAGE,
  getServerProvider,
  hasBrowserProviderKey,
  hasConfiguredProvider,
  isAgentUnlocked,
  isProviderAuthError,
  probeServerProvider,
  readOfflineOk,
  resetServerProviderProbe,
  writeOfflineOk,
} from './provider';
import { LLMError } from './llm';
import { bindSettingsStorageSync, useSettingsStore } from '@/stores/settings.store';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
  };
}

describe('hasConfiguredProvider / isAgentUnlocked', () => {
  it('treats a non-empty browser key as configured', () => {
    expect(hasBrowserProviderKey('')).toBe(false);
    expect(hasBrowserProviderKey('   ')).toBe(false);
    expect(hasBrowserProviderKey(null)).toBe(false);
    expect(hasBrowserProviderKey('xai-abc')).toBe(true);
    expect(hasConfiguredProvider({ browserKey: 'xai-abc' })).toBe(true);
    expect(isAgentUnlocked({ browserKey: 'xai-abc' })).toBe(true);
  });

  it('treats a probed server key as configured, even with no browser key', () => {
    expect(hasConfiguredProvider({ browserKey: '', serverKey: true })).toBe(true);
    expect(hasConfiguredProvider({ browserKey: '', serverKey: false })).toBe(false);
    expect(hasConfiguredProvider({ browserKey: '', serverKey: null })).toBe(false);
  });

  it('unlocks only after an explicit offline opt-in when no provider is configured', () => {
    expect(isAgentUnlocked({ browserKey: '', serverKey: false })).toBe(false);
    expect(isAgentUnlocked({ browserKey: '', serverKey: false, offlineOk: true })).toBe(true);
    expect(hasConfiguredProvider({ browserKey: '', serverKey: false })).toBe(false);
  });
});

describe('isProviderAuthError', () => {
  it('matches 401 and 403 LLM errors only', () => {
    expect(isProviderAuthError(new LLMError('nope', 401))).toBe(true);
    expect(isProviderAuthError(new LLMError('nope', 403))).toBe(true);
    expect(isProviderAuthError(new LLMError('rate', 429))).toBe(false);
    expect(isProviderAuthError(new Error('nope'))).toBe(false);
  });
});

describe('probeServerProvider', () => {
  it('treats 401/403 as no server key', async () => {
    const fetch401 = vi.fn(async () => new Response('{}', { status: 401 }));
    expect(await probeServerProvider(fetch401 as unknown as typeof fetch)).toBe(false);
    const fetch403 = vi.fn(async () => new Response('{}', { status: 403 }));
    expect(await probeServerProvider(fetch403 as unknown as typeof fetch)).toBe(false);
  });

  it('treats 400 (invalid body after auth) as a server key', async () => {
    const fetch400 = vi.fn(async () => new Response(JSON.stringify({ error: 'Invalid model' }), { status: 400 }));
    expect(await probeServerProvider(fetch400 as unknown as typeof fetch)).toBe(true);
    const call = fetch400.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('/api/agent/chat');
    expect(call[1].method).toBe('POST');
    expect((call[1].headers as Record<string, string>)['X-API-Key']).toBeUndefined();
  });

  it('does not treat a 404 or network error as a server key', async () => {
    const fetch404 = vi.fn(async () => new Response('nope', { status: 404 }));
    expect(await probeServerProvider(fetch404 as unknown as typeof fetch)).toBe(false);
    const fetchNet = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    expect(await probeServerProvider(fetchNet as unknown as typeof fetch)).toBe(false);
  });

  it('caches getServerProvider for the page lifetime', async () => {
    resetServerProviderProbe();
    const fetch400 = vi.fn(async () => new Response('{}', { status: 400 }));
    expect(await getServerProvider(fetch400 as unknown as typeof fetch)).toBe(true);
    expect(await getServerProvider(fetch400 as unknown as typeof fetch)).toBe(true);
    expect(fetch400).toHaveBeenCalledTimes(1);
    resetServerProviderProbe();
  });
});

describe('settings store: key, offline opt-in, storage sync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('window', globalThis);
    useSettingsStore.setState({
      xaiKey: '',
      offlineOk: false,
      serverKey: null,
      keyRejected: false,
      showSettings: false,
      settingsFocus: null,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('setXaiKey writes storage, clears a rejected flag, and unlocks immediately', () => {
    useSettingsStore.getState().setKeyRejected(true);
    useSettingsStore.getState().setXaiKey('xai-live');
    expect(localStorage.getItem('canvasgpt_xai_key')).toBe('xai-live');
    expect(useSettingsStore.getState().xaiKey).toBe('xai-live');
    expect(useSettingsStore.getState().keyRejected).toBe(false);
    expect(hasConfiguredProvider({ browserKey: useSettingsStore.getState().xaiKey })).toBe(true);
    useSettingsStore.getState().setXaiKey('');
    expect(localStorage.getItem('canvasgpt_xai_key')).toBeNull();
    expect(useSettingsStore.getState().xaiKey).toBe('');
  });

  it('remembers the offline opt-in in localStorage', () => {
    expect(readOfflineOk()).toBe(false);
    useSettingsStore.getState().setOfflineOk(true);
    expect(localStorage.getItem(OFFLINE_OK_STORAGE)).toBe('1');
    expect(readOfflineOk()).toBe(true);
    expect(useSettingsStore.getState().offlineOk).toBe(true);
    useSettingsStore.getState().setOfflineOk(false);
    expect(localStorage.getItem(OFFLINE_OK_STORAGE)).toBeNull();
  });

  it('openSettings focuses the xAI key field', () => {
    useSettingsStore.getState().openSettings('xai-key');
    expect(useSettingsStore.getState().showSettings).toBe(true);
    expect(useSettingsStore.getState().settingsFocus).toBe('xai-key');
    useSettingsStore.getState().setShowSettings(false);
    expect(useSettingsStore.getState().showSettings).toBe(false);
    expect(useSettingsStore.getState().settingsFocus).toBeNull();
  });

  it('hydrateFromStorage picks up another tab\'s key and offline opt-in', () => {
    localStorage.setItem('canvasgpt_xai_key', 'xai-from-tab');
    writeOfflineOk(true);
    useSettingsStore.getState().hydrateFromStorage();
    expect(useSettingsStore.getState().xaiKey).toBe('xai-from-tab');
    expect(useSettingsStore.getState().offlineOk).toBe(true);
  });

  it('storage events from another tab re-hydrate the store', () => {
    const listeners = new Map<string, Set<(e: StorageEvent) => void>>();
    const win = {
      addEventListener: (type: string, fn: (e: StorageEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: StorageEvent) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    vi.stubGlobal('window', win);
    const unbind = bindSettingsStorageSync();
    localStorage.setItem('canvasgpt_xai_key', 'xai-from-tab');
    for (const fn of listeners.get('storage') ?? []) {
      fn({ key: 'canvasgpt_xai_key', storageArea: localStorage } as StorageEvent);
    }
    expect(useSettingsStore.getState().xaiKey).toBe('xai-from-tab');
    unbind();
  });
});
