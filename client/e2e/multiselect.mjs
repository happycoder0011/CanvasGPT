/**
 * Multi-select: Shift/Cmd-click, marquee, group drag, one undo step, delete + undo, Esc, Cmd+A guard, nudge, collapse.
 *   CANVASGPT_URL=http://localhost:5174/app PLAYWRIGHT=... node e2e/multiselect.mjs [outDir]
 * Needs the dev store handle (dev server, or a build made with VITE_E2E_HANDLE=1).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildFixture, seedCanvas, startMeter, stopMeter } from './perf-lib.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/app';
const OUT = process.argv[2] || '/tmp/canvasgpt-multiselect';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForSelector('[data-testid=agent-input]');
await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
await page.waitForTimeout(400);

const cv = (fn, arg) => page.evaluate(fn, arg);
const reset = (vp = { x: 0, y: 0, zoom: 1 }) => cv((vp) => { const c = window.__canvasgpt.canvas.getState(); c.resetCanvas(); window.__canvasgpt.canvas.getState().setViewport(vp); }, vp);
const add = (x, y, w = 190, h = 110, content = 'hello world body text') => cv(([x, y, w, h, content]) => {
  const g = window.__canvasgpt.canvas.getState();
  const id = g.addBlock('text', { x, y }, content);
  window.__canvasgpt.canvas.getState().resizeBlock(id, { width: w, height: h }, { x, y });
  window.__canvasgpt.canvas.getState().deselectAll();
  return id;
}, [x, y, w, h, content]);
const sel = () => cv(() => [...window.__canvasgpt.canvas.getState().selectedBlockIds].sort());
const setSel = (ids) => cv((ids) => window.__canvasgpt.canvas.getState().selectMultiple(ids), ids);
const box = (id) => page.locator(`[data-block-id="${id}"]`).boundingBox();
const body = async (id) => { const b = await page.locator(`[data-block-id="${id}"] [data-block-content]`).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const pos = (id) => cv((id) => window.__canvasgpt.canvas.getState().blocks[id]?.position, id);
const undoLen = () => cv(() => window.__canvasgpt.canvas.getState().undoStack.length);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const drag = async (from, to, steps = 8) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps }); await page.mouse.up(); await page.waitForTimeout(80); };

// ── 1. Shift-click and Cmd/Ctrl-click toggle ──
{
  await reset();
  const [a, b, c] = [await add(100, 150), await add(400, 150), await add(700, 150)];
  const click = async (id, mod) => { const p = await body(id); if (mod) await page.keyboard.down(mod); await page.mouse.click(p.x, p.y); if (mod) await page.keyboard.up(mod); await page.waitForTimeout(60); };
  await click(a);
  check('plain click selects one', eq(await sel(), [a]));
  await click(b, 'Shift'); await click(c, 'Shift');
  check('Shift-click adds nodes to the selection', eq(await sel(), [a, b, c].sort()));
  check('count pill reads "3 selected" and the group box is drawn',
    (await page.textContent('[data-testid=selection-count]')).trim() === '3 selected' && await page.locator('[data-testid=selection-box]').isVisible());
  await click(b, 'Shift');
  check('Shift-click on a selected node removes it', eq(await sel(), [a, c].sort()));
  await click(b, 'Control');
  check('Ctrl/Cmd-click toggles too', eq(await sel(), [a, b, c].sort()));
  await click(b);
  check('plain click inside a group narrows to that node', eq(await sel(), [b]));
  check('no group box for a single node', await page.locator('[data-testid=selection-box]').count() === 0);
  await page.screenshot({ path: join(OUT, 'shift-select.png') });
}

// ── 2. Marquee ──
{
  await reset();
  const [a, b, c, d] = [await add(100, 200), await add(400, 200), await add(700, 200), await add(1000, 200)];
  const vp0 = await cv(() => window.__canvasgpt.canvas.getState().viewport);
  // Shift + drag from empty space around A and B (dragged bottom-right → top-left, to test any direction)
  await page.keyboard.down('Shift');
  await page.mouse.move(640, 420); await page.mouse.down();
  await page.mouse.move(400, 300, { steps: 6 });
  const mid = await page.locator('[data-testid=marquee]').count();
  await page.mouse.move(60, 150, { steps: 6 });
  await page.mouse.up(); await page.keyboard.up('Shift'); await page.waitForTimeout(100);
  check('a marquee rectangle is shown while dragging', mid === 1);
  check('marquee selects the nodes it touches', eq(await sel(), [a, b].sort()), JSON.stringify(await sel()));
  check('marquee overlay is removed on release and the selection survives the click', await page.locator('[data-testid=marquee]').count() === 0 && (await sel()).length === 2);
  check('marquee did not pan the canvas', eq(await cv(() => window.__canvasgpt.canvas.getState().viewport), vp0));
  // Shift + marquee adds to the existing selection
  await page.keyboard.down('Shift');
  await drag({ x: 640, y: 160 }, { x: 800, y: 400 });
  await page.keyboard.up('Shift');
  check('Shift + marquee adds to the selection', eq(await sel(), [a, b, c].sort()), JSON.stringify(await sel()));
  // Shift-click on empty canvas keeps the selection; plain empty click clears it
  await page.keyboard.down('Shift'); await page.mouse.click(300, 700); await page.keyboard.up('Shift'); await page.waitForTimeout(60);
  check('Shift-click on empty canvas keeps the selection', (await sel()).length === 3);
  await page.mouse.click(300, 700); await page.waitForTimeout(60);
  check('plain click on empty canvas clears it', (await sel()).length === 0);
  // empty drag still pans
  await drag({ x: 300, y: 700 }, { x: 380, y: 740 });
  const vp1 = await cv(() => window.__canvasgpt.canvas.getState().viewport);
  check('plain empty drag still pans', Math.abs(vp1.x - vp0.x - 80) < 1 && Math.abs(vp1.y - vp0.y - 40) < 1 && (await sel()).length === 0, JSON.stringify(vp1));
  // zoomed marquee (world coordinates, not screen)
  await reset({ x: 100, y: 50, zoom: 0.5 });
  const [p, q] = [await add(400, 300), await add(1000, 300)];
  const bp = await box(p), bq = await box(q);
  await page.keyboard.down('Shift');
  await drag({ x: bp.x - 20, y: bp.y - 20 }, { x: bp.x + 30, y: bp.y + 30 }); // grazes only p
  await page.keyboard.up('Shift');
  check('marquee works at 50% zoom (touching = selected)', eq(await sel(), [p]) && bq.x > bp.x, JSON.stringify(await sel()));
  // Esc cancels a marquee in progress
  await reset();
  const [e1] = [await add(300, 300)];
  await setSel([]);
  await page.keyboard.down('Shift'); await page.mouse.move(200, 200); await page.mouse.down(); await page.mouse.move(700, 600, { steps: 5 });
  const during = (await sel()).length;
  await page.keyboard.press('Escape'); await page.mouse.up(); await page.keyboard.up('Shift'); await page.waitForTimeout(60);
  check('Esc cancels the marquee and restores the previous selection', during === 1 && (await sel()).length === 0 && await page.locator('[data-testid=marquee]').count() === 0);
  // Marquee mode toggle
  await reset();
  const [m1, m2] = [await add(100, 200), await add(400, 200)];
  await page.click('[data-testid=tool-marquee]');
  check('Marquee toggle is pressed', (await page.getAttribute('[data-testid=tool-marquee]', 'aria-pressed')) === 'true');
  await drag({ x: 60, y: 150 }, { x: 700, y: 500 });
  check('in Marquee mode a plain empty drag selects', eq(await sel(), [m1, m2].sort()));
  await page.screenshot({ path: join(OUT, 'marquee-mode.png') });
  await page.click('[data-testid=tool-marquee]');
  const vpA = await cv(() => window.__canvasgpt.canvas.getState().viewport);
  await drag({ x: 300, y: 700 }, { x: 340, y: 700 });
  check('toggling Marquee off restores panning', (await cv(() => window.__canvasgpt.canvas.getState().viewport.x)) - vpA.x === 40);
}

// ── 3. Group drag: 4 directions × 3 zooms, one undo step, relative layout kept ──
{
  const bad = [];
  let n = 0;
  for (const zoom of [0.5, 1, 2]) {
    for (const [dn, [ux, uy]] of Object.entries({ E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] })) {
      await reset({ x: 0, y: 0, zoom });
      const W = 190 / 1, spacing = 220;
      const ids = [await add(140 / zoom, 250 / zoom, W, 110), await add((140 + spacing * zoom) / zoom, 250 / zoom, W, 110), await add((140 + 2 * spacing * zoom) / zoom, 300 / zoom, W, 110)];
      await setSel(ids);
      await page.waitForTimeout(60);
      const before = await Promise.all(ids.map(box));
      const posBefore = await Promise.all(ids.map(pos));
      const u0 = await undoLen();
      const grabId = ids[1];
      const from = await body(grabId);
      const D = 80;
      await drag(from, { x: from.x + ux * D, y: from.y + uy * D });
      const after = await Promise.all(ids.map(box));
      const ok = after.every((a, i) => Math.abs(a.x - before[i].x - ux * D) <= 2 && Math.abs(a.y - before[i].y - uy * D) <= 2);
      const steps = (await undoLen()) - u0;
      const still = eq((await sel()), [...ids].sort());
      await cv(() => window.__canvasgpt.canvas.getState().undo());
      const restored = eq(await Promise.all(ids.map(pos)), posBefore);
      n++;
      if (!(ok && steps === 1 && still && restored)) bad.push({ zoom, dn, ok, steps, still, restored });
    }
  }
  check(`group drag moves every selected node together (4 directions × 50/100/200% zoom, ${n} drags), selection kept, exactly one undo step, undo restores all`, bad.length === 0 && n === 12, JSON.stringify(bad));
}

// ── 3b. Group drag from the title strip / unselected neighbour is pushed once, at the end ──
{
  await reset();
  const ids = [await add(100, 150), await add(380, 150)];
  const d = await add(100, 420, 190, 110, 'neighbour'); // directly where the group will land
  await setSel(ids);
  const dBefore = await pos(d);
  const h = await page.locator(`[data-block-id="${ids[0]}"] [data-block-header]`).boundingBox();
  await page.mouse.move(h.x + h.width * 0.5, h.y + h.height / 2); await page.mouse.down();
  await page.mouse.move(h.x + h.width * 0.5 + 10, h.y + 280, { steps: 10 });
  const dMid = await pos(d);
  check('non-selected neighbours do not move while the group is dragged (no per-frame push)', eq(dMid, dBefore));
  await page.mouse.up(); await page.waitForTimeout(400);
  const [r0, r1, rd] = [await box(ids[0]), await box(ids[1]), await box(d)];
  const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  check('after the drop, the overlapped neighbour was pushed clear of the group', !overlaps(r0, rd) && !overlaps(r1, rd) && !eq(await pos(d), dBefore));
  check('title-strip drag moved the group together', Math.abs(r1.x - r0.x - 280) < 3);
  check('group drag + push is still one undo step', (await cv(() => { const s = window.__canvasgpt.canvas.getState(); const l = s.undoStack[s.undoStack.length - 1]; return l.label; })).startsWith('Move 2 blocks'));
  await cv(() => window.__canvasgpt.canvas.getState().undo());
  check('undo puts the group and the pushed neighbour back', eq(await pos(d), dBefore) && eq(await pos(ids[0]), { x: 100, y: 150 }));
}

// ── 4. Delete + undo, Esc, Cmd+A, nudge, collapse ──
{
  await reset();
  const ids = [await add(100, 200), await add(400, 200), await add(700, 200)];
  const count = () => cv(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);
  await setSel(ids);
  await page.keyboard.press('Delete'); await page.waitForTimeout(100);
  check('Delete removes the whole selection', (await count()) === 0);
  const toast = await page.locator('[data-testid=toast-action]');
  check('deleting several shows an Undo toast', (await toast.count()) === 1 && /Undo/.test(await toast.textContent()));
  await toast.click(); await page.waitForTimeout(100);
  check('the Undo toast action restores every node', (await count()) === 3);
  await setSel(ids); await page.keyboard.press('Backspace'); await page.waitForTimeout(80);
  check('Backspace deletes too', (await count()) === 0);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(100);
  check('Ctrl/Cmd+Z undoes the delete', (await count()) === 3);

  await setSel(ids); await page.keyboard.press('Escape'); await page.waitForTimeout(60);
  check('Esc clears the selection', (await sel()).length === 0);

  await page.mouse.move(700, 700);
  await page.keyboard.press('Control+a'); await page.waitForTimeout(80);
  check('Ctrl/Cmd+A selects all nodes when nothing is focused', (await sel()).length === 3);

  // nudge
  await setSel(ids);
  const p0 = await Promise.all(ids.map(pos));
  const u0 = await undoLen();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown');
  const p1 = await Promise.all(ids.map(pos));
  check('arrow keys nudge the whole selection', p1.every((p, i) => p.x === p0[i].x + 20 && p.y === p0[i].y + 10));
  check('a burst of arrow presses is one undo step', (await undoLen()) - u0 === 1);

  // collapse / expand the whole selection
  await setSel(ids);
  await page.keyboard.press('Control+.'); await page.waitForTimeout(150);
  const collapsedAll = await cv((ids) => ids.every((id) => window.__canvasgpt.canvas.getState().blocks[id].collapsed === true), ids);
  check('Ctrl/Cmd+. collapses every selected node', collapsedAll);
  await page.keyboard.press('Control+.'); await page.waitForTimeout(150);
  check('…and expands them again', await cv((ids) => ids.every((id) => !window.__canvasgpt.canvas.getState().blocks[id].collapsed), ids));

  // collapsed nodes are marquee-able by their strip, and group-draggable
  await setSel([]);
  await cv((id) => window.__canvasgpt.canvas.getState().toggleCollapsed(id), ids[0]);
  await page.waitForTimeout(100);
  const cb = await box(ids[0]);
  await page.keyboard.down('Shift');
  await drag({ x: cb.x - 15, y: cb.y + cb.height - 5 }, { x: cb.x + 40, y: cb.y + cb.height + 40 });
  await page.keyboard.up('Shift');
  check('a collapsed node is hit by its visible strip', (await sel()).includes(ids[0]), JSON.stringify(await sel()));
}

// ── 5. Cmd+A and other shortcuts never fire inside the input ──
{
  await reset();
  const ids = [await add(100, 200), await add(400, 200)];
  await page.click('[data-testid=continue-without-ai]').catch(() => {});
  await page.waitForTimeout(150);
  await page.click('[data-testid=agent-input]');
  await page.keyboard.type('some note text');
  await page.keyboard.press('Control+a');
  const state = await cv(() => ({ sel: window.__canvasgpt.canvas.getState().selectedBlockIds.length, selected: document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) }));
  check('Ctrl/Cmd+A inside the input selects the input text, not the nodes', state.sel === 0 && state.selected === 'some note text', JSON.stringify(state));
  await setSel(ids);
  await page.click('[data-testid=agent-input]');
  await page.keyboard.press('Delete'); await page.keyboard.press('Backspace'); await page.keyboard.press('Control+z');
  check('Delete / Backspace / Ctrl+Z in the input never touch the selection or the canvas', (await cv(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length)) === 2);
  await page.keyboard.press('Escape');
}

// ── 6. Group drag with many nodes stays fast (1000-block canvas, 120 selected) ──
{
  const fx = buildFixture(1000);
  await seedCanvas(page, URL, fx, { x: -fx.center.x * 0.5 + 700, y: -fx.center.y * 0.5 + 450, zoom: 0.5 });
  // 120 mounted nodes, with a grab target that is really on screen (and not under the input bar / controls)
  const { ids, grab } = await cv(() => {
    const els = [...document.querySelectorAll('[data-block-id]')];
    const onScreen = els.filter((e) => { const r = e.getBoundingClientRect(); return r.x > 100 && r.right < 1300 && r.y > 120 && r.bottom < 700; });
    const g = onScreen[Math.floor(onScreen.length / 2)];
    const ids = [g.dataset.blockId, ...els.map((e) => e.dataset.blockId).filter((i) => i !== g.dataset.blockId)].slice(0, 120);
    return { ids, grab: g.dataset.blockId };
  });
  ids.sort((a, b) => (a === grab ? -1 : b === grab ? 1 : 0));
  await setSel(ids);
  await page.waitForTimeout(300);
  check('selecting 120 nodes of 1000 shows the group box and count', (await page.textContent('[data-testid=selection-count]')).trim() === '120 selected');
  const first = await body(ids[0]);
  const posB = await pos(ids[0]);
  await page.mouse.move(first.x, first.y); await page.mouse.down();
  await startMeter(page);
  const t0 = Date.now();
  await page.mouse.move(first.x + 60, first.y + 30, { steps: 3 });
  for (let i = 0; i < 40; i++) await page.mouse.move(first.x + 60 + i * 4, first.y + 30 + i * 2);
  const m = await stopMeter(page, Date.now() - t0);
  const tUp = Date.now();
  await page.mouse.up();
  await page.waitForFunction(() => { const s = window.__canvasgpt.canvas.getState(); return s.undoStack.length && /^Move 120/.test(s.undoStack[s.undoStack.length - 1].label); }, null, { timeout: 15000 });
  const commitMs = Date.now() - tUp;
  const posA = await pos(ids[0]);
  console.log(`      120-node group drag on a 1000-block canvas: ${m.fps} fps, frame p95 ${m.frameP95} ms, input latency p95 ${m.latencyP95} ms, commit (pointer-up → applied + pushed) ${commitMs} ms`);
  check('120-node group drag on 1000 blocks: commit under 3 s (dev build), moved as one, ≥ 8 fps while dragging', commitMs < 3000 && m.fps >= 8 && (posA.x - posB.x) > 20, `${commitMs}ms ${m.fps}fps`);
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const bad = results.filter((r) => !r).length;
console.log(bad ? `\n${bad} multi-select check(s) FAILED` : `\n${results.length}/${results.length} multi-select checks passed`);
process.exit(bad ? 1 : 0);
