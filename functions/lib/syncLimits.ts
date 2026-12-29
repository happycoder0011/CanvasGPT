import {
  MAX_BYTES_PER_ACCOUNT,
  MAX_CANVASES_PER_ACCOUNT,
  canvasCapError,
  utf8Bytes,
} from '../../client/src/lib/cloud/limits';
import { json, type CloudEnv } from './env';

export { MAX_BYTES_PER_ACCOUNT, MAX_CANVASES_PER_ACCOUNT, canvasCapError };

interface UsageRow {
  canvas_count: number;
  byte_total: number | null;
}

/** Active (non-deleted) canvas count and stored UTF-8 bytes for one account. */
export async function accountUsage(env: CloudEnv, userId: string): Promise<{ count: number; bytes: number }> {
  const row = await env.DB!.prepare(
    `SELECT COUNT(*) AS canvas_count,
            COALESCE(SUM(LENGTH(data_json)), 0) AS byte_total
     FROM canvases
     WHERE user_id = ? AND deleted_at IS NULL`,
  ).bind(userId).first<UsageRow>();
  return {
    count: Number(row?.canvas_count ?? 0),
    bytes: Number(row?.byte_total ?? 0),
  };
}

/**
 * Enforce per-account caps before insert/update.
 * `previousBytes` is the existing row's data_json length when replacing; 0 for a new canvas.
 * Soft-deleted rows are excluded from usage (and their payload is cleared on delete).
 */
export async function assertWithinCaps(
  env: CloudEnv,
  userId: string,
  opts: { previousBytes: number; nextBytes: number; isNew: boolean },
): Promise<Response | null> {
  const usage = await accountUsage(env, userId);
  const countAfter = usage.count + (opts.isNew ? 1 : 0);
  if (countAfter > MAX_CANVASES_PER_ACCOUNT) {
    return json({ error: canvasCapError('count'), code: 'canvas_limit', limit: MAX_CANVASES_PER_ACCOUNT }, 413);
  }
  const bytesAfter = usage.bytes - opts.previousBytes + opts.nextBytes;
  if (bytesAfter > MAX_BYTES_PER_ACCOUNT) {
    return json({ error: canvasCapError('bytes'), code: 'storage_limit', limit: MAX_BYTES_PER_ACCOUNT }, 413);
  }
  return null;
}

export function jsonByteLength(dataJson: string): number {
  return utf8Bytes(dataJson);
}
