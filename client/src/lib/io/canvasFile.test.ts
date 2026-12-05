import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/stores/canvas.store';
import {
  buildCanvasFile, CANVAS_MIGRATIONS, defaultFilename, migrate, parseCanvasFile, serializeFile, type CanvasFile,
} from './canvasFile';
import { applyMerge, applyReplace } from './importExport';

const S = () => useCanvasStore.getState();
const snapshot = () => {
  const s = S();
  return structuredClone({ blocks: s.blocks, blockOrder: s.blockOrder, connections: s.connections, viewport: s.viewport, book: s.book });
};

function buildDemo() {
  const s = S();
  const root = s.addBlock('text', { x: 0, y: 0 }, '# Atomic Habits', { meta: { kind: 'book', title: 'Atomic Habits' } });
  const ch = s.addBlock('text', { x: 400, y: 0 }, 'Chapter 1', { meta: { kind: 'chapter', title: 'Ch 1', order: 1 } });
  const q = s.addBlock('note', { x: 800, y: 0 }, '"Quote"', { meta: { kind: 'quote', chapterId: ch } });
  const d = s.addBlock('drawing', { x: 800, y: 300 }, 'data:image/png;base64,iVBORw0KGgo=');
  S().addConnection(root, ch, { relation: 'contains' });
  S().addConnection(ch, q, { relation: 'contains', label: 'has' });
  S().addConnection(q, d, { relation: 'relates-to' });
  S().setBook({ rootId: root, currentChapterId: ch, title: 'Atomic Habits', author: 'James Clear', notesSinceSynthesis: 2 });
  S().setViewport({ x: -120, y: 45, zoom: 0.8 });
  return { root, ch, q, d };
}

beforeEach(() => S().resetCanvas());

describe('canvas file', () => {
  it('round-trips: export → parse → Replace deep-equals the original', () => {
    buildDemo();
    const before = snapshot();
    const text = serializeFile(buildCanvasFile(S()));
    S().resetCanvas();
    S().addBlock('code', { x: 5, y: 5 }, 'other stuff');
    const parsed = parseCanvasFile(text);
    expect(parsed.ok).toBe(true);
    applyReplace((parsed as { file: CanvasFile }).file);
    expect(snapshot()).toEqual(before);
  });

  it('never includes settings or API keys', () => {
    buildDemo();
    const text = serializeFile(buildCanvasFile(S()));
    expect(text).not.toMatch(/apiKey|xaiKey|xai-|sk-ant/i);
  });

  it('exports a selection with only internal edges and a cleared book cursor when outside', () => {
    const { q, d } = buildDemo();
    const f = buildCanvasFile(S(), { selection: [q, d] });
    expect(Object.keys(f.canvas.blocks).sort()).toEqual([q, d].sort());
    expect(f.canvas.connections).toHaveLength(1);
    expect(f.agent.book.rootId).toBeNull();
    expect(f.partial).toBe(true);
  });

  it('Merge remaps all ids, keeps edges pointing correctly, offsets content, and keeps current agent state', () => {
    const ids = buildDemo();
    const file = buildCanvasFile(S());
    const beforeBook = structuredClone(S().book);
    const r = applyMerge(file);
    const s = S();
    expect(Object.keys(s.blocks)).toHaveLength(8);
    const newIds = new Set(r.ids);
    Object.values(ids).forEach((id) => expect(newIds.has(id)).toBe(false));
    expect(new Set(Object.keys(s.blocks)).size).toBe(8);
    expect(new Set(s.connections.map((c) => c.id)).size).toBe(6);
    const incoming = s.connections.filter((c) => newIds.has(c.sourceId));
    expect(incoming).toHaveLength(3);
    incoming.forEach((c) => expect(newIds.has(c.targetId)).toBe(true));
    expect(incoming.find((c) => c.label === 'has')).toBeTruthy();
    // chapterId meta reference remapped too
    const newQuote = r.ids.map((id) => s.blocks[id]!).find((b) => b.meta.kind === 'quote')!;
    expect(newIds.has(newQuote.meta.chapterId as string)).toBe(true);
    // placed to the right of existing content (no overlap)
    const maxOld = Math.max(...Object.values(ids).map((id) => s.blocks[id]!.position.x + s.blocks[id]!.size.width));
    r.ids.forEach((id) => expect(s.blocks[id]!.position.x).toBeGreaterThan(maxOld));
    expect(s.book).toEqual(beforeBook);
  });

  it('Merge into an empty canvas adopts the book state', () => {
    buildDemo();
    const file = buildCanvasFile(S());
    S().resetCanvas();
    const r = applyMerge(file);
    expect(r.adoptedBook).toBe(true);
    expect(r.ids).toContain(S().book.rootId);
  });

  it('migrates legacy v0 (raw IndexedDB snapshot) through the chain; v1 is identity', () => {
    buildDemo();
    const s = S();
    const legacy = { version: 1, lastActive: 1700000000000, viewport: s.viewport, blocks: s.blocks, blockOrder: s.blockOrder, connections: s.connections, selectedBlockIds: [], selectedConnectionId: null };
    const m = migrate(structuredClone(legacy) as never);
    expect(m.ok && m.from).toBe(0);
    const p = parseCanvasFile(JSON.stringify(legacy));
    expect(p.ok).toBe(true);
    const v1 = buildCanvasFile(S());
    const id = migrate(structuredClone(v1) as never);
    expect(id.ok && id.value).toEqual(v1);
    // A future step is picked up by the chain.
    const chain = migrate({ schemaVersion: 1, x: 1 }, { ...CANVAS_MIGRATIONS, 1: (f) => ({ ...f, schemaVersion: 2, y: 2 }) }, 2);
    expect(chain.ok && chain.value).toMatchObject({ schemaVersion: 2, x: 1, y: 2 });
  });

  it('rejects invalid files with a clear error', () => {
    buildDemo();
    const good = buildCanvasFile(S());
    const cases: [string, string | RegExp][] = [
      ['nope', /JSON/],
      ['[]', /not a CanvasGPT/],
      [JSON.stringify({ ...good, format: 'excalidraw' }), /format/],
      [JSON.stringify({ ...good, schemaVersion: 99 }), /newer/],
      [JSON.stringify({ ...good, schemaVersion: undefined }), /schemaVersion/],
      [JSON.stringify({ ...good, canvas: { ...good.canvas, viewport: { x: 0, y: 0, zoom: -1 } } }), /zoom/],
      [JSON.stringify({ ...good, canvas: { ...good.canvas, connections: [{ id: 'c', sourceId: 'x', targetId: 'y' }] } }), /missing block/],
    ];
    for (const [text, err] of cases) {
      const r = parseCanvasFile(text);
      expect(r.ok, text.slice(0, 40)).toBe(false);
      expect((r as { error: string }).error).toMatch(err);
    }
  });

  it('builds filenames from the book title and date', () => {
    const d = new Date(2026, 11, 5);
    expect(defaultFilename('Atomic Habits: Tiny Changes', '', d)).toBe('atomic-habits-tiny-changes-2026-12-05.canvasgpt.json');
    expect(defaultFilename(undefined, 'selection', d)).toBe('canvas-selection-2026-12-05.canvasgpt.json');
  });
});

describe('collapsed field', () => {
  it('round-trips collapsed: true and treats a missing field as expanded', () => {
    const id = S().addBlock('text', { x: 10, y: 20 }, 'First line\nMore', { size: { width: 240, height: 160 } });
    S().toggleCollapsed(id, { undoable: false });
    expect(S().blocks[id]!.collapsed).toBe(true);
    const text = serializeFile(buildCanvasFile(S()));
    expect(text).toMatch(/"collapsed": true/);
    S().resetCanvas();
    const parsed = parseCanvasFile(text);
    expect(parsed.ok).toBe(true);
    applyReplace((parsed as { file: CanvasFile }).file);
    const b = Object.values(S().blocks)[0]!;
    expect(b.collapsed).toBe(true);
    expect(b.size).toEqual({ width: 240, height: 160 });
    expect(b.position).toEqual({ x: 10, y: 20 });

    // A file written before this field still imports, and the block is expanded.
    const legacy = JSON.parse(text);
    const bid = Object.keys(legacy.canvas.blocks)[0]!;
    delete legacy.canvas.blocks[bid].collapsed;
    S().resetCanvas();
    const again = parseCanvasFile(JSON.stringify(legacy));
    expect(again.ok).toBe(true);
    applyReplace((again as { file: CanvasFile }).file);
    expect(Object.values(S().blocks)[0]!.collapsed).toBeFalsy();
    expect(Object.values(S().blocks)[0]!.size).toEqual({ width: 240, height: 160 });
  });
});
