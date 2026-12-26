import { json } from '../../lib/env';
import { humanCookieHeader, readTurnstileToken, turnstileConfigured, verifyTurnstileToken, type TurnstileEnv } from '../../lib/turnstile';

export const onRequestPost: PagesFunction<TurnstileEnv> = async ({ request, env }) => {
  if (!turnstileConfigured(env)) return json({ ok: true, configured: false });
  let body: Record<string, unknown> = {};
  try { body = await request.json() as Record<string, unknown>; } catch { body = {}; }
  const action = typeof body.action === 'string' ? body.action : 'session';
  const verified = await verifyTurnstileToken(request, env, readTurnstileToken(request, body), action);
  if (!verified.ok) return verified.response;
  const cookie = await humanCookieHeader(request, env);
  return json({ ok: true, configured: true }, 200, cookie ? { 'Set-Cookie': cookie } : {});
};
