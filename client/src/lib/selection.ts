import type { Block, Position } from '@/types';
import { visualRect } from '@/lib/collapse';

export interface Rect { x: number; y: number; width: number; height: number }

/** The rectangle spanned by two corner points, whichever way the user dragged. */
export function normalizeRect(a: Position, b: Position): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Do two rectangles overlap? Rectangles that only touch along an edge do not. */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * Ids of the blocks that intersect a marquee rectangle (canvas coordinates). A collapsed block counts by its
 * visible strip, not its stored height. Result order follows `order` when given (z-order), else insertion order.
 */
export function marqueeHits(blocks: Record<string, Block>, rect: Rect, order?: string[]): string[] {
  const ids = order ?? Object.keys(blocks);
  const hits: string[] = [];
  for (const id of ids) {
    const b = blocks[id];
    if (b && rectsIntersect(rect, visualRect(b))) hits.push(id);
  }
  return hits;
}

export type SelectionAction =
  | { type: 'replace'; ids: string[] }
  | { type: 'toggle'; id: string }
  | { type: 'add'; ids: string[] }
  | { type: 'marquee'; base: string[]; hits: string[]; additive: boolean }
  | { type: 'selectAll'; ids: string[] }
  | { type: 'clear' };

const uniq = (ids: string[]) => [...new Set(ids)];

/** Pure selection transitions, shared by clicks, Shift/Cmd-click, the marquee and Cmd+A. */
export function selectionReducer(current: string[], action: SelectionAction): string[] {
  switch (action.type) {
    case 'replace': return uniq(action.ids);
    case 'toggle': return current.includes(action.id) ? current.filter((i) => i !== action.id) : [...current, action.id];
    case 'add': return uniq([...current, ...action.ids]);
    case 'marquee': return action.additive ? uniq([...action.base, ...action.hits]) : uniq(action.hits);
    case 'selectAll': return uniq(action.ids);
    case 'clear': return [];
  }
}

export function sameIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((i) => s.has(i));
}

/** Bounding box of a set of blocks (their visible rectangles), or null when none exist. `override` supplies in-flight positions. */
export function groupBounds(blocks: Record<string, Block>, ids: string[], override?: (id: string) => Position | undefined): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) {
    const b = blocks[id];
    if (!b) continue;
    const r = visualRect(b);
    const p = override?.(id);
    const x = p?.x ?? r.x, y = p?.y ?? r.y;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + r.width); y1 = Math.max(y1, y + r.height);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
