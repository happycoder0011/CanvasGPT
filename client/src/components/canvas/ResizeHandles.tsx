import React, { useCallback, useRef } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import {
  applyResize,
  fittedSize,
  measureFitHeight,
  minSizeFor,
  RESIZE_CURSORS,
  RESIZE_HANDLES,
  type ResizeHandle,
} from '@/lib/resize';
import type { Block, Position, Size } from '@/types';
import { isCollapsed, visualRect } from '@/lib/collapse';
import { biasFromRects, hasGrown, resolvePushes, type GrowthBias, type PushRect } from '@/lib/collision';
import { applyMoves, biasFromHandle, pushNeighbours, shouldLivePreview } from '@/lib/push';
import { cn } from '@/lib/utils';

/**
 * Eight resize hit-zones sit on the border itself (corners + edges). The +
 * connector handles live just outside the edge midpoints and the × badge sits
 * further outside the top-right corner, so the three don't overlap.
 */
const POS: Record<ResizeHandle, string> = {
  n: 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2',
  s: 'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2',
  e: 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2',
  w: 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2',
  ne: 'right-0 top-0 translate-x-1/2 -translate-y-1/2',
  nw: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2',
  se: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2',
  sw: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2',
};

const isCorner = (h: ResizeHandle) => h.length === 2;

interface DragStart {
  handle: ResizeHandle;
  mouse: Position;
  /** Growing block(s): the dragged one, plus the rest of the selection when multi-selecting. */
  growingIds: string[];
  starts: Record<string, { position: Position; size: Size }>;
  /** Starting canvas positions of every block, so preview frames can restore un-pushed neighbours. */
  startPositions: Record<string, Position>;
  startRects: PushRect[];
  snapped: boolean;
  live: boolean;
  lastResolveMs: number;
  raf: number | null;
  pending: { dx: number; dy: number; aspectLock: boolean; fromCenter: boolean } | null;
}

function autoFit(block: Block) {
  if (isCollapsed(block)) return;
  const el = document.querySelector<HTMLElement>(`[data-block-id="${block.id}"]`);
  if (!el) return;
  const min = minSizeFor(block.type);
  const size = fittedSize(block.size.width, measureFitHeight(el), min);
  if (size.height === block.size.height) return;
  const store = useCanvasStore;
  const prev = visualRect(block);
  store.getState().pushSnapshot('Fit block height');
  store.getState().resizeBlock(block.id, size);
  const next = visualRect(store.getState().blocks[block.id] ?? { ...block, size });
  if (hasGrown(prev, next)) {
    pushNeighbours(store, [block.id], { bias: biasFromRects(prev, next), animate: true });
  }
}

function commitFrame(d: DragStart, dx: number, dy: number, aspectLock: boolean, fromCenter: boolean, applyNeighbours: boolean, animateNeighbours = false) {
  const store = useCanvasStore.getState();
  const zoom = store.viewport.zoom;
  const geometry: Record<string, { size?: Size; position?: Position }> = {};
  const grownRects: PushRect[] = [];
  const biasById: Record<string, GrowthBias> = {};

  for (const id of d.growingIds) {
    const start = d.starts[id];
    const block = store.blocks[id];
    if (!start || !block) continue;
    const next = applyResize({
      position: start.position,
      size: start.size,
      handle: d.handle,
      dx,
      dy,
      zoom,
      minSize: minSizeFor(block.type),
      aspectLock,
      fromCenter,
    });
    geometry[id] = { size: next.size, position: next.position };
    const prevR = { id, x: start.position.x, y: start.position.y, width: start.size.width, height: start.size.height };
    const nextR = { id, x: next.position.x, y: next.position.y, width: next.size.width, height: next.size.height };
    grownRects.push(nextR);
    biasById[id] = biasFromHandle(d.handle, fromCenter);
    if (hasGrown(prevR, nextR)) {
      // keep biasFromHandle; growth flags already match the handle
    }
  }

  if (applyNeighbours) {
    const rects: PushRect[] = d.startRects.map((r) => {
      const g = geometry[r.id];
      if (!g?.size || !g.position) return r;
      return { id: r.id, x: g.position.x, y: g.position.y, width: g.size.width, height: g.size.height };
    });
    const t0 = performance.now();
    const { moves } = resolvePushes({ rects, anchors: d.growingIds, biasById });
    d.lastResolveMs = performance.now() - t0;

    const current = store.blocks;
    for (const r of d.startRects) {
      if (d.growingIds.includes(r.id)) continue;
      const want = moves[r.id] ?? d.startPositions[r.id]!;
      const cur = current[r.id];
      if (!cur) continue;
      if (cur.position.x !== want.x || cur.position.y !== want.y) {
        geometry[r.id] = { position: want };
      }
    }
    if (animateNeighbours) {
      const moved = Object.keys(geometry).filter((id) => !d.growingIds.includes(id));
      if (moved.length) applyMoves(useCanvasStore, Object.fromEntries(moved.map((id) => [id, geometry[id]!.position!])), { animate: true });
      // applyMoves already wrote positions; drop them so we don't double-write
      for (const id of moved) delete geometry[id];
    }
  }

  useCanvasStore.getState().applyGeometry(geometry);
}

export function ResizeHandles({ block, selected }: { block: Block; selected: boolean }) {
  const drag = useRef<DragStart | null>(null);

  const onDown = useCallback((handle: ResizeHandle) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail === 2) {
      autoFit(block);
      drag.current = null;
      return;
    }
    const s = useCanvasStore.getState();
    const selectedIds = s.selectedBlockIds.includes(block.id) && s.selectedBlockIds.length > 1
      ? [...s.selectedBlockIds]
      : [block.id];
    const growingIds = selectedIds.filter((id) => s.blocks[id]);
    const starts: DragStart['starts'] = {};
    const startPositions: Record<string, Position> = {};
    const startRects: PushRect[] = [];
    for (const b of Object.values(s.blocks)) {
      startPositions[b.id] = { ...b.position };
      startRects.push({ id: b.id, ...visualRect(b) });
    }
    for (const id of growingIds) {
      const b = s.blocks[id]!;
      starts[id] = { position: { ...b.position }, size: { ...b.size } };
    }
    drag.current = {
      handle,
      mouse: { x: e.clientX, y: e.clientY },
      growingIds,
      starts,
      startPositions,
      startRects,
      snapped: false,
      live: Object.keys(s.blocks).length < 300,
      lastResolveMs: 0,
      raf: null,
      pending: null,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }, [block]);

  const flush = useCallback((d: DragStart, applyNeighbours: boolean, animateNeighbours = false) => {
    if (!d.pending) return;
    const { dx, dy, aspectLock, fromCenter } = d.pending;
    commitFrame(d, dx, dy, aspectLock, fromCenter, applyNeighbours, animateNeighbours);
  }, []);

  const onMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.pending = {
      dx: e.clientX - d.mouse.x,
      dy: e.clientY - d.mouse.y,
      aspectLock: e.shiftKey,
      fromCenter: e.altKey,
    };
    if (!d.snapped) {
      const first = d.starts[d.growingIds[0]!];
      if (!first) return;
      const preview = applyResize({
        position: first.position,
        size: first.size,
        handle: d.handle,
        dx: d.pending.dx,
        dy: d.pending.dy,
        zoom: useCanvasStore.getState().viewport.zoom,
        minSize: minSizeFor(block.type),
        aspectLock: d.pending.aspectLock,
        fromCenter: d.pending.fromCenter,
      });
      if (preview.size.width === first.size.width && preview.size.height === first.size.height
        && preview.position.x === first.position.x && preview.position.y === first.position.y) return;
      useCanvasStore.getState().pushSnapshot('Resize block');
      d.snapped = true;
    }
    if (d.raf != null) return;
    d.raf = requestAnimationFrame(() => {
      const cur = drag.current;
      if (!cur) return;
      cur.raf = null;
      const live = cur.live && shouldLivePreview(Object.keys(useCanvasStore.getState().blocks).length, cur.lastResolveMs);
      cur.live = live;
      flush(cur, live);
    });
  }, [block.type, flush]);

  const onUp = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    if (d.raf != null) {
      cancelAnimationFrame(d.raf);
      d.raf = null;
    }
    if (d.snapped && d.pending) {
      // Final resolve always runs so neighbours settle even when live preview was skipped.
      flush(d, true, !d.live);
    }
    drag.current = null;
  }, [flush]);

  return (
    <>
      {RESIZE_HANDLES.filter((handle) => !isCollapsed(block) || handle === 'e' || handle === 'w').map((handle) => (
        <div
          key={handle}
          role="slider"
          aria-label={`Resize ${handle}`}
          data-resize={handle}
          title="Drag to resize · Shift: keep ratio · Alt: from centre · Double-click: fit height"
          className={cn(
            'absolute z-10 touch-none',
            'bg-canvas-surface border border-canvas-accent shadow-sm',
            'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            selected && 'opacity-100',
            isCorner(handle) ? 'w-2.5 h-2.5 rounded-[2px]' : 'rounded-sm',
            handle === 'n' || handle === 's' ? 'w-8 h-1.5' : '',
            handle === 'e' || handle === 'w' ? 'w-1.5 h-8' : '',
            POS[handle],
          )}
          style={{ cursor: RESIZE_CURSORS[handle] }}
          onPointerDown={onDown(handle)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onLostPointerCapture={onUp}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        />
      ))}
    </>
  );
}
