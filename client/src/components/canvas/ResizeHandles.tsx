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
import { isCollapsed } from '@/lib/collapse';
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
  position: Position;
  size: Size;
  snapped: boolean;
}

function autoFit(block: Block) {
  if (isCollapsed(block)) return;
  const el = document.querySelector<HTMLElement>(`[data-block-id="${block.id}"]`);
  if (!el) return;
  const min = minSizeFor(block.type);
  const size = fittedSize(block.size.width, measureFitHeight(el), min);
  if (size.height === block.size.height) return;
  const store = useCanvasStore.getState();
  store.pushSnapshot('Fit block height');
  store.resizeBlock(block.id, size);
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
    drag.current = {
      handle,
      mouse: { x: e.clientX, y: e.clientY },
      position: { ...block.position },
      size: { ...block.size },
      snapped: false,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }, [block]);

  const onMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const store = useCanvasStore.getState();
    const next = applyResize({
      position: d.position,
      size: d.size,
      handle: d.handle,
      dx: e.clientX - d.mouse.x,
      dy: e.clientY - d.mouse.y,
      zoom: store.viewport.zoom,
      minSize: minSizeFor(block.type),
      aspectLock: e.shiftKey,
      fromCenter: e.altKey,
    });
    if (!d.snapped) {
      if (next.size.width === d.size.width && next.size.height === d.size.height
        && next.position.x === d.position.x && next.position.y === d.position.y) return;
      store.pushSnapshot('Resize block');
      d.snapped = true;
    }
    store.resizeBlock(block.id, next.size, next.position);
  }, [block.id, block.type]);

  const onUp = useCallback(() => {
    drag.current = null;
  }, []);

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
