import { del, get, set } from 'idb-keyval';
import type { Block, BookState, CanvasViewport, Connection } from '@/types';

/** IndexedDB key for the saved canvas. */
export const CANVAS_PERSIST_KEY = 'canvasgpt-canvas-state';

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Retention: a canvas is deleted after this long without *content* activity
 * (adding/editing/deleting blocks or links, agent changes, imports). Opening,
 * panning, zooming, selecting and exporting do NOT count, so the expiry warning
 * reflects real inactivity. Change this constant to adjust it.
 */
export const CANVAS_STATE_TTL_MS = 30 * DAY_MS;

/** Show the "will be deleted in N days" banner when this much time (or less) is left. */
export const CANVAS_EXPIRY_WARNING_MS = 5 * DAY_MS;

/** Whole days left before expiry (ceil; ≤ 0 means expired). */
export function daysUntilExpiry(lastActive: number, now = Date.now(), ttlMs = CANVAS_STATE_TTL_MS): number {
  if (!Number.isFinite(lastActive) || lastActive <= 0) return 0;
  return Math.ceil((lastActive + ttlMs - now) / DAY_MS);
}

/** True when the canvas is within the warning window (including already expired). */
export function shouldWarnExpiry(
  lastActive: number, now = Date.now(), ttlMs = CANVAS_STATE_TTL_MS, warnMs = CANVAS_EXPIRY_WARNING_MS,
): boolean {
  if (!Number.isFinite(lastActive) || lastActive <= 0) return false;
  return lastActive + ttlMs - now <= warnMs;
}

export const CANVAS_STATE_VERSION = 1;

export interface PersistedCanvasState {
  version: number;
  lastActive: number;
  viewport: CanvasViewport;
  blocks: Record<string, Block>;
  blockOrder: string[];
  connections: Connection[];
  selectedBlockIds: string[];
  selectedConnectionId: string | null;
  /** Reading-session cursor (book root, current chapter). Optional for older saves. */
  book?: BookState;
}

export function isCanvasStateExpired(
  lastActive: number,
  now = Date.now(),
  ttlMs = CANVAS_STATE_TTL_MS,
): boolean {
  if (!Number.isFinite(lastActive) || lastActive <= 0) return true;
  return now - lastActive > ttlMs;
}

export async function loadCanvasState(): Promise<PersistedCanvasState | null> {
  try {
    const data = await get(CANVAS_PERSIST_KEY);
    if (!data || typeof data !== 'object') return null;
    const state = data as PersistedCanvasState;
    if (state.version !== CANVAS_STATE_VERSION) return null;
    if (!state.blocks || !Array.isArray(state.blockOrder)) return null;
    return state;
  } catch {
    return null;
  }
}

export async function saveCanvasState(state: Omit<PersistedCanvasState, 'version' | 'lastActive'>): Promise<void> {
  const payload: PersistedCanvasState = {
    ...state,
    version: CANVAS_STATE_VERSION,
    lastActive: Date.now(),
  };
  await set(CANVAS_PERSIST_KEY, payload);
}

export async function clearCanvasState(): Promise<void> {
  await del(CANVAS_PERSIST_KEY);
}
