import React, { useEffect, useState } from 'react';
import { Cloud, LogOut } from 'lucide-react';
import {
  fetchCloudStatus, listRemoteCanvases, logoutCloud, putRemoteCanvas, startGoogleSignIn, type CloudStatus,
} from '@/lib/cloud/api';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { loadCanvasRecord } from '@/lib/workspace/storage';
import { getWorkspaceKV, useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { navigate } from '@/components/landing/LandingPage';

export function CloudBar() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const toast = useUIStore((s) => s.toast);

  const refresh = async () => {
    const next = await fetchCloudStatus();
    configureTurnstile({ siteKey: next.turnstileSiteKey, required: next.turnstileRequired });
    setStatus(next);
  };

  useEffect(() => { void refresh(); }, []);

  const signIn = async () => {
    try {
      if (!status?.oauthConfigured) {
        toast('Google sign-in is not configured yet.', 'info');
        return;
      }
      if (status.turnstileRequired) {
        const token = await requestTurnstile('signin');
        await startGoogleSignIn(token);
        return;
      }
      await startGoogleSignIn();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sign-in failed', 'error');
    }
  };

  const sync = async () => {
    if (!status?.configured) {
      toast('Cloud Sync is not configured yet.', 'info');
      return;
    }
    if (!status.user) {
      await signIn();
      return;
    }
    if (!status.user.isPro) {
      setUpgrade(true);
      return;
    }
    try {
      await useWorkspaceStore.getState().flush();
      const ws = useWorkspaceStore.getState();
      const kv = getWorkspaceKV();
      for (const node of Object.values(ws.index.nodes)) {
        if (node.type !== 'canvas') continue;
        const rec = await loadCanvasRecord(kv, node.id);
        if (!rec) continue;
        await putRemoteCanvas(node.id, node.name, rec, new Date(rec.lastActive || Date.now()).toISOString());
      }
      const remote = await listRemoteCanvases();
      if (!remote.ok) {
        if (remote.status === 403) setUpgrade(true);
        else toast(remote.error, 'error');
        return;
      }
      toast(`Synced ${remote.canvases.length} canvas${remote.canvases.length === 1 ? '' : 'es'}`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Cloud Sync failed', 'error');
    }
  };

  return (
    <>
      <div className="absolute top-4 right-4 z-40 flex items-center gap-2 max-sm:right-3">
        <button
          type="button"
          data-testid="cloud-sync"
          onClick={() => void sync()}
          className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface px-2.5 py-1.5 text-xs text-canvas-muted hover:text-canvas-text"
          title="Cloud Sync"
        >
          <Cloud className="h-3.5 w-3.5" />
          Cloud Sync
        </button>
        {status?.user ? (
          <button
            type="button"
            data-testid="cloud-logout"
            onClick={() => void logoutCloud().then(refresh)}
            className="inline-flex items-center gap-1 rounded-md border border-canvas-border bg-canvas-surface px-2 py-1.5 text-xs text-canvas-muted hover:text-canvas-text"
            title={`Sign out (${status.user.email})`} aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="google-signin"
            onClick={() => void signIn()}
            className="rounded-md border border-canvas-border bg-canvas-surface px-2.5 py-1.5 text-xs text-canvas-muted hover:text-canvas-text"
          >
            Sign in
          </button>
        )}
        <button
          type="button"
          data-testid="open-landing"
          onClick={() => navigate('/')}
          className="rounded-md px-2 py-1.5 text-xs text-canvas-muted hover:text-canvas-text"
        >
          About
        </button>
      </div>

      {upgrade && (
        <div className="fixed inset-0 z-[180] flex items-center justify-center bg-black/20" onClick={() => setUpgrade(false)}>
          <div
            role="dialog"
            aria-label="Upgrade to Cloud Sync"
            data-testid="upgrade-dialog"
            className="w-[min(380px,92vw)] rounded-xl border border-canvas-border bg-canvas-surface p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-medium">Cloud Sync is $10</h2>
            <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
              Local canvases stay free. Cloud Sync signs in with Google and keeps your canvases across devices.
            </p>
            {status?.paymentLinkUrl ? (
              <a
                href={status.paymentLinkUrl}
                className="mt-4 inline-flex rounded-md bg-canvas-accent px-3 py-2 text-sm text-white"
              >
                Upgrade for $10
              </a>
            ) : (
              <p className="mt-4 text-sm text-canvas-muted" data-testid="payment-unlinked">
                Payment checkout is not linked yet. Local canvases still work.
              </p>
            )}
            <button type="button" className="mt-4 block text-xs text-canvas-muted" onClick={() => setUpgrade(false)}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}
