import React from 'react';
import { FileUp, X } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { applyMerge, applyReplace } from '@/lib/io/importExport';

export function ImportDialog() {
  const pending = useUIStore((s) => s.pendingImport);
  const close = () => useUIStore.getState().setPendingImport(null);
  const hasContent = useCanvasStore((s) => Object.keys(s.blocks).length > 0);
  if (!pending) return null;
  const f = pending.file;
  const n = Object.keys(f.canvas.blocks).length;
  const e = f.canvas.connections.length;
  const title = f.agent.book.title || f.name || pending.filename;

  const run = (mode: 'replace' | 'merge') => {
    const ui = useUIStore.getState();
    if (mode === 'replace') {
      applyReplace(f);
      ui.toast(`Restored “${title}” (${n} blocks)`, 'success');
    } else {
      const r = applyMerge(f);
      ui.highlight(r.ids);
      ui.toast(`Merged ${r.ids.length} blocks${r.adoptedBook ? ' and the book state' : ''}`, 'success');
    }
    close();
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={close}>
      <div
        role="dialog"
        aria-label="Import canvas"
        data-testid="import-dialog"
        className="w-[400px] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl p-5 space-y-4"
        onClick={(ev) => ev.stopPropagation()}
        onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === 'Escape') close(); }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center"><FileUp className="w-4 h-4 text-canvas-accent" /></div>
            <div>
              <h2 className="text-sm font-semibold text-canvas-text">Import “{title}”</h2>
              <p className="text-[11px] text-canvas-muted">{n} blocks · {e} links{f.partial ? ' · selection' : ''} · exported {new Date(f.exportedAt).toLocaleString()}</p>
            </div>
          </div>
          <button onClick={close} aria-label="Cancel import" className="p-1 rounded-lg text-canvas-muted hover:text-canvas-text"><X className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button autoFocus onClick={() => run('replace')} className="text-left p-3 rounded-xl border border-canvas-border hover:border-canvas-accent/60 bg-canvas-bg/40">
            <div className="text-xs font-medium text-canvas-text">Replace</div>
            <div className="text-[10px] text-canvas-muted mt-0.5">Restore exactly, including view and agent state.{hasContent ? ' Current canvas is replaced (Undo restores it).' : ''}</div>
          </button>
          <button onClick={() => run('merge')} className="text-left p-3 rounded-xl border border-canvas-border hover:border-canvas-accent/60 bg-canvas-bg/40">
            <div className="text-xs font-medium text-canvas-text">Merge</div>
            <div className="text-[10px] text-canvas-muted mt-0.5">Add beside current content with new ids; keep its links.</div>
          </button>
        </div>
      </div>
    </div>
  );
}
