/**
 * Stress benchmark: node-count scaling for drag / pan / zoom / save.
 *   node e2e/perf-bench.mjs [--sizes 200,500,1000] [--out file.json]
 * Env: CANVASGPT_URL (default http://localhost:5174/app), PLAYWRIGHT.
 */
import { writeFileSync } from 'node:fs';
import { buildFixture, seedCanvas, startMeter, stopMeter, cdpMetrics, sleep } from './perf-lib.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/node_modules/playwright/index.mjs');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5174/app';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const sizes = arg('--sizes', '200,500,1000').split(',').map(Number);
const outFile = arg('--out', '');
const results = {};

const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
for (const n of sizes) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const fx = buildFixture(n);
  const R = (results[n] = { blocks: n, edges: fx.connections.length });

  // boot time with fixture
  await page.goto(URL, { waitUntil: 'networkidle' });
  await seedCanvas(page, URL, fx, { x: -fx.center.x * 0.5 + 700, y: -fx.center.y * 0.5 + 450, zoom: 0.5 });
  const dom = () => page.evaluate(() => ({ blocks: document.querySelectorAll('[data-block-id]').length, nodes: document.getElementsByTagName('*').length, heap: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6) }));
  Object.assign(R, { dom: await dom() });
  const boot = await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.duration);
  R.bootMs = Math.round(boot);

  const run = async (name, fn, ms) => {
    const c0 = await cdpMetrics(page, cdp);
    await startMeter(page);
    const t0 = Date.now();
    await fn();
    const el = Date.now() - t0;
    const r = await stopMeter(page, el);
    const c1 = await cdpMetrics(page, cdp);
    r.scriptMs = Math.round((c1.script - c0.script) * 1000);
    r.layoutMs = Math.round((c1.layout - c0.layout) * 1000);
    r.styleMs = Math.round((c1.style - c0.style) * 1000);
    r.durationMs = el;
    R[name] = r;
    await page.waitForTimeout(250);
  };

  // pick the block nearest the screen centre as the drag target
  const centre = async () => page.evaluate(() => {
    let best = null, bd = 1e9;
    for (const el of document.querySelectorAll('[data-block-id]')) {
      const b = el.getBoundingClientRect(); const d = Math.hypot(b.x + b.width / 2 - 700, b.y + b.height / 2 - 450);
      if (d < bd && b.width > 0) { bd = d; best = el; }
    }
    const h = best.querySelector('[data-block-header]').getBoundingClientRect();
    return { id: best.dataset.blockId, x: h.x + h.width * 0.6, y: h.y + h.height / 2 };
  });

  // DRAG: 120 paced pointer moves, circling
  await run('drag', async () => {
    const c = await centre();
    await page.mouse.move(c.x, c.y); await page.mouse.down();
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      await page.mouse.move(c.x + Math.sin(a) * 150, c.y + (1 - Math.cos(a)) * 100);
      await sleep(14);
    }
    await page.mouse.up();
  });

  // PAN: 120 wheel events
  await run('pan', async () => {
    await page.mouse.move(700, 450);
    for (let i = 0; i < 120; i++) { await page.mouse.wheel(i < 60 ? 18 : -18, i < 60 ? 12 : -12); await sleep(14); }
  });

  // ZOOM: ctrl+wheel in to 2x-ish then out to the minimum
  await run('zoom', async () => {
    await page.mouse.move(700, 450);
    await page.keyboard.down('Control');
    for (let i = 0; i < 150; i++) { await page.mouse.wheel(0, i < 75 ? 100 : -100); await sleep(14); }
    await page.keyboard.up('Control');
  });

  // SAVE: modify one block, time flush; plus a bulk change
  R.save = await page.evaluate(async () => {
    const out = {};
    const ws = window.__canvasgpt?.workspace, cv = window.__canvasgpt?.canvas;
    if (!ws) return null;
    const id = cv.getState().blockOrder[0];
    const times = [];
    for (let i = 0; i < 5; i++) {
      cv.getState().moveBlock(id, { x: i * 3, y: i * 5 });
      const t0 = performance.now();
      await ws.getState().flush();
      times.push(performance.now() - t0);
    }
    out.flushMs = +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1);
    // burst: 200 updates in 1s, count how many store writes hit IndexedDB
    let writes = 0;
    const proto = IDBObjectStore.prototype, orig = proto.put;
    proto.put = function (...a) { writes++; return orig.apply(this, a); };
    const t0 = performance.now(); let blocked = 0;
    for (let i = 0; i < 200; i++) {
      cv.getState().moveBlock(id, { x: i, y: i });
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise((r) => setTimeout(r, 3000));
    proto.put = orig;
    out.burstWrites = writes;
    return out;
  });

  console.log(`\n== ${n} blocks / ${fx.connections.length} edges ==`);
  console.log(JSON.stringify(R, null, 1));
  await ctx.close();
}
await browser.close();
if (outFile) writeFileSync(outFile, JSON.stringify(results, null, 2));
