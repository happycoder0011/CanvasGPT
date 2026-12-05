import React from 'react';
import { Download, X } from 'lucide-react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { daysUntilExpiry, shouldWarnExpiry, CANVAS_STATE_TTL_MS, DAY_MS } from '@/lib/persistence';
import { exportCanvas } from '@/lib/io/importExport';

/**
 * Slim top banner when the open canvas is within the warning window of its
 * retention TTL. lastActive only moves on content edits (not on open), so the
 * value read here is the pre-open one; editing pushes expiry out and hides it.
 */
export function RetentionBanner() {
  const activeId = useWorkspaceStore((s) => s.activeId);
  const lastActive = useWorkspaceStore((s) => (s.activeId ? s.index.nodes[s.activeId]?.lastActive : undefined));
  const dismissed = useUIStore((s) => (activeId ? !!s.retentionDismissed[activeId] : false));
  if (!activeId || lastActive === undefined) return null;
  if (!shouldWarnExpiry(lastActive) || dismissed) return null;

  const days = daysUntilExpiry(lastActive);
  const ttlDays = Math.round(CANVAS_STATE_TTL_MS / DAY_MS);
  const text = days > 0
    ? `This canvas will be deleted in ${days} day${days === 1 ? '' : 's'}. Download it to keep a copy.`
    : `This canvas passed ${ttlDays} days without edits and will be deleted after you switch away. Download it to keep a copy.`;
  const hide = () => useUIStore.getState().dismissRetention(activeId);

  return (
    <div
      role="status"
      data-testid="retention-banner"
      className="absolute top-[64px] left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 pl-3.5 pr-1.5 py-1 rounded-full bg-amber-500/10 border border-amber-400/30 text-[11px] text-amber-200 shadow-lg backdrop-blur-md"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span>{text}</span>
      <button
        data-testid="retention-download"
        onClick={() => {
          const r = exportCanvas();
          if (r.ok) useUIStore.getState().toast(`Exported ${r.filename}`, 'success');
          hide();
        }}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-medium"
      >
        <Download className="w-3 h-3" /> Download (.canvasgpt.json)
      </button>
      <button aria-label="Dismiss" data-testid="retention-dismiss" onClick={hide} className="p-1 rounded-full hover:bg-amber-400/20">
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}
