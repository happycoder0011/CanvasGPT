import { describe, expect, it, beforeEach } from 'vitest';
import {
  capRequestBody, checkBodySize, checkMethod, checkRateLimit, checkSameOrigin, rateLimitKey, resetRateLimitsForTests,
} from './guard';

function req(path: string, init: RequestInit = {}) {
  return new Request(`https://canvasgpt.pages.dev${path}`, init);
}

describe('API guardrails', () => {
  beforeEach(() => resetRateLimitsForTests());

  it('returns 405 for unsupported methods', () => {
    const res = checkMethod(req('/api/sync/canvases', { method: 'DELETE' }), '/api/sync/canvases');
    expect(res?.status).toBe(405);
  });

  it('rejects cross-origin POST requests', () => {
    const res = checkSameOrigin(req('/api/ai/stream', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    }));
    expect(res?.status).toBe(403);
  });

  it('allows same-origin POST requests', () => {
    const res = checkSameOrigin(req('/api/ai/stream', {
      method: 'POST',
      headers: { Origin: 'https://canvasgpt.pages.dev', 'Sec-Fetch-Site': 'same-origin' },
    }));
    expect(res).toBeNull();
  });

  it('rejects oversized AI bodies with 413 before parsing', () => {
    const res = checkBodySize(req('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Length': String(200 * 1024) },
    }), '/api/agent/chat');
    expect(res?.status).toBe(413);
  });

  it('rejects oversized bodies even when Content-Length is omitted', async () => {
    const res = await capRequestBody(req('/api/ai/stream', {
      method: 'POST',
      body: 'x'.repeat(129 * 1024),
    }), '/api/ai/stream');
    expect(res).toBeInstanceOf(Response);
    if (res instanceof Response) expect(res.status).toBe(413);
  });

  it('rejects POST requests that omit Origin', () => {
    const res = checkSameOrigin(req('/api/sync/canvases', { method: 'POST' }));
    expect(res?.status).toBe(403);
  });

  it('returns 429 with Retry-After after a burst', () => {
    let last: Response | null = null;
    for (let i = 0; i < 5; i++) last = checkRateLimit('ip:1', { limit: 3, windowMs: 60_000, now: 1_000 });
    expect(last?.status).toBe(429);
    expect(last?.headers.get('Retry-After')).toBeTruthy();
  });

  it('keeps AI bursts from exhausting the auth bucket', () => {
    const ai = req('/api/ai/stream', { method: 'POST' });
    const auth = req('/api/auth/me');
    expect(rateLimitKey(ai)).not.toBe(rateLimitKey(auth));
    expect(rateLimitKey(ai, 'u1')).toContain('u:u1:ai');
  });
});
