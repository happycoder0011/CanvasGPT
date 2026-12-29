import React, { useEffect, useState } from 'react';
import { Cloud, HardDrive, Sparkles } from 'lucide-react';
import { fetchCloudStatus, startCheckout, startGoogleSignIn, type CloudStatus } from '@/lib/cloud/api';
import { DEFAULT_UPGRADE_CONTACT_EMAIL, upgradeMailto } from '@/lib/cloud/upgrade';
import {
  CLOUD_SYNC_ANNUAL_PRICE_LABEL,
  CLOUD_SYNC_MONTHLY_PRICE_LABEL,
  CLOUD_SYNC_PLANS,
} from '@/lib/cloud/pricing';
import { UpgradePrompt } from '@/components/cloud/UpgradePrompt';
import { track } from '@/lib/analytics';

export function navigate(path: string) {
  if (location.pathname === path) return;
  history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function LandingPage() {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [showPay, setShowPay] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  useEffect(() => {
    void fetchCloudStatus().then(setStatus);
  }, []);

  const signIn = async () => {
    setSignInError(null);
    try {
      await startGoogleSignIn();
    } catch (e) {
      setSignInError(e instanceof Error ? e.message : 'Sign-in failed');
    }
  };

  const contact = status?.upgradeContactEmail || DEFAULT_UPGRADE_CONTACT_EMAIL;
  const earlyLeft = status?.earlyAccessRemaining;
  const earlyDays = status?.earlyAccessDays ?? 90;
  const earlyLimit = status?.earlyAccessLimit ?? 100;
  // Always show the annual price in copy; checkout button still depends on billing config.
  const showAnnual = true;

  return (
    <div className="min-h-screen bg-canvas-bg text-canvas-text">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-6">
        <span className="text-sm font-medium tracking-tight">CanvasGPT</span>
        <div className="flex items-center gap-3">
          {status?.oauthConfigured && !status.user ? (
            <button
              type="button"
              data-testid="landing-google-signin"
              onClick={() => void signIn()}
              className="btn btn-quiet text-sm"
            >
              Sign in
            </button>
          ) : null}
          <button
            type="button"
            data-testid="landing-open-app"
            onClick={() => navigate('/app')}
            className="btn btn-quiet text-sm"
          >
            Open canvas
          </button>
        </div>
      </header>
      {signInError ? (
        <p className="mx-auto max-w-3xl px-6 text-sm text-red-600" role="alert">{signInError}</p>
      ) : null}

      <main className="mx-auto max-w-3xl px-6 pb-20 pt-8">
        <p className="text-xs uppercase tracking-[0.18em] text-canvas-muted">Local-first notes</p>
        <h1 className="mt-3 font-sans text-4xl leading-tight tracking-tight text-canvas-text sm:text-5xl">
          A quiet canvas for reading, thinking, and linking notes.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-canvas-muted">
          Start with one free canvas in this browser. Sign in for more canvases and a free AI trial,
          or bring your own key anytime. Export JSON or PDF whenever you want.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="landing-start"
            onClick={() => navigate('/app')}
            className="btn btn-primary"
          >
            Start a free canvas
          </button>
          <a href="#templates" className="btn btn-secondary no-underline">
            See templates
          </a>
          <a href="#pricing" className="btn btn-quiet no-underline text-sm">
            Pricing
          </a>
        </div>

        <section id="templates" className="mt-16" data-testid="landing-templates">
          <h2 className="text-lg">Three ways to map your thinking</h2>
          <p className="mt-2 text-sm leading-relaxed text-canvas-muted max-w-xl">
            Each canvas picks a template. The agent and labels follow it — and you can rename the hierarchy anytime.
          </p>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <h3 className="text-base font-medium">Book</h3>
              <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
                Chapters, key ideas, quotes, and takeaways while you read.
              </p>
            </article>
            <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <h3 className="text-base font-medium">Research</h3>
              <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
                Topics, sources, methods, findings, scope, and future work for papers and studies.
              </p>
            </article>
            <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <h3 className="text-base font-medium">Notes</h3>
              <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
                A flexible hierarchy with neutral labels you can rename to fit any project.
              </p>
            </article>
          </div>
        </section>

        <section id="pricing" className="mt-16 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <div className="flex items-center gap-2 text-canvas-muted">
                <HardDrive className="h-4 w-4" />
                <span className="text-xs uppercase tracking-wider">Free</span>
              </div>
              <h2 className="mt-3 text-xl">Get started</h2>
              <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
                One canvas without signing in. Sign in for more canvases and a free AI trial
                (or add your own key). Export JSON or PDF anytime — notes stay on this device until you sync.
              </p>
              <p className="mt-4 text-2xl">$0</p>
            </article>

            <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <div className="flex items-center gap-2 text-canvas-muted">
                <Cloud className="h-4 w-4" />
                <span className="text-xs uppercase tracking-wider">Cloud Sync</span>
              </div>
              <h2 className="mt-3 text-xl">Across devices</h2>
              <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
                Sign in with Google to keep canvases in sync on every device.
                Local canvases stay free even if you never upgrade.
              </p>
              <p className="mt-4 text-2xl">{CLOUD_SYNC_MONTHLY_PRICE_LABEL}</p>
              {showAnnual ? (
                <p className="mt-1 text-sm text-canvas-muted" data-testid="landing-annual-price">
                  or {CLOUD_SYNC_ANNUAL_PRICE_LABEL}
                </p>
              ) : null}
              <div className="mt-4 flex flex-col gap-2">
                {status?.billingConfigured && status.plans?.monthly ? (
                  <button
                    type="button"
                    data-testid="landing-checkout-monthly"
                    className="btn btn-primary w-full"
                    onClick={() => {
                      if (status.user) {
                        track('checkout_started');
                        void startCheckout('monthly').then((r) => {
                          if (r.ok) location.href = r.checkoutUrl;
                          else setShowPay(true);
                        });
                      } else void signIn();
                    }}
                  >
                    {CLOUD_SYNC_PLANS.monthly.cta}
                  </button>
                ) : null}
                {status?.billingConfigured && status.plans?.annual ? (
                  <button
                    type="button"
                    data-testid="landing-checkout-annual"
                    className="btn btn-secondary w-full"
                    onClick={() => {
                      if (status.user) {
                        track('checkout_started');
                        void startCheckout('annual').then((r) => {
                          if (r.ok) location.href = r.checkoutUrl;
                          else setShowPay(true);
                        });
                      } else void signIn();
                    }}
                  >
                    {CLOUD_SYNC_PLANS.annual.cta}
                  </button>
                ) : null}
                {!status?.billingConfigured && status?.paymentLinkUrl ? (
                  <a
                    href={status.paymentLinkUrl}
                    className="btn btn-primary w-full no-underline"
                  >
                    Upgrade · {CLOUD_SYNC_MONTHLY_PRICE_LABEL}
                  </a>
                ) : null}
                {!status?.billingConfigured ? (
                  <button
                    type="button"
                    data-testid="landing-request-to-pay"
                    onClick={() => {
                      if (status?.user) setShowPay(true);
                      else {
                        window.location.href = upgradeMailto({
                          contactEmail: contact,
                          accountEmail: '(sign in on the canvas, then request again so we can match your Google account)',
                        });
                      }
                    }}
                    className="btn btn-secondary w-full"
                  >
                    Request to pay by email
                  </button>
                ) : null}
                <p className="text-xs text-canvas-muted">
                  {status?.billingConfigured
                    ? 'Sign in on the canvas to complete checkout. Manage or cancel anytime from the customer portal.'
                    : `Opens a message to ${contact}.`}
                </p>
              </div>
            </article>
          </div>

          <article
            className="rounded-xl border border-dashed border-canvas-border bg-canvas-surface/60 p-5"
            data-testid="landing-early-access"
          >
            <div className="flex items-center gap-2 text-canvas-muted">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs uppercase tracking-wider">Early access</span>
            </div>
            <h2 className="mt-3 text-lg">Try Cloud Sync free</h2>
            <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
              The first {earlyLimit} signed-in accounts can claim {earlyDays} days of Cloud Sync at no charge.
              {typeof earlyLeft === 'number'
                ? earlyLeft > 0
                  ? ` ${earlyLeft} spots left.`
                  : ' Spots are currently full — join the wait by requesting to pay.'
                : ' Sign in on the canvas to claim a spot.'}
            </p>
            <button
              type="button"
              data-testid="landing-early-access-cta"
              className="btn btn-primary mt-3 text-sm"
              onClick={() => {
                if (status?.user) navigate('/app');
                else if (status?.oauthConfigured) void signIn();
                else navigate('/app');
              }}
            >
              {status?.user ? 'Open canvas to claim' : 'Sign in to claim'}
            </button>
          </article>
        </section>

        <section className="mt-16 border-t border-canvas-border pt-8">
          <h2 className="text-lg">Support</h2>
          <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
            Questions or feedback:{' '}
            <a className="text-canvas-link underline hover:text-canvas-text" href={`mailto:${contact}?subject=CanvasGPT%20Support`}>
              {contact}
            </a>
            . Built by <a className="text-canvas-link underline hover:text-canvas-text" href="https://sheetal.live">Sheetal</a>.
          </p>
        </section>
      </main>

      {showPay ? (
        <UpgradePrompt
          accountEmail={status?.user?.email}
          paymentLinkUrl={status?.paymentLinkUrl}
          upgradeContactEmail={status?.upgradeContactEmail}
          billingConfigured={!!status?.billingConfigured}
          plans={status?.plans}
          earlyAccessRemaining={status?.earlyAccessRemaining}
          earlyAccessDays={status?.earlyAccessDays}
          onClose={() => setShowPay(false)}
        />
      ) : null}
    </div>
  );
}
