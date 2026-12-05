import React, { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { attachCamera, cameraActions } from '@/lib/cameraController';
import { Maximize, Minus, Plus } from 'lucide-react';
import { useInlineChatStore } from '@/stores/inline-chat.store';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { InlineChatBubble } from '@/components/inline-chat/InlineChatBubble';
import { ConnectionsLayer } from './ConnectionsLayer';
import { useUIStore } from '@/stores/ui.store';
import { computeVisible, publishVisible, useVisible } from '@/lib/culling';
import { groupBounds } from '@/lib/selection';
import { getTransientPosition, useTransientVersion } from '@/lib/transient';

/** Selections larger than this are not force-mounted when off screen (Cmd+A on a huge canvas must stay fast). */
const PIN_SELECTED_MAX = 50;

const GRID = 20;

/** Only the blocks near the viewport are mounted (see lib/culling.ts); the DOM order never changes. */
const VisibleBlocks = memo(function VisibleBlocks() {
  const { blockIds } = useVisible();
  return <>{blockIds.map((id) => <BlockRenderer key={id} id={id} />)}</>;
});

/**
 * Group selection chrome (2+ nodes selected): a dashed bounding box around the whole group and a "N selected" pill.
 * It lives in the world layer, so it tracks pan/zoom for free, and follows the group live while it is being dragged.
 */
const SelectionBox = memo(function SelectionBox() {
  const ids = useCanvasStore((s) => s.selectedBlockIds);
  const blocks = useCanvasStore((s) => (s.selectedBlockIds.length > 1 ? s.blocks : null));
  useTransientVersion();
  if (ids.length < 2 || !blocks) return null;
  const b = groupBounds(blocks, ids, getTransientPosition);
  if (!b) return null;
  const pad = 8;
  return (
    <div
      data-testid="selection-box"
      className="absolute pointer-events-none rounded-md"
      style={{
        left: b.x - pad, top: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2,
        border: 'calc(1.5px * var(--inv-zoom, 1)) dashed rgba(167, 139, 250, 0.9)',
        background: 'rgba(167, 139, 250, 0.05)',
      }}
    >
      <span
        data-testid="selection-count"
        className="absolute left-0 top-0 whitespace-nowrap text-[11px] font-medium px-2 py-0.5 rounded-full bg-canvas-accent text-white shadow"
        style={{ transform: 'translateY(calc(-100% - 4px)) scale(var(--inv-zoom, 1))', transformOrigin: 'left bottom' }}
      >
        {ids.length} selected
      </span>
    </div>
  );
});

/** Bottom-right camera controls: − · zoom % (click = 100%) · + · fit all. */
const ZoomControls = memo(function ZoomControls() {
  const zoom = useCanvasStore((s) => s.viewport.zoom);
  const btn = 'w-7 h-7 flex items-center justify-center rounded-md text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/40 transition-colors';
  return (
    <div
      data-camera-ui="true"
      data-testid="zoom-controls"
      className="absolute bottom-4 right-4 flex items-center gap-0.5 px-1 py-1 bg-canvas-surface/90 backdrop-blur border border-canvas-border rounded-lg shadow-lg text-xs"
    >
      <button type="button" data-testid="zoom-out" className={btn} title="Zoom out (⌘ −)" aria-label="Zoom out" onClick={cameraActions.zoomOut}>
        <Minus className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        data-testid="zoom-reset"
        className="min-w-[3.25rem] h-7 px-1 rounded-md font-mono text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/40 transition-colors"
        title="Reset to 100% (⌘ 0)"
        aria-label="Reset zoom to 100%"
        onClick={cameraActions.reset}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" data-testid="zoom-in" className={btn} title="Zoom in (⌘ +)" aria-label="Zoom in" onClick={cameraActions.zoomIn}>
        <Plus className="w-3.5 h-3.5" />
      </button>
      <div className="w-px h-4 bg-canvas-border mx-0.5" />
      <button type="button" data-testid="zoom-fit" className={btn} title="Fit everything (Shift 1)" aria-label="Fit everything" onClick={cameraActions.fitAll}>
        <Maximize className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});

/** Inline chats live in screen space, so they follow the viewport; subscribe only while any are open. */
const ChatBubbles = memo(function ChatBubbles() {
  const chats = useInlineChatStore((s) => s.chats);
  const list = Object.values(chats);
  const viewport = useCanvasStore((s) => (list.length ? s.viewport : null));
  if (!list.length || !viewport) return null;
  return <>{list.map((chat) => <InlineChatBubble key={chat.id} chat={chat} viewport={viewport} />)}</>;
});

export function Canvas() {
  const activeTool = useCanvasStore((s) => s.activeTool);
  const deselectAll = useCanvasStore((s) => s.deselectAll);
  const canvasRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const patternRef = useRef<SVGPatternElement>(null);

  // Pan/zoom is one CSS transform on the world layer, written straight to the DOM from the store:
  // moving the viewport never re-renders a block.
  useLayoutEffect(() => {
    const apply = (vp: { x: number; y: number; zoom: number }) => {
      const w = worldRef.current;
      if (w) {
        w.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
        w.style.setProperty('--inv-zoom', String(1 / vp.zoom)); // lets chrome (the × badge) keep a steady screen size
      }
      const p = patternRef.current;
      if (p) {
        const g = GRID * vp.zoom;
        p.setAttribute('width', String(g));
        p.setAttribute('height', String(g));
        p.setAttribute('x', String(vp.x % g));
        p.setAttribute('y', String(vp.y % g));
      }
    };
    apply(useCanvasStore.getState().viewport);
    return useCanvasStore.subscribe((s, prev) => { if (s.viewport !== prev.viewport) apply(s.viewport); });
  }, []);

  // Culling: recompute which blocks/edges are near the viewport when anything relevant changes.
  useLayoutEffect(() => {
    const el = canvasRef.current;
    const size = { width: el?.clientWidth || window.innerWidth, height: el?.clientHeight || window.innerHeight };
    const recompute = () => {
      const s = useCanvasStore.getState();
      const pinned = new Set<string>(s.selectedBlockIds.length <= PIN_SELECTED_MAX ? s.selectedBlockIds : []);
      if (s.connectSourceId) pinned.add(s.connectSourceId);
      const link = useUIStore.getState().linkDrag;
      if (link) pinned.add(link.sourceId);
      publishVisible(computeVisible(s.blocks, s.connections, s.viewport, size, pinned));
    };
    recompute();
    const unsub = useCanvasStore.subscribe((s, p) => {
      if (s.blocks !== p.blocks || s.connections !== p.connections || s.viewport !== p.viewport
        || s.selectedBlockIds !== p.selectedBlockIds || s.connectSourceId !== p.connectSourceId) recompute();
    });
    const unsubUI = useUIStore.subscribe((s, p) => { if (s.linkDrag?.sourceId !== p.linkDrag?.sourceId) recompute(); });
    const ro = new ResizeObserver(() => {
      if (!el) return;
      size.width = el.clientWidth; size.height = el.clientHeight;
      recompute();
    });
    if (el) ro.observe(el);
    return () => { unsub(); unsubUI(); ro.disconnect(); };
  }, []);

  // All camera input (wheel, pinch, pan, zoom shortcuts, arrows) is one controller: lib/cameraController.ts.
  useEffect(() => {
    const el = canvasRef.current;
    return el ? attachCamera(el) : undefined;
  }, []);

  // Check if the click landed on the canvas background (not on a block)
  const isCanvasBackground = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    // Walk up from target — if we hit a block before the canvas root, it's not background
    let el: HTMLElement | null = target;
    while (el && el !== canvasRef.current) {
      if (el.dataset.canvasBlock === 'true' || el.dataset.connectionId || el.dataset.cameraUi) return false;
      el = el.parentElement;
    }
    return true;
  }, []);

  const handleCanvasClick = useCallback((e: React.MouseEvent) => {
    if (!isCanvasBackground(e)) return;
    useUIStore.getState().closePicker();
    if (e.shiftKey) return; // Shift-click on empty canvas leaves the selection alone

    if (activeTool === 'connect') {
      useCanvasStore.getState().setConnectSource(null);
      deselectAll();
      return;
    }

    deselectAll();
  }, [activeTool, deselectAll, isCanvasBackground]);

  // Empty canvas is a hand: drag to pan.
  const marqueeMode = useUIStore((s) => s.marqueeMode);
  const cursor = activeTool === 'connect' || marqueeMode ? 'crosshair' : 'grab';

  return (
    <div
      ref={canvasRef}
      data-canvas-root="true"
      className="absolute inset-0 overflow-hidden bg-canvas-bg"
      onPointerDown={() => useUIStore.getState().markInteraction()}
      onClick={handleCanvasClick}
      style={{ cursor, touchAction: 'none' }}
    >
      {/* Grid pattern (attributes are updated imperatively with the viewport) */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none opacity-10">
        <defs>
          <pattern ref={patternRef} id="grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse" x={0} y={0}>
            <circle cx="1" cy="1" r="1" fill="#533483" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
      </svg>

      {/* Transform layer */}
      <div ref={worldRef} className="absolute origin-top-left" style={{ willChange: 'transform' }}>
        <ConnectionsLayer />
        <SelectionBox />
        <VisibleBlocks />
      </div>

      <ChatBubbles />
      <ZoomControls />
    </div>
  );
}
