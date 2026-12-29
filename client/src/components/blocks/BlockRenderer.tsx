import { consumeEscape } from '@/lib/escape';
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
import { GripHorizontal, Trash2 } from 'lucide-react';
import { ConnectorHandles } from '@/components/canvas/ConnectorHandles';
import { ResizeHandles } from '@/components/canvas/ResizeHandles';
import { CollapseToggle } from '@/components/canvas/CollapseToggle';
import { SourceToggle } from '@/components/blocks/SourceToggle';
import { usePushAnimating } from '@/lib/push';
import { useUIStore } from '@/stores/ui.store';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { collapseLabel, isCollapsed, visualSize } from '@/lib/collapse';
import { beginBlockDrag, DRAG_THRESHOLD } from '@/lib/drag';
import { beginPan } from '@/lib/cameraController';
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
  const isEditing = useUIStore((s) => s.editingBlockId === id);
  const setIsEditing = useCallback((v: boolean) => {
    const ui = useUIStore.getState();
    if (v) ui.setEditingBlock(id);
    else if (ui.editingBlockId === id) ui.setEditingBlock(null);
  }, [id]);
  const lastClick = useRef<{ t: number; x: number; y: number } | null>(null);
  // Resize/+ handles only exist while the block is hovered, pressed or selected (a big saving at 1000 blocks).
  const [hot, setHot] = useState(false);
  const pressing = useRef(false);
  const editOpenedAt = useRef(0);

  const enterEdit = useCallback((at?: { x: number; y: number }) => {
    // One undo step for the whole edit session (not per keystroke).
    useCanvasStore.getState().pushSnapshot('Edit block');
    editOpenedAt.current = Date.now();
    flushSync(() => setIsEditing(true));
    // Put the caret where the user clicked when that is an input (tables, code); text blocks focus themselves.
    if (!at) return;
    requestAnimationFrame(() => {
      const el = document.elementFromPoint(at.x, at.y) as HTMLElement | null;
      if (!el || !rootRef.current?.contains(el) || !el.matches('input,textarea,select,[contenteditable="true"]')) return;
      if (document.activeElement !== el) el.focus();
    });
  }, [setIsEditing]);

  // ── Pointer model (one camera-style model; pan/zoom/space/middle-button live in lib/cameraController.ts) ──
  //  • Press anywhere on the node except its controls (handles, +, ×, chevron stop the event themselves):
  //    past ~4px it drags the node (delta ÷ zoom, so it tracks the pointer at any zoom) and selects it.
  //  • Click without moving = select. A second click within 350 ms (or Enter) = edit mode, with a text cursor.
  //  • Esc / clicking outside leaves edit mode. While editing, the body keeps normal text behaviour; the
  //    title strip and border still move the node.
  //  • Touch: a long-press (≈300 ms) starts the node drag; moving earlier pans the canvas instead.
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

    e.preventDefault();
    e.stopPropagation();
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !rootRef.current?.contains(active)) active.blur();

    // Shift / Cmd / Ctrl-press toggles the node in the selection. Pressing a node that is already part of a
    // multi-selection leaves the selection alone: dragging moves the whole group, a plain click narrows to this node.
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const wasSelected = useCanvasStore.getState().selectedBlockIds.includes(id);
    const wasMulti = useCanvasStore.getState().selectedBlockIds.length > 1;
    let pressed = false;
    const press = () => {
      if (pressed) return;
      pressed = true;
      const st = useCanvasStore.getState();
      if (additive) { if (!wasSelected) st.selectBlock(id, true); }
      else if (!wasSelected) st.selectBlock(id);
      st.bringToFront(id);
    };
    const groupIds = () => {
      const st = useCanvasStore.getState();
      return st.selectedBlockIds.includes(id) ? st.selectedBlockIds.filter((i) => !!st.blocks[i]) : [id];
    };
    const onClick = (at: { x: number; y: number }) => {
      press();
      const st = useCanvasStore.getState();
      if (additive) {
        if (wasSelected) st.selectBlock(id, true); // toggled off
        lastClick.current = null;
        return;
      }
      if (wasSelected && wasMulti) st.selectBlock(id); // plain click inside a group: just this one
      const prev = lastClick.current;
      const now = Date.now();
      lastClick.current = { t: now, x: at.x, y: at.y };
      if (prev && now - prev.t < 350 && Math.hypot(at.x - prev.x, at.y - prev.y) < 8 && !isCollapsed(useCanvasStore.getState().blocks[id])) {
        lastClick.current = null;
        enterEdit(at);
      }
    };
    const dragOpts = (threshold: number) => ({
      threshold,
      ids: undefined as string[] | undefined,
      onStart: () => { press(); },
      onEnd: (moved: boolean, at: { x: number; y: number }) => { if (!moved) onClick(at); },
    });
    const startDrag = (opts: ReturnType<typeof dragOpts>, ev: { clientX: number; clientY: number; pointerId: number }) => {
      press();
      return beginBlockDrag(id, ev, { ...opts, ids: groupIds() });
    };

    if (e.pointerType === 'touch') {
      // Long-press to drag; an earlier move scrolls the canvas instead.
      const start = { x: e.clientX, y: e.clientY };
      const pid = e.pointerId;
      let state: 'wait' | 'drag' | 'pan' = 'wait';
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUpTouch, true);
        window.removeEventListener('pointercancel', onUpTouch, true);
      };
      const timer = window.setTimeout(() => {
        if (state !== 'wait') return;
        state = 'drag';
        window.removeEventListener('pointermove', onMove, true);
        press();
        navigator.vibrate?.(8);
        beginBlockDrag(id, { clientX: start.x, clientY: start.y, pointerId: pid }, { threshold: 0, ids: groupIds(), onEnd: () => cleanup() });
      }, 300);
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pid || state !== 'wait') return;
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 8) return;
        state = 'pan';
        cleanup();
        beginPan({ pointerId: pid, clientX: ev.clientX, clientY: ev.clientY }, 0);
      };
      const onUpTouch = (ev: PointerEvent) => {
        if (ev.pointerId !== pid) return;
        const wasWaiting = state === 'wait';
        cleanup();
        if (wasWaiting && ev.type === 'pointerup') onClick({ x: ev.clientX, y: ev.clientY });
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUpTouch, true);
      window.addEventListener('pointercancel', onUpTouch, true);
      return;
    }

    if (!inContent) {
      // Title strip / border: drag right away.
      startDrag({ threshold: 0, ids: undefined, onStart: () => {}, onEnd: (moved, at) => { if (!moved) onClick(at); } }, e);
      return;
    }
    // Body: select on press, drag once the pointer has travelled past the threshold.
    startDrag(dragOpts(DRAG_THRESHOLD), e);
  }, [id, enterEdit]);

  // Exit edit when the block is deselected
  useEffect(() => {
    if (!isSelected) setIsEditing(false);
  }, [isSelected]);

  const handleContentChange = useCallback((content: string) => {
    useCanvasStore.getState().updateBlock(id, { content });
  }, [id]);

  // Esc while editing only leaves edit mode (the next Esc deselects): mark the event consumed for the
  // window-level shortcut handler (see lib/escape.ts).
  const handleKeyDownCapture = useCallback((e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (rootRef.current?.dataset.editing === 'true') consumeEscape(e.nativeEvent);
    setIsEditing(false);
    const a = document.activeElement as HTMLElement | null;
    if (a && rootRef.current?.contains(a)) a.blur();
  }, [setIsEditing]);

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
    text: 'border-canvas-border',
    code: 'border-canvas-border',
    note: 'border-canvas-border',
    diagram: 'border-canvas-border',
    table: 'border-canvas-border',
    drawing: 'border-canvas-border',
    'ai-generated': 'border-canvas-border',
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
        isSelected ? 'shadow-block-selected' : 'shadow-block',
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
          !collapsed && 'border-b border-canvas-border/30 pr-8',
          collapsed && 'flex-1 pr-[54px]',
        )}
        onDoubleClick={(e) => {
          if (!collapsed) return;
          e.preventDefault();
          e.stopPropagation();
          useCanvasStore.getState().toggleCollapsed(block.id);
        }}
      >
        <GripHorizontal className="w-3 h-3 text-canvas-muted" />
        {kindMeta ? (
          <>
            <span className="text-xs leading-none shrink-0" style={{ color: kindMeta.color }}>{kindMeta.glyph}</span>
            <span className="text-xs font-mono uppercase tracking-wider shrink-0" style={{ color: kindMeta.color }}>
              {kindMeta.label}
            </span>
            {(title || collapsed) && (
              <span className="text-xs text-canvas-text/80 truncate min-w-0" title={label}>· {label}</span>
            )}
          </>
        ) : (
          <>
            <span className="text-xs font-mono text-canvas-muted uppercase tracking-wider shrink-0">
              {block.type}
            </span>
            {collapsed && (
              <span className="text-xs text-canvas-text truncate min-w-0" title={label}>· {label}</span>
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

      {/* ── Delete control: trash icon (not an X) so it is never confused with dismiss/close.
           Tucked into the title strip's right end (clear of the corner resize handle and chevron).
           22 px hit target; hover/selection only; counter-scales with zoom. ── */}
      <button
        type="button"
        data-delete-block={id}
        title="Delete block"
        aria-label="Delete block"
        className={cn(
          'absolute z-30 w-[22px] h-[22px] rounded-md flex items-center justify-center cursor-pointer touch-manipulation',
          'bg-canvas-surface border border-canvas-border text-red-700 shadow-sm',
          'hover:bg-red-700 hover:border-red-700 hover:text-white active:bg-red-800',
          'transition-[opacity,background-color,color,border-color]',
          collapsed ? 'top-[7px] right-[30px]' : 'top-[3px] right-[4px]',
          isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
        style={{ transform: 'scale(clamp(0.8, var(--inv-zoom, 1), 2))', transformOrigin: 'top right' }}
        onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onPointerUp={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          useUIStore.getState().closePicker();
          useCanvasStore.getState().deleteBlock(id);
        }}
      >
        <Trash2 className="w-3 h-3" strokeWidth={2.25} aria-hidden />
      </button>
    </div>
  );
});
