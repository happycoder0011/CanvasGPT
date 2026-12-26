import { describe, expect, it } from 'vitest';
import { cloudConfigured, hasCloudSync, parseAllowlist } from './entitlement';

describe('Cloud Sync entitlement', () => {
  it('opens Cloud Sync for the Sheetal Singh SSR allowlist by default', () => {
    expect(hasCloudSync({ email: 'SheetalSinghSSR@gmail.com', isPro: 0 })).toBe(true);
    expect(hasCloudSync({ email: 'sheetalsinghnew@gmail.com', isPro: 0 })).toBe(true);
    expect(hasCloudSync({ email: 'someone@example.com', isPro: 0 })).toBe(false);
    expect(hasCloudSync({ email: 'someone@example.com', isPro: 1 })).toBe(true);
  });

  it('honours PRO_ALLOWLIST_EMAILS when set', () => {
    expect(parseAllowlist('Ada@Example.com, bob@example.com')).toEqual(['ada@example.com', 'bob@example.com']);
    expect(hasCloudSync({ email: 'ada@example.com', isPro: 0, allowlist: 'ada@example.com' })).toBe(true);
    expect(hasCloudSync({ email: 'sheetalsinghssr@gmail.com', isPro: 0, allowlist: 'ada@example.com' })).toBe(false);
  });

  it('treats missing D1 or OAuth env as not configured', () => {
    expect(cloudConfigured({}).ready).toBe(false);
    expect(cloudConfigured({ DB: {}, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 'x' }).ready).toBe(true);
  });
});
