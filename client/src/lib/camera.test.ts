import { describe, expect, it } from 'vitest';
import {
  ZOOM_MAX, ZOOM_MIN, clampZoom, fitBounds, interpretWheel, lerpViewport, newWheelState, pinchViewport,
  screenToWorld, stepZoom, unionBounds, worldToScreen, zoomAtPoint,
} from './camera';

const vp = { x: 120, y: -40, zoom: 0.5 };
const wheel = (o: Partial<Parameters<typeof interpretWheel>[0]>) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, ...o });

describe('screen ↔ world', () => {
  it('round-trips at any zoom and pan', () => {
    for (const v of [vp, { x: 0, y: 0, zoom: 1 }, { x: -500, y: 900, zoom: 4 }, { x: 33, y: 7, zoom: 0.1 }]) {
      const p = { x: 345.5, y: -210.25 };
      const back = worldToScreen(v, screenToWorld(v, p));
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });
  it('divides screen deltas by zoom (nodes track the pointer exactly)', () => {
    const a = screenToWorld(vp, { x: 300, y: 300 });
    const b = screenToWorld(vp, { x: 400, y: 340 });
    expect(b.x - a.x).toBeCloseTo(100 / vp.zoom);
    expect(b.y - a.y).toBeCloseTo(40 / vp.zoom);
  });
});

describe('zoomAtPoint', () => {
  it('keeps the world point under the cursor fixed on screen', () => {
    for (const target of [0.2, 1, 2.5, 4]) {
      const cursor = { x: 640, y: 215 };
      const before = screenToWorld(vp, cursor);
      const next = zoomAtPoint(vp, target, cursor);
      const after = worldToScreen(next, before);
      expect(after.x).toBeCloseTo(cursor.x, 9);
      expect(after.y).toBeCloseTo(cursor.y, 9);
      expect(next.zoom).toBe(target);
    }
  });
  it('clamps to 10%–400% and still keeps the point fixed', () => {
    const cursor = { x: 100, y: 100 };
    expect(zoomAtPoint(vp, 99, cursor).zoom).toBe(ZOOM_MAX);
    expect(zoomAtPoint(vp, 0.001, cursor).zoom).toBe(ZOOM_MIN);
    const w = screenToWorld(vp, cursor);
    const s = worldToScreen(zoomAtPoint(vp, 99, cursor), w);
    expect(s.x).toBeCloseTo(100, 9);
  });
  it('clampZoom', () => {
    expect(clampZoom(0)).toBe(0.1);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(1.3)).toBe(1.3);
  });
});

describe('stepZoom', () => {
  it('walks the zoom stops both ways and stops at the limits', () => {
    expect(stepZoom(1, 1)).toBe(1.5);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.999, 1)).toBe(1.5);
    expect(stepZoom(1.2, 1)).toBe(1.5);
    expect(stepZoom(1.2, -1)).toBe(1);
    expect(stepZoom(4, 1)).toBe(4);
    expect(stepZoom(0.1, -1)).toBe(0.1);
  });
});

describe('fitBounds', () => {
  const view = { width: 1000, height: 800 };
  it('centres the bounds and fits them with padding', () => {
    const b = { x: 0, y: 0, width: 2000, height: 1000 };
    const v = fitBounds(b, view, 100);
    expect(v.zoom).toBeCloseTo(800 / 2000);
    const c = worldToScreen(v, { x: 1000, y: 500 });
    expect(c.x).toBeCloseTo(500);
    expect(c.y).toBeCloseTo(400);
  });
  it('does not zoom in beyond maxZoom for small content', () => {
    expect(fitBounds({ x: 0, y: 0, width: 50, height: 50 }, view, 80, 1).zoom).toBe(1);
    expect(fitBounds({ x: 0, y: 0, width: 50, height: 50 }, view, 80, 2).zoom).toBe(2);
  });
  it('unionBounds', () => {
    expect(unionBounds([])).toBeNull();
    expect(unionBounds([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: -5, width: 10, height: 10 }])).toEqual({ x: 0, y: -5, width: 30, height: 15 });
  });
});

describe('interpretWheel', () => {
  it('Cmd/Ctrl + wheel zooms; scrolling up zooms in', () => {
    const up = interpretWheel(wheel({ deltaY: -100, ctrlKey: true }), newWheelState(), 0);
    const down = interpretWheel(wheel({ deltaY: 100, metaKey: true }), newWheelState(), 0);
    expect(up.kind).toBe('zoom'); expect(down.kind).toBe('zoom');
    expect((up as { factor: number }).factor).toBeGreaterThan(1);
    expect((down as { factor: number }).factor).toBeLessThan(1);
  });
  it('pinch (small fractional ctrl-wheel deltas) zooms faster per unit than a wheel notch', () => {
    const pinch = interpretWheel(wheel({ deltaY: -3.5, ctrlKey: true }), newWheelState(), 0) as { factor: number };
    expect(pinch.factor).toBeGreaterThan(1.03);
  });
  it('a plain mouse-wheel notch zooms', () => {
    const a = interpretWheel(wheel({ deltaY: -100 }), newWheelState(), 0);
    expect(a.kind).toBe('zoom');
    expect((a as { factor: number }).factor).toBeCloseTo(Math.exp(0.12), 6);
  });
  it('Firefox line-mode wheel is a mouse', () => {
    expect(interpretWheel(wheel({ deltaY: 3, deltaMode: 1 }), newWheelState(), 0).kind).toBe('zoom');
  });
  it('Shift + mouse wheel pans horizontally', () => {
    const a = interpretWheel(wheel({ deltaY: 100, shiftKey: true }), newWheelState(), 0);
    expect(a).toEqual({ kind: 'pan', dx: -100, dy: 0 });
  });
  it('trackpad two-finger scroll pans on both axes (content follows the fingers)', () => {
    expect(interpretWheel(wheel({ deltaX: 12, deltaY: -7.5 }), newWheelState(), 0)).toEqual({ kind: 'pan', dx: -12, dy: 7.5 });
    expect(interpretWheel(wheel({ deltaY: 18 }), newWheelState(), 0)).toEqual({ kind: 'pan', dx: -0, dy: -18 });
  });
  it('a fast trackpad flick with big integer deltas right after small ones stays a pan', () => {
    const st = newWheelState();
    interpretWheel(wheel({ deltaX: 3.2, deltaY: 11.4 }), st, 1000);
    expect(interpretWheel(wheel({ deltaY: 120 }), st, 1100).kind).toBe('pan');
    expect(interpretWheel(wheel({ deltaY: 120 }), st, 1900).kind).toBe('zoom');
  });
});

describe('pinchViewport / lerpViewport', () => {
  it('pinch about a fixed centre keeps that world point fixed', () => {
    const c = { x: 500, y: 400 };
    const next = pinchViewport(vp, c, c, 2);
    const w = screenToWorld(vp, c);
    const s = worldToScreen(next, w);
    expect(s.x).toBeCloseTo(c.x); expect(s.y).toBeCloseTo(c.y);
    expect(next.zoom).toBeCloseTo(1);
  });
  it('two-finger drag pans while pinching', () => {
    const next = pinchViewport(vp, { x: 500, y: 400 }, { x: 540, y: 380 }, 1);
    expect(next.x - vp.x).toBeCloseTo(40);
    expect(next.y - vp.y).toBeCloseTo(-20);
  });
  it('lerp reaches both ends and zoom stays between them', () => {
    const a = { x: 0, y: 0, zoom: 0.5 }, b = { x: 100, y: -60, zoom: 2 };
    expect(lerpViewport(a, b, 0)).toEqual(a);
    const end = lerpViewport(a, b, 1);
    expect(end.zoom).toBeCloseTo(2); expect(end.x).toBeCloseTo(100);
    const mid = lerpViewport(a, b, 0.4);
    expect(mid.zoom).toBeGreaterThan(0.5); expect(mid.zoom).toBeLessThan(2);
  });
});
