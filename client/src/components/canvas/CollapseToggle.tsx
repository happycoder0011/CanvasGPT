import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useCanvasStore } from '@/stores/canvas.store';
import { toggleCollapsedWithPush } from '@/lib/push';
import { isCollapsed } from '@/lib/collapse';
import type { Block } from '@/types';
import { cn } from '@/lib/utils';

/**
 * Small chevron inside the bottom-right corner. Inset so it doesn't sit on the
 * SE resize handle (on the corner of the border), the + connectors (outside
 * the midpoints) or the × badge (outside the top-right).
 */
export function CollapseToggle({ block, selected }: { block: Block; selected: boolean }) {
  const collapsed = isCollapsed(block);
  const label = collapsed ? 'Expand' : 'Collapse';
  return (
    <button
      type="button"
      data-collapse-toggle="true"
      title={`${label} (⌘.)`}
      aria-label={label}
      aria-pressed={collapsed}
      className={cn(
        'absolute z-[15] right-1.5 bottom-1.5 w-5 h-5 rounded flex items-center justify-center',
        'bg-canvas-surface/90 border border-canvas-border/70 text-canvas-muted shadow-sm',
        'hover:text-canvas-text hover:border-canvas-accent/60 touch-manipulation',
        'transition-opacity',
        collapsed || selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100',
      )}
      onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleCollapsedWithPush(block.id);
      }}
    >
      {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
    </button>
  );
}
