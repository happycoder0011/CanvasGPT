import React from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { cn } from '@/lib/utils';
import { isBlockTool } from '@/lib/geometry';
import type { ToolMode } from '@/types';
import {
  MousePointer2,
  Hand,
  Type,
  Code2,
  StickyNote,
  GitBranch,
  Table,
  Pencil,
  Spline,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Network,
  Undo2,
  Redo2,
  Download,
  Upload,
  Settings,
  Keyboard,
  BoxSelect,
} from 'lucide-react';
import { cameraActions } from '@/lib/cameraController';
import { useSettingsStore } from '@/stores/settings.store';
import { beginImport, exportCanvas } from '@/lib/io/importExport';
import { useUIStore } from '@/stores/ui.store';

const tools: { mode: ToolMode; icon: React.FC<{ className?: string }>; label: string }[] = [
  { mode: 'select', icon: MousePointer2, label: 'Select (V)' },
  { mode: 'pan', icon: Hand, label: 'Pan (Space)' },
  { mode: 'text', icon: Type, label: 'Text (T)' },
  { mode: 'code', icon: Code2, label: 'Code (C)' },
  { mode: 'note', icon: StickyNote, label: 'Note (N)' },
  { mode: 'diagram', icon: GitBranch, label: 'Diagram (D)' },
  { mode: 'table', icon: Table, label: 'Table' },
  { mode: 'drawing', icon: Pencil, label: 'Draw (P)' },
  { mode: 'connect', icon: Spline, label: 'Connect (L)' },
];

function ExportMenu() {
  const [open, setOpen] = React.useState(false);
  const hasSelection = useCanvasStore((s) => s.selectedBlockIds.length > 0);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  const run = (selectionOnly: boolean) => {
    const r = exportCanvas({ selectionOnly });
    useUIStore.getState().toast(r.ok ? `Exported ${r.filename}` : r.error, r.ok ? 'success' : 'error');
    setOpen(false);
  };
  const item = 'btn btn-quiet w-full justify-start text-left px-3 py-1.5 text-xs rounded-lg text-canvas-text';
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn-icon"
        title="Export (Cmd+S)"
        aria-label="Export"
        aria-expanded={open}
      >
        <Download className="w-4 h-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" data-testid="export-menu" className="absolute top-full mt-2 right-0 w-56 p-1 bg-canvas-surface border border-canvas-border rounded-xl shadow-2xl z-50">
          <button type="button" role="menuitem" className={item} onClick={() => run(false)}>Canvas (.canvasgpt.json) <span className="text-canvas-muted float-right">⌘S</span></button>
          <button type="button" role="menuitem" className={item} disabled={!hasSelection} onClick={() => run(true)}>Selection only <span className="text-canvas-muted float-right">⇧⌘S</span></button>
          <ExportMenuExtras close={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Extra export kinds. Folder and workspace exports live in the sidebar. */
function ExportMenuExtras({ close }: { close: () => void }) {
  const item = 'btn btn-quiet w-full justify-start text-left px-3 py-1.5 text-xs rounded-lg text-canvas-text';
  return (
    <>
      <div className="my-1 h-px bg-canvas-border/60" />
      <button type="button" role="menuitem" className={item} onClick={() => { useUIStore.getState().setPdfDialogOpen(true); close(); }}>A4 PDF…</button>
    </>
  );
}

function ImportButton() {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="btn-icon"
        title="Import .canvasgpt.json (or drop a file on the canvas)"
        aria-label="Import"
      >
        <Upload className="w-4 h-4" aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        data-testid="import-input"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void beginImport(f);
        }}
      />
    </>
  );
}

export function Toolbar() {
  const activeTool = useCanvasStore((s) => s.activeTool);
  const setActiveTool = useCanvasStore((s) => s.setActiveTool);
  const setViewport = useCanvasStore((s) => s.setViewport);
  const addBlockAtViewportCenter = useCanvasStore((s) => s.addBlockAtViewportCenter);
  const selectedBlockIds = useCanvasStore((s) => s.selectedBlockIds);
  const addConnection = useCanvasStore((s) => s.addConnection);
  const connectSourceId = useCanvasStore((s) => s.connectSourceId);
  const undoLabel = useCanvasStore((s) => s.undoStack[s.undoStack.length - 1]?.label ?? null);
  const redoLabel = useCanvasStore((s) => s.redoStack[s.redoStack.length - 1]?.label ?? null);
  const marqueeMode = useUIStore((s) => s.marqueeMode);
  const setMarqueeMode = useUIStore((s) => s.setMarqueeMode);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = isMac ? '⌘' : 'Ctrl';

  const handleToolClick = (mode: ToolMode) => {
    if (isBlockTool(mode)) {
      addBlockAtViewportCenter(mode);
      return;
    }

    if (mode === 'connect') {
      if (selectedBlockIds.length === 2) {
        addConnection(selectedBlockIds[0]!, selectedBlockIds[1]!, { undoable: true });
        setActiveTool('select');
        return;
      }
      setActiveTool('connect');
      return;
    }

    setActiveTool(mode);
  };

  return (
    <div role="toolbar" aria-label="Canvas tools" className="absolute top-4 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-1 max-sm:top-16 max-sm:left-3 max-sm:right-3 max-sm:translate-x-0 max-sm:items-stretch">
      <div className="flex items-center gap-1 px-2 py-1.5 bg-canvas-surface border border-canvas-border rounded-lg shadow-sm max-sm:overflow-x-auto max-sm:max-w-full">
        {tools.map(({ mode, icon: Icon, label }) => (
          <button
            type="button"
            key={mode}
            onClick={() => handleToolClick(mode)}
            className={cn('btn-icon', activeTool === mode && 'is-active')}
            title={label}
            aria-label={label}
            aria-pressed={activeTool === mode}
          >
            <Icon className="w-4 h-4" aria-hidden />
          </button>
        ))}
        <button
          type="button"
          data-testid="tool-marquee"
          aria-pressed={marqueeMode}
          onClick={() => setMarqueeMode(!marqueeMode)}
          className={cn('btn-icon', marqueeMode && 'is-active')}
          title="Marquee select: drag on empty canvas to select several nodes (or hold Shift)"
          aria-label="Marquee select"
        >
          <BoxSelect className="w-4 h-4" aria-hidden />
        </button>

        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />

        <button
          type="button"
          onClick={cameraActions.zoomIn}
          className="btn-icon"
          title="Zoom in (⌘ +)" aria-label="Zoom in"
        >
          <ZoomIn className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={cameraActions.zoomOut}
          className="btn-icon"
          title="Zoom out (⌘ −)" aria-label="Zoom out"
        >
          <ZoomOut className="w-4 h-4" aria-hidden />
        </button>
        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />
        <button
          type="button"
          onClick={() => {
            const n = useCanvasStore.getState().autoLayout(undefined, 'LR', { undoable: true });
            useUIStore.getState().toast(n ? `Tidied ${n} connected blocks` : 'Nothing connected to lay out');
          }}
          className="btn-icon"
          title="Auto-layout"
          aria-label="Auto-layout"
        >
          <Network className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          data-testid="undo-button"
          disabled={!undoLabel}
          onClick={() => {
            const label = useCanvasStore.getState().undo();
            useUIStore.getState().toast(label ? `Undid: ${label}` : 'Nothing to undo');
          }}
          className="btn-icon"
          title={undoLabel ? `Undo: ${undoLabel} (${mod}+Z)` : `Nothing to undo (${mod}+Z)`}
          aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
        >
          <Undo2 className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          data-testid="redo-button"
          disabled={!redoLabel}
          onClick={() => {
            const label = useCanvasStore.getState().redo();
            useUIStore.getState().toast(label ? `Redid: ${label}` : 'Nothing to redo');
          }}
          className="btn-icon"
          title={redoLabel ? `Redo: ${redoLabel} (${mod}+Shift+Z)` : `Nothing to redo (${mod}+Shift+Z)`}
          aria-label={redoLabel ? `Redo ${redoLabel}` : 'Redo'}
        >
          <Redo2 className="w-4 h-4" aria-hidden />
        </button>
        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />
        <ExportMenu />
        <ImportButton />
        <button
          type="button"
          onClick={() => useSettingsStore.getState().toggleSettings()}
          className="btn-icon"
          title="Settings (AI provider and model keys)"
          aria-label="Settings"
        >
          <Settings className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => setViewport({ x: 0, y: 0, zoom: 1 })}
          className="btn-icon"
          title="Reset view" aria-label="Reset view"
        >
          <RotateCcw className="w-4 h-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => useUIStore.getState().setHelpOpen(true)}
          className="btn-icon"
          title="Keyboard & navigation help (?)"
          aria-label="Keyboard help"
          data-testid="help-button"
        >
          <Keyboard className="w-4 h-4" aria-hidden />
        </button>
      </div>

      {activeTool === 'connect' && (
        <div className="px-3 py-1.5 rounded-md bg-canvas-surface border border-canvas-border text-xs text-canvas-muted shadow" role="status">
          {connectSourceId
            ? 'Click a target block to link them'
            : selectedBlockIds.length === 1
              ? 'Click a target block to link them'
              : 'Click a source block, then a target block'}
        </div>
      )}
    </div>
  );
}
