import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import {
  buildCanvasFile, defaultFilename, downloadText, MAX_IMPORT_BYTES, parseCanvasObject, parseJson,
  remapForMerge, serializeFile, type CanvasFile,
} from './canvasFile';

type Store = typeof useCanvasStore;

export function exportCanvas(opts: { selectionOnly?: boolean; store?: Store; download?: boolean; name?: string } = {}) {
  const s = (opts.store ?? useCanvasStore).getState();
  const selection = opts.selectionOnly ? s.selectedBlockIds : undefined;
  if (opts.selectionOnly && !selection?.length) return { ok: false as const, error: 'Nothing selected to export' };
  const file = buildCanvasFile(s, { selection, name: opts.name });
  const filename = defaultFilename(s.book.title || opts.name, opts.selectionOnly ? 'selection' : '');
  if (opts.download !== false) downloadText(serializeFile(file), filename);
  return { ok: true as const, file, filename };
}

/** Restore exactly: blocks, order, connections, viewport and agent state. Undoable (except viewport). */
export function applyReplace(file: CanvasFile, store: Store = useCanvasStore) {
  const s = store.getState();
  s.pushSnapshot('Import (replace)');
  const undoStack = store.getState().undoStack;
  s.resetCanvas();
  store.getState().hydrate({
    blocks: structuredClone(file.canvas.blocks),
    blockOrder: [...file.canvas.blockOrder],
    connections: structuredClone(file.canvas.connections),
    viewport: { ...file.canvas.viewport },
    book: structuredClone(file.agent.book),
    selectedBlockIds: [],
    selectedConnectionId: null,
  });
  store.setState({ undoStack });
}

/**
 * Add the file's content next to the existing content with fresh ids. Internal
 * edges are kept; agent/book state is adopted only if the current canvas has none.
 */
export function applyMerge(file: CanvasFile, store: Store = useCanvasStore) {
  const s = store.getState();
  s.pushSnapshot('Import (merge)');
  const r = remapForMerge(file.canvas, file.agent.book, Object.values(s.blocks));
  const adoptBook = !s.book.rootId && !s.book.title && !s.book.currentChapterId;
  store.setState((st) => ({
    blocks: { ...st.blocks, ...r.blocks },
    blockOrder: [...st.blockOrder, ...r.blockOrder],
    connections: [...st.connections, ...r.connections],
    book: adoptBook ? { ...r.book } : st.book,
    selectedBlockIds: r.blockOrder,
    selectedConnectionId: null,
  }));
  return { ids: r.blockOrder, adoptedBook: adoptBook, offset: r.offset };
}

export async function readImportFile(file: File): Promise<{ ok: true; raw: Record<string, unknown> } | { ok: false; error: string }> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: `file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB` };
  const j = parseJson(await file.text());
  return j.ok ? { ok: true, raw: j.value } : j;
}

/** Entry for the toolbar picker and drag-and-drop: validate, then ask Replace/Merge. */
export async function beginImport(file: File) {
  const ui = useUIStore.getState();
  const read = await readImportFile(file);
  if (!read.ok) { ui.toast(`Import failed: ${read.error}`, 'error', 6000); return; }
  const parsed = parseCanvasObject(read.raw);
  if (!parsed.ok) { ui.toast(`Import failed: ${parsed.error}`, 'error', 6000); return; }
  ui.setPendingImport({ kind: 'canvas', file: parsed.file, filename: file.name });
}
