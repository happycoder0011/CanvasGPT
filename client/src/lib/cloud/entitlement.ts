/** Cloud Sync entitlement: paid Pro flag, early access window, or an allowlisted email. */

/**
 * Empty on purpose: free-access emails must not ship in the client bundle.
 * Pages Functions apply `SERVER_DEFAULT_PRO_ALLOWLIST` via `resolveProAllowlist`.
 */
export const DEFAULT_PRO_ALLOWLIST: readonly string[] = [];

export function parseAllowlist(raw: string | undefined | null): string[] {
  if (!raw || !raw.trim()) return [...DEFAULT_PRO_ALLOWLIST];
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowlisted(email: string, rawAllowlist?: string | null): boolean {
  return parseAllowlist(rawAllowlist).includes(email.trim().toLowerCase());
}

export function earlyAccessActive(until?: string | null, now = Date.now()): boolean {
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now;
}

export function hasCloudSync(opts: {
  email: string;
  isPro: boolean | number;
  allowlist?: string | null;
  earlyAccessUntil?: string | null;
  now?: number;
}): boolean {
  if (opts.isPro === true || opts.isPro === 1) return true;
  if (earlyAccessActive(opts.earlyAccessUntil, opts.now)) return true;
  return isAllowlisted(opts.email, opts.allowlist);
}

export function cloudConfigured(env: {
  DB?: unknown;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
}): { db: boolean; oauth: boolean; ready: boolean } {
  const db = !!env.DB;
  const oauth = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
  return { db, oauth, ready: db && oauth };
}
