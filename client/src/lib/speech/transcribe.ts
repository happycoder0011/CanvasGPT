import type { TranscriptionProvider, TranscriptionSource } from './keys';

import { apiFetch } from '../cloud/turnstile';

export const TRANSCRIBE_ENDPOINT = '/api/agent/transcribe';

export function filenameForAudio(type: string): string {
  if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'audio.mp4';
  if (type.includes('ogg')) return 'audio.ogg';
  if (type.includes('wav')) return 'audio.wav';
  if (type.includes('mpeg') || type.includes('mp3')) return 'audio.mp3';
  return 'audio.webm';
}

export class TranscribeError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'TranscribeError';
  }
}

/**
 * POST audio to `/api/agent/transcribe`. The key is forwarded in `X-API-Key`
 * and is never stored on the server.
 */
export async function transcribeAudio(
  blob: Blob,
  source: TranscriptionSource,
  opts: { language?: string; fetchImpl?: typeof fetch; endpoint?: string } = {},
): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? apiFetch;
  const form = new FormData();
  form.append('file', blob, filenameForAudio(blob.type || 'audio/webm'));
  form.append('model', source.model);
  form.append('provider', source.provider);
  const lang = opts.language?.trim();
  if (lang) form.append('language', lang.split('-')[0] ?? lang);
  const res = await fetchImpl(opts.endpoint ?? TRANSCRIBE_ENDPOINT, {
    method: 'POST',
    headers: {
      'X-API-Key': source.key,
      'X-Provider': source.provider,
    },
    body: form,
  });
  const raw = await res.text();
  let data: { text?: unknown; error?: unknown } = {};
  try { data = raw ? JSON.parse(raw) as { text?: unknown; error?: unknown } : {}; } catch { /* not json */ }
  if (!res.ok) {
    const err = typeof data.error === 'string' ? data.error : raw.slice(0, 200) || `Transcription failed (${res.status})`;
    throw new TranscribeError(err, res.status);
  }
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  return text;
}

export type { TranscriptionProvider };
