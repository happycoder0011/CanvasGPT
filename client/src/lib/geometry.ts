import type { Block, CanvasViewport, Position, Size } from '@/types';
import { visualSize } from '@/lib/collapse';

/** Canvas-space point at the centre of the current screen viewport. */
export function viewportCenter(
  viewport: CanvasViewport,
  screen: Size,
  blockSize?: Size,
): Position {
  const x = (screen.width / 2 - viewport.x) / viewport.zoom;
  const y = (screen.height / 2 - viewport.y) / viewport.zoom;
  if (!blockSize) return { x, y };
  return {
    x: x - blockSize.width / 2,
    y: y - blockSize.height / 2,
  };
}

/** Offset a point diagonally until it no longer sits on an existing block origin. */
export function staggerPosition(
  base: Position,
  occupied: Position[],
  step = 28,
  threshold = 16,
  max = 24,
): Position {
  const isOccupied = (p: Position) =>
    occupied.some((o) => Math.abs(o.x - p.x) < threshold && Math.abs(o.y - p.y) < threshold);

  let pos = { ...base };
  let i = 0;
  while (isOccupied(pos) && i < max) {
    i += 1;
    pos = { x: base.x + i * step, y: base.y + i * step };
  }
  return pos;
}

export function blockCenter(block: Block): Position {
  const s = visualSize(block);
  return {
    x: block.position.x + s.width / 2,
    y: block.position.y + s.height / 2,
  };
}

/** Point where a line from this block's centre toward `toward` exits the block's box. */
export function borderPoint(block: Block, toward: Position): Position {
  const c = blockCenter(block);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;

  const s = visualSize(block);
  const hw = s.width / 2;
  const hh = s.height / 2;
  const sx = Math.abs(dx) < 1e-6 ? Infinity : hw / Math.abs(dx);
  const sy = Math.abs(dy) < 1e-6 ? Infinity : hh / Math.abs(dy);
  const scale = Math.min(sx, sy);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

export function connectionPath(source: Block, target: Block): string {
  const startToward = blockCenter(target);
  const endToward = blockCenter(source);
  const a = borderPoint(source, startToward);
  const b = borderPoint(target, endToward);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx1 = a.x + dx * 0.35;
  const cy1 = a.y + dy * 0.15;
  const cx2 = a.x + dx * 0.65;
  const cy2 = a.y + dy * 0.85;
  return `M ${a.x} ${a.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${b.x} ${b.y}`;
}

export const BLOCK_TOOL_TYPES = ['text', 'code', 'note', 'diagram', 'table', 'drawing'] as const;
export type BlockToolType = (typeof BLOCK_TOOL_TYPES)[number];

export function isBlockTool(tool: string): tool is BlockToolType {
  return (BLOCK_TOOL_TYPES as readonly string[]).includes(tool);
}
