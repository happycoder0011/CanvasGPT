/**
 * Single place for Cloud Sync commercial copy.
 * Change the label here (and DODO_PRODUCT_ID in Pages secrets) when the plan changes.
 */
export const CLOUD_SYNC_PRICE_LABEL = '$10/month';
export const CLOUD_SYNC_PRODUCT_NAME = 'Cloud Sync';

/** Short phrase used in buttons and headings. */
export function cloudSyncPriceSentence(prefix = 'Cloud Sync is'): string {
  return `${prefix} ${CLOUD_SYNC_PRICE_LABEL}`;
}
