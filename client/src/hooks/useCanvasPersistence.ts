import { useEffect } from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';

/**
 * Boots the workspace (migrating the legacy single-canvas save on first run),
 * opens the last canvas, and flushes pending saves when the tab is hidden or
 * closed. Per-canvas saving itself lives in the workspace store.
 */
export function useCanvasPersistence() {
  const ready = useWorkspaceStore((s) => s.ready);

  useEffect(() => {
    void useWorkspaceStore.getState().init();
    const flush = () => { void useWorkspaceStore.getState().flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  return ready;
}
