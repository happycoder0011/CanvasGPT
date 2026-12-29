import React, { useEffect, useState } from 'react';
import { Cloud, LogOut } from 'lucide-react';
import {
  claimEarlyAccess, deleteRemoteCanvas, fetchCloudStatus, listRemoteCanvases, logoutCloud,
  openBillingPortal, putRemoteCanvas, startGoogleSignIn,
  type CloudStatus,
} from '@/lib/cloud/api';
import {
  loadPreviouslySyncedIds, planCloudSync, remoteToPersisted, savePreviouslySyncedIds,
} from '@/lib/cloud/sync';
import { setCanvasGateSession } from '@/lib/cloud/canvasGate';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { loadCanvasRecord } from '@/lib/workspace/storage';
import { getWorkspaceKV, useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { navigate } from '@/components/landing/LandingPage';
import { CloseButton } from '@/components/ui/CloseButton';
import { track } from '@/lib/analytics';
import { UpgradePrompt } from './UpgradePrompt';
import { EarlyAccessFeedback } from './EarlyAccessFeedback';

const UPGRADE_DISMISS_KEY = 'cg_upgrade_dismissed';

function rememberDismiss(email: string) {
  try { sessionStorage.setItem(UPGRADE_DISMISS_KEY, email); } catch { /* ignore */ }
}

export function CloudBar() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const [syncNote, setSyncNote] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const toast = useUIStore((s) => s.toast);

  const applyStatus = (next: CloudStatus) => {
    configureTurnstile({ siteKey: next.turnstileSiteKey, required: next.turnstileRequired });
    setCanvasGateSession({ signedIn: !!next.user, oauthConfigured: next.oauthConfigured });
    setStatus(next);
    return next;
  };

  const refresh = async () => applyStatus(await fetchCloudStatus());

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
      // Post-auth note — not an instant paywall. Upgrade only when they try Cloud Sync.
      if (auth === 'ok' && next.user) {
        setSyncNote(true);
        track('signed_in');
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

  const claimAccess = async () => {
    setClaiming(true);
    try {
      const res = await claimEarlyAccess();
      if (!res.ok) {
        toast(res.error, 'error');
        return;
      }
      applyStatus(res.status);
      track('early_access_claimed');
      toast(
        res.code === 'already_claimed' || res.code === 'already_owner'
          ? 'Early access is already active on this account.'
          : 'Early access claimed — Cloud Sync is unlocked for a limited time.',
        'success',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not claim early access', 'error');
    } finally {
      setClaiming(false);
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
      track('upgrade_prompt_shown');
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
        if (remote.status === 403) {
          track('upgrade_prompt_shown');
          setUpgrade(true);
        } else toast(remote.error, 'error');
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

  const earlyActive = !!(status?.user?.isPro && status.user.earlyAccessUntil);
  const canClaimEarly = !!(
    status?.user
    && !status.user.isPro
    && typeof status.earlyAccessRemaining === 'number'
    && status.earlyAccessRemaining > 0
  );

  return (
    <>
      <div className="absolute top-4 right-4 z-40 flex items-center gap-2 max-sm:right-3 max-sm:top-3 max-sm:flex-wrap max-sm:justify-end">
        <button
          type="button"
          data-testid="cloud-sync"
          onClick={() => void sync()}
          disabled={syncing}
          className="btn btn-secondary text-xs px-2.5 py-1.5 text-canvas-muted"
          title="Cloud Sync"
          aria-label={syncing ? 'Syncing canvases' : 'Cloud Sync'}
        >
          <Cloud className="h-3.5 w-3.5" aria-hidden />
          {syncing ? 'Syncing…' : 'Cloud Sync'}
        </button>
        {status?.user?.isPro && status.portalAvailable ? (
          <button
            type="button"
            data-testid="manage-billing"
            className="btn btn-quiet text-xs px-2 py-1.5"
            title="Manage or cancel Cloud Sync"
            onClick={() => {
              void openBillingPortal().then((r) => {
                if (r.ok) location.href = r.link;
                else toast(r.error, 'error');
              });
            }}
          >
            Billing
          </button>
        ) : null}
        {status?.user ? (
          <button
            type="button"
            data-testid="cloud-logout"
            onClick={() => void logoutCloud().then(refresh)}
            className="btn btn-secondary text-xs px-2 py-1.5 text-canvas-muted"
            title={`Sign out (${status.user.email})`}
            aria-label={`Sign out (${status.user.email})`}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            data-testid="google-signin"
            onClick={() => void signIn()}
            className="btn btn-secondary text-xs px-2.5 py-1.5 text-canvas-muted"
          >
            Sign in
          </button>
        )}
        <button
          type="button"
          data-testid="open-landing"
          onClick={() => navigate('/')}
          className="btn btn-quiet text-xs px-2 py-1.5"
        >
          About
        </button>
      </div>

      {syncNote && status?.user ? (
        <div
          data-testid="post-signin-sync-note"
          className="absolute top-14 right-4 z-40 w-[min(340px,calc(100vw-2rem))] rounded-xl border border-canvas-border bg-canvas-surface p-4 shadow-lg max-sm:top-[4.5rem]"
        >
          <div className="absolute right-2 top-2">
            <CloseButton onClick={() => setSyncNote(false)} label="Dismiss Cloud Sync note" testId="post-signin-dismiss" />
          </div>
          <p className="text-sm font-medium text-canvas-text pr-6">You&apos;re signed in</p>
          <p className="mt-1 text-xs text-canvas-muted leading-relaxed">
            Local canvases stay free on this device. Use <strong className="font-medium text-canvas-text">Cloud Sync</strong> when you want canvases across devices — upgrade only if you choose sync.
          </p>
          {canClaimEarly ? (
            <button
              type="button"
              data-testid="claim-early-access"
              className="btn btn-primary text-xs mt-3"
              disabled={claiming}
              onClick={() => void claimAccess()}
            >
              {claiming ? 'Claiming…' : `Claim free early access (${status.earlyAccessRemaining} left)`}
            </button>
          ) : null}
          <button type="button" className="btn btn-quiet text-xs mt-2" onClick={() => setSyncNote(false)}>
            Got it
          </button>
        </div>
      ) : null}

      {earlyActive ? (
        <div
          data-testid="early-access-badge"
          className="absolute top-14 right-4 z-30 w-[min(320px,calc(100vw-2rem))] max-sm:top-[4.5rem]"
        >
          <EarlyAccessFeedback compact />
        </div>
      ) : null}

      {upgrade && (
        <UpgradePrompt
          accountEmail={status?.user?.email}
          paymentLinkUrl={status?.paymentLinkUrl}
          upgradeContactEmail={status?.upgradeContactEmail}
          billingConfigured={!!status?.billingConfigured}
          plans={status?.plans}
          earlyAccessRemaining={status?.earlyAccessRemaining ?? null}
          earlyAccessDays={status?.earlyAccessDays ?? null}
          onClaimEarlyAccess={canClaimEarly ? () => void claimAccess() : undefined}
          claimingEarly={claiming}
          onClose={dismissUpgrade}
        />
      )}
    </>
  );
}
