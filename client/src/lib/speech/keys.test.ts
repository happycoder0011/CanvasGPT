import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KEYS_STORAGE,
  LEGACY_XAI_KEY_STORAGE,
  getProviderKey,
  getTranscriptionSource,
  hasTranscriptionKey,
  setProviderKey,
} from './keys';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

describe('getProviderKey', () => {
  it('reads from canvasgpt_keys first', () => {
    const storage = memoryStorage();
    storage.setItem(KEYS_STORAGE, JSON.stringify({ openai: 'sk-openai', groq: 'gsk-groq', xai: 'xai-from-map' }));
    storage.setItem(LEGACY_XAI_KEY_STORAGE, 'xai-legacy');
    expect(getProviderKey('openai', storage)).toBe('sk-openai');
    expect(getProviderKey('groq', storage)).toBe('gsk-groq');
    expect(getProviderKey('xai', storage)).toBe('xai-from-map');
  });

  it('falls back to the legacy xAI key when the map has none', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_XAI_KEY_STORAGE, ' xai-legacy ');
    expect(getProviderKey('xai', storage)).toBe('xai-legacy');
    expect(getProviderKey('openai', storage)).toBeNull();
  });

  it('ignores empty strings, missing storage, and bad JSON', () => {
    expect(getProviderKey('openai', null)).toBeNull();
    const storage = memoryStorage();
    storage.setItem(KEYS_STORAGE, '{not json');
    expect(getProviderKey('openai', storage)).toBeNull();
    storage.setItem(KEYS_STORAGE, JSON.stringify({ openai: '   ' }));
    expect(getProviderKey('openai', storage)).toBeNull();
  });

  it('setProviderKey writes the JSON map without dropping other keys', () => {
    const storage = memoryStorage();
    setProviderKey('openai', 'sk-1', storage);
    setProviderKey('groq', 'gsk-1', storage);
    expect(JSON.parse(storage.getItem(KEYS_STORAGE)!)).toEqual({ openai: 'sk-1', groq: 'gsk-1' });
    setProviderKey('openai', '', storage);
    expect(JSON.parse(storage.getItem(KEYS_STORAGE)!)).toEqual({ groq: 'gsk-1' });
  });
});

describe('getTranscriptionSource', () => {
  it('prefers OpenAI, then Groq, and never treats an xAI key as a transcription key', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_XAI_KEY_STORAGE, 'xai-only');
    expect(hasTranscriptionKey(storage)).toBe(false);
    expect(getTranscriptionSource(storage)).toBeNull();

    setProviderKey('groq', 'gsk-1', storage);
    expect(getTranscriptionSource(storage)).toEqual({
      provider: 'groq',
      key: 'gsk-1',
      model: 'whisper-large-v3-turbo',
    });

    setProviderKey('openai', 'sk-1', storage);
    expect(getTranscriptionSource(storage)).toEqual({
      provider: 'openai',
      key: 'sk-1',
      model: 'whisper-1',
    });
  });
});

describe('localStorage integration', () => {
  beforeEach(() => {
    const mem = memoryStorage();
    vi.stubGlobal('localStorage', mem);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to localStorage when no storage is passed', () => {
    setProviderKey('openai', 'sk-live');
    expect(getProviderKey('openai')).toBe('sk-live');
  });
});
