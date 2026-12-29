import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestPost } from './google';

const oauthEnv = {
  GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secret',
  SESSION_SECRET: 'session-secret-for-tests',
};

function ctx(request: Request, env: Record<string, string> = oauthEnv) {
  return {
    request,
    env,
    waitUntil() {},
    next: async () => new Response('ok'),
    data: {},
    params: {},
    functionPath: '',
  } as unknown as Parameters<typeof onRequestGet>[0];
}

function setCookies(res: Response): string[] {
  const viaApi = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (viaApi.length) return viaApi;
  const single = res.headers.get('Set-Cookie');
  return single ? [single] : [];
}

describe('/api/auth/google', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('GET redirects when Turnstile is not configured', async () => {
    const res = await onRequestGet(ctx(new Request('https://canvasgpt.pages.dev/api/auth/google')));
    expect(res.status).toBe(302);
    const loc = res.headers.get('Location')!;
    expect(loc.startsWith('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true);
    expect(setCookies(res).some((c) => c.includes('cg_oauth_state='))).toBe(true);
  });

  it('GET refuses when Turnstile is configured', async () => {
    const env = { ...oauthEnv, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret' };
    const res = await onRequestGet(ctx(new Request('https://canvasgpt.pages.dev/api/auth/google'), env));
    expect(res.status).toBe(403);
    const body = await res.json() as { turnstileRequired?: boolean };
    expect(body.turnstileRequired).toBe(true);
  });

  it('POST returns authorizationUrl JSON and sets the oauth state cookie', async () => {
    const res = await onRequestPost(ctx(new Request('https://canvasgpt.pages.dev/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://canvasgpt.pages.dev' },
      body: '{}',
    })));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/application\/json/);
    const body = await res.json() as { authorizationUrl?: string };
    expect(body.authorizationUrl).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    expect(setCookies(res).some((c) => c.includes('cg_oauth_state='))).toBe(true);
  });

  it('POST with Turnstile verifies the token and sets the human cookie', async () => {
    const env = { ...oauthEnv, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'turnstile-secret' };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      action: 'signin',
      hostname: 'canvasgpt.pages.dev',
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchImpl);

    const res = await onRequestPost(ctx(new Request('https://canvasgpt.pages.dev/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://canvasgpt.pages.dev' },
      body: JSON.stringify({ turnstileToken: 'good-token' }),
    }), env));

    expect(res.status).toBe(200);
    const body = await res.json() as { authorizationUrl?: string };
    expect(body.authorizationUrl).toMatch(/^https:\/\/accounts\.google\.com\//);
    const cookies = setCookies(res);
    expect(cookies.some((c) => c.includes('cg_oauth_state='))).toBe(true);
    expect(cookies.some((c) => c.includes('cg_human='))).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.any(Object),
    );
  });

  it('POST with Turnstile rejects a missing token', async () => {
    const env = { ...oauthEnv, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'turnstile-secret' };
    const res = await onRequestPost(ctx(new Request('https://canvasgpt.pages.dev/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://canvasgpt.pages.dev' },
      body: '{}',
    }), env));
    expect(res.status).toBe(403);
  });
});
