import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_SIZES, useCanvasStore } from './canvas.store';

describe('canvas store', () => {
  beforeEach(() => {
    useCanvasStore.getState().resetCanvas();
  });

  it('adds a block at the viewport centre, accounting for pan, zoom and size', () => {
    useCanvasStore.getState().setViewport({ x: 100, y: 50, zoom: 2 });
    const id = useCanvasStore.getState().addBlockAtViewportCenter(
      'text',
      'hello',
      { width: 800, height: 600 },
    );
    const block = useCanvasStore.getState().blocks[id]!;
    const size = DEFAULT_BLOCK_SIZES.text;
    // centre is (150, 125); block origin is centre minus half size
    expect(block.position).toEqual({
      x: 150 - size.width / 2,
      y: 125 - size.height / 2,
    });
    expect(block.content).toBe('hello');
    expect(useCanvasStore.getState().selectedBlockIds).toEqual([id]);
  });

  it('staggers repeated adds so they do not stack on the same origin', () => {
    const screen = { width: 800, height: 600 };
    const a = useCanvasStore.getState().addBlockAtViewportCenter('text', 'a', screen);
    const b = useCanvasStore.getState().addBlockAtViewportCenter('text', 'b', screen);
    const pa = useCanvasStore.getState().blocks[a]!.position;
    const pb = useCanvasStore.getState().blocks[b]!.position;
    expect(pb).not.toEqual(pa);
    expect(pb.x).toBe(pa.x + 28);
    expect(pb.y).toBe(pa.y + 28);
  });

  it('creates a connection between two blocks and follows deletions', () => {
    const a = useCanvasStore.getState().addBlock('text', { x: 0, y: 0 });
    const b = useCanvasStore.getState().addBlock('code', { x: 200, y: 0 });
    const id = useCanvasStore.getState().addConnection(a, b);
    expect(id).toBeTruthy();
    expect(useCanvasStore.getState().connections).toHaveLength(1);
    expect(useCanvasStore.getState().addConnection(b, a)).toBeNull();
    useCanvasStore.getState().removeBlock(a);
    expect(useCanvasStore.getState().connections).toHaveLength(0);
  });

  it('picks source then target in connect mode', () => {
    const a = useCanvasStore.getState().addBlock('text', { x: 0, y: 0 });
    const b = useCanvasStore.getState().addBlock('code', { x: 200, y: 0 });
    useCanvasStore.getState().setActiveTool('connect');
    useCanvasStore.getState().handleConnectPick(a);
    expect(useCanvasStore.getState().connectSourceId).toBe(a);
    useCanvasStore.getState().handleConnectPick(b);
    expect(useCanvasStore.getState().connections).toHaveLength(1);
    expect(useCanvasStore.getState().activeTool).toBe('select');
  });
});

describe('deleteBlock (× badge, keyboard and agent share this)', () => {
  beforeEach(() => useCanvasStore.getState().resetCanvas());

  it('removes the block and every connected edge, and is undoable', () => {
    const s = useCanvasStore.getState();
    const a = s.addBlock('text', { x: 0, y: 0 });
    const b = s.addBlock('note', { x: 400, y: 0 });
    const c = s.addBlock('code', { x: 800, y: 0 });
    s.addConnection(a, b);
    s.addConnection(b, c);
    expect(useCanvasStore.getState().deleteBlock(b)).toBe(true);
    let st = useCanvasStore.getState();
    expect(st.blocks[b]).toBeUndefined();
    expect(st.connections).toHaveLength(0);
    expect(st.undo()).toMatch(/Delete/);
    st = useCanvasStore.getState();
    expect(st.blocks[b]).toBeDefined();
    expect(st.connections).toHaveLength(2);
  });

  it('returns false for unknown ids and pushes no snapshot', () => {
    expect(useCanvasStore.getState().deleteBlock('nope')).toBe(false);
    expect(useCanvasStore.getState().undoStack).toHaveLength(0);
  });
});

describe('undo and redo', () => {
  beforeEach(() => useCanvasStore.getState().resetCanvas());

  it('restores with redo and clears redo on a new edit', () => {
    const s = useCanvasStore.getState();
    const id = s.addBlockAtViewportCenter('text', 'hello', { width: 800, height: 600 });
    expect(useCanvasStore.getState().undoLabel()).toMatch(/Add text/);
    expect(useCanvasStore.getState().redoLabel()).toBeNull();
    expect(useCanvasStore.getState().undo()).toMatch(/Add text/);
    expect(useCanvasStore.getState().blocks[id]).toBeUndefined();
    expect(useCanvasStore.getState().redoLabel()).toMatch(/Add text/);
    expect(useCanvasStore.getState().redo()).toMatch(/Add text/);
    expect(useCanvasStore.getState().blocks[id]?.content).toBe('hello');
    useCanvasStore.getState().pushSnapshot('Edit block');
    useCanvasStore.getState().updateBlock(id, { content: 'changed' });
    expect(useCanvasStore.getState().redoStack).toHaveLength(0);
    expect(useCanvasStore.getState().undo()).toBe('Edit block');
    expect(useCanvasStore.getState().blocks[id]?.content).toBe('hello');
  });

  it('makes connections undoable when requested', () => {
    const s = useCanvasStore.getState();
    const a = s.addBlock('text', { x: 0, y: 0 });
    const b = s.addBlock('code', { x: 100, y: 0 });
    expect(s.addConnection(a, b, { undoable: true })).toBeTruthy();
    expect(useCanvasStore.getState().connections).toHaveLength(1);
    expect(useCanvasStore.getState().undo()).toBe('Add connection');
    expect(useCanvasStore.getState().connections).toHaveLength(0);
  });
});

describe('resizeBlock', () => {
  beforeEach(() => useCanvasStore.getState().resetCanvas());

  it('clamps to the per-type minimum and can move the origin', () => {
    const id = useCanvasStore.getState().addBlock('note', { x: 40, y: 40 }, undefined, { size: { width: 200, height: 160 } });
    useCanvasStore.getState().resizeBlock(id, { width: 10, height: 10 }, { x: 80, y: 90 });
    const b = useCanvasStore.getState().blocks[id]!;
    expect(b.size).toEqual({ width: 140, height: 88 });
    expect(b.position).toEqual({ x: 80, y: 90 });
  });

  it('is undoable when a snapshot is pushed first', () => {
    const id = useCanvasStore.getState().addBlock('text', { x: 10, y: 20 }, undefined, { size: { width: 240, height: 160 } });
    const s = useCanvasStore.getState();
    s.pushSnapshot('Resize block');
    s.resizeBlock(id, { width: 400, height: 220 }, { x: 10, y: 20 });
    expect(useCanvasStore.getState().blocks[id]!.size).toEqual({ width: 400, height: 220 });
    expect(useCanvasStore.getState().undo()).toBe('Resize block');
    const b = useCanvasStore.getState().blocks[id]!;
    expect(b.size).toEqual({ width: 240, height: 160 });
    expect(b.position).toEqual({ x: 10, y: 20 });
  });
});

describe('toggleCollapsed', () => {
  beforeEach(() => useCanvasStore.getState().resetCanvas());

  it('collapses and expands without changing the stored size or position, and is undoable', () => {
    const id = useCanvasStore.getState().addBlock('note', { x: 40, y: 80 }, 'Hello world', { size: { width: 240, height: 180 } });
    const before = structuredClone(useCanvasStore.getState().blocks[id]!);
    expect(before.collapsed).toBeFalsy();
    expect(useCanvasStore.getState().toggleCollapsed(id)).toBe(true);
    let b = useCanvasStore.getState().blocks[id]!;
    expect(b.collapsed).toBe(true);
    expect(b.size).toEqual(before.size);
    expect(b.position).toEqual(before.position);
    expect(useCanvasStore.getState().toggleCollapsed(id)).toBe(false);
    b = useCanvasStore.getState().blocks[id]!;
    expect(b.collapsed).toBe(false);
    expect(b.size).toEqual(before.size);
    expect(useCanvasStore.getState().undo()).toMatch(/Expand/);
    expect(useCanvasStore.getState().blocks[id]!.collapsed).toBe(true);
    expect(useCanvasStore.getState().blocks[id]!.size).toEqual(before.size);
    expect(useCanvasStore.getState().undo()).toMatch(/Collapse/);
    expect(useCanvasStore.getState().blocks[id]!.collapsed).toBeFalsy();
    expect(useCanvasStore.getState().blocks[id]!.size).toEqual(before.size);
  });

  it('bringToFront reorders z-order, and is a no-op (same array) when the block is already on top', () => {
    const s = useCanvasStore.getState();
    const a = s.addBlock('text', { x: 0, y: 0 });
    const b = s.addBlock('text', { x: 10, y: 10 });
    const c = s.addBlock('text', { x: 20, y: 20 });
    const order0 = useCanvasStore.getState().blockOrder;
    useCanvasStore.getState().bringToFront(c);
    expect(useCanvasStore.getState().blockOrder).toBe(order0);
    useCanvasStore.getState().bringToFront(a);
    expect(useCanvasStore.getState().blockOrder).toEqual([b, c, a]);
    // the blocks record (and so its key order, which drives the stable DOM order) is untouched
    expect(Object.keys(useCanvasStore.getState().blocks)).toEqual([a, b, c]);
  });
});
