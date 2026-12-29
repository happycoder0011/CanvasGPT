export interface CloudUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  isPro: boolean;
}

export interface CloudStatus {
  configured: boolean;
  oauthConfigured: boolean;
  dbConfigured: boolean;
  paymentLinkUrl: string | null;
  upgradeContactEmail: string | null;
  turnstileSiteKey: string | null;
  turnstileRequired: boolean;
  user: CloudUser | null;
}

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
      turnstileSiteKey: data.turnstileSiteKey ?? null,
      turnstileRequired: !!data.turnstileRequired,
      user: data.user ?? null,
    };
  } catch {
    return {
      configured: false,
      oauthConfigured: false,
      dbConfigured: false,
      paymentLinkUrl: null,
      upgradeContactEmail: null,
      turnstileSiteKey: null,
      turnstileRequired: false,
      user: null,
    };
  }
}

export async function logoutCloud(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export async function startGoogleSignIn(turnstileToken?: string): Promise<void> {
  if (turnstileToken) {
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileToken }),
    });
    const next = res.headers.get('Location');
    if (next) {
      location.href = next;
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Sign-in failed' })) as { error?: string };
      throw new Error(err.error || 'Sign-in failed');
    }
    return;
  }
  location.href = '/api/auth/google';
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
