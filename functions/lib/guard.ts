/** Shared request guardrails for every /api/* Pages Function. */

export const AI_BODY_MAX = 128 * 1024;
export const SYNC_BODY_MAX = 2 * 1024 * 1024;
export const TRANSCRIBE_BODY_MAX = 10 * 1024 * 1024;
export const AUTH_BODY_MAX = 8 * 1024;

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

export function jsonError(error: string, status: number, extra: Record<string, unknown> = {}, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify({ error, ...extra }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
    || 'unknown';
}

export const WEBHOOK_BODY_MAX = 256 * 1024;

export function bodyLimitFor(pathname: string): number {
  if (pathname.startsWith('/api/sync')) return SYNC_BODY_MAX;
  if (pathname === '/api/agent/transcribe') return TRANSCRIBE_BODY_MAX;
  if (pathname.startsWith('/api/ai') || pathname.startsWith('/api/agent')) return AI_BODY_MAX;
  if (pathname.startsWith('/api/webhooks/')) return WEBHOOK_BODY_MAX;
  return AUTH_BODY_MAX;
}

export function allowedMethods(pathname: string): string[] | null {
  if (pathname === '/api/health' || pathname === '/api/agent/status' || pathname === '/api/auth/me') return ['GET'];
  if (pathname === '/api/auth/google') return ['GET', 'POST'];
  if (pathname === '/api/auth/callback') return ['GET'];
  if (pathname === '/api/auth/logout') return ['GET', 'POST'];
  if (pathname === '/api/auth/turnstile') return ['POST'];
  if (pathname === '/api/sync/canvases') return ['GET', 'POST'];
  if (pathname.startsWith('/api/sync/canvases/')) return ['GET', 'PUT', 'DELETE'];
  if (pathname === '/api/upgrade/request') return ['POST'];
  if (pathname === '/api/billing/checkout' || pathname === '/api/billing/portal') return ['POST'];
  if (pathname === '/api/webhooks/dodo') return ['POST'];
  if (pathname === '/api/early-access/claim') return ['POST'];
  if (pathname === '/api/feedback') return ['POST'];
  if (pathname === '/api/analytics/events') return ['POST'];
  if (pathname === '/api/ai/generate' || pathname === '/api/ai/stream') return ['POST'];
  if (pathname === '/api/agent/chat' || pathname === '/api/agent/models' || pathname === '/api/agent/transcribe') return ['POST'];
  if (pathname.startsWith('/api/')) return ['GET', 'POST', 'PUT', 'DELETE'];
  return null;
}

export function checkMethod(request: Request, pathname: string): Response | null {
  const allowed = allowedMethods(pathname);
  if (!allowed) return null;
  if (request.method === 'OPTIONS') return null;
  if (!allowed.includes(request.method)) {
    return jsonError('Method not allowed.', 405, {}, { Allow: allowed.join(', ') });
  }
  return null;
}

export function checkSameOrigin(request: Request): Response | null {
  if (!MUTATING.has(request.method)) return null;
  const pathname = new URL(request.url).pathname.replace(/\/$/, '') || '/';
  // External providers (Dodo) POST webhooks without a browser Origin.
  if (pathname.startsWith('/api/webhooks/')) return null;
  const origin = request.headers.get('Origin');
  const expected = new URL(request.url).origin;
  if (!origin || origin !== expected) {
    return jsonError('Cross-origin requests are not allowed.', 403);
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return jsonError('Cross-site requests are not allowed.', 403);
  }
  return null;
}

export function checkBodySize(request: Request, pathname: string): Response | null {
  if (!MUTATING.has(request.method)) return null;
  const raw = request.headers.get('Content-Length');
  if (!raw) return null;
  const length = Number(raw);
  if (!Number.isFinite(length) || length < 0) return jsonError('Invalid Content-Length.', 400);
  const max = bodyLimitFor(pathname);
  if (length > max) return jsonError('Request body is too large.', 413);
  return null;
}

/** Read a mutating body and reject with 413 before any JSON/form parse. */
export async function capRequestBody(request: Request, pathname: string): Promise<Request | Response> {
  if (!MUTATING.has(request.method)) return request;
  const sized = checkBodySize(request, pathname);
  if (sized) return sized;
  if (!request.body) return request;
  const max = bodyLimitFor(pathname);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return jsonError('Request body is too large.', 413);
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: size ? buf : undefined,
  });
}

export function rateLimitGroup(pathname: string): string {
  if (pathname.startsWith('/api/ai')) return 'ai';
  if (pathname.startsWith('/api/agent')) return 'agent';
  if (pathname.startsWith('/api/sync')) return 'sync';
  if (pathname.startsWith('/api/upgrade') || pathname.startsWith('/api/billing')) return 'upgrade';
  if (pathname.startsWith('/api/webhooks/')) return 'webhook';
  if (pathname.startsWith('/api/analytics')) return 'analytics';
  if (pathname.startsWith('/api/early-access') || pathname.startsWith('/api/feedback')) return 'upgrade';
  if (pathname.startsWith('/api/auth')) return 'auth';
  return 'api';
}

export function rateLimitKey(request: Request, userId?: string | null): string {
  const pathname = new URL(request.url).pathname.replace(/\/$/, '') || '/';
  const group = rateLimitGroup(pathname);
  return userId ? `u:${userId}:${group}` : `ip:${clientIp(request)}:${group}`;
}

export function checkRateLimit(
  key: string,
  opts: { limit: number; windowMs: number; now?: number } = { limit: 40, windowMs: 60_000 },
): Response | null {
  const now = opts.now ?? Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    return null;
  }
  current.count += 1;
  if (current.count > opts.limit) {
    const retry = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return jsonError('Too many requests.', 429, { retryAfter: retry }, { 'Retry-After': String(retry) });
  }
  return null;
}

export function rateLimitFor(pathname: string): { limit: number; windowMs: number } {
  if (pathname.startsWith('/api/ai') || pathname.startsWith('/api/agent')) return { limit: 30, windowMs: 60_000 };
  if (pathname.startsWith('/api/sync')) return { limit: 40, windowMs: 60_000 };
  if (pathname.startsWith('/api/upgrade') || pathname.startsWith('/api/billing')) return { limit: 10, windowMs: 60_000 };
  if (pathname.startsWith('/api/webhooks/')) return { limit: 120, windowMs: 60_000 };
  if (pathname.startsWith('/api/analytics')) return { limit: 30, windowMs: 60_000 };
  if (pathname.startsWith('/api/auth')) return { limit: 20, windowMs: 60_000 };
  return { limit: 60, windowMs: 60_000 };
}

export function resetRateLimitsForTests() {
  buckets.clear();
}

export function guardApiRequest(request: Request): Response | null {
  const pathname = new URL(request.url).pathname.replace(/\/$/, '') || '/';
  if (!pathname.startsWith('/api/')) return null;
  return checkMethod(request, pathname)
    || checkSameOrigin(request)
    || checkBodySize(request, pathname)
    || checkRateLimit(rateLimitKey(request), rateLimitFor(pathname));
}
