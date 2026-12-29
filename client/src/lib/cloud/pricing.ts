/**
 * Single place for Cloud Sync commercial copy and plan ids.
 * Change labels here; set DODO_PRODUCT_ID_MONTHLY / DODO_PRODUCT_ID_ANNUAL
 * (DODO_PRODUCT_ID is an alias for monthly) in Pages secrets when products change.
 */
export const CLOUD_SYNC_PRODUCT_NAME = 'Cloud Sync';

export const CLOUD_SYNC_MONTHLY_PRICE_LABEL = '$5/month';
export const CLOUD_SYNC_ANNUAL_PRICE_LABEL = '$48/year';

/** Primary price shown in headlines (monthly). */
export const CLOUD_SYNC_PRICE_LABEL = CLOUD_SYNC_MONTHLY_PRICE_LABEL;

export type CloudSyncPlan = 'monthly' | 'annual';

export interface CloudSyncPlanOption {
  id: CloudSyncPlan;
  label: string;
  /** Short button text, e.g. "Upgrade · $5/month". */
  cta: string;
  blurb: string;
}

export const CLOUD_SYNC_PLANS: Record<CloudSyncPlan, CloudSyncPlanOption> = {
  monthly: {
    id: 'monthly',
    label: CLOUD_SYNC_MONTHLY_PRICE_LABEL,
    cta: `Upgrade · ${CLOUD_SYNC_MONTHLY_PRICE_LABEL}`,
    blurb: 'Billed monthly. Cancel anytime.',
  },
  annual: {
    id: 'annual',
    label: CLOUD_SYNC_ANNUAL_PRICE_LABEL,
    cta: `Upgrade · ${CLOUD_SYNC_ANNUAL_PRICE_LABEL}`,
    blurb: 'Two months free vs paying monthly.',
  },
};

/** Headline: "Cloud Sync is $5/month". */
export function cloudSyncPriceSentence(prefix = 'Cloud Sync is'): string {
  return `${prefix} ${CLOUD_SYNC_MONTHLY_PRICE_LABEL}`;
}

/** Body copy for mailto / support when checkout is not linked. */
export function cloudSyncPayRequestBody(accountEmail: string): string {
  return [
    'Hi,',
    '',
    `I'd like to pay for CanvasGPT Cloud Sync (${CLOUD_SYNC_MONTHLY_PRICE_LABEL}, or ${CLOUD_SYNC_ANNUAL_PRICE_LABEL}).`,
    '',
    `My signed-in account: ${accountEmail.trim().toLowerCase()}`,
    '',
    'Thanks.',
  ].join('\n');
}
