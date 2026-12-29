import React, { useEffect, useRef, useState } from 'react';
import { Cloud } from 'lucide-react';
import { fetchCloudStatus, startGoogleSignIn } from '@/lib/cloud/api';
import { getCanvasGateSession, setCanvasGateSession } from '@/lib/cloud/canvasGate';
import {
  readSignInNudgeDismissedAt,
  shouldShowSignInNudge,
  writeSignInNudgeDismissedAt,
} from '@/lib/cloud/signinNudge';
import { track } from '@/lib/analytics';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { CloseButton } from '@/components/ui/CloseButton';

const INTERACTION_IDLE_MS = 2 * 60 * 1000;

function useActiveMs(enabled: boolean): number {
  const [activeMs, setActiveMs] = useState(0);
  const lastTick = useRef<number | null>(null);
  const visible = useRef(typeof document !== 'undefined' ? document.visibilityState === 'visible' : true);
  const lastInteraction = useUIStore((s) => s.lastUserInteraction);

  useEffect(() => {
    if (!enabled) return;
    const onVis = () => {
      visible.current = document.visibilityState === 'visible';
      if (!visible.current) lastTick.current = null;
    };
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(() => {
      if (!visible.current || !lastInteraction) {
        lastTick.current = null;
        return;
      }
      const now = Date.now();
      if (now - lastInteraction > INTERACTION_IDLE_MS) {
        lastTick.current = null;
        return;
      }
      if (lastTick.current === null) {
        lastTick.current = now;
        return;
      }
      setActiveMs((m) => m + (now - lastTick.current!));
      lastTick.current = now;
    }, 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(id);
    };
  }, [enabled, lastInteraction]);

  return activeMs;
}

export interface SignInNudgeProps {
  onboardingDone: boolean;
  blocksBaseline: number;
}

export function SignInNudge({ onboardingDone, blocksBaseline }: SignInNudgeProps) {
  const [open, setOpen] = useState(false);
  const shownVisit = useRef(false);
  const blockCount = useCanvasStore((s) => s.blockOrder.length);
  const userBlocks = Math.max(0, blockCount - blocksBaseline);
  const [signedIn, setSignedIn] = useState(() => getCanvasGateSession().signedIn);
  const activeMs = useActiveMs(!signedIn && onboardingDone);
  const toast = useUIStore((s) => s.toast);

  useEffect(() => {
    void fetchCloudStatus().then((s) => {
      setCanvasGateSession({ signedIn: !!s.user, oauthConfigured: s.oauthConfigured });
      setSignedIn(!!s.user);
    });
  }, []);

  useEffect(() => {
    if (!onboardingDone) return;
    if (shouldShowSignInNudge({
      signedIn,
      dismissedAt: readSignInNudgeDismissedAt(),
      now: Date.now(),
      activeMs,
      userBlocksAdded: userBlocks,
      shownThisVisit: shownVisit.current,
    })) {
      shownVisit.current = true;
      setOpen(true);
      track('signin_nudge_shown');
    }
  }, [activeMs, userBlocks, onboardingDone, signedIn]);

  if (!open || signedIn) return null;

  const dismiss = () => {
    writeSignInNudgeDismissedAt(Date.now());
    track('signin_nudge_dismissed');
    setOpen(false);
  };

  const signIn = async () => {
    track('signin_nudge_clicked');
    try {
      const status = await fetchCloudStatus();
      configureTurnstile({ siteKey: status.turnstileSiteKey, required: status.turnstileRequired });
      if (!status.oauthConfigured) {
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

  return (
    <div
      data-testid="signin-nudge"
      className="fixed bottom-28 left-4 z-[45] w-[min(320px,calc(100vw-2rem))] rounded-xl border border-canvas-border bg-canvas-surface p-4 shadow-lg pointer-events-auto"
    >
      <div className="absolute right-2 top-2">
        <CloseButton onClick={dismiss} label="Dismiss sign-in suggestion" testId="signin-nudge-dismiss" />
      </div>
      <div className="flex items-start gap-2 pr-6">
        <Cloud className="h-4 w-4 text-canvas-accent shrink-0 mt-0.5" aria-hidden />
        <div>
          <p className="text-sm font-medium text-canvas-text">Sign in to save more canvases</p>
          <p className="mt-1 text-xs text-canvas-muted leading-relaxed">
            Your work stays local for free. Google sign-in unlocks extra canvases and optional Cloud Sync.
          </p>
          <button type="button" data-testid="signin-nudge-cta" onClick={() => void signIn()} className="btn btn-primary text-xs mt-3">
            Sign in with Google
          </button>
        </div>
      </div>
    </div>
  );
}