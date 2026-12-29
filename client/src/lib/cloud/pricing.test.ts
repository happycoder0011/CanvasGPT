import { describe, expect, it } from 'vitest';
import {
  CLOUD_SYNC_ANNUAL_PRICE_LABEL,
  CLOUD_SYNC_MONTHLY_PRICE_LABEL,
  CLOUD_SYNC_PRICE_LABEL,
  cloudSyncPayRequestBody,
  cloudSyncPriceSentence,
} from './pricing';

describe('Cloud Sync pricing copy', () => {
  it('uses $5/month as the primary label and offers $48/year', () => {
    expect(CLOUD_SYNC_MONTHLY_PRICE_LABEL).toBe('$5/month');
    expect(CLOUD_SYNC_ANNUAL_PRICE_LABEL).toBe('$48/year');
    expect(CLOUD_SYNC_PRICE_LABEL).toBe('$5/month');
    expect(cloudSyncPriceSentence()).toBe('Cloud Sync is $5/month');
  });

  it('mentions both plans in the email fallback body', () => {
    const body = cloudSyncPayRequestBody('Buyer@Example.com');
    expect(body).toContain('$5/month');
    expect(body).toContain('$48/year');
    expect(body).toContain('buyer@example.com');
    expect(body).not.toContain('$10');
  });
});
