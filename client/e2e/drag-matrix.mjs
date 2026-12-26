/**
 * Real-pointer drag matrix (Playwright). Seeds a realistic canvas through IndexedDB and drags nodes in 8 directions,
 * starting from the title, the body and the rendered text, for text/note/code/diagram nodes, collapsed nodes and
 * overlapping nodes, at zoom 50/75/100/200% and panned; plus slow/fast/one-jump drags, click, double-click and Esc.
 *   CANVASGPT_URL=http://localhost:5173/app PLAYWRIGHT=... node e2e/drag-matrix.mjs
 * Pass a URL argument to run it against a deployed site (the production build has no test handle; seeding uses IndexedDB).
 */
// Realistic canvas (text/note/code/table/diagram, collapsed, overlapping, zoomed, panned).
const { chromium } = await import(process.env.PLAYWRIGHT || '/tmp/node_modules/playwright/index.mjs');
const URL = process.argv[2] || process.env.CANVASGPT_URL || 'http://localhost:5173/app';
const SHOT = process.env.DRAG_MATRIX_SHOT || '/tmp/drag-matrix.png';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } }); const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const now = Date.now(); const mk = (id, type, x, y, w, h, content, extra = {}) => ({ id, type, position: { x, y }, size: { width: w, height: h }, content, meta: extra.meta ?? {}, createdAt: now, updatedAt: now, ...(extra.collapsed ? { collapsed: true } : {}) });
const LONG = '# Heading\n\nSome **bold** text with a [link](https://example.com) and `code`.\n\n- item one\n- item two\n- item three\n\nA long paragraph of text that wraps over several lines so that the drag can start on actual rendered words in the body of the block.';
const blocks = {
  t1: mk('t1', 'text', 100, 100, 320, 220, LONG),
  t2: mk('t2', 'text', 520, 120, 300, 200, 'Short text'),
  n1: mk('n1', 'note', 900, 100, 260, 160, 'An idea body with words', { meta: { kind: 'idea', title: 'Idea' } }),
  c1: mk('c1', 'code', 100, 420, 340, 180, 'function f(x) {\n  return x * 2;\n}'),
  col: mk('col', 'text', 520, 420, 300, 200, LONG, { collapsed: true }),
  col2: mk('col2', 'note', 900, 420, 260, 160, 'collapsed note', { meta: { kind: 'idea', title: 'Collapsed idea' }, collapsed: true }),
  d1: mk('d1', 'diagram', 100, 700, 340, 220, 'graph TD\n  A[Start] --> B[Step]\n  B --> C[End]'),
  ov1: mk('ov1', 'text', 560, 720, 300, 200, 'overlap A: ' + LONG),
  ov2: mk('ov2', 'text', 640, 780, 300, 200, 'overlap B (on top): ' + LONG),
};
const order = Object.keys(blocks);
const conns = [{ id: 'e1', sourceId: 't1', targetId: 't2', relation: 'leads-to' }, { id: 'e2', sourceId: 't2', targetId: 'n1', relation: 'supports' }, { id: 'e3', sourceId: 'c1', targetId: 'col', relation: 'relates-to' }];
await page.goto(URL, { waitUntil: 'networkidle' }); await page.waitForSelector('[data-testid=agent-input]');
const seed = async (viewport) => { await page.evaluate(async ({ blocks, order, conns, viewport }) => {
  const db = await new Promise((res, rej) => { const rq = indexedDB.open('keyval-store'); rq.onupgradeneeded = () => rq.result.createObjectStore('keyval'); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
  const put = (k, v) => new Promise((res, rej) => { const tx = db.transaction('keyval', 'readwrite'); tx.objectStore('keyval').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  const t = Date.now(), id = 'drag-canvas';
  await put('canvasgpt-workspace', { version: 1, lastOpenedId: id, nodes: { [id]: { id, type: 'canvas', name: 'D', parentId: null, createdAt: t, updatedAt: t, lastActive: t } } });
  await put(`canvas:${id}`, { version: 1, lastActive: t, viewport, blocks, blockOrder: order, connections: conns, selectedBlockIds: [], selectedConnectionId: null });
  db.close(); }, { blocks, order, conns, viewport });
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('[data-testid=agent-input]'); await page.waitForTimeout(900); };
const rect = (id) => page.evaluate((id) => { const e = document.querySelector(`[data-block-id="${id}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, id);
const dirs = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1], NE: [1, -1], NW: [-1, -1], SE: [1, 1], SW: [-1, 1] };
const rows = []; let total = 0, ok = 0;
// where to press, relative to the block rect (as fractions); y offsets in px for header
const spots = { header: (r) => [r.x + r.w * 0.5, r.y + 12], body: (r) => [r.x + r.w * 0.5, r.y + r.h * 0.55], text: (r) => [r.x + 40, r.y + 60], lowerLeft: (r) => [r.x + 24, r.y + r.h - 24] };
for (const [label, viewport] of [['zoom100', { x: 0, y: 0, zoom: 1 }], ['zoom50', { x: 100, y: 60, zoom: 0.5 }], ['zoom200', { x: -150, y: -100, zoom: 2 }], ['panned', { x: -380, y: -230, zoom: 0.75 }]]) {
  await seed(viewport);
  const ids = viewport.zoom === 2 ? ['t1', 't2'] : viewport.zoom === 0.5 ? Object.keys(blocks).filter((i) => i !== 'ov1') : ['t1', 't2', 'n1', 'c1', 'col', 'col2', 'd1', 'ov2'].filter((i) => label !== 'panned' || ['ov2', 'col', 'd1', 'c1'].includes(i) || true);
  for (const id of ids) {
    for (const [spot, fn] of Object.entries(spots)) {
      for (const [dn, [dx, dy]] of (spot === 'body' || spot === 'header') ? Object.entries(dirs) : [['SE', [1, 1]], ['NW', [-1, -1]]]) {
        let r = await rect(id); if (!r) continue;
        let [px, py] = fn(r); if (spot !== 'header' && r.h < 60) continue;
        if (px < 5 || px > 1395 || py < 5 || py > 895) continue;
        // pick the element actually under the pointer must belong to this block (overlap) — else skip
        const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-block-id]')?.dataset.blockId ?? null, [px, py]);
        if (under !== id) continue;
        const D = 70, tx = px + dx * D, ty = py + dy * D;
        if (tx < 5 || tx > 1395 || ty < 5 || ty > 895) continue;
        const before = r;
        await page.mouse.move(px, py); await page.mouse.down();
        await page.mouse.move(px + dx * D * 0.5, py + dy * D * 0.5, { steps: 6 }); await page.mouse.move(tx, ty, { steps: 6 }); await page.mouse.up();
        await page.waitForTimeout(60);
        const after = await rect(id);
        const mx = after.x - before.x, my = after.y - before.y;
        const good = Math.abs(mx - dx * D) <= 3 && Math.abs(my - dy * D) <= 3;
        total++; if (good) ok++; else rows.push({ label, id, spot, dir: dn, expected: [dx * D, dy * D], got: [Math.round(mx), Math.round(my)] });
        // undo the move (drag back) so geometry stays comparable
        await page.mouse.move(tx, ty); await page.mouse.down(); await page.mouse.move(px, py, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(40);
      }
    }
  }
}
// slow / fast / single-jump drags on a text block body, plus consecutive drags
await seed({ x: 0, y: 0, zoom: 1 });
const seqs = { 'jump (1 step)': 1, fast: 3, slow: 40 }; const extra = [];
for (const [name, steps] of Object.entries(seqs)) {
  const r = await rect('t1'); const px = r.x + 80, py = r.y + 100;
  await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.move(px - 90, py + 70, { steps }); await page.mouse.up(); await page.waitForTimeout(80);
  const a = await rect('t1'); extra.push({ name, moved: [Math.round(a.x - r.x), Math.round(a.y - r.y)], ok: Math.abs(a.x - r.x + 90) <= 3 && Math.abs(a.y - r.y - 70) <= 3 });
}
// click (no move) selects, does not move; double click edits and typing works; Esc exits
{ const r = await rect('t2'); await page.mouse.click(r.x + 60, r.y + 80); await page.waitForTimeout(100); const a = await rect('t2');
  const sel = await page.evaluate(() => document.querySelectorAll('[data-block-id].ring-1, [data-block-id][class*="selected"]').length);
  extra.push({ name: 'click does not move', ok: a.x === r.x && a.y === r.y, selectedEls: sel });
  await page.mouse.dblclick(r.x + 60, r.y + 80); await page.waitForTimeout(200);
  extra.push({ name: 'dblclick enters edit (textarea present)', ok: await page.evaluate(() => !!document.querySelector('[data-block-id="t2"] textarea')) });
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  extra.push({ name: 'Esc leaves edit', ok: await page.evaluate(() => !document.querySelector('[data-block-id="t2"] textarea')) }); }
console.log(JSON.stringify({ url: URL, total, ok, failures: rows.slice(0, 40), extra, pageErrors: errs }, null, 1));
await page.screenshot({ path: SHOT });
await b.close();
if (ok !== total || extra.some((e) => !e.ok) || errs.length) { console.error(`FAIL drag matrix: ${ok}/${total}`); process.exit(1); }
console.log(`PASS drag matrix: ${ok}/${total} drags + ${extra.length} interaction checks`);
