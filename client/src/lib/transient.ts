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

function emit(id: string) {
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
