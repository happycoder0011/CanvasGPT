import React, { useEffect, useRef, useState } from 'react';
import {
  completeTurnstile, failTurnstile, getTurnstileState, subscribeTurnstile,
} from '@/lib/cloud/turnstile';

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  const existing = document.querySelector('script[data-canvasgpt-turnstile]');
  if (existing) {
    return new Promise((resolve, reject) => {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Could not load Turnstile')), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.dataset.canvasgptTurnstile = '1';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Turnstile'));
    document.head.appendChild(s);
  });
}

/**
 * Overlay that renders an explicit Turnstile widget while a challenge is pending.
 *
 * Stability notes (headless Chrome / StrictMode):
 * - Do not tear down + fail on transient `error-callback` — reset and show a message.
 * - Ignore async work after effect cleanup (StrictMode remount) so a cancelled
 *   load cannot failTurnstile the remounted challenge.
 * - Keep the widget mounted for the life of `pending`; do not remount on every
 *   parent re-render.
 */
export function TurnstileHost() {
  const [, bump] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = getTurnstileState();
  const pending = state.pending;
  const siteKey = state.siteKey;

  useEffect(() => subscribeTurnstile(() => bump((n) => n + 1)), []);

  useEffect(() => {
    if (!pending || !siteKey) {
      setError(null);
      return;
    }

    let cancelled = false;
    setError(null);

    const mount = async () => {
      try {
        await loadScript();
      } catch {
        if (cancelled) return;
        const message = 'Could not load the bot check';
        setError(message);
        failTurnstile(message);
        return;
      }
      if (cancelled || !box.current || !window.turnstile) return;
      if (widgetId.current) return;

      const action = getTurnstileState().action;
      widgetId.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        action,
        callback: (token: string) => {
          if (cancelled) return;
          setError(null);
          completeTurnstile(token);
        },
        // Transient widget errors (common in headless / after remount): reset,
        // keep the dialog open, and tell the user — do not failTurnstile.
        'error-callback': () => {
          if (cancelled) return;
          setError('Bot check had a problem. Retrying…');
          if (widgetId.current) {
            try { window.turnstile?.reset(widgetId.current); }
            catch { /* widget may already be gone */ }
          }
        },
        'expired-callback': () => {
          if (cancelled) return;
          if (widgetId.current) {
            try { window.turnstile?.reset(widgetId.current); }
            catch { /* ignore */ }
          }
        },
      });
    };

    // Wait a frame so the ref is attached after the dialog mounts.
    const frame = requestAnimationFrame(() => { void mount(); });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (widgetId.current && window.turnstile) {
        try { window.turnstile.remove(widgetId.current); }
        catch { /* ignore */ }
        widgetId.current = null;
      }
    };
  }, [pending, siteKey]);

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/20"
      role="dialog"
      aria-label="Bot check"
      aria-modal="true"
      // Backdrop clicks must not dismiss — only Cancel / hard failure should.
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-[min(360px,92vw)] rounded-xl border border-canvas-border bg-canvas-surface p-4 shadow-chat"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm text-canvas-text mb-3">Quick check that you are a person.</p>
        <div ref={box} data-testid="turnstile-widget" />
        {error ? (
          <p className="mt-2 text-xs text-red-600" role="alert" data-testid="turnstile-error">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="mt-3 text-xs text-canvas-muted hover:text-canvas-text"
          onClick={() => failTurnstile()}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
