import { selectionReducer } from '@/lib/selection';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { Block, BlockType, BookState, CanvasViewport, Connection, NoteKind, Position, Relation, Size, ToolMode } from '@/types';
import { generateId } from '@/lib/utils';
import { staggerPosition, viewportCenter } from '@/lib/geometry';
import { minSizeFor } from '@/lib/resize';
import { clampZoom } from '@/lib/camera';
import type { PersistedCanvasState } from '@/lib/persistence';
import { layoutForest, placeChild, type HandleSide, type LayoutDirection } from '@/lib/layout';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';

export const DEFAULT_BLOCK_SIZES: Record<BlockType, Size> = {
  text: { width: 320, height: 200 },
  code: { width: 400, height: 300 },
  diagram: { width: 500, height: 400 },
  table: { width: 450, height: 300 },
  drawing: { width: 400, height: 300 },
  note: { width: 240, height: 180 },
  'ai-generated': { width: 320, height: 200 },
};

interface CanvasState {
  viewport: CanvasViewport;
  blocks: Record<string, Block>;
  blockOrder: string[];
  connections: Connection[];
  selectedBlockIds: string[];
  selectedConnectionId: string | null;
  connectSourceId: string | null;
  activeTool: ToolMode;
  isDragging: boolean;
  dragOffset: Position | null;
  hasHydrated: boolean;
  book: BookState;
  undoStack: CanvasSnapshot[];
  redoStack: CanvasSnapshot[];

  setViewport: (viewport: Partial<CanvasViewport>) => void;
  pan: (dx: number, dy: number) => void;
  zoom: (factor: number, center?: Position) => void;

  addBlock: (type: BlockType, position: Position, content?: string, opts?: AddBlockOptions) => string;
  addChildBlock: (sourceId: string, side: HandleSide, choice: BlockType | NoteKind, content?: string) => string | null;
  autoLayout: (rootId?: string, direction?: LayoutDirection, opts?: { undoable?: boolean }) => number;
  setBook: (patch: Partial<BookState>) => void;
  /** Change canvas template without wiping blocks; labels reset to template defaults unless keepLabels. */
  setTemplate: (templateId: BookState['templateId'], opts?: { keepLabels?: boolean }) => void;
  updateConnection: (id: string, patch: Partial<Pick<Connection, 'relation' | 'label'>>) => void;
  pushSnapshot: (label: string) => void;
  undo: () => string | null;
  redo: () => string | null;
  undoLabel: () => string | null;
  redoLabel: () => string | null;
  addBlockAtViewportCenter: (type: BlockType, content?: string, screen?: Size) => string;
  updateBlock: (id: string, updates: Partial<Pick<Block, 'content' | 'position' | 'size' | 'meta' | 'source' | 'collapsed'>>) => void;
  removeBlock: (id: string) => void;
  /** User/agent-facing delete: removes the block and its edges; undoable unless `undoable: false`. */
  deleteBlock: (id: string, opts?: { undoable?: boolean; label?: string }) => boolean;
  duplicateBlock: (id: string) => string | null;

  addConnection: (sourceId: string, targetId: string, opts?: { relation?: Relation; label?: string; select?: boolean; undoable?: boolean }) => string | null;
  removeConnection: (id: string, opts?: { undoable?: boolean }) => void;
  setConnectSource: (id: string | null) => void;
  handleConnectPick: (blockId: string) => void;
  selectConnection: (id: string | null) => void;

  selectBlock: (id: string, additive?: boolean) => void;
  deselectAll: () => void;
  selectMultiple: (ids: string[]) => void;
  isSelected: (id: string) => boolean;

  setActiveTool: (tool: ToolMode) => void;

  setDragging: (isDragging: boolean, offset?: Position) => void;
  moveBlock: (id: string, position: Position) => void;
  resizeBlock: (id: string, size: Size, position?: Position) => void;
  /** Batch position/size writes (one store update). Used by the collision pusher. */
  applyGeometry: (updates: Record<string, { size?: Size; position?: Position }>) => void;
  toggleCollapsed: (id: string, opts?: { undoable?: boolean }) => boolean;

  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;

  hydrate: (data: Partial<PersistedCanvasState>) => void;
  resetCanvas: () => void;
}

export interface AddBlockOptions {
  size?: Size;
  meta?: Record<string, unknown>;
  source?: string;
}

export interface CanvasSnapshot {
  label: string;
  at: number;
  blocks: Record<string, Block>;
  blockOrder: string[];
  connections: Connection[];
  book: BookState;
}

const UNDO_LIMIT = 30;

export const EMPTY_BOOK: BookState = {
  rootId: null,
  currentChapterId: null,
  notesSinceSynthesis: 0,
  templateId: 'book',
};

const emptyState = {
  viewport: { x: 0, y: 0, zoom: 1 } as CanvasViewport,
  blocks: {} as Record<string, Block>,
  blockOrder: [] as string[],
  connections: [] as Connection[],
  selectedBlockIds: [] as string[],
  selectedConnectionId: null as string | null,
  connectSourceId: null as string | null,
  activeTool: 'select' as ToolMode,
  isDragging: false,
  dragOffset: null as Position | null,
  book: { ...EMPTY_BOOK } as BookState,
  undoStack: [] as CanvasSnapshot[],
  redoStack: [] as CanvasSnapshot[],
};

function defaultContent(type: BlockType): string {
  if (type === 'diagram') {
    return 'graph TD\n  A[Start] --> B[Idea]';
  }
  return '';
}

export const useCanvasStore = create<CanvasState>()(
  immer((set, get) => ({
    ...emptyState,
    hasHydrated: false,

    setViewport: (viewport) =>
      set((state) => {
        Object.assign(state.viewport, viewport);
        state.viewport.zoom = clampZoom(state.viewport.zoom);
      }),

    pan: (dx, dy) =>
      set((state) => {
        state.viewport.x += dx;
        state.viewport.y += dy;
      }),

    zoom: (factor, center) =>
      set((state) => {
        const oldZoom = state.viewport.zoom;
        const newZoom = clampZoom(oldZoom * factor);

        if (center) {
          state.viewport.x = center.x - (center.x - state.viewport.x) * (newZoom / oldZoom);
          state.viewport.y = center.y - (center.y - state.viewport.y) * (newZoom / oldZoom);
        }

        state.viewport.zoom = newZoom;
      }),

    addBlock: (type, position, content, opts) => {
      const id = generateId();
      const now = Date.now();
      const size = opts?.size ?? DEFAULT_BLOCK_SIZES[type];

      set((state) => {
        state.blocks[id] = {
          id,
          type,
          position,
          size,
          content: content ?? defaultContent(type),
          meta: { ...(opts?.meta ?? {}) },
          source: opts?.source,
          createdAt: now,
          updatedAt: now,
        };
        state.blockOrder.push(id);
      });

      return id;
    },

    addBlockAtViewportCenter: (type, content, screen) => {
      get().pushSnapshot(`Add ${type} block`);
      const size = DEFAULT_BLOCK_SIZES[type];
      const screenSize = screen ?? {
        width: typeof window !== 'undefined' ? window.innerWidth : 1280,
        height: typeof window !== 'undefined' ? window.innerHeight : 800,
      };
      const base = viewportCenter(get().viewport, screenSize, size);
      const position = staggerPosition(
        base,
        Object.values(get().blocks).map((b) => b.position),
      );
      const id = get().addBlock(type, position, content);
      get().selectBlock(id);
      // Adding is one-shot: go straight back to Select so later clicks and drags never create blocks.
      get().setActiveTool('select');
      return id;
    },

    addChildBlock: (sourceId, side, choice, content) => {
      const { blocks, connections } = get();
      const source = blocks[sourceId];
      if (!source) return null;
      const kind = isNoteKind(choice) ? choice : undefined;
      const type: BlockType = kind ? KIND_META[kind].blockType : (choice as BlockType);
      const size = kind ? KIND_META[kind].size : DEFAULT_BLOCK_SIZES[type];
      const childIds = connections.filter((c) => c.sourceId === sourceId).map((c) => c.targetId);
      const siblings = childIds.map((cid) => blocks[cid]).filter((b): b is Block => !!b);
      const others = Object.values(blocks).filter((b) => b.id !== sourceId && !childIds.includes(b.id));
      const pos = placeChild(source, side, siblings, size, others);
      const meta: Record<string, unknown> = {};
      if (kind) meta.kind = kind;
      const sourceKind = source.meta.kind;
      const chapterId = sourceKind === 'chapter' ? sourceId : (source.meta.chapterId as string | undefined);
      if (chapterId) meta.chapterId = chapterId;
      get().pushSnapshot(`Add ${kind ?? type}`);
      const id = get().addBlock(type, pos, content, { size: { ...size }, meta });
      const structural = sourceKind === 'book' || sourceKind === 'chapter';
      get().addConnection(sourceId, id, structural ? { relation: 'contains' } : undefined);
      get().selectBlock(id);
      get().setActiveTool('select');
      return id;
    },

    autoLayout: (rootId, direction = 'LR', opts) => {
      const { blocks, connections } = get();
      const positions = layoutForest(blocks, connections, direction, rootId);
      const ids = Object.keys(positions);
      if (ids.length === 0) return 0;
      // Default false: the agent turn already owns one snapshot covering layout.
      if (opts?.undoable) get().pushSnapshot('Auto-layout');
      set((state) => {
        for (const id of ids) {
          const b = state.blocks[id];
          if (b) b.position = positions[id]!;
        }
      });
      return ids.length;
    },

    setBook: (patch) =>
      set((state) => {
        Object.assign(state.book, patch);
      }),

    setTemplate: (templateId, opts) =>
      set((state) => {
        const next = templateId || 'book';
        state.book.templateId = next;
        if (!opts?.keepLabels) state.book.labels = undefined;
      }),

    updateConnection: (id, patch) =>
      set((state) => {
        const c = state.connections.find((x) => x.id === id);
        if (c) Object.assign(c, patch);
      }),

    pushSnapshot: (label) => {
      const { blocks, blockOrder, connections, book } = get();
      const snap: CanvasSnapshot = {
        label,
        at: Date.now(),
        blocks: structuredClone(blocks),
        blockOrder: [...blockOrder],
        connections: structuredClone(connections),
        book: { ...book },
      };
      set((state) => {
        state.undoStack.push(snap);
        if (state.undoStack.length > UNDO_LIMIT) state.undoStack.shift();
        state.redoStack = [];
      });
    },

    undoLabel: () => get().undoStack[get().undoStack.length - 1]?.label ?? null,
    redoLabel: () => get().redoStack[get().redoStack.length - 1]?.label ?? null,

    undo: () => {
      const snap = get().undoStack[get().undoStack.length - 1];
      if (!snap) return null;
      const { blocks, blockOrder, connections, book } = get();
      const current: CanvasSnapshot = {
        label: snap.label,
        at: Date.now(),
        blocks: structuredClone(blocks),
        blockOrder: [...blockOrder],
        connections: structuredClone(connections),
        book: { ...book },
      };
      set((state) => {
        state.undoStack.pop();
        state.redoStack.push(current);
        if (state.redoStack.length > UNDO_LIMIT) state.redoStack.shift();
        state.blocks = snap.blocks;
        state.blockOrder = snap.blockOrder;
        state.connections = snap.connections;
        state.book = snap.book;
        state.selectedBlockIds = state.selectedBlockIds.filter((id) => !!snap.blocks[id]);
        state.selectedConnectionId = null;
      });
      return snap.label;
    },

    redo: () => {
      const snap = get().redoStack[get().redoStack.length - 1];
      if (!snap) return null;
      const { blocks, blockOrder, connections, book } = get();
      const current: CanvasSnapshot = {
        label: snap.label,
        at: Date.now(),
        blocks: structuredClone(blocks),
        blockOrder: [...blockOrder],
        connections: structuredClone(connections),
        book: { ...book },
      };
      set((state) => {
        state.redoStack.pop();
        state.undoStack.push(current);
        if (state.undoStack.length > UNDO_LIMIT) state.undoStack.shift();
        state.blocks = snap.blocks;
        state.blockOrder = snap.blockOrder;
        state.connections = snap.connections;
        state.book = snap.book;
        state.selectedBlockIds = state.selectedBlockIds.filter((id) => !!snap.blocks[id]);
        state.selectedConnectionId = null;
      });
      return snap.label;
    },

    updateBlock: (id, updates) =>
      set((state) => {
        const block = state.blocks[id];
        if (!block) return;
        Object.assign(block, updates, { updatedAt: Date.now() });
      }),

    deleteBlock: (id, opts) => {
      const block = get().blocks[id];
      if (!block) return false;
      if (opts?.undoable !== false) {
        const name = (typeof block.meta.title === 'string' && block.meta.title) || block.type;
        get().pushSnapshot(opts?.label ?? `Delete ${name}`);
      }
      get().removeBlock(id);
      return true;
    },

    removeBlock: (id) =>
      set((state) => {
        delete state.blocks[id];
        state.blockOrder = state.blockOrder.filter((bid) => bid !== id);
        state.selectedBlockIds = state.selectedBlockIds.filter((sid) => sid !== id);
        state.connections = state.connections.filter((c) => c.sourceId !== id && c.targetId !== id);
        if (state.connectSourceId === id) state.connectSourceId = null;
        if (state.book.rootId === id) state.book.rootId = null;
        if (state.book.currentChapterId === id) state.book.currentChapterId = null;
      }),

    duplicateBlock: (id) => {
      const block = get().blocks[id];
      if (!block) return null;

      get().pushSnapshot(`Duplicate ${block.type}`);
      const newId = get().addBlock(block.type, {
        x: block.position.x + 30,
        y: block.position.y + 30,
      }, block.content);

      set((state) => {
        const newBlock = state.blocks[newId];
        if (newBlock) {
          newBlock.size = { ...block.size };
          newBlock.meta = { ...block.meta };
          newBlock.collapsed = block.collapsed;
          newBlock.source = block.source;
        }
      });

      return newId;
    },

    addConnection: (sourceId, targetId, opts) => {
      if (sourceId === targetId) return null;
      const { blocks, connections } = get();
      if (!blocks[sourceId] || !blocks[targetId]) return null;
      const exists = connections.some(
        (c) =>
          (c.sourceId === sourceId && c.targetId === targetId) ||
          (c.sourceId === targetId && c.targetId === sourceId),
      );
      if (exists) return null;

      // Default false so agent batch edits stay one undo step; UI passes undoable: true.
      if (opts?.undoable) get().pushSnapshot('Add connection');
      const id = generateId();
      set((state) => {
        const conn: Connection = { id, sourceId, targetId };
        if (opts?.relation) conn.relation = opts.relation;
        if (opts?.label) conn.label = opts.label;
        state.connections.push(conn);
        if (opts?.select !== false) state.selectedConnectionId = id;
        state.connectSourceId = null;
      });
      return id;
    },

    removeConnection: (id, opts) => {
      if (!get().connections.some((c) => c.id === id)) return;
      if (opts?.undoable !== false) get().pushSnapshot('Remove connection');
      set((state) => {
        state.connections = state.connections.filter((c) => c.id !== id);
        if (state.selectedConnectionId === id) state.selectedConnectionId = null;
      });
    },

    setConnectSource: (id) =>
      set((state) => {
        state.connectSourceId = id;
      }),

    handleConnectPick: (blockId) => {
      const { connectSourceId, addConnection, setConnectSource, selectBlock, setActiveTool } = get();
      if (!connectSourceId || connectSourceId === blockId) {
        setConnectSource(blockId);
        selectBlock(blockId);
        return;
      }
      addConnection(connectSourceId, blockId, { undoable: true });
      setActiveTool('select');
    },

    selectConnection: (id) =>
      set((state) => {
        state.selectedConnectionId = id;
        if (id) {
          state.selectedBlockIds = [];
        }
      }),

    selectBlock: (id, additive) =>
      set((state) => {
        state.selectedConnectionId = null;
        state.selectedBlockIds = selectionReducer(state.selectedBlockIds, additive ? { type: 'toggle', id } : { type: 'replace', ids: [id] });
      }),

    deselectAll: () =>
      set((state) => {
        state.selectedBlockIds = [];
        state.selectedConnectionId = null;
      }),

    selectMultiple: (ids) =>
      set((state) => {
        state.selectedBlockIds = [...ids];
        state.selectedConnectionId = null;
      }),

    isSelected: (id) => get().selectedBlockIds.includes(id),

    setActiveTool: (tool) =>
      set((state) => {
        state.activeTool = tool;
        if (tool !== 'connect') {
          state.connectSourceId = null;
        }
      }),

    setDragging: (isDragging, offset) =>
      set((state) => {
        state.isDragging = isDragging;
        state.dragOffset = offset ?? null;
      }),

    moveBlock: (id, position) =>
      set((state) => {
        const block = state.blocks[id];
        if (block) {
          block.position = position;
          block.updatedAt = Date.now();
        }
      }),

    resizeBlock: (id, size, position) =>
      set((state) => {
        const block = state.blocks[id];
        if (block) {
          const min = minSizeFor(block.type);
          block.size = { width: Math.max(size.width, min.width), height: Math.max(size.height, min.height) };
          if (position) block.position = position;
          block.updatedAt = Date.now();
        }
      }),

    applyGeometry: (updates) =>
      set((state) => {
        const now = Date.now();
        for (const [id, u] of Object.entries(updates)) {
          const block = state.blocks[id];
          if (!block) continue;
          if (u.size) {
            const min = minSizeFor(block.type);
            block.size = { width: Math.max(u.size.width, min.width), height: Math.max(u.size.height, min.height) };
          }
          if (u.position) block.position = u.position;
          block.updatedAt = now;
        }
      }),

    toggleCollapsed: (id, opts) => {
      const block = get().blocks[id];
      if (!block) return false;
      const next = !block.collapsed;
      if (opts?.undoable !== false) get().pushSnapshot(next ? 'Collapse block' : 'Expand block');
      set((state) => {
        const b = state.blocks[id];
        if (b) {
          b.collapsed = next;
          b.updatedAt = Date.now();
        }
      });
      return next;
    },

    bringToFront: (id) =>
      set((state) => {
        if (state.blockOrder[state.blockOrder.length - 1] === id) return;
        state.blockOrder = [...state.blockOrder.filter((bid) => bid !== id), id];
      }),

    sendToBack: (id) =>
      set((state) => {
        state.blockOrder = [id, ...state.blockOrder.filter((bid) => bid !== id)];
      }),

    hydrate: (data) =>
      set((state) => {
        if (data.viewport) Object.assign(state.viewport, data.viewport);
        if (data.blocks) state.blocks = data.blocks;
        if (data.blockOrder) state.blockOrder = data.blockOrder;
        if (data.connections) state.connections = data.connections;
        if (data.selectedBlockIds) state.selectedBlockIds = data.selectedBlockIds;
        if (data.selectedConnectionId !== undefined) {
          state.selectedConnectionId = data.selectedConnectionId ?? null;
        }
        if (data.book) state.book = { ...EMPTY_BOOK, ...data.book };
        state.connectSourceId = null;
        state.activeTool = 'select';
        state.hasHydrated = true;
      }),

    resetCanvas: () =>
      set((state) => {
        Object.assign(state, emptyState);
        state.hasHydrated = true;
      }),
  }))
);
