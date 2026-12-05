import { useEffect, useRef, useState } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import {
  CANVAS_STATE_TTL_MS,
  clearCanvasState,
  isCanvasStateExpired,
  loadCanvasState,
  saveCanvasState,
} from '@/lib/persistence';

const SAVE_DEBOUNCE_MS = 400;

export function useCanvasPersistence() {
  const [ready, setReady] = useState(false);
  const skipSave = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const stored = await loadCanvasState();
      if (cancelled) return;

      if (stored && isCanvasStateExpired(stored.lastActive, Date.now(), CANVAS_STATE_TTL_MS)) {
        await clearCanvasState();
        useCanvasStore.getState().resetCanvas();
      } else if (stored) {
        useCanvasStore.getState().hydrate(stored);
      } else {
        useCanvasStore.setState({ hasHydrated: true });
      }

      skipSave.current = true;
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;

    const persist = () => {
      const state = useCanvasStore.getState();
      void saveCanvasState({
        viewport: state.viewport,
        blocks: state.blocks,
        blockOrder: state.blockOrder,
        connections: state.connections,
        selectedBlockIds: state.selectedBlockIds,
        selectedConnectionId: state.selectedConnectionId,
        book: state.book,
      });
    };

    const schedule = () => {
      if (skipSave.current) {
        skipSave.current = false;
        return;
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(persist, SAVE_DEBOUNCE_MS);
    };

    const unsub = useCanvasStore.subscribe(schedule);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        persist();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [ready]);

  return ready;
}
