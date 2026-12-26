// Drag reproduction: real mouse moves in 8 directions x zoom x pan x grab point x block type.
// Works locally (dev handle) and on the live site (UI-only: toolbar-added blocks).
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/node_modules/playwright/index.mjs');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5174/app';
const live = !!process.env.LIVE;
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid=agent-input]');
await page.waitForTimeout(600);

const DIRS = { E: [1, 0], SE: [1, 1], S: [0, 1], SW: [-1, 1], W: [-1, 0], NW: [-1, -1], N: [0, -1], NE: [1, -1] };
const rows = [];
const bad = [];
const types = live ? ['text'] : ['text', 'code', 'diagram', 'drawing', 'note'];
for (const zoom of [1, 0.5, 2]) {
  for (const pan of [false, true]) {
    for (const type of types) {
      for (const grab of ['title', 'body', 'content']) {
        for (const [dn, [ux, uy]] of Object.entries(DIRS)) {
          let id;
          if (live) {
            const before = await page.$$eval('[data-block-id]', (e) => e.map((x) => x.dataset.blockId));
            await page.click('[aria-label="Text (T)"]');
            await page.waitForFunction((n) => document.querySelectorAll('[data-block-id]').length > n, before.length);
            id = (await page.$$eval('[data-block-id]', (e) => e.map((x) => x.dataset.blockId))).find((x) => !before.includes(x));
          } else {
            id = await page.evaluate(([type, zoom, pan]) => {
              const s = window.__canvasgpt.canvas.getState();
              s.resetCanvas?.();
              const st = window.__canvasgpt.canvas.getState();
              st.setViewport({ x: pan ? -300 : 0, y: pan ? -120 : 0, zoom });
              const bid = st.addBlock(type, { x: pan ? 700 : 500, y: pan ? 500 : 300 }, type === 'diagram' ? 'graph TD\n A-->B' : 'hello world');
              return bid;
            }, [type, zoom, pan]);
          }
          if (live) {
            await page.evaluate(() => 0);
          }
          await page.waitForTimeout(80);
          const loc = page.locator(`[data-block-id="${id}"]`);
          const b0 = await loc.boundingBox();
          let sel = grab === 'title' ? '[data-block-header] span' : grab === 'body' ? null : '[data-block-content]';
          let gx, gy;
          if (grab === 'title') { const hb = await loc.locator('[data-block-header]').boundingBox(); gx = hb.x + hb.width * 0.6; gy = hb.y + hb.height / 2; }
          else if (grab === 'body') { gx = b0.x + 6; gy = b0.y + b0.height * 0.6; }
          else { const cb = await loc.locator('[data-block-content]').boundingBox(); gx = cb.x + cb.width / 2; gy = cb.y + cb.height / 2; }
          if (gx > 1350 || gy > 850 || gx < 50 || gy < 50) { continue; }
          const dist = 90;
          await page.mouse.move(gx, gy);
          await page.mouse.down();
          await page.mouse.move(gx + ux * dist, gy + uy * dist, { steps: 6 });
          await page.mouse.up();
          await page.waitForTimeout(40);
          const b1 = await loc.boundingBox();
          const mdx = b1.x - b0.x, mdy = b1.y - b0.y;
          const ok = Math.abs(mdx - ux * dist) < 3 && Math.abs(mdy - uy * dist) < 3;
          rows.push({ zoom, pan, type, grab, dir: dn, ok, moved: [Math.round(mdx), Math.round(mdy)] });
          if (!ok) bad.push(`z${zoom} pan=${pan} ${type} ${grab} ${dn}: moved ${Math.round(mdx)},${Math.round(mdy)} expected ${ux * dist},${uy * dist}`);
          if (live) { await page.click(`[data-block-id="${id}"] [data-delete-block]`, { force: true }).catch(() => {}); }
        }
      }
    }
  }
}
const sum = {};
for (const r of rows) { const k = `${r.grab}:${r.dir}`; (sum[k] ||= { ok: 0, bad: 0 })[r.ok ? 'ok' : 'bad']++; }
console.log('total', rows.length, 'bad', bad.length);
console.log(JSON.stringify(sum));
console.log(bad.slice(0, 60).join('\n'));
await browser.close();
