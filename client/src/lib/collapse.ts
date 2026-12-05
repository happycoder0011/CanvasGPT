import type { Block, Position, Size } from '@/types';

/** Visual height of a collapsed block: a single title-bar strip. Stored size.height is kept. */
export const COLLAPSED_HEIGHT = 36;

export function isCollapsed(block: { collapsed?: boolean } | undefined | null): boolean {
  return block?.collapsed === true;
}

/** On-canvas size: same width; height is the strip when collapsed, otherwise the stored size. */
export function visualSize(block: { size: Size; collapsed?: boolean }): Size {
  return {
    width: block.size.width,
    height: isCollapsed(block) ? COLLAPSED_HEIGHT : block.size.height,
  };
}

export function visualRect(block: { position: Position; size: Size; collapsed?: boolean }) {
  const s = visualSize(block);
  return { x: block.position.x, y: block.position.y, width: s.width, height: s.height };
}

/** Title, or the first non-empty content line, used on the collapsed strip. */
export function collapseLabel(block: Pick<Block, 'type' | 'content' | 'meta'>): string {
  const title = typeof block.meta?.title === 'string' ? block.meta.title.trim() : '';
  if (title) return title;
  const line = block.content.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? '';
  return line.replace(/^#+\s*/, '') || block.type;
}
