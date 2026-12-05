import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * FIFO queue of notes for the map agent. Pressing Enter only enqueues; this engine runs
 * the notes one at a time (each note's result changes the graph the next one sees),
 * persists the queue so it survives a reload, and handles pause, retry and rate limits.
 *
 * It knows nothing about the agent itself: the app injects `process` (run one note),
 * `classify` (map a thrown error to auth / rate-limit / failure) and `canRun`.
 */

export type QueueStatus = 'queued' | 'processing' | 'done' | 'failed';
/** user: paused by the user · auth: the key was rejected · nokey: no provider configured any more. */
export type PauseReason = 'user' | 'auth' | 'nokey' | null;

export interface QueueItem {
  id: string;
  text: string;
  status: QueueStatus;
  createdAt: number;
  /** The canvas the note was typed on. Notes only run while that canvas is open. */
  canvasId: string | null;
  /** How many times processing has started. */
  attempts: number;
  /** Rate-limit retries used so far by the queue (the HTTP client retries on its own as well). */
  rateRetries: number;
  error?: string;
  /** Epoch ms until which the item is waiting out a rate limit. */
  waitUntil?: number;
  doneAt?: number;
}

export interface QueueState {
  items: QueueItem[];
  paused: boolean;
  pauseReason: PauseReason;
  /** True once the persisted queue has been read. Nothing runs before that. */
  loaded: boolean;
}

export type ErrorClass =
  | { kind: 'auth'; message?: string }
  | { kind: 'nokey'; message?: string }
  | { kind: 'rate'; message: string; retryAfterMs?: number }
  | { kind: 'fail'; message: string };

export interface QueueKV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface QueueDeps {
  kv: QueueKV;
  storageKey?: string;
  /** Run one note. Throw on failure. `ctx.onWait(ms)` reports an HTTP-level rate-limit wait. */
  process: (item: QueueItem, ctx: { onWait: (ms: number) => void }) => Promise<void>;
  classify: (e: unknown) => ErrorClass;
  /** Whether this item may start now (workspace ready, right canvas open). Default: always. */
  canRun?: (item: QueueItem) => boolean;
  now?: () => number;
  makeId?: () => string;
  /** How long a finished note stays visible before it is dropped. */
  doneTtlMs?: number;
  /** Queue-level retries after the HTTP client gave up on a 429/503. */
  maxRateRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export const QUEUE_STORAGE_KEY = 'canvasgpt-agent-queue';
export const MAX_QUEUE_ITEMS = 500;
export const MAX_NOTE_CHARS = 8000;

interface Persisted { version: 1; items: QueueItem[]; paused: boolean }

function sanitize(raw: unknown): { items: QueueItem[]; paused: boolean } {
  const r = raw as Partial<Persisted> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.items)) return { items: [], paused: false };
  const items: QueueItem[] = [];
  for (const it of r.items as Partial<QueueItem>[]) {
    if (!it || typeof it.id !== 'string' || typeof it.text !== 'string' || !it.text.trim()) continue;
    if (it.status === 'done') continue;
    items.push({
      id: it.id,
      text: it.text.slice(0, MAX_NOTE_CHARS),
      // A note that was mid-flight when the page closed starts again from the top.
      status: it.status === 'failed' ? 'failed' : 'queued',
      createdAt: typeof it.createdAt === 'number' ? it.createdAt : 0,
      canvasId: typeof it.canvasId === 'string' ? it.canvasId : null,
      attempts: typeof it.attempts === 'number' ? it.attempts : 0,
      rateRetries: 0,
      error: it.status === 'failed' && typeof it.error === 'string' ? it.error : undefined,
    });
  }
  return { items, paused: r.paused === true };
}

export interface NoteQueue {
  store: StoreApi<QueueState>;
  getState: () => QueueState;
  /** Read the persisted queue and start processing. Safe to call once at startup. */
  load: () => Promise<void>;
  enqueue: (text: string, canvasId?: string | null) => QueueItem | null;
  remove: (id: string) => boolean;
  edit: (id: string, text: string) => boolean;
  retry: (id: string) => boolean;
  /** Drop notes (not the one in flight) that `keep` rejects, e.g. notes for a canvas that was deleted. */
  prune: (keep: (item: QueueItem) => boolean) => number;
  pause: () => void;
  resume: () => void;
  /** Pause for a reason other than the user (auth, nokey). */
  pauseFor: (reason: Exclude<PauseReason, 'user' | null>) => void;
  /** Re-evaluate: call after anything that `canRun` depends on changes. */
  kick: () => void;
  /** Resolves when the note being processed right now (if any) has settled. */
  inflight: () => Promise<void>;
  /** Resolves when nothing is running and nothing more can start. */
  drain: () => Promise<void>;
  /** Resolves when pending writes have reached storage. */
  flush: () => Promise<void>;
}

export function createNoteQueue(deps: QueueDeps): NoteQueue {
  const key = deps.storageKey ?? QUEUE_STORAGE_KEY;
  const now = deps.now ?? (() => Date.now());
  const makeId = deps.makeId ?? (() => `${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const doneTtl = deps.doneTtlMs ?? 2500;
  const maxRate = deps.maxRateRetries ?? 4;
  const baseBackoff = deps.baseBackoffMs ?? 5000;
  const maxBackoff = deps.maxBackoffMs ?? 60_000;
  const canRun = deps.canRun ?? (() => true);

  const store = createStore<QueueState>(() => ({ items: [], paused: false, pauseReason: null, loaded: false }));
  const get = store.getState;

  let writeChain: Promise<void> = Promise.resolve();
  let loopPromise: Promise<void> | null = null;
  let current: Promise<void> | null = null;
  let wake: (() => void) | null = null;

  const persist = () => {
    const s = get();
    const data: Persisted = {
      version: 1,
      paused: s.paused && s.pauseReason === 'user',
      items: s.items.filter((i) => i.status !== 'done').map((i) => ({
        ...i, status: i.status === 'processing' ? 'queued' : i.status, waitUntil: undefined, rateRetries: 0,
      })),
    };
    writeChain = writeChain.then(() => deps.kv.set(key, data)).catch(() => undefined);
  };

  const patch = (id: string, p: Partial<QueueItem>) =>
    store.setState((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));
  const find = (id: string) => get().items.find((i) => i.id === id);

  /** Sleep that pause() can cut short. Resolves true if the full time elapsed. */
  const wait = (ms: number) => new Promise<boolean>((resolve) => {
    const t = setTimeout(() => { wake = null; resolve(true); }, ms);
    wake = () => { clearTimeout(t); wake = null; resolve(false); };
  });

  const settle = (id: string) => {
    if (doneTtl <= 0) { store.setState((s) => ({ items: s.items.filter((i) => i.id !== id) })); return; }
    setTimeout(() => {
      const it = find(id);
      if (it && it.status === 'done') store.setState((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    }, doneTtl);
  };

  async function runItem(first: QueueItem) {
    const id = first.id;
    patch(id, { status: 'processing', error: undefined, attempts: first.attempts + 1, waitUntil: undefined });
    persist();
    for (;;) {
      const item = find(id)!;
      try {
        await deps.process(item, { onWait: (ms) => patch(id, { waitUntil: now() + ms }) });
        patch(id, { status: 'done', doneAt: now(), waitUntil: undefined, error: undefined });
        persist();
        settle(id);
        return;
      } catch (e) {
        const c = deps.classify(e);
        if (c.kind === 'auth' || c.kind === 'nokey') {
          // Keep the note; the queue waits for a working key.
          patch(id, { status: 'queued', attempts: Math.max(0, item.attempts - 1), waitUntil: undefined, rateRetries: 0 });
          store.setState({ paused: true, pauseReason: c.kind });
          persist();
          return;
        }
        if (c.kind === 'rate' && item.rateRetries < maxRate) {
          const ms = c.retryAfterMs !== undefined ? Math.min(c.retryAfterMs, maxBackoff) : Math.min(baseBackoff * 2 ** item.rateRetries, maxBackoff);
          patch(id, { rateRetries: item.rateRetries + 1, waitUntil: now() + ms, error: undefined });
          const full = await wait(ms);
          patch(id, { waitUntil: undefined });
          if (!find(id)) return;
          if (!full || get().paused) { patch(id, { status: 'queued', rateRetries: item.rateRetries + 1 }); persist(); return; }
          continue;
        }
        patch(id, { status: 'failed', error: c.message ?? 'Failed', waitUntil: undefined });
        persist();
        return;
      }
    }
  }

  async function loop() {
    for (;;) {
      const s = get();
      if (!s.loaded || s.paused) return;
      const next = s.items.find((i) => i.status === 'queued' && canRun(i));
      if (!next) return;
      current = runItem(next);
      try { await current; } finally { current = null; }
    }
  }

  const kick = () => {
    if (loopPromise) return;
    loopPromise = loop().finally(() => { loopPromise = null; });
  };

  return {
    store,
    getState: get,
    async load() {
      let raw: unknown = null;
      try { raw = await deps.kv.get(key); } catch { raw = null; }
      const { items, paused } = sanitize(raw);
      // Anything typed before the stored queue finished loading stays behind it, in order.
      store.setState((s) => ({
        items: [...items, ...s.items],
        paused: paused || s.paused,
        pauseReason: paused ? 'user' : s.pauseReason,
        loaded: true,
      }));
      persist();
      kick();
    },
    enqueue(text, canvasId = null) {
      const t = text.trim().slice(0, MAX_NOTE_CHARS);
      if (!t || get().items.length >= MAX_QUEUE_ITEMS) return null;
      const item: QueueItem = { id: makeId(), text: t, status: 'queued', createdAt: now(), canvasId, attempts: 0, rateRetries: 0 };
      store.setState((s) => ({ items: [...s.items, item] }));
      if (get().loaded) persist();
      kick();
      return item;
    },
    remove(id) {
      const it = find(id);
      if (!it || it.status === 'processing') return false;
      store.setState((s) => ({ items: s.items.filter((i) => i.id !== id) }));
      persist();
      return true;
    },
    edit(id, text) {
      const t = text.trim().slice(0, MAX_NOTE_CHARS);
      const it = find(id);
      if (!it || it.status !== 'queued' || !t) return false;
      patch(id, { text: t });
      persist();
      return true;
    },
    retry(id) {
      const it = find(id);
      if (!it || it.status !== 'failed') return false;
      patch(id, { status: 'queued', error: undefined, rateRetries: 0 });
      persist();
      kick();
      return true;
    },
    prune(keep) {
      const drop = get().items.filter((i) => i.status !== 'processing' && !keep(i)).map((i) => i.id);
      if (!drop.length) return 0;
      store.setState((s) => ({ items: s.items.filter((i) => !drop.includes(i.id)) }));
      persist();
      return drop.length;
    },
    pause() {
      store.setState({ paused: true, pauseReason: 'user' });
      wake?.();
      persist();
    },
    pauseFor(reason) {
      store.setState({ paused: true, pauseReason: reason });
      persist();
    },
    resume() {
      store.setState({ paused: false, pauseReason: null });
      persist();
      kick();
    },
    kick,
    inflight: () => (current ?? Promise.resolve()).then(() => undefined, () => undefined),
    async drain() {
      while (loopPromise) await loopPromise;
    },
    flush: () => writeChain,
  };
}
