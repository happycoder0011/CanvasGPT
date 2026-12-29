/** Dodo Payments API + Standard Webhooks verification (no SDK dependency). */

export type DodoEnvironment = 'test_mode' | 'live_mode';
export type DodoPlan = 'monthly' | 'annual';

export interface DodoEnv {
  DODO_PAYMENTS_API_KEY?: string;
  DODO_PAYMENTS_WEBHOOK_SECRET?: string;
  /** Alias for monthly product id. */
  DODO_PRODUCT_ID?: string;
  DODO_PRODUCT_ID_MONTHLY?: string;
  DODO_PRODUCT_ID_ANNUAL?: string;
  DODO_PAYMENTS_ENVIRONMENT?: string;
}

export function monthlyProductId(env: DodoEnv): string | null {
  const id = (env.DODO_PRODUCT_ID_MONTHLY || env.DODO_PRODUCT_ID || '').trim();
  return id || null;
}

export function annualProductId(env: DodoEnv): string | null {
  const id = (env.DODO_PRODUCT_ID_ANNUAL || '').trim();
  return id || null;
}

export function productIdForPlan(env: DodoEnv, plan: DodoPlan): string | null {
  return plan === 'annual' ? annualProductId(env) : monthlyProductId(env);
}

/** Ready when API key, webhook secret, and at least the monthly product are set. */
export function dodoConfigured(env: DodoEnv): boolean {
  return !!(env.DODO_PAYMENTS_API_KEY && env.DODO_PAYMENTS_WEBHOOK_SECRET && monthlyProductId(env));
}

export function dodoPlansAvailable(env: DodoEnv): { monthly: boolean; annual: boolean } {
  return {
    monthly: !!monthlyProductId(env),
    annual: !!annualProductId(env),
  };
}

export function dodoEnvironment(env: DodoEnv): DodoEnvironment {
  return env.DODO_PAYMENTS_ENVIRONMENT === 'live_mode' ? 'live_mode' : 'test_mode';
}

export function dodoApiBase(env: DodoEnv): string {
  return dodoEnvironment(env) === 'live_mode'
    ? 'https://live.dodopayments.com'
    : 'https://test.dodopayments.com';
}

export async function createCheckoutSession(opts: {
  env: DodoEnv;
  plan: DodoPlan;
  userId: string;
  email: string;
  name?: string | null;
  returnUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ sessionId: string; checkoutUrl: string; plan: DodoPlan }> {
  const { env, plan, userId, email, name, returnUrl } = opts;
  if (!dodoConfigured(env)) throw new Error('Dodo Payments is not configured.');
  const productId = productIdForPlan(env, plan);
  if (!productId) {
    throw new Error(plan === 'annual'
      ? 'Annual Cloud Sync is not configured.'
      : 'Monthly Cloud Sync is not configured.');
  }
  const fetchFn = opts.fetchImpl ?? fetch;
  const res = await fetchFn(`${dodoApiBase(env)}/checkouts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      product_cart: [{ product_id: productId, quantity: 1 }],
      customer: { email, name: name || undefined },
      return_url: returnUrl,
      metadata: { user_id: userId, plan },
    }),
  });
  const data = await res.json().catch(() => ({})) as {
    session_id?: string;
    checkout_url?: string | null;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.session_id || !data.checkout_url) {
    throw new Error(data.message || data.error || `Dodo checkout failed (${res.status})`);
  }
  return { sessionId: data.session_id, checkoutUrl: data.checkout_url, plan };
}

export async function createCustomerPortalSession(opts: {
  env: DodoEnv;
  customerId: string;
  returnUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ link: string }> {
  const { env, customerId, returnUrl } = opts;
  if (!env.DODO_PAYMENTS_API_KEY) throw new Error('Dodo Payments is not configured.');
  const fetchFn = opts.fetchImpl ?? fetch;
  const url = new URL(`${dodoApiBase(env)}/customers/${encodeURIComponent(customerId)}/customer-portal/session`);
  url.searchParams.set('return_url', returnUrl);
  const res = await fetchFn(url.toString(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}` },
  });
  const data = await res.json().catch(() => ({})) as { link?: string; message?: string; error?: string };
  if (!res.ok || !data.link) {
    throw new Error(data.message || data.error || `Dodo portal failed (${res.status})`);
  }
  return { link: data.link };
}

/** Decode Standard Webhooks secret (`whsec_…` base64 or raw). */
export function decodeWebhookSecret(secret: string): ArrayBuffer {
  const raw = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/**
 * Verify Standard Webhooks signature (webhook-id / webhook-timestamp / webhook-signature).
 * @see https://docs.dodopayments.com/developer-resources/webhooks
 */
export async function verifyDodoWebhook(opts: {
  secret: string;
  rawBody: string;
  id: string;
  timestamp: string;
  signatureHeader: string;
  nowSec?: number;
  maxSkewSec?: number;
}): Promise<boolean> {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const ts = Number(opts.timestamp);
  if (!Number.isFinite(ts)) return false;
  const skew = opts.maxSkewSec ?? 300;
  if (Math.abs(now - ts) > skew) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    decodeWebhookSecret(opts.secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = `${opts.id}.${opts.timestamp}.${opts.rawBody}`;
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed));
  const digest = btoa(String.fromCharCode(...new Uint8Array(mac)));

  const parts = opts.signatureHeader.trim().split(/\s+/);
  for (const part of parts) {
    const [ver, sig] = part.split(',', 2);
    if (ver === 'v1' && sig && timingSafeEqual(sig, digest)) return true;
  }
  return false;
}

/** Build a signed webhook header set for tests. */
export async function signDodoWebhookForTests(opts: {
  secret: string;
  rawBody: string;
  id?: string;
  timestamp?: string;
}): Promise<{ id: string; timestamp: string; signature: string }> {
  const id = opts.id ?? `msg_test_${Date.now()}`;
  const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    'raw',
    decodeWebhookSecret(opts.secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = `${id}.${timestamp}.${opts.rawBody}`;
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed));
  const digest = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return { id, timestamp, signature: `v1,${digest}` };
}

export type SubscriptionGrantAction = 'grant' | 'revoke' | 'ignore';

export function subscriptionActionForEvent(type: string, status?: string | null): SubscriptionGrantAction {
  if (type === 'subscription.active' || type === 'subscription.renewed' || type === 'subscription.reactivated') {
    return 'grant';
  }
  if (type === 'subscription.cancelled' || type === 'subscription.expired' || type === 'subscription.failed' || type === 'subscription.on_hold') {
    return 'revoke';
  }
  if (type === 'subscription.updated') {
    const s = (status || '').toLowerCase();
    if (s === 'active') return 'grant';
    if (['cancelled', 'canceled', 'expired', 'failed', 'on_hold'].includes(s)) return 'revoke';
  }
  if (type === 'refund.succeeded') return 'revoke';
  return 'ignore';
}
