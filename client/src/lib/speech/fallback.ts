import { getTranscriptionSource, type TranscriptionSource } from './keys';
import { transcribeAudio } from './transcribe';

export const RECORDER_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

export function pickRecorderMime(
  isTypeSupported: (t: string) => boolean = (t) =>
    typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? MediaRecorder.isTypeSupported(t)
      : false,
): string {
  return RECORDER_MIME_CANDIDATES.find((t) => isTypeSupported(t)) ?? '';
}

export interface FallbackStartResult {
  stream: MediaStream;
  recorder: MediaRecorder;
}

/**
 * Start a MediaRecorder from a user-gesture click. The first await in the
 * caller should be `getUserMedia` so the permission prompt stays tied to
 * the click (important on Safari).
 */
export async function startFallbackRecording(opts: {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  Recorder?: typeof MediaRecorder;
  mimeType?: string;
} = {}): Promise<FallbackStartResult> {
  const gum = opts.getUserMedia
    ?? (typeof navigator !== 'undefined' ? (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c) : undefined);
  if (!gum) throw new Error('audio-capture');
  const stream = await gum({ audio: true });
  const Recorder = opts.Recorder ?? (typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined);
  if (!Recorder) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('unsupported');
  }
  const mime = opts.mimeType ?? pickRecorderMime((t) => {
    try { return Recorder.isTypeSupported(t); } catch { return false; }
  });
  const recorder = mime ? new Recorder(stream, { mimeType: mime }) : new Recorder(stream);
  recorder.start();
  return { stream, recorder };
}

export function stopFallbackRecording(recorder: MediaRecorder, stream: MediaStream): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const chunks: BlobPart[] = [];
    const finish = () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = recorder.mimeType || 'audio/webm';
      resolve(new Blob(chunks, { type }));
    };
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error('audio-capture'));
    };
    recorder.onstop = finish;
    try {
      if (recorder.state === 'inactive') finish();
      else recorder.stop();
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      reject(err);
    }
  });
}

export async function transcribeFallbackBlob(
  blob: Blob,
  opts: {
    language?: string;
    source?: TranscriptionSource | null;
    fetchImpl?: typeof fetch;
    storage?: Pick<Storage, 'getItem'> | null;
  } = {},
): Promise<string> {
  const source = opts.source ?? getTranscriptionSource(opts.storage);
  if (!source) throw new Error('unsupported');
  return transcribeAudio(blob, source, { language: opts.language, fetchImpl: opts.fetchImpl });
}
