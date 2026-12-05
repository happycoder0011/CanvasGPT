import { useCanvasStore } from '@/stores/canvas.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useUIStore } from '@/stores/ui.store';
import { setBeforeSwitch } from '@/stores/workspace.store';
import { isAgentUnlocked, isProviderAuthError } from './provider';
import { createOfflineLLM, createXaiLLM } from './llm';
import { processInput, type ProcessResult } from './pipeline';
import type { LLMClient } from './types';

/** Test hook: Playwright can inject a scripted LLM via window.__canvasgptLLM. */
declare global { interface Window { __canvasgptLLM?: LLMClient } }

function currentLLM(): { llm: LLMClient; online: boolean } {
  if (typeof window !== 'undefined' && window.__canvasgptLLM) return { llm: window.__canvasgptLLM, online: true };
  const { xaiKey, xaiModel, serverKey, offlineOk } = useSettingsStore.getState();
  if (xaiKey || serverKey) return { llm: createXaiLLM({ apiKey: xaiKey || undefined, model: xaiModel }), online: true };
  if (offlineOk) return { llm: createOfflineLLM(), online: false };
  throw new Error('No AI provider configured');
}

const PAN_QUIET_MS = 4000;

function isVisible(id: string): boolean {
  const s = useCanvasStore.getState();
  const b = s.blocks[id];
  if (!b) return true;
  const { x, y, zoom } = s.viewport;
  const sx = b.position.x * zoom + x;
  const sy = b.position.y * zoom + y;
  return sx > 0 && sy > 60 && sx + b.size.width * zoom < window.innerWidth && sy + b.size.height * zoom < window.innerHeight - 90;
}

export function panTo(id: string) {
  const s = useCanvasStore.getState();
  const b = s.blocks[id];
  if (!b) return;
  const z = s.viewport.zoom;
  s.setViewport({
    x: window.innerWidth / 2 - (b.position.x + b.size.width / 2) * z,
    y: window.innerHeight / 2 - (b.position.y + b.size.height / 2) * z,
  });
}

let queue: Promise<unknown> = Promise.resolve();

// The agent acts on the open canvas only: switching waits for queued turns to finish first.
setBeforeSwitch(() => queue);

/** Serialised entry point for the input bar: notes are processed strictly in order. */
export function submitInput(text: string): Promise<ProcessResult | null> {
  const run = async () => {
    const ui = useUIStore.getState();
    const settings = useSettingsStore.getState();
    if (!isAgentUnlocked({ browserKey: settings.xaiKey, serverKey: settings.serverKey, offlineOk: settings.offlineOk })
        && !(typeof window !== 'undefined' && window.__canvasgptLLM)) {
      ui.toast('Add an AI key to start', 'error', 4000);
      return null;
    }
    ui.setAgentBusy(true);
    try {
      const { llm, online } = currentLLM();
      const res = await processInput(text, {
        llm,
        fallbackOnError: online,
        screen: { width: window.innerWidth, height: window.innerHeight },
      });
      if (res.mode === 'empty') return res;
      const changed = [...res.effects.created, ...res.effects.updated].filter((id) => useCanvasStore.getState().blocks[id]);
      ui.highlight(changed);
      const target = res.effects.focus ?? res.effects.created[res.effects.created.length - 1] ?? res.effects.updated[0];
      const editing = !!document.querySelector('[data-editing="true"]');
      const quiet = Date.now() - useUIStore.getState().lastUserInteraction > PAN_QUIET_MS;
      let action: { label: string; run: () => void } | undefined;
      if (target && !isVisible(target)) {
        if (!editing && (quiet || res.effects.focus)) panTo(target);
        else action = { label: 'Show', run: () => panTo(target) };
      }
      ui.toast(res.status, res.usedFallback ? 'error' : 'success', res.usedFallback ? 6000 : 3500, action);
      return res;
    } catch (e) {
      if (isProviderAuthError(e)) {
        useSettingsStore.getState().setKeyRejected(true);
        return null;
      }
      ui.toast(`Agent error: ${e instanceof Error ? e.message : String(e)}`, 'error', 6000);
      return null;
    } finally {
      useUIStore.getState().setAgentBusy(false);
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}
