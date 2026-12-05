/** Feature detection for the Web Speech API and Brave's blocked backend. */

export interface SpeechRecognitionAlternative { transcript: string }
export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternative;
  length: number;
  [index: number]: SpeechRecognitionAlternative;
}
export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}
export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): SpeechRecognitionCtor | null {
  if (!win || typeof win !== 'object') return null;
  const w = win as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function speechSupported(win?: unknown): boolean {
  return getSpeechRecognitionCtor(win) !== null;
}

/**
 * Brave exposes `navigator.brave`. The async `isBrave()` confirms it, but
 * awaiting that before `getUserMedia` / `recognition.start()` can drop the
 * user-gesture, so callers should use the sync check in click handlers.
 */
export function isBraveSync(
  nav: unknown = typeof navigator !== 'undefined' ? navigator : undefined,
): boolean {
  if (!nav || typeof nav !== 'object') return false;
  return 'brave' in nav && !!(nav as { brave?: unknown }).brave;
}

export async function isBrave(
  nav: unknown = typeof navigator !== 'undefined' ? navigator : undefined,
): Promise<boolean> {
  if (!nav || typeof nav !== 'object') return false;
  const brave = (nav as { brave?: { isBrave?: () => Promise<boolean> } }).brave;
  if (!brave) return false;
  if (typeof brave.isBrave === 'function') {
    try { return !!(await brave.isBrave()); } catch { return true; }
  }
  return true;
}

export type VoiceEngine = 'native' | 'ondevice' | 'cloud' | 'prompt';

export type NativeFailure = 'network' | 'silent-end' | 'unsupported';

/**
 * Decide which voice engine to use.
 *
 * Native Web Speech is used only on Chrome/Safari (ctor present, not Brave,
 * no prior network/silent-end failure). Brave exposes webkitSpeechRecognition
 * but blocks Google's backend, so we skip it up front.
 *
 * Otherwise we transcribe on-device in the browser (free, no key). Cloud
 * Whisper is an explicit opt-in, and only then if an OpenAI/Groq key exists.
 * A missing cloud key with the opt-in on returns 'prompt'. The Grok/xAI key
 * is never used for speech.
 */
export function selectVoiceEngine(opts: {
  isBrave?: boolean;
  nativeCtor?: boolean;
  hasWhisperKey?: boolean;
  cloudOptIn?: boolean;
  nativeFailed?: NativeFailure | null;
}): VoiceEngine {
  const nativeOk = !!opts.nativeCtor && !opts.isBrave && !opts.nativeFailed;
  if (nativeOk) return 'native';
  if (opts.cloudOptIn) return opts.hasWhisperKey ? 'cloud' : 'prompt';
  return 'ondevice';
}

/** A `network` error means the speech backend is blocked or unreachable. */
export function isNativeUnavailableError(code: string): boolean {
  return code === 'network';
}

/** End with no audio/result within this window of start ⇒ treat as native-unavailable. */
export const SILENT_END_MS = 1500;

export function isSilentEnd(opts: {
  startedAt: number;
  endedAt: number;
  hadResult: boolean;
  windowMs?: number;
}): boolean {
  if (opts.hadResult) return false;
  return opts.endedAt - opts.startedAt <= (opts.windowMs ?? SILENT_END_MS);
}
