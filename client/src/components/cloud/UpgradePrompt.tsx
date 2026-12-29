import React, { useCallback, useState } from 'react';
import { requestUpgradePayment, startCheckout, type BillingPlans } from '@/lib/cloud/api';
import { DEFAULT_UPGRADE_CONTACT_EMAIL, upgradeMailto } from '@/lib/cloud/upgrade';
import {
  CLOUD_SYNC_ANNUAL_PRICE_LABEL,
  CLOUD_SYNC_MONTHLY_PRICE_LABEL,
  CLOUD_SYNC_PLANS,
  cloudSyncPriceSentence,
  type CloudSyncPlan,
} from '@/lib/cloud/pricing';
import { useUIStore } from '@/stores/ui.store';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';
import { track } from '@/lib/analytics';

export interface UpgradePromptProps {
  accountEmail?: string | null;
  paymentLinkUrl?: string | null;
  upgradeContactEmail?: string | null;
  /** When Dodo is configured, which plans are available. */
  billingConfigured?: boolean;
  plans?: BillingPlans | null;
  earlyAccessRemaining?: number | null;
  earlyAccessDays?: number | null;
  onClaimEarlyAccess?: () => void;
  claimingEarly?: boolean;
  onClose: () => void;
  /** When true, show as a fixed dialog overlay. Landing page embeds without overlay. */
  dialog?: boolean;
}

export function UpgradePrompt({
  accountEmail,
  paymentLinkUrl,
  upgradeContactEmail,
  billingConfigured = false,
  plans = null,
  earlyAccessRemaining = null,
  earlyAccessDays = null,
  onClaimEarlyAccess,
  claimingEarly = false,
  onClose,
  dialog = true,
}: UpgradePromptProps) {
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState<CloudSyncPlan | 'email' | null>(null);
  const contact = upgradeContactEmail || DEFAULT_UPGRADE_CONTACT_EMAIL;
  const close = useCallback(() => onClose(), [onClose]);
  useDialogEscape(dialog, close);

  const showMonthly = billingConfigured && !!plans?.monthly;
  const showAnnual = billingConfigured && !!plans?.annual;
  const showCheckout = showMonthly || showAnnual;
  const showEmailFallback = !showCheckout && !paymentLinkUrl;

  const checkout = async (plan: CloudSyncPlan) => {
    if (!accountEmail) {
      toast('Sign in with Google first so we know which account wants Cloud Sync.', 'info');
      return;
    }
    setBusy(plan);
    try {
      track('checkout_started');
      const res = await startCheckout(plan);
      if (!res.ok) {
        toast(res.error, 'error');
        return;
      }
      window.location.href = res.checkoutUrl;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not start checkout', 'error');
    } finally {
      setBusy(null);
    }
  };

  const requestPay = async () => {
    if (!accountEmail) {
      toast('Sign in with Google first so we know which account wants Cloud Sync.', 'info');
      return;
    }
    setBusy('email');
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
      setBusy(null);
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

      <h2 className="pr-10 text-base font-medium text-canvas-text">{cloudSyncPriceSentence()}</h2>
      <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
        Local canvases stay free. Cloud Sync signs in with Google and keeps your canvases across devices.
        {showAnnual ? ` Or save with ${CLOUD_SYNC_ANNUAL_PRICE_LABEL}.` : ''}
      </p>
      {accountEmail ? (
        <p className="mt-3 text-xs text-canvas-muted" data-testid="upgrade-signed-in-as">
          Signed in as <span className="text-canvas-text">{accountEmail}</span>
        </p>
      ) : (
        <p className="mt-3 text-xs text-canvas-muted">
          Sign in on the canvas first, then upgrade so we can match your account.
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2">
        {onClaimEarlyAccess && typeof earlyAccessRemaining === 'number' && earlyAccessRemaining > 0 ? (
          <button
            type="button"
            data-testid="upgrade-claim-early-access"
            disabled={!!busy || claimingEarly || (!accountEmail && dialog)}
            onClick={onClaimEarlyAccess}
            className="btn btn-primary w-full"
          >
            {claimingEarly
              ? 'Claiming…'
              : `Claim free early access (${earlyAccessRemaining} left${earlyAccessDays ? ` · ${earlyAccessDays} days` : ''})`}
          </button>
        ) : null}
        {showMonthly ? (
          <button
            type="button"
            data-testid="checkout-monthly"
            disabled={!!busy || (!accountEmail && dialog)}
            onClick={() => void checkout('monthly')}
            className="btn btn-primary w-full"
          >
            {busy === 'monthly' ? 'Starting…' : CLOUD_SYNC_PLANS.monthly.cta}
          </button>
        ) : null}
        {showAnnual ? (
          <button
            type="button"
            data-testid="checkout-annual"
            disabled={!!busy || (!accountEmail && dialog)}
            onClick={() => void checkout('annual')}
            className="btn btn-secondary w-full"
          >
            {busy === 'annual' ? 'Starting…' : CLOUD_SYNC_PLANS.annual.cta}
          </button>
        ) : null}
        {showAnnual ? (
          <p className="text-xs text-canvas-muted">{CLOUD_SYNC_PLANS.annual.blurb}</p>
        ) : null}

        {paymentLinkUrl && !showCheckout ? (
          <a
            href={paymentLinkUrl}
            className="btn btn-primary w-full"
            data-testid="payment-link"
          >
            Upgrade · {CLOUD_SYNC_MONTHLY_PRICE_LABEL}
          </a>
        ) : null}

        {showEmailFallback ? (
          <>
            <button
              type="button"
              data-testid="request-to-pay"
              disabled={!!busy || (!accountEmail && dialog)}
              onClick={() => void requestPay()}
              className="btn btn-secondary w-full"
            >
              {busy === 'email' ? 'Sending…' : 'Request to pay by email'}
            </button>
            <p className="text-xs text-canvas-muted" data-testid="payment-unlinked">
              Checkout is not linked yet. Email tells the owner you want Cloud Sync
              ({CLOUD_SYNC_MONTHLY_PRICE_LABEL} or {CLOUD_SYNC_ANNUAL_PRICE_LABEL}); local canvases still work.
            </p>
          </>
        ) : null}

        {showCheckout ? (
          <p className="text-xs text-canvas-muted">
            Subscribers can manage or cancel anytime from the customer portal after upgrading.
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
