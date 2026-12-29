import { create } from 'zustand';
import { useCanvasStore } from '@/stores/canvas.store';
import type { PersistedCanvasState } from '@/lib/persistence';
import { generateId } from '@/lib/utils';
import {
  canvasesIn, createNode, moveNode, removeNode, renameNode, touchCanvas, type WorkspaceIndex, type WsNodeType,
} from '@/lib/workspace/tree';
import {
  deleteCanvasRecord, idbKV, loadCanvasRecord, loadWorkspace, pruneExpired, saveCanvasRecord, saveIndex, type KV,
} from '@/lib/workspace/storage';
import { deleteRemoteCanvas } from '@/lib/cloud/api';
import { assertCanCreateCanvas } from '@/lib/cloud/canvasGate';

export const SAVE_DEBOUNCE_MS = 400;
/** A viewport/selection-only change (panning, zooming, clicking) isn't worth a write right away. */
export const SAVE_VIEW_DEBOUNCE_MS = 1500;
/** Continuous edits still reach disk at least this often. */
export const SAVE_MAX_WAIT_MS = 4000;

interface WorkspaceState {
  index: WorkspaceIndex;
  activeId: string | null;
  ready: boolean;
  /** Set once for a brand-new workspace so the welcome blocks are seeded only then. */
  fresh: boolean;
  sidebarOpen: boolean;
  /** Canvas names removed by retention at startup (shown once as a toast). */
  pruned: string[];

  init: (opts?: { now?: number }) => Promise<void>;
  openCanvas: (id: string) => Promise<void>;
  createCanvas: (parentId?: string | null, name?: string, opts?: { open?: boolean; id?: string; data?: Partial<PersistedCanvasState> }) => Promise<string>;
  /** Write a remote canvas into local storage (create or overwrite). Does not switch the active canvas unless `open`. */
  applyRemoteCanvas: (opts: { id: string; title: string; data: PersistedCanvasState; open?: boolean }) => Promise<void>;
  createFolder: (parentId?: string | null, name?: string) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  move: (id: string, parentId: string | null) => Promise<void>;
  remove: (id: string) => Promise<void>;
  setSidebarOpen: (open: boolean) => void;
  flush: () => Promise<void>;
}

// ─── persistence controller (module-level: one active canvas at a time) ───
let kv: KV = idbKV;
let timer: ReturnType<typeof setTimeout> | null = null;
let idleHandle: number | null = null;
let firstPendingAt = 0;
let suspended = 0;
let unsub: (() => void) | null = null;
/** Content references at last load/save; a change means real (content) activity. */
let baseline: unknown[] = [];
let activeLastActive = 0;
let initPromise: Promise<void> | null = null;

/** Awaited before switching canvases (the agent registers "wait until idle"), so it only ever writes to the canvas it started on. */
let beforeSwitch: (() => Promise<unknown>) | null = null;
export function setBeforeSwitch(fn: (() => Promise<unknown>) | null) { beforeSwitch = fn; }

/** Tests swap the backing store. */
export function setWorkspaceKV(next: KV) { kv = next; }
export function getWorkspaceKV() { return kv; }

const contentRefs = () => {
  const s = useCanvasStore.getState();
  return [s.blocks, s.connections, s.blockOrder, s.book];
};

function snapshotRecord(lastActive: number): Omit<PersistedCanvasState, 'version'> {
  const s = useCanvasStore.getState();
  return {
    lastActive,
    viewport: s.viewport,
    blocks: s.blocks,
    blockOrder: s.blockOrder,
    connections: s.connections,
    selectedBlockIds: s.selectedBlockIds,
    selectedConnectionId: s.selectedConnectionId,
    book: s.book,
  };
}

function loadIntoStore(rec: PersistedCanvasState | null) {
  suspended++;
  try {
    const store = useCanvasStore.getState();
    store.resetCanvas();
    if (rec) useCanvasStore.getState().hydrate(rec);
    useCanvasStore.setState({ hasHydrated: true, undoStack: [], redoStack: [] });
  } finally {
    suspended--;
  }
  baseline = contentRefs();
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  async function persistNow() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (idleHandle !== null && typeof cancelIdleCallback === 'function') { cancelIdleCallback(idleHandle); idleHandle = null; }
    firstPendingAt = 0;
    const id = get().activeId;
    if (!id || !get().index.nodes[id]) return;
    const refs = contentRefs();
    const changed = refs.some((r, i) => r !== baseline[i]);
    if (changed) activeLastActive = Date.now();
    baseline = refs;
    await saveCanvasRecord(kv, id, snapshotRecord(activeLastActive));
    if (changed) {
      const index = touchCanvas(get().index, id, { lastActive: activeLastActive, updatedAt: activeLastActive });
      set({ index });
      await saveIndex(kv, index);
    }
  }

  /** Run the save when the browser is idle (never in the middle of a drag/animation frame). */
  function runWhenIdle() {
    timer = null;
    if (typeof requestIdleCallback === 'function') {
      idleHandle = requestIdleCallback(() => { idleHandle = null; void persistNow(); }, { timeout: 1500 });
    } else {
      void persistNow();
    }
  }

  /**
   * Debounced: content edits save 400 ms after the last change (at most every 4 s while editing
   * continuously); view-only changes (pan/zoom/selection) wait 1.5 s. Saves run on idle.
   */
  function schedule(contentChanged = true) {
    if (suspended || !get().activeId) return;
    const now = Date.now();
    if (!firstPendingAt) firstPendingAt = now;
    const wait = contentChanged ? SAVE_DEBOUNCE_MS : SAVE_VIEW_DEBOUNCE_MS;
    const capped = Math.max(0, Math.min(wait, firstPendingAt + SAVE_MAX_WAIT_MS - now));
    if (timer) clearTimeout(timer);
    timer = setTimeout(runWhenIdle, capped);
  }

  async function doInit(opts: { now?: number }) {
      const now = opts.now ?? Date.now();
      const loaded = await loadWorkspace(kv, now);
      let index = loaded.index;
      const firstCanvas = Object.values(index.nodes).filter((n) => n.type === 'canvas').sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))[0];
      const target = index.lastOpenedId && index.nodes[index.lastOpenedId]?.type === 'canvas' ? index.lastOpenedId : firstCanvas?.id ?? null;
      const pr = await pruneExpired(kv, index, target, now);
      index = pr.index;
      let activeId = target;
      if (!activeId) {
        activeId = generateId();
        index = createNode(index, 'canvas', 'My Canvas', null, activeId, now);
      }
      index = { ...index, lastOpenedId: activeId };
      await saveIndex(kv, index);
      const rec = await loadCanvasRecord(kv, activeId);
      activeLastActive = rec?.lastActive ?? index.nodes[activeId]!.lastActive ?? now;
      loadIntoStore(rec);
      set({ index, activeId, ready: true, fresh: loaded.fresh, pruned: pr.removed });
      unsub?.();
      unsub = useCanvasStore.subscribe((st, prev) => {
        const content = st.blocks !== prev.blocks || st.connections !== prev.connections
          || st.blockOrder !== prev.blockOrder || st.book !== prev.book;
        const view = st.viewport !== prev.viewport || st.selectedBlockIds !== prev.selectedBlockIds
          || st.selectedConnectionId !== prev.selectedConnectionId;
        if (content) schedule(true);
        else if (view) schedule(false);
      });
  }

  async function commitIndex(index: WorkspaceIndex) {
    set({ index });
    await saveIndex(kv, index);
  }

  return {
    index: { version: 1, nodes: {}, lastOpenedId: null },
    activeId: null,
    ready: false,
    fresh: false,
    sidebarOpen: false,
    pruned: [],

    init: (opts = {}) => {
      // Idempotent: React StrictMode mounts effects twice in dev.
      initPromise ??= doInit(opts);
      return initPromise;
    },

    flush: () => persistNow(),

    openCanvas: async (id) => {
      const { index, activeId } = get();
      if (id === activeId || index.nodes[id]?.type !== 'canvas') return;
      if (beforeSwitch) await beforeSwitch().catch(() => undefined);
      await persistNow();
      const rec = await loadCanvasRecord(kv, id);
      activeLastActive = rec?.lastActive ?? index.nodes[id]!.lastActive ?? Date.now();
      loadIntoStore(rec);
      const next = { ...get().index, lastOpenedId: id };
      set({ activeId: id });
      await commitIndex(next);
    },

    createCanvas: async (parentId = null, name, opts = {}) => {
      const id = opts.id ?? generateId();
      const now = Date.now();
      if (get().index.nodes[id]) {
        if (opts.data) {
          await saveCanvasRecord(kv, id, {
            lastActive: now, viewport: { x: 0, y: 0, zoom: 1 }, blocks: {}, blockOrder: [], connections: [],
            selectedBlockIds: [], selectedConnectionId: null, ...opts.data,
          } as Omit<PersistedCanvasState, 'version'>);
        }
        if (opts.open !== false) await get().openCanvas(id);
        return id;
      }
      if (!get().index.nodes[id]) assertCanCreateCanvas(get().index);
      await commitIndex(createNode(get().index, 'canvas', name, parentId, id, now));
      if (opts.data) {
        await saveCanvasRecord(kv, id, {
          lastActive: now, viewport: { x: 0, y: 0, zoom: 1 }, blocks: {}, blockOrder: [], connections: [],
          selectedBlockIds: [], selectedConnectionId: null, ...opts.data,
        } as Omit<PersistedCanvasState, 'version'>);
      }
      if (opts.open !== false) await get().openCanvas(id);
      return id;
    },

    applyRemoteCanvas: async ({ id, title, data, open = false }) => {
      const now = Date.now();
      const existing = get().index.nodes[id];
      if (!existing) {
        await commitIndex(createNode(get().index, 'canvas', title, null, id, now));
      } else if (existing.name !== title) {
        await commitIndex(renameNode(get().index, id, title));
      }
      const lastActive = data.lastActive || now;
      await saveCanvasRecord(kv, id, {
        lastActive,
        viewport: data.viewport,
        blocks: data.blocks,
        blockOrder: data.blockOrder,
        connections: data.connections,
        selectedBlockIds: data.selectedBlockIds ?? [],
        selectedConnectionId: data.selectedConnectionId ?? null,
        book: data.book,
      });
      let index = touchCanvas(get().index, id, { lastActive, updatedAt: lastActive });
      await commitIndex(index);
      if (open || get().activeId === id) {
        activeLastActive = lastActive;
        loadIntoStore({ ...data, version: 1, lastActive });
        if (get().activeId !== id) set({ activeId: id });
      }
    },

    createFolder: async (parentId = null, name) => {
      const id = generateId();
      await commitIndex(createNode(get().index, 'folder' as WsNodeType, name, parentId, id));
      return id;
    },

    rename: async (id, name) => commitIndex(renameNode(get().index, id, name)),

    move: async (id, parentId) => commitIndex(moveNode(get().index, id, parentId)),

    remove: async (id) => {
      const { index, activeId } = get();
      const r = removeNode(index, id);
      const closingActive = !!activeId && r.removedCanvasIds.includes(activeId);
      if (closingActive && timer) { clearTimeout(timer); timer = null; firstPendingAt = 0; }
      for (const cid of r.removedCanvasIds) {
        await deleteCanvasRecord(kv, cid);
        // Best-effort Cloud Sync tombstone so a later sync cannot resurrect the canvas.
        void deleteRemoteCanvas(cid).catch(() => undefined);
      }
      await commitIndex(r.index);
      if (closingActive) {
        set({ activeId: null });
        const next = canvasesIn(r.index, null).sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))[0];
        if (next) await get().openCanvas(next.id);
        else await get().createCanvas(null, 'My Canvas');
      }
    },

    setSidebarOpen: (open) => set({ sidebarOpen: open }),
  };
});

/** Test helper: drop subscriptions and timers. */
export function resetWorkspaceForTests() {
  initPromise = null;
  unsub?.();
  unsub = null;
  if (timer) clearTimeout(timer);
  timer = null;
  firstPendingAt = 0;
  baseline = [];
  useWorkspaceStore.setState({ index: { version: 1, nodes: {}, lastOpenedId: null }, activeId: null, ready: false, fresh: false, pruned: [] });
}
