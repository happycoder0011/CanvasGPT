import { describe, expect, it } from 'vitest';
import { signSession } from '../../client/src/lib/cloud/session';
import { requirePro, type CloudEnv, type D1Like, type UserRow } from './env';

function trackingDb(user: UserRow | null = null) {
  const calls: string[] = [];
  const db: D1Like = {
    prepare(query: string) {
      calls.push(query);
      return {
        bind() { return this; },
        first: async () => user,
        all: async () => ({ results: [] }),
        run: async () => ({}),
      };
    },
    batch: async (stmts) => Promise.all(stmts.map(async (s) => s.run())),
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

  it('lets the owner allowlist through to D1 even when session.pro is false', async () => {
    const { db, calls } = trackingDb({
      id: 'u1', email: 'sheetalsinghssr@gmail.com', name: null, avatar_url: null,
      is_pro: 0, created_at: '', updated_at: '',
    });
    const env: CloudEnv = { ...envBase, DB: db };
    const token = await signSession(env.SESSION_SECRET!, {
      uid: 'u1', email: 'sheetalsinghssr@gmail.com', exp: Math.floor(Date.now() / 1000) + 60, pro: false,
    });
    const res = await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases', {
      headers: { Cookie: `cg_session=${token}` },
    }), env);
    expect(res.ok).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('denies a removed allowlist email even with a stale session.pro flag', async () => {
    const user: UserRow = {
      id: 'u2', email: 'sheetalsinghnew@gmail.com', name: null, avatar_url: null,
      is_pro: 0, created_at: '', updated_at: '',
    };
    const { db, calls } = trackingDb(user);
    const env: CloudEnv = { ...envBase, DB: db };
    const token = await signSession(env.SESSION_SECRET!, {
      uid: 'u2', email: 'sheetalsinghnew@gmail.com',
      exp: Math.floor(Date.now() / 1000) + 60,
      pro: true, // stale: was allowlisted at an older login
    });
    const res = await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases', {
      headers: { Cookie: `cg_session=${token}` },
    }), env);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(403);
      const body = await res.response.json() as { isPro?: boolean };
      expect(body.isPro).toBe(false);
    }
    expect(calls.length).toBeGreaterThan(0); // confirms D1 is_pro, ignores cookie
  });

  it('allows a paid user when session.pro is true and users.is_pro is 1', async () => {
    const user: UserRow = {
      id: 'u3', email: 'paid@example.com', name: null, avatar_url: null,
      is_pro: 1, created_at: '', updated_at: '',
    };
    const { db } = trackingDb(user);
    const env: CloudEnv = { ...envBase, DB: db };
    const token = await signSession(env.SESSION_SECRET!, {
      uid: 'u3', email: 'paid@example.com', exp: Math.floor(Date.now() / 1000) + 60, pro: true,
    });
    const res = await requirePro(new Request('https://canvasgpt.pages.dev/api/sync/canvases', {
      headers: { Cookie: `cg_session=${token}` },
    }), env);
    expect(res.ok).toBe(true);
  });
});
