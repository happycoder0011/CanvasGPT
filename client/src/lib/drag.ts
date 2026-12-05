import { useCanvasStore } from '@/stores/canvas.store';
import { flushSync } from 'react-dom';
import { clearEdgeOnlyPosition, clearTransientPosition, setEdgeOnlyPosition, setTransientPosition } from '@/lib/transient';
import { pushNeighbours } from '@/lib/push';
import type { Position } from '@/types';

/** Pointer travel (screen px) before a press on a block's body turns into a drag. */
export const DRAG_THRESHOLD = 4;

export interface DragOptions {
  /** Move these blocks together (the pressed block must be one of them). Default: just the pressed block. */
  ids?: string[];
  /** Screen px of travel before the drag starts (0 = immediately). */
  threshold?: number;
  /** Fired once, when the pointer has travelled past the threshold. */
  onStart?: () => void;
  /** Fired on release; `moved` is false for a plain click. */
  onEnd?: (moved: boolean, at: { x: number; y: number }) => void;
}

interface Session {
  id: string;
  /** Every block that moves with this drag (always includes `id`). */
  ids: string[];
  /** Canvas-space offset between the pointer and each block's top-left corner at grab time. */
  grabs: Record<string, Position>;
  pointerId: number;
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
  const all = useCanvasStore.getState().blocks;
  const ids = (opts.ids ?? [id]).filter((i) => !!all[i]);
  if (!ids.includes(id)) ids.unshift(id);
  const grabs: Record<string, Position> = {};
  for (const i of ids) grabs[i] = { x: w.x - all[i]!.position.x, y: w.y - all[i]!.position.y };
  const s: Session = {
    id,
    ids,
    grabs,
    pointerId: e.pointerId,
    origin: { x: e.clientX, y: e.clientY },
    last: { x: e.clientX, y: e.clientY },
    raf: null,
    moved: false,
  };
  const threshold = opts.threshold ?? 0;
  active = s;

  // GROUP drag: no React work per frame. Blocks and edges that move as a whole get a CSS `translate`
  // (compositor-only); edges to a node that stays put are redrawn from the edge-only channel.
  const world0 = w;
  const group = ids.length > 1 ? prepareGroup(ids, all) : null;
  const applyGroupFrame = () => {
    if (!group) return;
    const p = screenToWorld(s.last.x, s.last.y);
    const dx = p.x - world0.x, dy = p.y - world0.y;
    const t = `${dx}px ${dy}px`;
    for (const el of group.els) el.style.translate = t;
    for (const el of group.edgeEls) el.style.translate = t;
    if (group.box) group.box.style.translate = t;
    for (const [i, o] of group.crossing) setEdgeOnlyPosition(i, { x: o.x + dx, y: o.y + dy });
  };
  const restoreGroup = () => {
    if (!group) return;
    for (const el of group.els) el.style.translate = '';
    for (const el of group.edgeEls) el.style.translate = '';
    if (group.box) group.box.style.translate = '';
    for (const [i] of group.crossing) clearEdgeOnlyPosition(i);
  };

  const targets = (): Record<string, Position> => {
    const p = screenToWorld(s.last.x, s.last.y);
    const out: Record<string, Position> = {};
    for (const i of s.ids) out[i] = { x: p.x - s.grabs[i]!.x, y: p.y - s.grabs[i]!.y };
    return out;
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
      s.raf = requestAnimationFrame(() => {
        s.raf = null;
        if (group) applyGroupFrame();
        else for (const [i, p] of Object.entries(targets())) setTransientPosition(i, p);
      });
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
      if (commit) {
        const st = useCanvasStore.getState();
        if (s.ids.length === 1) {
          st.moveBlock(s.id, targets()[s.id]!);
        } else {
          // A group move is ONE undo step; neighbours that are now overlapped are pushed aside once, here (not per frame).
          const t = targets();
          st.pushSnapshot(`Move ${s.ids.length} blocks`);
          const updates: Record<string, { position: Position }> = {};
          for (const i of s.ids) updates[i] = { position: t[i]! };
          // Commit and re-render synchronously so dropping the CSS translate below shows no flash.
          flushSync(() => { useCanvasStore.getState().applyGeometry(updates); });
          restoreGroup();
          pushNeighbours(useCanvasStore, s.ids, { animate: true });
        }
      }
      // The click that follows a drag must not reach the canvas (it would deselect).
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    restoreGroup();
    for (const i of s.ids) clearTransientPosition(i);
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

interface GroupDom { els: HTMLElement[]; edgeEls: SVGElement[]; box: HTMLElement | null; crossing: Map<string, Position> }

function prepareGroup(ids: string[], blocks: Record<string, { position: Position }>): GroupDom {
  const set = new Set(ids);
  const els: HTMLElement[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('[data-block-id]')) if (set.has(el.dataset.blockId!)) els.push(el);
  const edgeEls: SVGElement[] = [];
  const crossing = new Map<string, Position>();
  for (const c of useCanvasStore.getState().connections) {
    const a = set.has(c.sourceId), b = set.has(c.targetId);
    if (!a && !b) continue;
    if (a && b) {
      const el = document.querySelector<SVGElement>(`[data-connection-id="${c.id}"]`);
      if (el) edgeEls.push(el);
    } else {
      const moving = a ? c.sourceId : c.targetId;
      crossing.set(moving, blocks[moving]!.position);
    }
  }
  return { els, edgeEls, box: document.querySelector<HTMLElement>('[data-testid=selection-box]'), crossing };
}
