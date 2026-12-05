import React, { memo, useMemo } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { blockCenter, borderPoint, connectionPath } from '@/lib/geometry';
import { RELATION_COLORS } from '@/lib/notes/kinds';
import { EDGE_LABEL_ZOOM, useVisible } from '@/lib/culling';
import { useEdgeOnlyPosition, useTransientPosition } from '@/lib/transient';
import type { Block, Connection } from '@/types';

const DEFAULT_COLOR = '#7c6bb8';
const ALL_COLORS = Array.from(new Set([DEFAULT_COLOR, ...Object.values(RELATION_COLORS)])) as string[];

function midpoint(source: Block, target: Block) {
  const a = borderPoint(source, blockCenter(target));
  const b = borderPoint(target, blockCenter(source));
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function edgeColor(c: Connection) {
  return (c.relation && RELATION_COLORS[c.relation]) || DEFAULT_COLOR;
}

/** A block with its in-flight drag position applied (identity-stable while nothing moves). */
function useLiveBlock(block: Block | undefined): Block | undefined {
  const live = useTransientPosition(block?.id ?? '');
  const groupLive = useEdgeOnlyPosition(block?.id ?? '');
  const pos = live ?? groupLive;
  return useMemo(() => (block && pos ? { ...block, position: pos } : block), [block, pos]);
}

/** One edge. Subscribes only to its two endpoints, so dragging a block re-renders just the edges touching it. */
const Edge = memo(function Edge({ conn }: { conn: Connection }) {
  const sourceBlock = useCanvasStore((s) => s.blocks[conn.sourceId]);
  const targetBlock = useCanvasStore((s) => s.blocks[conn.targetId]);
  const selected = useCanvasStore((s) => s.selectedConnectionId === conn.id);
  const showLabel = useCanvasStore((s) => s.viewport.zoom >= EDGE_LABEL_ZOOM);
  const source = useLiveBlock(sourceBlock);
  const target = useLiveBlock(targetBlock);
  if (!source || !target) return null;

  const d = connectionPath(source, target);
  const color = edgeColor(conn);
  const label = conn.label ?? (conn.relation && conn.relation !== 'contains' ? conn.relation : '');
  const mid = label && showLabel ? midpoint(source, target) : null;
  return (
    <g data-connection-id={conn.id} data-relation={conn.relation ?? ''}>
      <path d={d} fill="none" stroke="transparent" strokeWidth={16} className="cursor-pointer"
        onClick={(e) => { e.stopPropagation(); useCanvasStore.getState().selectConnection(conn.id); }}
        onPointerDown={(e) => e.stopPropagation()} />
      <path d={d} fill="none" stroke={selected ? '#ffffff' : color}
        strokeWidth={selected ? 3 : conn.relation === 'contains' ? 1.5 : 2}
        strokeDasharray={conn.relation === 'relates-to' || conn.relation === 'contradicts' ? '6 4' : undefined}
        markerEnd={selected ? 'url(#arrow-selected)' : `url(#arrow-${color.slice(1)})`}
        className="pointer-events-none" />
      {mid && (
        <text x={mid.x} y={mid.y - 4} textAnchor="middle" fontSize={10} fill={color}
          className="pointer-events-none select-none" style={{ paintOrder: 'stroke', stroke: '#1a1a2e', strokeWidth: 3 }}>
          {label}
        </text>
      )}
    </g>
  );
});

const Markers = memo(function Markers() {
  return (
    <defs>
      {ALL_COLORS.map((c) => (
        <marker key={c} id={`arrow-${c.slice(1)}`} viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
        </marker>
      ))}
      <marker id="arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" />
      </marker>
    </defs>
  );
});

function LinkPreview() {
  const linkDrag = useUIStore((s) => s.linkDrag);
  const dragSource = useCanvasStore((s) => (linkDrag ? s.blocks[linkDrag.sourceId] : undefined));
  if (!linkDrag || !dragSource) return null;
  const from = borderPoint(dragSource, linkDrag.to);
  return (
    <path data-link-preview="true"
      d={`M ${from.x} ${from.y} L ${linkDrag.to.x} ${linkDrag.to.y}`}
      fill="none" stroke="#e94560" strokeWidth={2} strokeDasharray="5 4" className="pointer-events-none" />
  );
}

/** All edges in one SVG; only edges near the viewport (see lib/culling.ts) are in the DOM. */
export function ConnectionsLayer() {
  const { edges } = useVisible();
  const total = useCanvasStore((s) => s.connections.length);
  const linking = useUIStore((s) => s.linkDrag !== null);
  if (total === 0 && !linking) return null;

  return (
    <svg className="absolute overflow-visible" style={{ left: 0, top: 0, width: 1, height: 1 }}>
      <Markers />
      {edges.map((conn) => <Edge key={conn.id} conn={conn} />)}
      <LinkPreview />
    </svg>
  );
}
