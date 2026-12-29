import { earlyAccessActive, hasCloudSync } from '../../client/src/lib/cloud/entitlement';
import { isOwnerAllowlisted, resolveProAllowlist } from './allowlist';
import type { CloudEnv, D1Like, UserRow } from './env';

export function earlyAccessLimit(env: CloudEnv): number {
  const raw = env.EARLY_ACCESS_LIMIT;
  if (raw === undefined || raw === '') return 100;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 100;
}

export function earlyAccessDays(env: CloudEnv): number {
  const raw = env.EARLY_ACCESS_DAYS;
  if (raw === undefined || raw === '') return 90;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 90;
}

export interface EarlyAccessMeta {
  claimed_count: number;
}

export async function readEarlyAccessMeta(db: D1Like): Promise<EarlyAccessMeta> {
  const row = await db.prepare('SELECT claimed_count FROM early_access_meta WHERE id = 1')
    .first<EarlyAccessMeta>();
  return row ?? { claimed_count: 0 };
}

export function earlyAccessRemaining(meta: EarlyAccessMeta, limit: number): number {
  return Math.max(0, limit - meta.claimed_count);
}

export type ClaimResult =
  | { ok: true; code: 'claimed' | 'already_claimed' | 'already_owner'; until: string; claimedAt: string }
  | { ok: false; code: 'full' | 'expired' | 'not_configured' };

export async function claimEarlyAccess(
  db: D1Like,
  user: UserRow & { early_access_until?: string | null; early_access_claimed_at?: string | null },
  env: CloudEnv,
): Promise<ClaimResult> {
  const allowlist = resolveProAllowlist(env.PRO_ALLOWLIST_EMAILS);
  const now = new Date();
  const nowIso = now.toISOString();

  if (isOwnerAllowlisted(user.email, allowlist)) {
    const days = earlyAccessDays(env);
    const until = user.early_access_until && earlyAccessActive(user.early_access_until)
      ? user.early_access_until
      : new Date(now.getTime() + days * 86_400_000).toISOString();
    if (!user.early_access_until || !earlyAccessActive(user.early_access_until)) {
      await db.prepare(
        'UPDATE users SET early_access_until = ?, early_access_claimed_at = COALESCE(early_access_claimed_at, ?), updated_at = ? WHERE id = ?',
      ).bind(until, nowIso, nowIso, user.id).run();
    }
    return { ok: true, code: 'already_owner', until, claimedAt: user.early_access_claimed_at || nowIso };
  }

  const existingClaim = await db.prepare(
    'SELECT expires_at, claimed_at FROM early_access_claims WHERE user_id = ?',
  ).bind(user.id).first<{ expires_at: string; claimed_at: string }>();

  if (existingClaim) {
    if (earlyAccessActive(existingClaim.expires_at)) {
      return {
        ok: true,
        code: 'already_claimed',
        until: existingClaim.expires_at,
        claimedAt: existingClaim.claimed_at,
      };
    }
    return { ok: false, code: 'expired' };
  }

  const limit = earlyAccessLimit(env);
  const days = earlyAccessDays(env);
  const until = new Date(now.getTime() + days * 86_400_000).toISOString();

  const bump = await db.prepare(
    'UPDATE early_access_meta SET claimed_count = claimed_count + 1 WHERE id = 1 AND claimed_count < ?',
  ).bind(limit).run() as { meta?: { changes?: number } };

  if (!bump.meta?.changes) {
    const meta = await readEarlyAccessMeta(db);
    if (meta.claimed_count >= limit) return { ok: false, code: 'full' };
    return { ok: false, code: 'full' };
  }

  await db.batch([
    db.prepare(
      'INSERT OR REPLACE INTO early_access_claims (user_id, claimed_at, expires_at) VALUES (?, ?, ?)',
    ).bind(user.id, nowIso, until),
    db.prepare(
      'UPDATE users SET early_access_until = ?, early_access_claimed_at = ?, updated_at = ? WHERE id = ?',
    ).bind(until, nowIso, nowIso, user.id),
  ]);

  return { ok: true, code: 'claimed', until, claimedAt: nowIso };
}

export function userRowEntitled(
  user: UserRow & { early_access_until?: string | null },
  env: CloudEnv,
): boolean {
  return hasCloudSync({
    email: user.email,
    isPro: user.is_pro,
    allowlist: resolveProAllowlist(env.PRO_ALLOWLIST_EMAILS),
    earlyAccessUntil: user.early_access_until ?? null,
  });
}