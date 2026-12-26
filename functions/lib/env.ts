import { cloudConfigured, hasCloudSync } from '../../client/src/lib/cloud/entitlement';
import {
  SESSION_COOKIE, parseCookies, verifySession, type SessionPayload,
} from '../../client/src/lib/cloud/session';
import { turnstilePublic, type TurnstileEnv } from './turnstile';

export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(query: string): D1Prepared;
}

export interface CloudEnv extends TurnstileEnv {
  DB?: D1Like;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  PRO_ALLOWLIST_EMAILS?: string;
  PAYMENT_LINK_URL?: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  is_pro: number;
  created_at: string;
  updated_at: string;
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
  return env.DB.prepare('SELECT id, email, name, avatar_url, is_pro, created_at, updated_at FROM users WHERE id = ?')
    .bind(uid)
    .first<UserRow>();
}

export function userIsPro(user: UserRow, env: CloudEnv): boolean {
  return hasCloudSync({ email: user.email, isPro: user.is_pro, allowlist: env.PRO_ALLOWLIST_EMAILS });
}

export function sessionIsPro(session: SessionPayload, env: CloudEnv): boolean {
  return hasCloudSync({
    email: session.email,
    isPro: session.pro ? 1 : 0,
    allowlist: env.PRO_ALLOWLIST_EMAILS,
  });
}

export function statusPayload(env: CloudEnv) {
  const cfg = cloudConfigured(env);
  return {
    configured: cfg.ready,
    oauthConfigured: cfg.oauth,
    dbConfigured: cfg.db,
    paymentLinkUrl: env.PAYMENT_LINK_URL || null,
    ...turnstilePublic(env),
  };
}

/**
 * Cloud Sync gate. HMAC cookie + Pro/allowlist are checked before any D1 access
 * so anonymous bots cannot burn database reads or writes.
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
  if (!sessionIsPro(session, env)) {
    return {
      ok: false,
      response: json({
        error: 'Cloud Sync is $10. Local canvases stay free.',
        signedIn: true,
        isPro: false,
        paymentLinkUrl: env.PAYMENT_LINK_URL || null,
      }, 403),
    };
  }

  const user = await loadUser(env, session.uid);
  if (!user) return { ok: false, response: json({ error: 'Sign in with Google to use Cloud Sync.', signedIn: false }, 401) };
  if (!userIsPro(user, env)) {
    return {
      ok: false,
      response: json({
        error: 'Cloud Sync is $10. Local canvases stay free.',
        signedIn: true,
        isPro: false,
        paymentLinkUrl: env.PAYMENT_LINK_URL || null,
      }, 403),
    };
  }
  return { ok: true, user, session };
}
