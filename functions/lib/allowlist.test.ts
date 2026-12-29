import { describe, expect, it } from 'vitest';
import { resolveProAllowlist, SERVER_DEFAULT_PRO_ALLOWLIST } from './allowlist';
import { hasCloudSync, isAllowlisted } from '../../client/src/lib/cloud/entitlement';

describe('server Pro allowlist', () => {
  it('defaults free Cloud Sync to the owner account only', () => {
    const resolved = resolveProAllowlist(undefined);
    expect(SERVER_DEFAULT_PRO_ALLOWLIST).toEqual(['sheetalsinghssr@gmail.com']);
    expect(hasCloudSync({ email: 'SheetalSinghSSR@gmail.com', isPro: 0, allowlist: resolved })).toBe(true);
    expect(hasCloudSync({ email: 'sheetalsinghnew@gmail.com', isPro: 0, allowlist: resolved })).toBe(false);
    expect(isAllowlisted('someone@example.com', resolved)).toBe(false);
  });

  it('honours PRO_ALLOWLIST_EMAILS when set', () => {
    const resolved = resolveProAllowlist('Ada@Example.com, bob@example.com');
    expect(hasCloudSync({ email: 'ada@example.com', isPro: 0, allowlist: resolved })).toBe(true);
    expect(hasCloudSync({ email: 'sheetalsinghssr@gmail.com', isPro: 0, allowlist: resolved })).toBe(false);
  });
});
