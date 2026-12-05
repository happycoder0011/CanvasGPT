import { isBraveSync } from './detect';

export const BRAVE_ONDEVICE_TOAST =
  'Brave blocks built-in speech recognition, so this will transcribe on your device. The first use downloads a voice model (cached afterwards). You can also press Fn twice for macOS dictation.';

export const NETWORK_ONDEVICE_TOAST =
  'Built-in speech recognition is blocked or offline, so this will transcribe on your device. You can also press Fn twice for macOS dictation.';

export const UNSUPPORTED_ONDEVICE_TOAST =
  'This browser has no built-in speech recognition, so this will transcribe on your device. First use downloads a voice model. On a Mac you can also press Fn twice for system dictation.';

export const FN_FN_TIP =
  'On a Mac you can also press Fn twice for system dictation into any field.';

export const CLOUD_KEY_REQUIRED_MESSAGE =
  'Cloud transcription is on, but no OpenAI or Groq key is set. Add a key, or turn off cloud transcription to use the on-device model.';

export const MODEL_LOAD_FAILED_MESSAGE =
  'The on-device voice model could not be loaded. Check your network (it downloads once from Hugging Face) and try again, or press Fn twice for macOS dictation.';

export interface MappedSpeechError {
  code: string;
  message: string;
  /** Offer an "Add key" action (only relevant when cloud transcription is opted in). */
  offerAddKey: boolean;
}

/**
 * Human-readable guidance for Web Speech / mic / model errors.
 * `service-not-allowed` is the usual Safari failure when Siri/Dictation is off.
 */
export function mapSpeechError(
  code: string,
  opts: { isBrave?: boolean; cloudOptIn?: boolean } = {},
): MappedSpeechError {
  const brave = opts.isBrave ?? (typeof navigator !== 'undefined' && isBraveSync(navigator));
  switch (code) {
    case 'brave':
      return { code, message: BRAVE_ONDEVICE_TOAST, offerAddKey: false };
    case 'network':
      return {
        code,
        message: brave ? BRAVE_ONDEVICE_TOAST : NETWORK_ONDEVICE_TOAST,
        offerAddKey: false,
      };
    case 'silent-end':
      return {
        code,
        message: brave ? BRAVE_ONDEVICE_TOAST : NETWORK_ONDEVICE_TOAST,
        offerAddKey: false,
      };
    case 'not-allowed':
    case 'permission-denied':
      return {
        code: 'not-allowed',
        message:
          'Microphone permission is blocked for this site. Click the padlock in the address bar and allow the microphone. On a Mac, also check System Settings → Privacy & Security → Microphone.',
        offerAddKey: false,
      };
    case 'service-not-allowed':
      return {
        code,
        message:
          'Safari cannot use built-in dictation until Siri or Dictation is turned on (System Settings → Keyboard → Dictation). CanvasGPT can transcribe on your device instead, or press Fn twice for macOS dictation.',
        offerAddKey: false,
      };
    case 'audio-capture':
      return {
        code,
        message: 'No microphone was found, or another app is using it. Check the input device and try again.',
        offerAddKey: false,
      };
    case 'unsupported':
      return { code, message: UNSUPPORTED_ONDEVICE_TOAST, offerAddKey: false };
    case 'cloud-key':
      return { code, message: CLOUD_KEY_REQUIRED_MESSAGE, offerAddKey: true };
    case 'model-load':
      return { code, message: MODEL_LOAD_FAILED_MESSAGE, offerAddKey: !!opts.cloudOptIn };
    case 'no-speech':
      return { code, message: 'No speech was detected. Click the mic and try again.', offerAddKey: false };
    case 'aborted':
      return { code, message: '', offerAddKey: false };
    default:
      return {
        code,
        message: `The microphone could not be used (${code}). Try again, or press Fn twice for macOS dictation.`,
        offerAddKey: false,
      };
  }
}

export function modelDownloadToast(approxMB: number, percent?: number): string {
  const pct = typeof percent === 'number' && Number.isFinite(percent)
    ? ` (${Math.max(0, Math.min(100, Math.round(percent)))}%)`
    : '';
  return `Downloading voice model, ${approxMB} MB, one time${pct}…`;
}
