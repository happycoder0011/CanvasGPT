/**
 * Shared GEMINI_API_KEY usage: durable D1 daily caps (per user + site-wide),
 * token input/output caps. Never log or return the API key.
 */
import type { D1Like } from './env';

export type SharedAiKind = 'inline' | 'agent';

export const SITE_USAGE_ID = '__site__';

/** Conservative defaults — override with Pages env vars. */
export const DEFAULT_USER_DAILY_LIMIT = 20;
export const DEFAULT_SITE_DAILY_LIMIT = 500;
export const DEFAULT_MAX_INPUT_TOKENS = 4_000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 2_048;

export interface AiUsageEnv {
  AI_SHARED_USER_DAILY_LIMIT?: string;
  AI_SHARED_SITE_DAILY_LIMIT?: string;
  AI_SHARED_MAX_INPUT_TOKENS?: string;
  AI_SHARED_MAX_OUTPUT_TOKENS?: string;
  GEMINI_API_KEY?: string;
  /** When "0" or "false", shared Gemini is off for the map agent. Default: on when key is set. */
  AGENT_ALLOW_SHARED_GEMINI?: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function userDailyLimit(env: AiUsageEnv): number {
  return parsePositiveInt(env.AI_SHARED_USER_DAILY_LIMIT, DEFAULT_USER_DAILY_LIMIT);
}

export function siteDailyLimit(env: AiUsageEnv): number {
  return parsePositiveInt(env.AI_SHARED_SITE_DAILY_LIMIT, DEFAULT_SITE_DAILY_LIMIT);
}

export function maxInputTokens(env: AiUsageEnv): number {
  return parsePositiveInt(env.AI_SHARED_MAX_INPUT_TOKENS, DEFAULT_MAX_INPUT_TOKENS);
}

export function maxOutputTokens(env: AiUsageEnv): number {
  return parsePositiveInt(env.AI_SHARED_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS);
}

/** Rough token estimate from character length (no tokenizer dependency). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function utcDay(iso = new Date().toISOString()): string {
  return iso.slice(0, 10);
}

/**
 * Shared Gemini for the map agent: on when GEMINI_API_KEY is set, unless
 * AGENT_ALLOW_SHARED_GEMINI is explicitly "0" or "false".
 * (Legacy "1"/"true" still enables.)
 */
export function sharedGeminiEnabled(env: AiUsageEnv): boolean {
  if (!(env.GEMINI_API_KEY || '').trim()) return false;
  const flag = (env.AGENT_ALLOW_SHARED_GEMINI ?? '').trim();
  if (!flag) return true;
  if (/^(0|false|no|off)$/i.test(flag)) return false;
  return /^(1|true|yes|on)$/i.test(flag);
}

export async function readUsageCount(
  db: D1Like,
  userId: string,
  kind: SharedAiKind,
  day = utcDay(),
): Promise<number> {
  const row = await db.prepare(
    'SELECT count FROM ai_usage_daily WHERE user_id = ? AND day = ? AND kind = ?',
  ).bind(userId, day, kind).first<{ count: number }>();
  return row?.count ?? 0;
}

export async function remainingForUser(
  db: D1Like,
  env: AiUsageEnv,
  userId: string,
  kind: SharedAiKind,
  day = utcDay(),
): Promise<{ userRemaining: number; userLimit: number; siteRemaining: number; siteLimit: number }> {
  const userLimit = userDailyLimit(env);
  const siteLimit = siteDailyLimit(env);
  const [userUsed, siteUsed] = await Promise.all([
    readUsageCount(db, userId, kind, day),
    readUsageCount(db, SITE_USAGE_ID, kind, day),
  ]);
  return {
    userRemaining: Math.max(0, userLimit - userUsed),
    userLimit,
    siteRemaining: Math.max(0, siteLimit - siteUsed),
    siteLimit,
  };
}

async function bumpIfUnder(
  db: D1Like,
  userId: string,
  day: string,
  kind: SharedAiKind,
  limit: number,
): Promise<number | null> {
  await db.prepare(
    'INSERT OR IGNORE INTO ai_usage_daily (user_id, day, kind, count) VALUES (?, ?, ?, 0)',
  ).bind(userId, day, kind).run();

  const bump = await db.prepare(
    'UPDATE ai_usage_daily SET count = count + 1 WHERE user_id = ? AND day = ? AND kind = ? AND count < ?',
  ).bind(userId, day, kind, limit).run() as { meta?: { changes?: number } };

  if (!bump.meta?.changes) return null;
  return readUsageCount(db, userId, kind, day);
}

async function decrement(
  db: D1Like,
  userId: string,
  day: string,
  kind: SharedAiKind,
): Promise<void> {
  await db.prepare(
    'UPDATE ai_usage_daily SET count = MAX(0, count - 1) WHERE user_id = ? AND day = ? AND kind = ?',
  ).bind(userId, day, kind).run();
}

export type ConsumeResult =
  | { ok: true; userRemaining: number; userLimit: number }
  | { ok: false; code: 'user_cap' | 'site_cap'; userRemaining: number; userLimit: number };

/**
 * Atomically consume one shared-key request for the user and the site.
 * Rolls back the site increment if the user cap fails.
 */
export async function consumeSharedAi(
  db: D1Like,
  env: AiUsageEnv,
  userId: string,
  kind: SharedAiKind,
  day = utcDay(),
): Promise<ConsumeResult> {
  const userLimit = userDailyLimit(env);
  const siteLimit = siteDailyLimit(env);

  const siteCount = await bumpIfUnder(db, SITE_USAGE_ID, day, kind, siteLimit);
  if (siteCount === null) {
    const rem = await remainingForUser(db, env, userId, kind, day);
    return { ok: false, code: 'site_cap', userRemaining: rem.userRemaining, userLimit };
  }

  const userCount = await bumpIfUnder(db, userId, day, kind, userLimit);
  if (userCount === null) {
    await decrement(db, SITE_USAGE_ID, day, kind);
    const rem = await remainingForUser(db, env, userId, kind, day);
    return { ok: false, code: 'user_cap', userRemaining: rem.userRemaining, userLimit };
  }

  return { ok: true, userRemaining: Math.max(0, userLimit - userCount), userLimit };
}

export function inputWithinTokenCap(text: string, env: AiUsageEnv): boolean {
  return estimateTokens(text) <= maxInputTokens(env);
}

export function sharedCapErrorMessage(code: 'user_cap' | 'site_cap'): string {
  return code === 'site_cap'
    ? 'Free Gemini is at today’s site limit. Add your own AI key or continue offline.'
    : 'You have used today’s free Gemini notes. Add your own AI key or continue offline.';
}
