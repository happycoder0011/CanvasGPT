/**
 * Drag, interaction-model and performance smoke checks.
 *   CANVASGPT_URL=http://localhost:5174/ node e2e/drag-perf.mjs [outDir]
 * Needs the dev store handle (dev server, or a build made with VITE_E2E_HANDLE=1).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildFixture, sleep } from './perf-lib.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/';
const OUT = process.argv[2] || '/tmp/canvasgpt-e2e';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForSelector('[data-testid=agent-input]');
await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
await page.waitForTimeout(400);

const DIRS = { E: [1, 0], SE: [1, 1], S: [0, 1], SW: [-1, 1], W: [-1, 0], NW: [-1, -1], N: [0, -1], NE: [1, -1] };
const cv = (fn, arg) => page.evaluate(fn, arg);
const reset = (vp = { x: 0, y: 0, zoom: 1 }) => cv((vp) => {
  const c = window.__canvasgpt.canvas;
  c.getState().resetCanvas();
  c.getState().setViewport(vp);
}, vp);
const add = (type, x, y, content = 'hello world') => cv(([type, x, y, content]) => window.__canvasgpt.canvas.getState().addBlock(type, { x, y }, content), [type, x, y, content]);
const box = (id) => page.locator(`[data-block-id="${id}"]`).boundingBox();
const cursorAt = (x, y) => page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? getComputedStyle(el).cursor : null; }, [x, y]);

// ── 1. Dragging works in every direction, at every zoom/pan, wherever the block sits in z-order ──
{
  const bad = [];
  let n = 0;
  for (const [zoom, panned] of [[1, false], [0.5, false], [2, false], [1, true], [0.5, true]]) {
    for (const grab of ['title', 'body']) {
      for (const [dn, [ux, uy]] of Object.entries(DIRS)) {
        await reset({ x: panned ? -260 : 0, y: panned ? -90 : 0, zoom });
        const px = panned ? 700 : 450, py = panned ? 420 : 300;
        const first = await add('text', px, py, 'first');            // bottom of the z-order
        await add('text', px + 700 / zoom, py, 'second');
        await add('code', px, py + 420 / zoom, 'third');
        await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
        await page.waitForTimeout(60);
        const b0 = await box(first);
        let gx, gy;
        if (grab === 'title') { const h = await page.locator(`[data-block-id="${first}"] [data-block-header]`).boundingBox(); gx = h.x + h.width * 0.6; gy = h.y + h.height / 2; }
        else { const c = await page.locator(`[data-block-id="${first}"] [data-block-content]`).boundingBox(); gx = c.x + c.width / 2; gy = c.y + c.height / 2; }
        const dist = 90;
        await page.mouse.move(gx, gy);
        await page.mouse.down();
        await page.mouse.move(gx + ux * dist, gy + uy * dist, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(40);
        const b1 = await box(first);
        const dx = b1.x - b0.x, dy = b1.y - b0.y;
        n++;
        if (Math.abs(dx - ux * dist) > 2 || Math.abs(dy - uy * dist) > 2) bad.push(`z${zoom}${panned ? 'p' : ''} ${grab} ${dn}: ${Math.round(dx)},${Math.round(dy)}`);
      }
    }
  }
  check(`block follows the pointer in all 8 directions (${n} drags: zoom 1/0.5/2, panned, title + body, bottom of z-order)`, bad.length === 0, bad.slice(0, 5).join(' | '));
}

// ── 2. Interaction model: hover = grab, press-drag moves without selecting first, click = edit, Esc = leave ──
{
  await reset();
  const ids = {
    text: await add('text', 100, 120, '# Title\n\nSome *markdown* body'),
    note: await add('note', 480, 120, 'a quick note'),
    code: await add('code', 100, 420, 'const x = 1;'),
    diagram: await add('diagram', 480, 420, 'graph TD\n A-->B'),
    table: await add('table', 860, 120, ''),
    drawing: await add('drawing', 860, 420, ''),
  };
  await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
  await page.waitForTimeout(700);

  const cursors = {};
  for (const [type, id] of Object.entries(ids)) {
    const c = await page.locator(`[data-block-id="${id}"] [data-block-content]`).boundingBox();
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    cursors[type] = await cursorAt(c.x + c.width / 2, c.y + c.height / 2);
  }
  check('hovering any block body (text, note, code, diagram, table, drawing) shows the grab cursor, no I-beam',
    Object.values(cursors).every((c) => c === 'grab'), JSON.stringify(cursors));

  // unselected block dragged straight from its content
  const bad = [];
  for (const [dn, [ux, uy]] of Object.entries(DIRS)) {
    await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
    await cv(([id]) => window.__canvasgpt.canvas.getState().moveBlock(id, { x: 500, y: 300 }), [ids.text]);
    await page.waitForTimeout(40);
    const b0 = await box(ids.text);
    const c = await page.locator(`[data-block-id="${ids.text}"] [data-block-content]`).boundingBox();
    const gx = c.x + c.width / 2, gy = c.y + c.height / 2;
    const sel0 = await cv((id) => window.__canvasgpt.canvas.getState().selectedBlockIds.includes(id), ids.text);
    await page.mouse.move(gx, gy);
    await page.mouse.down();
    await page.mouse.move(gx + ux * 80, gy + uy * 80, { steps: 8 });
    const during = await cursorAt(gx + ux * 80, gy + uy * 80);
    await page.mouse.up();
    await page.waitForTimeout(40);
    const b1 = await box(ids.text);
    const st = await cv((id) => { const s = window.__canvasgpt.canvas.getState(); return { sel: s.selectedBlockIds.includes(id), editing: !!document.querySelector(`[data-block-id="${id}"][data-editing]`) }; }, ids.text);
    if (sel0 || Math.abs(b1.x - b0.x - ux * 80) > 2 || Math.abs(b1.y - b0.y - uy * 80) > 2 || !st.sel || st.editing || during !== 'grabbing') {
      bad.push(`${dn}: moved ${Math.round(b1.x - b0.x)},${Math.round(b1.y - b0.y)} sel0=${sel0} sel=${st.sel} editing=${st.editing} cursor=${during}`);
    }
  }
  check('dragging an unselected block from its content moves it in all 8 directions, selects it, shows grabbing, does not enter edit', bad.length === 0, bad.slice(0, 3).join(' | '));

  // click (no movement) → edit mode with a text cursor and a focused, writable textarea
  await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
  await cv(([id]) => window.__canvasgpt.canvas.getState().moveBlock(id, { x: 300, y: 250 }), [ids.text]);
  await page.waitForTimeout(60);
  const c = await page.locator(`[data-block-id="${ids.text}"] [data-block-content]`).boundingBox();
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
  await page.waitForTimeout(120);
  const ed = await cv((id) => {
    const root = document.querySelector(`[data-block-id="${id}"]`);
    const ta = root.querySelector('textarea');
    const content = root.querySelector('[data-block-content]');
    return { editing: root.dataset.editing === 'true', focused: !!ta && document.activeElement === ta, cursor: getComputedStyle(content).cursor };
  }, ids.text);
  check('click (no drag) enters edit mode: textarea focused, text cursor', ed.editing && ed.focused && ed.cursor === 'text', JSON.stringify(ed));
  await page.keyboard.type('XYZ');
  const typed = await cv((id) => window.__canvasgpt.canvas.getState().blocks[id].content, ids.text);
  check('typing while editing changes the content', typed.includes('XYZ'), typed.slice(-12));

  // text selection works while editing: drag inside the textarea must not move the block
  const bb0 = await box(ids.text);
  const ta = await page.locator(`[data-block-id="${ids.text}"] textarea`).boundingBox();
  await page.mouse.move(ta.x + 20, ta.y + 12); await page.mouse.down(); await page.mouse.move(ta.x + 120, ta.y + 12, { steps: 5 }); await page.mouse.up();
  const bb1 = await box(ids.text);
  const selLen = await cv(() => { const t = document.activeElement; return t && 'selectionStart' in t ? t.selectionEnd - t.selectionStart : -1; });
  check('while editing, dragging in the body selects text and does not move the block', Math.abs(bb1.x - bb0.x) < 1 && Math.abs(bb1.y - bb0.y) < 1 && selLen > 0, `moved ${bb1.x - bb0.x},${bb1.y - bb0.y} selected=${selLen}`);

  // title strip still moves an editing block
  const h = await page.locator(`[data-block-id="${ids.text}"] [data-block-header]`).boundingBox();
  await page.mouse.move(h.x + h.width * 0.6, h.y + h.height / 2); await page.mouse.down();
  await page.mouse.move(h.x + h.width * 0.6 + 60, h.y + h.height / 2 + 40, { steps: 6 }); await page.mouse.up();
  const bb2 = await box(ids.text);
  check('title strip moves a block that is being edited', Math.abs(bb2.x - bb1.x - 60) < 2 && Math.abs(bb2.y - bb1.y - 40) < 2, `${bb2.x - bb1.x},${bb2.y - bb1.y}`);

  // Esc leaves edit mode
  const ta2 = page.locator(`[data-block-id="${ids.text}"] textarea`);
  await ta2.click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const after = await cv((id) => {
    const root = document.querySelector(`[data-block-id="${id}"]`);
    const content = root.querySelector('[data-block-content]');
    return { editing: root.dataset.editing === 'true', ta: !!root.querySelector('textarea'), cursor: getComputedStyle(content).cursor, blockCount: Object.keys(window.__canvasgpt.canvas.getState().blocks).length };
  }, ids.text);
  check('Esc exits edit mode (no textarea, grab cursor again, block kept)', !after.editing && !after.ta && after.cursor === 'grab' && after.blockCount === 6, JSON.stringify(after));

  // click again re-enters edit mode (Esc must not wedge it)
  const c2 = await page.locator(`[data-block-id="${ids.text}"] [data-block-content]`).boundingBox();
  await page.mouse.click(c2.x + c2.width / 2, c2.y + c2.height / 2);
  await page.waitForTimeout(120);
  const again = await cv((id) => !!document.querySelector(`[data-block-id="${id}"] textarea`) && document.activeElement?.tagName === 'TEXTAREA', ids.text);
  check('clicking again after Esc re-enters edit mode', again);

  // clicking outside leaves edit mode
  await page.mouse.click(40, 700);
  await page.waitForTimeout(120);
  const outside = await cv((id) => ({ ta: !!document.querySelector(`[data-block-id="${id}"] textarea`), sel: window.__canvasgpt.canvas.getState().selectedBlockIds.length }), ids.text);
  check('clicking the empty canvas leaves edit mode and deselects', !outside.ta && outside.sel === 0, JSON.stringify(outside));

  // code / table / drawing / diagram: click enters edit, content becomes interactive
  const kinds = {};
  for (const type of ['code', 'diagram', 'table', 'drawing']) {
    await page.mouse.click(40, 700);
    const cb = await page.locator(`[data-block-id="${ids[type]}"] [data-block-content]`).boundingBox();
    await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
    await page.waitForTimeout(150);
    kinds[type] = await cv((id) => {
      const root = document.querySelector(`[data-block-id="${id}"]`);
      const content = root.querySelector('[data-block-content]');
      const inner = content.firstElementChild;
      return { editing: root.dataset.editing === 'true', pe: inner ? getComputedStyle(inner).pointerEvents : 'n/a', cursor: getComputedStyle(content).cursor };
    }, ids[type]);
  }
  check('clicking code, diagram, table and drawing blocks enters edit mode (content becomes interactive)',
    Object.values(kinds).every((k) => k.editing && k.pe !== 'none' && k.cursor === 'text'), JSON.stringify(kinds));
  await page.screenshot({ path: join(OUT, 'drag-interaction.png') });

  // handles never start a drag
  await page.mouse.click(40, 700);
  const plus = page.locator(`[data-block-id="${ids.note}"]`);
  await plus.hover();
  const nb0 = await box(ids.note);
  const handle = page.locator(`[data-block-id="${ids.note}"] [data-handle="right"]`);
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
  await page.mouse.move(hb.x + 60, hb.y + 60, { steps: 5 }); await page.mouse.up();
  await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
  const nb1 = await box(ids.note);
  check('dragging from the + handle does not move the block', Math.abs(nb1.x - nb0.x) < 1 && Math.abs(nb1.y - nb0.y) < 1);
  const chev = page.locator(`[data-block-id="${ids.note}"] [data-collapse-toggle]`);
  await plus.hover();
  const cbx = await chev.boundingBox();
  await page.mouse.move(cbx.x + cbx.width / 2, cbx.y + cbx.height / 2); await page.mouse.down();
  await page.mouse.move(cbx.x + 50, cbx.y + 50, { steps: 5 }); await page.mouse.up();
  const nb2 = await box(ids.note);
  check('dragging from the collapse chevron does not move the block', Math.abs(nb2.x - nb0.x) < 1 && Math.abs(nb2.y - nb0.y) < 1);
  const rh = page.locator(`[data-block-id="${ids.note}"] [data-resize="e"]`);
  await plus.hover();
  const rb = await rh.boundingBox();
  const cur = await cursorAt(rb.x + rb.width / 2, rb.y + rb.height / 2);
  check('resize handle keeps its own resize cursor', cur === 'ew-resize' || cur === 'col-resize', cur);
}

// ── 3. Performance smoke (300 blocks, 450 edges) ──
{
  const fx = buildFixture(300, { cols: 20 });
  await cv(([fx]) => {
    const c = window.__canvasgpt.canvas;
    c.getState().resetCanvas();
    c.getState().hydrate({ blocks: fx.blocks, blockOrder: fx.blockOrder, connections: fx.connections, viewport: { x: 40, y: 40, zoom: 1 } });
  }, [fx]);
  await page.waitForTimeout(600);
  const mounted = await cv(() => ({ blocks: document.querySelectorAll('[data-block-id]').length, edges: document.querySelectorAll('[data-connection-id]').length }));
  check('viewport culling: only nearby blocks and edges are in the DOM', mounted.blocks > 0 && mounted.blocks < 120 && mounted.edges < 300, JSON.stringify(mounted));

  // panning reveals far blocks
  const last = fx.blockOrder[fx.blockOrder.length - 1];
  const lp = fx.blocks[last].position;
  await cv(([x, y]) => window.__canvasgpt.canvas.getState().setViewport({ x: -x + 200, y: -y + 200, zoom: 1 }), [lp.x, lp.y]);
  await page.waitForTimeout(250);
  const farVisible = await page.locator(`[data-block-id="${last}"]`).count();
  check('panning to the far end mounts those blocks', farVisible === 1);

  // low zoom → placeholders
  await cv(() => window.__canvasgpt.canvas.getState().setViewport({ x: 0, y: 0, zoom: 0.2 }));
  await page.waitForTimeout(250);
  const lod = await cv(() => ({ lod: document.querySelectorAll('[data-lod]').length, all: document.querySelectorAll('[data-block-id]').length, md: document.querySelectorAll('[data-block-content]').length }));
  check('level of detail: far-out blocks render as placeholders without live content', lod.all > 50 && lod.lod === lod.all && lod.md === 0, JSON.stringify(lod));

  // drag a block in the big canvas: transient position, one store write, edges follow
  await cv(() => window.__canvasgpt.canvas.getState().setViewport({ x: 40, y: 40, zoom: 1 }));
  await page.waitForTimeout(250);
  const mid = await cv(() => {
    let best = null, bd = 1e9;
    for (const el of document.querySelectorAll('[data-block-id]')) {
      const r = el.getBoundingClientRect(); const d = Math.hypot(r.x + r.width / 2 - 600, r.y + r.height / 2 - 350);
      if (d < bd) { bd = d; best = el; }
    }
    const h = best.querySelector('[data-block-header]').getBoundingClientRect();
    return { id: best.dataset.blockId, x: h.x + h.width * 0.6, y: h.y + h.height / 2 };
  });
  await cv(() => { window.__writes = 0; window.__canvasgpt.canvas.subscribe((s, p) => { if (s.blocks !== p.blocks) window.__writes++; }); });
  const p0 = await cv((id) => window.__canvasgpt.canvas.getState().blocks[id].position, mid.id);
  await page.mouse.move(mid.x, mid.y); await page.mouse.down();
  let midPathWrites = 0;
  for (let i = 1; i <= 40; i++) { await page.mouse.move(mid.x + i * 5, mid.y + i * 3); await sleep(8); }
  midPathWrites = await cv(() => window.__writes);
  const livePos = await page.locator(`[data-block-id="${mid.id}"]`).boundingBox();
  await page.mouse.up();
  await page.waitForTimeout(80);
  const p1 = await cv((id) => window.__canvasgpt.canvas.getState().blocks[id].position, mid.id);
  const writes = await cv(() => window.__writes);
  check('drag is transient: no store writes until release, then exactly one commit',
    midPathWrites === 0 && writes === 1 && Math.abs(p1.x - p0.x - 200) < 1 && Math.abs(p1.y - p0.y - 120) < 1, `mid=${midPathWrites} total=${writes} moved=${p1.x - p0.x},${p1.y - p0.y} liveBox=${Math.round(livePos.x)}`);

  // edges touching the dragged block follow it
  const edgeOk = await cv((id) => {
    const s = window.__canvasgpt.canvas.getState();
    const c = s.connections.find((c) => c.sourceId === id || c.targetId === id);
    if (!c) return 'no-edge';
    const g = document.querySelector(`[data-connection-id="${c.id}"]`);
    return g ? 'ok' : 'edge-missing';
  }, mid.id);
  check('edges of the moved block are still drawn', edgeOk === 'ok' || edgeOk === 'no-edge', edgeOk);

  // frame pacing while dragging in a 300-block canvas (generous bound; the unoptimised app misses it by a wide margin)
  await cv(() => { window.__f = []; let l = 0; const t = (n) => { if (l) window.__f.push(n - l); l = n; if (window.__run) requestAnimationFrame(t); }; window.__run = true; requestAnimationFrame(t); });
  await page.mouse.move(mid.x + 200, mid.y + 120); await page.mouse.down();
  const t0 = Date.now();
  for (let i = 0; i < 90; i++) { await page.mouse.move(mid.x + 200 + Math.sin(i / 8) * 120, mid.y + 120 + Math.cos(i / 8) * 60); await sleep(12); }
  await page.mouse.up();
  const fps = await cv(() => { window.__run = false; return window.__f.length; });
  const secs = (Date.now() - t0) / 1000;
  const fr = await cv(() => window.__f.slice().sort((a, b) => a - b));
  const p95 = fr[Math.floor(fr.length * 0.95)] ?? 0;
  check('dragging in a 300-block canvas keeps ≥ 30 fps and p95 frame < 60 ms', fps / secs >= 30 && p95 < 60, `${(fps / secs).toFixed(0)} fps, p95 ${p95.toFixed(0)} ms`);

  // persistence is coalesced: a burst of moves → very few IndexedDB writes
  const burst = await cv(async () => {
    const c = window.__canvasgpt.canvas;
    const id = c.getState().blockOrder[0];
    let puts = 0;
    const proto = IDBObjectStore.prototype, orig = proto.put;
    proto.put = function (...a) { puts++; return orig.apply(this, a); };
    for (let i = 0; i < 150; i++) { c.getState().moveBlock(id, { x: i, y: i }); await new Promise((r) => setTimeout(r, 6)); }
    await window.__canvasgpt.workspace.getState().flush();
    await new Promise((r) => setTimeout(r, 2500));
    proto.put = orig;
    return puts;
  });
  check('burst of 150 edits is persisted in ≤ 4 IndexedDB writes', burst <= 4, String(burst));
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
writeFileSync(join(OUT, 'drag-perf-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} drag/perf checks passed`);
process.exit(failed.length ? 1 : 0);
