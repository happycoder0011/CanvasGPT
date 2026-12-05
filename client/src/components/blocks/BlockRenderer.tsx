import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useCanvasStore } from '@/stores/canvas.store';
import { TextBlock } from './TextBlock';
import { CodeBlock } from './CodeBlock';
import { NoteBlock } from './NoteBlock';
import { DiagramBlock } from './DiagramBlock';
import { TableBlock } from './TableBlock';
import { DrawingBlock } from './DrawingBlock';
import { cn } from '@/lib/utils';
import type { Block } from '@/types';
import { GripHorizontal, X } from 'lucide-react';
import { ConnectorHandles } from '@/components/canvas/ConnectorHandles';
import { ResizeHandles } from '@/components/canvas/ResizeHandles';
import { CollapseToggle } from '@/components/canvas/CollapseToggle';
import { SourceToggle } from '@/components/blocks/SourceToggle';
import { usePushAnimating } from '@/lib/push';
import { useUIStore } from '@/stores/ui.store';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { collapseLabel, isCollapsed, visualSize } from '@/lib/collapse';
import { beginBlockDrag, DRAG_THRESHOLD } from '@/lib/drag';
import { useTransientPosition } from '@/lib/transient';
import { LOD_ZOOM } from '@/lib/culling';

interface BlockRendererProps {
  id: string;
}

// z-order lookup, built once per blockOrder array (so a selector is O(1), not indexOf per block)
const zCache = new WeakMap<string[], Map<string, number>>();
function zIndexOf(order: string[], id: string): number {
  let m = zCache.get(order);
  if (!m) {
    m = new Map(order.map((bid, i) => [bid, i]));
    zCache.set(order, m);
  }
  return m.get(id) ?? 0;
}

const INTERACTIVE = 'input,textarea,select,button,a,[contenteditable="true"]';

/** Subscribes to just this block, so a change elsewhere never re-renders it. */
export const BlockRenderer = memo(function BlockRenderer({ id }: BlockRendererProps) {
  const block = useCanvasStore((s) => s.blocks[id]);
  if (!block) return null;
  return <BlockView block={block} />;
});

/** Live content of a block; memoised so moving/selecting never re-renders markdown, mermaid or tables. */
const BlockContent = memo(function BlockContent(props: {
  block: Block;
  onChange: (content: string) => void;
  isSelected: boolean;
  isEditing: boolean;
}) {
  switch (props.block.type) {
    case 'text':
    case 'ai-generated':
      return <TextBlock {...props} />;
    case 'code':
      return <CodeBlock {...props} />;
    case 'note':
      return <NoteBlock {...props} />;
    case 'diagram':
      return <DiagramBlock {...props} />;
    case 'table':
      return <TableBlock {...props} />;
    case 'drawing':
      return <DrawingBlock {...props} />;
    default:
      return <TextBlock {...props} />;
  }
});

const BlockView = memo(function BlockView({ block }: { block: Block }) {
  const id = block.id;
  const isSelected = useCanvasStore((s) => s.selectedBlockIds.includes(id));
  const z = useCanvasStore((s) => zIndexOf(s.blockOrder, id));
  const activeTool = useCanvasStore((s) => s.activeTool);
  const isConnectSource = useCanvasStore((s) => s.connectSourceId === id);
  const lod = useCanvasStore((s) => s.viewport.zoom < LOD_ZOOM);
  const highlighted = useUIStore((s) => (s.highlights[id] ?? 0) > Date.now());
  const pickerOpen = useUIStore((s) => s.picker?.blockId === id || s.linkDrag?.sourceId === id);
  const pushing = usePushAnimating(id);
  const live = useTransientPosition(id);
  const position = live ?? block.position;

  const kind = isNoteKind(block.meta.kind) ? block.meta.kind : null;
  const kindMeta = kind ? KIND_META[kind] : null;
  const title = typeof block.meta.title === 'string' ? block.meta.title : '';
  const collapsed = isCollapsed(block);
  const label = collapseLabel(block);
  const rootRef = useRef<HTMLDivElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  // Resize/+ handles only exist while the block is hovered, pressed or selected (a big saving at 1000 blocks).
  const [hot, setHot] = useState(false);
  const pressing = useRef(false);
  const editOpenedAt = useRef(0);

  const enterEdit = useCallback((at?: { x: number; y: number }) => {
    editOpenedAt.current = Date.now();
    flushSync(() => setIsEditing(true));
    // Put the caret where the user clicked when that is an input (tables, code); text blocks focus themselves.
    if (!at) return;
    requestAnimationFrame(() => {
      const el = document.elementFromPoint(at.x, at.y) as HTMLElement | null;
      if (!el || !rootRef.current?.contains(el) || !el.matches('input,textarea,select,[contenteditable="true"]')) return;
      if (document.activeElement !== el) el.focus();
    });
  }, []);

  // ── Pointer model ──
  //  • title strip / border: drag immediately.
  //  • body of a block that isn't being edited: press = maybe-drag. Past a few px it drags (and selects);
  //    released without moving it is a click and enters edit mode.
  //  • body of a block being edited: native text behaviour (caret, selection).
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const inContent = !!target.closest('[data-block-content]');
    const store = useCanvasStore.getState();

    if (store.activeTool === 'connect') {
      e.preventDefault();
      e.stopPropagation();
      store.handleConnectPick(id);
      return;
    }
    if (inContent && e.currentTarget.getAttribute('data-editing') === 'true') {
      e.stopPropagation(); // keep typing/selecting; don't pan the canvas
      return;
    }
    if (target.closest('[data-block-header]') && target.closest(INTERACTIVE)) return;

    e.preventDefault();
    e.stopPropagation();
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !rootRef.current?.contains(active)) active.blur();

    const additive = e.shiftKey;
    const claim = () => {
      const st = useCanvasStore.getState();
      st.selectBlock(id, additive);
      st.bringToFront(id);
    };
    if (!inContent) {
      claim();
      beginBlockDrag(id, e, {});
      return;
    }
    beginBlockDrag(id, e, {
      threshold: DRAG_THRESHOLD,
      onStart: claim,
      onEnd: (moved, at) => {
        if (moved) return;
        claim();
        enterEdit(at);
      },
    });
  }, [id, enterEdit]);

  // Exit edit when the block is deselected
  useEffect(() => {
    if (!isSelected) setIsEditing(false);
  }, [isSelected]);

  const handleContentChange = useCallback((content: string) => {
    useCanvasStore.getState().updateBlock(id, { content });
  }, [id]);

  const handleKeyDownCapture = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    setIsEditing(false);
    const a = document.activeElement as HTMLElement | null;
    if (a && rootRef.current?.contains(a)) a.blur();
  }, []);

  const handleBlur = useCallback((e: React.FocusEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (Date.now() - editOpenedAt.current < 400) return;
    setIsEditing(false);
  }, []);

  // Clear the pressed flag (and un-hover) when any pointer gesture ends.
  useEffect(() => {
    const up = () => {
      if (!pressing.current) return;
      pressing.current = false;
      if (!rootRef.current?.matches(':hover')) setHot(false);
    };
    window.addEventListener('pointerup', up, true);
    return () => window.removeEventListener('pointerup', up, true);
  }, []);

  const showHandles = !lod || isSelected;
  const handlesLive = showHandles && (hot || isSelected || pickerOpen);

  const typeColors: Record<string, string> = {
    text: 'border-blue-500/30',
    code: 'border-green-500/30',
    note: 'border-yellow-500/30',
    diagram: 'border-purple-500/30',
    table: 'border-cyan-500/30',
    drawing: 'border-pink-500/30',
    'ai-generated': 'border-canvas-highlight/30',
  };

  const size = visualSize(block);
  const rootStyle: React.CSSProperties = {
    left: position.x,
    top: position.y,
    width: size.width,
    height: size.height,
    // Selected blocks (and the one with its + picker open) sit above their neighbours so handles and the picker stay reachable.
    transition: pushing ? 'left 150ms ease-out, top 150ms ease-out, box-shadow 150ms' : undefined,
    zIndex: z + (isSelected || pickerOpen ? 1_000_000 : 0),
    ...(kindMeta ? { borderColor: `${kindMeta.color}88`, borderLeftWidth: 3, borderLeftColor: kindMeta.color } : {}),
  };

  // Zoomed far out: a flat placeholder (colour + title) instead of live markdown / mermaid / tables.
  if (lod && !isSelected) {
    return (
      <div
        data-canvas-block="true"
        data-block-id={id}
        data-lod="true"
        data-kind={kind ?? undefined}
        data-collapsed={collapsed ? 'true' : undefined}
        className={cn(
          'absolute rounded-lg border bg-canvas-surface overflow-hidden cursor-grab',
          !kindMeta && (typeColors[block.type] ?? 'border-canvas-border'),
          highlighted && 'canvas-pulse',
        )}
        style={rootStyle}
        onPointerDown={handlePointerDown}
      >
        <div className="px-3 pt-2 text-[22px] leading-tight text-canvas-text/80 truncate select-none" style={kindMeta ? { color: kindMeta.color } : undefined}>
          {label}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      data-canvas-block="true"
      data-block-id={id}
      data-editing={isEditing ? 'true' : undefined}
      className={cn(
        'group absolute rounded-lg border bg-canvas-surface transition-shadow duration-150 flex flex-col',
        activeTool === 'connect' ? 'cursor-crosshair' : 'cursor-grab',
        !kindMeta && (typeColors[block.type] ?? 'border-canvas-border'),
        highlighted && 'canvas-pulse',
        isSelected ? 'shadow-block-selected ring-1 ring-canvas-accent/50' : 'shadow-block',
        isConnectSource && 'ring-2 ring-canvas-highlight',
      )}
      style={rootStyle}
      data-kind={kind ?? undefined}
      data-push-animate={pushing ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onPointerDownCapture={() => { pressing.current = true; setHot(true); }}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => { if (!pressing.current) setHot(false); }}
      onKeyDownCapture={handleKeyDownCapture}
    >
      {/* ── Drag handle header ── */}
      <div
        data-block-header="true"
        className={cn(
          'flex items-center gap-1.5 px-2 py-1 cursor-grab select-none shrink-0 min-w-0',
          !collapsed && 'border-b border-canvas-border/30',
          collapsed && 'flex-1 pr-7',
        )}
        onDoubleClick={(e) => {
          if (!collapsed) return;
          e.preventDefault();
          e.stopPropagation();
          useCanvasStore.getState().toggleCollapsed(block.id);
        }}
      >
        <GripHorizontal className="w-3 h-3 text-canvas-muted/50" />
        {kindMeta ? (
          <>
            <span className="text-[11px] leading-none shrink-0" style={{ color: kindMeta.color }}>{kindMeta.glyph}</span>
            <span className="text-[10px] font-mono uppercase tracking-wider shrink-0" style={{ color: kindMeta.color }}>
              {kindMeta.label}
            </span>
            {(title || collapsed) && (
              <span className="text-[10px] text-canvas-text/80 truncate min-w-0" title={label}>· {label}</span>
            )}
          </>
        ) : (
          <>
            <span className="text-[10px] font-mono text-canvas-muted uppercase tracking-wider shrink-0">
              {block.type}
            </span>
            {collapsed && (
              <span className="text-[11px] text-canvas-text truncate min-w-0" title={label}>· {label}</span>
            )}
          </>
        )}
      </div>

      {/* ── Content area — hidden while collapsed; overflow scrolls rather than spilling ──
           Not editing: inert (no I-beams, no stolen pointer) so the whole body is a grab surface.
           Editing: normal text behaviour. */}
      {!collapsed && (
        <div
          data-block-content="true"
          className={cn(
            'flex-1 overflow-auto p-3 no-scrollbar min-h-0',
            isEditing
              ? 'cursor-text'
              : 'cursor-grab select-none [&_*]:pointer-events-none [&_*]:select-none',
          )}
          onBlur={handleBlur}
        >
          <BlockContent block={block} onChange={handleContentChange} isSelected={isSelected} isEditing={isEditing} />
        </div>
      )}

      {block.source && !collapsed && <SourceToggle source={block.source} />}

      {handlesLive && <ConnectorHandles block={block} />}
      {handlesLive && <ResizeHandles block={block} selected={isSelected} />}
      <CollapseToggle block={block} selected={isSelected} />

      {/* ── Delete badge: fully outside the top-right corner, clear of the NE resize handle ── */}
      <button
        type="button"
        data-delete-block={block.id}
        title="Delete block"
        aria-label="Delete block"
        className={cn(
          'absolute -top-8 -right-8 z-30 w-6 h-6 rounded-full flex items-center justify-center',
          'bg-canvas-surface border border-red-400/70 text-red-300 shadow',
          'hover:bg-red-500 hover:text-white transition-opacity touch-manipulation',
          // Enlarge the hit area away from the block so it doesn't cover the NE handle
          "after:content-[''] after:absolute after:-top-2 after:-right-2 after:-bottom-1 after:-left-1",
          isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100',
        )}
        onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onPointerUp={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          useUIStore.getState().closePicker();
          useCanvasStore.getState().deleteBlock(block.id);
        }}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});
