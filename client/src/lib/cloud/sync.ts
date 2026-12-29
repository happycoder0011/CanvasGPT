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
  | { type: 'skip'; id: string; reason: 'unchanged' | 'local-empty' };

/**
 * Two-way sync plan: newer wins (local lastActive vs remote updatedAt).
 * Unchanged canvases are skipped so we do not re-upload identical payloads.
 */
export function planCloudSync(
  locals: LocalCanvasForSync[],
  remotes: RemoteCanvas[],
): SyncPlanAction[] {
  const remoteById = new Map(remotes.map((r) => [r.id, r]));
  const localIds = new Set(locals.map((l) => l.id));
  const actions: SyncPlanAction[] = [];

  for (const local of locals) {
    if (!local.record) {
      actions.push({ type: 'skip', id: local.id, reason: 'local-empty' });
      continue;
    }
    const remote = remoteById.get(local.id);
    if (!remote) {
      actions.push({ type: 'upload', local });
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
    if (!localIds.has(remote.id)) {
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
