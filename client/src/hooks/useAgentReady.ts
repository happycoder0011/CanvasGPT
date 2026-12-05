import { useEffect } from 'react';
import { bindSettingsStorageSync, useSettingsStore } from '@/stores/settings.store';
import { getServerKeyStatus, hasConfiguredProvider, isAgentUnlocked, probeLocalProvider, resolveActiveProvider } from '@/lib/agent/provider';
import { getProvider } from '@/lib/providers/registry';

/**
 * Whether the map-agent input may be used. True for any configured provider: a browser key, a
 * server-side key, a custom endpoint, or a local model server (Ollama, LM Studio) that answers.
 * Everything that decides "configured" lives in lib/agent/provider.ts.
 */
export function useAgentReady() {
  const keys = useSettingsStore((s) => s.keys);
  const config = useSettingsStore((s) => s.config);
  const serverKeys = useSettingsStore((s) => s.serverKeys);
  const localReachable = useSettingsStore((s) => s.localReachable);
  const offlineOk = useSettingsStore((s) => s.offlineOk);
  const rejectedProvider = useSettingsStore((s) => s.rejectedProvider);

  useEffect(() => bindSettingsStorageSync(), []);
  useEffect(() => {
    let cancelled = false;
    void getServerKeyStatus().then((ok) => { if (!cancelled) useSettingsStore.getState().setServerKeys(ok); });
    return () => { cancelled = true; };
  }, []);

  // Only probe localhost when the user picked a local provider (avoids a browser "local network" prompt for everyone else).
  const selected = config.provider;
  const selectedLocal = getProvider(selected).local ? selected : null;
  const selectedUrl = config.baseUrls[selected];
  const reachable = selectedLocal ? localReachable[selectedLocal] : undefined;
  useEffect(() => {
    if (!selectedLocal || reachable !== undefined && reachable !== null) return;
    let cancelled = false;
    void probeLocalProvider(selectedLocal, selectedUrl).then((ok) => { if (!cancelled) useSettingsStore.getState().setLocalReachable(selectedLocal, ok); });
    return () => { cancelled = true; };
  }, [selectedLocal, selectedUrl, reachable]);

  const state = { keys, config, serverKeys, localReachable };
  const active = resolveActiveProvider(state);
  const configured = hasConfiguredProvider(state);
  const ready = isAgentUnlocked({ ...state, offlineOk });

  return {
    ready,
    hasConfiguredProvider: configured,
    activeProvider: active,
    activeLabel: active ? getProvider(active).label : null,
    activeModel: active ? (config.models[active] || getProvider(active).defaultModel) : null,
    offlineOk,
    keyRejected: !!rejectedProvider && configured,
    rejectedLabel: rejectedProvider ? getProvider(rejectedProvider).short : 'AI',
    openKeySettings: () => useSettingsStore.getState().openSettings('agent-key'),
    setOfflineOk: (ok: boolean) => useSettingsStore.getState().setOfflineOk(ok),
  };
}
