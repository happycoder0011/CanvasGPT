import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG_STORAGE, KEYS_STORAGE, LEGACY_XAI_KEY, LEGACY_XAI_MODEL, OFFLINE_OK_STORAGE,
  emptyConfig, fetchServerKeyStatus, getServerKeyStatus, hasConfiguredProvider, isAgentUnlocked, isProviderAuthError,
  isProviderConfigured, loadAgentStorage, migrateLegacyAgentStorage, probeLocalProvider, readOfflineOk, resetServerKeyStatus,
  resolveActiveProvider, saveKeys, writeOfflineOk, type ProviderState,
} from './provider';
import { LLMError } from './llm';
import { bindSettingsStorageSync, inlineClaudeKey, useSettingsStore } from '@/stores/settings.store';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    dump: () => Object.fromEntries(map),
  };
}

const state = (over: Partial<ProviderState> = {}): ProviderState => ({ keys: {}, config: emptyConfig(), serverKeys: null, localReachable: {}, ...over });

describe('key gate: any configured provider unlocks', () => {
  it('is locked with nothing configured', () => {
    expect(hasConfiguredProvider(state())).toBe(false);
    expect(isAgentUnlocked(state())).toBe(false);
    expect(resolveActiveProvider(state())).toBeNull();
  });

  it('a browser key for ANY provider unlocks, and blank keys do not', () => {
    for (const id of ['xai', 'openai', 'anthropic', 'gemini', 'groq', 'openrouter', 'mistral', 'deepseek'] as const) {
      expect(hasConfiguredProvider(state({ keys: { [id]: 'k-123' } }))).toBe(true);
    }
    expect(hasConfiguredProvider(state({ keys: { openai: '   ' } }))).toBe(false);
  });

  it('a server key for any provider unlocks', () => {
    expect(hasConfiguredProvider(state({ serverKeys: { anthropic: true } }))).toBe(true);
    expect(hasConfiguredProvider(state({ serverKeys: { anthropic: false, openai: false } }))).toBe(false);
  });

  it('Ollama / LM Studio count only when reachable', () => {
    expect(isProviderConfigured('ollama', state())).toBe(false);
    expect(isProviderConfigured('ollama', state({ localReachable: { ollama: false } }))).toBe(false);
    expect(isProviderConfigured('ollama', state({ localReachable: { ollama: true } }))).toBe(true);
    expect(hasConfiguredProvider(state({ localReachable: { lmstudio: true } }))).toBe(true);
  });

  it('custom needs a base URL and a model (the key is optional)', () => {
    const cfg = (baseUrls: Record<string, string>, models: Record<string, string>) => ({ ...emptyConfig(), baseUrls, models });
    expect(isProviderConfigured('custom', state({ config: cfg({ custom: 'https://x.example.com/v1' }, {}) }))).toBe(false);
    expect(isProviderConfigured('custom', state({ config: cfg({}, { custom: 'm' }) }))).toBe(false);
    expect(isProviderConfigured('custom', state({ config: cfg({ custom: 'https://x.example.com/v1' }, { custom: 'm' }) }))).toBe(true);
  });

  it('uses the last-used provider when configured, else the first configured one', () => {
    const keys = { openai: 'a', anthropic: 'b' };
    expect(resolveActiveProvider(state({ keys, config: { ...emptyConfig(), provider: 'anthropic' } }))).toBe('anthropic');
    expect(resolveActiveProvider(state({ keys, config: { ...emptyConfig(), provider: 'gemini' } }))).toBe('openai');
  });

  it('offline opt-in unlocks without a provider', () => {
    expect(isAgentUnlocked({ ...state(), offlineOk: true })).toBe(true);
    expect(hasConfiguredProvider(state())).toBe(false);
  });

  it('401 and 403 are auth errors; 429 is not', () => {
    expect(isProviderAuthError(new LLMError('x', 401))).toBe(true);
    expect(isProviderAuthError(new LLMError('x', 403))).toBe(true);
    expect(isProviderAuthError(new LLMError('x', 429))).toBe(false);
    expect(isProviderAuthError(new Error('x'))).toBe(false);
  });
});

describe('migration of the old xAI settings', () => {
  it('moves canvasgpt_xai_key / canvasgpt_xai_model into canvasgpt_keys and the agent config, then deletes them', () => {
    const s = memoryStorage({ [LEGACY_XAI_KEY]: 'xai-old-key', [LEGACY_XAI_MODEL]: 'grok-3' });
    expect(migrateLegacyAgentStorage(s)).toBe(true);
    expect(JSON.parse(s.getItem(KEYS_STORAGE)!)).toEqual({ xai: 'xai-old-key' });
    const cfg = JSON.parse(s.getItem(CONFIG_STORAGE)!);
    expect(cfg.provider).toBe('xai');
    expect(cfg.models.xai).toBe('grok-3');
    expect(s.getItem(LEGACY_XAI_KEY)).toBeNull();
    expect(s.getItem(LEGACY_XAI_MODEL)).toBeNull();
  });

  it('is idempotent and does nothing when there is nothing to migrate', () => {
    const s = memoryStorage({ [LEGACY_XAI_KEY]: 'xai-old' });
    expect(migrateLegacyAgentStorage(s)).toBe(true);
    const after = JSON.stringify(s.dump());
    expect(migrateLegacyAgentStorage(s)).toBe(false);
    expect(JSON.stringify(s.dump())).toBe(after);
    expect(migrateLegacyAgentStorage(memoryStorage())).toBe(false);
  });

  it('keeps keys and the provider the user already has in the new format', () => {
    const s = memoryStorage({
      [LEGACY_XAI_KEY]: 'xai-old', [LEGACY_XAI_MODEL]: 'grok-old',
      [KEYS_STORAGE]: JSON.stringify({ openai: 'sk-new', xai: 'xai-new' }),
      [CONFIG_STORAGE]: JSON.stringify({ provider: 'openai', models: { xai: 'grok-new' }, baseUrls: {}, promptMode: {} }),
    });
    migrateLegacyAgentStorage(s);
    expect(JSON.parse(s.getItem(KEYS_STORAGE)!)).toEqual({ openai: 'sk-new', xai: 'xai-new' });
    const cfg = JSON.parse(s.getItem(CONFIG_STORAGE)!);
    expect(cfg.provider).toBe('openai');
    expect(cfg.models.xai).toBe('grok-new');
  });

  it('loadAgentStorage migrates on load and survives corrupt JSON and unknown providers', () => {
    const s = memoryStorage({ [LEGACY_XAI_KEY]: 'xai-old' });
    expect(loadAgentStorage(s).keys).toEqual({ xai: 'xai-old' });
    const bad = memoryStorage({ [KEYS_STORAGE]: '{nope', [CONFIG_STORAGE]: JSON.stringify({ provider: 'skynet', models: { evil: 'x', openai: 'gpt-4o' } }) });
    const out = loadAgentStorage(bad);
    expect(out.keys).toEqual({});
    expect(out.config.provider).toBe('xai');
    expect(out.config.models).toEqual({ openai: 'gpt-4o' });
    expect(loadAgentStorage(null).config.provider).toBe('xai');
  });

  it('saveKeys drops blanks and removes the entry when empty', () => {
    const s = memoryStorage();
    saveKeys(s, { openai: ' sk-1 ', groq: '' });
    expect(JSON.parse(s.getItem(KEYS_STORAGE)!)).toEqual({ openai: 'sk-1' });
    saveKeys(s, {});
    expect(s.getItem(KEYS_STORAGE)).toBeNull();
  });
});

describe('server key status and local probe', () => {
  it('reads provider booleans from /api/agent/status and treats failures as none', async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({ providers: { xai: true, openai: false, bogus: true } })));
    expect(await fetchServerKeyStatus(ok as unknown as typeof fetch)).toEqual({ xai: true, openai: false });
    expect((ok.mock.calls[0] as unknown as [string])[0]).toBe('/api/agent/status');
    expect(await fetchServerKeyStatus((async () => new Response('x', { status: 404 })) as unknown as typeof fetch)).toEqual({});
    expect(await fetchServerKeyStatus((async () => { throw new TypeError('x'); }) as unknown as typeof fetch)).toEqual({});
  });
  it('caches the status for the page lifetime', async () => {
    resetServerKeyStatus();
    const f = vi.fn(async () => new Response(JSON.stringify({ providers: { openai: true } })));
    await getServerKeyStatus(f as unknown as typeof fetch);
    await getServerKeyStatus(f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    resetServerKeyStatus();
  });
  it('probes a local server at its models endpoint', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await probeLocalProvider('ollama', undefined, f as unknown as typeof fetch)).toBe(true);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('http://localhost:11434/v1/models');
    expect(await probeLocalProvider('lmstudio', 'http://localhost:4321/v1/', (async () => new Response('x', { status: 500 })) as unknown as typeof fetch)).toBe(false);
    expect(await probeLocalProvider('ollama', undefined, (async () => { throw new TypeError('refused'); }) as unknown as typeof fetch)).toBe(false);
  });
});

describe('settings store: keys, provider, offline opt-in, storage sync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('window', globalThis);
    useSettingsStore.setState({ keys: {}, config: emptyConfig(), offlineOk: false, serverKeys: null, localReachable: {}, rejectedProvider: null, showSettings: false, settingsFocus: null });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('saving a key for another provider unlocks immediately and removing it re-locks', () => {
    const st = () => useSettingsStore.getState();
    expect(hasConfiguredProvider(st())).toBe(false);
    st().saveAgentSettings({ provider: 'openai', key: 'sk-live', model: 'gpt-4.1' });
    expect(JSON.parse(localStorage.getItem(KEYS_STORAGE)!)).toEqual({ openai: 'sk-live' });
    expect(st().config.provider).toBe('openai');
    expect(st().config.models.openai).toBe('gpt-4.1');
    expect(hasConfiguredProvider(st())).toBe(true);
    st().setProviderKey('openai', '');
    expect(localStorage.getItem(KEYS_STORAGE)).toBeNull();
    expect(hasConfiguredProvider(st())).toBe(false);
  });

  it('remembers the last-used provider and per-provider model, base URL and prompt mode', () => {
    const st = () => useSettingsStore.getState();
    st().saveAgentSettings({ provider: 'custom', key: 'k', model: 'my-model', baseUrl: 'https://llm.example.com/v1', promptMode: true });
    st().saveAgentSettings({ provider: 'anthropic', key: 'a', model: 'claude-haiku-4-5' });
    const cfg = JSON.parse(localStorage.getItem(CONFIG_STORAGE)!);
    expect(cfg).toEqual({ provider: 'anthropic', models: { custom: 'my-model', anthropic: 'claude-haiku-4-5' }, baseUrls: { custom: 'https://llm.example.com/v1' }, promptMode: { custom: true } });
    expect(JSON.parse(localStorage.getItem(KEYS_STORAGE)!)).toEqual({ custom: 'k', anthropic: 'a' });
    st().hydrateFromStorage();
    expect(st().config.provider).toBe('anthropic');
  });

  it('a rejected key is cleared when a new key is saved for that provider', () => {
    const st = () => useSettingsStore.getState();
    st().setKeyRejected('openai');
    st().setProviderKey('groq', 'g');
    expect(st().rejectedProvider).toBe('openai');
    st().setProviderKey('openai', 'sk-fixed');
    expect(st().rejectedProvider).toBeNull();
  });

  it('remembers the offline opt-in', () => {
    expect(readOfflineOk()).toBe(false);
    useSettingsStore.getState().setOfflineOk(true);
    expect(localStorage.getItem(OFFLINE_OK_STORAGE)).toBe('1');
    expect(useSettingsStore.getState().offlineOk).toBe(true);
    useSettingsStore.getState().setOfflineOk(false);
    expect(localStorage.getItem(OFFLINE_OK_STORAGE)).toBeNull();
  });

  it('openSettings focuses the key field', () => {
    useSettingsStore.getState().openSettings('agent-key');
    expect(useSettingsStore.getState()).toMatchObject({ showSettings: true, settingsFocus: 'agent-key' });
    useSettingsStore.getState().setShowSettings(false);
    expect(useSettingsStore.getState()).toMatchObject({ showSettings: false, settingsFocus: null });
  });

  it('storage events from another tab re-hydrate keys and the offline opt-in', () => {
    const listeners = new Map<string, Set<(e: StorageEvent) => void>>();
    vi.stubGlobal('window', {
      addEventListener: (t: string, fn: (e: StorageEvent) => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(fn); },
      removeEventListener: (t: string, fn: (e: StorageEvent) => void) => { listeners.get(t)?.delete(fn); },
    });
    const unbind = bindSettingsStorageSync();
    localStorage.setItem(KEYS_STORAGE, JSON.stringify({ gemini: 'AIza-from-tab' }));
    writeOfflineOk(true);
    for (const fn of listeners.get('storage') ?? []) fn({ key: KEYS_STORAGE, storageArea: localStorage } as StorageEvent);
    expect(useSettingsStore.getState().keys).toEqual({ gemini: 'AIza-from-tab' });
    expect(useSettingsStore.getState().offlineOk).toBe(true);
    unbind();
  });
});

describe('one Claude key serves the map agent and inline AI', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    useSettingsStore.setState({ apiKey: '', keys: {}, config: emptyConfig(), rejectedProvider: null });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('a Claude key saved under Map agent is what inline AI uses (unless it has its own)', () => {
    const st = () => useSettingsStore.getState();
    expect(inlineClaudeKey(st())).toBe('');
    st().saveAgentSettings({ provider: 'anthropic', key: 'sk-ant-agent', model: '' });
    expect(inlineClaudeKey(st())).toBe('sk-ant-agent');
    expect(st().apiKey).toBe('');
    expect(inlineClaudeKey({ apiKey: 'sk-ant-own', keys: st().keys })).toBe('sk-ant-own');
  });

  it('a key saved in the inline-AI section also unlocks the map agent, and removing it removes both', () => {
    const st = () => useSettingsStore.getState();
    st().setApiKey('sk-ant-inline');
    expect(JSON.parse(localStorage.getItem(KEYS_STORAGE)!)).toEqual({ anthropic: 'sk-ant-inline' });
    expect(isProviderConfigured('anthropic', st())).toBe(true);
    st().clearApiKey();
    expect(localStorage.getItem(KEYS_STORAGE)).toBeNull();
    expect(inlineClaudeKey(st())).toBe('');
  });

  it('fixing the Claude key from the inline section clears a "key rejected" state', () => {
    const st = () => useSettingsStore.getState();
    st().setKeyRejected('anthropic');
    st().setApiKey('sk-ant-new');
    expect(st().rejectedProvider).toBeNull();
  });
});
