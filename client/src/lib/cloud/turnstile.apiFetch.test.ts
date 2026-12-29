import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, completeTurnstile, configureTurnstile, getTurnstileState } from './turnstile';

describe('apiFetch Turnstile gate', () => {
  beforeEach(() => {
    // ensureHuman no-ops when `window` is undefined (Node). Stub a browser-like global.
    vi.stubGlobal('window', globalThis);
    configureTurnstile({ siteKey: 'site', required: true });
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    configureTurnstile({ siteKey: null, required: false });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function finishTurnstile(token: string) {
    for (let i = 0; i < 50 && !getTurnstileState().pending; i++) await Promise.resolve();
    expect(getTurnstileState().pending).toBe(true);
    completeTurnstile(token);
  }

  it('ensures a human cookie via /api/auth/turnstile before AI POSTs', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) // ensureHuman
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })); // AI

    const pending = apiFetch('/api/ai/stream', { method: 'POST', body: '{}' });
    await finishTurnstile('tok-ai');
    const res = await pending;

    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/auth/turnstile', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ turnstileToken: 'tok-ai', action: 'ai' }),
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/ai/stream', expect.objectContaining({ method: 'POST' }));
  });

  it('retries agent POSTs after a turnstileRequired 403', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) // first ensureHuman
      .mockResolvedValueOnce(new Response(JSON.stringify({ turnstileRequired: true }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) // retry ensureHuman
      .mockResolvedValueOnce(new Response(JSON.stringify({ reply: 'hi' }), { status: 200 }));

    const pending = apiFetch('/api/agent/chat', { method: 'POST', body: '{}' });
    await finishTurnstile('tok-agent-1');
    for (let i = 0; i < 100; i++) {
      await Promise.resolve();
      if (getTurnstileState().pending) {
        completeTurnstile('tok-agent-2');
        break;
      }
    }
    const res = await pending;
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/agent/chat', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/auth/turnstile')).toHaveLength(2);
  });
});
