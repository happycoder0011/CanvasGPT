import type { Position } from '@/types';

/** Target gap, in canvas pixels, left between a grown block and anything it would otherwise overlap. */
export const PUSH_GAP = 24;

export const PUSH_ANIMATE_MS = 150;

/** Skip live neighbour previews when the canvas is this large or a resolve blows the frame budget. */
export const PUSH_LIVE_MAX_BLOCKS = 300;
export const PUSH_LIVE_BUDGET_MS = 8;

export interface PushRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type GrowthBias = {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
};

export const NO_BIAS: GrowthBias = { left: false, right: false, up: false, down: false };

export function biasFromRects(prev: Pick<PushRect, 'x' | 'y' | 'width' | 'height'>, next: Pick<PushRect, 'x' | 'y' | 'width' | 'height'>, eps = 0.5): GrowthBias {
  return {
    left: next.x < prev.x - eps,
    right: next.x + next.width > prev.x + prev.width + eps,
    up: next.y < prev.y - eps,
    down: next.y + next.height > prev.y + prev.height + eps,
  };
}

export function biasFromDelta(dx: number, dy: number, eps = 0.5): GrowthBias {
  return { left: dx < -eps, right: dx > eps, up: dy < -eps, down: dy > eps };
}

export function hasGrown(prev: Pick<PushRect, 'x' | 'y' | 'width' | 'height'>, next: Pick<PushRect, 'x' | 'y' | 'width' | 'height'>, eps = 0.5): boolean {
  const b = biasFromRects(prev, next, eps);
  return b.left || b.right || b.up || b.down;
}

/** True when the boxes sit closer than `gap` (or overlap). */
export function overlapsWithGap(a: PushRect, b: PushRect, gap = PUSH_GAP): boolean {
  if (a.id && b.id && a.id === b.id) return false;
  return a.x < b.x + b.width + gap
    && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap
    && a.y + a.height + gap > b.y;
}

export interface ResolvePushesInput {
  rects: PushRect[];
  /** Blocks that must not move (the one(s) being resized / expanded, or a multi-select group). */
  anchors: string[];
  /** Preferred push directions (typically the way the anchor grew). */
  bias?: GrowthBias;
  /** Per-block bias, used for multi-select / per-anchor growth. Overrides `bias` for that id. */
  biasById?: Record<string, GrowthBias>;
  gap?: number;
  maxIterations?: number;
}

export interface ResolvePushesResult {
  /** New positions for blocks that moved. Anchors are never included. */
  moves: Record<string, Position>;
}

function biasOf(input: ResolvePushesInput, id: string): GrowthBias {
  return input.biasById?.[id] ?? input.bias ?? NO_BIAS;
}

type Dir = 'left' | 'right' | 'up' | 'down';

function pushAway(anchor: PushRect, moving: PushRect, bias: GrowthBias, gap: number): Position | null {
  if (!overlapsWithGap(anchor, moving, gap)) return null;

  const rightX = anchor.x + anchor.width + gap;
  const leftX = anchor.x - moving.width - gap;
  const downY = anchor.y + anchor.height + gap;
  const upY = anchor.y - moving.height - gap;

  const options: { x: number; y: number; dist: number; dir: Dir }[] = [
    { x: rightX, y: moving.y, dist: rightX - moving.x, dir: 'right' },
    { x: leftX, y: moving.y, dist: moving.x - leftX, dir: 'left' },
    { x: moving.x, y: downY, dist: downY - moving.y, dir: 'down' },
    { x: moving.x, y: upY, dist: moving.y - upY, dir: 'up' },
  ];

  const mcX = moving.x + moving.width / 2;
  const mcY = moving.y + moving.height / 2;
  const acX = anchor.x + anchor.width / 2;
  const acY = anchor.y + anchor.height / 2;
  const horiz = Math.abs(mcX - acX) >= Math.abs(mcY - acY);

  let best = options[0]!;
  let bestScore = Infinity;
  for (const o of options) {
    if (o.dist < -1e-6) continue;
    let score = o.dist;
    if (bias[o.dir]) score *= 0.65;
    if ((horiz && (o.dir === 'left' || o.dir === 'right')) || (!horiz && (o.dir === 'up' || o.dir === 'down'))) {
      score *= 0.9;
    }
    if (score < bestScore - 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && dirRank(o.dir) < dirRank(best.dir))) {
      best = o;
      bestScore = score;
    }
  }
  if (best.x === moving.x && best.y === moving.y) return null;
  return { x: best.x, y: best.y };
}

function dirRank(d: Dir): number {
  return d === 'right' ? 0 : d === 'down' ? 1 : d === 'left' ? 2 : 3;
}

/**
 * Pure collision resolver. When `anchors` grow into other rects, those rects
 * are pushed along the axis of least displacement (biased by growth direction).
 * Pushes cascade with BFS; anchors never move. Non-overlapping rects are left
 * untouched. Shrinking is a no-op because it creates no new overlaps.
 */
export function resolvePushes(input: ResolvePushesInput): ResolvePushesResult {
  const gap = input.gap ?? PUSH_GAP;
  const originals = new Map<string, PushRect>();
  const current = new Map<string, PushRect>();
  for (const r of input.rects) {
    const copy = { ...r };
    originals.set(r.id, { ...r });
    current.set(r.id, copy);
  }

  const anchors = new Set(input.anchors.filter((id) => current.has(id)));
  if (anchors.size === 0) return { moves: {} };

  const n = current.size;
  const maxIter = input.maxIterations ?? Math.max(10_000, n * 32);
  const maxPushesPerBlock = 64;
  const pushCount = new Map<string, number>();
  const queue: string[] = [];
  const enqueued = new Set<string>();
  const enqueue = (id: string) => {
    if (enqueued.has(id)) return;
    enqueued.add(id);
    queue.push(id);
  };
  for (const id of anchors) enqueue(id);

  let iter = 0;
  while (queue.length && iter++ < maxIter) {
    const id = queue.shift()!;
    enqueued.delete(id);
    const obstacle = current.get(id);
    if (!obstacle) continue;

    const start = originals.get(id);
    const travel = start ? biasFromDelta(obstacle.x - start.x, obstacle.y - start.y) : NO_BIAS;
    const bias = {
      ...NO_BIAS,
      ...biasOf(input, id),
      ...(travel.left || travel.right || travel.up || travel.down ? travel : {}),
    };

    for (const other of current.values()) {
      if (anchors.has(other.id) || other.id === id) continue;
      const next = pushAway(obstacle, other, bias, gap);
      if (!next) continue;
      if (next.x === other.x && next.y === other.y) continue;
      const used = (pushCount.get(other.id) ?? 0) + 1;
      if (used > maxPushesPerBlock) continue;
      pushCount.set(other.id, used);
      other.x = next.x;
      other.y = next.y;
      enqueue(other.id);
    }
  }

  const moves: Record<string, Position> = {};
  for (const [id, rect] of current) {
    if (anchors.has(id)) continue;
    const orig = originals.get(id)!;
    if (rect.x !== orig.x || rect.y !== orig.y) moves[id] = { x: rect.x, y: rect.y };
  }
  return { moves };
}

/** Convenience: true if every pair of rects is at least `gap` apart. */
export function allSeparated(rects: PushRect[], gap = PUSH_GAP): boolean {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (overlapsWithGap(rects[i]!, rects[j]!, gap)) return false;
    }
  }
  return true;
}
