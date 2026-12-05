import React from 'react';
import { FileUp, X } from 'lucide-react';
import { useUIStore, type PendingImport } from '@/stores/ui.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { applyMerge, applyReplace, importAsNewCanvas, importWorkspace } from '@/lib/io/importExport';

function Option({ title, desc, onClick, autoFocus }: { title: string; desc: string; onClick: () => void; autoFocus?: boolean }) {
  return (
    <button autoFocus={autoFocus} onClick={onClick} className="text-left p-3 rounded-xl border border-canvas-border hover:border-canvas-accent/60 bg-canvas-bg/40">
      <div className="text-xs font-medium text-canvas-text">{title}</div>
      <div className="text-[10px] text-canvas-muted mt-0.5">{desc}</div>
    </button>
  );
}

export function ImportDialog() {
  const pending = useUIStore((s) => s.pendingImport);
  const hasContent = useCanvasStore((s) => Object.keys(s.blocks).length > 0);
  const close = () => useUIStore.getState().setPendingImport(null);
  if (!pending) return null;

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={close}>
      <div
        role="dialog"
        aria-label="Import"
        data-testid="import-dialog"
        className="w-[440px] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl p-5 space-y-4"
        onClick={(ev) => ev.stopPropagation()}
        onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === 'Escape') close(); }}
      >
        {pending.kind === 'canvas' ? <CanvasImport p={pending} hasContent={hasContent} close={close} /> : <WorkspaceImport p={pending} close={close} />}
      </div>
    </div>
  );
}

function Header({ title, sub, close }: { title: string; sub: string; close: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center"><FileUp className="w-4 h-4 text-canvas-accent" /></div>
        <div>
          <h2 className="text-sm font-semibold text-canvas-text">{title}</h2>
          <p className="text-[11px] text-canvas-muted">{sub}</p>
        </div>
      </div>
      <button onClick={close} aria-label="Cancel import" className="p-1 rounded-lg text-canvas-muted hover:text-canvas-text"><X className="w-4 h-4" /></button>
    </div>
  );
}

function CanvasImport({ p, hasContent, close }: { p: Extract<PendingImport, { kind: 'canvas' }>; hasContent: boolean; close: () => void }) {
  const f = p.file;
  const n = Object.keys(f.canvas.blocks).length;
  const title = f.agent.book.title || f.name || p.filename;
  const ui = useUIStore.getState();
  const run = async (mode: 'replace' | 'merge' | 'new') => {
    close();
    if (mode === 'replace') { applyReplace(f); ui.toast(`Restored “${title}” (${n} blocks)`, 'success'); }
    else if (mode === 'merge') { const r = applyMerge(f); ui.highlight(r.ids); ui.toast(`Merged ${r.ids.length} blocks${r.adoptedBook ? ' and the book state' : ''}`, 'success'); }
    else { await importAsNewCanvas(f); ui.toast(`Opened “${title}” as a new canvas`, 'success'); }
  };
  return (
    <>
      <Header close={close} title={`Import “${title}”`} sub={`${n} blocks · ${f.canvas.connections.length} links${f.partial ? ' · selection' : ''} · exported ${new Date(f.exportedAt).toLocaleString()}`} />
      <div className="grid grid-cols-3 gap-2">
        <Option autoFocus title="Replace" desc={`Restore exactly into this canvas, incl. view and agent state.${hasContent ? ' Undo restores the current one.' : ''}`} onClick={() => void run('replace')} />
        <Option title="Merge" desc="Add beside current content with new ids; keep its links." onClick={() => void run('merge')} />
        <Option title="New canvas" desc="Open it as a separate canvas in this folder." onClick={() => void run('new')} />
      </div>
    </>
  );
}

function WorkspaceImport({ p, close }: { p: Extract<PendingImport, { kind: 'workspace' }>; close: () => void }) {
  const f = p.file;
  const folders = f.tree.nodes.filter((n) => n.type === 'folder').length;
  const canvases = f.tree.nodes.length - folders;
  const run = async () => {
    close();
    const plan = await importWorkspace(f);
    useWorkspaceStore.getState().setSidebarOpen(true);
    useUIStore.getState().toast(`Imported “${plan.index.nodes[plan.rootId]!.name}”: ${canvases} canvases, ${folders} folders`, 'success');
  };
  return (
    <>
      <Header close={close} title={`Import “${f.name}”`} sub={`${canvases} canvases · ${folders} folders · exported ${new Date(f.exportedAt).toLocaleString()}`} />
      <p className="text-[11px] text-canvas-muted">The folders and canvases are recreated in a new top-level folder. Nothing existing is changed.</p>
      <div className="grid grid-cols-1 gap-2">
        <Option autoFocus title="Import into the sidebar" desc="Adds a new folder with everything inside." onClick={() => void run()} />
      </div>
    </>
  );
}
