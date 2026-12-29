import { describe, expect, it } from 'vitest';
import {
  consumeSharedAi,
  estimateTokens,
  remainingForUser,
  sharedGeminiEnabled,
  userDailyLimit,
  SITE_USAGE_ID,
  type AiUsageEnv,
} from './aiUsage';
import type { D1Like, D1Prepared } from './env';

function memoryDb() {
  const rows = new Map<string, number>();
  const key = (userId: string, day: string, kind: string) => `${userId}|${day}|${kind}`;

  const db: D1Like = {
    prepare(query: string): D1Prepared {
      const sql = query.replace(/\s+/g, ' ').trim();
      const stmt: D1Prepared & { _values: unknown[] } = {
        _values: [],
        bind(...values: unknown[]) {
          stmt._values = values;
          return stmt;
        },
        async first<T>() {
          const [userId, day, kind] = stmt._values as string[];
          const count = rows.get(key(userId, day, kind)) ?? 0;
          if (sql.includes('SELECT count')) return { count } as T;
          return null;
        },
        async all() { return { results: [] }; },
        async run() {
          const v = stmt._values;
          if (sql.startsWith('INSERT OR IGNORE')) {
            const [userId, day, kind] = v as string[];
            const k = key(userId, day, kind);
            if (!rows.has(k)) rows.set(k, 0);
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith('UPDATE ai_usage_daily SET count = count + 1')) {
            const [userId, day, kind, limit] = v as [string, string, string, number];
            const k = key(userId, day, kind);
            const cur = rows.get(k) ?? 0;
            if (cur < limit) {
              rows.set(k, cur + 1);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes('MAX(0, count - 1)')) {
            const [userId, day, kind] = v as string[];
            const k = key(userId, day, kind);
            rows.set(k, Math.max(0, (rows.get(k) ?? 0) - 1));
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
    async batch(stmts) {
      return Promise.all(stmts.map((s) => s.run()));
    },
  };

  return { db, rows, key };
}

describe('aiUsage', () => {
  it('enables shared Gemini when the key is set unless explicitly denied', () => {
    expect(sharedGeminiEnabled({})).toBe(false);
    expect(sharedGeminiEnabled({ GEMINI_API_KEY: 'g' })).toBe(true);
    expect(sharedGeminiEnabled({ GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: '1' })).toBe(true);
    expect(sharedGeminiEnabled({ GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: '0' })).toBe(false);
    expect(sharedGeminiEnabled({ GEMINI_API_KEY: 'g', AGENT_ALLOW_SHARED_GEMINI: 'false' })).toBe(false);
  });

  it('estimates tokens conservatively from character length', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('a'.repeat(40))).toBe(10);
  });

  it('consumes user and site quotas atomically and rolls back site on user cap', async () => {
    const { db, rows, key } = memoryDb();
    const env: AiUsageEnv = {
      GEMINI_API_KEY: 'g',
      AI_SHARED_USER_DAILY_LIMIT: '2',
      AI_SHARED_SITE_DAILY_LIMIT: '10',
    };
    const day = '2026-03-29';
    const a = await consumeSharedAi(db, env, 'u1', 'agent', day);
    expect(a.ok).toBe(true);
    const b = await consumeSharedAi(db, env, 'u1', 'agent', day);
    expect(b.ok).toBe(true);
    const c = await consumeSharedAi(db, env, 'u1', 'agent', day);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.code).toBe('user_cap');
    expect(rows.get(key(SITE_USAGE_ID, day, 'agent'))).toBe(2);

    const rem = await remainingForUser(db, env, 'u1', 'agent', day);
    expect(rem.userRemaining).toBe(0);
    expect(userDailyLimit(env)).toBe(2);
  });
});
