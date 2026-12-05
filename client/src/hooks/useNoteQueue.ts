import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { noteQueue } from '@/lib/agent/runtime';
import type { QueueState } from '@/lib/agent/noteQueue';

/** Live queue state for the UI. */
export function useNoteQueue(): QueueState {
  return useStore(noteQueue.store);
}

/** Re-renders every second while `active`, for "waiting 12s" countdowns. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}
