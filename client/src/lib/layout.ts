import type { Block, Connection, Position, Size } from '@/types';
import { visualRect, visualSize } from '@/lib/collapse';

export type HandleSide = 'right' | 'bottom';
export type LayoutDirection = 'LR' | 'TB';

export const GAP_MAIN = 90;   // gap between depth levels
export const GAP_CROSS = 28;  // gap between siblings

interface Rect { x: number; y: number; width: number; height: number }

function rectOf(b: Block): Rect {
  return visualRect(b);
}

export function overlaps(a: Rect, b: Rect, pad = 12): boolean {
  return a.x < b.x + b.width + pad && a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad && a.y + a.height + pad > b.y;
}

/**
 * Where to put a new child created from a `+` handle. Children on the same side
 * fan out in a column (right) or row (bottom) after the existing siblings, then
 * the slot is nudged until it overlaps nothing.
 */
export function placeChild(
  source: Block,
  side: HandleSide,
  siblings: Block[],
  size: Size,
  others: Block[] = [],
): Position {
  let pos: Position;
  const src = visualSize(source);
  if (side === 'right') {
    const x = source.position.x + src.width + GAP_MAIN;
    const below = siblings.filter((s) => s.position.x >= source.position.x + src.width);
    const y = below.length
      ? Math.max(...below.map((s) => s.position.y + visualSize(s).height)) + GAP_CROSS
      : source.position.y;
    pos = { x, y };
  } else {
    const y = source.position.y + src.height + GAP_MAIN;
    const after = siblings.filter((s) => s.position.y >= source.position.y + src.height);
    const x = after.length
      ? Math.max(...after.map((s) => s.position.x + s.size.width)) + GAP_CROSS
      : source.position.x;
    pos = { x, y };
  }

  const obstacles = [source, ...siblings, ...others].map(rectOf);
  for (let i = 0; i < 200; i++) {
    const r = { ...pos, ...size };
    if (!obstacles.some((o) => overlaps(r, o))) break;
    if (side === 'right') pos = { x: pos.x, y: pos.y + GAP_CROSS };
    else pos = { x: pos.x + GAP_CROSS, y: pos.y };
  }
  return pos;
}

/** Spanning forest: each node keeps one parent, preferring `contains` edges. */
export function buildForest(nodeIds: string[], connections: Connection[]) {
  const ids = new Set(nodeIds);
  const edges = connections.filter((c) => ids.has(c.sourceId) && ids.has(c.targetId) && c.sourceId !== c.targetId);
  const sorted = [...edges].sort((a, b) => rank(a) - rank(b));
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();

  const isAncestor = (anc: string, node: string) => {
    let cur: string | undefined = node;
    for (let i = 0; cur && i < 10_000; i++) {
      if (cur === anc) return true;
      cur = parent.get(cur);
    }
    return false;
  };

  for (const e of sorted) {
    if (parent.has(e.targetId)) continue;
    if (isAncestor(e.targetId, e.sourceId)) continue; // would create a cycle
    parent.set(e.targetId, e.sourceId);
    const list = children.get(e.sourceId) ?? [];
    list.push(e.targetId);
    children.set(e.sourceId, list);
  }

  const connected = new Set<string>();
  edges.forEach((e) => { connected.add(e.sourceId); connected.add(e.targetId); });
  const roots = nodeIds.filter((id) => connected.has(id) && !parent.has(id));
  return { parent, children, roots };
}

function rank(c: Connection): number {
  if (c.relation === 'contains') return 0;
  if (!c.relation) return 1;
  return 2;
}

/**
 * Tidy layered layout (Reingold–Tilford style, simplified): depth along the main
 * axis, subtrees packed along the cross axis with parents centred on their children.
 * Only nodes that take part in at least one edge are moved; the first root keeps
 * its current position so the map does not jump across the canvas.
 */
export function layoutForest(
  blocks: Record<string, Block>,
  connections: Connection[],
  direction: LayoutDirection = 'LR',
  onlyRootId?: string,
): Record<string, Position> {
  const { children, roots } = buildForest(Object.keys(blocks), connections);
  const useRoots = onlyRootId ? roots.filter((r) => r === onlyRootId || isInTree(r, onlyRootId, children)) : roots;
  const result: Record<string, Position> = {};
  if (useRoots.length === 0) return result;

  const main = (b: Block) => { const s = visualSize(b); return direction === 'LR' ? s.width : s.height; };
  const cross = (b: Block) => { const s = visualSize(b); return direction === 'LR' ? s.height : s.width; };

  // depth → max main-axis size, for column alignment
  const depthOf = new Map<string, number>();
  const visit = (id: string, d: number) => {
    if (depthOf.has(id)) return;
    depthOf.set(id, d);
    (children.get(id) ?? []).forEach((c) => visit(c, d + 1));
  };
  useRoots.forEach((r) => visit(r, 0));
  const levelSize: number[] = [];
  depthOf.forEach((d, id) => { levelSize[d] = Math.max(levelSize[d] ?? 0, main(blocks[id]!)); });
  const levelOffset: number[] = [];
  let acc = 0;
  for (let d = 0; d < levelSize.length; d++) { levelOffset[d] = acc; acc += (levelSize[d] ?? 0) + GAP_MAIN; }

  const extent = new Map<string, number>();
  const measure = (id: string): number => {
    const kids = (children.get(id) ?? []).filter((k) => depthOf.get(k) === (depthOf.get(id) ?? 0) + 1);
    const own = cross(blocks[id]!);
    const kidsTotal = kids.reduce((s, k) => s + measure(k), 0) + Math.max(0, kids.length - 1) * GAP_CROSS;
    const e = Math.max(own, kidsTotal);
    extent.set(id, e);
    return e;
  };

  const anchor = blocks[useRoots[0]!]!.position;
  let cursor = direction === 'LR' ? anchor.y : anchor.x;
  const baseMain = direction === 'LR' ? anchor.x : anchor.y;

  const place = (id: string, start: number) => {
    const b = blocks[id]!;
    const e = extent.get(id)!;
    const d = depthOf.get(id)!;
    const c = start + (e - cross(b)) / 2;
    const m = baseMain + levelOffset[d]!;
    result[id] = direction === 'LR' ? { x: m, y: c } : { x: c, y: m };
    const kids = (children.get(id) ?? []).filter((k) => depthOf.get(k) === d + 1);
    const kidsTotal = kids.reduce((s, k) => s + extent.get(k)!, 0) + Math.max(0, kids.length - 1) * GAP_CROSS;
    let s = start + (e - kidsTotal) / 2;
    for (const k of kids) { place(k, s); s += extent.get(k)! + GAP_CROSS; }
  };

  for (const r of useRoots) {
    measure(r);
    place(r, cursor);
    cursor += extent.get(r)! + GAP_MAIN;
  }
  return result;
}

function isInTree(root: string, target: string, children: Map<string, string[]>): boolean {
  const stack = [root];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return false;
}
