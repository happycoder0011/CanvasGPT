import React from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { connectionPath } from '@/lib/geometry';

export function ConnectionsLayer() {
  const connections = useCanvasStore((s) => s.connections);
  const blocks = useCanvasStore((s) => s.blocks);
  const selectedConnectionId = useCanvasStore((s) => s.selectedConnectionId);
  const selectConnection = useCanvasStore((s) => s.selectConnection);

  if (connections.length === 0) return null;

  return (
    <svg
      className="absolute overflow-visible"
      style={{ left: 0, top: 0, width: 1, height: 1 }}
    >
      <defs>
        <marker
          id="canvas-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#7c6bb8" />
        </marker>
        <marker
          id="canvas-arrow-selected"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#c4b5fd" />
        </marker>
      </defs>

      {connections.map((conn) => {
        const source = blocks[conn.sourceId];
        const target = blocks[conn.targetId];
        if (!source || !target) return null;
        const selected = selectedConnectionId === conn.id;
        const d = connectionPath(source, target);

        return (
          <g key={conn.id} data-connection-id={conn.id}>
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                selectConnection(conn.id);
              }}
              onPointerDown={(e) => e.stopPropagation()}
            />
            <path
              d={d}
              fill="none"
              stroke={selected ? '#c4b5fd' : '#7c6bb8'}
              strokeWidth={selected ? 3 : 2}
              markerEnd={selected ? 'url(#canvas-arrow-selected)' : 'url(#canvas-arrow)'}
              className="pointer-events-none"
            />
          </g>
        );
      })}
    </svg>
  );
}
