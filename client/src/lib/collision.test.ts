import { describe, expect, it } from 'vitest';
import {
  PUSH_GAP,
  allSeparated,
  biasFromRects,
  hasGrown,
  overlapsWithGap,
  resolvePushes,
  type GrowthBias,
  type PushRect,
} from './collision';

const RIGHT: GrowthBias = { left: false, right: true, up: false, down: false };
const LEFT: GrowthBias = { left: true, right: false, up: false, down: false };
const DOWN: GrowthBias = { left: false, right: false, up: false, down: true };
const UP: GrowthBias = { left: false, right: false, up: true, down: false };
const SE: GrowthBias = { left: false, right: true, up: false, down: true };

function rect(id: string, x: number, y: number, width: number, height: number): PushRect {
  return { id, x, y, width, height };
}

function apply(rects: PushRect[], moves: Record<string, { x: number; y: number }>, anchors: string[] = []): PushRect[] {
  return rects.map((r) => (moves[r.id] && !anchors.includes(r.id) ? { ...r, ...moves[r.id] } : r));
}

describe('resolvePushes', () => {
  it('is a no-op when there is already room (gap >= 24)', () => {
    const a = rect('a', 0, 0, 100, 80);
    const b = rect('b', 100 + PUSH_GAP, 0, 100, 80); // flush with the required gap
    const far = rect('c', 400, 400, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b, far], anchors: ['a'], bias: RIGHT });
    expect(moves).toEqual({});
  });

  it('leaves non-overlapping blocks untouched when a neighbour is pushed', () => {
    const a = rect('a', 0, 0, 120, 80);
    const b = rect('b', 100, 0, 80, 80); // overlaps a
    const far = rect('c', 500, 400, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b, far], anchors: ['a'], bias: RIGHT });
    expect(moves.c).toBeUndefined();
    expect(moves.b).toBeDefined();
  });

  it('pushes a neighbour to the right when the block grows right', () => {
    const a = rect('a', 0, 0, 200, 100); // grew from width 100 into b
    const b = rect('b', 120, 10, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: RIGHT });
    expect(moves.b).toEqual({ x: 200 + PUSH_GAP, y: 10 });
    expect(allSeparated(apply([a, b], moves))).toBe(true);
  });

  it('pushes a neighbour down when the block grows down', () => {
    const a = rect('a', 0, 0, 100, 200);
    const b = rect('b', 10, 120, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: DOWN });
    expect(moves.b).toEqual({ x: 10, y: 200 + PUSH_GAP });
    expect(allSeparated(apply([a, b], moves))).toBe(true);
  });

  it('pushes a neighbour to the left when the block grows left', () => {
    const a = rect('a', 100, 0, 200, 100);
    const b = rect('b', 40, 10, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: LEFT });
    expect(moves.b).toEqual({ x: 100 - 80 - PUSH_GAP, y: 10 });
    expect(allSeparated(apply([a, b], moves))).toBe(true);
  });

  it('pushes a neighbour up when the block grows up', () => {
    const a = rect('a', 0, 100, 100, 200);
    const b = rect('b', 10, 40, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: UP });
    expect(moves.b).toEqual({ x: 10, y: 100 - 80 - PUSH_GAP });
    expect(allSeparated(apply([a, b], moves))).toBe(true);
  });

  it('picks the axis of least displacement (not the long way around)', () => {
    const a = rect('a', 0, 0, 100, 100);
    // Overlaps a by only 10px on the right; going left would be a long trip.
    const b = rect('b', 90, 20, 80, 60);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: RIGHT });
    expect(moves.b?.x).toBe(100 + PUSH_GAP);
    expect(moves.b?.y).toBe(20);
    expect((moves.b?.x ?? 0) - 90).toBeLessThan(90 - (0 - 80 - PUSH_GAP));
  });

  it('for corner growth, pushes a right-side neighbour right and a below neighbour down', () => {
    const a = rect('a', 0, 0, 120, 120);
    const right = rect('r', 100, 10, 80, 60);
    const below = rect('d', 10, 100, 60, 80);
    const { moves } = resolvePushes({ rects: [a, right, below], anchors: ['a'], bias: SE });
    expect(moves.r).toEqual({ x: 120 + PUSH_GAP, y: 10 });
    expect(moves.d).toEqual({ x: 10, y: 120 + PUSH_GAP });
    expect(allSeparated(apply([a, right, below], moves))).toBe(true);
  });

  it('never moves the block being resized', () => {
    const a = rect('a', 0, 0, 200, 100);
    const b = rect('b', 100, 0, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: RIGHT });
    expect(moves.a).toBeUndefined();
    expect(Object.keys(moves)).toEqual(['b']);
  });

  it('cascades: a pushed neighbour pushes the next one, and nothing overlaps afterwards', () => {
    const a = rect('a', 0, 0, 150, 80);
    const b = rect('b', 100, 0, 80, 80);
    const c = rect('c', 180, 0, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b, c], anchors: ['a'], bias: RIGHT });
    expect(moves.b).toBeDefined();
    expect(moves.c).toBeDefined();
    expect(moves.c!.x).toBeGreaterThan(moves.b!.x);
    const next = apply([a, b, c], moves, ['a']);
    expect(allSeparated(next)).toBe(true);
    // a stayed put
    expect(next.find((r) => r.id === 'a')).toEqual(a);
  });

  it('does not pull neighbours back when the grown box would shrink (no new overlaps)', () => {
    const a = rect('a', 0, 0, 80, 80); // smaller than it was
    const b = rect('b', 200, 0, 80, 80);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: RIGHT });
    expect(moves).toEqual({});
  });

  it('treats a multi-select group as frozen anchors and pushes everyone else', () => {
    const a = rect('a', 0, 0, 120, 80);
    const s = rect('s', 0, 100, 80, 80); // selected sibling, already clear of a, must not move
    const b = rect('b', 100, 0, 80, 80);
    const { moves } = resolvePushes({ rects: [a, s, b], anchors: ['a', 's'], bias: RIGHT });
    expect(moves.s).toBeUndefined();
    expect(moves.a).toBeUndefined();
    expect(moves.b?.x).toBe(120 + PUSH_GAP);
  });

  it('keeps a 24px gap after a resolve', () => {
    const a = rect('a', 0, 0, 160, 90);
    const b = rect('b', 140, 5, 70, 70);
    const { moves } = resolvePushes({ rects: [a, b], anchors: ['a'], bias: RIGHT });
    const next = apply([a, b], moves)[1]!;
    expect(next.x - (a.x + a.width)).toBe(PUSH_GAP);
  });
});

describe('bias / growth helpers', () => {
  it('detects growth to the right and down', () => {
    const prev = rect('a', 10, 10, 100, 80);
    const next = rect('a', 10, 10, 160, 120);
    expect(biasFromRects(prev, next)).toEqual(SE);
    expect(hasGrown(prev, next)).toBe(true);
    expect(hasGrown(next, prev)).toBe(false);
    expect(hasGrown(prev, prev)).toBe(false);
  });

  it('overlapsWithGap is false for the same id and for a flush 24px gap', () => {
    const a = rect('a', 0, 0, 100, 80);
    expect(overlapsWithGap(a, a)).toBe(false);
    expect(overlapsWithGap(a, rect('b', 100 + PUSH_GAP, 0, 40, 40))).toBe(false);
    expect(overlapsWithGap(a, rect('b', 100 + PUSH_GAP - 1, 0, 40, 40))).toBe(true);
  });
});
