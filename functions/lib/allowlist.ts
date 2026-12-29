/**
 * Server-only free Cloud Sync allowlist.
 * Keep owner emails here — never import this module from client UI code, or the
 * address will ship in the Vite bundle under dist/.
 */
export const SERVER_DEFAULT_PRO_ALLOWLIST = [
  'sheetalsinghssr@gmail.com',
] as const;

/** Resolve Pages secret or fall back to the owner-only default. */
export function resolveProAllowlist(raw?: string | null): string {
  return (raw && raw.trim()) ? raw : SERVER_DEFAULT_PRO_ALLOWLIST.join(',');
}

/** True when the email is both a hard-coded owner and present in the resolved allowlist. */
export function isOwnerAllowlisted(email: string, resolvedAllowlist: string): boolean {
  const lower = email.trim().toLowerCase();
  if (!SERVER_DEFAULT_PRO_ALLOWLIST.some((o) => o.toLowerCase() === lower)) return false;
  return resolvedAllowlist.split(',').map((s) => s.trim().toLowerCase()).includes(lower);
}
