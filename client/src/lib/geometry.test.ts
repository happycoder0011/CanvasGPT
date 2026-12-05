import { describe, expect, it } from 'vitest';
import { borderPoint, staggerPosition, viewportCenter } from './geometry';
import type { Block } from '@/types';

describe('viewportCenter', () => {
  it('converts the screen centre into canvas space, accounting for pan and zoom', () => {
    const viewport = { x: 100, y: 50, zoom: 2 };
    const screen = { width: 800, height: 600 };
    const pos = viewportCenter(viewport, screen);
    // (400 - 100) / 2 = 150, (300 - 50) / 2 = 125
    expect(pos).toEqual({ x: 150, y: 125 });
  });

  it('offsets by half the block size so the block is visually centred', () => {
    const pos = viewportCenter(
      { x: 0, y: 0, zoom: 1 },
      { width: 1000, height: 800 },
      { width: 200, height: 100 },
    );
    expect(pos).toEqual({ x: 400, y: 350 });
  });
});

describe('staggerPosition', () => {
  it('returns the base point when nothing is nearby', () => {
    expect(staggerPosition({ x: 10, y: 10 }, [])).toEqual({ x: 10, y: 10 });
  });

  it('offsets diagonally when the base point is already occupied', () => {
    const next = staggerPosition({ x: 10, y: 10 }, [{ x: 10, y: 10 }]);
    expect(next).toEqual({ x: 38, y: 38 });
  });

  it('keeps stepping until the slot is free', () => {
    const occupied = [
      { x: 10, y: 10 },
      { x: 38, y: 38 },
    ];
    expect(staggerPosition({ x: 10, y: 10 }, occupied)).toEqual({ x: 66, y: 66 });
  });
});

describe('borderPoint', () => {
  const block: Block = {
    id: 'a',
    type: 'text',
    position: { x: 0, y: 0 },
    size: { width: 100, height: 50 },
    content: '',
    meta: {},
    createdAt: 0,
    updatedAt: 0,
  };

  it('meets the right edge when the target is to the right', () => {
    const p = borderPoint(block, { x: 200, y: 25 });
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(25);
  });
});
