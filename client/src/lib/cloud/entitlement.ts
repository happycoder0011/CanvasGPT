/** Cloud Sync entitlement: paid Pro flag or an allowlisted email. Local canvases never consult this. */

/** Only the owner gets free Cloud Sync by default. */
export const DEFAULT_PRO_ALLOWLIST = [
  'sheetalsinghssr@gmail.com',
] as const;

export function parseAllowlist(raw: string | undefined | null): string[] {
  const source = (raw && raw.trim()) ? raw : DEFAULT_PRO_ALLOWLIST.join(',');
  return source
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowlisted(email: string, rawAllowlist?: string | null): boolean {
  return parseAllowlist(rawAllowlist).includes(email.trim().toLowerCase());
}

export function hasCloudSync(opts: { email: string; isPro: boolean | number; allowlist?: string | null }): boolean {
  if (opts.isPro === true || opts.isPro === 1) return true;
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
