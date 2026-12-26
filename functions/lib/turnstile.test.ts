import { describe, expect, it } from 'vitest';
import { requireHuman, turnstileConfigured, turnstilePublic, verifyTurnstileToken } from './turnstile';

describe('Turnstile', () => {
  it('degrades cleanly when keys are missing', async () => {
    expect(turnstileConfigured({})).toBe(false);
    expect(turnstilePublic({})).toEqual({ turnstileSiteKey: null, turnstileRequired: false });
    const request = new Request('https://canvasgpt.pages.dev/api/ai/stream', { method: 'POST' });
    const verified = await verifyTurnstileToken(request, {}, '', 'ai');
    expect(verified.ok).toBe(true);
    const human = await requireHuman(request, {}, 'ai');
    expect(human.ok).toBe(true);
  });

  it('rejects a missing token when Turnstile is configured', async () => {
    const env = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret', SESSION_SECRET: 'session' };
    const request = new Request('https://canvasgpt.pages.dev/api/ai/stream', { method: 'POST' });
    const human = await requireHuman(request, env, 'ai');
    expect(human.ok).toBe(false);
    if (!human.ok) expect(human.response.status).toBe(403);
  });
});
