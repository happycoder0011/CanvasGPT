import React, { useState } from 'react';
import { requestUpgradePayment } from '@/lib/cloud/api';
import { DEFAULT_UPGRADE_CONTACT_EMAIL, upgradeMailto } from '@/lib/cloud/upgrade';
import { useUIStore } from '@/stores/ui.store';

export interface UpgradePromptProps {
  accountEmail?: string | null;
  paymentLinkUrl?: string | null;
  upgradeContactEmail?: string | null;
  onClose: () => void;
  /** When true, show as a fixed dialog overlay. Landing page embeds without overlay. */
  dialog?: boolean;
}

export function UpgradePrompt({
  accountEmail,
  paymentLinkUrl,
  upgradeContactEmail,
  onClose,
  dialog = true,
}: UpgradePromptProps) {
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const contact = upgradeContactEmail || DEFAULT_UPGRADE_CONTACT_EMAIL;

  const requestPay = async () => {
    if (!accountEmail) {
      toast('Sign in with Google first so we know which account wants Cloud Sync.', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await requestUpgradePayment();
      const mailto = res.ok && res.mailto
        ? res.mailto
        : upgradeMailto({ contactEmail: contact, accountEmail });
      if (res.ok) toast('Request recorded. Opening your email app…', 'success');
      else toast(res.error, 'error');
      window.location.href = mailto;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not record payment request', 'error');
      window.location.href = upgradeMailto({ contactEmail: contact, accountEmail });
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div
      role={dialog ? 'dialog' : undefined}
      aria-label={dialog ? 'Upgrade to Cloud Sync' : undefined}
      data-testid="upgrade-dialog"
      className={dialog
        ? 'w-[min(400px,92vw)] rounded-xl border border-canvas-border bg-canvas-surface p-5'
        : ''}
      onClick={dialog ? (e) => e.stopPropagation() : undefined}
    >
      <h2 className="text-base font-medium text-canvas-text">Cloud Sync is $10</h2>
      <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
        Local canvases stay free. Cloud Sync signs in with Google and keeps your canvases across devices.
      </p>
      {accountEmail ? (
        <p className="mt-3 text-xs text-canvas-muted" data-testid="upgrade-signed-in-as">
          Signed in as <span className="text-canvas-text">{accountEmail}</span>
        </p>
      ) : (
        <p className="mt-3 text-xs text-canvas-muted">
          Sign in on the canvas first, then request to pay so we can match your account.
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2">
        {paymentLinkUrl ? (
          <a
            href={paymentLinkUrl}
            className="inline-flex justify-center rounded-md bg-canvas-accent px-3 py-2 text-sm text-white"
            data-testid="payment-link"
          >
            Upgrade for $10
          </a>
        ) : null}
        <button
          type="button"
          data-testid="request-to-pay"
          disabled={busy || (!accountEmail && dialog)}
          onClick={() => void requestPay()}
          className="inline-flex justify-center rounded-md border border-canvas-border bg-canvas-bg px-3 py-2 text-sm text-canvas-text hover:bg-canvas-border/20 disabled:opacity-50"
        >
          {busy ? 'Sending…' : 'Request to pay by email'}
        </button>
        {!paymentLinkUrl ? (
          <p className="text-xs text-canvas-muted" data-testid="payment-unlinked">
            Payment checkout is not linked yet. Email tells the owner you want Cloud Sync; local canvases still work.
          </p>
        ) : null}
      </div>

      {dialog ? (
        <button type="button" className="mt-4 block text-xs text-canvas-muted" onClick={onClose} data-testid="upgrade-dismiss">
          Keep using local canvases
        </button>
      ) : null}
    </div>
  );

  if (!dialog) return body;

  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center bg-black/20"
      onClick={onClose}
      data-testid="upgrade-overlay"
    >
      {body}
    </div>
  );
}
