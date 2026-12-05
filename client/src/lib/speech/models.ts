export type VoiceQuality = 'fast' | 'accurate';

export interface VoiceModelChoice {
  id: string;
  label: string;
  /** Approximate first-download size of the quantized files we actually fetch. */
  approxMB: number;
  multilingual: boolean;
  family: 'moonshine' | 'whisper';
}

/**
 * Fast (default): Moonshine Base for English — small, low-latency, designed for
 * on-device ASR. Hindi and other non-English langs use multilingual Whisper Tiny.
 *
 * Accurate: Whisper Small (.en or multilingual) for a quality bump. Larger
 * one-time download (~249 MB), comfortable on an M2 16 GB Air.
 *
 * Weights are fetched from the Hugging Face CDN on first use and cached by
 * the browser (Cache API / IndexedDB via Transformers.js).
 */
export function pickVoiceModel(quality: VoiceQuality, lang: string): VoiceModelChoice {
  const hi = (lang || '').toLowerCase().startsWith('hi');
  if (hi) {
    return quality === 'accurate'
      ? { id: 'onnx-community/whisper-small', label: 'Whisper Small', approxMB: 249, multilingual: true, family: 'whisper' }
      : { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny', approxMB: 41, multilingual: true, family: 'whisper' };
  }
  return quality === 'accurate'
    ? { id: 'onnx-community/whisper-small.en', label: 'Whisper Small (English)', approxMB: 249, multilingual: false, family: 'whisper' }
    : { id: 'onnx-community/moonshine-base-ONNX', label: 'Moonshine Base', approxMB: 90, multilingual: false, family: 'moonshine' };
}

/** Language option passed to Whisper (not used for English-only or Moonshine models). */
export function whisperLanguage(lang: string, multilingual: boolean): string | undefined {
  if (!multilingual) return undefined;
  const l = (lang || '').toLowerCase();
  if (l.startsWith('hi')) return 'hindi';
  if (l.startsWith('en')) return 'english';
  return undefined;
}

export type InferenceDevice = 'webgpu' | 'wasm';

/**
 * Dtypes that are known to produce real transcripts (not empty/gibberish).
 * Moonshine's default q8 encoder on WASM has been observed to return "".
 */
export function dtypeFor(family: VoiceModelChoice['family'], device: InferenceDevice): string | Record<string, string> {
  if (family === 'moonshine') {
    return { encoder_model: 'q4', decoder_model_merged: 'q4' };
  }
  if (device === 'webgpu') {
    return { encoder_model: 'fp32', decoder_model_merged: 'q4' };
  }
  return 'q8';
}

export const DICTATION_LANGS = ['en-IN', 'en-US', 'hi-IN'] as const;
export type DictationLang = (typeof DICTATION_LANGS)[number] | string;

export function defaultDictationLang(navLang?: string): string {
  const lang = navLang ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
  const lower = (lang || 'en-US').toLowerCase();
  if (DICTATION_LANGS.includes(lang as (typeof DICTATION_LANGS)[number])) return lang;
  if (lower.startsWith('hi')) return 'hi-IN';
  if (lower === 'en-in' || lower.endsWith('-in')) return 'en-IN';
  if (lower.startsWith('en')) return 'en-US';
  return lang || 'en-US';
}
