import { useEffect, useState } from 'react';
import type { Block, Position, Size } from '@/types';
import { useCanvasStore } from '@/stores/canvas.store';
import { isCollapsed, visualRect } from '@/lib/collapse';
import {
  PUSH_ANIMATE_MS,
  PUSH_LIVE_BUDGET_MS,
  PUSH_LIVE_MAX_BLOCKS,
  biasFromRects,
  hasGrown,
  resolvePushes,
  type GrowthBias,
  type PushRect,
} from '@/lib/collision';
import { handleEdges, type ResizeHandle } from '@/lib/resize';
import { fittedSize, measureFitHeight, minSizeFor } from '@/lib/resize';

export function biasFromHandle(handle: ResizeHandle, fromCenter = false): GrowthBias {
  const { left, right, top, bottom } = handleEdges(handle);
  if (fromCenter) {
    return {
      left: left || right,
      right: left || right,
      up: top || bottom,
      down: top || bottom,
    };
  }
  return { left, right, up: top, down: bottom };
}

export function rectsFromBlocks(blocks: Record<string, Block> | Block[]): PushRect[] {
  const arr = Array.isArray(blocks) ? blocks : Object.values(blocks);
  return arr.map((b) => ({ id: b.id, ...visualRect(b) }));
}

export function resolveForStore(
  store: typeof useCanvasStore,
  opts: {
    anchors: string[];
    bias?: GrowthBias;
    biasById?: Record<string, GrowthBias>;
    rects?: PushRect[];
  },
) {
  const rects = opts.rects ?? rectsFromBlocks(store.getState().blocks);
  return resolvePushes({
    rects,
    anchors: opts.anchors,
    bias: opts.bias,
    biasById: opts.biasById,
  });
}

export function applyMoves(
  store: typeof useCanvasStore,
  moves: Record<string, Position>,
  opts?: { animate?: boolean },
) {
  const ids = Object.keys(moves);
  if (ids.length === 0) return;
  if (opts?.animate) markPushAnimate(ids);
  const updates: Record<string, { position: Position }> = {};
  for (const id of ids) updates[id] = { position: moves[id]! };
  store.getState().applyGeometry(updates);
}

/** Resolve overlaps after anchors have already been updated in the store, and apply neighbour moves. */
export function pushNeighbours(
  store: typeof useCanvasStore,
  anchors: string[],
  opts?: { bias?: GrowthBias; biasById?: Record<string, GrowthBias>; animate?: boolean },
) {
  const { moves } = resolveForStore(store, { anchors, bias: opts?.bias, biasById: opts?.biasById });
  applyMoves(store, moves, { animate: opts?.animate });
  return moves;
}

export function shouldLivePreview(blockCount: number, lastResolveMs: number): boolean {
  return blockCount < PUSH_LIVE_MAX_BLOCKS && lastResolveMs <= PUSH_LIVE_BUDGET_MS;
}

const animating = new Set<string>();
const listeners = new Set<() => void>();
let animateTimer: ReturnType<typeof setTimeout> | null = null;

export function markPushAnimate(ids: string[], ms = PUSH_ANIMATE_MS) {
  for (const id of ids) animating.add(id);
  listeners.forEach((l) => l());
  if (animateTimer) clearTimeout(animateTimer);
  animateTimer = setTimeout(() => {
    animating.clear();
    animateTimer = null;
    listeners.forEach((l) => l());
  }, ms + 30);
}

export function usePushAnimating(id: string): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return animating.has(id);
}

/**
 * After the agent (or anyone) adds content, fit overflowing blocks' height and
 * push neighbours. No-ops in node tests (no document / rAF).
 */
export function scheduleFitAndPush(ids: string[]) {
  if (typeof document === 'undefined' || typeof requestAnimationFrame === 'undefined') return;
  if (!ids.length) return;
  requestAnimationFrame(() => fitAndPush(ids));
}

export function fitAndPush(ids: string[], store: typeof useCanvasStore = useCanvasStore) {
  const unique = [...new Set(ids)];
  const updates: Record<string, { size: Size }> = {};
  const biasById: Record<string, GrowthBias> = {};
  const growing: string[] = [];
  for (const id of unique) {
    const b = store.getState().blocks[id];
    if (!b || isCollapsed(b)) continue;
    const el = typeof document !== 'undefined'
      ? document.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
      : null;
    if (!el) continue;
    const size = fittedSize(b.size.width, measureFitHeight(el), minSizeFor(b.type));
    if (size.height <= b.size.height + 0.5) continue;
    const prev = visualRect(b);
    const next = { ...prev, width: size.width, height: size.height };
    if (!hasGrown(prev, next)) continue;
    updates[id] = { size };
    biasById[id] = biasFromRects(prev, next);
    growing.push(id);
  }
  if (!growing.length) return;
  store.getState().pushSnapshot('Fit block height');
  store.getState().applyGeometry(updates);
  pushNeighbours(store, growing, { biasById, animate: true });
}

/** Toggle one block; if this expands it, push any neighbours it now overlaps. */
export function toggleCollapsedWithPush(id: string, store: typeof useCanvasStore = useCanvasStore) {
  const b = store.getState().blocks[id];
  if (!b) return false;
  const prev = visualRect(b);
  const nextCollapsed = store.getState().toggleCollapsed(id);
  if (nextCollapsed) return nextCollapsed;
  const after = store.getState().blocks[id];
  if (after) {
    const next = visualRect(after);
    if (hasGrown(prev, next)) {
      pushNeighbours(store, [id], { bias: biasFromRects(prev, next), animate: true });
    }
  }
  return nextCollapsed;
}

/** After a multi-select expand (toggles already applied). */
export function pushAfterExpand(
  ids: string[],
  prevRects: Record<string, { x: number; y: number; width: number; height: number }>,
  store: typeof useCanvasStore = useCanvasStore,
) {
  const biasById: Record<string, GrowthBias> = {};
  const anchors: string[] = [];
  for (const id of ids) {
    const after = store.getState().blocks[id];
    const prev = prevRects[id];
    if (!after || !prev) continue;
    const next = visualRect(after);
    if (!hasGrown(prev, next)) continue;
    anchors.push(id);
    biasById[id] = biasFromRects(prev, next);
  }
  if (anchors.length) pushNeighbours(store, anchors, { biasById, animate: true });
}
