import { cloudConfigured } from '../../../client/src/lib/cloud/entitlement';
import {
  OAUTH_STATE_COOKIE, cookieHeader, isSecureRequest, randomToken,
} from '../../../client/src/lib/cloud/session';
import { json, originOf, type CloudEnv } from '../../lib/env';
import { readTurnstileToken, requireHuman, turnstileConfigured } from '../../lib/turnstile';

function googleAuthorizationUrl(request: Request, env: CloudEnv, state: string): string {
  const redirectUri = `${originOf(request)}/api/auth/callback`;
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID!);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

/** GET: 302 redirect when Turnstile is off. POST: JSON `{ authorizationUrl }` + cookies. */
async function startGoogle(
  request: Request,
  env: CloudEnv,
  opts: { setCookie?: string; mode: 'redirect' | 'json' },
): Promise<Response> {
  const state = randomToken();
  const authorizationUrl = googleAuthorizationUrl(request, env, state);
  const secure = isSecureRequest(request);
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', cookieHeader(OAUTH_STATE_COOKIE, state, { maxAge: 600, secure }));
  if (opts.setCookie) headers.append('Set-Cookie', opts.setCookie);

  if (opts.mode === 'json') {
    headers.set('Content-Type', 'application/json');
    return new Response(JSON.stringify({ authorizationUrl }), { status: 200, headers });
  }

  headers.set('Location', authorizationUrl);
  return new Response(null, { status: 302, headers });
}

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!cloudConfigured(env).oauth) {
    return json({ error: 'Google sign-in is not configured yet.', configured: false }, 503);
  }
  if (turnstileConfigured(env)) {
    return json({ error: 'Complete the bot check, then sign in.', turnstileRequired: true }, 403);
  }
  return startGoogle(request, env, { mode: 'redirect' });
};

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!cloudConfigured(env).oauth) {
    return json({ error: 'Google sign-in is not configured yet.', configured: false }, 503);
  }
  let body: Record<string, unknown> = {};
  try { body = await request.json() as Record<string, unknown>; } catch { body = {}; }
  if (turnstileConfigured(env)) {
    const human = await requireHuman(request, env, 'signin', { turnstileToken: readTurnstileToken(request, body) });
    if (!human.ok) return human.response;
    return startGoogle(request, env, { mode: 'json', setCookie: human.setCookie });
  }
  return startGoogle(request, env, { mode: 'json' });
};
