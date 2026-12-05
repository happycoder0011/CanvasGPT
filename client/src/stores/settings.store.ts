import { create } from 'zustand';
import {
  CONFIG_STORAGE, KEYS_STORAGE, LEGACY_XAI_KEY, LEGACY_XAI_MODEL, OFFLINE_OK_STORAGE,
  loadAgentStorage, readOfflineOk, saveConfig, saveKeys, writeOfflineOk,
  type AgentConfig, type KeyMap,
} from '@/lib/agent/provider';
import type { ProviderId } from '@/lib/providers/registry';
import { defaultDictationLang, type VoiceQuality } from '@/lib/speech/models';

const API_KEY_STORAGE = 'canvasgpt_api_key';
const PROVIDER_STORAGE = 'canvasgpt_provider';
export const DICTATION_LANG_STORAGE = 'canvasgpt_dictation_lang';
export const VOICE_QUALITY_STORAGE = 'canvasgpt_voice_quality';
export const CLOUD_TRANSCRIPTION_STORAGE = 'canvasgpt_cloud_transcription';
export { KEYS_STORAGE, CONFIG_STORAGE, OFFLINE_OK_STORAGE };

const ls = (k: string) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null);
const storage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

function readVoiceQuality(): VoiceQuality {
  const v = ls(VOICE_QUALITY_STORAGE);
  return v === 'accurate' ? 'accurate' : 'fast';
}
function readCloudTranscription(): boolean {
  const v = ls(CLOUD_TRANSCRIPTION_STORAGE);
  return v === '1' || v === 'true';
}

/** The inline-AI (Cmd+K) provider. Separate from the map agent's provider below. */
export type AIProvider = 'gemini-free' | 'anthropic';
export type SettingsFocus = 'agent-key' | 'voice-key' | 'voice' | null;

export interface AgentSettingsInput {
  provider: ProviderId;
  /** Omit to keep the stored key; '' removes it. */
  key?: string;
  model: string;
  baseUrl?: string;
  promptMode?: boolean;
}

interface SettingsState {
  apiKey: string;
  provider: AIProvider;
  showSettings: boolean;
  settingsFocus: SettingsFocus;
  /** Map-agent keys by provider. Browser-only (localStorage); never exported or committed. */
  keys: KeyMap;
  /** Map-agent last-used provider and per-provider model / base URL / prompt mode. */
  config: AgentConfig;
  /** User opted into offline rules (no model). Remembered in localStorage. */
  offlineOk: boolean;
  /** Providers with a server-side key (from /api/agent/status). null = not yet probed. */
  serverKeys: Record<string, boolean> | null;
  /** Local servers that answered a probe. */
  localReachable: Record<string, boolean | null>;
  /** The provider whose key the last request rejected (401/403), or null. */
  rejectedProvider: ProviderId | null;
  /** BCP-47 tag for dictation (en-IN, en-US, hi-IN, or the browser language). */
  dictationLang: string;
  /** On-device voice model preset. */
  voiceQuality: VoiceQuality;
  /** Opt-in: use OpenAI/Groq Whisper instead of the on-device model. Off by default. */
  cloudTranscription: boolean;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
  setProvider: (provider: AIProvider) => void;
  setProviderKey: (id: ProviderId, key: string) => void;
  setAgentProvider: (id: ProviderId) => void;
  saveAgentSettings: (input: AgentSettingsInput) => void;
  setOfflineOk: (ok: boolean) => void;
  setServerKeys: (keys: Record<string, boolean>) => void;
  setLocalReachable: (id: ProviderId, ok: boolean) => void;
  setKeyRejected: (id: ProviderId | null) => void;
  setDictationLang: (lang: string) => void;
  setVoiceQuality: (quality: VoiceQuality) => void;
  setCloudTranscription: (on: boolean) => void;
  toggleSettings: () => void;
  setShowSettings: (show: boolean) => void;
  openSettings: (focus?: SettingsFocus) => void;
  hydrateFromStorage: () => void;
}

const initial = loadAgentStorage(storage());

/** The Claude key inline AI (Cmd+K) uses: its own, else the one saved under Map agent. */
export const inlineClaudeKey = (s: { apiKey: string; keys: KeyMap }) => s.apiKey || s.keys.anthropic || '';

export const useSettingsStore = create<SettingsState>((set, get) => ({
  apiKey: ls(API_KEY_STORAGE) ?? '',
  provider: (ls(PROVIDER_STORAGE) as AIProvider) ?? 'gemini-free',
  showSettings: false,
  settingsFocus: null,
  keys: initial.keys,
  config: initial.config,
  offlineOk: readOfflineOk(),
  serverKeys: null,
  localReachable: {},
  rejectedProvider: null,
  dictationLang: ls(DICTATION_LANG_STORAGE) || defaultDictationLang(),
  voiceQuality: readVoiceQuality(),
  cloudTranscription: readCloudTranscription(),

  setProviderKey: (id, key) => {
    const keys = { ...get().keys };
    if (key.trim()) keys[id] = key.trim(); else delete keys[id];
    const s = storage(); if (s) saveKeys(s, keys);
    set((st) => ({ keys, rejectedProvider: st.rejectedProvider === id ? null : st.rejectedProvider }));
  },

  setAgentProvider: (id) => {
    const config = { ...get().config, provider: id };
    const s = storage(); if (s) saveConfig(s, config);
    set({ config });
  },

  saveAgentSettings: ({ provider, key, model, baseUrl, promptMode }) => {
    const st = get();
    const keys = { ...st.keys };
    if (key !== undefined) { if (key.trim()) keys[provider] = key.trim(); else delete keys[provider]; }
    const config: AgentConfig = {
      provider,
      models: { ...st.config.models, [provider]: model.trim() },
      baseUrls: { ...st.config.baseUrls },
      promptMode: { ...st.config.promptMode },
    };
    if (!model.trim()) delete config.models[provider];
    if (baseUrl !== undefined) { if (baseUrl.trim()) config.baseUrls[provider] = baseUrl.trim(); else delete config.baseUrls[provider]; }
    if (promptMode !== undefined) { if (promptMode) config.promptMode[provider] = true; else delete config.promptMode[provider]; }
    const s = storage();
    if (s) { saveKeys(s, keys); saveConfig(s, config); }
    set({ keys, config, rejectedProvider: st.rejectedProvider === provider && key ? null : st.rejectedProvider, localReachable: { ...st.localReachable, [provider]: null } });
  },

  // The inline-AI Claude key and the map agent's Claude key are one key: saving it in either place serves both.
  setApiKey: (key: string) => {
    localStorage.setItem(API_KEY_STORAGE, key);
    const keys = { ...get().keys };
    if (key.trim()) keys.anthropic = key.trim(); else delete keys.anthropic;
    const s = storage(); if (s) saveKeys(s, keys);
    set((st) => ({ apiKey: key, keys, rejectedProvider: st.rejectedProvider === 'anthropic' && key.trim() ? null : st.rejectedProvider }));
  },

  clearApiKey: () => {
    localStorage.removeItem(API_KEY_STORAGE);
    const keys = { ...get().keys };
    delete keys.anthropic;
    const s = storage(); if (s) saveKeys(s, keys);
    set({ apiKey: '', keys });
  },

  setProvider: (provider: AIProvider) => {
    localStorage.setItem(PROVIDER_STORAGE, provider);
    set({ provider });
  },

  setOfflineOk: (ok: boolean) => {
    writeOfflineOk(ok);
    set({ offlineOk: ok });
  },

  setServerKeys: (serverKeys) => set({ serverKeys }),
  setLocalReachable: (id, ok) => set((s) => ({ localReachable: { ...s.localReachable, [id]: ok } })),
  setKeyRejected: (id) => set({ rejectedProvider: id }),

  setDictationLang: (lang: string) => {
    const v = lang.trim() || defaultDictationLang();
    localStorage.setItem(DICTATION_LANG_STORAGE, v);
    set({ dictationLang: v });
  },
  setVoiceQuality: (quality: VoiceQuality) => {
    localStorage.setItem(VOICE_QUALITY_STORAGE, quality);
    set({ voiceQuality: quality });
  },
  setCloudTranscription: (on: boolean) => {
    if (on) localStorage.setItem(CLOUD_TRANSCRIPTION_STORAGE, '1');
    else localStorage.removeItem(CLOUD_TRANSCRIPTION_STORAGE);
    set({ cloudTranscription: on });
  },

  toggleSettings: () => set((s) => ({ showSettings: !s.showSettings, settingsFocus: s.showSettings ? null : s.settingsFocus })),
  setShowSettings: (show: boolean) => set((s) => ({ showSettings: show, settingsFocus: show ? s.settingsFocus : null })),
  openSettings: (focus?: SettingsFocus) => set({ showSettings: true, settingsFocus: focus ?? null }),

  hydrateFromStorage: () => {
    const s = storage();
    if (!s) return;
    const loaded = loadAgentStorage(s);
    set({
      keys: loaded.keys,
      config: loaded.config,
      offlineOk: readOfflineOk(),
      rejectedProvider: null,
      dictationLang: s.getItem(DICTATION_LANG_STORAGE) || defaultDictationLang(),
      voiceQuality: s.getItem(VOICE_QUALITY_STORAGE) === 'accurate' ? 'accurate' : 'fast',
      cloudTranscription: s.getItem(CLOUD_TRANSCRIPTION_STORAGE) === '1'
        || s.getItem(CLOUD_TRANSCRIPTION_STORAGE) === 'true',
    });
  },
}));

/** Keep the store in sync when another tab changes keys, the provider, or the offline opt-in. */
export function bindSettingsStorageSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  const watched = new Set([
    KEYS_STORAGE, CONFIG_STORAGE, OFFLINE_OK_STORAGE, LEGACY_XAI_KEY, LEGACY_XAI_MODEL,
    DICTATION_LANG_STORAGE, VOICE_QUALITY_STORAGE, CLOUD_TRANSCRIPTION_STORAGE,
  ]);
  const onStorage = (e: StorageEvent) => {
    if (e.storageArea && e.storageArea !== localStorage) return;
    if (e.key === null || watched.has(e.key)) useSettingsStore.getState().hydrateFromStorage();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
