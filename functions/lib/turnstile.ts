import {
  HUMAN_COOKIE, HUMAN_TTL_SEC, cookieHeader, isSecureRequest, parseCookies, signHuman, verifyHuman,
} from '../../client/src/lib/cloud/session';
import { clientIp, jsonError } from './guard';

export interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  SESSION_SECRET?: string;
  TURNSTILE_HOSTNAMES?: string;
}

export function turnstileConfigured(env: TurnstileEnv): boolean {
  return !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
}

export function turnstilePublic(env: TurnstileEnv) {
  return {
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
    turnstileRequired: turnstileConfigured(env),
  };
}

function hmacSecret(env: TurnstileEnv): string | null {
  return env.SESSION_SECRET || env.TURNSTILE_SECRET_KEY || null;
}

export async function hasHumanCookie(request: Request, env: TurnstileEnv): Promise<boolean> {
  const secret = hmacSecret(env);
  if (!secret) return false;
  const token = parseCookies(request.headers.get('Cookie'))[HUMAN_COOKIE];
  if (!token) return false;
  return verifyHuman(secret, token);
}

export async function humanCookieHeader(request: Request, env: TurnstileEnv): Promise<string | null> {
  const secret = hmacSecret(env);
  if (!secret) return null;
  const token = await signHuman(secret);
  return cookieHeader(HUMAN_COOKIE, token, { maxAge: HUMAN_TTL_SEC, secure: isSecureRequest(request) });
}

function expectedHostnames(request: Request, env: TurnstileEnv): Set<string> {
  const fromEnv = (env.TURNSTILE_HOSTNAMES || '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  if (fromEnv.length) return new Set(fromEnv);
  return new Set([new URL(request.url).hostname]);
}

export async function verifyTurnstileToken(
  request: Request,
  env: TurnstileEnv,
  token: string,
  expectedAction: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; response: Response }> {
  if (!turnstileConfigured(env)) return { ok: true };
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, response: jsonError('Complete the bot check and try again.', 403, { turnstileRequired: true }) };
  }
  let result: { success?: boolean; action?: string; hostname?: string };
  try {
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY!,
        response: token,
        remoteip: clientIp(request),
      }),
    });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    result = await res.json() as typeof result;
  } catch {
    return { ok: false, response: jsonError('Bot check failed. Try again.', 403, { turnstileRequired: true }) };
  }
  const hosts = expectedHostnames(request, env);
  if (!result.success || (result.action && result.action !== expectedAction) || (result.hostname && !hosts.has(result.hostname))) {
    return { ok: false, response: jsonError('Bot check failed. Try again.', 403, { turnstileRequired: true }) };
  }
  return { ok: true };
}

export function readTurnstileToken(request: Request, body?: Record<string, unknown> | null): string {
  const header = request.headers.get('X-Turnstile-Token') || request.headers.get('CF-Turnstile-Response') || '';
  if (header) return header;
  const fromBody = body && typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
  return fromBody;
}

export async function requireHuman(
  request: Request,
  env: TurnstileEnv,
  action: string,
  body?: Record<string, unknown> | null,
): Promise<{ ok: true; setCookie?: string } | { ok: false; response: Response }> {
  if (!turnstileConfigured(env)) return { ok: true };
  if (await hasHumanCookie(request, env)) return { ok: true };
  const token = readTurnstileToken(request, body);
  const verified = await verifyTurnstileToken(request, env, token, action);
  if (!verified.ok) return verified;
  const setCookie = await humanCookieHeader(request, env);
  return { ok: true, setCookie: setCookie || undefined };
}

export function withCookie(response: Response, cookie?: string): Response {
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', cookie);
  return new Response(response.body, { status: response.status, headers });
}
