import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNoteQueue, QUEUE_STORAGE_KEY, type ErrorClass, type NoteQueue, type QueueDeps, type QueueItem } from './noteQueue';

function memoryKV(initial?: unknown) {
  const map = new Map<string, unknown>();
  if (initial !== undefined) map.set(QUEUE_STORAGE_KEY, initial);
  return {
    map,
    get: async (k: string) => map.get(k),
    set: async (k: string, v: unknown) => { map.set(k, JSON.parse(JSON.stringify(v))); },
  };
}
const stored = (kv: ReturnType<typeof memoryKV>) => kv.map.get(QUEUE_STORAGE_KEY) as { items: QueueItem[]; paused: boolean };

class Boom extends Error { constructor(public c: ErrorClass) { super('boom'); } }
const classify = (e: unknown): ErrorClass => (e instanceof Boom ? e.c : { kind: 'fail', message: e instanceof Error ? e.message : String(e) });

/** A processor whose notes finish only when the test says so. */
function gated() {
  const log: string[] = [];
  const waiting: { text: string; finish: () => void; fail: (e: unknown) => void }[] = [];
  let concurrent = 0, maxConcurrent = 0;
  const process: QueueDeps['process'] = (item) => new Promise<void>((resolve, reject) => {
    concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
    log.push(item.text);
    waiting.push({ text: item.text, finish: () => { concurrent--; resolve(); }, fail: (e) => { concurrent--; reject(e); } });
  });
  return { log, waiting, process, max: () => maxConcurrent };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const mk = (over: Partial<QueueDeps> & { kv?: ReturnType<typeof memoryKV> } = {}) => {
  const kv = over.kv ?? memoryKV();
  const q = createNoteQueue({ kv, classify, process: async () => {}, doneTtlMs: 0, ...over });
  return { q, kv };
};
const texts = (q: NoteQueue) => q.getState().items.map((i) => `${i.text}:${i.status}`);

describe('order and one-at-a-time', () => {
  it('processes strictly FIFO and never two notes at once', async () => {
    const g = gated();
    const { q } = mk({ process: g.process });
    await q.load();
    for (const t of ['a', 'b', 'c', 'd', 'e']) q.enqueue(t);
    await tick();
    expect(g.log).toEqual(['a']);
    expect(texts(q)).toEqual(['a:processing', 'b:queued', 'c:queued', 'd:queued', 'e:queued']);
    for (let i = 0; i < 5; i++) { await tick(); g.waiting[i]!.finish(); await tick(); }
    await q.drain();
    expect(g.log).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(g.max()).toBe(1);
    expect(q.getState().items).toEqual([]); // done items are dropped after their short display time
  });

  it('keeps enqueueing while a note is processing (the input is never blocked)', async () => {
    const g = gated();
    const { q } = mk({ process: g.process });
    await q.load();
    q.enqueue('slow');
    await tick();
    for (let i = 0; i < 4; i++) expect(q.enqueue(`n${i}`)).not.toBeNull();
    expect(q.getState().items).toHaveLength(5);
    expect(g.log).toEqual(['slow']);
  });

  it('ignores empty notes and trims text', () => {
    const { q } = mk();
    expect(q.enqueue('   ')).toBeNull();
    expect(q.enqueue('  hi  ')!.text).toBe('hi');
  });

  it('a done note stays visible for doneTtlMs, then goes', async () => {
    vi.useFakeTimers();
    try {
      const { q } = mk({ doneTtlMs: 2500 });
      await q.load();
      q.enqueue('x');
      await vi.advanceTimersByTimeAsync(10);
      expect(texts(q)).toEqual(['x:done']);
      await vi.advanceTimersByTimeAsync(2600);
      expect(q.getState().items).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('a failed note does not block the ones behind it, and can be retried', async () => {
    let fail = true;
    const seen: string[] = [];
    const { q } = mk({ process: async (i) => { seen.push(i.text); if (i.text === 'bad' && fail) throw new Error('model said no'); } });
    await q.load();
    q.enqueue('bad'); q.enqueue('good');
    await q.drain();
    expect(texts(q)).toEqual(['bad:failed']);
    expect(q.getState().items[0]!.error).toBe('model said no');
    expect(seen).toEqual(['bad', 'good']);
    fail = false;
    expect(q.retry(q.getState().items[0]!.id)).toBe(true);
    await q.drain();
    expect(seen).toEqual(['bad', 'good', 'bad']);
    expect(q.getState().items).toEqual([]);
  });

  it('only runs notes for the open canvas, and picks them up when it opens', async () => {
    let open = 'A';
    const seen: string[] = [];
    const { q } = mk({ process: async (i) => { seen.push(i.text); }, canRun: (i) => i.canvasId === open });
    await q.load();
    q.enqueue('on-a', 'A'); q.enqueue('on-b', 'B'); q.enqueue('on-a-2', 'A');
    await q.drain();
    expect(seen).toEqual(['on-a', 'on-a-2']);
    open = 'B'; q.kick(); await q.drain();
    expect(seen).toEqual(['on-a', 'on-a-2', 'on-b']);
  });

  it('prune drops notes for a deleted canvas', async () => {
    const { q } = mk({ canRun: () => false });
    await q.load();
    q.enqueue('keep', 'A'); q.enqueue('gone', 'DELETED');
    expect(q.prune((i) => i.canvasId === 'A')).toBe(1);
    expect(texts(q)).toEqual(['keep:queued']);
    expect(q.prune(() => true)).toBe(0);
  });

  it('nothing runs before the persisted queue has loaded', async () => {
    const seen: string[] = [];
    const { q } = mk({ process: async (i) => { seen.push(i.text); } });
    q.enqueue('early');
    await tick();
    expect(seen).toEqual([]);
    await q.load();
    await q.drain();
    expect(seen).toEqual(['early']);
  });
});

describe('persistence', () => {
  it('persists queued and failed notes, never done ones, and resumes after a reload in order', async () => {
    const g = gated();
    const kv = memoryKV();
    const a = createNoteQueue({ kv, classify, process: g.process, doneTtlMs: 0 });
    await a.load();
    for (const t of ['one', 'two', 'three']) a.enqueue(t, 'cv');
    await tick();
    await a.flush();
    // "one" is mid-flight; the page closes here.
    expect(stored(kv).items.map((i) => `${i.text}:${i.status}`)).toEqual(['one:queued', 'two:queued', 'three:queued']);

    const seen: string[] = [];
    const b = createNoteQueue({ kv, classify, process: async (i) => { seen.push(i.text); }, doneTtlMs: 0 });
    await b.load();
    await b.drain();
    expect(seen).toEqual(['one', 'two', 'three']);
    await b.flush();
    expect(stored(kv).items).toEqual([]);
  });

  it('keeps a failed note and its reason across a reload, without re-running it', async () => {
    const kv = memoryKV();
    const a = createNoteQueue({ kv, classify, process: async () => { throw new Error('nope'); }, doneTtlMs: 0 });
    await a.load(); a.enqueue('x'); await a.drain(); await a.flush();
    const seen: string[] = [];
    const b = createNoteQueue({ kv, classify, process: async (i) => { seen.push(i.text); }, doneTtlMs: 0 });
    await b.load(); await b.drain();
    expect(seen).toEqual([]);
    expect(b.getState().items[0]).toMatchObject({ text: 'x', status: 'failed', error: 'nope' });
  });

  it('a user pause survives a reload; a key problem does not', async () => {
    const kv = memoryKV();
    const a = createNoteQueue({ kv, classify, process: async () => {}, doneTtlMs: 0 });
    await a.load(); a.pause(); a.enqueue('held'); await a.flush();
    const seen: string[] = [];
    const b = createNoteQueue({ kv, classify, process: async (i) => { seen.push(i.text); }, doneTtlMs: 0 });
    await b.load(); await b.drain();
    expect(b.getState()).toMatchObject({ paused: true, pauseReason: 'user' });
    expect(seen).toEqual([]);
    b.resume(); await b.drain();
    expect(seen).toEqual(['held']);

    const kv2 = memoryKV();
    const c = createNoteQueue({ kv: kv2, classify, process: async () => { throw new Boom({ kind: 'auth' }); }, doneTtlMs: 0 });
    await c.load(); c.enqueue('y'); await c.drain(); await c.flush();
    expect(c.getState().paused).toBe(true);
    expect(stored(kv2).paused).toBe(false);
  });

  it('survives corrupt or foreign stored data', async () => {
    for (const bad of ['junk', 42, { items: 'no' }, { items: [null, { id: 1 }, { id: 'ok', text: '   ' }] }]) {
      const { q } = mk({ kv: memoryKV(bad) });
      await q.load();
      expect(q.getState().items).toEqual([]);
      expect(q.getState().loaded).toBe(true);
    }
  });

  it('a storage failure never breaks the queue', async () => {
    const seen: string[] = [];
    const kv = { get: async () => { throw new Error('idb down'); }, set: async () => { throw new Error('idb down'); } };
    const q = createNoteQueue({ kv, classify, process: async (i) => { seen.push(i.text); }, doneTtlMs: 0 });
    await q.load(); q.enqueue('still works'); await q.drain();
    expect(seen).toEqual(['still works']);
  });
});

describe('edit, remove, pause and resume', () => {
  it('edits and removes queued notes before they start, but not the one in flight', async () => {
    const g = gated();
    const { q } = mk({ process: g.process });
    await q.load();
    const a = q.enqueue('first')!, b = q.enqueue('second')!, c = q.enqueue('third')!;
    await tick();
    expect(q.edit(a.id, 'nope')).toBe(false);
    expect(q.remove(a.id)).toBe(false);
    expect(q.edit(b.id, '  second, edited ')).toBe(true);
    expect(q.edit(b.id, '   ')).toBe(false);
    expect(q.remove(c.id)).toBe(true);
    g.waiting[0]!.finish();
    await tick(); await tick();
    expect(g.log).toEqual(['first', 'second, edited']);
    g.waiting[1]!.finish();
    await q.drain();
  });

  it('pause lets the current note finish and holds the rest; resume continues in order', async () => {
    const g = gated();
    const { q } = mk({ process: g.process });
    await q.load();
    q.enqueue('a'); q.enqueue('b'); q.enqueue('c');
    await tick();
    q.pause();
    g.waiting[0]!.finish();
    await q.drain();
    expect(g.log).toEqual(['a']);
    expect(texts(q)).toEqual(['b:queued', 'c:queued']);
    q.enqueue('d');
    await tick();
    expect(g.log).toEqual(['a']);
    q.resume();
    await tick(); g.waiting[1]!.finish();
    await tick(); g.waiting[2]!.finish();
    await tick(); g.waiting[3]!.finish();
    await q.drain();
    expect(g.log).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('errors: 401 pauses, 429 backs off', () => {
  it('a 401 pauses the queue, keeps the note queued and its place, and resumes from the same note', async () => {
    let bad = true;
    const seen: string[] = [];
    const { q } = mk({ process: async (i) => { seen.push(i.text); if (bad) throw new Boom({ kind: 'auth' }); } });
    await q.load();
    q.enqueue('a'); q.enqueue('b');
    await q.drain();
    expect(q.getState()).toMatchObject({ paused: true, pauseReason: 'auth' });
    expect(texts(q)).toEqual(['a:queued', 'b:queued']);
    expect(q.getState().items[0]!.attempts).toBe(0);
    bad = false;
    q.resume();
    await q.drain();
    expect(seen).toEqual(['a', 'a', 'b']);
  });

  it('"nokey" pauses the same way', async () => {
    const { q } = mk({ process: async () => { throw new Boom({ kind: 'nokey' }); } });
    await q.load(); q.enqueue('a'); await q.drain();
    expect(q.getState()).toMatchObject({ paused: true, pauseReason: 'nokey' });
  });

  describe('429', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const rate = (retryAfterMs?: number) => new Boom({ kind: 'rate', message: 'Rate limited', retryAfterMs });

    it('honours Retry-After, shows the wait, holds the queue, then retries the same note', async () => {
      let calls = 0;
      const seen: string[] = [];
      const { q } = mk({ process: async (i) => { seen.push(i.text); if (i.text === 'a' && ++calls === 1) throw rate(12_000); } });
      await q.load();
      q.enqueue('a'); q.enqueue('b');
      await vi.advanceTimersByTimeAsync(50);
      const a = q.getState().items[0]!;
      expect(a.status).toBe('processing');
      expect(a.waitUntil! - Date.now()).toBeGreaterThan(11_000);
      expect(a.waitUntil! - Date.now()).toBeLessThanOrEqual(12_000);
      expect(seen).toEqual(['a']); // b does not jump the queue
      await vi.advanceTimersByTimeAsync(11_000);
      expect(seen).toEqual(['a']);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(seen).toEqual(['a', 'a', 'b']);
      expect(q.getState().items).toEqual([]);
    });

    it('backs off exponentially without Retry-After, then fails with the reason after the retry budget', async () => {
      const times: number[] = [];
      const { q } = mk({ baseBackoffMs: 1000, maxRateRetries: 3, process: async () => { times.push(Date.now()); throw rate(); } });
      await q.load(); q.enqueue('a');
      await vi.advanceTimersByTimeAsync(20_000);
      const gaps = times.slice(1).map((t, i) => t - times[i]!);
      expect(gaps).toEqual([1000, 2000, 4000]);
      expect(q.getState().items[0]).toMatchObject({ status: 'failed', error: 'Rate limited' });
    });

    it('caps a huge Retry-After', async () => {
      const { q } = mk({ maxBackoffMs: 30_000, process: async () => { throw rate(10 * 60_000); } });
      await q.load(); q.enqueue('a');
      await vi.advanceTimersByTimeAsync(10);
      expect(q.getState().items[0]!.waitUntil! - Date.now()).toBeLessThanOrEqual(30_000);
    });

    it('pausing during the wait puts the note back in the queue; resume retries it', async () => {
      let n = 0;
      const seen: string[] = [];
      const { q } = mk({ process: async (i) => { seen.push(i.text); if (++n === 1) throw rate(30_000); } });
      await q.load(); q.enqueue('a');
      await vi.advanceTimersByTimeAsync(100);
      q.pause();
      await vi.advanceTimersByTimeAsync(100);
      expect(texts(q)).toEqual(['a:queued']);
      expect(q.getState().items[0]!.waitUntil).toBeUndefined();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(seen).toEqual(['a']);
      q.resume();
      await vi.advanceTimersByTimeAsync(100);
      expect(seen).toEqual(['a', 'a']);
    });

    it('an HTTP-level wait reported by the client shows on the note', async () => {
      let release!: () => void;
      const { q } = mk({ process: (_i, ctx) => new Promise<void>((r) => { ctx.onWait(7000); release = r; }) });
      await q.load(); q.enqueue('a');
      await vi.advanceTimersByTimeAsync(10);
      expect(q.getState().items[0]!.waitUntil! - Date.now()).toBeGreaterThan(6000);
      release(); await vi.advanceTimersByTimeAsync(10);
      expect(q.getState().items).toEqual([]);
    });
  });
});
