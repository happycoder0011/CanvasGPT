import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/stores/canvas.store';
import { resetWorkspaceForTests, SAVE_DEBOUNCE_MS, setWorkspaceKV, useWorkspaceStore } from '@/stores/workspace.store';
import { CANVAS_PERSIST_KEY, CANVAS_STATE_TTL_MS } from '@/lib/persistence';
import { canvasKey, loadWorkspace, memoryKV, pruneExpired, WORKSPACE_KEY } from './storage';
import { childrenOf, createNode, emptyIndex, moveNode, pathOf, removeNode, renameNode, TreeError, validateTree } from './tree';
import { buildWorkspaceFile, parseWorkspaceObject, planWorkspaceImport } from '@/lib/io/workspaceFile';
import { serializeFile } from '@/lib/io/canvasFile';

const C = () => useCanvasStore.getState();
const W = () => useWorkspaceStore.getState();

describe('tree operations', () => {
  const build = () => {
    let ix = createNode(emptyIndex(), 'folder', 'Books', null, 'f1');
    ix = createNode(ix, 'folder', 'Fiction', 'f1', 'f2');
    ix = createNode(ix, 'canvas', 'Dune', 'f2', 'c1');
    ix = createNode(ix, 'canvas', 'Atomic Habits', 'f1', 'c2');
    ix = createNode(ix, 'canvas', 'Scratch', null, 'c3');
    return ix;
  };
  it('creates nested nodes, sorts folders first, and de-duplicates names', () => {
    let ix = build();
    expect(childrenOf(ix, 'f1').map((n) => n.name)).toEqual(['Fiction', 'Atomic Habits']);
    ix = createNode(ix, 'canvas', 'Scratch', null, 'c4');
    expect(ix.nodes.c4!.name).toBe('Scratch 2');
    expect(pathOf(ix, 'c1')).toEqual(['Books', 'Fiction', 'Dune']);
    expect(() => createNode(ix, 'canvas', 'x', 'c1', 'c9')).toThrow(TreeError);
  });
  it('renames and rejects empty names', () => {
    const ix = renameNode(build(), 'c3', '  Notes  ');
    expect(ix.nodes.c3!.name).toBe('Notes');
    expect(() => renameNode(ix, 'c3', '  ')).toThrow(TreeError);
  });
  it('moves into folders and prevents cycles', () => {
    let ix = moveNode(build(), 'c3', 'f2');
    expect(ix.nodes.c3!.parentId).toBe('f2');
    expect(() => moveNode(ix, 'f1', 'f2')).toThrow(/itself/);
    expect(() => moveNode(ix, 'c2', 'c1')).toThrow(TreeError);
    ix = moveNode(ix, 'f2', null);
    expect(validateTree(ix.nodes)).toBeNull();
  });
  it('removes recursively and reports canvases to delete', () => {
    const r = removeNode(build(), 'f1');
    expect(r.removedCanvasIds.sort()).toEqual(['c1', 'c2']);
    expect(Object.keys(r.index.nodes)).toEqual(['c3']);
  });
});

describe('storage migration from single canvas', () => {
  it('moves the legacy save into "My Canvas" without losing data and deletes the old key after', async () => {
    const legacy = {
      version: 1, lastActive: 1_700_000_000_000, viewport: { x: 5, y: 6, zoom: 1.5 },
      blocks: { b1: { id: 'b1', type: 'text', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, content: 'hello', meta: {}, createdAt: 0, updatedAt: 0 } },
      blockOrder: ['b1'], connections: [], selectedBlockIds: [], selectedConnectionId: null,
    };
    const kv = memoryKV({ [CANVAS_PERSIST_KEY]: legacy });
    const r = await loadWorkspace(kv, 1_700_000_100_000, () => 'cv1');
    expect(r.migrated).toBe(true);
    expect(r.index.nodes.cv1).toMatchObject({ name: 'My Canvas', type: 'canvas', lastActive: legacy.lastActive });
    expect(kv.data.get(canvasKey('cv1'))).toEqual(legacy);
    expect(kv.data.has(CANVAS_PERSIST_KEY)).toBe(false);
    expect(kv.data.get(WORKSPACE_KEY)).toMatchObject({ lastOpenedId: 'cv1' });
    // Second load is a no-op.
    const again = await loadWorkspace(kv);
    expect(again.migrated).toBe(false);
    expect(Object.keys(again.index.nodes)).toEqual(['cv1']);
  });
  it('starts fresh with an empty "My Canvas" when there is nothing to migrate', async () => {
    const r = await loadWorkspace(memoryKV(), Date.now(), () => 'x');
    expect(r).toMatchObject({ migrated: false, fresh: true });
  });
  it('prunes expired canvases but never the one being opened', async () => {
    const now = 10 * CANVAS_STATE_TTL_MS;
    let ix = createNode(emptyIndex(), 'canvas', 'Old', null, 'a', now - CANVAS_STATE_TTL_MS - 1);
    ix = createNode(ix, 'canvas', 'Old but open', null, 'b', now - CANVAS_STATE_TTL_MS - 1);
    ix = createNode(ix, 'canvas', 'Recent', null, 'c', now - 1000);
    const kv = memoryKV({ [canvasKey('a')]: {}, [canvasKey('b')]: {} });
    const r = await pruneExpired(kv, ix, 'b', now);
    expect(r.removed).toEqual(['Old']);
    expect(Object.keys(r.index.nodes).sort()).toEqual(['b', 'c']);
    expect(kv.data.has(canvasKey('a'))).toBe(false);
  });
});

describe('workspace store', () => {
  let kv: ReturnType<typeof memoryKV>;
  beforeEach(async () => {
    resetWorkspaceForTests();
    C().resetCanvas();
    kv = memoryKV();
    setWorkspaceKV(kv);
    await W().init();
  });
  afterEach(() => resetWorkspaceForTests());

  it('switching canvases does not leak blocks, connections, book or undo state', async () => {
    const a = W().activeId!;
    const a1 = C().addBlock('text', { x: 0, y: 0 }, 'only in A');
    const a2 = C().addBlock('text', { x: 400, y: 0 }, 'A2');
    C().addConnection(a1, a2);
    C().setBook({ title: 'Book A' });
    C().pushSnapshot('a');
    const folder = await W().createFolder(null, 'Reading');
    const b = await W().createCanvas(folder, 'B');
    expect(W().activeId).toBe(b);
    expect(Object.keys(C().blocks)).toHaveLength(0);
    expect(C().connections).toHaveLength(0);
    expect(C().book.title).toBeUndefined();
    expect(C().undoStack).toHaveLength(0);
    C().addBlock('code', { x: 0, y: 0 }, 'only in B');
    await W().openCanvas(a);
    expect(Object.values(C().blocks).map((x) => x.content).sort()).toEqual(['A2', 'only in A']);
    expect(C().connections).toHaveLength(1);
    expect(C().book.title).toBe('Book A');
    await W().openCanvas(b);
    expect(Object.values(C().blocks).map((x) => x.content)).toEqual(['only in B']);
    // Reload from storage: both intact.
    resetWorkspaceForTests();
    C().resetCanvas();
    await W().init();
    expect(W().activeId).toBe(b);
    expect(Object.values(C().blocks).map((x) => x.content)).toEqual(['only in B']);
    await W().openCanvas(a);
    expect(Object.keys(C().blocks)).toHaveLength(2);
  });

  it('opening a canvas does not refresh lastActive; editing does', async () => {
    const a = W().activeId!;
    const b = await W().createCanvas(null, 'B');
    const before = W().index.nodes[a]!.lastActive!;
    await new Promise((r) => setTimeout(r, 5));
    await W().openCanvas(a);
    C().setViewport({ x: 50, y: 50 });
    await W().flush();
    expect(W().index.nodes[a]!.lastActive).toBe(before);
    C().addBlock('text', { x: 0, y: 0 }, 'edit');
    await W().flush();
    expect(W().index.nodes[a]!.lastActive!).toBeGreaterThan(before);
    expect(b).toBeTruthy();
  });

  it('coalesces a burst of edits into one write; pan/zoom alone is deferred longer', async () => {
    const id = W().activeId!;
    let writes = 0;
    const set = kv.set.bind(kv);
    kv.set = async (k: string, v: unknown) => { if (k === `canvas:${id}`) writes++; return set(k, v); };
    const block = C().addBlock('text', { x: 0, y: 0 }, 'x');
    for (let i = 0; i < 60; i++) C().moveBlock(block, { x: i, y: i });
    await new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 300));
    expect(writes).toBe(1);
    expect((kv.data.get(`canvas:${id}`) as { blocks: Record<string, { position: { x: number } }> }).blocks[block]!.position.x).toBe(59);
    for (let i = 0; i < 30; i++) C().setViewport({ x: i, y: i });
    await new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 300));
    expect(writes).toBe(1); // view-only change: still waiting
    await W().flush();
    expect(writes).toBe(2);
  });

  it('deleting the open canvas opens another one', async () => {
    const a = W().activeId!;
    const b = await W().createCanvas(null, 'B');
    await W().remove(b);
    expect(W().activeId).toBe(a);
    expect(kv.data.has(canvasKey(b))).toBe(false);
    await W().remove(a);
    expect(W().activeId).toBeTruthy();
    expect(Object.values(W().index.nodes).filter((n) => n.type === 'canvas')).toHaveLength(1);
  });

  it('workspace export → import round-trip recreates the tree with new ids and identical canvases', async () => {
    const a = W().activeId!;
    C().addBlock('text', { x: 0, y: 0 }, 'alpha');
    const f = await W().createFolder(null, 'Books');
    const sub = await W().createFolder(f, 'Fiction');
    const b = await W().createCanvas(sub, 'Dune');
    const x = C().addBlock('note', { x: 0, y: 0 }, 'spice');
    const y = C().addBlock('note', { x: 300, y: 0 }, 'worms');
    C().addConnection(x, y, { relation: 'causes' });
    C().setBook({ title: 'Dune', author: 'Herbert' });
    await W().flush();
    const file = await buildWorkspaceFile(W().index, null, async (id) => (kv.data.get(canvasKey(id)) as never) ?? null);
    const parsed = parseWorkspaceObject(JSON.parse(serializeFile(file)));
    expect(parsed.ok).toBe(true);
    const plan = planWorkspaceImport(W().index, (parsed as { file: typeof file }).file, null, Date.now());
    const oldIds = new Set(Object.keys(W().index.nodes));
    const added = Object.keys(plan.index.nodes).filter((id) => !oldIds.has(id));
    expect(added).toHaveLength(5); // root folder + Books + Fiction + 2 canvases
    expect(plan.records).toHaveLength(2);
    const newDune = plan.records.find((r) => r.record.book?.title === 'Dune')!;
    expect(pathOf(plan.index, newDune.id)).toEqual(['Workspace', 'Books', 'Fiction', 'Dune']);
    const orig = kv.data.get(canvasKey(b)) as { blocks: unknown; connections: unknown };
    expect(newDune.record.blocks).toEqual(orig.blocks);
    expect(newDune.record.connections).toEqual(orig.connections);
    expect(a).toBeTruthy();
  });

  it('rejects malformed workspace files', () => {
    const base = { format: 'canvasgpt-workspace', schemaVersion: 1, exportedAt: '', appVersion: '', name: 'W', canvases: {} };
    expect(parseWorkspaceObject({ ...base, tree: { nodes: [{ id: 'a', type: 'canvas', name: 'A', parentId: null }] } }).ok).toBe(false);
    expect(parseWorkspaceObject({ ...base, tree: { nodes: [{ id: 'a', type: 'folder', name: 'A', parentId: 'b' }, { id: 'b', type: 'folder', name: 'B', parentId: 'a' }] } }).ok).toBe(false);
    expect(parseWorkspaceObject({ ...base, schemaVersion: 7, tree: { nodes: [] } })).toMatchObject({ ok: false, error: expect.stringMatching(/newer/) });
  });
});
