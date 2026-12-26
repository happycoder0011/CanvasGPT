import { describe, expect, it } from 'vitest';
import { signSession } from '../../client/src/lib/cloud/session';
import { requirePro, type CloudEnv, type D1Like } from './env';

function trackingDb() {
  const calls: string[] = [];
  const db: D1Like = {
    prepare(query: string) {
      calls.push(query);
      return {
        bind() { return this; },
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({}),
      };
    },
  };
  return { db, calls };
}

const envBase = {
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  SESSION_SECRET: 'session-secret',
};

describe('pre-D1 Cloud Sync gate', () => {
  it('returns 401 without touching D1 when the session cookie is missing', async () => {
    const { db, calls } = trackingDb();
    const env: CloudEnv = { ...envBase, DB: db };
    const res = await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases'), env);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('returns 403 without touching D1 when the signed-in user is not Pro', async () => {
    const { db, calls } = trackingDb();
    const env: CloudEnv = { ...envBase, DB: db };
    const token = await signSession(env.SESSION_SECRET!, {
      uid: 'u1', email: 'free@example.com', exp: Math.floor(Date.now() / 1000) + 60, pro: false,
    });
    const res = await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases', {
      headers: { Cookie: `cg_session=${token}` },
    }), env);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('lets the Sheetal Singh SSR allowlist through to D1', async () => {
    const { db, calls } = trackingDb();
    const env: CloudEnv = { ...envBase, DB: db };
    const token = await signSession(env.SESSION_SECRET!, {
      uid: 'u1', email: 'sheetalsinghssr@gmail.com', exp: Math.floor(Date.now() / 1000) + 60, pro: false,
    });
    await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases', {
      headers: { Cookie: `cg_session=${token}` },
    }), env);
    expect(calls.length).toBeGreaterThan(0);
  });
});
