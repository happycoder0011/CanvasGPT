import React from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useInlineChatStore } from '@/stores/inline-chat.store';
import { Sparkles, Trash2, Copy, ArrowUpToLine, ArrowDownToLine } from 'lucide-react';
import { nodeTitle } from '@/lib/agent/serialize';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { CloseButton } from '@/components/ui/CloseButton';

function truncateTitle(s: string, n = 36): string {
  const t = s.trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

export function Inspector() {
  const selectedBlockIds = useCanvasStore((s) => s.selectedBlockIds);
  // Only the single selected block (not the whole map), so unrelated edits don't re-render the panel.
  const soleBlock = useCanvasStore((s) => (s.selectedBlockIds.length === 1 ? s.blocks[s.selectedBlockIds[0]!] : undefined));
  const duplicateBlock = useCanvasStore((s) => s.duplicateBlock);
  const bringToFront = useCanvasStore((s) => s.bringToFront);
  const sendToBack = useCanvasStore((s) => s.sendToBack);
  const openChat = useInlineChatStore((s) => s.openChat);
  const selectedConnectionId = useCanvasStore((s) => s.selectedConnectionId);
  const connection = useCanvasStore((s) => (
    s.selectedConnectionId ? s.connections.find((c) => c.id === s.selectedConnectionId) : undefined
  ));
  const sourceBlock = useCanvasStore((s) => (connection ? s.blocks[connection.sourceId] : undefined));
  const targetBlock = useCanvasStore((s) => (connection ? s.blocks[connection.targetId] : undefined));
  const removeConnection = useCanvasStore((s) => s.removeConnection);
  const deselectAll = useCanvasStore((s) => s.deselectAll);

  const selectedIds = selectedBlockIds;

  if (selectedConnectionId && connection) {
    const fromTitle = sourceBlock ? truncateTitle(nodeTitle(sourceBlock)) : 'Unknown';
    const toTitle = targetBlock ? truncateTitle(nodeTitle(targetBlock)) : 'Unknown';
    const relation = connection.relation || connection.label || 'relates to';
    return (
      <div
        data-testid="connection-inspector"
        className="absolute right-4 top-20 z-30 w-64 bg-canvas-surface border border-canvas-border rounded-xl p-4 shadow-lg max-sm:top-auto max-sm:bottom-28 max-sm:right-3 max-sm:w-[min(16rem,calc(100vw-1.5rem))]"
      >
        <div className="flex items-start justify-between gap-2">
          <p className="text-canvas-text text-xs font-medium">Connection</p>
          <CloseButton onClick={() => deselectAll()} label="Deselect connection" />
        </div>
        <p className="mt-3 text-sm text-canvas-text leading-snug" data-testid="connection-endpoints">
          <span className="font-medium">{fromTitle}</span>
          <span className="text-canvas-muted"> → </span>
          <span className="font-medium">{toTitle}</span>
        </p>
        <p className="mt-1 text-xs text-canvas-muted capitalize" data-testid="connection-relation">
          {relation.replace(/-/g, ' ')}
        </p>
        <button
          type="button"
          onClick={() => removeConnection(selectedConnectionId)}
          className="btn btn-danger-quiet mt-3 w-full justify-start text-xs"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden />
          Delete link
        </button>
        <p className="mt-2 text-xs text-canvas-muted">Or press Delete / Backspace</p>
      </div>
    );
  }

  // Empty canvas: hide the help panel — shortcuts live under ? in the toolbar.
  if (selectedIds.length === 0) return null;

  if (selectedIds.length > 1) {
    return (
      <div className="absolute right-4 top-20 z-30 w-56 bg-canvas-surface border border-canvas-border rounded-xl p-4 shadow-lg max-sm:top-auto max-sm:bottom-28 max-sm:right-3 max-sm:w-[min(14rem,calc(100vw-1.5rem))]">
        <div className="flex items-start justify-between gap-2">
          <p className="text-canvas-text text-xs font-medium">{selectedIds.length} blocks selected</p>
          <CloseButton onClick={() => deselectAll()} label="Clear selection" />
        </div>
      </div>
    );
  }

  const blockId = selectedIds[0]!;
  const block = soleBlock;
  if (!block) return null;

  const kind = isNoteKind(block.meta.kind) ? block.meta.kind : undefined;
  const kindLabel = kind ? (KIND_META[kind]?.label ?? kind) : block.type;
  const title = truncateTitle(nodeTitle(block), 40);

  const handleAIChat = () => {
    openChat({
      blockId: block.id,
      selectionRange: null,
      selectedContent: block.content,
      position: {
        x: block.position.x + block.size.width + 16,
        y: block.position.y,
      },
    });
  };

  return (
    <div
      data-testid="block-inspector"
      className="absolute right-4 top-20 z-30 w-56 bg-canvas-surface border border-canvas-border rounded-xl shadow-lg overflow-hidden max-sm:top-auto max-sm:bottom-28 max-sm:right-3 max-sm:w-[min(14rem,calc(100vw-1.5rem))]"
    >
      <div className="p-3 border-b border-canvas-line flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-canvas-text capitalize">{kindLabel}</div>
          <div className="text-xs text-canvas-muted mt-1 truncate" title={nodeTitle(block)}>{title}</div>
        </div>
        <CloseButton onClick={() => deselectAll()} label="Deselect block" />
      </div>

      <div className="p-3 border-b border-canvas-line grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs text-canvas-muted">X</label>
          <div className="text-xs text-canvas-text font-mono">{Math.round(block.position.x)}</div>
        </div>
        <div>
          <label className="text-xs text-canvas-muted">Y</label>
          <div className="text-xs text-canvas-text font-mono">{Math.round(block.position.y)}</div>
        </div>
        <div>
          <label className="text-xs text-canvas-muted">W</label>
          <div className="text-xs text-canvas-text font-mono">{Math.round(block.size.width)}</div>
        </div>
        <div>
          <label className="text-xs text-canvas-muted">H</label>
          <div className="text-xs text-canvas-text font-mono">{Math.round(block.size.height)}</div>
        </div>
      </div>

      <div className="p-2 space-y-1">
        <button
          type="button"
          onClick={handleAIChat}
          className="btn btn-quiet w-full justify-start text-xs text-canvas-accent hover:bg-canvas-accent/10"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden />
          AI Edit (⌘K)
        </button>
        <button
          type="button"
          onClick={() => duplicateBlock(blockId)}
          className="btn btn-quiet w-full justify-start text-xs"
        >
          <Copy className="w-3.5 h-3.5" aria-hidden />
          Duplicate
        </button>
        <button
          type="button"
          onClick={() => bringToFront(blockId)}
          className="btn btn-quiet w-full justify-start text-xs"
        >
          <ArrowUpToLine className="w-3.5 h-3.5" aria-hidden />
          Bring to front
        </button>
        <button
          type="button"
          onClick={() => sendToBack(blockId)}
          className="btn btn-quiet w-full justify-start text-xs"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden />
          Send to back
        </button>
        <button
          type="button"
          onClick={() => useCanvasStore.getState().deleteBlock(blockId)}
          className="btn btn-danger-quiet w-full justify-start text-xs"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden />
          Delete
        </button>
        <p className="px-2 pt-1 text-[10px] text-canvas-muted leading-relaxed">
          Double-click or press Enter to edit. Esc stops editing.
        </p>
      </div>
    </div>
  );
}
