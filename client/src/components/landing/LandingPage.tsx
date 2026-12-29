import React, { useEffect, useState } from 'react';
import { Cloud, HardDrive } from 'lucide-react';
import { fetchCloudStatus, startCheckout, type CloudStatus } from '@/lib/cloud/api';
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

  useEffect(() => {
    void fetchCloudStatus().then(setStatus);
  }, []);

  const contact = status?.upgradeContactEmail || DEFAULT_UPGRADE_CONTACT_EMAIL;

  return (
    <div className="min-h-screen bg-canvas-bg text-canvas-text">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-6">
        <span className="text-sm font-medium tracking-tight">CanvasGPT</span>
        <button
          type="button"
          data-testid="landing-open-app"
          onClick={() => navigate('/app')}
          className="btn btn-quiet text-sm"
        >
          Open canvas
        </button>
      </header>

      <main className="mx-auto max-w-3xl px-6 pb-20 pt-8">
        <p className="text-xs uppercase tracking-[0.18em] text-canvas-muted">Local-first notes</p>
        <h1 className="mt-3 font-sans text-4xl leading-tight tracking-tight text-canvas-text sm:text-5xl">
          A quiet canvas for reading, thinking, and linking notes.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-canvas-muted">
          CanvasGPT keeps the page calm so your highlights and sentences stay in front.
          Create canvases in this browser for free. Bring your own AI key. Export JSON or PDF whenever you want.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="landing-start"
            onClick={() => navigate('/app')}
            className="btn btn-primary"
          >
            Start a free local canvas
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
            Each canvas picks a template. The agent, offline rules, and labels follow it — and you can rename the hierarchy anytime.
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

        <section id="pricing" className="mt-16 grid gap-4 sm:grid-cols-2">
          <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
            <div className="flex items-center gap-2 text-canvas-muted">
              <HardDrive className="h-4 w-4" />
              <span className="text-xs uppercase tracking-wider">Free · Local</span>
            </div>
            <h2 className="mt-3 text-xl">Everyone</h2>
            <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
              Create and use canvases in this browser. No login. Bring your own AI key.
              Export JSON or PDF. Your notes stay on this device.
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
              Sign in with Google to sync canvases with Cloudflare D1.
              Local canvases stay free even if you never upgrade.
            </p>
            <p className="mt-4 text-2xl">{CLOUD_SYNC_MONTHLY_PRICE_LABEL}</p>
            {status?.plans?.annual ? (
              <p className="mt-1 text-sm text-canvas-muted">or {CLOUD_SYNC_ANNUAL_PRICE_LABEL}</p>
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
                    } else setShowPay(true);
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
                    } else setShowPay(true);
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
                  ? 'Sign in on the canvas to complete checkout.'
                  : `Opens a message to ${contact}. Signed-in requests are also saved server-side.`}
              </p>
            </div>
          </article>
        </section>

        <section className="mt-16 border-t border-canvas-border pt-8">
          <h2 className="text-lg">Support</h2>
          <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
            Questions or feedback: <a className="text-canvas-link underline hover:text-canvas-text" href={`mailto:${contact}?subject=CanvasGPT%20Support`}>{contact}</a>.
            Built by <a className="text-canvas-link underline hover:text-canvas-text" href="https://sheetal.live">Sheetal</a>.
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
          onClose={() => setShowPay(false)}
        />
      ) : null}
    </div>
  );
}
