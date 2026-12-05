import { useEffect } from 'react';
import { bindSettingsStorageSync, useSettingsStore } from '@/stores/settings.store';
import { getServerProvider, hasConfiguredProvider, isAgentUnlocked } from '@/lib/agent/provider';

/**
 * Whether the map-agent input may be used. A small façade over the current
 * provider (xAI today) so later multi-provider support can land in one place.
 */
export function useAgentReady() {
  const xaiKey = useSettingsStore((s) => s.xaiKey);
  const offlineOk = useSettingsStore((s) => s.offlineOk);
  const serverKey = useSettingsStore((s) => s.serverKey);
  const keyRejected = useSettingsStore((s) => s.keyRejected);

  useEffect(() => bindSettingsStorageSync(), []);
  useEffect(() => {
    let cancelled = false;
    void getServerProvider().then((ok) => {
      if (!cancelled) useSettingsStore.getState().setServerKey(ok);
    });
    return () => { cancelled = true; };
  }, []);

  const configured = hasConfiguredProvider({ browserKey: xaiKey, serverKey });
  const ready = isAgentUnlocked({ browserKey: xaiKey, serverKey, offlineOk });

  return {
    ready,
    hasConfiguredProvider: configured,
    offlineOk,
    keyRejected: keyRejected && configured,
    probing: serverKey === null && !configured && !offlineOk,
    openKeySettings: () => useSettingsStore.getState().openSettings('xai-key'),
    setOfflineOk: (ok: boolean) => useSettingsStore.getState().setOfflineOk(ok),
  };
}
