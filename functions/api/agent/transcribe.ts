/**
 * POST /api/agent/transcribe — thin proxy to a Whisper-compatible
 * `/v1/audio/transcriptions` endpoint (OpenAI or Groq).
 *
 * Key: `X-API-Key` (or form field `api_key`, never logged or stored).
 * Provider: `X-Provider` (`openai` | `groq`).
 * Body: multipart form with `file`, optional `model` and `language`.
 */
interface Env { OPENAI_API_KEY?: string; GROQ_API_KEY?: string }

const MAX_BYTES = 10 * 1024 * 1024;
const UPSTREAM: Record<string, string> = {
  openai: 'https://api.openai.com/v1/audio/transcriptions',
  groq: 'https://api.groq.com/openai/v1/audio/transcriptions',
};
const MODELS: Record<string, Set<string>> = {
  openai: new Set(['whisper-1', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe']),
  groq: new Set(['whisper-large-v3-turbo', 'whisper-large-v3']),
};
const DEFAULT_MODEL: Record<string, string> = {
  openai: 'whisper-1',
  groq: 'whisper-large-v3-turbo',
};

export async function handleTranscribe(
  request: Request,
  env: Env = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const provider = (request.headers.get('X-Provider') || '').trim().toLowerCase();
  if (provider !== 'openai' && provider !== 'groq') {
    return json({ error: 'X-Provider must be openai or groq' }, 400);
  }

  const lengthHeader = request.headers.get('Content-Length');
  if (lengthHeader && Number(lengthHeader) > MAX_BYTES) {
    return json({ error: 'Audio is too large (max 10MB)' }, 413);
  }

  let form: FormData;
  try { form = await request.formData(); }
  catch { return json({ error: 'Body must be multipart form data' }, 400); }

  const key = request.headers.get('X-API-Key')
    || (typeof form.get('api_key') === 'string' ? String(form.get('api_key')) : '')
    || (provider === 'openai' ? env.OPENAI_API_KEY : env.GROQ_API_KEY)
    || '';
  if (!key) return json({ error: 'No API key. Add an OpenAI or Groq key in Settings.' }, 401);

  const file = form.get('file');
  if (!(file instanceof Blob) || file.size === 0) return json({ error: 'Missing audio file' }, 400);
  if (file.size > MAX_BYTES) return json({ error: 'Audio is too large (max 10MB)' }, 413);

  const requested = (typeof form.get('model') === 'string' ? String(form.get('model')) : '').trim();
  const allowed = MODELS[provider]!;
  const model = requested && allowed.has(requested) ? requested : DEFAULT_MODEL[provider]!;
  const language = (typeof form.get('language') === 'string' ? String(form.get('language')) : '').trim();

  const filename = (file as File).name || 'audio.webm';
  const upstreamForm = new FormData();
  upstreamForm.append('file', file, filename);
  upstreamForm.append('model', model);
  if (language) upstreamForm.append('language', language.split('-')[0] ?? language);

  const upstream = await fetchImpl(UPSTREAM[provider]!, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: upstreamForm,
  });
  const text = await upstream.text();
  // Return the upstream body as-is (JSON `{ text }` on success) without echoing the key.
  return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json' } });
}

export const onRequestPost = async (ctx: { request: Request; env: Env }) => handleTranscribe(ctx.request, ctx.env);

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
