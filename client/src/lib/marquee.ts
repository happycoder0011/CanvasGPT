import { useCanvasStore } from '@/stores/canvas.store';
import { marqueeHits, normalizeRect, sameIds, selectionReducer } from '@/lib/selection';
import { screenToWorld } from '@/lib/drag';

/** Pointer travel (screen px) before a press on empty canvas becomes a marquee. */
const THRESHOLD = 3;

let active = false;
export const isMarqueeing = () => active;

/**
 * Rubber-band selection. Draws a rectangle in screen space (an overlay inside the canvas root, outside the
 * zoomed world layer) and, once per animation frame, selects every node that intersects it, in canvas
 * coordinates, so it is correct at any zoom and pan. `additive` (Shift) keeps the selection the gesture started
 * with; otherwise the marquee replaces it. Esc cancels and restores the starting selection.
 */
export function beginMarquee(e: PointerEvent, root: HTMLElement, additive: boolean): void {
  if (active) return;
  active = true;
  const store = useCanvasStore;
  const base = additive ? [...store.getState().selectedBlockIds] : [];
  const start = { x: e.clientX, y: e.clientY };
  const pid = e.pointerId;
  const rootRect = () => root.getBoundingClientRect();
  let box: HTMLDivElement | null = null;
  let moved = false;
  let raf: number | null = null;
  let last = { x: e.clientX, y: e.clientY };

  const draw = () => {
    raf = null;
    if (!box) return;
    const r = rootRect();
    const x = Math.min(start.x, last.x) - r.left, y = Math.min(start.y, last.y) - r.top;
    box.style.transform = `translate(${x}px, ${y}px)`;
    box.style.width = `${Math.abs(last.x - start.x)}px`;
    box.style.height = `${Math.abs(last.y - start.y)}px`;
    const rect = normalizeRect(screenToWorld(start.x, start.y), screenToWorld(last.x, last.y));
    const st = store.getState();
    const hits = marqueeHits(st.blocks, rect, st.blockOrder);
    const next = selectionReducer(st.selectedBlockIds, { type: 'marquee', base, hits, additive });
    if (!sameIds(next, st.selectedBlockIds)) st.selectMultiple(next);
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pid) return;
    last = { x: ev.clientX, y: ev.clientY };
    if (!moved) {
      if (Math.hypot(last.x - start.x, last.y - start.y) < THRESHOLD) return;
      moved = true;
      box = document.createElement('div');
      box.dataset.testid = 'marquee';
      box.setAttribute('data-testid', 'marquee');
      box.className = 'absolute left-0 top-0 pointer-events-none z-30 rounded-sm border border-canvas-link bg-canvas-link/10';
      root.appendChild(box);
      document.documentElement.dataset.marquee = '1';
    }
    if (raf === null) raf = requestAnimationFrame(draw);
  };
  const finish = (cancel: boolean) => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKey, true);
    if (raf !== null) { cancelAnimationFrame(raf); raf = null; }
    if (moved) {
      if (cancel) store.getState().selectMultiple(base);
      else draw(); // final rectangle
      // The click that ends a marquee must not clear the selection.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    box?.remove();
    delete document.documentElement.dataset.marquee;
    active = false;
  };
  const onUp = (ev: PointerEvent) => { if (ev.pointerId === pid) finish(false); };
  const onCancel = (ev: PointerEvent) => { if (ev.pointerId === pid) finish(true); };
  const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); finish(true); } };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKey, true);
}
