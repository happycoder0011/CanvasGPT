import React, { useCallback } from 'react';
import { FileUp } from 'lucide-react';
import { useUIStore, type PendingImport } from '@/stores/ui.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { applyMerge, applyReplace, importAsNewCanvas, importWorkspace } from '@/lib/io/importExport';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';

function Option({ title, desc, onClick, autoFocus }: { title: string; desc: string; onClick: () => void; autoFocus?: boolean }) {
  return (
    <button type="button" autoFocus={autoFocus} onClick={onClick} className="btn btn-secondary w-full text-left p-3 rounded-xl justify-start items-start h-auto">
      <span className="block">
        <span className="block text-xs font-medium text-canvas-text">{title}</span>
        <span className="block text-xs text-canvas-muted mt-0.5 font-normal">{desc}</span>
      </span>
    </button>
  );
}

export function ImportDialog() {
  const pending = useUIStore((s) => s.pendingImport);
  const hasContent = useCanvasStore((s) => Object.keys(s.blocks).length > 0);
  const close = useCallback(() => useUIStore.getState().setPendingImport(null), []);
  useDialogEscape(!!pending, close);
  if (!pending) return null;

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import"
        data-testid="import-dialog"
        className="w-[min(440px,100%)] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl p-5 space-y-4"
        onClick={(ev) => ev.stopPropagation()}
      >
        {pending.kind === 'canvas' ? <CanvasImport p={pending} hasContent={hasContent} close={close} /> : <WorkspaceImport p={pending} close={close} />}
      </div>
    </div>
  );
}

function Header({ title, sub, close }: { title: string; sub: string; close: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center shrink-0"><FileUp className="w-4 h-4 text-canvas-accent" /></div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-canvas-text">{title}</h2>
          <p className="text-xs text-canvas-muted">{sub}</p>
        </div>
      </div>
      <CloseButton onClick={close} label="Cancel import" />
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
      <p className="text-xs text-canvas-muted">The folders and canvases are recreated in a new top-level folder. Nothing existing is changed.</p>
      <div className="grid grid-cols-1 gap-2">
        <Option autoFocus title="Import into the sidebar" desc="Adds a new folder with everything inside." onClick={() => void run()} />
      </div>
    </>
  );
}
