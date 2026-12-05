import React, { useCallback, useRef, useState } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { TextBlock } from './TextBlock';
import { CodeBlock } from './CodeBlock';
import { NoteBlock } from './NoteBlock';
import { DiagramBlock } from './DiagramBlock';
import { TableBlock } from './TableBlock';
import { DrawingBlock } from './DrawingBlock';
import { cn } from '@/lib/utils';
import type { Block, Position } from '@/types';
import { GripHorizontal, X } from 'lucide-react';
import { ConnectorHandles } from '@/components/canvas/ConnectorHandles';
import { ResizeHandles } from '@/components/canvas/ResizeHandles';
import { CollapseToggle } from '@/components/canvas/CollapseToggle';
import { SourceToggle } from '@/components/blocks/SourceToggle';
import { useUIStore } from '@/stores/ui.store';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { collapseLabel, isCollapsed, visualSize } from '@/lib/collapse';
import { usePushAnimating } from '@/lib/push';

interface BlockRendererProps {
  block: Block;
}

export function BlockRenderer({ block }: BlockRendererProps) {
  const selectedBlockIds = useCanvasStore((s) => s.selectedBlockIds);
  const selectBlock = useCanvasStore((s) => s.selectBlock);
  const moveBlock = useCanvasStore((s) => s.moveBlock);
  const bringToFront = useCanvasStore((s) => s.bringToFront);
  const updateBlock = useCanvasStore((s) => s.updateBlock);
  const activeTool = useCanvasStore((s) => s.activeTool);
  const connectSourceId = useCanvasStore((s) => s.connectSourceId);
  const handleConnectPick = useCanvasStore((s) => s.handleConnectPick);

  const isSelected = selectedBlockIds.includes(block.id);
  const highlighted = useUIStore((s) => (s.highlights[block.id] ?? 0) > Date.now());
  const kind = isNoteKind(block.meta.kind) ? block.meta.kind : null;
  const kindMeta = kind ? KIND_META[kind] : null;
  const title = typeof block.meta.title === 'string' ? block.meta.title : '';
  const collapsed = isCollapsed(block);
  const pushing = usePushAnimating(block.id);
  const label = collapseLabel(block);
  const dragStart = useRef<{ mouse: Position; block: Position } | null>(null);
  const [isEditing, setIsEditing] = useState(false);

  // ── Drag: only from the header bar ──
  const handleDragPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    if (useCanvasStore.getState().activeTool === 'connect') {
      handleConnectPick(block.id);
      return;
    }

    selectBlock(block.id, e.shiftKey);
    bringToFront(block.id);

    dragStart.current = {
      mouse: { x: e.clientX, y: e.clientY },
      block: { ...block.position },
    };

    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, [block.id, block.position, selectBlock, bringToFront, handleConnectPick]);

  const handleDragPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragStart.current) return;
    const zoom = useCanvasStore.getState().viewport.zoom;
    const dx = (e.clientX - dragStart.current.mouse.x) / zoom;
    const dy = (e.clientY - dragStart.current.mouse.y) / zoom;

    moveBlock(block.id, {
      x: dragStart.current.block.x + dx,
      y: dragStart.current.block.y + dy,
    });
  }, [block.id, moveBlock]);

  const handleDragPointerUp = useCallback(() => {
    dragStart.current = null;
  }, []);

  // Exit edit when the block is deselected
  React.useEffect(() => {
    if (!isSelected) setIsEditing(false);
  }, [isSelected]);

  // ── Select on content click (without starting drag) ──
  const handleContentPointerDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation(); // don't trigger canvas pan
    if (useCanvasStore.getState().activeTool === 'connect') {
      e.preventDefault();
      handleConnectPick(block.id);
      return;
    }
    selectBlock(block.id, e.shiftKey);
    bringToFront(block.id);
    setIsEditing(true);
  }, [block.id, selectBlock, bringToFront, handleConnectPick]);

  const handleContentChange = useCallback((content: string) => {
    updateBlock(block.id, { content });
  }, [block.id, updateBlock]);

  const renderContent = () => {
    const props = { block, onChange: handleContentChange, isSelected, isEditing };

    switch (block.type) {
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
  };

  const typeColors: Record<string, string> = {
    text: 'border-blue-500/30',
    code: 'border-green-500/30',
    note: 'border-yellow-500/30',
    diagram: 'border-purple-500/30',
    table: 'border-cyan-500/30',
    drawing: 'border-pink-500/30',
    'ai-generated': 'border-canvas-highlight/30',
  };

  return (
    <div
      data-canvas-block="true"
      data-block-id={block.id}
      data-editing={isEditing ? "true" : undefined}
      className={cn(
        'group absolute rounded-lg border bg-canvas-surface transition-shadow duration-150 flex flex-col',
        !kindMeta && (typeColors[block.type] ?? 'border-canvas-border'),
        highlighted && 'canvas-pulse',
        isSelected ? 'shadow-block-selected ring-1 ring-canvas-accent/50' : 'shadow-block',
        connectSourceId === block.id && 'ring-2 ring-canvas-highlight',
        activeTool === 'connect' && 'cursor-crosshair',
      )}
      data-push-animate={pushing ? "true" : undefined}
      style={{
        left: block.position.x,
        top: block.position.y,
        width: visualSize(block).width,
        height: visualSize(block).height,
        transition: pushing ? 'left 150ms ease-out, top 150ms ease-out, box-shadow 150ms' : undefined,
        ...(kindMeta ? { borderColor: `${kindMeta.color}88`, borderLeftWidth: 3, borderLeftColor: kindMeta.color } : {}),
      }}
      data-kind={kind ?? undefined}
      data-collapsed={collapsed ? "true" : undefined}
    >
      {/* ── Drag handle header ── */}
      <div
        data-block-header="true"
        className={cn(
          'flex items-center gap-1.5 px-2 py-1 cursor-grab active:cursor-grabbing select-none shrink-0 min-w-0',
          !collapsed && 'border-b border-canvas-border/30',
          collapsed && 'flex-1 pr-7',
        )}
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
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

      {/* ── Content area — hidden while collapsed; overflow scrolls rather than spilling ── */}
      {!collapsed && (
        <div
          data-block-content="true"
          className="flex-1 overflow-auto p-3 no-scrollbar min-h-0"
          onPointerDown={handleContentPointerDown}
        >
          {renderContent()}
        </div>
      )}
      {block.source && !collapsed && <SourceToggle source={block.source} />}

      <ConnectorHandles block={block} />
      <ResizeHandles block={block} selected={isSelected} />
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
}
