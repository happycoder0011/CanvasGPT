/**
 * Drag, interaction-model and performance smoke checks.
 *   CANVASGPT_URL=http://localhost:5174/app node e2e/drag-perf.mjs [outDir]
 * Needs the dev store handle (dev server, or a build made with VITE_E2E_HANDLE=1).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildFixture, sleep } from './perf-lib.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/app';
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

// ── 2. Interaction model: hover = grab, press-drag moves without selecting first, click = select, double-click/Enter = edit, Esc = leave ──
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

  // click (no movement) → selects only; double-click → edit mode with a text cursor
  await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
  await cv(([id]) => window.__canvasgpt.canvas.getState().moveBlock(id, { x: 300, y: 250 }), [ids.text]);
  await page.waitForTimeout(60);
  const c = await page.locator(`[data-block-id="${ids.text}"] [data-block-content]`).boundingBox();
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
  await page.waitForTimeout(500);
  const one = await cv((id) => ({
    sel: window.__canvasgpt.canvas.getState().selectedBlockIds.join() === id,
    editing: !!document.querySelector(`[data-block-id="${id}"][data-editing]`),
    ta: !!document.querySelector(`[data-block-id="${id}"] textarea`),
  }), ids.text);
  check('a single click selects the node and does not enter edit mode', one.sel && !one.editing && !one.ta, JSON.stringify(one));
  await page.mouse.dblclick(c.x + c.width / 2, c.y + c.height / 2);
  await page.waitForTimeout(150);
  const ed = await cv((id) => {
    const root = document.querySelector(`[data-block-id="${id}"]`);
    const ta = root.querySelector('textarea');
    const content = root.querySelector('[data-block-content]');
    return { editing: root.dataset.editing === 'true', focused: !!ta && document.activeElement === ta, cursor: getComputedStyle(content).cursor };
  }, ids.text);
  check('double-click enters edit mode: textarea focused, text cursor', ed.editing && ed.focused && ed.cursor === 'text', JSON.stringify(ed));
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
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const after = await cv((id) => {
    const root = document.querySelector(`[data-block-id="${id}"]`);
    const content = root.querySelector('[data-block-content]');
    return { editing: root.dataset.editing === 'true', ta: !!root.querySelector('textarea'), cursor: getComputedStyle(content).cursor, blockCount: Object.keys(window.__canvasgpt.canvas.getState().blocks).length };
  }, ids.text);
  check('Esc exits edit mode (no textarea, grab cursor again, block kept)', !after.editing && !after.ta && after.cursor === 'grab' && after.blockCount === 6, JSON.stringify(after));

  // Enter re-enters edit mode on the selected node (Esc must not wedge it), then double-click does too
  const stillSelected = await cv((id) => window.__canvasgpt.canvas.getState().selectedBlockIds.join() === id, ids.text);
  await page.locator('body').click({ position: { x: 5, y: 880 }, force: true }).catch(() => {});
  await cv(([id]) => window.__canvasgpt.canvas.getState().selectBlock(id), [ids.text]);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const viaEnter = await cv((id) => !!document.querySelector(`[data-block-id="${id}"] textarea`) && document.activeElement?.tagName === 'TEXTAREA', ids.text);
  check('Enter on a selected node enters edit mode', stillSelected && viaEnter, `stillSelected=${stillSelected}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  const c2 = await page.locator(`[data-block-id="${ids.text}"] [data-block-content]`).boundingBox();
  await page.mouse.dblclick(c2.x + c2.width / 2, c2.y + c2.height / 2);
  await page.waitForTimeout(150);
  const again = await cv((id) => !!document.querySelector(`[data-block-id="${id}"] textarea`) && document.activeElement?.tagName === 'TEXTAREA', ids.text);
  check('double-click again after Esc re-enters edit mode', again);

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
    await page.mouse.dblclick(cb.x + cb.width / 2, cb.y + cb.height / 2);
    await page.waitForTimeout(200);
    kinds[type] = await cv((id) => {
      const root = document.querySelector(`[data-block-id="${id}"]`);
      const content = root.querySelector('[data-block-content]');
      const inner = content.firstElementChild;
      return { editing: root.dataset.editing === 'true', pe: inner ? getComputedStyle(inner).pointerEvents : 'n/a', cursor: getComputedStyle(content).cursor };
    }, ids[type]);
  }
  check('double-clicking code, diagram, table and drawing blocks enters edit mode (content becomes interactive)',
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
  check('resize handle keeps its own resize cursor', /^(ew|e|col)-resize$/.test(cur), cur);
}

// ── 2b. Camera: wheel, pinch/ctrl-wheel, pan, keyboard zoom, controls, persistence ──
{
  const vpOf = () => cv(() => window.__canvasgpt.canvas.getState().viewport);
  const near = (a, b, t = 0.6) => Math.abs(a - b) <= t;
  await reset();
  await cv(() => { document.activeElement?.blur?.(); });
  const bid = await add('text', 500, 300, 'camera');
  await add('text', 900, 520, 'other');
  await page.waitForTimeout(200);
  const rootRect = await page.locator('[data-canvas-root]').boundingBox();

  // wheel zoom around the cursor: the world point under the cursor stays put
  {
    const cursor = { x: 640, y: 380 };
    const v0 = await vpOf();
    const w = { x: (cursor.x - rootRect.x - v0.x) / v0.zoom, y: (cursor.y - rootRect.y - v0.y) / v0.zoom };
    await page.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(30); }
    const v1 = await vpOf();
    const sx = w.x * v1.zoom + v1.x + rootRect.x, sy = w.y * v1.zoom + v1.y + rootRect.y;
    check('mouse wheel zooms in around the cursor (point under cursor stays fixed)', v1.zoom > v0.zoom * 1.3 && near(sx, cursor.x) && near(sy, cursor.y), `zoom ${v0.zoom}→${v1.zoom.toFixed(3)} point@${sx.toFixed(2)},${sy.toFixed(2)}`);
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(30); }
    const v2 = await vpOf();
    const sx2 = w.x * v2.zoom + v2.x + rootRect.x, sy2 = w.y * v2.zoom + v2.y + rootRect.y;
    check('mouse wheel zooms out around the cursor too', v2.zoom < v1.zoom && near(sx2, cursor.x) && near(sy2, cursor.y), `zoom→${v2.zoom.toFixed(3)}`);
  }

  // ctrl+wheel (also what a trackpad pinch sends): zooms the canvas, page never zooms
  {
    await reset();
    await page.evaluate(() => {
      window.__prevented = [];
      window.addEventListener('wheel', (e) => { if (e.ctrlKey) window.__prevented.push(e.defaultPrevented); }, { passive: true });
      window.__vv = window.visualViewport?.scale ?? 1;
    });
    await page.mouse.move(700, 400);
    await page.keyboard.down('Control');
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, -4); await page.waitForTimeout(20); } // pinch-sized deltas
    await page.mouse.wheel(0, -100);                                                            // and a notch
    await page.keyboard.up('Control');
    const v = await vpOf();
    const info = await page.evaluate(() => ({ prevented: window.__prevented, vv: window.visualViewport?.scale ?? 1, vv0: window.__vv, dpr: window.devicePixelRatio, inner: window.innerWidth }));
    check('ctrl+wheel zooms the canvas, is preventDefault-ed (non-passive) and never zooms the page',
      v.zoom > 1.1 && info.prevented.length === 6 && info.prevented.every(Boolean) && info.vv === info.vv0 && info.inner === 1400, JSON.stringify({ zoom: v.zoom.toFixed(3), prevented: info.prevented.length, vv: info.vv, inner: info.inner }));
    await page.mouse.move(60, 60); // over the toolbar region too
    await page.keyboard.down('Control'); await page.mouse.wheel(0, 100); await page.keyboard.up('Control');
    const over = await page.evaluate(() => window.__prevented.at(-1));
    check('ctrl+wheel over the app chrome is also blocked from zooming the page', over === true);
  }

  // trackpad two-finger scroll pans; shift+wheel pans horizontally
  {
    await reset();
    await page.mouse.move(700, 400);
    const v0 = await vpOf();
    await page.mouse.wheel(14, 9); await page.waitForTimeout(40);
    const v1 = await vpOf();
    check('trackpad-style scroll (small deltas) pans, zoom unchanged', near(v1.x, v0.x - 14) && near(v1.y, v0.y - 9) && v1.zoom === v0.zoom, `${v1.x - v0.x},${v1.y - v0.y}`);
    await page.waitForTimeout(500); // let the trackpad latch expire (a mouse wheel can't follow a trackpad scroll within 400 ms)
    await page.keyboard.down('Shift'); await page.mouse.wheel(0, 100); await page.keyboard.up('Shift'); await page.waitForTimeout(40);
    const v2 = await vpOf();
    check('Shift + mouse wheel pans horizontally', near(v2.x, v1.x - 100) && near(v2.y, v1.y) && v2.zoom === v1.zoom, `${v2.x - v1.x},${v2.y - v1.y}`);
  }

  // drag on empty canvas pans; cursor is grab; a click without moving still deselects; a pan keeps the selection
  {
    await reset();
    const b = await add('text', 500, 300, 'sel');
    await cv(([b]) => window.__canvasgpt.canvas.getState().selectBlock(b), [b]);
    const cur = await cursorAt(200, 650);
    const v0 = await vpOf();
    await page.mouse.move(200, 650); await page.mouse.down();
    await page.mouse.move(280, 690, { steps: 4 });
    const during = await cursorAt(280, 690);
    await page.mouse.move(320, 710, { steps: 4 }); await page.mouse.up();
    const v1 = await vpOf();
    const sel = await cv(() => window.__canvasgpt.canvas.getState().selectedBlockIds.length);
    check('dragging empty canvas pans the camera (grab → grabbing cursor), selection kept', cur === 'grab' && during === 'grabbing' && near(v1.x - v0.x, 120) && near(v1.y - v0.y, 60) && sel === 1, `cursor=${cur}/${during} d=${v1.x - v0.x},${v1.y - v0.y} sel=${sel}`);
    await page.mouse.click(200, 650);
    const sel2 = await cv(() => window.__canvasgpt.canvas.getState().selectedBlockIds.length);
    check('clicking empty canvas (no movement) deselects', sel2 === 0);
    // shift+drag on empty space is left free (no pan) for marquee selection
    const v2 = await vpOf();
    await page.keyboard.down('Shift'); await page.mouse.move(200, 650); await page.mouse.down(); await page.mouse.move(300, 700, { steps: 5 }); await page.mouse.up(); await page.keyboard.up('Shift');
    const v3 = await vpOf();
    check('Shift+drag on empty canvas does not pan (reserved for marquee)', v3.x === v2.x && v3.y === v2.y);
  }

  // space+drag and middle-drag pan from anywhere, even over a node, without moving it
  {
    await reset();
    const b = await add('text', 500, 300, 'under');
    await page.waitForTimeout(100);
    const bb = await box(b);
    const v0 = await vpOf();
    await page.keyboard.down('Space');
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
    await page.mouse.move(bb.x + bb.width / 2 + 90, bb.y + bb.height / 2 + 50, { steps: 6 }); await page.mouse.up();
    await page.keyboard.up('Space');
    const v1 = await vpOf();
    const pos = await cv((b) => window.__canvasgpt.canvas.getState().blocks[b].position, b);
    check('Space+drag over a node pans the camera and does not move the node', near(v1.x - v0.x, 90) && near(v1.y - v0.y, 50) && pos.x === 500 && pos.y === 300, `${v1.x - v0.x},${v1.y - v0.y} node ${pos.x},${pos.y}`);
    const bb2 = await box(b);
    await page.mouse.move(bb2.x + 60, bb2.y + 60); await page.mouse.down({ button: 'middle' });
    await page.mouse.move(bb2.x + 60 - 70, bb2.y + 60 + 30, { steps: 6 }); await page.mouse.up({ button: 'middle' });
    const v2 = await vpOf();
    const pos2 = await cv((b) => window.__canvasgpt.canvas.getState().blocks[b].position, b);
    check('middle-button drag over a node pans the camera and does not move the node', near(v2.x - v1.x, -70) && near(v2.y - v1.y, 30) && pos2.x === 500, `${v2.x - v1.x},${v2.y - v1.y}`);
  }

  // keyboard zoom + page-zoom shortcuts intercepted
  {
    await reset();
    await page.evaluate(() => { window.__keys = []; window.addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey) if (!['Control', 'Meta'].includes(e.key)) window.__keys.push([e.key, e.defaultPrevented]); }); });
    await page.locator('[data-canvas-root]').click({ position: { x: 30, y: 600 } });
    await page.keyboard.press('Control+=');
    await page.waitForTimeout(450);
    const z1 = (await vpOf()).zoom;
    await page.keyboard.press('Control+-'); await page.waitForTimeout(450);
    await page.keyboard.press('Control+-'); await page.waitForTimeout(450);
    const z2 = (await vpOf()).zoom;
    await page.keyboard.press('Control+0'); await page.waitForTimeout(450);
    const z3 = (await vpOf()).zoom;
    const prevented = await page.evaluate(() => window.__keys);
    check('Ctrl +, −, 0 zoom the canvas in steps (animated) and reset to 100%, never the page', near(z1, 1.5, 0.01) && near(z2, 0.75, 0.01) && z3 === 1 && prevented.length === 4 && prevented.every((k) => k[1]), `${z1}, ${z2}, ${z3} prevented=${JSON.stringify(prevented)}`);
    // animation: mid-flight values exist
    await page.keyboard.press('Control+=');
    await page.waitForTimeout(60);
    const mid = (await vpOf()).zoom;
    await page.waitForTimeout(400);
    check('button/shortcut zoom animates (intermediate zoom between stops)', mid > 1 && mid < 1.5, String(mid));
    // clamps
    for (let i = 0; i < 12; i++) await cv(() => window.__canvasgpt.canvas.getState().zoom(1.5));
    const hi = (await vpOf()).zoom;
    for (let i = 0; i < 30; i++) await cv(() => window.__canvasgpt.canvas.getState().zoom(0.6));
    const lo = (await vpOf()).zoom;
    check('zoom clamps to 10%–400%', hi === 4 && lo === 0.1, `${hi}..${lo}`);
  }

  // Shift+1 fit all, Shift+2 zoom to selection, zoom controls
  {
    await reset({ x: 0, y: 0, zoom: 1 });
    const a = await add('text', 100, 100, 'a');
    const b = await add('text', 2600, 1800, 'b');
    await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
    await page.locator('[data-canvas-root]').click({ position: { x: 30, y: 600 } });
    await page.keyboard.press('Shift+1'); await page.waitForTimeout(500);
    const v = await vpOf();
    const fit = await cv(([a, b]) => {
      const r = (id) => document.querySelector(`[data-block-id="${id}"]`)?.getBoundingClientRect();
      return { a: !!r(a), b: !!r(b) };
    }, [a, b]);
    const ra = await box(a), rb = await box(b);
    const inView = (r) => r && r.x >= 0 && r.y >= 0 && r.x + r.width <= 1400 && r.y + r.height <= 900;
    check('Shift+1 fits everything in view', v.zoom < 0.5 && inView(ra) && inView(rb), `zoom ${v.zoom.toFixed(3)} ${JSON.stringify(fit)}`);
    await cv(([b]) => window.__canvasgpt.canvas.getState().selectBlock(b), [b]);
    await page.locator('[data-canvas-root]').click({ position: { x: 30, y: 600 } }).catch(() => {});
    await cv(([b]) => window.__canvasgpt.canvas.getState().selectBlock(b), [b]);
    await page.keyboard.press('Shift+2'); await page.waitForTimeout(500);
    const v2 = await vpOf();
    const rb2 = await box(b);
    check('Shift+2 zooms to the selection and centres it', v2.zoom > v.zoom * 1.5 && Math.abs(rb2.x + rb2.width / 2 - 700) < 3 && Math.abs(rb2.y + rb2.height / 2 - 450) < 3, `zoom ${v2.zoom.toFixed(2)} centre ${Math.round(rb2.x + rb2.width / 2)},${Math.round(rb2.y + rb2.height / 2)}`);
    await page.click('[data-testid=zoom-in]'); await page.waitForTimeout(400);
    const zi = (await vpOf()).zoom;
    const label = await page.textContent('[data-testid=zoom-reset]');
    await page.click('[data-testid=zoom-reset]'); await page.waitForTimeout(400);
    const z1 = (await vpOf()).zoom;
    await page.click('[data-testid=zoom-out]'); await page.waitForTimeout(400);
    const zo = (await vpOf()).zoom;
    await page.click('[data-testid=zoom-fit]'); await page.waitForTimeout(450);
    const zf = (await vpOf()).zoom;
    const selAfter = await cv(() => window.__canvasgpt.canvas.getState().selectedBlockIds.length);
    check('zoom controls: − / % (reset) / + / fit all work, show the percentage and keep the selection',
      zi > v2.zoom && z1 === 1 && zo < 1 && zf < 0.5 && /^\d+%$/.test(label.trim()) && selAfter === 1, `${zi.toFixed(2)} ${z1} ${zo} ${zf.toFixed(2)} "${label}" sel=${selAfter}`);
  }

  // arrow keys: pan when nothing is selected, nudge the selection otherwise
  {
    await reset();
    const b = await add('text', 500, 300, 'arrows');
    await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
    await page.locator('[data-canvas-root]').click({ position: { x: 30, y: 600 } });
    const v0 = await vpOf();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(40);
    const v1 = await vpOf();
    check('arrow keys pan the camera when nothing is selected', v1.x === v0.x - 80 && v1.y === v0.y - 80, `${v1.x - v0.x},${v1.y - v0.y}`);
    await cv(([b]) => window.__canvasgpt.canvas.getState().selectBlock(b), [b]);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Shift+ArrowDown'); await page.waitForTimeout(40);
    const p = await cv((b) => window.__canvasgpt.canvas.getState().blocks[b].position, b);
    const v2 = await vpOf();
    check('arrow keys nudge the selected node (Shift = bigger step) and leave the camera alone', p.x === 490 && p.y === 350 && v2.x === v1.x && v2.y === v1.y, JSON.stringify(p));
  }

  // camera persists per canvas across a reload
  {
    await reset({ x: -123, y: 45, zoom: 1 });
    await page.mouse.move(700, 400);
    for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(30); }
    const before = await vpOf();
    await page.waitForTimeout(2000);
    await page.evaluate(async () => { await window.__canvasgpt.workspace.getState().flush(); });
    await page.reload();
    await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
    await page.waitForTimeout(400);
    const after = await vpOf();
    check('camera (pan + zoom) is restored after a reload', near(after.x, before.x, 0.01) && near(after.y, before.y, 0.01) && near(after.zoom, before.zoom, 1e-6), `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
  }

  // help dialog with a Navigation section
  {
    await page.locator('[data-canvas-root]').click({ position: { x: 30, y: 600 } });
    await page.keyboard.press('?');
    await page.waitForSelector('[data-testid=help-navigation]', { timeout: 3000 }).catch(() => {});
    const t = await page.locator('[data-testid=help-navigation]').innerText().catch(() => '');
    check('"?" opens the shortcuts help with a Navigation section covering pan, zoom, fit and drag', /Pan/.test(t) && /Zoom around the cursor/.test(t) && /Fit everything/.test(t) && /Space/.test(t), t.slice(0, 80).replace(/\n/g, ' '));
    await page.screenshot({ path: join(OUT, 'help-navigation.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check('Esc closes the help', (await page.locator('[data-testid=help-dialog]').count()) === 0);
  }

  // delete badge: small, tucked into the node's top-right, hover/selection only, never starts a drag, sane at 50/100/200%
  {
    const rows = [];
    for (const zoom of [0.5, 1, 2]) {
      await reset({ x: 200, y: 160, zoom });
      const b = await add('note', 300, 200, 'badge');
      await cv(() => window.__canvasgpt.canvas.getState().deselectAll());
      await page.waitForTimeout(150);
      const bb = await box(b);
      const badge = page.locator(`[data-block-id="${b}"] [data-delete-block]`);
      const hidden = parseFloat(await badge.evaluate((el) => getComputedStyle(el).opacity));
      await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
      await page.waitForTimeout(250);
      const shown = parseFloat(await badge.evaluate((el) => getComputedStyle(el).opacity));
      const r = await badge.boundingBox();
      const glyph = await badge.locator('svg').boundingBox();
      rows.push({ zoom, hidden, shown, w: +r.width.toFixed(1), glyph: +glyph.width.toFixed(1),
        insideCorner: r.x + r.width <= bb.x + bb.width + 1 && r.y >= bb.y - 1 && r.x + r.width >= bb.x + bb.width - 40 * Math.max(1, zoom) && r.y <= bb.y + 45 * Math.max(1, zoom) });
      await page.screenshot({ path: join(OUT, `delete-badge-${Math.round(zoom * 100)}.png`), clip: { x: Math.max(0, bb.x - 30), y: Math.max(0, bb.y - 30), width: Math.min(500, bb.width + 90), height: Math.min(300, bb.height + 70) } });
      // pressing and dragging on it must not move the block
      const p0 = await cv((b) => window.__canvasgpt.canvas.getState().blocks[b].position, b);
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down();
      await page.mouse.move(r.x + r.width / 2 + 40, r.y + r.height / 2 + 40, { steps: 5 }); await page.mouse.up();
      const p1 = await cv((b) => window.__canvasgpt.canvas.getState().blocks[b].position, b);
      rows[rows.length - 1].moved = p1.x !== p0.x || p1.y !== p0.y;
      rows[rows.length - 1].stillThere = await cv((b) => !!window.__canvasgpt.canvas.getState().blocks[b], b);
    }
    check('delete badge: hidden until hover, ~18 px target with ~10 px glyph at 100%, readable at 50% and 200%, tucked into the corner',
      rows.every((r) => r.hidden === 0 && r.shown === 1 && r.insideCorner && r.w >= 14 && r.w <= 40 && r.glyph >= 6) && Math.abs(rows[1].w - 18) < 1.5 && Math.abs(rows[1].glyph - 10) < 1.5, JSON.stringify(rows));
    check('pressing/dragging the delete badge never drags the node', rows.every((r) => !r.moved));
    // clicking deletes
    await reset();
    const d = await add('note', 400, 300, 'to delete');
    await page.waitForTimeout(100);
    const bb = await box(d);
    await page.mouse.move(bb.x + 50, bb.y + 40);
    await page.locator(`[data-block-id="${d}"] [data-delete-block]`).click();
    await page.waitForTimeout(100);
    check('clicking the badge deletes the node', !(await cv((d) => !!window.__canvasgpt.canvas.getState().blocks[d], d)));
  }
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
