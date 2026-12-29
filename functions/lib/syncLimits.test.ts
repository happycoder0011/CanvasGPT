import { describe, expect, it } from 'vitest';
import { MAX_BYTES_PER_ACCOUNT, MAX_CANVASES_PER_ACCOUNT } from '../../client/src/lib/cloud/limits';
import { assertWithinCaps } from './syncLimits';
import type { CloudEnv, D1Like } from './env';

function usageDb(count: number, bytes: number) {
  const db: D1Like = {
    prepare() {
      return {
        bind() { return this; },
        first: async () => ({ canvas_count: count, byte_total: bytes }),
        all: async () => ({ results: [] }),
        run: async () => ({}),
      };
    },
  };
  return db;
}

describe('assertWithinCaps', () => {
  it('rejects a new canvas when the account is at the count cap', async () => {
    const env = { DB: usageDb(MAX_CANVASES_PER_ACCOUNT, 0) } as CloudEnv;
    const res = await assertWithinCaps(env, 'u1', { previousBytes: 0, nextBytes: 10, isNew: true });
    expect(res?.status).toBe(413);
    const body = await res!.json() as { code?: string };
    expect(body.code).toBe('canvas_limit');
  });

  it('rejects when replacing would exceed the byte cap', async () => {
    const env = { DB: usageDb(1, MAX_BYTES_PER_ACCOUNT - 100) } as CloudEnv;
    const res = await assertWithinCaps(env, 'u1', {
      previousBytes: 50,
      nextBytes: 200,
      isNew: false,
    });
    expect(res?.status).toBe(413);
    const body = await res!.json() as { code?: string };
    expect(body.code).toBe('storage_limit');
  });

  it('allows an in-place shrink or equal-size replace', async () => {
    const env = { DB: usageDb(1, 1_000) } as CloudEnv;
    const res = await assertWithinCaps(env, 'u1', {
      previousBytes: 1_000,
      nextBytes: 900,
      isNew: false,
    });
    expect(res).toBeNull();
  });
});
