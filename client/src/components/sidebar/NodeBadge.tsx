import type { WsNode } from '@/lib/workspace/tree';

/** Extension point for per-node badges (retention countdown is added later). */
export function NodeBadge(_: { node: WsNode }) {
  return null;
}
