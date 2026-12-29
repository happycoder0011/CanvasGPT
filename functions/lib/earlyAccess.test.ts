import { describe, expect, it } from 'vitest';
import { claimEarlyAccess, earlyAccessDays, earlyAccessLimit, earlyAccessRemaining } from './earlyAccess';
import type { CloudEnv, D1Like, D1Prepared, UserRow } from './env';

function memoryDb(initialMeta = 0) {
  const meta = { claimed_count: initialMeta };
  const claims = new Map<string, { claimed_at: string; expires_at: string }>();
  const users = new Map<string, UserRow>();
  let pending: { sql: string; values: unknown[] } | null = null;

  const finish = async (sql: string, values: unknown[]) => {
    if (sql.includes('FROM early_access_meta')) {
      return { claimed_count: meta.claimed_count };
    }
    if (sql.includes('FROM early_access_claims')) {
      const row = claims.get(String(values[0]));
      return row ? { expires_at: row.expires_at, claimed_at: row.claimed_at } : null;
    }
    if (sql.startsWith('UPDATE early_access_meta')) {
      const limit = Number(values[0]);
      if (meta.claimed_count < limit) {
        meta.claimed_count += 1;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (sql.includes('INSERT OR REPLACE INTO early_access_claims') || sql.includes('INSERT OR REPLACE INTO early_access_claims'.toLowerCase())) {
      claims.set(String(values[0]), { claimed_at: String(values[1]), expires_at: String(values[2]) });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('early_access_claims')) {
      claims.set(String(values[0]), { claimed_at: String(values[1]), expires_at: String(values[2]) });
      return { meta: { changes: 1 } };
    }
    if (sql.includes('UPDATE users SET early_access_until')) {
      const id = String(values[values.length - 1]);
      const user = users.get(id);
      if (user) {
        user.early_access_until = String(values[0]);
        user.early_access_claimed_at = String(values[1]);
      }
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 1 } };
  };

  const db: D1Like = {
    prepare(query: string): D1Prepared {
      const sql = query.replace(/\s+/g, ' ').trim();
      const stmt: D1Prepared & { _sql: string; _values: unknown[] } = {
        _sql: sql,
        _values: [],
        bind(...values: unknown[]) {
          stmt._values = values;
          return stmt;
        },
        first: async <T>() => (await finish(stmt._sql, stmt._values)) as T,
        all: async () => ({ results: [] }),
        run: async () => finish(stmt._sql, stmt._values),
      };
      return stmt;
    },
    async batch(stmts) {
      const out = [];
      for (const stmt of stmts) {
        out.push(await stmt.run());
      }
      return out;
    },
  };

  return { db, meta, claims, users, pending };
}

describe('earlyAccess helpers', () => {
  it('defaults limit and days', () => {
    expect(earlyAccessLimit({} as CloudEnv)).toBe(100);
    expect(earlyAccessDays({} as CloudEnv)).toBe(90);
    expect(earlyAccessRemaining({ claimed_count: 3 }, 100)).toBe(97);
  });

  it('claims a slot and skips the counter for the owner allowlist', async () => {
    const { db, meta, users, claims } = memoryDb();
    const owner: UserRow = {
      id: 'owner',
      email: 'sheetalsinghssr@gmail.com',
      name: null,
      avatar_url: null,
      is_pro: 0,
      created_at: '',
      updated_at: '',
    };
    users.set(owner.id, owner);
    const env = { DB: db } as CloudEnv;
    const result = await claimEarlyAccess(db, owner, env);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.code).toBe('already_owner');
    expect(meta.claimed_count).toBe(0);
    expect(claims.size).toBe(0);

    const free: UserRow = {
      id: 'u1',
      email: 'free@example.com',
      name: null,
      avatar_url: null,
      is_pro: 0,
      created_at: '',
      updated_at: '',
    };
    users.set(free.id, free);
    const claimed = await claimEarlyAccess(db, free, env);
    expect(claimed.ok).toBe(true);
    if (claimed.ok) expect(claimed.code).toBe('claimed');
    expect(meta.claimed_count).toBe(1);
    expect(claims.has('u1')).toBe(true);
  });
});
