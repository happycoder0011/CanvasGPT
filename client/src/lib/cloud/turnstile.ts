type Waiter = {
  resolve: (token: string) => void;
  reject: (err: Error) => void;
  action: string;
};

let pending: Waiter | null = null;
let siteKey: string | null = null;
let required = false;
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
  pending?.resolve(token);
  pending = null;
  emit();
}

export function failTurnstile(message = 'Bot check cancelled') {
  pending?.reject(new Error(message));
  pending = null;
  emit();
}

export function requestTurnstile(action: string): Promise<string> {
  if (!required || !siteKey) return Promise.resolve('');
  if (pending) return Promise.reject(new Error('Bot check already in progress'));
  return new Promise((resolve, reject) => {
    pending = { resolve, reject, action };
    emit();
  });
}

export async function ensureHuman(action: string): Promise<void> {
  if (typeof window === 'undefined' || !required || !siteKey) return;
  const token = await requestTurnstile(action);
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
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')).toUpperCase();
  const needs = method !== 'GET' && (/\/api\/ai\//.test(url) || /\/api\/agent\//.test(url));
  if (needs) {
    try { await ensureHuman(url.includes('/api/ai/') ? 'ai' : 'agent'); }
    catch { /* degrade: the server still decides */ }
  }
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
