import { describe, expect, it } from 'vitest';
import { computeVisible, sameVisible, worldRect } from './culling';
import type { Block, Connection } from '@/types';

const mk = (id: string, x: number, y: number, w = 200, h = 100): Block => ({
  id, type: 'text', position: { x, y }, size: { width: w, height: h }, content: '', meta: {}, createdAt: 0, updatedAt: 0,
});
const view = { width: 1000, height: 800 };

describe('computeVisible', () => {
  const blocks = Object.fromEntries([
    mk('a', 100, 100), mk('b', 600, 300), mk('far', 20000, 20000), mk('left', -3000, 100), mk('c', 1200, 100),
  ].map((b) => [b.id, b]));
  const conns: Connection[] = [
    { id: 'ab', sourceId: 'a', targetId: 'b' },
    { id: 'afar', sourceId: 'a', targetId: 'far' },
    { id: 'farleft', sourceId: 'far', targetId: 'left' },
    { id: 'span', sourceId: 'left', targetId: 'c' },
  ];

  it('mounts blocks inside the viewport plus margin, in insertion order', () => {
    const v = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 1 }, view);
    expect(v.blockIds).toEqual(['a', 'b', 'c']);
  });

  it('keeps edges with a visible endpoint and edges that cross the view; drops unrelated ones', () => {
    const v = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 1 }, view);
    // 'farleft' is kept too: culling is by the edge's bounding box, which is conservative for long diagonals
    expect(v.edges.map((e) => e.id).sort()).toEqual(['ab', 'afar', 'farleft', 'span']);
  });

  it('drops edges whose bounding box misses the view entirely', () => {
    const more = { ...blocks, far2: mk('far2', 30000, 20000), far3: mk('far3', 35000, 25000) };
    const v = computeVisible(more, [...conns, { id: 'faraway', sourceId: 'far2', targetId: 'far3' }], { x: 0, y: 0, zoom: 1 }, view);
    expect(v.edges.map((e) => e.id)).not.toContain('faraway');
  });

  it('follows pan and zoom', () => {
    const panned = computeVisible(blocks, conns, { x: -19900, y: -19900, zoom: 1 }, view);
    expect(panned.blockIds).toEqual(['far']);
    // zoomed out 10x the same 1000px shows ten times the canvas area per axis
    const out = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 0.1 }, view);
    expect(out.blockIds).toEqual(['a', 'b', 'left', 'c']);
  });

  it('always includes pinned blocks (selected / dragged) however far they are', () => {
    const v = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 1 }, view, new Set(['far']));
    expect(v.blockIds).toContain('far');
    expect(v.edges.map((e) => e.id)).toContain('farleft');
  });

  it('worldRect scales with zoom', () => {
    const r = worldRect({ x: -100, y: -50, zoom: 2 }, view, 0);
    expect(r).toEqual({ x0: 50, y0: 25, x1: 550, y1: 425 });
  });

  it('sameVisible compares contents', () => {
    const a = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 1 }, view);
    const b = computeVisible(blocks, conns, { x: 0, y: 0, zoom: 1 }, view);
    expect(sameVisible(a, b)).toBe(true);
    expect(sameVisible(a, { ...b, blockIds: ['a'] })).toBe(false);
  });
});
