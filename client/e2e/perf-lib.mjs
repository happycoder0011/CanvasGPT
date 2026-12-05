/** Shared helpers for the perf benchmark and smoke checks: stress fixtures and an interaction meter. */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MD = [
  '# Heading\n\nSome **bold** text with a list:\n\n- first point\n- second point\n- third `code` point\n\n> a quote worth keeping',
  'Plain paragraph about the idea. It spans a couple of lines so the block has some height to lay out and paint.',
  'Inline math $E = mc^2$ and a block:\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$',
  '## Notes\n\n1. one\n2. two\n3. three\n\n| a | b |\n|---|---|\n| 1 | 2 |',
];

/** Deterministic PRNG so before/after runs use the same fixture. */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function buildFixture(n, { seed = 7, edgeRatio = 1.5, cols } = {}) {
  const rand = rng(seed);
  const C = cols ?? Math.ceil(Math.sqrt(n * 1.4));
  const now = Date.now();
  const blocks = {};
  const order = [];
  const ids = [];
  const sizes = { text: [260, 170], code: [300, 170], note: [240, 150], diagram: [320, 220], table: [300, 170], drawing: [260, 170] };
  let diagrams = 0;
  for (let i = 0; i < n; i++) {
    const r = rand();
    let type = r < 0.5 ? 'text' : r < 0.68 ? 'code' : r < 0.88 ? 'note' : r < 0.93 ? 'table' : r < 0.96 ? 'drawing' : 'diagram';
    if (type === 'diagram' && diagrams >= 24) type = 'text';
    if (type === 'diagram') diagrams++;
    const id = `fx${i}`;
    const [w, h] = sizes[type];
    const content = type === 'code' ? `function f${i}(x) {\n  return x * ${i};\n}`
      : type === 'diagram' ? `graph TD\n  A${i}[Start] --> B${i}[Step]\n  B${i} --> C${i}[End]`
      : type === 'table' ? '' : type === 'drawing' ? '' : MD[i % MD.length];
    const meta = type === 'note' && i % 2 === 0 ? { kind: 'idea', title: `Idea ${i}` } : {};
    blocks[id] = {
      id, type, position: { x: (i % C) * 300, y: Math.floor(i / C) * 230 }, size: { width: w, height: h },
      content, meta, createdAt: now, updatedAt: now,
    };
    order.push(id); ids.push(id);
  }
  const rels = ['supports', 'leads-to', 'relates-to', 'contains', 'example-of'];
  const connections = [];
  const E = Math.round(n * edgeRatio);
  for (let k = 0; k < E; k++) {
    const a = Math.floor(rand() * n);
    const dx = [1, C, C + 1, C - 1, 2][Math.floor(rand() * 5)];
    const b = Math.min(n - 1, a + dx);
    if (a === b) continue;
    connections.push({ id: `fe${k}`, sourceId: ids[a], targetId: ids[b], relation: rels[k % rels.length] });
  }
  return { blocks, blockOrder: order, connections, center: { x: (C / 2) * 300, y: (Math.floor(n / C) / 2) * 230 }, cols: C };
}

/** Seed IndexedDB (idb-keyval layout) with one canvas, then reload so the app boots from it. */
export async function seedCanvas(page, url, fixture, viewport = { x: 0, y: 0, zoom: 1 }) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=agent-input]');
  await page.evaluate(async ({ fixture, viewport }) => {
    const db = await new Promise((res, rej) => {
      const rq = indexedDB.open('keyval-store');
      rq.onupgradeneeded = () => rq.result.createObjectStore('keyval');
      rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
    });
    const put = (k, v) => new Promise((res, rej) => {
      const tx = db.transaction('keyval', 'readwrite'); tx.objectStore('keyval').put(v, k);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    const del = (k) => new Promise((res) => { const tx = db.transaction('keyval', 'readwrite'); tx.objectStore('keyval').delete(k); tx.oncomplete = res; });
    const now = Date.now();
    const id = 'perf-canvas';
    const index = { version: 1, lastOpenedId: id, nodes: { [id]: { id, type: 'canvas', name: 'Perf', parentId: null, createdAt: now, updatedAt: now, lastActive: now } } };
    await put('canvasgpt-workspace', index);
    await put(`canvas:${id}`, {
      version: 1, lastActive: now, viewport, blocks: fixture.blocks, blockOrder: fixture.blockOrder,
      connections: fixture.connections, selectedBlockIds: [], selectedConnectionId: null,
    });
    await del('canvasgpt-canvas-state');
    db.close();
  }, { fixture, viewport });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=agent-input]');
  await page.waitForTimeout(800);
}

/** In-page frame meter: rAF intervals + longtasks + input→next-frame latency. */
export async function startMeter(page) {
  await page.evaluate(() => {
    const m = (window.__meter = { frames: [], lat: [], long: [], last: 0, running: true, pending: [] });
    const tick = (t) => {
      if (!m.running) return;
      if (m.last) m.frames.push(t - m.last);
      m.last = t;
      for (const t0 of m.pending) m.lat.push(performance.now() - t0);
      m.pending = [];
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    for (const type of ['pointermove', 'wheel']) window.addEventListener(type, () => m.pending.push(performance.now()), true);
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) m.long.push(e.duration); }).observe({ entryTypes: ['longtask'] });
    } catch {}
  });
}

const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };

export async function stopMeter(page, elapsedMs) {
  const m = await page.evaluate(() => { window.__meter.running = false; return window.__meter; });
  const total = m.frames.reduce((a, b) => a + b, 0) || 1;
  return {
    fps: +(m.frames.length / (elapsedMs / 1000)).toFixed(1),
    frameP50: +pct(m.frames, 50).toFixed(1),
    frameP95: +pct(m.frames, 95).toFixed(1),
    frameMax: +Math.max(0, ...m.frames).toFixed(1),
    latencyP50: +pct(m.lat, 50).toFixed(1),
    latencyP95: +pct(m.lat, 95).toFixed(1),
    longTasks: m.long.length,
    longTaskMs: +m.long.reduce((a, b) => a + b, 0).toFixed(0),
    frames: m.frames.length,
  };
}

export async function cdpMetrics(page, cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const o = {}; for (const x of metrics) o[x.name] = x.value;
  return { script: o.ScriptDuration, layout: o.LayoutDuration, style: o.RecalcStyleDuration, task: o.TaskDuration };
}
