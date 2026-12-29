import type { PersistedCanvasState } from '@/lib/persistence';
import type { RemoteCanvas } from './api';

export interface LocalCanvasForSync {
  id: string;
  title: string;
  /** Epoch ms of last local content edit. */
  lastActive: number;
  record: PersistedCanvasState | null;
}

export type SyncPlanAction =
  | { type: 'upload'; local: LocalCanvasForSync }
  | { type: 'download'; remote: RemoteCanvas }
  | { type: 'delete-remote'; id: string }
  | { type: 'delete-local'; id: string }
  | { type: 'skip'; id: string; reason: 'unchanged' | 'local-empty' };

const SYNCED_IDS_KEY = 'cg_cloud_synced_ids';

export function loadPreviouslySyncedIds(userId: string): string[] {
  try {
    const raw = localStorage.getItem(`${SYNCED_IDS_KEY}:${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function savePreviouslySyncedIds(userId: string, ids: string[]) {
  try {
    localStorage.setItem(`${SYNCED_IDS_KEY}:${userId}`, JSON.stringify([...new Set(ids)]));
  } catch {
    /* ignore quota */
  }
}

/**
 * Two-way sync plan: newer wins (local lastActive vs remote updatedAt).
 * Unchanged canvases are skipped so we do not re-upload identical payloads.
 *
 * `previouslySyncedIds` prevents resurrection: a canvas removed locally after a
 * successful sync becomes delete-remote; one removed remotely becomes delete-local.
 * First-time remote-only canvases (not in that set) still download.
 */
export function planCloudSync(
  locals: LocalCanvasForSync[],
  remotes: RemoteCanvas[],
  previouslySyncedIds: readonly string[] = [],
): SyncPlanAction[] {
  const remoteById = new Map(remotes.map((r) => [r.id, r]));
  const localIds = new Set(locals.map((l) => l.id));
  const prevSynced = new Set(previouslySyncedIds);
  const actions: SyncPlanAction[] = [];

  for (const local of locals) {
    if (!local.record) {
      actions.push({ type: 'skip', id: local.id, reason: 'local-empty' });
      continue;
    }
    const remote = remoteById.get(local.id);
    if (!remote) {
      if (prevSynced.has(local.id)) {
        // Present last sync, missing remotely → deleted on another device.
        actions.push({ type: 'delete-local', id: local.id });
      } else {
        actions.push({ type: 'upload', local });
      }
      continue;
    }
    const remoteMs = Date.parse(remote.updatedAt) || 0;
    if (local.lastActive > remoteMs) {
      actions.push({ type: 'upload', local });
    } else if (remoteMs > local.lastActive) {
      actions.push({ type: 'download', remote });
    } else {
      actions.push({ type: 'skip', id: local.id, reason: 'unchanged' });
    }
  }

  for (const remote of remotes) {
    if (localIds.has(remote.id)) continue;
    if (prevSynced.has(remote.id)) {
      // Was synced before, gone locally → user deleted it here; push tombstone.
      actions.push({ type: 'delete-remote', id: remote.id });
    } else {
      actions.push({ type: 'download', remote });
    }
  }

  return actions;
}

/** Normalize remote JSON into a persisted canvas record (best-effort). */
export function remoteToPersisted(remote: RemoteCanvas, fallbackLastActive = Date.now()): PersistedCanvasState {
  const data = (remote.data && typeof remote.data === 'object') ? remote.data as Partial<PersistedCanvasState> : {};
  const remoteMs = Date.parse(remote.updatedAt) || fallbackLastActive;
  return {
    version: 1,
    lastActive: Number.isFinite(data.lastActive) && (data.lastActive as number) > 0
      ? Math.max(data.lastActive as number, remoteMs)
      : remoteMs,
    viewport: data.viewport ?? { x: 0, y: 0, zoom: 1 },
    blocks: data.blocks ?? {},
    blockOrder: Array.isArray(data.blockOrder) ? data.blockOrder : [],
    connections: Array.isArray(data.connections) ? data.connections : [],
    selectedBlockIds: [],
    selectedConnectionId: null,
    book: data.book,
  };
}
