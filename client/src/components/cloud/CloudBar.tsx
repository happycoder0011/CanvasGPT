import React, { useEffect, useState } from 'react';
import { Cloud, LogOut } from 'lucide-react';
import {
  deleteRemoteCanvas, fetchCloudStatus, listRemoteCanvases, logoutCloud, putRemoteCanvas, startGoogleSignIn,
  type CloudStatus,
} from '@/lib/cloud/api';
import {
  loadPreviouslySyncedIds, planCloudSync, remoteToPersisted, savePreviouslySyncedIds,
} from '@/lib/cloud/sync';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { loadCanvasRecord } from '@/lib/workspace/storage';
import { getWorkspaceKV, useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { navigate } from '@/components/landing/LandingPage';
import { UpgradePrompt } from './UpgradePrompt';

const UPGRADE_DISMISS_KEY = 'cg_upgrade_dismissed';

function wasDismissedFor(email: string): boolean {
  try { return sessionStorage.getItem(UPGRADE_DISMISS_KEY) === email; } catch { return false; }
}

function rememberDismiss(email: string) {
  try { sessionStorage.setItem(UPGRADE_DISMISS_KEY, email); } catch { /* ignore */ }
}

export function CloudBar() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const toast = useUIStore((s) => s.toast);

  const refresh = async () => {
    const next = await fetchCloudStatus();
    configureTurnstile({ siteKey: next.turnstileSiteKey, required: next.turnstileRequired });
    setStatus(next);
    return next;
  };

  useEffect(() => {
    void (async () => {
      const next = await refresh();
      const params = new URLSearchParams(location.search);
      const auth = params.get('auth');
      if (auth === 'ok' || auth) {
        params.delete('auth');
        const qs = params.toString();
        history.replaceState({}, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
      }
      // Show the upgrade prompt after sign-in when the account lacks Cloud Sync —
      // not only when they click Cloud Sync. Dismissible per session.
      if (next.user && !next.user.isPro && !wasDismissedFor(next.user.email)) {
        setUpgrade(true);
      }
    })();
  }, []);

  const dismissUpgrade = () => {
    if (status?.user?.email) rememberDismiss(status.user.email);
    setUpgrade(false);
  };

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
    if (!status?.user) {
      await signIn();
      return;
    }
    if (!status.user.isPro) {
      setUpgrade(true);
      return;
    }
    setSyncing(true);
    try {
      await useWorkspaceStore.getState().flush();
      const ws = useWorkspaceStore.getState();
      const kv = getWorkspaceKV();
      const locals = [];
      for (const node of Object.values(ws.index.nodes)) {
        if (node.type !== 'canvas') continue;
        const rec = await loadCanvasRecord(kv, node.id);
        locals.push({
          id: node.id,
          title: node.name,
          lastActive: rec?.lastActive ?? node.lastActive ?? 0,
          record: rec,
        });
      }

      const remote = await listRemoteCanvases();
      if (!remote.ok) {
        if (remote.status === 403) setUpgrade(true);
        else toast(remote.error, 'error');
        return;
      }

      const prevSynced = loadPreviouslySyncedIds(status.user.id);
      const plan = planCloudSync(locals, remote.canvases, prevSynced);
      let uploaded = 0;
      let downloaded = 0;
      let deleted = 0;
      for (const action of plan) {
        if (action.type === 'upload') {
          const { local } = action;
          if (!local.record) continue;
          await putRemoteCanvas(
            local.id,
            local.title,
            local.record,
            new Date(local.lastActive || Date.now()).toISOString(),
          );
          uploaded += 1;
        } else if (action.type === 'download') {
          const persisted = remoteToPersisted(action.remote);
          await useWorkspaceStore.getState().applyRemoteCanvas({
            id: action.remote.id,
            title: action.remote.title,
            data: persisted,
            open: false,
          });
          downloaded += 1;
        } else if (action.type === 'delete-remote') {
          await deleteRemoteCanvas(action.id);
          deleted += 1;
        } else if (action.type === 'delete-local') {
          await useWorkspaceStore.getState().remove(action.id);
          deleted += 1;
        }
      }

      // Remember the post-sync set so later local deletes are not resurrected as downloads.
      const afterLocal = Object.values(useWorkspaceStore.getState().index.nodes)
        .filter((n) => n.type === 'canvas')
        .map((n) => n.id);
      savePreviouslySyncedIds(status.user.id, afterLocal);

      const parts = [];
      if (uploaded) parts.push(`uploaded ${uploaded}`);
      if (downloaded) parts.push(`downloaded ${downloaded}`);
      if (deleted) parts.push(`removed ${deleted}`);
      const skipped = plan.filter((a) => a.type === 'skip').length;
      if (!parts.length && skipped) toast(`Cloud Sync up to date (${skipped} unchanged)`, 'success');
      else toast(`Synced: ${parts.join(', ') || 'nothing to change'}`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Cloud Sync failed', 'error');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <>
      <div className="absolute top-4 right-4 z-40 flex items-center gap-2 max-sm:right-3">
        <button
          type="button"
          data-testid="cloud-sync"
          onClick={() => void sync()}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface px-2.5 py-1.5 text-xs text-canvas-muted hover:text-canvas-text disabled:opacity-60"
          title="Cloud Sync"
        >
          <Cloud className="h-3.5 w-3.5" />
          {syncing ? 'Syncing…' : 'Cloud Sync'}
        </button>
        {status?.user ? (
          <button
            type="button"
            data-testid="cloud-logout"
            onClick={() => void logoutCloud().then(refresh)}
            className="inline-flex items-center gap-1 rounded-md border border-canvas-border bg-canvas-surface px-2 py-1.5 text-xs text-canvas-muted hover:text-canvas-text"
            title={`Sign out (${status.user.email})`}
            aria-label={`Sign out (${status.user.email})`}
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
        <UpgradePrompt
          accountEmail={status?.user?.email}
          paymentLinkUrl={status?.paymentLinkUrl}
          upgradeContactEmail={status?.upgradeContactEmail}
          onClose={dismissUpgrade}
        />
      )}
    </>
  );
}
