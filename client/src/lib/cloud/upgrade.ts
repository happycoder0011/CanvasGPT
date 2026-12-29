/** Payment-request helpers for Cloud Sync (no payment processor yet). */

/** Same public inbox as sidebar / README feedback — never the owner allowlist address. */
export const DEFAULT_UPGRADE_CONTACT_EMAIL = 'sheetalsinghnew@gmail.com';

export function upgradeContactEmail(raw?: string | null): string {
  const trimmed = (raw ?? '').trim().toLowerCase();
  return trimmed || DEFAULT_UPGRADE_CONTACT_EMAIL;
}

export function upgradeMailto(opts: {
  contactEmail?: string | null;
  accountEmail: string;
}): string {
  const to = upgradeContactEmail(opts.contactEmail);
  const subject = encodeURIComponent('CanvasGPT Cloud Sync payment request');
  const body = encodeURIComponent(
    `Hi,\n\nI'd like to pay for CanvasGPT Cloud Sync ($10).\n\nMy signed-in account: ${opts.accountEmail.trim().toLowerCase()}\n\nThanks.`,
  );
  return `mailto:${to}?subject=${subject}&body=${body}`;
}
