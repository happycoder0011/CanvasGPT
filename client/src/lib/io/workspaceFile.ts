import { z } from 'zod';
import type { PersistedCanvasState } from '@/lib/persistence';
import { generateId } from '@/lib/utils';
import { childrenOf, createNode, descendantIds, validateTree, type WorkspaceIndex, type WsNode } from '@/lib/workspace/tree';
import {
  APP_VERSION, canvasPayloadSchema, checkCanvasIntegrity, EMPTY_BOOK_STATE, migrate, WORKSPACE_FORMAT,
  type AgentPayload, type CanvasPayload, type ParseResult,
} from './canvasFile';

export interface WorkspaceTreeNode { id: string; type: 'folder' | 'canvas'; name: string; parentId: string | null }

export interface WorkspaceFileV1 {
  format: typeof WORKSPACE_FORMAT;
  schemaVersion: 1;
  exportedAt: string;
  appVersion: string;
  /** Folder name, or "Workspace" for a whole-workspace export. */
  name: string;
  tree: { nodes: WorkspaceTreeNode[] };
  canvases: Record<string, { canvas: CanvasPayload; agent: AgentPayload; lastActive?: number }>;
}
export type WorkspaceFile = WorkspaceFileV1;

/** n → n+1 steps for workspace files; v1 is current (identity). */
export const WORKSPACE_MIGRATIONS: Record<number, (f: Record<string, unknown>) => Record<string, unknown>> = {};

const fileSchema = z.object({
  format: z.literal(WORKSPACE_FORMAT),
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  appVersion: z.string(),
  name: z.string(),
  tree: z.object({
    nodes: z.array(z.object({ id: z.string().min(1), type: z.enum(['folder', 'canvas']), name: z.string(), parentId: z.string().nullable() })),
  }),
  canvases: z.record(z.object({
    canvas: canvasPayloadSchema,
    agent: z.object({ book: z.object({
      rootId: z.string().nullable(), currentChapterId: z.string().nullable(), notesSinceSynthesis: z.number().int().nonnegative(),
      title: z.string().optional(), author: z.string().optional(), lastSynthesisAt: z.number().optional(),
    }) }),
    lastActive: z.number().optional(),
  })),
});

type LoadCanvas = (id: string) => Promise<PersistedCanvasState | null>;

/** Export `folderId` (and everything under it) or the whole workspace when null. */
export async function buildWorkspaceFile(index: WorkspaceIndex, folderId: string | null, load: LoadCanvas, now = new Date()): Promise<WorkspaceFile> {
  const ids = folderId ? descendantIds(index, folderId) : Object.keys(index.nodes);
  const included = new Set(ids);
  const nodes: WorkspaceTreeNode[] = ids.map((id) => {
    const n = index.nodes[id]!;
    return { id: n.id, type: n.type, name: n.name, parentId: n.parentId && included.has(n.parentId) ? n.parentId : null };
  });
  const canvases: WorkspaceFile['canvases'] = {};
  for (const n of nodes) {
    if (n.type !== 'canvas') continue;
    const rec = await load(n.id);
    canvases[n.id] = {
      canvas: {
        blocks: structuredClone(rec?.blocks ?? {}),
        blockOrder: [...(rec?.blockOrder ?? [])],
        connections: structuredClone(rec?.connections ?? []),
        viewport: { ...(rec?.viewport ?? { x: 0, y: 0, zoom: 1 }) },
      },
      agent: { book: { ...EMPTY_BOOK_STATE, ...structuredClone(rec?.book ?? {}) } },
      lastActive: rec?.lastActive ?? index.nodes[n.id]?.lastActive,
    };
  }
  return {
    format: WORKSPACE_FORMAT,
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    appVersion: APP_VERSION,
    name: folderId ? index.nodes[folderId]!.name : 'Workspace',
    tree: { nodes },
    canvases,
  };
}

export function parseWorkspaceObject(raw: Record<string, unknown>): ParseResult<WorkspaceFile> {
  if (raw.format !== WORKSPACE_FORMAT) return { ok: false, error: `unexpected format "${String(raw.format)}"` };
  const m = migrate(raw, WORKSPACE_MIGRATIONS);
  if (!m.ok) return m;
  const checked = fileSchema.safeParse(m.value);
  if (!checked.success) {
    const i = checked.error.issues[0]!;
    return { ok: false, error: `invalid workspace file: ${i.path.join('.')}: ${i.message}` };
  }
  const file = checked.data as unknown as WorkspaceFile;
  const nodes: Record<string, WsNode> = {};
  for (const n of file.tree.nodes) {
    if (nodes[n.id]) return { ok: false, error: `invalid workspace file: duplicate node id "${n.id}"` };
    nodes[n.id] = { ...n, createdAt: 0, updatedAt: 0 };
  }
  const bad = validateTree(nodes);
  if (bad) return { ok: false, error: `invalid workspace file: ${bad}` };
  for (const n of file.tree.nodes) {
    if (n.type !== 'canvas') continue;
    const c = file.canvases[n.id];
    if (!c) return { ok: false, error: `invalid workspace file: canvas "${n.name}" has no data` };
    const err = checkCanvasIntegrity(c.canvas, c.agent);
    if (err) return { ok: false, error: `invalid workspace file: canvas "${n.name}": ${err}` };
  }
  return { ok: true, file, migratedFrom: m.from };
}

/**
 * Recreate the file's tree under a new folder (named after the file) at `parentId`,
 * with fresh node ids. Canvas contents keep their block ids: blocks are scoped to
 * their canvas, so they can't collide. Returns the new index and records to write.
 */
export function planWorkspaceImport(
  index: WorkspaceIndex, file: WorkspaceFile, parentId: string | null, now = Date.now(), idGen: () => string = generateId,
) {
  const rootId = idGen();
  let next = createNode(index, 'folder', file.name || 'Imported', parentId, rootId, now);
  const map = new Map<string, string>();
  file.tree.nodes.forEach((n) => map.set(n.id, idGen()));
  // Create parents before children.
  const pending = [...file.tree.nodes];
  const records: { id: string; record: Omit<PersistedCanvasState, 'version'> }[] = [];
  let guard = pending.length * pending.length + 1;
  while (pending.length && guard-- > 0) {
    const n = pending.shift()!;
    const parent = n.parentId ? map.get(n.parentId)! : rootId;
    if (n.parentId && !next.nodes[parent]) { pending.push(n); continue; }
    const id = map.get(n.id)!;
    next = createNode(next, n.type, n.name, parent, id, now);
    if (n.type === 'canvas') {
      const c = file.canvases[n.id]!;
      records.push({
        id,
        record: {
          lastActive: now, viewport: c.canvas.viewport, blocks: c.canvas.blocks, blockOrder: c.canvas.blockOrder,
          connections: c.canvas.connections, selectedBlockIds: [], selectedConnectionId: null, book: c.agent.book,
        },
      });
    }
  }
  return { index: next, rootId, idMap: map, records };
}

export { childrenOf };
