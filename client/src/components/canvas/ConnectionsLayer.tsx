import React from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { blockCenter, borderPoint, connectionPath } from '@/lib/geometry';
import { RELATION_COLORS } from '@/lib/notes/kinds';
import type { Block, Connection } from '@/types';

const DEFAULT_COLOR = '#7c6bb8';

function midpoint(source: Block, target: Block) {
  const a = borderPoint(source, blockCenter(target));
  const b = borderPoint(target, blockCenter(source));
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function edgeColor(c: Connection) {
  return (c.relation && RELATION_COLORS[c.relation]) || DEFAULT_COLOR;
}

export function ConnectionsLayer() {
  const connections = useCanvasStore((s) => s.connections);
  const blocks = useCanvasStore((s) => s.blocks);
  const selectedConnectionId = useCanvasStore((s) => s.selectedConnectionId);
  const selectConnection = useCanvasStore((s) => s.selectConnection);
  const linkDrag = useUIStore((s) => s.linkDrag);

  if (connections.length === 0 && !linkDrag) return null;
  const dragSource = linkDrag ? blocks[linkDrag.sourceId] : undefined;
  const colors = Array.from(new Set([DEFAULT_COLOR, ...connections.map(edgeColor)]));

  return (
    <svg className="absolute overflow-visible" style={{ left: 0, top: 0, width: 1, height: 1 }}>
      <defs>
        {colors.map((c) => (
          <marker key={c} id={`arrow-${c.slice(1)}`} viewBox="0 0 10 10" refX="9" refY="5"
            markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
          </marker>
        ))}
        <marker id="arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" />
        </marker>
      </defs>

      {connections.map((conn) => {
        const source = blocks[conn.sourceId];
        const target = blocks[conn.targetId];
        if (!source || !target) return null;
        const selected = selectedConnectionId === conn.id;
        const d = connectionPath(source, target);
        const color = edgeColor(conn);
        const label = conn.label ?? (conn.relation && conn.relation !== 'contains' ? conn.relation : '');
        const mid = label ? midpoint(source, target) : null;
        return (
          <g key={conn.id} data-connection-id={conn.id} data-relation={conn.relation ?? ''}>
            <path d={d} fill="none" stroke="transparent" strokeWidth={16} className="cursor-pointer"
              onClick={(e) => { e.stopPropagation(); selectConnection(conn.id); }}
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
      })}

      {linkDrag && dragSource && (
        <path data-link-preview="true"
          d={`M ${borderPoint(dragSource, linkDrag.to).x} ${borderPoint(dragSource, linkDrag.to).y} L ${linkDrag.to.x} ${linkDrag.to.y}`}
          fill="none" stroke="#e94560" strokeWidth={2} strokeDasharray="5 4" className="pointer-events-none" />
      )}
    </svg>
  );
}
