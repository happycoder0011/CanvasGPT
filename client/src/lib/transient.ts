import { useSyncExternalStore } from 'react';
import type { Position } from '@/types';

/**
 * Transient (uncommitted) block positions, used while a block is being dragged.
 * Gestures write here once per animation frame; only the dragged block and the
 * edges touching it subscribe, so a drag never re-renders the rest of the
 * canvas or touches the persisted store. The final position is committed to the
 * canvas store on pointer-up (one write, one save).
 */
const positions = new Map<string, Position>();
const listeners = new Map<string, Set<() => void>>();

let version = 0;
const anyListeners = new Set<() => void>();
function emitAny() { version++; for (const l of [...anyListeners]) l(); }

function emit(id: string) {
  emitAny();
  const set = listeners.get(id);
  if (set) for (const l of [...set]) l();
}

export function getTransientPosition(id: string): Position | undefined {
  return positions.get(id);
}

export function setTransientPosition(id: string, pos: Position) {
  positions.set(id, pos);
  emit(id);
}

export function clearTransientPosition(id: string) {
  if (positions.delete(id)) emit(id);
}

export function hasTransient(): boolean {
  return positions.size > 0;
}

export function subscribeTransient(id: string, cb: () => void): () => void {
  let set = listeners.get(id);
  if (!set) listeners.set(id, (set = new Set()));
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (set!.size === 0) listeners.delete(id);
  };
}

/** The in-flight drag position of a block, or undefined when it isn't being dragged. */
export function useTransientPosition(id: string): Position | undefined {
  return useSyncExternalStore(
    (cb) => subscribeTransient(id, cb),
    () => positions.get(id),
    () => undefined,
  );
}

/** Bumps on every in-flight position change (only the group selection box listens, and only while mounted). */
export function useTransientVersion(): number {
  return useSyncExternalStore(
    (cb) => { anyListeners.add(cb); return () => { anyListeners.delete(cb); }; },
    () => version,
    () => 0,
  );
}

// ── Edge-only overrides ───────────────────────────────────────────────────────────────
// During a GROUP drag the blocks are moved with a CSS translate (no React work per frame); the edges that
// connect a moving block to a block that stays still still need their path recomputed, which they do from
// this channel. Blocks never subscribe to it.
const edgePositions = new Map<string, Position>();
const edgeListeners = new Map<string, Set<() => void>>();
export function setEdgeOnlyPosition(id: string, pos: Position) {
  edgePositions.set(id, pos);
  edgeListeners.get(id)?.forEach((l) => l());
}
export function clearEdgeOnlyPosition(id: string) {
  if (edgePositions.delete(id)) edgeListeners.get(id)?.forEach((l) => l());
}
export function useEdgeOnlyPosition(id: string): Position | undefined {
  return useSyncExternalStore(
    (cb) => {
      let set = edgeListeners.get(id);
      if (!set) edgeListeners.set(id, (set = new Set()));
      set.add(cb);
      return () => { set!.delete(cb); if (set!.size === 0) edgeListeners.delete(id); };
    },
    () => edgePositions.get(id),
    () => undefined,
  );
}
