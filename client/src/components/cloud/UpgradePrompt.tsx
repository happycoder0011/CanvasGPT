import React, { useCallback, useState } from 'react';
import { requestUpgradePayment } from '@/lib/cloud/api';
import { DEFAULT_UPGRADE_CONTACT_EMAIL, upgradeMailto } from '@/lib/cloud/upgrade';
import { useUIStore } from '@/stores/ui.store';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';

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
  const close = useCallback(() => onClose(), [onClose]);
  useDialogEscape(dialog, close);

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
      aria-modal={dialog ? true : undefined}
      aria-label={dialog ? 'Upgrade to Cloud Sync' : undefined}
      data-testid="upgrade-dialog"
      className={dialog
        ? 'relative w-[min(400px,92vw)] rounded-xl border border-canvas-border bg-canvas-surface p-5 shadow-chat'
        : 'relative'}
      onClick={dialog ? (e) => e.stopPropagation() : undefined}
    >
      {dialog ? (
        <div className="absolute right-3 top-3">
          <CloseButton onClick={close} label="Close upgrade dialog" testId="upgrade-close" />
        </div>
      ) : null}

      <h2 className="pr-10 text-base font-medium text-canvas-text">Cloud Sync is $10</h2>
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
            className="btn btn-primary w-full"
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
          className="btn btn-secondary w-full"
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
        <button
          type="button"
          className="btn btn-quiet mt-4 text-xs"
          onClick={close}
          data-testid="upgrade-dismiss"
        >
          Keep using local canvases
        </button>
      ) : null}
    </div>
  );

  if (!dialog) return body;

  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center bg-black/20 p-4"
      onClick={close}
      data-testid="upgrade-overlay"
    >
      {body}
    </div>
  );
}
