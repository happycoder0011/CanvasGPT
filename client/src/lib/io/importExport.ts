import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { getWorkspaceKV, useWorkspaceStore } from '@/stores/workspace.store';
import { loadCanvasRecord, saveCanvasRecord, saveIndex } from '@/lib/workspace/storage';
import { buildWorkspaceFile, parseWorkspaceObject, planWorkspaceImport, type WorkspaceFile } from './workspaceFile';
import { WORKSPACE_FORMAT } from './canvasFile';
import {
  buildCanvasFile, defaultFilename, downloadText, MAX_IMPORT_BYTES, parseCanvasObject, parseJson,
  remapForMerge, serializeFile, type CanvasFile,
} from './canvasFile';

type Store = typeof useCanvasStore;

export function exportCanvas(opts: { selectionOnly?: boolean; store?: Store; download?: boolean; name?: string } = {}) {
  const s = (opts.store ?? useCanvasStore).getState();
  const ws = useWorkspaceStore.getState();
  opts = { ...opts, name: opts.name ?? (ws.activeId ? ws.index.nodes[ws.activeId]?.name : undefined) };
  const selection = opts.selectionOnly ? s.selectedBlockIds : undefined;
  if (opts.selectionOnly && !selection?.length) return { ok: false as const, error: 'Nothing selected to export' };
  const file = buildCanvasFile(s, { selection, name: opts.name });
  const filename = defaultFilename(s.book.title || opts.name, opts.selectionOnly ? 'selection' : '');
  if (opts.download !== false) {
    downloadText(serializeFile(file), filename);
    // Exporting the whole canvas satisfies the retention warning for this session.
    if (!opts.selectionOnly && ws.activeId) {
      useUIStore.getState().dismissRetention(ws.activeId);
    }
  }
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
  if (read.raw.format === WORKSPACE_FORMAT) {
    const pw = parseWorkspaceObject(read.raw);
    if (!pw.ok) { ui.toast(`Import failed: ${pw.error}`, 'error', 6000); return; }
    ui.setPendingImport({ kind: 'workspace', file: pw.file, filename: file.name });
    return;
  }
  const parsed = parseCanvasObject(read.raw);
  if (!parsed.ok) { ui.toast(`Import failed: ${parsed.error}`, 'error', 6000); return; }
  ui.setPendingImport({ kind: 'canvas', file: parsed.file, filename: file.name });
}

/** Import a single-canvas file as a brand-new canvas next to the open one. */
export async function importAsNewCanvas(file: CanvasFile) {
  const ws = useWorkspaceStore.getState();
  const parent = ws.activeId ? ws.index.nodes[ws.activeId]?.parentId ?? null : null;
  const name = file.name || file.agent.book.title || 'Imported canvas';
  return ws.createCanvas(parent, name, {
    data: {
      blocks: file.canvas.blocks, blockOrder: file.canvas.blockOrder, connections: file.canvas.connections,
      viewport: file.canvas.viewport, book: file.agent.book, lastActive: Date.now(),
    },
  });
}

/** Recreate a folder/workspace export under a new top-level folder; returns that folder id. */
export async function importWorkspace(file: WorkspaceFile) {
  const ws = useWorkspaceStore.getState();
  await ws.flush();
  const kv = getWorkspaceKV();
  const plan = planWorkspaceImport(useWorkspaceStore.getState().index, file, null);
  for (const r of plan.records) await saveCanvasRecord(kv, r.id, r.record);
  useWorkspaceStore.setState({ index: plan.index });
  await saveIndex(kv, plan.index);
  return plan;
}

/** Export a folder (or the whole workspace when folderId is null) as one file. */
export async function exportWorkspace(folderId: string | null, opts: { download?: boolean } = {}) {
  const ws = useWorkspaceStore.getState();
  await ws.flush();
  const kv = getWorkspaceKV();
  const file = await buildWorkspaceFile(useWorkspaceStore.getState().index, folderId, (id) => loadCanvasRecord(kv, id));
  const filename = defaultFilename(folderId ? file.name : 'workspace', '');
  if (opts.download !== false) downloadText(serializeFile(file), filename);
  return { file, filename };
}
