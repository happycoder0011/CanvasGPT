import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { pathOf } from '@/lib/workspace/tree';
import { cn } from '@/lib/utils';

/** Cmd/Ctrl+K with no single block selected: jump to any canvas by name. */
export function QuickSwitcher() {
  const open = useUIStore((s) => s.switcherOpen);
  if (!open) return null;
  return <SwitcherBody />;
}

function SwitcherBody() {
  const index = useWorkspaceStore((s) => s.index);
  const activeId = useWorkspaceStore((s) => s.activeId);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const close = () => useUIStore.getState().setSwitcherOpen(false);
  const items = useMemo(() => {
    const all = Object.values(index.nodes).filter((n) => n.type === 'canvas')
      .map((n) => ({ n, path: pathOf(index, n.id).join(' / ') }))
      .sort((a, b) => (b.n.lastActive ?? 0) - (a.n.lastActive ?? 0));
    const needle = q.trim().toLowerCase();
    return needle ? all.filter((x) => x.path.toLowerCase().includes(needle)) : all;
  }, [index, q]);
  const go = (id: string | undefined) => { if (id) void useWorkspaceStore.getState().openCanvas(id); close(); };

  return (
    <div className="fixed inset-0 z-[115] flex items-start justify-center pt-[18vh] bg-black/40" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Switch canvas" data-testid="quick-switcher" className="w-[440px] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-canvas-line">
          <Search className="w-4 h-4 text-canvas-muted" />
          <input
            autoFocus
            aria-label="Switch canvas"
            value={q}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') close();
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              if (e.key === 'Enter') go(items[sel]?.n.id);
            }}
            placeholder="Switch to canvas…"
            className="flex-1 bg-transparent text-sm text-canvas-text placeholder:text-canvas-muted"
          />
        </div>
        <ul className="max-h-72 overflow-y-auto p-1">
          {items.length === 0 && <li className="px-3 py-2 text-xs text-canvas-muted">No matching canvas</li>}
          {items.map((x, i) => (
            <li key={x.n.id}>
              <button
                onMouseEnter={() => setSel(i)}
                onClick={() => go(x.n.id)}
                className={cn('w-full text-left px-3 py-1.5 rounded-lg text-xs flex justify-between gap-3', i === sel ? 'bg-canvas-accent/15 text-canvas-text' : 'text-canvas-muted')}
              >
                <span className="truncate">{x.path}</span>
                {x.n.id === activeId && <span className="text-xs text-canvas-accent shrink-0">open</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
