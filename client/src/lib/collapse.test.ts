import { describe, expect, it } from 'vitest';
import { COLLAPSED_HEIGHT, collapseLabel, isCollapsed, visualSize } from './collapse';
import type { Block } from '@/types';

const base = (over: Partial<Block> = {}): Block => ({
  id: 'b', type: 'note', position: { x: 0, y: 0 }, size: { width: 240, height: 180 },
  content: '', meta: {}, createdAt: 0, updatedAt: 0, ...over,
});

describe('collapse helpers', () => {
  it('treats a missing collapsed flag as expanded and keeps stored height', () => {
    const b = base();
    expect(isCollapsed(b)).toBe(false);
    expect(visualSize(b)).toEqual(b.size);
    expect(visualSize({ ...b, collapsed: true })).toEqual({ width: 240, height: COLLAPSED_HEIGHT });
    expect(b.size.height).toBe(180);
  });

  it('prefers meta.title, then the first content line, then the type', () => {
    expect(collapseLabel(base({ meta: { title: '  Atomic Habits  ' }, content: 'ignored' }))).toBe('Atomic Habits');
    expect(collapseLabel(base({ content: '\n# Hello world\nMore' }))).toBe('Hello world');
    expect(collapseLabel(base({ content: '   \n  ' }))).toBe('note');
  });
});
