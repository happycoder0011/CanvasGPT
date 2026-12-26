import { describe, expect, it } from 'vitest';
import { parseCookies, signSession, verifySession } from './session';

describe('session tokens', () => {
  it('round-trips a signed payload', async () => {
    const token = await signSession('test-secret', { uid: 'u1', email: 'a@b.c', exp: Math.floor(Date.now() / 1000) + 60 });
    const payload = await verifySession('test-secret', token);
    expect(payload?.uid).toBe('u1');
    expect(payload?.email).toBe('a@b.c');
  });

  it('rejects a tampered or expired token', async () => {
    const token = await signSession('test-secret', { uid: 'u1', email: 'a@b.c', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(await verifySession('other-secret', token)).toBeNull();
    expect(await verifySession('test-secret', token + 'x')).toBeNull();
    const expired = await signSession('test-secret', { uid: 'u1', email: 'a@b.c', exp: Math.floor(Date.now() / 1000) - 5 });
    expect(await verifySession('test-secret', expired)).toBeNull();
  });

  it('parses cookies', () => {
    expect(parseCookies('a=1; cg_session=abc.def; Path=/')).toEqual({ a: '1', cg_session: 'abc.def', Path: '/' });
  });
});
