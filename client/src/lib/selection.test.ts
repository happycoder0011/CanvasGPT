import { describe, expect, it } from 'vitest';
import { groupBounds, marqueeHits, normalizeRect, rectsIntersect, sameIds, selectionReducer } from './selection';
import type { Block } from '@/types';

const mk = (id: string, x: number, y: number, w = 100, h = 80, collapsed = false): Block => ({
  id, type: 'text', position: { x, y }, size: { width: w, height: h }, content: '', meta: {}, createdAt: 0, updatedAt: 0, ...(collapsed ? { collapsed } : {}),
});
const blocks = Object.fromEntries([mk('a', 0, 0), mk('b', 200, 0), mk('c', 0, 200), mk('d', 200, 200, 100, 300, true)].map((b) => [b.id, b]));

describe('normalizeRect', () => {
  it('handles a marquee dragged in any direction', () => {
    expect(normalizeRect({ x: 50, y: 60 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 40 });
    expect(normalizeRect({ x: 10, y: 60 }, { x: 50, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 40 });
  });
});

describe('rectsIntersect', () => {
  const r = { x: 0, y: 0, width: 10, height: 10 };
  it('overlap counts, touching edges and gaps do not', () => {
    expect(rectsIntersect(r, { x: 9, y: 9, width: 5, height: 5 })).toBe(true);
    expect(rectsIntersect(r, { x: 10, y: 0, width: 5, height: 5 })).toBe(false);
    expect(rectsIntersect(r, { x: 20, y: 20, width: 5, height: 5 })).toBe(false);
    expect(rectsIntersect(r, { x: -5, y: -5, width: 30, height: 30 })).toBe(true); // fully containing
  });
});

describe('marqueeHits', () => {
  it('selects every block the rectangle touches, even partially', () => {
    expect(marqueeHits(blocks, { x: 90, y: 10, width: 120, height: 20 })).toEqual(['a', 'b']);
    expect(marqueeHits(blocks, { x: 40, y: 40, width: 10, height: 10 })).toEqual(['a']);
    expect(marqueeHits(blocks, { x: 500, y: 500, width: 10, height: 10 })).toEqual([]);
  });
  it('uses the visible strip of a collapsed block, not its stored height', () => {
    expect(marqueeHits(blocks, { x: 210, y: 400, width: 20, height: 20 })).toEqual([]); // below the 36px strip
    expect(marqueeHits(blocks, { x: 210, y: 210, width: 20, height: 10 })).toEqual(['d']);
  });
  it('follows the given z-order', () => {
    expect(marqueeHits(blocks, { x: -10, y: -10, width: 400, height: 400 }, ['d', 'c', 'b', 'a'])).toEqual(['d', 'c', 'b', 'a']);
  });
});

describe('selectionReducer', () => {
  it('replace / clear / selectAll', () => {
    expect(selectionReducer(['a'], { type: 'replace', ids: ['b', 'b', 'c'] })).toEqual(['b', 'c']);
    expect(selectionReducer(['a', 'b'], { type: 'clear' })).toEqual([]);
    expect(selectionReducer([], { type: 'selectAll', ids: ['a', 'b', 'c'] })).toEqual(['a', 'b', 'c']);
  });
  it('shift/cmd-click toggles one node in and out', () => {
    expect(selectionReducer(['a'], { type: 'toggle', id: 'b' })).toEqual(['a', 'b']);
    expect(selectionReducer(['a', 'b'], { type: 'toggle', id: 'a' })).toEqual(['b']);
    expect(selectionReducer([], { type: 'toggle', id: 'a' })).toEqual(['a']);
  });
  it('marquee replaces the selection, or adds to the starting selection with Shift', () => {
    expect(selectionReducer(['z'], { type: 'marquee', base: [], hits: ['a', 'b'], additive: false })).toEqual(['a', 'b']);
    expect(selectionReducer(['z', 'a'], { type: 'marquee', base: ['z'], hits: ['a', 'b'], additive: true })).toEqual(['z', 'a', 'b']);
  });
  it('shrinking a marquee drops nodes that left it (base is the selection at gesture start)', () => {
    expect(selectionReducer([], { type: 'marquee', base: ['z'], hits: ['a'], additive: true })).toEqual(['z', 'a']);
    expect(selectionReducer([], { type: 'marquee', base: ['z'], hits: [], additive: true })).toEqual(['z']);
  });
  it('add never duplicates', () => {
    expect(selectionReducer(['a'], { type: 'add', ids: ['a', 'b'] })).toEqual(['a', 'b']);
  });
  it('sameIds ignores order', () => {
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('groupBounds', () => {
  it('is the union of the visible rectangles', () => {
    expect(groupBounds(blocks, ['a', 'b'])).toEqual({ x: 0, y: 0, width: 300, height: 80 });
    expect(groupBounds(blocks, ['a', 'd'])).toEqual({ x: 0, y: 0, width: 300, height: 236 }); // collapsed d is 36 tall
    expect(groupBounds(blocks, [])).toBeNull();
    expect(groupBounds(blocks, ['nope'])).toBeNull();
  });
  it('uses in-flight positions when supplied', () => {
    expect(groupBounds(blocks, ['a'], (id) => (id === 'a' ? { x: 50, y: 70 } : undefined))).toEqual({ x: 50, y: 70, width: 100, height: 80 });
  });
});
