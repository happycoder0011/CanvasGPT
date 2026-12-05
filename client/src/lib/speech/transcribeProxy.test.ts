import { describe, expect, it, vi } from 'vitest';
import { handleTranscribe } from '../../../../functions/api/agent/transcribe';

function audioRequest(opts: { provider?: string; key?: string; file?: Blob | null; model?: string; bytes?: number } = {}) {
  const form = new FormData();
  if (opts.file !== null) {
    const file = opts.file ?? new Blob([new Uint8Array(16)], { type: 'audio/webm' });
    form.append('file', file, 'audio.webm');
  }
  if (opts.model) form.append('model', opts.model);
  const headers = new Headers();
  if (opts.provider) headers.set('X-Provider', opts.provider);
  if (opts.key) headers.set('X-API-Key', opts.key);
  if (opts.bytes) headers.set('Content-Length', String(opts.bytes));
  return new Request('https://example.test/api/agent/transcribe', { method: 'POST', headers, body: form });
}

describe('handleTranscribe', () => {
  it('rejects a missing or unknown provider and a missing key', async () => {
    const noProv = await handleTranscribe(audioRequest({ key: 'sk' }));
    expect(noProv.status).toBe(400);
    const bad = await handleTranscribe(audioRequest({ provider: 'xai', key: 'xai-key' }));
    expect(bad.status).toBe(400);
    const noKey = await handleTranscribe(audioRequest({ provider: 'openai' }));
    expect(noKey.status).toBe(401);
  });

  it('rejects audio over 10MB', async () => {
    const res = await handleTranscribe(audioRequest({ provider: 'openai', key: 'sk', bytes: 11 * 1024 * 1024 }));
    expect(res.status).toBe(413);
  });

  it('forwards the file to OpenAI or Groq with the caller key and never echoes it', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String((init?.headers as Record<string, string>).Authorization)).toMatch(/^Bearer sk-test$/);
      expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
      const body = init?.body as FormData;
      expect(body.get('model')).toBe('whisper-1');
      return new Response(JSON.stringify({ text: 'hello notes' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const res = await handleTranscribe(audioRequest({ provider: 'openai', key: 'sk-test', model: 'whisper-1' }), {}, fetchImpl as unknown as typeof fetch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'hello notes' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const groqFetch = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
      return new Response(JSON.stringify({ text: 'hi' }), { status: 200 });
    });
    const groq = await handleTranscribe(audioRequest({ provider: 'groq', key: 'gsk', model: 'whisper-large-v3-turbo' }), {}, groqFetch as unknown as typeof fetch);
    expect(groq.status).toBe(200);
  });
});
