import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { Block, BlockType, CanvasViewport, Connection, Position, Size, ToolMode } from '@/types';
import { generateId } from '@/lib/utils';
import { staggerPosition, viewportCenter } from '@/lib/geometry';
import type { PersistedCanvasState } from '@/lib/persistence';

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

  setViewport: (viewport: Partial<CanvasViewport>) => void;
  pan: (dx: number, dy: number) => void;
  zoom: (factor: number, center?: Position) => void;

  addBlock: (type: BlockType, position: Position, content?: string) => string;
  addBlockAtViewportCenter: (type: BlockType, content?: string, screen?: Size) => string;
  updateBlock: (id: string, updates: Partial<Pick<Block, 'content' | 'position' | 'size' | 'meta'>>) => void;
  removeBlock: (id: string) => void;
  duplicateBlock: (id: string) => string | null;

  addConnection: (sourceId: string, targetId: string) => string | null;
  removeConnection: (id: string) => void;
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
  resizeBlock: (id: string, size: Size) => void;

  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;

  hydrate: (data: Partial<PersistedCanvasState>) => void;
  resetCanvas: () => void;
}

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
      }),

    pan: (dx, dy) =>
      set((state) => {
        state.viewport.x += dx;
        state.viewport.y += dy;
      }),

    zoom: (factor, center) =>
      set((state) => {
        const oldZoom = state.viewport.zoom;
        const newZoom = Math.min(Math.max(oldZoom * factor, 0.1), 5);

        if (center) {
          state.viewport.x = center.x - (center.x - state.viewport.x) * (newZoom / oldZoom);
          state.viewport.y = center.y - (center.y - state.viewport.y) * (newZoom / oldZoom);
        }

        state.viewport.zoom = newZoom;
      }),

    addBlock: (type, position, content) => {
      const id = generateId();
      const now = Date.now();
      const size = DEFAULT_BLOCK_SIZES[type];

      set((state) => {
        state.blocks[id] = {
          id,
          type,
          position,
          size,
          content: content ?? defaultContent(type),
          meta: {},
          createdAt: now,
          updatedAt: now,
        };
        state.blockOrder.push(id);
      });

      return id;
    },

    addBlockAtViewportCenter: (type, content, screen) => {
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

    updateBlock: (id, updates) =>
      set((state) => {
        const block = state.blocks[id];
        if (!block) return;
        Object.assign(block, updates, { updatedAt: Date.now() });
      }),

    removeBlock: (id) =>
      set((state) => {
        delete state.blocks[id];
        state.blockOrder = state.blockOrder.filter((bid) => bid !== id);
        state.selectedBlockIds = state.selectedBlockIds.filter((sid) => sid !== id);
        state.connections = state.connections.filter((c) => c.sourceId !== id && c.targetId !== id);
        if (state.connectSourceId === id) state.connectSourceId = null;
      }),

    duplicateBlock: (id) => {
      const block = get().blocks[id];
      if (!block) return null;

      const newId = get().addBlock(block.type, {
        x: block.position.x + 30,
        y: block.position.y + 30,
      }, block.content);

      set((state) => {
        const newBlock = state.blocks[newId];
        if (newBlock) {
          newBlock.size = { ...block.size };
          newBlock.meta = { ...block.meta };
        }
      });

      return newId;
    },

    addConnection: (sourceId, targetId) => {
      if (sourceId === targetId) return null;
      const { blocks, connections } = get();
      if (!blocks[sourceId] || !blocks[targetId]) return null;
      const exists = connections.some(
        (c) =>
          (c.sourceId === sourceId && c.targetId === targetId) ||
          (c.sourceId === targetId && c.targetId === sourceId),
      );
      if (exists) return null;

      const id = generateId();
      set((state) => {
        state.connections.push({ id, sourceId, targetId });
        state.selectedConnectionId = id;
        state.connectSourceId = null;
      });
      return id;
    },

    removeConnection: (id) =>
      set((state) => {
        state.connections = state.connections.filter((c) => c.id !== id);
        if (state.selectedConnectionId === id) state.selectedConnectionId = null;
      }),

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
      addConnection(connectSourceId, blockId);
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
        if (!additive) {
          state.selectedBlockIds = [id];
        } else {
          const idx = state.selectedBlockIds.indexOf(id);
          if (idx >= 0) {
            state.selectedBlockIds.splice(idx, 1);
          } else {
            state.selectedBlockIds.push(id);
          }
        }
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

    resizeBlock: (id, size) =>
      set((state) => {
        const block = state.blocks[id];
        if (block) {
          block.size = { width: Math.max(size.width, 120), height: Math.max(size.height, 80) };
          block.updatedAt = Date.now();
        }
      }),

    bringToFront: (id) =>
      set((state) => {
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
