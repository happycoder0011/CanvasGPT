import type { BlockType, Position, Size } from '@/types';

/** The eight resize handles: four edges and four corners. */
export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const RESIZE_HANDLES: ResizeHandle[] = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];

export const RESIZE_CURSORS: Record<ResizeHandle, string> = {
  n: 'n-resize',
  s: 's-resize',
  e: 'e-resize',
  w: 'w-resize',
  ne: 'ne-resize',
  nw: 'nw-resize',
  se: 'se-resize',
  sw: 'sw-resize',
};

/** Minimum block size, by type. The header bar is ~28px, so heights stay usable. */
export const MIN_BLOCK_SIZES: Record<BlockType, Size> = {
  text: { width: 160, height: 88 },
  code: { width: 200, height: 120 },
  diagram: { width: 200, height: 140 },
  table: { width: 200, height: 120 },
  drawing: { width: 180, height: 120 },
  note: { width: 140, height: 88 },
  'ai-generated': { width: 160, height: 88 },
};

export function minSizeFor(type: BlockType): Size {
  return MIN_BLOCK_SIZES[type] ?? MIN_BLOCK_SIZES.text;
}

export function handleEdges(handle: ResizeHandle) {
  return {
    left: handle === 'w' || handle === 'nw' || handle === 'sw',
    right: handle === 'e' || handle === 'ne' || handle === 'se',
    top: handle === 'n' || handle === 'nw' || handle === 'ne',
    bottom: handle === 's' || handle === 'sw' || handle === 'se',
  };
}

/** Place the resized box so the edges that weren't dragged stay put (or the centre, when fromCenter). */
export function anchorPosition(
  start: Position,
  startSize: Size,
  size: Size,
  handle: ResizeHandle,
  fromCenter: boolean,
): Position {
  const { left, right, top, bottom } = handleEdges(handle);
  let x: number;
  let y: number;
  if (fromCenter || (left && right)) x = start.x + startSize.width / 2 - size.width / 2;
  else if (left) x = start.x + startSize.width - size.width;
  else x = start.x;
  if (fromCenter || (top && bottom)) y = start.y + startSize.height / 2 - size.height / 2;
  else if (top) y = start.y + startSize.height - size.height;
  else y = start.y;
  return { x, y };
}

export interface ResizeInput {
  position: Position;
  size: Size;
  handle: ResizeHandle;
  /** Pointer movement in screen pixels. Converted to canvas space with `zoom`. */
  dx: number;
  dy: number;
  zoom?: number;
  minSize: Size;
  /** Shift-drag: keep the starting aspect ratio. */
  aspectLock?: boolean;
  /** Alt-drag: resize from the centre so the opposite edge moves too. */
  fromCenter?: boolean;
}

export interface ResizeResult {
  position: Position;
  size: Size;
}

/**
 * Pure resize math. `dx`/`dy` are screen-space pointer deltas; divide by `zoom`
 * (default 1) to get canvas-space movement. Dragging a left or top handle moves
 * the origin so the opposite edge stays put (unless `fromCenter`).
 */
export function applyResize(input: ResizeInput): ResizeResult {
  const zoom = input.zoom && input.zoom > 0 ? input.zoom : 1;
  const dx = input.dx / zoom;
  const dy = input.dy / zoom;
  const { left, right, top, bottom } = handleEdges(input.handle);
  const fromCenter = !!input.fromCenter;
  const start = input.position;
  const startSize = input.size;

  let dL = left ? dx : 0;
  let dR = right ? dx : 0;
  let dT = top ? dy : 0;
  let dB = bottom ? dy : 0;
  if (fromCenter) {
    if (left) dR = -dx;
    if (right) dL = -dx;
    if (top) dB = -dy;
    if (bottom) dT = -dy;
  }

  let w = startSize.width + (dR - dL);
  let h = startSize.height + (dB - dT);

  const aspect = startSize.height > 0 ? startSize.width / startSize.height : 1;
  if (input.aspectLock && aspect > 0) {
    const relW = Math.abs(w - startSize.width) / Math.max(startSize.width, 1);
    const relH = Math.abs(h - startSize.height) / Math.max(startSize.height, 1);
    const widthPrimary = (left || right) && (!(top || bottom) || relW >= relH);
    if (widthPrimary) h = w / aspect;
    else w = h * aspect;
  }

  const min = input.minSize;
  if (input.aspectLock && aspect > 0) {
    const needW = Math.max(min.width, min.height * aspect);
    const needH = Math.max(min.height, min.width / aspect);
    if (w < needW) { w = needW; h = w / aspect; }
    if (h < needH) { h = needH; w = h * aspect; }
  } else {
    if (w < min.width) w = min.width;
    if (h < min.height) h = min.height;
  }

  return {
    position: anchorPosition(start, startSize, { width: w, height: h }, input.handle, fromCenter),
    size: { width: w, height: h },
  };
}

/** Height that fits the header plus the un-clipped content of a block element (canvas-space pixels). */
export function measureFitHeight(blockEl: HTMLElement): number {
  const header = blockEl.querySelector<HTMLElement>('[data-block-header]');
  const content = blockEl.querySelector<HTMLElement>('[data-block-content]');
  const headerH = header?.offsetHeight ?? 0;
  if (!content) return Math.max(blockEl.scrollHeight, headerH);
  const svg = content.querySelector('svg');
  const prev = {
    overflow: content.style.overflow,
    height: content.style.height,
    maxH: svg?.style.maxHeight ?? '',
  };
  content.style.overflow = 'visible';
  content.style.height = 'auto';
  if (svg) svg.style.maxHeight = 'none';
  const h = headerH + content.scrollHeight;
  content.style.overflow = prev.overflow;
  content.style.height = prev.height;
  if (svg) svg.style.maxHeight = prev.maxH;
  return h;
}

export function fittedSize(width: number, contentHeight: number, min: Size): Size {
  return { width, height: Math.max(min.height, contentHeight) };
}
