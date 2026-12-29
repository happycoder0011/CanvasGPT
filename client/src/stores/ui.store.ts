import { create } from 'zustand';
import type { HandleSide } from '@/lib/layout';
import type { Position } from '@/types';
import type { CanvasFile } from '@/lib/io/canvasFile';
import type { WorkspaceFile } from '@/lib/io/workspaceFile';

export type PendingImport =
  | { kind: 'canvas'; file: CanvasFile; filename: string }
  | { kind: 'workspace'; file: WorkspaceFile; filename: string };

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
  action?: { label: string; run: () => void };
}

interface UIState {
  /** Live preview line while dragging from a connector handle (canvas coords). */
  linkDrag: { sourceId: string; to: Position } | null;
  /** Which block/side has its "+" picker open. */
  picker: { blockId: string; side: HandleSide } | null;
  toasts: Toast[];
  /** blockId → expiry timestamp for the "just added" pulse. */
  highlights: Record<string, number>;
  agentBusy: boolean;
  /** When true, hide the real agent input (e.g. onboarding demo uses a fake bar in the same place). */
  hideAgentInput: boolean;
  setHideAgentInput: (hide: boolean) => void;
  /** Last time the user touched the canvas directly (ms); the agent avoids panning shortly after. */
  lastUserInteraction: number;
  pendingImport: PendingImport | null;
  switcherOpen: boolean;
  /** Block currently in edit mode (text cursor, content editable), if any. */
  editingBlockId: string | null;
  setEditingBlock: (id: string | null) => void;
  /** Toolbar 'Marquee' mode: a plain drag on empty canvas draws a selection rectangle instead of panning. */
  marqueeMode: boolean;
  setMarqueeMode: (on: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  pdfDialogOpen: boolean;
  setPdfDialogOpen: (open: boolean) => void;
  /** Canvas ids whose retention banner was dismissed (or exported) this session. */
  retentionDismissed: Record<string, true>;
  dismissRetention: (canvasId: string) => void;
  setSwitcherOpen: (open: boolean) => void;
  setPendingImport: (p: PendingImport | null) => void;
  markInteraction: () => void;

  setLinkDrag: (v: UIState['linkDrag']) => void;
  openPicker: (blockId: string, side: HandleSide) => void;
  closePicker: () => void;
  toast: (text: string, tone?: Toast['tone'], ms?: number, action?: Toast['action']) => void;
  dismissToast: (id: number) => void;
  highlight: (ids: string[], ms?: number) => void;
  setAgentBusy: (busy: boolean) => void;
}

let toastSeq = 1;

const DISMISSED_KEY = 'canvasgpt-retention-dismissed';
function loadDismissed(): Record<string, true> {
  try {
    const ids = JSON.parse(sessionStorage.getItem(DISMISSED_KEY) ?? '[]') as string[];
    return Object.fromEntries(ids.map((id) => [id, true as const]));
  } catch {
    return {};
  }
}

export const useUIStore = create<UIState>((set, get) => ({
  linkDrag: null,
  picker: null,
  toasts: [],
  highlights: {},
  agentBusy: false,
  hideAgentInput: false,
  setHideAgentInput: (hide) => set({ hideAgentInput: hide }),
  lastUserInteraction: 0,
  pendingImport: null,
  switcherOpen: false,
  editingBlockId: null,
  setEditingBlock: (id) => { if (get().editingBlockId !== id) set({ editingBlockId: id }); },
  marqueeMode: false,
  setMarqueeMode: (on) => set({ marqueeMode: on }),
  helpOpen: false,
  setHelpOpen: (open) => set({ helpOpen: open }),
  pdfDialogOpen: false,
  setPdfDialogOpen: (open) => set({ pdfDialogOpen: open }),
  retentionDismissed: loadDismissed(),
  dismissRetention: (id) => {
    const next = { ...get().retentionDismissed, [id]: true as const };
    try { sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(Object.keys(next))); } catch { /* private mode */ }
    set({ retentionDismissed: next });
  },
  setSwitcherOpen: (open) => set({ switcherOpen: open }),
  setPendingImport: (p) => set({ pendingImport: p }),
  // Throttled: wheel/pointer streams call this at 60+ Hz and the agent only cares about seconds.
  markInteraction: () => { const now = Date.now(); if (now - get().lastUserInteraction > 200) set({ lastUserInteraction: now }); },

  setLinkDrag: (v) => set({ linkDrag: v }),
  openPicker: (blockId, side) => set({ picker: { blockId, side } }),
  closePicker: () => set({ picker: null }),

  toast: (text, tone = 'info', ms = 3500, action) => {
    const id = toastSeq++;
    // Keep only the latest few lines; this is a status line, not a log.
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, action }] }));
    if (typeof window !== 'undefined') window.setTimeout(() => get().dismissToast(id), ms);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  highlight: (ids, ms = 2200) => {
    const until = Date.now() + ms;
    set((s) => {
      const next = { ...s.highlights };
      ids.forEach((id) => { next[id] = until; });
      return { highlights: next };
    });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const now = Date.now();
        set((s) => {
          const next: Record<string, number> = {};
          Object.entries(s.highlights).forEach(([k, v]) => { if (v > now) next[k] = v; });
          return { highlights: next };
        });
      }, ms + 50);
    }
  },
  setAgentBusy: (busy) => set({ agentBusy: busy }),
}));
