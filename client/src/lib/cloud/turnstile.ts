type Waiter = {
  resolve: (token: string) => void;
  reject: (err: Error) => void;
};

type PendingChallenge = {
  action: string;
  waiters: Waiter[];
};

let pending: PendingChallenge | null = null;
let siteKey: string | null = null;
let required = false;
/** Shared ensureHuman so concurrent 403s only open one widget. */
let ensureInFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function getTurnstileState() {
  return { pending: !!pending, siteKey, required, action: pending?.action ?? 'session' };
}

export function subscribeTurnstile(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit() {
  for (const fn of listeners) fn();
}

export function configureTurnstile(opts: { siteKey: string | null; required: boolean }) {
  siteKey = opts.siteKey;
  required = opts.required;
  emit();
}

export function completeTurnstile(token: string) {
  const challenge = pending;
  pending = null;
  emit();
  for (const w of challenge?.waiters ?? []) w.resolve(token);
}

export function failTurnstile(message = 'Bot check cancelled') {
  const challenge = pending;
  pending = null;
  emit();
  const err = new Error(message);
  for (const w of challenge?.waiters ?? []) w.reject(err);
}

/**
 * Open (or join) a Turnstile challenge. Concurrent callers share one widget
 * instead of failing with "already in progress".
 */
export function requestTurnstile(action: string): Promise<string> {
  if (!required || !siteKey) return Promise.resolve('');
  if (pending) {
    return new Promise((resolve, reject) => {
      pending!.waiters.push({ resolve, reject });
    });
  }
  return new Promise((resolve, reject) => {
    pending = { action, waiters: [{ resolve, reject }] };
    emit();
  });
}

/** Reset module state between tests. */
export function resetTurnstileForTests() {
  pending = null;
  ensureInFlight = null;
  siteKey = null;
  required = false;
}

export async function ensureHuman(action: string): Promise<void> {
  if (typeof window === 'undefined' || !required || !siteKey) return;
  if (ensureInFlight) return ensureInFlight;

  ensureInFlight = (async () => {
    const token = await requestTurnstile(action);
    if (!token) return;
    const res = await fetch('/api/auth/turnstile', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileToken: token, action }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Bot check failed' })) as { error?: string };
      throw new Error(err.error || 'Bot check failed');
    }
  })().finally(() => {
    ensureInFlight = null;
  });

  return ensureInFlight;
}

/**
 * fetch wrapper for AI/agent routes. Does not preemptively show Turnstile —
 * BYOK and cookie-cleared sessions only see the widget when the server says
 * `turnstileRequired`. Concurrent 403s share one ensureHuman.
 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')).toUpperCase();
  const needs = method !== 'GET' && (/\/api\/ai\//.test(url) || /\/api\/agent\//.test(url));
  let res = await fetch(input, init);
  if (needs && res.status === 403) {
    const body = await res.clone().json().catch(() => null) as { turnstileRequired?: boolean } | null;
    if (body?.turnstileRequired) {
      await ensureHuman(url.includes('/api/ai/') ? 'ai' : 'agent');
      res = await fetch(input, init);
    }
  }
  return res;
}
