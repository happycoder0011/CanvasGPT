import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch, completeTurnstile, configureTurnstile, getTurnstileState, requestTurnstile,
  resetTurnstileForTests,
} from './turnstile';

describe('apiFetch Turnstile gate', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    resetTurnstileForTests();
    configureTurnstile({ siteKey: 'site', required: true });
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    resetTurnstileForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function finishTurnstile(token: string) {
    for (let i = 0; i < 50 && !getTurnstileState().pending; i++) await Promise.resolve();
    expect(getTurnstileState().pending).toBe(true);
    completeTurnstile(token);
  }

  it('does not preemptively show Turnstile before the first AI POST', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await apiFetch('/api/ai/stream', { method: 'POST', body: '{}' });

    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/stream', expect.objectContaining({ method: 'POST' }));
    expect(getTurnstileState().pending).toBe(false);
  });

  it('prompts Turnstile only after a turnstileRequired 403, then retries', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ turnstileRequired: true }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) // ensureHuman
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })); // retry

    const pending = apiFetch('/api/ai/stream', { method: 'POST', body: '{}' });
    await finishTurnstile('tok-ai');
    const res = await pending;

    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/ai/stream');
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/turnstile', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ turnstileToken: 'tok-ai', action: 'ai' }),
    }));
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/ai/stream')).toHaveLength(2);
  });

  it('shares one in-flight Turnstile check across concurrent agent 403s', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ turnstileRequired: true }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ turnstileRequired: true }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })) // ensureHuman once
      .mockResolvedValueOnce(new Response(JSON.stringify({ reply: 'a' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ reply: 'b' }), { status: 200 }));

    const a = apiFetch('/api/agent/chat', { method: 'POST', body: '{"n":1}' });
    const b = apiFetch('/api/agent/chat', { method: 'POST', body: '{"n":2}' });
    await finishTurnstile('tok-shared');
    const [ra, rb] = await Promise.all([a, b]);

    expect(ra.ok).toBe(true);
    expect(rb.ok).toBe(true);
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/auth/turnstile')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/agent/chat')).toHaveLength(4);
  });

  it('does not challenge when Turnstile is not configured (BYOK path)', async () => {
    configureTurnstile({ siteKey: null, required: false });
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const res = await apiFetch('/api/agent/chat', { method: 'POST', body: '{}' });
    expect(res.ok).toBe(true);
    expect(getTurnstileState().pending).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('requestTurnstile sharing', () => {
  beforeEach(() => {
    resetTurnstileForTests();
    configureTurnstile({ siteKey: 'site', required: true });
  });

  afterEach(() => {
    resetTurnstileForTests();
  });

  it('lets concurrent callers join one challenge instead of rejecting', async () => {
    const a = requestTurnstile('ai');
    const b = requestTurnstile('agent');
    expect(getTurnstileState().pending).toBe(true);
    completeTurnstile('shared-token');
    await expect(a).resolves.toBe('shared-token');
    await expect(b).resolves.toBe('shared-token');
  });
});
