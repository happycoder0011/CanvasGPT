import { create } from 'zustand';
import {
  OFFLINE_OK_STORAGE,
  XAI_KEY_STORAGE,
  XAI_MODEL_STORAGE,
  readOfflineOk,
  writeOfflineOk,
} from '@/lib/agent/provider';

const API_KEY_STORAGE = 'canvasgpt_api_key';
const PROVIDER_STORAGE = 'canvasgpt_provider';
export { XAI_KEY_STORAGE, XAI_MODEL_STORAGE, OFFLINE_OK_STORAGE };
export const DEFAULT_XAI_MODEL = 'grok-4.7';

const ls = (k: string) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null);

export type AIProvider = 'gemini-free' | 'anthropic';
export type SettingsFocus = 'xai-key' | null;

interface SettingsState {
  apiKey: string;
  provider: AIProvider;
  showSettings: boolean;
  settingsFocus: SettingsFocus;
  /** xAI key for the map agent. Browser-only (localStorage); never exported or committed. */
  xaiKey: string;
  xaiModel: string;
  /** User opted into offline rules (no model). Remembered in localStorage. */
  offlineOk: boolean;
  /** Cached result of probing the proxy for a server-side key. null = not yet probed. */
  serverKey: boolean | null;
  /** The last agent request was rejected (401/403). */
  keyRejected: boolean;
  setXaiKey: (key: string) => void;
  setXaiModel: (model: string) => void;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
  setProvider: (provider: AIProvider) => void;
  setOfflineOk: (ok: boolean) => void;
  setServerKey: (ok: boolean) => void;
  setKeyRejected: (rejected: boolean) => void;
  toggleSettings: () => void;
  setShowSettings: (show: boolean) => void;
  openSettings: (focus?: SettingsFocus) => void;
  hydrateFromStorage: () => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  apiKey: ls(API_KEY_STORAGE) ?? '',
  provider: (ls(PROVIDER_STORAGE) as AIProvider) ?? 'gemini-free',
  showSettings: false,
  settingsFocus: null,
  xaiKey: ls(XAI_KEY_STORAGE) ?? '',
  xaiModel: ls(XAI_MODEL_STORAGE) || DEFAULT_XAI_MODEL,
  offlineOk: readOfflineOk(),
  serverKey: null,
  keyRejected: false,

  setXaiKey: (key: string) => {
    if (key) localStorage.setItem(XAI_KEY_STORAGE, key);
    else localStorage.removeItem(XAI_KEY_STORAGE);
    set({ xaiKey: key, keyRejected: false });
  },
  setXaiModel: (model: string) => {
    const m = model.trim() || DEFAULT_XAI_MODEL;
    localStorage.setItem(XAI_MODEL_STORAGE, m);
    set({ xaiModel: m });
  },

  setApiKey: (key: string) => {
    localStorage.setItem(API_KEY_STORAGE, key);
    set({ apiKey: key });
  },

  clearApiKey: () => {
    localStorage.removeItem(API_KEY_STORAGE);
    set({ apiKey: '' });
  },

  setProvider: (provider: AIProvider) => {
    localStorage.setItem(PROVIDER_STORAGE, provider);
    set({ provider });
  },

  setOfflineOk: (ok: boolean) => {
    writeOfflineOk(ok);
    set({ offlineOk: ok });
  },

  setServerKey: (ok: boolean) => set({ serverKey: ok }),
  setKeyRejected: (rejected: boolean) => set({ keyRejected: rejected }),

  toggleSettings: () => set((s) => ({ showSettings: !s.showSettings, settingsFocus: s.showSettings ? null : s.settingsFocus })),
  setShowSettings: (show: boolean) => set((s) => ({ showSettings: show, settingsFocus: show ? s.settingsFocus : null })),
  openSettings: (focus?: SettingsFocus) => set({ showSettings: true, settingsFocus: focus ?? null }),

  hydrateFromStorage: () => {
    if (typeof localStorage === 'undefined') return;
    set({
      xaiKey: localStorage.getItem(XAI_KEY_STORAGE) ?? '',
      xaiModel: localStorage.getItem(XAI_MODEL_STORAGE) || DEFAULT_XAI_MODEL,
      offlineOk: readOfflineOk(),
      keyRejected: false,
    });
  },
}));

/** Keep the store in sync when another tab changes the key or the offline opt-in. */
export function bindSettingsStorageSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.storageArea && e.storageArea !== localStorage) return;
    if (
      e.key === null
      || e.key === XAI_KEY_STORAGE
      || e.key === XAI_MODEL_STORAGE
      || e.key === OFFLINE_OK_STORAGE
    ) {
      useSettingsStore.getState().hydrateFromStorage();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
