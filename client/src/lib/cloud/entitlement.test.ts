import { describe, expect, it } from 'vitest';
import { cloudConfigured, earlyAccessActive, hasCloudSync, parseAllowlist } from './entitlement';

describe('Cloud Sync entitlement', () => {
  it('does not hardcode free emails in the shared client module', () => {
    expect(hasCloudSync({ email: 'SheetalSinghSSR@gmail.com', isPro: 0 })).toBe(false);
    expect(hasCloudSync({ email: 'sheetalsinghnew@gmail.com', isPro: 0 })).toBe(false);
    expect(hasCloudSync({ email: 'someone@example.com', isPro: 0 })).toBe(false);
    expect(hasCloudSync({ email: 'someone@example.com', isPro: 1 })).toBe(true);
  });

  it('honours an explicit allowlist string (server supplies the default)', () => {
    expect(parseAllowlist('Ada@Example.com, bob@example.com')).toEqual(['ada@example.com', 'bob@example.com']);
    expect(hasCloudSync({ email: 'ada@example.com', isPro: 0, allowlist: 'ada@example.com' })).toBe(true);
    expect(hasCloudSync({ email: 'sheetalsinghssr@gmail.com', isPro: 0, allowlist: 'ada@example.com' })).toBe(false);
  });

  it('grants Cloud Sync while early access is unexpired', () => {
    const until = new Date(Date.now() + 60_000).toISOString();
    expect(earlyAccessActive(until)).toBe(true);
    expect(hasCloudSync({ email: 'free@example.com', isPro: 0, earlyAccessUntil: until })).toBe(true);
    expect(hasCloudSync({
      email: 'free@example.com',
      isPro: 0,
      earlyAccessUntil: new Date(Date.now() - 1000).toISOString(),
    })).toBe(false);
  });

  it('treats missing D1 or OAuth env as not configured', () => {
    expect(cloudConfigured({}).ready).toBe(false);
    expect(cloudConfigured({ DB: {}, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 'x' }).ready).toBe(true);
  });
});
