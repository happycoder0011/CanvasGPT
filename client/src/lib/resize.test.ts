import { describe, expect, it } from 'vitest';
import { applyResize, fittedSize, handleEdges, minSizeFor, type ResizeHandle } from './resize';

const start = { position: { x: 100, y: 200 }, size: { width: 200, height: 100 } };
const min = { width: 80, height: 40 };

function resize(handle: ResizeHandle, dx: number, dy: number, extra: Partial<Parameters<typeof applyResize>[0]> = {}) {
  return applyResize({ ...start, handle, dx, dy, minSize: min, ...extra });
}

describe('applyResize — each handle keeps the opposite edge put', () => {
  it.each([
    ['e', 50, 0, { x: 100, y: 200 }, { width: 250, height: 100 }],
    ['w', 50, 0, { x: 150, y: 200 }, { width: 150, height: 100 }],
    ['w', -50, 0, { x: 50, y: 200 }, { width: 250, height: 100 }],
    ['s', 0, 20, { x: 100, y: 200 }, { width: 200, height: 120 }],
    ['n', 0, 20, { x: 100, y: 220 }, { width: 200, height: 80 }],
    ['n', 0, -20, { x: 100, y: 180 }, { width: 200, height: 120 }],
    ['se', 20, 10, { x: 100, y: 200 }, { width: 220, height: 110 }],
    ['nw', 20, 20, { x: 120, y: 220 }, { width: 180, height: 80 }],
    ['ne', 20, -20, { x: 100, y: 180 }, { width: 220, height: 120 }],
    ['sw', -20, 20, { x: 80, y: 200 }, { width: 220, height: 120 }],
  ] as const)('%s dx=%s dy=%s', (handle, dx, dy, pos, size) => {
    const r = resize(handle, dx, dy);
    expect(r.position).toEqual(pos);
    expect(r.size).toEqual(size);
    const { left, right, top, bottom } = handleEdges(handle);
    if (!left && !right) expect(r.position.x).toBe(start.position.x);
    if (!top && !bottom) expect(r.position.y).toBe(start.position.y);
    if (!right) expect(r.position.x + r.size.width).toBeCloseTo(start.position.x + start.size.width);
    if (!left) expect(r.position.x).toBe(start.position.x);
    if (!bottom) expect(r.position.y + r.size.height).toBeCloseTo(start.position.y + start.size.height);
    if (!top) expect(r.position.y).toBe(start.position.y);
  });
});

describe('applyResize — zoom', () => {
  it('divides screen deltas by the viewport zoom', () => {
    const r = resize('e', 100, 0, { zoom: 2 });
    expect(r.size).toEqual({ width: 250, height: 100 });
    expect(r.position).toEqual(start.position);
  });

  it('at zoom 0.5, the same screen delta is twice as large in canvas space', () => {
    const r = resize('s', 0, 20, { zoom: 0.5 });
    expect(r.size).toEqual({ width: 200, height: 140 });
  });

  it('treats a missing or zero zoom as 1', () => {
    expect(resize('e', 40, 0, { zoom: 0 }).size.width).toBe(240);
    expect(resize('e', 40, 0, { zoom: undefined }).size.width).toBe(240);
  });
});

describe('applyResize — min size', () => {
  it('clamps the east edge and leaves the origin alone', () => {
    const r = resize('e', -200, 0);
    expect(r.size).toEqual({ width: 80, height: 100 });
    expect(r.position).toEqual(start.position);
  });

  it('clamps the west edge so the right edge stays at 300', () => {
    const r = resize('w', 200, 0);
    expect(r.size.width).toBe(80);
    expect(r.position.x).toBe(220);
    expect(r.position.x + r.size.width).toBe(300);
  });

  it('clamps the north edge so the bottom stays at 300', () => {
    const r = resize('n', 0, 200);
    expect(r.size.height).toBe(40);
    expect(r.position.y).toBe(260);
    expect(r.position.y + r.size.height).toBe(300);
  });

  it('clamps a corner on both axes', () => {
    const r = resize('nw', 400, 400);
    expect(r.size).toEqual({ width: 80, height: 40 });
    expect(r.position).toEqual({ x: 220, y: 260 });
  });

  it('uses the per-type minimum', () => {
    expect(minSizeFor('note')).toEqual({ width: 140, height: 88 });
    expect(minSizeFor('diagram').width).toBeGreaterThan(minSizeFor('note').width);
    const r = applyResize({
      ...start,
      handle: 'e',
      dx: -200,
      dy: 0,
      minSize: minSizeFor('note'),
    });
    expect(r.size.width).toBe(140);
  });
});

describe('applyResize — aspect lock (Shift)', () => {
  it('on a corner, follows the axis with the larger relative change', () => {
    // start 200×100 (aspect 2). dy is relatively larger, so height wins: h=150, w=300
    const r = resize('se', 20, 50, { aspectLock: true });
    expect(r.size).toEqual({ width: 300, height: 150 });
    expect(r.position).toEqual(start.position);
  });

  it('on a corner, follows width when it moved more', () => {
    const r = resize('se', 100, 10, { aspectLock: true });
    expect(r.size).toEqual({ width: 300, height: 150 });
  });

  it('on the east edge, grows height downward to keep the ratio', () => {
    const r = resize('e', 50, 0, { aspectLock: true });
    expect(r.size).toEqual({ width: 250, height: 125 });
    expect(r.position).toEqual(start.position);
  });

  it('on the west edge, keeps the right edge put and grows height down', () => {
    const r = resize('w', -50, 0, { aspectLock: true });
    expect(r.size).toEqual({ width: 250, height: 125 });
    expect(r.position).toEqual({ x: 50, y: 200 });
    expect(r.position.x + r.size.width).toBe(300);
  });

  it('on the north edge, keeps the bottom and the left edge put', () => {
    const r = resize('n', 0, -50, { aspectLock: true });
    expect(r.size).toEqual({ width: 300, height: 150 });
    expect(r.position).toEqual({ x: 100, y: 150 });
    expect(r.position.y + r.size.height).toBe(300);
  });

  it('still respects min size, keeping the aspect', () => {
    const r = resize('se', -200, -200, { aspectLock: true });
    // min width 80 → height 40, which meets min height too
    expect(r.size.width / r.size.height).toBeCloseTo(2);
    expect(r.size.width).toBeGreaterThanOrEqual(80);
    expect(r.size.height).toBeGreaterThanOrEqual(40);
  });
});

describe('applyResize — from centre (Alt)', () => {
  it('on the east edge, moves both left and right', () => {
    const r = resize('e', 50, 0, { fromCenter: true });
    expect(r.size).toEqual({ width: 300, height: 100 });
    expect(r.position).toEqual({ x: 50, y: 200 });
    expect(r.position.x + r.size.width / 2).toBe(200);
  });

  it('on the north edge, moves both top and bottom', () => {
    const r = resize('n', 0, -20, { fromCenter: true });
    expect(r.size).toEqual({ width: 200, height: 140 });
    expect(r.position.y + r.size.height / 2).toBe(250);
  });

  it('on a corner, grows around the centre', () => {
    const r = resize('se', 20, 10, { fromCenter: true });
    expect(r.size).toEqual({ width: 240, height: 120 });
    expect(r.position).toEqual({ x: 80, y: 190 });
    expect(r.position.x + r.size.width / 2).toBe(200);
    expect(r.position.y + r.size.height / 2).toBe(250);
  });

  it('with aspect lock, keeps the centre and the ratio', () => {
    // from-centre doubles both deltas (w=400, h=120) then aspect follows width → 400×200
    const r = resize('se', 100, 10, { aspectLock: true, fromCenter: true });
    expect(r.size).toEqual({ width: 400, height: 200 });
    expect(r.position.x + r.size.width / 2).toBe(200);
    expect(r.position.y + r.size.height / 2).toBe(250);
  });

  it('clamps to min size around the centre', () => {
    const r = resize('e', -200, 0, { fromCenter: true });
    expect(r.size.width).toBe(80);
    expect(r.position.x + r.size.width / 2).toBe(200);
  });
});

describe('fittedSize', () => {
  it('keeps the width and does not shrink below the minimum height', () => {
    expect(fittedSize(240, 20, min)).toEqual({ width: 240, height: 40 });
    expect(fittedSize(240, 300, min)).toEqual({ width: 240, height: 300 });
  });
});
