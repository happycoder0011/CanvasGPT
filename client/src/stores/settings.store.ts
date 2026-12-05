import { create } from 'zustand';

const API_KEY_STORAGE = 'canvasgpt_api_key';
const PROVIDER_STORAGE = 'canvasgpt_provider';
const XAI_KEY_STORAGE = 'canvasgpt_xai_key';
const XAI_MODEL_STORAGE = 'canvasgpt_xai_model';
export const DEFAULT_XAI_MODEL = 'grok-4.7';

const ls = (k: string) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null);

export type AIProvider = 'gemini-free' | 'anthropic';

interface SettingsState {
  apiKey: string;
  provider: AIProvider;
  showSettings: boolean;
  /** xAI key for the map agent. Browser-only (localStorage); never exported or committed. */
  xaiKey: string;
  xaiModel: string;
  setXaiKey: (key: string) => void;
  setXaiModel: (model: string) => void;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
  setProvider: (provider: AIProvider) => void;
  toggleSettings: () => void;
  setShowSettings: (show: boolean) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  apiKey: ls(API_KEY_STORAGE) ?? '',
  provider: (ls(PROVIDER_STORAGE) as AIProvider) ?? 'gemini-free',
  showSettings: false,
  xaiKey: ls(XAI_KEY_STORAGE) ?? '',
  xaiModel: ls(XAI_MODEL_STORAGE) || DEFAULT_XAI_MODEL,

  setXaiKey: (key: string) => {
    if (key) localStorage.setItem(XAI_KEY_STORAGE, key);
    else localStorage.removeItem(XAI_KEY_STORAGE);
    set({ xaiKey: key });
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

  toggleSettings: () => set((s) => ({ showSettings: !s.showSettings })),
  setShowSettings: (show: boolean) => set({ showSettings: show }),
}));
