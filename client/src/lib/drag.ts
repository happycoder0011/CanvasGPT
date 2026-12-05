import { useCanvasStore } from '@/stores/canvas.store';
import { clearTransientPosition, setTransientPosition } from '@/lib/transient';
import type { Position } from '@/types';

/** Pointer travel (screen px) before a press on a block's body turns into a drag. */
export const DRAG_THRESHOLD = 4;

export interface DragOptions {
  /** Screen px of travel before the drag starts (0 = immediately). */
  threshold?: number;
  /** Fired once, when the pointer has travelled past the threshold. */
  onStart?: () => void;
  /** Fired on release; `moved` is false for a plain click. */
  onEnd?: (moved: boolean, at: { x: number; y: number }) => void;
}

interface Session {
  id: string;
  pointerId: number;
  /** Canvas-space offset between the pointer and the block's top-left corner at grab time. */
  grab: Position;
  origin: Position;
  last: Position;
  raf: number | null;
  moved: boolean;
}

let active: Session | null = null;
export const isDragging = () => active?.moved === true;

/** Screen (client) point → canvas coordinates, using the live viewport. */
export function screenToWorld(clientX: number, clientY: number): Position {
  const { viewport } = useCanvasStore.getState();
  const r = document.querySelector<HTMLElement>('[data-canvas-root]')?.getBoundingClientRect();
  return {
    x: (clientX - (r?.left ?? 0) - viewport.x) / viewport.zoom,
    y: (clientY - (r?.top ?? 0) - viewport.y) / viewport.zoom,
  };
}

/**
 * Track a block drag on `window`, so the gesture survives React re-rendering or
 * re-parenting the block under the pointer. (The previous per-element pointer
 * capture was silently dropped whenever clicking a block moved it to the front
 * of the DOM, so blocks only followed the pointer sideways while it stayed over
 * the header strip.) The grab offset is kept in canvas space, so panning or
 * zooming mid-drag can't desync it. Moves are coalesced to one write per frame
 * into a transient layer and committed once on pointer-up.
 */
export function beginBlockDrag(
  id: string,
  e: { clientX: number; clientY: number; pointerId: number },
  opts: DragOptions = {},
): boolean {
  const block = useCanvasStore.getState().blocks[id];
  if (!block || active) return false;
  const w = screenToWorld(e.clientX, e.clientY);
  const s: Session = {
    id,
    pointerId: e.pointerId,
    grab: { x: w.x - block.position.x, y: w.y - block.position.y },
    origin: { x: e.clientX, y: e.clientY },
    last: { x: e.clientX, y: e.clientY },
    raf: null,
    moved: false,
  };
  const threshold = opts.threshold ?? 0;
  active = s;

  const target = (): Position => {
    const p = screenToWorld(s.last.x, s.last.y);
    return { x: p.x - s.grab.x, y: p.y - s.grab.y };
  };
  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== s.pointerId) return;
    s.last = { x: ev.clientX, y: ev.clientY };
    if (!s.moved) {
      if (Math.hypot(ev.clientX - s.origin.x, ev.clientY - s.origin.y) < threshold) return;
      s.moved = true;
      document.documentElement.dataset.dragging = '1';
      opts.onStart?.();
    }
    if (s.raf === null) {
      s.raf = requestAnimationFrame(() => { s.raf = null; setTransientPosition(s.id, target()); });
    }
  };
  const finish = (ev: PointerEvent, commit: boolean) => {
    if (ev.pointerId !== s.pointerId) return;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    if (s.raf !== null) { cancelAnimationFrame(s.raf); s.raf = null; }
    if (s.moved) {
      s.last = { x: ev.clientX, y: ev.clientY };
      if (commit) useCanvasStore.getState().moveBlock(s.id, target());
      // The click that follows a drag must not reach the canvas (it would deselect).
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    clearTransientPosition(s.id);
    active = null;
    delete document.documentElement.dataset.dragging;
    opts.onEnd?.(s.moved, { x: ev.clientX, y: ev.clientY });
  };
  const onUp = (ev: PointerEvent) => finish(ev, true);
  const onCancel = (ev: PointerEvent) => finish(ev, false);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  return true;
}
