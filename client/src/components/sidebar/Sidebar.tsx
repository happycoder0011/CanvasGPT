import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown, ChevronRight, Download, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, PanelLeftClose, PanelLeftOpen,
  Pencil, Sparkles, Trash2, Upload, MessageSquare, ExternalLink,
} from 'lucide-react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { childrenOf, canvasesIn, type WsNode } from '@/lib/workspace/tree';
import { beginImport, exportWorkspace } from '@/lib/io/importExport';
import { cn } from '@/lib/utils';
import { NodeBadge } from './NodeBadge';
import { useDialogEscape } from '@/hooks/useDialogEscape';
import { TemplatePicker } from '@/components/templates/TemplatePicker';
import { getTemplate, type TemplateId } from '@/lib/templates';
import { EMPTY_BOOK } from '@/stores/canvas.store';
import { CloseButton } from '@/components/ui/CloseButton';
import { CanvasCreateBlockedError } from '@/lib/cloud/canvasGate';
import { startGoogleSignIn } from '@/lib/cloud/api';

const DND_TYPE = 'application/x-canvasgpt-node';

/**
 * Collapsible left sidebar: a single toggle (plus the open canvas's name) when
 * collapsed, which is the default, so the canvas stays full-screen.
 */
export function Sidebar() {
  const open = useWorkspaceStore((s) => s.sidebarOpen);
  const setOpen = useWorkspaceStore((s) => s.setSidebarOpen);
  const activeName = useWorkspaceStore((s) => (s.activeId ? s.index.nodes[s.activeId]?.name : '') ?? '');

  if (!open) {
    return (
      <div className="absolute top-4 left-4 z-40 flex items-center gap-2">
        <button
          type="button"
          data-testid="sidebar-toggle"
          aria-label="Open canvases sidebar"
          title="Canvases"
          onClick={() => setOpen(true)}
          className="btn btn-secondary w-9 h-9 p-0 rounded-xl shadow-lg text-canvas-muted"
        >
          <PanelLeftOpen className="w-4 h-4" aria-hidden />
        </button>
        <span data-testid="current-canvas-name" className="text-xs text-canvas-muted max-w-[180px] truncate select-none max-sm:hidden">{activeName}</span>
      </div>
    );
  }
  return <SidebarPanel close={() => setOpen(false)} />;
}

function SidebarPanel({ close }: { close: () => void }) {
  const index = useWorkspaceStore((s) => s.index);
  const ws = useWorkspaceStore.getState;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<WsNode | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dropRoot, setDropRoot] = useState(false);
  const [createParent, setCreateParent] = useState<string | null | false>(false);
  const [createTemplate, setCreateTemplate] = useState<TemplateId>('book');
  const [createTitle, setCreateTitle] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  const toast = useUIStore.getState().toast;

  const newCanvas = (parentId: string | null = null) => {
    setCreateTemplate('book');
    setCreateTitle('');
    setCreateParent(parentId);
  };

  const confirmCreate = async () => {
    if (createParent === false) return;
    try {
      const tmpl = getTemplate(createTemplate);
      const name = createTitle.trim() || tmpl.name;
      const id = await ws().createCanvas(createParent, name, {
        data: {
          book: { ...EMPTY_BOOK, templateId: createTemplate, canvasTitle: name },
        },
      });
      setCreateParent(false);
      setRenamingId(id);
    } catch (e) {
      if (e instanceof CanvasCreateBlockedError) {
        toast(e.message, 'info');
        try {
          await startGoogleSignIn();
        } catch (signInErr) {
          toast(signInErr instanceof Error ? signInErr.message : 'Sign-in failed', 'error');
        }
        return;
      }
      const msg = e instanceof Error ? e.message : 'Could not create canvas';
      toast(msg, 'info');
    }
  };
  const newFolder = async (parentId: string | null = null) => {
    const id = await ws().createFolder(parentId);
    setRenamingId(id);
  };

  return (
    <aside
      data-testid="sidebar"
      className="absolute top-0 left-0 bottom-0 z-50 w-64 bg-canvas-surface border-r border-canvas-border flex flex-col"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-3 py-3 border-b border-canvas-line">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-md border border-canvas-border bg-canvas-bg flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5 text-canvas-accent" />
          </div>
          <span className="text-canvas-text text-sm font-semibold tracking-tight">CanvasGPT</span>
        </div>
        <button type="button" aria-label="Collapse sidebar" data-testid="sidebar-close" onClick={close} className="btn-close">
          <PanelLeftClose className="w-4 h-4" aria-hidden />
        </button>
      </div>

      <div className="flex items-center gap-1 px-2 py-2">
        <IconBtn label="New canvas" testId="new-canvas" onClick={() => void newCanvas(null)}><FilePlus2 className="w-4 h-4" /></IconBtn>
        <IconBtn label="New folder" testId="new-folder" onClick={() => void newFolder(null)}><FolderPlus className="w-4 h-4" /></IconBtn>
        <div className="flex-1" />
        <IconBtn label="Import file" onClick={() => importRef.current?.click()}><Upload className="w-4 h-4" /></IconBtn>
        <IconBtn
          label="Export whole workspace"
          testId="export-workspace"
          onClick={async () => { const r = await exportWorkspace(null); toast(`Exported ${r.filename}`, 'success'); }}
        >
          <Download className="w-4 h-4" />
        </IconBtn>
        <input ref={importRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void beginImport(f); }} />
      </div>

      <div
        data-testid="sidebar-tree"
        className={cn('flex-1 overflow-y-auto px-1.5 pb-3', dropRoot && 'bg-canvas-accent/5')}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_TYPE)) { e.preventDefault(); setDropRoot(true); } }}
        onDragLeave={() => setDropRoot(false)}
        onDrop={(e) => {
          setDropRoot(false);
          const id = e.dataTransfer.getData(DND_TYPE);
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          void ws().move(id, null).catch((err: Error) => toast(err.message, 'error'));
        }}
      >
        <TreeLevel
          parentId={null}
          depth={0}
          index={index}
          collapsed={collapsed}
          toggle={(id) => setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; })}
          renamingId={renamingId}
          setRenamingId={setRenamingId}
          onDelete={setConfirm}
          onNewCanvas={(pid) => void newCanvas(pid)}
          onNewFolder={(pid) => void newFolder(pid)}
        />
      </div>

      <div className="px-3 py-2 border-t border-canvas-line flex items-center justify-between text-xs text-canvas-muted">
        <a href="https://sheetal.me" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 hover:text-canvas-accent">
          Built by Sheetal <ExternalLink className="w-2.5 h-2.5" />
        </a>
        <a href="mailto:sheetalsinghnew@gmail.com?subject=CanvasGPT%20Feedback" className="inline-flex items-center gap-1 hover:text-canvas-accent">
          <MessageSquare className="w-3 h-3" /> Feedback
        </a>
      </div>

      {confirm && <ConfirmDelete node={confirm} close={() => setConfirm(null)} />}
      {createParent !== false && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4"
          data-testid="create-canvas-dialog"
          onClick={() => setCreateParent(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New canvas"
            className="w-[min(420px,100%)] rounded-2xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-canvas-text">New canvas</h2>
                <p className="mt-1 text-xs text-canvas-muted">Pick a template. You can rename labels later in Settings.</p>
              </div>
              <CloseButton onClick={() => setCreateParent(false)} label="Cancel new canvas" />
            </div>
            <TemplatePicker value={createTemplate} onChange={setCreateTemplate} compact />
            <div>
              <label className="text-xs text-canvas-muted" htmlFor="new-canvas-title">Title</label>
              <input
                id="new-canvas-title"
                data-testid="new-canvas-title"
                className="mt-1 w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-sm"
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder={getTemplate(createTemplate).name}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-quiet text-xs" onClick={() => setCreateParent(false)}>Cancel</button>
              <button type="button" data-testid="confirm-create-canvas" className="btn btn-primary text-xs" onClick={() => void confirmCreate()}>
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

function IconBtn({ label, onClick, children, testId }: { label: string; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button type="button" aria-label={label} title={label} data-testid={testId} onClick={onClick} className="btn-icon p-1.5">
      {children}
    </button>
  );
}

interface LevelProps {
  parentId: string | null;
  depth: number;
  index: ReturnType<typeof useWorkspaceStore.getState>['index'];
  collapsed: Set<string>;
  toggle: (id: string) => void;
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
  onDelete: (n: WsNode) => void;
  onNewCanvas: (parentId: string) => void;
  onNewFolder: (parentId: string) => void;
}

function TreeLevel(props: LevelProps) {
  const kids = childrenOf(props.index, props.parentId);
  if (props.parentId === null && kids.length === 0) return <p className="text-xs text-canvas-muted px-2 py-3">No canvases yet.</p>;
  return (
    <ul role={props.parentId === null ? 'tree' : 'group'}>
      {kids.map((n) => (
        <li key={n.id} role="treeitem" aria-expanded={n.type === 'folder' ? !props.collapsed.has(n.id) : undefined}>
          <TreeRow node={n} {...props} />
          {n.type === 'folder' && !props.collapsed.has(n.id) && <TreeLevel {...props} parentId={n.id} depth={props.depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

function TreeRow({ node, depth, collapsed, toggle, renamingId, setRenamingId, onDelete, onNewCanvas, onNewFolder }: LevelProps & { node: WsNode }) {
  const active = useWorkspaceStore((s) => s.activeId === node.id);
  const [over, setOver] = useState(false);
  const isFolder = node.type === 'folder';
  const ws = useWorkspaceStore.getState;
  const toast = useUIStore.getState().toast;
  const renaming = renamingId === node.id;

  return (
    <div
      data-testid={`ws-node-${node.type}`}
      data-node-id={node.id}
      data-name={node.name}
      data-active={active ? 'true' : undefined}
      draggable={!renaming}
      onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, node.id); e.dataTransfer.effectAllowed = 'move'; }}
      onDragOver={(e) => { if (isFolder && e.dataTransfer.types.includes(DND_TYPE)) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!isFolder) return;
        const id = e.dataTransfer.getData(DND_TYPE);
        if (!id || id === node.id) return;
        e.preventDefault();
        e.stopPropagation();
        void ws().move(id, node.id).catch((err: Error) => toast(err.message, 'error'));
      }}
      onClick={() => { if (isFolder) toggle(node.id); else void ws().openCanvas(node.id); }}
      onDoubleClick={() => setRenamingId(node.id)}
      className={cn(
        'group flex items-center gap-1.5 pr-1 py-1 rounded-lg cursor-pointer text-xs select-none',
        active ? 'bg-canvas-accent/15 text-canvas-text' : 'text-canvas-muted hover:bg-canvas-border/25 hover:text-canvas-text',
        over && 'ring-1 ring-canvas-accent/60 bg-canvas-accent/10',
      )}
      style={{ paddingLeft: 6 + depth * 14 }}
    >
      {isFolder ? (
        <>
          {collapsed.has(node.id) ? <ChevronRight className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
          {collapsed.has(node.id) ? <Folder className="w-3.5 h-3.5 shrink-0" /> : <FolderOpen className="w-3.5 h-3.5 shrink-0" />}
        </>
      ) : (
        <FileText className={cn('w-3.5 h-3.5 shrink-0 ml-[18px]', active && 'text-canvas-accent')} />
      )}
      {renaming ? (
        <RenameInput node={node} done={() => setRenamingId(null)} />
      ) : (
        <span className="flex-1 truncate">{node.name}</span>
      )}
      {!renaming && <NodeBadge node={node} />}
      {!renaming && (
        <span className="hidden group-hover:flex items-center" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {isFolder && (
            <>
              <RowBtn label="New canvas in folder" onClick={() => onNewCanvas(node.id)}><FilePlus2 className="w-3 h-3" /></RowBtn>
              <RowBtn label="New subfolder" onClick={() => onNewFolder(node.id)}><FolderPlus className="w-3 h-3" /></RowBtn>
              <RowBtn label="Export folder" onClick={async () => { const r = await exportWorkspace(node.id); toast(`Exported ${r.filename}`, 'success'); }}><Download className="w-3 h-3" /></RowBtn>
            </>
          )}
          <RowBtn label="Rename" onClick={() => setRenamingId(node.id)}><Pencil className="w-3 h-3" /></RowBtn>
          <RowBtn label="Delete" onClick={() => onDelete(node)}><Trash2 className="w-3 h-3" /></RowBtn>
        </span>
      )}
    </div>
  );
}

function RowBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn('btn-icon p-1', label === 'Delete' && 'text-red-700 hover:text-red-800 hover:bg-red-500/10')}
    >
      {children}
    </button>
  );
}

function RenameInput({ node, done }: { node: WsNode; done: () => void }) {
  const [v, setV] = useState(node.name);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = () => {
    if (finished.current) return;
    finished.current = true;
    if (v.trim() && v.trim() !== node.name) void useWorkspaceStore.getState().rename(node.id, v);
    done();
  };
  return (
    <input
      ref={ref}
      aria-label="Name"
      data-testid="rename-input"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') { finished.current = true; done(); }
      }}
      className="flex-1 min-w-0 bg-canvas-bg text-canvas-text text-xs rounded px-1.5 py-0.5 border border-canvas-accent/50"
    />
  );
}

function ConfirmDelete({ node, close }: { node: WsNode; close: () => void }) {
  const index = useWorkspaceStore((s) => s.index);
  const n = node.type === 'folder' ? canvasesIn(index, node.id).length : 1;
  const onClose = useCallback(() => close(), [close]);
  useDialogEscape(true, onClose);
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div role="alertdialog" aria-modal="true" aria-label="Confirm delete" data-testid="confirm-delete" className="w-[min(340px,100%)] bg-canvas-surface border border-canvas-border rounded-2xl p-5 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-sm font-semibold text-canvas-text">Delete “{node.name}”?</h2>
        <p className="text-xs text-canvas-muted">
          {node.type === 'folder' ? `This deletes the folder and ${n} canvas${n === 1 ? '' : 'es'} inside it.` : 'This deletes the canvas and everything on it.'} This can’t be undone; export first to keep a copy.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" autoFocus onClick={onClose} className="btn btn-quiet text-xs">Cancel</button>
          <button
            type="button"
            data-testid="confirm-delete-btn"
            onClick={async () => { onClose(); await useWorkspaceStore.getState().remove(node.id); useUIStore.getState().toast(`Deleted “${node.name}”`); }}
            className="btn btn-danger text-xs"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
