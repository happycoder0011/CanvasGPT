import { cloudConfigured } from '../../../client/src/lib/cloud/entitlement';
import {
  OAUTH_STATE_COOKIE, SESSION_COOKIE, SESSION_TTL_SEC, clearCookieHeader, cookieHeader,
  isSecureRequest, parseCookies, signSession,
} from '../../../client/src/lib/cloud/session';
import { originOf, sessionProHint, type CloudEnv, type UserRow } from '../../lib/env';

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const origin = originOf(request);
  const secure = isSecureRequest(request);
  const fail = (reason: string) => redirect(`${origin}/app?auth=${encodeURIComponent(reason)}`, [
    clearCookieHeader(OAUTH_STATE_COOKIE, secure),
  ]);

  if (!cloudConfigured(env).ready) return fail('not-configured');

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(request.headers.get('Cookie'));
  if (!code || !state || !cookies[OAUTH_STATE_COOKIE] || cookies[OAUTH_STATE_COOKIE] !== state) {
    return fail('invalid-state');
  }

  const redirectUri = `${origin}/api/auth/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) return fail('token-exchange');
  const tokens = await tokenRes.json() as { access_token?: string };
  if (!tokens.access_token) return fail('token-exchange');

  const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) return fail('profile');
  const profile = await profileRes.json() as { sub?: string; email?: string; name?: string; picture?: string };
  if (!profile.sub || !profile.email) return fail('profile');

  const now = new Date().toISOString();
  const email = profile.email.trim().toLowerCase();
  const existing = await env.DB!.prepare(
    `SELECT id, email, name, avatar_url, is_pro, created_at, updated_at,
            dodo_customer_id, dodo_subscription_id, subscription_status,
            early_access_until, early_access_claimed_at
     FROM users WHERE email = ?`,
  )
    .bind(email)
    .first<UserRow>();

  let userId = existing?.id;
  if (existing) {
    await env.DB!.prepare('UPDATE users SET name = ?, avatar_url = ?, updated_at = ? WHERE id = ?')
      .bind(profile.name || existing.name, profile.picture || existing.avatar_url, now, existing.id)
      .run();
  } else {
    userId = profile.sub;
    await env.DB!.prepare(
      'INSERT INTO users (id, email, name, avatar_url, is_pro, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
    ).bind(userId, email, profile.name || null, profile.picture || null, now, now).run();
  }

  // Cache paid / early-access entitlement. Allowlist membership is re-checked per request.
  const rowForHint = existing ?? {
    id: userId!, email, name: null, avatar_url: null, is_pro: 0,
    created_at: now, updated_at: now, early_access_until: null, early_access_claimed_at: null,
  };
  const session = await signSession(env.SESSION_SECRET!, {
    uid: userId!,
    email,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
    pro: sessionProHint(rowForHint),
  });

  return redirect(`${origin}/app?auth=ok`, [
    cookieHeader(SESSION_COOKIE, session, { maxAge: SESSION_TTL_SEC, secure }),
    clearCookieHeader(OAUTH_STATE_COOKIE, secure),
  ]);
};
