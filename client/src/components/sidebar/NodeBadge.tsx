import type { WsNode } from '@/lib/workspace/tree';
import { daysUntilExpiry, shouldWarnExpiry } from '@/lib/persistence';

/** Small countdown on canvases inside the expiry warning window, e.g. "3d". */
export function NodeBadge({ node }: { node: WsNode }) {
  if (node.type !== 'canvas' || node.lastActive === undefined || !shouldWarnExpiry(node.lastActive)) return null;
  const d = Math.max(0, daysUntilExpiry(node.lastActive));
  return (
    <span title={`Deleted in ${d} day${d === 1 ? '' : 's'} without edits`} className="text-[9px] px-1 rounded bg-amber-500/15 text-amber-300 shrink-0">
      {d}d
    </span>
  );
}
