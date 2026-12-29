import type { CloudSyncPlan } from './pricing';
import { configureTurnstile, requestTurnstile } from './turnstile';

export interface CloudUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  isPro: boolean;
  earlyAccessUntil?: string | null;
  dodoCustomerId?: string | null;
}

export interface BillingPlans {
  monthly: boolean;
  annual: boolean;
}

export interface CloudStatus {
  configured: boolean;
  oauthConfigured: boolean;
  dbConfigured: boolean;
  paymentLinkUrl: string | null;
  upgradeContactEmail: string | null;
  billingConfigured: boolean;
  plans: BillingPlans;
  portalAvailable: boolean;
  earlyAccessRemaining?: number | null;
  earlyAccessLimit?: number | null;
  earlyAccessDays?: number | null;
  turnstileSiteKey: string | null;
  turnstileRequired: boolean;
  cfWebAnalyticsToken?: string | null;
  user: CloudUser | null;
}

const emptyPlans = (): BillingPlans => ({ monthly: false, annual: false });

export async function fetchCloudStatus(): Promise<CloudStatus> {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const data = await res.json() as Partial<CloudStatus>;
    return {
      configured: !!data.configured,
      oauthConfigured: !!data.oauthConfigured,
      dbConfigured: !!data.dbConfigured,
      paymentLinkUrl: data.paymentLinkUrl ?? null,
      upgradeContactEmail: data.upgradeContactEmail ?? null,
      billingConfigured: !!data.billingConfigured,
      plans: data.plans ?? emptyPlans(),
      portalAvailable: !!data.portalAvailable,
      earlyAccessRemaining: data.earlyAccessRemaining ?? null,
      earlyAccessLimit: data.earlyAccessLimit ?? null,
      earlyAccessDays: data.earlyAccessDays ?? null,
      turnstileSiteKey: data.turnstileSiteKey ?? null,
      turnstileRequired: !!data.turnstileRequired,
      cfWebAnalyticsToken: data.cfWebAnalyticsToken ?? null,
      user: data.user ?? null,
    };
  } catch {
    return {
      configured: false,
      oauthConfigured: false,
      dbConfigured: false,
      paymentLinkUrl: null,
      upgradeContactEmail: null,
      billingConfigured: false,
      plans: emptyPlans(),
      portalAvailable: false,
      earlyAccessRemaining: null,
      earlyAccessLimit: null,
      earlyAccessDays: null,
      turnstileSiteKey: null,
      turnstileRequired: false,
      cfWebAnalyticsToken: null,
      user: null,
    };
  }
}

export async function logoutCloud(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

/** Only allow navigating to Google's OAuth host after a Turnstile-gated POST. */
export function isGoogleAuthorizationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}

/**
 * Start Google OAuth. When Turnstile is required, runs the widget first, then POSTs
 * to `/api/auth/google` and navigates to the `authorizationUrl` in the JSON body
 * (browsers hide `Location` on opaque redirects, so we never rely on that header).
 */
export async function startGoogleSignIn(turnstileToken?: string): Promise<void> {
  const status = await fetchCloudStatus();
  configureTurnstile({ siteKey: status.turnstileSiteKey, required: status.turnstileRequired });
  if (!status.oauthConfigured) {
    throw new Error('Google sign-in is not configured yet.');
  }

  let token = turnstileToken ?? '';
  if (!token && status.turnstileRequired) {
    token = await requestTurnstile('signin');
  }

  const res = await fetch('/api/auth/google', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(token ? { turnstileToken: token } : {}),
  });
  const data = await res.json().catch(() => ({})) as {
    authorizationUrl?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Sign-in failed');
  }
  const next = data.authorizationUrl;
  if (!next || !isGoogleAuthorizationUrl(next)) {
    throw new Error('Sign-in failed');
  }
  location.href = next;
}

export interface RemoteCanvas {
  id: string;
  title: string;
  data: unknown;
  updatedAt: string;
}

export async function listRemoteCanvases(): Promise<
  | { ok: true; canvases: RemoteCanvas[] }
  | { ok: false; status: number; error: string; paymentLinkUrl?: string | null; upgradeContactEmail?: string | null }
> {
  const res = await fetch('/api/sync/canvases', { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({})) as {
    canvases?: RemoteCanvas[];
    error?: string;
    paymentLinkUrl?: string | null;
    upgradeContactEmail?: string | null;
  };
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data.error || 'Cloud Sync failed',
      paymentLinkUrl: data.paymentLinkUrl,
      upgradeContactEmail: data.upgradeContactEmail,
    };
  }
  return { ok: true, canvases: data.canvases || [] };
}

export async function putRemoteCanvas(id: string, title: string, data: unknown, updatedAt: string) {
  const res = await fetch(`/api/sync/canvases/${encodeURIComponent(id)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, data, updatedAt }),
  });
  const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
  if (!res.ok) {
    const err = new Error(body.error || 'Could not sync canvas') as Error & { code?: string; status?: number };
    err.code = body.code;
    err.status = res.status;
    throw err;
  }
}

/** Soft-delete a remote canvas (clears payload server-side). Best-effort from local deletes. */
export async function deleteRemoteCanvas(id: string): Promise<void> {
  const res = await fetch(`/api/sync/canvases/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok && res.status !== 401 && res.status !== 403) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || 'Could not delete remote canvas');
  }
}

export async function requestUpgradePayment(): Promise<{
  ok: true;
  mailto: string;
  upgradeContactEmail: string;
} | { ok: false; status: number; error: string }> {
  const res = await fetch('/api/upgrade/request', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Origin: location.origin },
    body: '{}',
  });
  const data = await res.json().catch(() => ({})) as {
    error?: string;
    mailto?: string;
    upgradeContactEmail?: string;
  };
  if (!res.ok) return { ok: false, status: res.status, error: data.error || 'Could not record payment request' };
  return {
    ok: true,
    mailto: data.mailto || '',
    upgradeContactEmail: data.upgradeContactEmail || '',
  };
}

export async function startCheckout(plan: CloudSyncPlan): Promise<
  | { ok: true; checkoutUrl: string }
  | { ok: false; status: number; error: string }
> {
  const res = await fetch('/api/billing/checkout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Origin: location.origin },
    body: JSON.stringify({ plan }),
  });
  const data = await res.json().catch(() => ({})) as { checkoutUrl?: string; error?: string };
  if (!res.ok || !data.checkoutUrl) {
    return { ok: false, status: res.status, error: data.error || 'Could not start checkout' };
  }
  return { ok: true, checkoutUrl: data.checkoutUrl };
}

export async function openBillingPortal(): Promise<
  | { ok: true; link: string }
  | { ok: false; status: number; error: string }
> {
  const res = await fetch('/api/billing/portal', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Origin: location.origin },
    body: '{}',
  });
  const data = await res.json().catch(() => ({})) as { link?: string; error?: string };
  if (!res.ok || !data.link) {
    return { ok: false, status: res.status, error: data.error || 'Could not open billing portal' };
  }
  return { ok: true, link: data.link };
}

export async function claimEarlyAccess(): Promise<
  | { ok: true; code: string; status: CloudStatus }
  | { ok: false; status: number; error: string; code?: string }
> {
  const res = await fetch('/api/early-access/claim', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Origin: location.origin },
    body: '{}',
  });
  const data = await res.json().catch(() => ({})) as Partial<CloudStatus> & { error?: string; code?: string };
  if (!res.ok) {
    return { ok: false, status: res.status, error: data.error || 'Could not claim early access', code: data.code };
  }
  return {
    ok: true,
    code: data.code || 'claimed',
    status: {
      configured: !!data.configured,
      oauthConfigured: !!data.oauthConfigured,
      dbConfigured: !!data.dbConfigured,
      paymentLinkUrl: data.paymentLinkUrl ?? null,
      upgradeContactEmail: data.upgradeContactEmail ?? null,
      billingConfigured: !!data.billingConfigured,
      plans: data.plans ?? emptyPlans(),
      portalAvailable: !!data.portalAvailable,
      earlyAccessRemaining: data.earlyAccessRemaining ?? null,
      earlyAccessLimit: data.earlyAccessLimit ?? null,
      earlyAccessDays: data.earlyAccessDays ?? null,
      turnstileSiteKey: data.turnstileSiteKey ?? null,
      turnstileRequired: !!data.turnstileRequired,
      cfWebAnalyticsToken: data.cfWebAnalyticsToken ?? null,
      user: data.user ?? null,
    },
  };
}

export async function submitFeedback(message: string): Promise<
  | { ok: true }
  | { ok: false; error: string }
> {
  const res = await fetch('/api/feedback', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Origin: location.origin },
    body: JSON.stringify({ message }),
  });
  const data = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) return { ok: false, error: data.error || 'Could not send feedback' };
  return { ok: true };
}
