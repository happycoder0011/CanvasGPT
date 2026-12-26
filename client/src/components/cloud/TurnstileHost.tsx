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
    return new Promise((resolve) => existing.addEventListener('load', () => resolve(), { once: true }));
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

export function TurnstileHost() {
  const [, bump] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const state = getTurnstileState();

  useEffect(() => subscribeTurnstile(() => bump((n) => n + 1)), []);

  useEffect(() => {
    if (!state.pending || !state.siteKey || !box.current) return;
    let cancelled = false;
    void loadScript().then(() => {
      if (cancelled || !box.current || !window.turnstile || !state.siteKey) return;
      if (widgetId.current) window.turnstile.remove(widgetId.current);
      widgetId.current = window.turnstile.render(box.current, {
        sitekey: state.siteKey,
        action: state.action,
        callback: (token: string) => completeTurnstile(token),
        'error-callback': () => failTurnstile('Bot check failed'),
        'expired-callback': () => { if (widgetId.current) window.turnstile?.reset(widgetId.current); },
      });
    }).catch(() => failTurnstile('Could not load the bot check'));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        window.turnstile.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [state.pending, state.siteKey, state.action]);

  if (!state.pending) return null;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/20" role="dialog" aria-label="Bot check">
      <div className="w-[min(360px,92vw)] rounded-xl border border-canvas-border bg-canvas-surface p-4 shadow-chat">
        <p className="text-sm text-canvas-text mb-3">Quick check that you are a person.</p>
        <div ref={box} />
        <button type="button" className="mt-3 text-xs text-canvas-muted hover:text-canvas-text" onClick={() => failTurnstile()}>
          Cancel
        </button>
      </div>
    </div>
  );
}
