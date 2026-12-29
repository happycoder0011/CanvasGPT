/** HMAC-signed session tokens for Cloud Sync. Uses Web Crypto so Pages Functions and tests share one implementation. */

export const SESSION_COOKIE = 'cg_session';
export const OAUTH_STATE_COOKIE = 'cg_oauth_state';
export const HUMAN_COOKIE = 'cg_human';
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30;
export const HUMAN_TTL_SEC = 60 * 60 * 2;

export interface SessionPayload {
  uid: string;
  email: string;
  exp: number;
  /**
   * Paid Pro hint cached at login from users.is_pro only (not allowlist).
   * Allowlist membership is always re-checked from the email; a stale pro:true
   * from a former allowlist grant does not grant access without is_pro in D1.
   */
  pro?: boolean;
}

export interface HumanPayload {
  v: 1;
  exp: number;
}

const encoder = new TextEncoder();

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlToBytes(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function sign(secret: string, data: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return bytesToB64Url(new Uint8Array(sig));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signToken(secret: string, payload: unknown): Promise<string> {
  const body = bytesToB64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await sign(secret, body);
  return `${body}.${sig}`;
}

export async function verifyToken<T>(secret: string, token: string): Promise<T | null> {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await sign(secret, body);
  if (!timingSafeEqual(sig, expected)) return null;
  const raw = b64UrlToBytes(body);
  if (!raw) return null;
  try {
    return JSON.parse(new TextDecoder().decode(raw)) as T;
  } catch {
    return null;
  }
}

export async function signSession(secret: string, payload: SessionPayload): Promise<string> {
  return signToken(secret, payload);
}

export async function verifySession(secret: string, token: string, now = Date.now()): Promise<SessionPayload | null> {
  const payload = await verifyToken<SessionPayload>(secret, token);
  if (!payload || typeof payload.uid !== 'string' || typeof payload.email !== 'string') return null;
  if (!Number.isFinite(payload.exp) || payload.exp * 1000 < now) return null;
  return payload;
}

export async function signHuman(secret: string, now = Date.now()): Promise<string> {
  return signToken(secret, { v: 1, exp: Math.floor(now / 1000) + HUMAN_TTL_SEC } satisfies HumanPayload);
}

export async function verifyHuman(secret: string, token: string, now = Date.now()): Promise<boolean> {
  const payload = await verifyToken<HumanPayload>(secret, token);
  return !!payload && payload.v === 1 && Number.isFinite(payload.exp) && payload.exp * 1000 >= now;
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function cookieHeader(name: string, value: string, opts: { maxAge: number; secure: boolean }): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${opts.maxAge}`,
  ];
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookieHeader(name: string, secure: boolean): string {
  return cookieHeader(name, '', { maxAge: 0, secure });
}

export function randomToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToB64Url(buf);
}

export function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === 'https:';
}
