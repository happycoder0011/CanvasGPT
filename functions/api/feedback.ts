import { earlyAccessActive } from '../../client/src/lib/cloud/entitlement';
import { json, loadUser, requireSignedIn, userIsPro, type CloudEnv } from '../lib/env';
import { checkRateLimit, clientIp, jsonError, rateLimitKey } from '../lib/guard';

const FEEDBACK_MAX_LEN = 2000;

function feedbackRateKey(request: Request, userId: string): string {
  return `feedback:u:${userId}`;
}

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const gate = await requireSignedIn(request, env);
  if (!gate.ok) return gate.response;
  if (!env.DB) return json({ error: 'Cloud Sync is not configured yet.', configured: false }, 503);

  const limited = checkRateLimit(feedbackRateKey(request, gate.user.id), { limit: 5, windowMs: 3_600_000 });
  if (limited) return limited;

  const user = await loadUser(env, gate.user.id);
  if (!user || !userIsPro(user, env) || !earlyAccessActive(user.early_access_until)) {
    return json({ error: 'Feedback is available during an active early access period.', code: 'not_early_access' }, 403);
  }

  let body: { message?: string };
  try {
    body = await request.json() as { message?: string };
  } catch {
    return jsonError('Invalid JSON body.', 400);
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) return jsonError('Message is required.', 400);
  if (message.length > FEEDBACK_MAX_LEN) {
    return jsonError(`Message must be at most ${FEEDBACK_MAX_LEN} characters.`, 400);
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    'INSERT INTO feedback (id, user_id, message, created_at) VALUES (?, ?, ?, ?)',
  ).bind(id, user.id, message, createdAt).run();

  return json({ ok: true, id, createdAt });
};