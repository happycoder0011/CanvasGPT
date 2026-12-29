/** Per-account Cloud Sync caps. Enforced on every sync write path. */

export const MAX_CANVASES_PER_ACCOUNT = 100;
export const MAX_BYTES_PER_ACCOUNT = 25 * 1024 * 1024; // 25 MB
export const MAX_CANVAS_JSON_BYTES = 1_500_000;
/** Local/workspace canvas ids are uuid-like; keep them short and URL-safe. */
export const CANVAS_ID_MAX_LEN = 64;
export const CANVAS_ID_RE = /^[A-Za-z0-9_-]+$/;

export function isValidCanvasId(id: unknown): id is string {
  return typeof id === 'string'
    && id.length > 0
    && id.length <= CANVAS_ID_MAX_LEN
    && CANVAS_ID_RE.test(id);
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function canvasCapError(kind: 'count' | 'bytes'): string {
  if (kind === 'count') {
    return `Cloud Sync limit reached: ${MAX_CANVASES_PER_ACCOUNT} canvases per account. Delete a synced canvas to free a slot.`;
  }
  return `Cloud Sync storage limit reached: ${Math.round(MAX_BYTES_PER_ACCOUNT / (1024 * 1024))} MB per account. Delete or shrink canvases to free space.`;
}
