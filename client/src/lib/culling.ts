import { useSyncExternalStore } from 'react';
import type { Block, CanvasViewport, Connection } from '@/types';
import { visualRect } from '@/lib/collapse';

/** Below this zoom, blocks draw as light placeholders (title + colour) instead of live content. */
export const LOD_ZOOM = 0.4;
/** Below this zoom, edge labels are skipped. */
export const EDGE_LABEL_ZOOM = 0.3;

export interface ViewSize { width: number; height: number }

export interface VisibleSet {
  /** Block ids to mount, in stable (insertion) order so the DOM is never re-ordered. */
  blockIds: string[];
  /** Connections to draw: those whose bounding box meets the margin-expanded viewport. */
  edges: Connection[];
}

interface Rect { x0: number; y0: number; x1: number; y1: number }

/** Viewport rectangle in canvas coordinates, grown by `margin` × the view size on every side. */
export function worldRect(vp: CanvasViewport, size: ViewSize, margin = 0.4): Rect {
  const z = vp.zoom || 1;
  const w = size.width / z;
  const h = size.height / z;
  const x = -vp.x / z;
  const y = -vp.y / z;
  return { x0: x - w * margin, y0: y - h * margin, x1: x + w * (1 + margin), y1: y + h * (1 + margin) };
}

const meets = (a: Rect, b: Rect) => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

const rectOf = (b: Block): Rect => {
  const r = visualRect(b);
  return { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height };
};

/**
 * Pure visibility pass: which blocks and edges need to be in the DOM.
 * `pinned` ids (selected, being dragged, link source…) are always included.
 */
export function computeVisible(
  blocks: Record<string, Block>,
  connections: Connection[],
  vp: CanvasViewport,
  size: ViewSize,
  pinned: ReadonlySet<string> = new Set(),
  margin = 0.4,
): VisibleSet {
  const view = worldRect(vp, size, margin);
  const blockIds: string[] = [];
  const visible = new Set<string>();
  for (const id of Object.keys(blocks)) {
    const b = blocks[id]!;
    if (pinned.has(id) || meets(rectOf(b), view)) {
      blockIds.push(id);
      visible.add(id);
    }
  }
  const edges: Connection[] = [];
  for (const c of connections) {
    const s = blocks[c.sourceId];
    const t = blocks[c.targetId];
    if (!s || !t) continue;
    if (visible.has(c.sourceId) || visible.has(c.targetId) || pinned.has(c.sourceId) || pinned.has(c.targetId)) {
      edges.push(c);
      continue;
    }
    const a = rectOf(s);
    const b = rectOf(t);
    const u: Rect = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
    if (meets(u, view)) edges.push(c);
  }
  return { blockIds, edges };
}

export function sameVisible(a: VisibleSet, b: VisibleSet): boolean {
  if (a.blockIds.length !== b.blockIds.length || a.edges.length !== b.edges.length) return false;
  for (let i = 0; i < a.blockIds.length; i++) if (a.blockIds[i] !== b.blockIds[i]) return false;
  for (let i = 0; i < a.edges.length; i++) if (a.edges[i] !== b.edges[i]) return false;
  return true;
}

// ── shared store so Canvas (blocks) and ConnectionsLayer (edges) read one pass ──
let current: VisibleSet = { blockIds: [], edges: [] };
const listeners = new Set<() => void>();

export function publishVisible(next: VisibleSet): boolean {
  if (sameVisible(current, next)) return false;
  current = next;
  for (const l of [...listeners]) l();
  return true;
}

export const getVisible = () => current;

export function useVisible(): VisibleSet {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => current,
    () => current,
  );
}
