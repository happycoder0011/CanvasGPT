import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Clock, Loader2, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { noteQueue } from '@/lib/agent/runtime';
import type { QueueItem } from '@/lib/agent/noteQueue';
import { useNoteQueue, useNow } from '@/hooks/useNoteQueue';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { cn } from '@/lib/utils';

const PREVIEW_CHARS = 34;
export const preview = (text: string, n = PREVIEW_CHARS) => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};

function statusText(item: QueueItem, now: number): string {
  if (item.status === 'processing') {
    const left = item.waitUntil ? Math.ceil((item.waitUntil - now) / 1000) : 0;
    return left > 0 ? `waiting ${left}s` : 'processing';
  }
  if (item.status === 'failed') return 'failed';
  if (item.status === 'done') return 'done';
  return 'queued';
}

function StatusIcon({ item, waiting }: { item: QueueItem; waiting: boolean }) {
  const c = 'w-3 h-3 shrink-0';
  if (item.status === 'processing') return waiting ? <Clock className={cn(c, 'text-amber-300')} aria-hidden /> : <Loader2 className={cn(c, 'animate-spin text-canvas-accent')} aria-hidden />;
  if (item.status === 'done') return <Check className={cn(c, 'text-green-400')} aria-hidden />;
  if (item.status === 'failed') return <AlertCircle className={cn(c, 'text-red-400')} aria-hidden />;
  return <Clock className={cn(c, 'text-canvas-muted')} aria-hidden />;
}

/**
 * The note queue above the input: one chip per note with its status. Click a chip to read the
 * whole note; queued notes can be edited or removed, failed ones retried or removed.
 */
export function NoteQueueStrip() {
  const { items, paused, pauseReason } = useNoteQueue();
  const activeId = useWorkspaceStore((s) => s.activeId);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [editMsg, setEditMsg] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);

  const visible = items.filter((i) => i.canvasId === null || i.canvasId === activeId);
  const hiddenCount = items.length - visible.length;
  const open = visible.find((i) => i.id === openId) ?? null;
  const now = useNow(visible.some((i) => i.waitUntil));

  // Close the detail when its note goes away or starts running while being edited.
  useEffect(() => {
    if (openId && !open) { setOpenId(null); setEditing(false); }
    else if (editing && open && open.status !== 'queued') { setEditing(false); setEditMsg('Already started'); }
  }, [openId, open, editing]);
  useEffect(() => { if (editing) editRef.current?.focus(); }, [editing]);

  if (visible.length === 0 && !paused && hiddenCount === 0) return null;

  const pending = visible.filter((i) => i.status === 'queued' || i.status === 'processing').length;
  const toggle = (id: string) => { setEditing(false); setEditMsg(''); setOpenId((cur) => (cur === id ? null : id)); };
  const pausedLabel = pauseReason === 'auth' ? 'Paused: key rejected' : pauseReason === 'nokey' ? 'Paused: add an AI key' : 'Paused';

  return (
    <div data-testid="queue-strip" className="pointer-events-auto w-full flex flex-col gap-1.5 px-3 py-2 rounded-2xl border border-canvas-border/60 bg-canvas-surface/90 backdrop-blur-md shadow-xl" aria-label="Note queue">
      <div className="flex items-center gap-2 text-[11px] text-canvas-muted">
        <span data-testid="queue-count" className="font-medium text-canvas-text/90">
          Queue · {pending}
        </span>
        {paused && <span data-testid="queue-paused" className="text-amber-300">{pausedLabel}</span>}
        {hiddenCount > 0 && <span data-testid="queue-other" className="text-canvas-muted/70">+{hiddenCount} on other canvases</span>}
        <span className="flex-1" />
        {paused ? (
          <button type="button" data-testid="queue-resume" onClick={() => noteQueue.resume()} className="flex items-center gap-1 px-2 py-0.5 rounded-full border border-canvas-border/60 hover:bg-canvas-border/30 text-canvas-text">
            <Play className="w-3 h-3" aria-hidden /> Resume
          </button>
        ) : (
          <button type="button" data-testid="queue-pause" onClick={() => noteQueue.pause()} className="flex items-center gap-1 px-2 py-0.5 rounded-full border border-canvas-border/60 hover:bg-canvas-border/30 text-canvas-text" title="Finishes the current note, then holds the rest">
            <Pause className="w-3 h-3" aria-hidden /> Pause
          </button>
        )}
      </div>

      <ul className="flex flex-wrap gap-1 max-h-[112px] overflow-y-auto" data-testid="queue-chips">
        {visible.map((item) => {
          const waiting = item.status === 'processing' && !!item.waitUntil && item.waitUntil > now;
          return (
            <li key={item.id} className="min-w-0">
              <button
                type="button"
                data-testid="queue-chip"
                data-status={item.status}
                data-id={item.id}
                aria-expanded={openId === item.id}
                title={item.text}
                onClick={() => toggle(item.id)}
                className={cn(
                  'flex items-center gap-1.5 max-w-[230px] px-2 py-1 rounded-full border text-[11px] bg-canvas-bg/60 transition-colors',
                  item.status === 'failed' ? 'border-red-500/40 text-red-200' : item.status === 'processing' ? 'border-canvas-accent/60 text-canvas-text' : 'border-canvas-border/60 text-canvas-muted hover:text-canvas-text',
                  item.status === 'done' && 'queue-done',
                  openId === item.id && 'ring-1 ring-canvas-accent/60',
                )}
              >
                <StatusIcon item={item} waiting={waiting} />
                <span className="truncate">{preview(item.text)}</span>
                {(item.status !== 'queued' || waiting) && <span data-testid="queue-chip-status" className="shrink-0 text-[10px] opacity-80">{statusText(item, now)}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {open && (
        <div data-testid="queue-detail" className="rounded-xl border border-canvas-border/60 bg-canvas-surface/95 backdrop-blur-md p-2.5 text-xs text-canvas-text space-y-2 shadow-xl" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setOpenId(null); }}>
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-canvas-muted">
            <span data-testid="queue-detail-status">{statusText(open, now)}</span>
            <span className="flex-1" />
            <button type="button" aria-label="Close" onClick={() => setOpenId(null)} className="p-0.5 rounded hover:bg-canvas-border/30"><X className="w-3 h-3" /></button>
          </div>
          {editing ? (
            <textarea
              ref={editRef}
              data-testid="queue-edit-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              aria-label="Edit note"
              className="w-full resize-y bg-canvas-bg/60 rounded-lg border border-canvas-border/60 focus:border-canvas-accent/60 outline-none p-2 text-xs"
            />
          ) : (
            <p data-testid="queue-detail-text" className="whitespace-pre-wrap break-words max-h-40 overflow-auto">{open.text}</p>
          )}
          {open.status === 'failed' && open.error && <p data-testid="queue-error" className="text-red-300">Failed: {open.error}</p>}
          {editMsg && <p className="text-amber-300">{editMsg}</p>}
          <div className="flex flex-wrap gap-1.5">
            {open.status === 'queued' && !editing && (
              <button type="button" data-testid="queue-edit" onClick={() => { setDraft(open.text); setEditMsg(''); setEditing(true); }} className="px-2 py-1 rounded-lg border border-canvas-border/60 hover:bg-canvas-border/30">Edit</button>
            )}
            {editing && (
              <>
                <button type="button" data-testid="queue-edit-save" onClick={() => { if (noteQueue.edit(open.id, draft)) { setEditing(false); setEditMsg(''); } else setEditMsg(draft.trim() ? 'Already started' : 'A note cannot be empty'); }} className="px-2 py-1 rounded-lg bg-canvas-accent text-white">Save</button>
                <button type="button" onClick={() => setEditing(false)} className="px-2 py-1 rounded-lg border border-canvas-border/60 hover:bg-canvas-border/30">Cancel</button>
              </>
            )}
            {open.status === 'failed' && (
              <button type="button" data-testid="queue-retry" onClick={() => { noteQueue.retry(open.id); setOpenId(null); }} className="flex items-center gap-1 px-2 py-1 rounded-lg bg-canvas-accent text-white">
                <RotateCcw className="w-3 h-3" aria-hidden /> Retry
              </button>
            )}
            {(open.status === 'queued' || open.status === 'failed') && !editing && (
              <button type="button" data-testid="queue-remove" onClick={() => { noteQueue.remove(open.id); setOpenId(null); }} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10">
                <Trash2 className="w-3 h-3" aria-hidden /> Remove
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
