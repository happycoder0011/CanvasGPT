import { describe, expect, it } from 'vitest';
import { DEFAULT_UPGRADE_CONTACT_EMAIL, upgradeContactEmail, upgradeMailto } from './upgrade';

describe('upgrade payment request helpers', () => {
  it('defaults the contact address to the owner', () => {
    expect(upgradeContactEmail(undefined)).toBe(DEFAULT_UPGRADE_CONTACT_EMAIL);
    expect(upgradeContactEmail('  Owner@Example.com ')).toBe('owner@example.com');
  });

  it('builds a mailto with the requester account filled in', () => {
    const href = upgradeMailto({ accountEmail: 'Buyer@Example.com' });
    expect(href.startsWith(`mailto:${DEFAULT_UPGRADE_CONTACT_EMAIL}?`)).toBe(true);
    expect(href).toContain(encodeURIComponent('Cloud Sync payment request'));
    expect(decodeURIComponent(href)).toContain('buyer@example.com');
  });
});
