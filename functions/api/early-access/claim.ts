import {
  SESSION_COOKIE, SESSION_TTL_SEC, cookieHeader, isSecureRequest, signSession,
} from '../../../client/src/lib/cloud/session';
import { claimEarlyAccess } from '../../lib/earlyAccess';
import {
  json, loadUser, requireSignedIn, sessionProHint, statusPayload, userIsPro, type CloudEnv,
} from '../../lib/env';

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const gate = await requireSignedIn(request, env);
  if (!gate.ok) return gate.response;
  if (!env.DB) return json({ error: 'Cloud Sync is not configured yet.', configured: false }, 503);

  const full = await loadUser(env, gate.user.id);
  if (!full) return json({ error: 'Sign in with Google to continue.', signedIn: false }, 401);

  const result = await claimEarlyAccess(env.DB, full, env);
  if (!result.ok) {
    const status = await statusPayload(env, full);
    if (result.code === 'full') {
      return json({ error: 'All early access spots are claimed.', code: 'full', ...status }, 409);
    }
    if (result.code === 'expired') {
      return json({ error: 'Your early access period has ended.', code: 'expired', ...status }, 403);
    }
    return json({ error: 'Could not claim early access.', code: result.code, ...status }, 400);
  }

  const refreshed = await loadUser(env, full.id);
  const session = await signSession(env.SESSION_SECRET!, {
    uid: gate.session.uid,
    email: gate.session.email,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
    pro: refreshed ? sessionProHint(refreshed) : sessionProHint(full),
  });

  const status = await statusPayload(env, refreshed ?? full);
  const headers: Record<string, string> = {
    'Set-Cookie': cookieHeader(SESSION_COOKIE, session, {
      maxAge: SESSION_TTL_SEC,
      secure: isSecureRequest(request),
    }),
  };

  return json({
    ...status,
    code: result.code,
    earlyAccessUntil: result.until,
    earlyAccessActive: userIsPro({ ...full, early_access_until: result.until }, env),
    user: refreshed ? {
      id: refreshed.id,
      email: refreshed.email,
      name: refreshed.name,
      avatarUrl: refreshed.avatar_url,
      isPro: userIsPro(refreshed, env),
      earlyAccessUntil: refreshed.early_access_until ?? result.until,
    } : null,
  }, 200, headers);
};