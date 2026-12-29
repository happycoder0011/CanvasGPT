import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isGoogleAuthorizationUrl, startGoogleSignIn } from './api';
import { configureTurnstile, completeTurnstile, getTurnstileState, resetTurnstileForTests } from './turnstile';

describe('isGoogleAuthorizationUrl', () => {
  it('accepts https accounts.google.com URLs', () => {
    expect(isGoogleAuthorizationUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=x')).toBe(true);
  });

  it('rejects non-Google hosts, http, and garbage', () => {
    expect(isGoogleAuthorizationUrl('https://evil.example/o/oauth2/v2/auth')).toBe(false);
    expect(isGoogleAuthorizationUrl('http://accounts.google.com/o/oauth2/v2/auth')).toBe(false);
    expect(isGoogleAuthorizationUrl('https://accounts.google.com.evil.example/')).toBe(false);
    expect(isGoogleAuthorizationUrl('not-a-url')).toBe(false);
  });
});

describe('startGoogleSignIn', () => {
  const locationStub = { href: '', origin: 'https://canvasgpt.pages.dev' };

  beforeEach(() => {
    locationStub.href = '';
    resetTurnstileForTests();
    configureTurnstile({ siteKey: null, required: false });
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('location', locationStub);
  });

  afterEach(() => {
    resetTurnstileForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('POSTs for a JSON authorizationUrl and navigates when Turnstile is off', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        oauthConfigured: true,
        turnstileRequired: false,
        turnstileSiteKey: null,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc',
      }), { status: 200 }));

    await startGoogleSignIn();

    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/auth/google', expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
      body: '{}',
    }));
    expect(locationStub.href).toBe('https://accounts.google.com/o/oauth2/v2/auth?client_id=abc');
  });

  it('requests Turnstile, POSTs the token, and navigates to the JSON URL', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        oauthConfigured: true,
        turnstileRequired: true,
        turnstileSiteKey: 'site',
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=1',
      }), { status: 200 }));

    const pending = startGoogleSignIn();
    for (let i = 0; i < 50 && !getTurnstileState().pending; i++) await Promise.resolve();
    expect(getTurnstileState().pending).toBe(true);
    completeTurnstile('tok-signin');
    await pending;

    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ turnstileToken: 'tok-signin' }),
    });
    expect(locationStub.href).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=1');
  });

  it('rejects a non-Google authorizationUrl from the server', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        oauthConfigured: true,
        turnstileRequired: false,
        turnstileSiteKey: null,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        authorizationUrl: 'https://evil.example/phish',
      }), { status: 200 }));

    await expect(startGoogleSignIn()).rejects.toThrow('Sign-in failed');
    expect(locationStub.href).toBe('');
  });

  it('surfaces server errors from the POST', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        oauthConfigured: true,
        turnstileRequired: false,
        turnstileSiteKey: null,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: 'Complete the bot check, then sign in.',
        turnstileRequired: true,
      }), { status: 403 }));

    await expect(startGoogleSignIn()).rejects.toThrow('Complete the bot check, then sign in.');
  });
});
