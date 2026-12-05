/**
 * Workspace tree: nestable folders and canvases. Pure, immutable helpers so the
 * UI store and import/export share the same rules (and are unit-testable).
 */
export type WsNodeType = 'folder' | 'canvas';

export interface WsNode {
  id: string;
  type: WsNodeType;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
  /** Canvases only: last *content* edit (epoch ms). Drives retention. */
  lastActive?: number;
}

export interface WorkspaceIndex {
  version: 1;
  nodes: Record<string, WsNode>;
  lastOpenedId: string | null;
}

export const emptyIndex = (): WorkspaceIndex => ({ version: 1, nodes: {}, lastOpenedId: null });

export class TreeError extends Error {}

export function childrenOf(index: WorkspaceIndex, parentId: string | null): WsNode[] {
  return Object.values(index.nodes)
    .filter((n) => n.parentId === parentId)
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.type === 'folder' ? -1 : 1));
}

export function descendantIds(index: WorkspaceIndex, id: string): string[] {
  const out: string[] = [];
  const walk = (pid: string) => {
    for (const n of Object.values(index.nodes)) if (n.parentId === pid) { out.push(n.id); walk(n.id); }
  };
  walk(id);
  return out;
}

export function pathOf(index: WorkspaceIndex, id: string): string[] {
  const out: string[] = [];
  let cur = index.nodes[id];
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    out.unshift(cur.name);
    cur = cur.parentId ? index.nodes[cur.parentId] : undefined;
  }
  return out;
}

export function canvasesIn(index: WorkspaceIndex, folderId: string | null): WsNode[] {
  const ids = folderId ? [folderId, ...descendantIds(index, folderId)] : Object.keys(index.nodes);
  return ids.map((id) => index.nodes[id]!).filter((n) => n && n.type === 'canvas');
}

export function uniqueName(index: WorkspaceIndex, parentId: string | null, base: string): string {
  const taken = new Set(childrenOf(index, parentId).map((n) => n.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

function assertFolder(index: WorkspaceIndex, parentId: string | null) {
  if (parentId === null) return;
  const p = index.nodes[parentId];
  if (!p) throw new TreeError('parent folder not found');
  if (p.type !== 'folder') throw new TreeError('can only nest inside a folder');
}

export function createNode(
  index: WorkspaceIndex, type: WsNodeType, name: string | undefined, parentId: string | null, id: string, now = Date.now(),
): WorkspaceIndex {
  assertFolder(index, parentId);
  if (index.nodes[id]) throw new TreeError('id already exists');
  const clean = (name ?? '').trim() || (type === 'folder' ? 'New folder' : 'Untitled canvas');
  const node: WsNode = { id, type, name: uniqueName(index, parentId, clean), parentId, createdAt: now, updatedAt: now };
  if (type === 'canvas') node.lastActive = now;
  return { ...index, nodes: { ...index.nodes, [id]: node } };
}

export function renameNode(index: WorkspaceIndex, id: string, name: string, now = Date.now()): WorkspaceIndex {
  const n = index.nodes[id];
  if (!n) throw new TreeError('not found');
  const clean = name.trim().slice(0, 120);
  if (!clean) throw new TreeError('name cannot be empty');
  return { ...index, nodes: { ...index.nodes, [id]: { ...n, name: clean, updatedAt: now } } };
}

export function moveNode(index: WorkspaceIndex, id: string, parentId: string | null, now = Date.now()): WorkspaceIndex {
  const n = index.nodes[id];
  if (!n) throw new TreeError('not found');
  if (n.parentId === parentId) return index;
  assertFolder(index, parentId);
  if (parentId === id || (parentId && descendantIds(index, id).includes(parentId))) throw new TreeError('cannot move a folder into itself');
  return { ...index, nodes: { ...index.nodes, [id]: { ...n, parentId, name: uniqueName(index, parentId, n.name), updatedAt: now } } };
}

/** Removes a node and everything under it. Returns the canvas ids whose data must be deleted. */
export function removeNode(index: WorkspaceIndex, id: string): { index: WorkspaceIndex; removedCanvasIds: string[] } {
  if (!index.nodes[id]) throw new TreeError('not found');
  const ids = [id, ...descendantIds(index, id)];
  const nodes = { ...index.nodes };
  const removedCanvasIds: string[] = [];
  ids.forEach((x) => { if (nodes[x]?.type === 'canvas') removedCanvasIds.push(x); delete nodes[x]; });
  return { index: { ...index, nodes, lastOpenedId: index.lastOpenedId && nodes[index.lastOpenedId] ? index.lastOpenedId : null }, removedCanvasIds };
}

export function touchCanvas(index: WorkspaceIndex, id: string, patch: Partial<Pick<WsNode, 'lastActive' | 'updatedAt'>>): WorkspaceIndex {
  const n = index.nodes[id];
  if (!n) return index;
  return { ...index, nodes: { ...index.nodes, [id]: { ...n, ...patch } } };
}

/** Structural sanity: parents exist and are folders, no cycles. */
export function validateTree(nodes: Record<string, WsNode>): string | null {
  for (const n of Object.values(nodes)) {
    if (n.parentId !== null) {
      const p = nodes[n.parentId];
      if (!p) return `"${n.name}" has a missing parent`;
      if (p.type !== 'folder') return `"${n.name}" is nested in a canvas`;
    }
    const seen = new Set<string>([n.id]);
    let cur = n.parentId ? nodes[n.parentId] : undefined;
    while (cur) {
      if (seen.has(cur.id)) return `cycle at "${n.name}"`;
      seen.add(cur.id);
      cur = cur.parentId ? nodes[cur.parentId] : undefined;
    }
  }
  return null;
}
