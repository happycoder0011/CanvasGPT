import { cloudConfigured, earlyAccessActive, hasCloudSync, isAllowlisted } from '../../client/src/lib/cloud/entitlement';
import { cloudSyncPriceSentence } from '../../client/src/lib/cloud/pricing';
import { upgradeContactEmail } from '../../client/src/lib/cloud/upgrade';
import {
  SESSION_COOKIE, parseCookies, verifySession, type SessionPayload,
} from '../../client/src/lib/cloud/session';
import { resolveProAllowlist } from './allowlist';
import { dodoConfigured, dodoPlansAvailable, type DodoEnv } from './dodo';
import {
  earlyAccessDays, earlyAccessLimit, earlyAccessRemaining, readEarlyAccessMeta,
} from './earlyAccess';
import { turnstilePublic, type TurnstileEnv } from './turnstile';

export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(query: string): D1Prepared;
  batch(stmts: D1Prepared[]): Promise<unknown[]>;
}

export interface CloudEnv extends TurnstileEnv, DodoEnv {
  DB?: D1Like;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  PRO_ALLOWLIST_EMAILS?: string;
  PAYMENT_LINK_URL?: string;
  /** Inbox for “I want to pay” mailto + recorded upgrade requests. Defaults to the public feedback address. */
  UPGRADE_CONTACT_EMAIL?: string;
  EARLY_ACCESS_LIMIT?: string;
  EARLY_ACCESS_DAYS?: string;
  CF_WEB_ANALYTICS_TOKEN?: string;
  /** Shared Gemini free-tier caps (see functions/lib/aiUsage.ts). */
  AI_SHARED_USER_DAILY_LIMIT?: string;
  AI_SHARED_SITE_DAILY_LIMIT?: string;
  AI_SHARED_MAX_INPUT_TOKENS?: string;
  AI_SHARED_MAX_OUTPUT_TOKENS?: string;
  AGENT_ALLOW_SHARED_GEMINI?: string;
  GEMINI_API_KEY?: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  is_pro: number;
  created_at: string;
  updated_at: string;
  dodo_customer_id?: string | null;
  dodo_subscription_id?: string | null;
  subscription_status?: string | null;
  early_access_until?: string | null;
  early_access_claimed_at?: string | null;
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

export function notConfigured(kind: 'oauth' | 'db' | 'cloud' = 'cloud'): Response {
  const message = kind === 'oauth'
    ? 'Google sign-in is not configured yet.'
    : kind === 'db'
      ? 'Cloud Sync is not configured yet.'
      : 'Cloud Sync is not configured yet.';
  return json({ error: message, configured: false }, 503);
}

export function originOf(request: Request): string {
  return new URL(request.url).origin;
}

export async function readSession(request: Request, env: CloudEnv): Promise<SessionPayload | null> {
  if (!env.SESSION_SECRET) return null;
  const token = parseCookies(request.headers.get('Cookie'))[SESSION_COOKIE];
  if (!token) return null;
  return verifySession(env.SESSION_SECRET, token);
}

export async function loadUser(env: CloudEnv, uid: string): Promise<UserRow | null> {
  if (!env.DB) return null;
  return env.DB.prepare(
    `SELECT id, email, name, avatar_url, is_pro, created_at, updated_at,
            dodo_customer_id, dodo_subscription_id, subscription_status,
            early_access_until, early_access_claimed_at
     FROM users WHERE id = ?`,
  )
    .bind(uid)
    .first<UserRow>();
}

export function userIsPro(user: UserRow, env: CloudEnv): boolean {
  return hasCloudSync({
    email: user.email,
    isPro: user.is_pro,
    allowlist: resolveProAllowlist(env.PRO_ALLOWLIST_EMAILS),
    earlyAccessUntil: user.early_access_until,
  });
}

/**
 * Early Cloud Sync gate (before D1 when possible).
 * - Current allowlist membership always passes.
 * - session.pro is only a hint that the user was paid at login; requirePro still
 *   verifies users.is_pro in D1. A stale pro:true from a former allowlist entry
 *   does NOT grant access once D1 says is_pro=0 and the email is not allowlisted.
 */
export function sessionMayAccessCloudSync(session: SessionPayload, env: CloudEnv): boolean {
  if (isAllowlisted(session.email, resolveProAllowlist(env.PRO_ALLOWLIST_EMAILS))) return true;
  return session.pro === true;
}

/** @deprecated Prefer sessionMayAccessCloudSync; kept for older imports. */
export function sessionIsPro(session: SessionPayload, env: CloudEnv): boolean {
  return sessionMayAccessCloudSync(session, env);
}

/** Cookie hint for paid or active early-access entitlement (allowlist re-checked per request). */
export function sessionProHint(user: Pick<UserRow, 'is_pro' | 'early_access_until'>): boolean {
  if (user.is_pro) return true;
  return earlyAccessActive(user.early_access_until);
}

export async function earlyAccessStatusFields(env: CloudEnv) {
  const limit = earlyAccessLimit(env);
  const days = earlyAccessDays(env);
  if (!env.DB) {
    return { earlyAccessLimit: limit, earlyAccessDays: days, earlyAccessRemaining: limit };
  }
  try {
    const meta = await readEarlyAccessMeta(env.DB);
    return {
      earlyAccessLimit: limit,
      earlyAccessDays: days,
      earlyAccessRemaining: earlyAccessRemaining(meta, limit),
    };
  } catch {
    return { earlyAccessLimit: limit, earlyAccessDays: days, earlyAccessRemaining: limit };
  }
}

function upgradeDeniedPayload(env: CloudEnv, signedIn: boolean) {
  return {
    error: `${cloudSyncPriceSentence()}. Local canvases stay free.`,
    signedIn,
    isPro: false,
    paymentLinkUrl: env.PAYMENT_LINK_URL || null,
    upgradeContactEmail: upgradeContactEmail(env.UPGRADE_CONTACT_EMAIL),
  };
}

export async function statusPayload(env: CloudEnv, user?: UserRow | null) {
  const cfg = cloudConfigured(env);
  const billing = dodoConfigured(env);
  const plans = dodoPlansAvailable(env);
  const ea = await earlyAccessStatusFields(env);
  return {
    configured: cfg.ready,
    oauthConfigured: cfg.oauth,
    dbConfigured: cfg.db,
    paymentLinkUrl: env.PAYMENT_LINK_URL || null,
    upgradeContactEmail: upgradeContactEmail(env.UPGRADE_CONTACT_EMAIL),
    billingConfigured: billing,
    plans,
    portalAvailable: !!(user?.is_pro && user?.dodo_customer_id),
    cfWebAnalyticsToken: env.CF_WEB_ANALYTICS_TOKEN || null,
    ...ea,
    ...turnstilePublic(env),
  };
}

export async function requireSignedIn(request: Request, env: CloudEnv): Promise<
  | { ok: true; user: UserRow; session: SessionPayload }
  | { ok: false; response: Response }
> {
  const cfg = cloudConfigured(env);
  if (!cfg.ready) return { ok: false, response: notConfigured('cloud') };

  const session = await readSession(request, env);
  if (!session) {
    return { ok: false, response: json({ error: 'Sign in with Google to continue.', signedIn: false }, 401) };
  }
  const user = await loadUser(env, session.uid);
  if (!user) return { ok: false, response: json({ error: 'Sign in with Google to continue.', signedIn: false }, 401) };
  return { ok: true, user, session };
}

/**
 * Cloud Sync gate. Allowlist is re-checked every request. session.pro alone never
 * grants access without a matching users.is_pro row (so revoked allowlist emails
 * lose Pro even if their cookie still has pro:true).
 */
export async function requirePro(request: Request, env: CloudEnv): Promise<
  | { ok: true; user: UserRow; session: SessionPayload }
  | { ok: false; response: Response }
> {
  const cfg = cloudConfigured(env);
  if (!cfg.ready) return { ok: false, response: notConfigured('cloud') };

  const session = await readSession(request, env);
  if (!session) {
    return { ok: false, response: json({ error: 'Sign in with Google to use Cloud Sync.', signedIn: false }, 401) };
  }

  // Fast path: currently allowlisted → load user (needed for writes) without
  // trusting a cached session.pro bit.
  if (isAllowlisted(session.email, resolveProAllowlist(env.PRO_ALLOWLIST_EMAILS))) {
    const user = await loadUser(env, session.uid);
    if (!user) return { ok: false, response: json({ error: 'Sign in with Google to use Cloud Sync.', signedIn: false }, 401) };
    return { ok: true, user, session };
  }

  // Not on the current allowlist. Reject without D1 unless session.pro hints paid/early-access.
  if (!session.pro) {
    return { ok: false, response: json(upgradeDeniedPayload(env, true), 403) };
  }

  // session.pro is only a hint — confirm paid or active early access in D1.
  const user = await loadUser(env, session.uid);
  if (!user) return { ok: false, response: json({ error: 'Sign in with Google to use Cloud Sync.', signedIn: false }, 401) };
  if (!userIsPro(user, env)) {
    return { ok: false, response: json(upgradeDeniedPayload(env, true), 403) };
  }
  return { ok: true, user, session };
}
