import { describe, expect, it, beforeEach } from 'vitest';
import { buildForest, GAP_MAIN, layoutForest, overlaps, placeChild } from './layout';
import { COLLAPSED_HEIGHT, visualRect } from './collapse';
import { useCanvasStore } from '@/stores/canvas.store';
import type { Block, Connection } from '@/types';

function block(id: string, x = 0, y = 0, w = 200, h = 100): Block {
  return { id, type: 'text', position: { x, y }, size: { width: w, height: h }, content: id, meta: {}, createdAt: 0, updatedAt: 0 };
}
const edge = (s: string, t: string, relation?: Connection['relation']): Connection => ({ id: `${s}-${t}`, sourceId: s, targetId: t, relation });
const rect = (b: Block, p = b.position) => visualRect({ ...b, position: p });

describe('placeChild', () => {
  it('puts the first right-side child level with the source, to its right', () => {
    const src = block('s', 100, 100);
    const p = placeChild(src, 'right', [], { width: 200, height: 100 });
    expect(p.x).toBeGreaterThan(src.position.x + src.size.width);
    expect(p.y).toBe(100);
  });

  it('fans siblings out below each other without overlapping', () => {
    const src = block('s', 0, 0);
    const kids: Block[] = [];
    for (let i = 0; i < 4; i++) {
      const p = placeChild(src, 'right', kids, { width: 200, height: 100 });
      kids.push(block(`k${i}`, p.x, p.y));
    }
    for (let i = 0; i < kids.length; i++)
      for (let j = i + 1; j < kids.length; j++)
        expect(overlaps(rect(kids[i]!), rect(kids[j]!), 0)).toBe(false);
    expect(new Set(kids.map((k) => k.position.x)).size).toBe(1);
  });

  it('bottom children go below and spread to the right', () => {
    const src = block('s', 0, 0);
    const a = placeChild(src, 'bottom', [], { width: 200, height: 100 });
    const b = placeChild(src, 'bottom', [block('a', a.x, a.y)], { width: 200, height: 100 });
    expect(a.y).toBeGreaterThan(100);
    expect(b.y).toBe(a.y);
    expect(b.x).toBeGreaterThan(a.x + 200);
  });

  it('dodges unrelated blocks in the way', () => {
    const src = block('s', 0, 0);
    const wall = block('w', 290, 0, 200, 300);
    const p = placeChild(src, 'right', [], { width: 200, height: 100 }, [wall]);
    expect(overlaps({ ...p, width: 200, height: 100 }, rect(wall), 0)).toBe(false);
  });
});

describe('buildForest', () => {
  it('prefers contains edges for the tree and ignores cycles', () => {
    const f = buildForest(['a', 'b', 'c'], [edge('c', 'b', 'relates-to'), edge('a', 'b', 'contains'), edge('b', 'a'), edge('a', 'c', 'contains')]);
    expect(f.parent.get('b')).toBe('a');
    expect(f.parent.get('c')).toBe('a');
    expect(f.roots).toEqual(['a']);
  });
});

describe('layoutForest', () => {
  it('lays a tree out left-to-right by depth with no overlaps, anchored at the root', () => {
    const blocks: Record<string, Block> = {
      root: block('root', 50, 60), c1: block('c1', 900, 900), c2: block('c2', 0, 0),
      g1: block('g1'), g2: block('g2'), g3: block('g3'), lone: block('lone', 5, 5),
    };
    const conns = [edge('root', 'c1', 'contains'), edge('root', 'c2', 'contains'), edge('c1', 'g1', 'contains'),
      edge('c1', 'g2', 'contains'), edge('c2', 'g3', 'contains'), edge('g1', 'g3', 'relates-to')];
    const pos = layoutForest(blocks, conns, 'LR');
    expect(pos.lone).toBeUndefined();
    expect(pos.root!.x).toBe(50);
    expect(pos.c1!.x).toBe(pos.c2!.x);
    expect(pos.g1!.x).toBeGreaterThan(pos.c1!.x);
    const ids = Object.keys(pos);
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        expect(overlaps(rect(blocks[ids[i]!]!, pos[ids[i]!]), rect(blocks[ids[j]!]!, pos[ids[j]!]), 0)).toBe(false);
    // parent centred on its children (cross axis)
    const mid = (pos.g1!.y + pos.g2!.y) / 2;
    expect(pos.c1!.y).toBeCloseTo(mid);
  });

  it('supports top-to-bottom', () => {
    const blocks = { a: block('a'), b: block('b'), c: block('c') };
    const pos = layoutForest(blocks, [edge('a', 'b'), edge('a', 'c')], 'TB');
    expect(pos.b!.y).toBeGreaterThan(pos.a!.y);
    expect(pos.b!.y).toBe(pos.c!.y);
  });
});

describe('store: + handle children', () => {
  beforeEach(() => useCanvasStore.getState().resetCanvas());

  it('creates a linked child of the chosen kind in front of the side', () => {
    const s = useCanvasStore.getState();
    const src = s.addBlock('text', { x: 0, y: 0 });
    const id = s.addChildBlock(src, 'right', 'note')!;
    const st = useCanvasStore.getState();
    expect(st.blocks[id]!.type).toBe('note');
    expect(st.blocks[id]!.position.x).toBeGreaterThan(320);
    expect(st.connections).toEqual([expect.objectContaining({ sourceId: src, targetId: id })]);
  });

  it('note kinds under a chapter get kind meta and a contains edge', () => {
    const s = useCanvasStore.getState();
    const ch = s.addBlock('text', { x: 0, y: 0 }, 'Ch 1', { meta: { kind: 'chapter' } });
    const q = s.addChildBlock(ch, 'right', 'quote')!;
    const q2 = s.addChildBlock(ch, 'right', 'idea')!;
    const st = useCanvasStore.getState();
    expect(st.blocks[q]!.meta.kind).toBe('quote');
    expect(st.blocks[q]!.meta.chapterId).toBe(ch);
    expect(st.connections.every((c) => c.relation === 'contains')).toBe(true);
    expect(st.blocks[q2]!.position.y).toBeGreaterThan(st.blocks[q]!.position.y);
  });

  it('autoLayout moves connected blocks only', () => {
    const s = useCanvasStore.getState();
    const a = s.addBlock('text', { x: 0, y: 0 });
    const b = s.addBlock('text', { x: 0, y: 0 });
    const lone = s.addBlock('text', { x: 777, y: 777 });
    s.addConnection(a, b);
    expect(useCanvasStore.getState().autoLayout()).toBe(2);
    const st = useCanvasStore.getState();
    expect(st.blocks[b]!.position.x).toBeGreaterThan(300);
    expect(st.blocks[lone]!.position).toEqual({ x: 777, y: 777 });
  });

  it('undo restores the last snapshot', () => {
    const s = useCanvasStore.getState();
    s.addBlock('text', { x: 0, y: 0 });
    s.pushSnapshot('agent turn');
    s.addBlock('text', { x: 10, y: 0 });
    expect(Object.keys(useCanvasStore.getState().blocks)).toHaveLength(2);
    expect(useCanvasStore.getState().undo()).toBe('agent turn');
    expect(Object.keys(useCanvasStore.getState().blocks)).toHaveLength(1);
  });
});

describe('layout uses collapsed height and does not uncollapse', () => {
  it('placeChild below a collapsed source sits under the strip, not the stored height', () => {
    const src = { ...block('s', 0, 0, 200, 200), collapsed: true };
    const p = placeChild(src, 'bottom', [], { width: 200, height: 100 });
    expect(p.y).toBe(COLLAPSED_HEIGHT + GAP_MAIN);
    expect(src.collapsed).toBe(true);
    expect(src.size.height).toBe(200);
  });

  it('layoutForest packs a collapsed node using the strip height', () => {
    const blocks = {
      a: { ...block('a', 0, 0, 200, 200), collapsed: true },
      b: block('b', 0, 300, 200, 100),
    };
    const pos = layoutForest(blocks, [edge('a', 'b', 'contains')], 'TB');
    expect(pos.a).toBeTruthy();
    expect(pos.b).toBeTruthy();
    // b starts after a's visual height + gap, not after 200
    expect(pos.b!.y).toBe(pos.a!.y + COLLAPSED_HEIGHT + GAP_MAIN);
    expect(blocks.a.collapsed).toBe(true);
    expect(blocks.a.size.height).toBe(200);
  });
});
