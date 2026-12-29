import { upgradeContactEmail, upgradeMailto } from '../../../client/src/lib/cloud/upgrade';
import { json, requireSignedIn, type CloudEnv } from '../../lib/env';

/**
 * Record that a signed-in user wants to pay for Cloud Sync, and return a
 * prefilled mailto so their mail app can notify the owner.
 * At most one row per user_id (INSERT OR IGNORE / upsert keeps the first created_at).
 */
export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const gate = await requireSignedIn(request, env);
  if (!gate.ok) return gate.response;

  const now = new Date().toISOString();
  const email = gate.user.email.trim().toLowerCase();

  // One row per user — uniqueness is the durable rate limit; API guardrails add burst control.
  await env.DB!.prepare(
    `INSERT INTO upgrade_requests (user_id, email, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
  ).bind(gate.user.id, email, now).run();

  const contact = upgradeContactEmail(env.UPGRADE_CONTACT_EMAIL);
  return json({
    ok: true,
    recorded: true,
    upgradeContactEmail: contact,
    mailto: upgradeMailto({ contactEmail: contact, accountEmail: email }),
  });
};
