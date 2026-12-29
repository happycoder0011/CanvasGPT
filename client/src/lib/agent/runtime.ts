import { useCanvasStore } from '@/stores/canvas.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useUIStore } from '@/stores/ui.store';
import { setBeforeSwitch } from '@/stores/workspace.store';
import { del, get as idbGet, set as idbSet } from 'idb-keyval';
import { isAgentUnlocked, isProviderAuthError, resolveActiveProvider } from './provider';
import { createOfflineLLM, LLMError } from './llm';
import { createNoteQueue, QUEUE_STORAGE_KEY, type ErrorClass, type QueueItem } from './noteQueue';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createProviderLLM } from './providerClient';
import { getProvider, type ProviderId } from '../providers/registry';
import { processInput, type ProcessResult } from './pipeline';
import type { LLMClient } from './types';

/** Test hook: Playwright can inject a scripted LLM via window.__canvasgptLLM. */
declare global { interface Window { __canvasgptLLM?: LLMClient; __canvasgptQueueTune?: { maxRateRetries?: number; baseBackoffMs?: number; doneTtlMs?: number } } }

class NoProviderError extends Error { constructor() { super('No AI provider configured'); } }

function currentLLM(onWait?: (ms: number) => void): { llm: LLMClient; online: boolean; provider?: ProviderId } {
  if (typeof window !== 'undefined' && window.__canvasgptLLM) return { llm: window.__canvasgptLLM, online: true };
  const st = useSettingsStore.getState();
  const active = resolveActiveProvider(st);
  if (active) {
    const info = getProvider(active);
    return {
      llm: createProviderLLM({
        provider: active,
        key: st.keys[active],
        model: st.config.models[active] || info.defaultModel,
        baseUrl: st.config.baseUrls[active],
        promptMode: st.config.promptMode[active],
        onWait,
      }),
      online: true,
      provider: active,
    };
  }
  if (st.offlineOk) return { llm: createOfflineLLM(), online: false };
  throw new NoProviderError();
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

const isRateLimit = (e: unknown) => e instanceof LLMError && (e.status === 429 || e.status === 503);

export function isSharedGeminiCapError(e: unknown): e is LLMError {
  return e instanceof LLMError && (e.code === 'user_cap' || e.code === 'site_cap');
}

export function classifyQueueError(e: unknown): ErrorClass {
  if (e instanceof NoProviderError) return { kind: 'nokey' };
  if (e instanceof LLMError && e.code === 'sign_in_required') {
    return { kind: 'nokey', message: e.message };
  }
  // Cap errors usually fall back to offline inside processInput; if they escape, treat as soft failure.
  if (isSharedGeminiCapError(e)) {
    useSettingsStore.getState().setOfflineOk(true);
    return { kind: 'fail', message: e.message };
  }
  if (isProviderAuthError(e)) return { kind: 'auth' };
  if (e instanceof LLMError && isRateLimit(e)) {
    // Cap errors already handled above; remaining 429/503 are provider rate limits.
    return {
      kind: 'rate',
      message: e.status === 429 ? 'Rate limited by the provider' : 'Provider is busy',
      retryAfterMs: e.retryAfter !== undefined ? e.retryAfter * 1000 : undefined,
    };
  }
  return { kind: 'fail', message: e instanceof Error ? e.message : String(e) };
}

/**
 * Each note is one undo step. If a note is retried (rate limit, or a key fix), the new attempt pushes
 * another snapshot at index `before`; keep the first attempt's (the real "before") and drop the new one.
 */
export function collapseRetrySnapshots<T extends { at: number }>(stack: T[], before: number, priorAt: number | undefined): T[] {
  if (priorAt === undefined || stack.length <= before) return stack;
  if (!stack.slice(0, before).some((s) => s.at === priorAt)) return stack;
  return [...stack.slice(0, before), ...stack.slice(before + 1)];
}
const snapshotAt = new Map<string, number>();

/** Run one queued note on the open canvas. Throws on failure; the queue classifies the error. */
async function processNote(item: QueueItem, ctx: { onWait: (ms: number) => void }): Promise<void> {
  const ui = useUIStore.getState();
  let provider: ProviderId | undefined;
  let willRetry = false;
  const before = useCanvasStore.getState().undoStack.length;
  try {
    const cur = currentLLM(ctx.onWait);
    const { llm, online } = cur;
    provider = cur.provider;
    const res = await processInput(item.text, {
      llm,
      fallbackOnError: online,
      // Wait out provider 429/503, but shared Gemini daily caps fall through to offline rules.
      rethrowOn: (e) => isRateLimit(e) && !isSharedGeminiCapError(e),
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    if (res.mode === 'empty') return;
    if (res.usedFallback && online) {
      useSettingsStore.getState().setOfflineOk(true);
    }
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
    if (res.usedFallback && /free Gemini|limit|cap/i.test(res.error || '')) {
      action = { label: 'Add key', run: () => useSettingsStore.getState().openSettings('agent-key') };
      ui.toast(
        'Free Gemini limit reached — continued offline. Add your own key for full AI.',
        'info',
        10_000,
        action,
      );
    } else {
      ui.toast(res.status, res.usedFallback ? 'error' : 'success', res.usedFallback ? 6000 : 3500, action);
    }
  } catch (e) {
    if (isProviderAuthError(e)) useSettingsStore.getState().setKeyRejected(provider ?? useSettingsStore.getState().config.provider);
    willRetry = isProviderAuthError(e) || isRateLimit(e) || e instanceof NoProviderError;
    throw e;
  } finally {
    const cv = useCanvasStore.getState();
    const prior = snapshotAt.get(item.id);
    const next = collapseRetrySnapshots(cv.undoStack, before, prior);
    if (next !== cv.undoStack) useCanvasStore.setState({ undoStack: next });
    const pushed = useCanvasStore.getState().undoStack[before];
    if (pushed && prior === undefined) snapshotAt.set(item.id, pushed.at);
    if (!willRetry) snapshotAt.delete(item.id);
  }
}

const idbKV = {
  get: (k: string) => idbGet(k),
  set: (k: string, v: unknown) => idbSet(k, v),
};

/** The one agent queue (IndexedDB-backed). Created at import; nothing runs until initAgentQueue(). */
export const noteQueue = createNoteQueue({
  kv: idbKV,
  storageKey: QUEUE_STORAGE_KEY,
  process: processNote,
  classify: classifyQueueError,
  // Test hook (Playwright): shorten the backoff so a failing note is quick to reach.
  ...(typeof window !== 'undefined' ? window.__canvasgptQueueTune : undefined),
  canRun: (item) => {
    const w = useWorkspaceStore.getState();
    return w.ready && (item.canvasId === null || item.canvasId === w.activeId);
  },
});

/** Notes in flight finish before the open canvas changes; the rest wait for their own canvas. */
setBeforeSwitch(() => noteQueue.inflight());

const activeCanvasId = () => useWorkspaceStore.getState().activeId;

/**
 * Entry point for the input bar and dictation: enqueue and return at once.
 * Refuses while locked (no key and not in offline mode).
 */
export function submitInput(text: string): QueueItem | null {
  const ui = useUIStore.getState();
  if (!isAgentUnlocked(useSettingsStore.getState()) && !(typeof window !== 'undefined' && window.__canvasgptLLM)) {
    ui.toast('Add an AI key to start', 'error', 4000);
    return null;
  }
  const item = noteQueue.enqueue(text, activeCanvasId());
  if (!item && text.trim()) ui.toast('The queue is full. Let it catch up first.', 'error', 4000);
  return item;
}

let queueStarted = false;
/** Load the persisted queue and keep the queue in step with the workspace, key state and busy flag. Idempotent. */
export function initAgentQueue(): void {
  if (queueStarted) return;
  queueStarted = true;

  const syncBusy = () => {
    const s = noteQueue.getState();
    const w = useWorkspaceStore.getState();
    const runnable = !s.paused && s.items.some((i) => i.status === 'queued' && (i.canvasId === null || i.canvasId === w.activeId));
    useUIStore.getState().setAgentBusy(s.items.some((i) => i.status === 'processing') || runnable);
  };
  noteQueue.store.subscribe(syncBusy);

  // Canvas became ready or was switched: notes typed on it can run.
  useWorkspaceStore.subscribe((s, prev) => {
    if (s.ready !== prev.ready || s.activeId !== prev.activeId) {
      // Notes typed on a canvas that has since been deleted can never run.
      if (s.ready) noteQueue.prune((i) => i.canvasId === null || !!s.index.nodes[i.canvasId]);
      noteQueue.kick(); syncBusy();
    }
  });

  // A fixed key (or any key, if none was set) resumes a queue that paused for it.
  useSettingsStore.subscribe((s) => {
    const q = noteQueue.getState();
    if (!q.paused) return;
    if (q.pauseReason === 'auth' && s.rejectedProvider === null && isAgentUnlocked(s)) noteQueue.resume();
    else if (q.pauseReason === 'nokey' && isAgentUnlocked(s)) noteQueue.resume();
  });

  void noteQueue.load().then(() => {
    const w = useWorkspaceStore.getState();
    if (w.ready) noteQueue.prune((i) => i.canvasId === null || !!w.index.nodes[i.canvasId]);
  });
}

/** Test hook: drop all persisted queue state. */
export async function clearPersistedQueue(): Promise<void> { await del(QUEUE_STORAGE_KEY); }
