import React, { useRef } from 'react';
import { Plus } from 'lucide-react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { KIND_META, NOTE_TAXONOMY } from '@/lib/notes/kinds';
import type { HandleSide } from '@/lib/layout';
import type { Block, BlockType, NoteKind } from '@/types';
import { cn } from '@/lib/utils';

const BLOCK_CHOICES: { type: BlockType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'code', label: 'Code' },
  { type: 'note', label: 'Note' },
  { type: 'diagram', label: 'Diagram' },
  { type: 'table', label: 'Table' },
  { type: 'drawing', label: 'Drawing' },
];

const DRAG_THRESHOLD = 5;

function Handle({ block, side }: { block: Block; side: HandleSide }) {
  const start = useRef<{ x: number; y: number; dragging: boolean } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    start.current = { x: e.clientX, y: e.clientY, dragging: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    if (!s.dragging && Math.hypot(e.clientX - s.x, e.clientY - s.y) < DRAG_THRESHOLD) return;
    s.dragging = true;
    const { viewport } = useCanvasStore.getState();
    useUIStore.getState().setLinkDrag({
      sourceId: block.id,
      to: { x: (e.clientX - viewport.x) / viewport.zoom, y: (e.clientY - viewport.y) / viewport.zoom },
    });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    const s = start.current;
    start.current = null;
    const ui = useUIStore.getState();
    if (s?.dragging) {
      ui.setLinkDrag(null);
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const targetId = el?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId;
      // Dropping on empty canvas creates nothing — blocks only come from the toolbar, + picker, or agent.
      if (targetId && targetId !== block.id) {
        useCanvasStore.getState().addConnection(block.id, targetId);
      }
      return;
    }
    const open = ui.picker?.blockId === block.id && ui.picker.side === side;
    if (open) ui.closePicker();
    else ui.openPicker(block.id, side);
  };

  // Sit just outside the edge midpoint so the resize hit-zone on the border stays free.
  const pos = side === 'right'
    ? 'top-1/2 left-full ml-2 -translate-y-1/2'
    : 'left-1/2 top-full mt-2 -translate-x-1/2';

  return (
    <button
      type="button"
      data-handle={side}
      title={`Add or link from ${side} (click: add, drag: link)`}
      aria-label={`Add connected block on the ${side}`}
      className={cn(
        'absolute z-20 w-6 h-6 rounded-full flex items-center justify-center',
        'bg-canvas-surface border border-canvas-accent/70 text-canvas-accent shadow',
        'opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity hover:bg-canvas-accent hover:text-white',
        pos,
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Plus className="w-3.5 h-3.5" />
    </button>
  );
}

function Picker({ block, side }: { block: Block; side: HandleSide }) {
  const choose = (choice: BlockType | NoteKind) => {
    const id = useCanvasStore.getState().addChildBlock(block.id, side, choice);
    useUIStore.getState().closePicker();
    if (id) useUIStore.getState().highlight([id]);
  };
  const pos = side === 'right'
    ? { left: block.size.width + 36, top: Math.max(0, block.size.height / 2 - 20) }
    : { left: Math.max(0, block.size.width / 2 - 100), top: block.size.height + 36 };

  return (
    <div
      data-node-picker="true"
      className="absolute z-30 w-[220px] p-2 rounded-xl bg-canvas-surface/95 border border-canvas-border shadow-chat backdrop-blur"
      style={pos}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="px-1 pb-1 text-[10px] uppercase tracking-wider text-canvas-muted">Reading notes</div>
      <div className="grid grid-cols-2 gap-1">
        {NOTE_TAXONOMY.map((k) => (
          <button
            key={k}
            type="button"
            data-pick={k}
            onClick={() => choose(k)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] text-canvas-text hover:bg-canvas-border/40 text-left"
          >
            <span className="w-4 text-center" style={{ color: KIND_META[k].color }}>{KIND_META[k].glyph}</span>
            {KIND_META[k].label}
          </button>
        ))}
      </div>
      <div className="px-1 pt-2 pb-1 text-[10px] uppercase tracking-wider text-canvas-muted">Blocks</div>
      <div className="grid grid-cols-3 gap-1">
        {BLOCK_CHOICES.map(({ type, label }) => (
          <button
            key={type}
            type="button"
            data-pick={`block:${type}`}
            onClick={() => choose(type)}
            className="px-2 py-1 rounded-md text-[11px] text-canvas-text hover:bg-canvas-border/40"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ConnectorHandles({ block }: { block: Block }) {
  const picker = useUIStore((s) => s.picker);
  const open = picker?.blockId === block.id ? picker.side : null;
  return (
    <>
      <Handle block={block} side="right" />
      <Handle block={block} side="bottom" />
      {open && <Picker block={block} side={open} />}
    </>
  );
}
