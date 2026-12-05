import React, { useCallback, useRef } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useCanvasGestures } from '@/hooks/useCanvasGestures';
import { useInlineChatStore } from '@/stores/inline-chat.store';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { InlineChatBubble } from '@/components/inline-chat/InlineChatBubble';
import { ConnectionsLayer } from './ConnectionsLayer';
import { useUIStore } from '@/stores/ui.store';

export function Canvas() {
  const viewport = useCanvasStore((s) => s.viewport);
  const blocks = useCanvasStore((s) => s.blocks);
  const blockOrder = useCanvasStore((s) => s.blockOrder);
  const activeTool = useCanvasStore((s) => s.activeTool);
  const deselectAll = useCanvasStore((s) => s.deselectAll);
  const chats = useInlineChatStore((s) => s.chats);
  const canvasRef = useRef<HTMLDivElement>(null);

  const { onWheel, onPointerDown, onPointerMove, onPointerUp } = useCanvasGestures();

  // Check if the click landed on the canvas background (not on a block)
  const isCanvasBackground = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    // Walk up from target — if we hit a block before the canvas root, it's not background
    let el: HTMLElement | null = target;
    while (el && el !== canvasRef.current) {
      if (el.dataset.canvasBlock === 'true' || el.dataset.connectionId) return false;
      el = el.parentElement;
    }
    return true;
  }, []);

  const handleCanvasClick = useCallback((e: React.MouseEvent) => {
    if (!isCanvasBackground(e)) return;
    useUIStore.getState().closePicker();

    if (activeTool === 'connect') {
      useCanvasStore.getState().setConnectSource(null);
      deselectAll();
      return;
    }

    deselectAll();
  }, [activeTool, deselectAll, isCanvasBackground]);

  const cursor =
    activeTool === 'pan' ? 'grab'
    : activeTool === 'connect' ? 'crosshair'
    : 'default';

  return (
    <div
      ref={canvasRef}
      className="absolute inset-0 overflow-hidden bg-canvas-bg"
      onWheel={(e) => { useUIStore.getState().markInteraction(); onWheel(e); }}
      onPointerDown={(e) => { useUIStore.getState().markInteraction(); onPointerDown(e); }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onClick={handleCanvasClick}
      style={{ cursor, touchAction: 'none' }}
    >
      {/* Grid pattern */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none opacity-10">
        <defs>
          <pattern
            id="grid"
            width={20 * viewport.zoom}
            height={20 * viewport.zoom}
            patternUnits="userSpaceOnUse"
            x={viewport.x % (20 * viewport.zoom)}
            y={viewport.y % (20 * viewport.zoom)}
          >
            <circle cx="1" cy="1" r="1" fill="#533483" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
      </svg>

      {/* Transform layer */}
      <div
        className="absolute origin-top-left"
        style={{
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
          willChange: 'transform',
        }}
      >
        <ConnectionsLayer />

        {blockOrder.map((id) => {
          const block = blocks[id];
          if (!block) return null;
          return <BlockRenderer key={id} block={block} />;
        })}
      </div>

      {/* Inline chats — rendered in screen space */}
      {Object.values(chats).map((chat) => (
        <InlineChatBubble key={chat.id} chat={chat} viewport={viewport} />
      ))}

      {/* Zoom indicator */}
      <div className="absolute bottom-4 right-4 px-3 py-1 bg-canvas-surface/80 backdrop-blur rounded-md text-canvas-muted text-xs font-mono">
        {Math.round(viewport.zoom * 100)}%
      </div>
    </div>
  );
}
