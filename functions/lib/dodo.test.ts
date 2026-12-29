import { describe, expect, it, vi } from 'vitest';
import {
  createCheckoutSession,
  dodoConfigured,
  dodoPlansAvailable,
  monthlyProductId,
  productIdForPlan,
  signDodoWebhookForTests,
  subscriptionActionForEvent,
  verifyDodoWebhook,
} from './dodo';

const secret = `whsec_${btoa('test-webhook-secret-bytes!!')}`;

describe('Dodo product configuration', () => {
  it('treats DODO_PRODUCT_ID as a monthly alias', () => {
    const env = {
      DODO_PAYMENTS_API_KEY: 'k',
      DODO_PAYMENTS_WEBHOOK_SECRET: secret,
      DODO_PRODUCT_ID: 'prod_month',
    };
    expect(monthlyProductId(env)).toBe('prod_month');
    expect(dodoConfigured(env)).toBe(true);
    expect(dodoPlansAvailable(env)).toEqual({ monthly: true, annual: false });
  });

  it('exposes annual only when DODO_PRODUCT_ID_ANNUAL is set', () => {
    const env = {
      DODO_PAYMENTS_API_KEY: 'k',
      DODO_PAYMENTS_WEBHOOK_SECRET: secret,
      DODO_PRODUCT_ID_MONTHLY: 'prod_m',
      DODO_PRODUCT_ID_ANNUAL: 'prod_a',
    };
    expect(productIdForPlan(env, 'monthly')).toBe('prod_m');
    expect(productIdForPlan(env, 'annual')).toBe('prod_a');
    expect(dodoPlansAvailable(env)).toEqual({ monthly: true, annual: true });
  });
});

describe('createCheckoutSession', () => {
  it('posts the selected plan product id and metadata', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      session_id: 'cs_1',
      checkout_url: 'https://checkout.example/cs_1',
    }), { status: 200 }));
    const out = await createCheckoutSession({
      env: {
        DODO_PAYMENTS_API_KEY: 'k',
        DODO_PAYMENTS_WEBHOOK_SECRET: secret,
        DODO_PRODUCT_ID_MONTHLY: 'prod_m',
        DODO_PRODUCT_ID_ANNUAL: 'prod_a',
      },
      plan: 'annual',
      userId: 'u1',
      email: 'a@b.c',
      returnUrl: 'https://app.example/app?billing=ok',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(out.checkoutUrl).toContain('checkout.example');
    expect(out.plan).toBe('annual');
    const body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.product_cart[0].product_id).toBe('prod_a');
    expect(body.metadata).toEqual({ user_id: 'u1', plan: 'annual' });
  });
});

describe('Standard Webhooks verify', () => {
  it('accepts a valid signature and rejects a bad one', async () => {
    const rawBody = JSON.stringify({ type: 'subscription.active', data: { status: 'active' } });
    const signed = await signDodoWebhookForTests({ secret, rawBody });
    expect(await verifyDodoWebhook({
      secret,
      rawBody,
      id: signed.id,
      timestamp: signed.timestamp,
      signatureHeader: signed.signature,
    })).toBe(true);
    expect(await verifyDodoWebhook({
      secret,
      rawBody,
      id: signed.id,
      timestamp: signed.timestamp,
      signatureHeader: 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    })).toBe(false);
  });
});

describe('subscriptionActionForEvent', () => {
  it('grants and revokes on the lifecycle events we care about', () => {
    expect(subscriptionActionForEvent('subscription.active')).toBe('grant');
    expect(subscriptionActionForEvent('subscription.renewed')).toBe('grant');
    expect(subscriptionActionForEvent('subscription.cancelled')).toBe('revoke');
    expect(subscriptionActionForEvent('subscription.expired')).toBe('revoke');
    expect(subscriptionActionForEvent('refund.succeeded')).toBe('revoke');
    expect(subscriptionActionForEvent('subscription.updated', 'active')).toBe('grant');
    expect(subscriptionActionForEvent('subscription.updated', 'on_hold')).toBe('revoke');
    expect(subscriptionActionForEvent('checkout_session.created')).toBe('ignore');
  });
});

describe('applyDodoWebhookEvent', () => {
  it('grants is_pro from metadata.user_id', async () => {
    const binds: unknown[][] = [];
    const db = {
      prepare() {
        return {
          bind(...values: unknown[]) {
            binds.push(values);
            return {
              first: async () => null,
              run: async () => ({}),
            };
          },
        };
      },
    };
    const { applyDodoWebhookEvent } = await import('./dodo');
    const action = await applyDodoWebhookEvent(db, {
      type: 'subscription.active',
      data: {
        status: 'active',
        customer_id: 'cus_1',
        subscription_id: 'sub_1',
        metadata: { user_id: 'u1' },
      },
    }, '2026-01-01T00:00:00.000Z');
    expect(action).toBe('grant');
    expect(binds.at(-1)).toEqual([1, 'cus_1', 'sub_1', 'active', '2026-01-01T00:00:00.000Z', 'u1']);
  });
});
