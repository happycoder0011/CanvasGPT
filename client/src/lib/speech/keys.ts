/**
 * Read provider keys for the optional cloud-transcription path.
 * Delegates to the map-agent key map (`canvasgpt_keys`, plus legacy
 * `canvasgpt_xai_key` migrated on load) so this stays compatible with
 * multi-provider settings. The Grok/xAI key is never treated as a
 * transcription key.
 */
import { loadAgentStorage, saveKeys, KEYS_STORAGE, LEGACY_XAI_KEY } from '@/lib/agent/provider';
import { isProviderId, type ProviderId } from '@/lib/providers/registry';

export { KEYS_STORAGE };
export const LEGACY_XAI_KEY_STORAGE = LEGACY_XAI_KEY;

export type TranscriptionProvider = 'openai' | 'groq';
export type ProviderName = TranscriptionProvider | 'xai' | string;

type Readable = Pick<Storage, 'getItem'> | null | undefined;
type Writable = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined;

/**
 * Read a provider key from `canvasgpt_keys` (after legacy migration).
 */
export function getProviderKey(
  provider: ProviderName,
  storage: Readable = typeof localStorage !== 'undefined' ? localStorage : null,
): string | null {
  if (!storage || !isProviderId(provider)) return null;
  const { keys } = loadAgentStorage(storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>);
  const value = keys[provider];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function setProviderKey(
  provider: ProviderName,
  key: string,
  storage: Writable = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage || !isProviderId(provider)) return;
  const { keys } = loadAgentStorage(storage);
  const trimmed = key.trim();
  if (trimmed) keys[provider] = trimmed;
  else delete keys[provider];
  saveKeys(storage, keys);
}

export interface TranscriptionSource {
  provider: TranscriptionProvider;
  key: string;
  model: string;
}

/** Default models: widely available, Whisper-compatible `/audio/transcriptions`. */
export const TRANSCRIBE_MODELS: Record<TranscriptionProvider, string> = {
  openai: 'whisper-1',
  groq: 'whisper-large-v3-turbo',
};

/**
 * Pick a Whisper-compatible key. OpenAI is preferred, then Groq.
 * An xAI/Grok key is not a transcription key.
 */
export function getTranscriptionSource(
  storage: Readable = typeof localStorage !== 'undefined' ? localStorage : null,
): TranscriptionSource | null {
  const openai = getProviderKey('openai', storage);
  if (openai) return { provider: 'openai', key: openai, model: TRANSCRIBE_MODELS.openai };
  const groq = getProviderKey('groq', storage);
  if (groq) return { provider: 'groq', key: groq, model: TRANSCRIBE_MODELS.groq };
  return null;
}

export function hasTranscriptionKey(
  storage: Readable = typeof localStorage !== 'undefined' ? localStorage : null,
): boolean {
  return getTranscriptionSource(storage) !== null;
}
