import { del, get, set } from 'idb-keyval';
import type { Block, BookState, CanvasViewport, Connection } from '@/types';

/** IndexedDB key for the saved canvas. */
export const CANVAS_PERSIST_KEY = 'canvasgpt-canvas-state';

/**
 * How long a stored canvas is kept without activity before it is cleared.
 * "Activity" includes editing blocks or links, changing the viewport, and
 * bringing the tab back to the foreground. Override by changing this constant.
 */
export const CANVAS_STATE_TTL_MS = 24 * 60 * 60 * 1000;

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
