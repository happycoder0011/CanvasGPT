/**
 * Camera maths (pure, unit-tested). The viewport is { x, y, zoom }: a world point w is drawn at
 * screen point  s = w * zoom + (x, y)  (screen = relative to the canvas element).
 */
import type { CanvasViewport, Position, Size } from '@/types';

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;
/** Stops for Cmd/Ctrl +/- and the zoom buttons. */
export const ZOOM_STOPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

export function screenToWorld(vp: CanvasViewport, p: Position): Position {
  return { x: (p.x - vp.x) / vp.zoom, y: (p.y - vp.y) / vp.zoom };
}

export function worldToScreen(vp: CanvasViewport, p: Position): Position {
  return { x: p.x * vp.zoom + vp.x, y: p.y * vp.zoom + vp.y };
}

/** Change zoom while keeping the world point under `screenPoint` exactly where it is on screen. */
export function zoomAtPoint(vp: CanvasViewport, newZoom: number, screenPoint: Position): CanvasViewport {
  const zoom = clampZoom(newZoom);
  const w = screenToWorld(vp, screenPoint);
  return { zoom, x: screenPoint.x - w.x * zoom, y: screenPoint.y - w.y * zoom };
}

/** Next zoom stop above/below the current zoom (with a little tolerance so 99.9% steps to 100%). */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const eps = 1e-3;
  if (dir > 0) return ZOOM_STOPS.find((s) => s > zoom + eps) ?? ZOOM_MAX;
  return [...ZOOM_STOPS].reverse().find((s) => s < zoom - eps) ?? ZOOM_MIN;
}

export interface Bounds { x: number; y: number; width: number; height: number }

export function unionBounds(rects: Bounds[]): Bounds | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Viewport that frames `b` in `view` with `padding` screen px around it; never zooms in past `maxZoom`. */
export function fitBounds(b: Bounds, view: Size, padding = 80, maxZoom = 1): CanvasViewport {
  const availW = Math.max(1, view.width - padding * 2);
  const availH = Math.max(1, view.height - padding * 2);
  const zoom = clampZoom(Math.min(availW / Math.max(1, b.width), availH / Math.max(1, b.height), maxZoom));
  return {
    zoom,
    x: view.width / 2 - (b.x + b.width / 2) * zoom,
    y: view.height / 2 - (b.y + b.height / 2) * zoom,
  };
}

// ── wheel interpretation ──────────────────────────────────────────────────────────────

export interface WheelLike {
  deltaX: number; deltaY: number; deltaMode: number;
  ctrlKey: boolean; metaKey: boolean; shiftKey: boolean;
}
export type WheelAction =
  | { kind: 'zoom'; factor: number }
  | { kind: 'pan'; dx: number; dy: number };

const LINE_PX = 16;
const PAGE_PX = 800;

/** Remembers recent trackpad-looking events, so a fast flick (large integer deltas) isn't mistaken for a mouse wheel. */
export interface WheelState { lastTrackpadAt: number }
export const newWheelState = (): WheelState => ({ lastTrackpadAt: -Infinity });

/**
 * Standard "map app" mapping:
 *   Cmd/Ctrl + wheel, or trackpad pinch (Chrome sends ctrl+wheel)  → zoom at the cursor
 *   mouse wheel                                                    → zoom at the cursor
 *   Shift + mouse wheel                                            → pan horizontally
 *   trackpad two-finger scroll                                     → pan (both axes)
 * A mouse wheel notch is a large, integer, purely-vertical delta (or a line/page delta in Firefox).
 */
export function interpretWheel(e: WheelLike, st: WheelState, now: number): WheelAction {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  const chord = e.ctrlKey || e.metaKey;

  const looksMouse = e.deltaMode !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40 && e.deltaX === 0);
  if (!chord && !looksMouse) st.lastTrackpadAt = now;
  const recentTrackpad = now - st.lastTrackpadAt < 400;
  const mouse = looksMouse && !recentTrackpad;

  if (chord) {
    // pinch gestures arrive as small fractional deltas; Cmd/Ctrl + mouse wheel as notches
    const k = looksMouse ? 0.0015 : 0.01;
    return { kind: 'zoom', factor: Math.exp(Math.max(-60, Math.min(60, -dy)) * k) };
  }
  if (mouse) {
    if (e.shiftKey) return { kind: 'pan', dx: -(dx || dy), dy: 0 };
    return { kind: 'zoom', factor: Math.exp(Math.max(-150, Math.min(150, -dy)) * 0.0012) };
  }
  return { kind: 'pan', dx: -dx, dy: -dy };
}

/** Pinch maths: viewport after the gesture, given the viewport when it began. */
export function pinchViewport(
  start: CanvasViewport,
  startCenter: Position,
  center: Position,
  scale: number,
): CanvasViewport {
  const zoom = clampZoom(start.zoom * scale);
  const w = screenToWorld(start, startCenter);
  return { zoom, x: center.x - w.x * zoom, y: center.y - w.y * zoom };
}

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Interpolate viewports: zoom geometrically (so it feels even), position linearly. */
export function lerpViewport(a: CanvasViewport, b: CanvasViewport, t: number): CanvasViewport {
  const e = easeOutCubic(t);
  return {
    zoom: a.zoom * Math.pow(b.zoom / a.zoom, e),
    x: a.x + (b.x - a.x) * e,
    y: a.y + (b.y - a.y) * e,
  };
}
