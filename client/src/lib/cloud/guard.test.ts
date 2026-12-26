import { describe, expect, it } from 'vitest';
import { signHuman, verifyHuman, signSession, verifySession } from './session';

describe('human verification cookie', () => {
  it('accepts a fresh signed cookie and rejects expiry or tampering', async () => {
    const token = await signHuman('human-secret', 1_000_000);
    expect(await verifyHuman('human-secret', token, 1_000_000)).toBe(true);
    expect(await verifyHuman('other', token, 1_000_000)).toBe(false);
    expect(await verifyHuman('human-secret', token, 1_000_000 + 3 * 60 * 60 * 1000)).toBe(false);
  });
});

describe('session pro flag', () => {
  it('round-trips the cached Pro bit used by the pre-D1 gate', async () => {
    const token = await signSession('s', { uid: 'u', email: 'a@b.c', exp: Math.floor(Date.now() / 1000) + 60, pro: true });
    const payload = await verifySession('s', token);
    expect(payload?.pro).toBe(true);
  });
});
