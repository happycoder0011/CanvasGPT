import { del, get, set } from 'idb-keyval';
import {
  CANVAS_PERSIST_KEY, CANVAS_STATE_TTL_MS, CANVAS_STATE_VERSION, isCanvasStateExpired, type PersistedCanvasState,
} from '@/lib/persistence';
import { createNode, emptyIndex, removeNode, type WorkspaceIndex } from './tree';
import { generateId } from '@/lib/utils';

/** Minimal async key-value store (idb-keyval in the app, a Map in tests). */
export interface KV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

export const idbKV: KV = { get: (k) => get(k), set: (k, v) => set(k, v), del: (k) => del(k) };

export function memoryKV(seed: Record<string, unknown> = {}): KV & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(seed));
  return {
    data,
    get: async (k) => structuredClone(data.get(k)),
    set: async (k, v) => { data.set(k, structuredClone(v)); },
    del: async (k) => { data.delete(k); },
  };
}

export const WORKSPACE_KEY = 'canvasgpt-workspace';
export const canvasKey = (id: string) => `canvas:${id}`;
export const DEFAULT_CANVAS_NAME = 'My Canvas';

function isCanvasRecord(v: unknown): v is PersistedCanvasState {
  const s = v as PersistedCanvasState | null;
  return !!s && typeof s === 'object' && s.version === CANVAS_STATE_VERSION && !!s.blocks && Array.isArray(s.blockOrder);
}

function isIndex(v: unknown): v is WorkspaceIndex {
  const w = v as WorkspaceIndex | null;
  return !!w && typeof w === 'object' && w.version === 1 && !!w.nodes && typeof w.nodes === 'object';
}

export interface LoadedWorkspace {
  index: WorkspaceIndex;
  /** The legacy single-canvas save was moved into "My Canvas". */
  migrated: boolean;
  /** Brand-new workspace (no prior data at all): seed the welcome blocks. */
  fresh: boolean;
}

/**
 * Load the workspace index; on first run, migrate the legacy single-canvas save
 * (CANVAS_PERSIST_KEY) into a default "My Canvas", keeping its lastActive. The
 * legacy key is deleted only after the new records were written.
 */
export async function loadWorkspace(kv: KV, now = Date.now(), idGen: () => string = generateId): Promise<LoadedWorkspace> {
  const existing = await kv.get(WORKSPACE_KEY).catch(() => null);
  if (isIndex(existing) && Object.keys(existing.nodes).length > 0) return { index: existing, migrated: false, fresh: false };

  const legacy = await kv.get(CANVAS_PERSIST_KEY).catch(() => null);
  const id = idGen();
  let index = createNode(emptyIndex(), 'canvas', DEFAULT_CANVAS_NAME, null, id, now);
  const hasLegacy = isCanvasRecord(legacy);
  if (hasLegacy) {
    const lastActive = Number.isFinite(legacy.lastActive) && legacy.lastActive > 0 ? legacy.lastActive : now;
    index.nodes[id]!.lastActive = lastActive;
    await kv.set(canvasKey(id), { ...legacy, lastActive });
  }
  index = { ...index, lastOpenedId: id };
  await kv.set(WORKSPACE_KEY, index);
  if (hasLegacy) await kv.del(CANVAS_PERSIST_KEY);
  return { index, migrated: hasLegacy, fresh: !hasLegacy && !isIndex(existing) };
}

export async function saveIndex(kv: KV, index: WorkspaceIndex) {
  await kv.set(WORKSPACE_KEY, index);
}

export async function loadCanvasRecord(kv: KV, id: string): Promise<PersistedCanvasState | null> {
  const v = await kv.get(canvasKey(id)).catch(() => null);
  return isCanvasRecord(v) ? v : null;
}

export async function saveCanvasRecord(kv: KV, id: string, state: Omit<PersistedCanvasState, 'version'>) {
  await kv.set(canvasKey(id), { ...state, version: CANVAS_STATE_VERSION });
}

export async function deleteCanvasRecord(kv: KV, id: string) {
  await kv.del(canvasKey(id));
}

/**
 * Delete canvases whose lastActive is older than the TTL, except `keepId` (the
 * canvas about to open is never deleted out from under the user). Empty folders
 * are kept. Returns the removed canvas names so the UI can say what happened.
 */
export async function pruneExpired(kv: KV, index: WorkspaceIndex, keepId: string | null, now = Date.now(), ttl = CANVAS_STATE_TTL_MS) {
  let next = index;
  const removed: string[] = [];
  for (const n of Object.values(index.nodes)) {
    if (n.type !== 'canvas' || n.id === keepId) continue;
    if (isCanvasStateExpired(n.lastActive ?? 0, now, ttl)) {
      const r = removeNode(next, n.id);
      next = r.index;
      await deleteCanvasRecord(kv, n.id);
      removed.push(n.name);
    }
  }
  if (removed.length) await saveIndex(kv, next);
  return { index: next, removed };
}
