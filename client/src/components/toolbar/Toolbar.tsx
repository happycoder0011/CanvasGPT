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
import { IconButton, Tooltip } from '@/components/ui/Tooltip';

const tools: { mode: ToolMode; icon: React.FC<{ className?: string }>; label: string; shortcut?: string }[] = [
  { mode: 'select', icon: MousePointer2, label: 'Select', shortcut: 'V' },
  { mode: 'pan', icon: Hand, label: 'Pan', shortcut: 'Space' },
  { mode: 'text', icon: Type, label: 'Text', shortcut: 'T' },
  { mode: 'code', icon: Code2, label: 'Code', shortcut: 'C' },
  { mode: 'note', icon: StickyNote, label: 'Note', shortcut: 'N' },
  { mode: 'diagram', icon: GitBranch, label: 'Diagram', shortcut: 'D' },
  { mode: 'table', icon: Table, label: 'Table', shortcut: 'B' },
  { mode: 'drawing', icon: Pencil, label: 'Draw', shortcut: 'P' },
  { mode: 'connect', icon: Spline, label: 'Connect', shortcut: 'L' },
];

function ExportMenu({ mod }: { mod: string }) {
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
      <Tooltip label="Export" shortcut={`${mod}S`}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="btn-icon"
          aria-label="Export"
          aria-expanded={open}
        >
          <Download className="w-4 h-4" aria-hidden />
        </button>
      </Tooltip>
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

function ImportButton({ mod }: { mod: string }) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <Tooltip label="Import .canvasgpt.json" shortcut={`${mod}Shift+I`}>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="btn-icon"
          aria-label="Import"
        >
          <Upload className="w-4 h-4" aria-hidden />
        </button>
      </Tooltip>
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

  const runAutoLayout = () => {
    const n = useCanvasStore.getState().autoLayout(undefined, 'LR', { undoable: true });
    useUIStore.getState().toast(n ? `Tidied ${n} connected blocks` : 'Nothing connected to lay out');
  };

  return (
    <div role="toolbar" aria-label="Canvas tools" className="absolute top-4 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-1 max-sm:top-16 max-sm:left-3 max-sm:right-3 max-sm:translate-x-0 max-sm:items-stretch">
      <div className="flex items-center gap-1 px-2 py-1.5 bg-canvas-surface border border-canvas-border rounded-lg shadow-sm max-sm:overflow-x-auto max-sm:max-w-full">
        {tools.map(({ mode, icon: Icon, label, shortcut }) => (
          <IconButton
            key={mode}
            label={label}
            shortcut={shortcut}
            side="bottom"
            onClick={() => handleToolClick(mode)}
            className={cn(activeTool === mode && 'is-active')}
            aria-pressed={activeTool === mode}
          >
            <Icon className="w-4 h-4" aria-hidden />
          </IconButton>
        ))}
        <IconButton
          label="Marquee select (drag on empty canvas; Shift adds to selection)"
          shortcut="M"
          side="bottom"
          data-testid="tool-marquee"
          aria-pressed={marqueeMode}
          onClick={() => setMarqueeMode(!marqueeMode)}
          className={cn(marqueeMode && 'is-active')}
        >
          <BoxSelect className="w-4 h-4" aria-hidden />
        </IconButton>

        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />

        <IconButton label="Zoom in" shortcut={`${mod} +`} onClick={cameraActions.zoomIn}>
          <ZoomIn className="w-4 h-4" aria-hidden />
        </IconButton>
        <IconButton label="Zoom out" shortcut={`${mod} −`} onClick={cameraActions.zoomOut}>
          <ZoomOut className="w-4 h-4" aria-hidden />
        </IconButton>
        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />
        <IconButton label="Auto-layout" shortcut="Shift+A" onClick={runAutoLayout}>
          <Network className="w-4 h-4" aria-hidden />
        </IconButton>
        <Tooltip label={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'} shortcut={`${mod}Z`}>
          <button
            type="button"
            data-testid="undo-button"
            disabled={!undoLabel}
            onClick={() => {
              const label = useCanvasStore.getState().undo();
              useUIStore.getState().toast(label ? `Undid: ${label}` : 'Nothing to undo');
            }}
            className="btn-icon"
            aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
          >
            <Undo2 className="w-4 h-4" aria-hidden />
          </button>
        </Tooltip>
        <Tooltip label={redoLabel ? `Redo: ${redoLabel}` : 'Nothing to redo'} shortcut={`${mod}Shift+Z`}>
          <button
            type="button"
            data-testid="redo-button"
            disabled={!redoLabel}
            onClick={() => {
              const label = useCanvasStore.getState().redo();
              useUIStore.getState().toast(label ? `Redid: ${label}` : 'Nothing to redo');
            }}
            className="btn-icon"
            aria-label={redoLabel ? `Redo ${redoLabel}` : 'Redo'}
          >
            <Redo2 className="w-4 h-4" aria-hidden />
          </button>
        </Tooltip>
        <div className="w-px h-6 bg-canvas-border mx-1" aria-hidden />
        <ExportMenu mod={mod} />
        <ImportButton mod={mod} />
        <IconButton
          label="Settings (AI provider and model keys)"
          shortcut=","
          onClick={() => useSettingsStore.getState().toggleSettings()}
        >
          <Settings className="w-4 h-4" aria-hidden />
        </IconButton>
        <IconButton label="Reset view" onClick={() => setViewport({ x: 0, y: 0, zoom: 1 })}>
          <RotateCcw className="w-4 h-4" aria-hidden />
        </IconButton>
        <IconButton
          label="Keyboard & navigation help"
          shortcut="?"
          onClick={() => useUIStore.getState().setHelpOpen(true)}
          data-testid="help-button"
        >
          <Keyboard className="w-4 h-4" aria-hidden />
        </IconButton>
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