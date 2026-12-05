/**
 * Playwright checks for CanvasGPT. Run against the dev server:
 *   npm run dev:client            # http://localhost:5173
 *   PLAYWRIGHT=/path/to/playwright/index.mjs node client/e2e/checks.mjs [outDir]
 * Needs poppler-utils (pdfinfo, pdftotext, pdftoppm) for the PDF check.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/';
const OUT = process.argv[2] || '/tmp/canvasgpt-e2e';
const SAMPLE_PDF = process.env.SAMPLE_PDF || join(OUT, 'sample-export.pdf');
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const state = () => page.evaluate(() => {
  const s = window.__canvasgpt.canvas.getState();
  return JSON.parse(JSON.stringify({ blocks: s.blocks, blockOrder: s.blockOrder, connections: s.connections, viewport: s.viewport, book: s.book }));
});
const blockCount = async () => Object.keys((await state()).blocks).length;
const submit = async (text) => {
  await page.fill('[data-testid=agent-input]', text);
  await page.press('[data-testid=agent-input]', 'Enter');
  await page.waitForFunction(() => !document.querySelector('[data-testid=agent-busy]'));
  await page.waitForTimeout(120);
};

await page.goto(URL);
await page.waitForSelector('[data-testid=agent-input]');
await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
await page.waitForTimeout(400);
await shot(page, '01-initial');

// ── 1. Input bar fixed, no chat panel ──
{
  const chat = await page.locator('[data-testid=chat-panel], [aria-label="Agent chat"]').count();
  check('no chat panel or message history', chat === 0);
  const before = await page.locator('[data-testid=agent-input-bar]').boundingBox();
  const vp0 = (await state()).viewport;
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 0);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const vp1 = (await state()).viewport;
  const after = await page.locator('[data-testid=agent-input-bar]').boundingBox();
  check('canvas pans', vp0.x !== vp1.x || vp0.y !== vp1.y, `${vp0.x},${vp0.y} -> ${vp1.x},${vp1.y}`);
  check('input bar stays fixed while panning', JSON.stringify(before) === JSON.stringify(after) && before.y > 750);
}

// ── 1b. Agent input is locked until a key is set ──
{
  const input = page.locator('[data-testid=agent-input]');
  check('agent input is locked without a key', await input.isDisabled());
  const ph = await input.getAttribute('placeholder');
  check('locked placeholder asks for an AI key', /add an? ai key to start/i.test(ph ?? ''), ph);
  check('Add key button is shown', await page.locator('[data-testid=agent-add-key]').isVisible());
  await shot(page, 'keygate-locked');
  await page.click('[data-testid=agent-add-key]');
  await page.waitForSelector('[data-testid=xai-settings]');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'xai-key-input');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  check('Add key opens settings focused on the key field', focused === 'xai-key-input', focused);
  await page.click('[data-testid=settings-close]');
  await page.waitForSelector('[data-testid=xai-settings]', { state: 'hidden' });
  await page.click('[data-testid=continue-without-ai]');
  await page.waitForTimeout(150);
  check('continue without AI unlocks the input', await input.isEnabled());
  check('offline badge is shown', await page.locator('[data-testid=agent-offline-badge]').isVisible());
  await shot(page, 'keygate-offline');
}

// ── 2. + handle and × delete ──
{
  await page.evaluate(() => window.__canvasgpt.canvas.getState().setViewport({ x: 0, y: 0, zoom: 1 }));
  await page.waitForTimeout(150);
  const first = page.locator('[data-block-id]').first();
  await first.click({ position: { x: 40, y: 8 } });
  const n0 = await blockCount();
  await first.hover();
  await page.locator('[aria-label="Add connected block on the right"]').first().click();
  await page.waitForSelector('[data-node-picker]');
  await page.click('[data-pick=idea]');
  await page.waitForTimeout(200);
  const s = await state();
  const created = Object.values(s.blocks).find((b) => b.meta.kind === 'idea');
  check('+ handle creates a linked block', (await blockCount()) === n0 + 1 && s.connections.some((c) => c.targetId === created?.id));
  await shot(page, '02-plus-handle');
  const el = page.locator(`[data-block-id="${created.id}"]`);
  await el.hover();
  await el.locator('[aria-label="Delete block"]').click();
  await page.waitForTimeout(150);
  const s2 = await state();
  check('× deletes the block and its edges', !s2.blocks[created.id] && !s2.connections.some((c) => c.targetId === created.id || c.sourceId === created.id));
}

// ── 3. Agent builds a book map from notes (offline rules, after opt-in) ──
await page.evaluate(() => { window.__canvasgpt.canvas.getState().resetCanvas(); });
const NOTES = [
  'Book: Atomic Habits by James Clear',
  'Chapter 1: The Surprising Power of Atomic Habits',
  'Habits are the compound interest of self-improvement',
  '"You do not rise to the level of your goals. You fall to the level of your systems."',
  'e.g. British Cycling improved every tiny thing by 1% and won the Tour de France',
  'Why do small improvements feel meaningless at first?',
  'Takeaway: focus on systems, not goals',
  'Chapter 2: How Your Habits Shape Your Identity',
  'Identity-based habits start with who you want to become, not what you want to achieve',
  'Every action is a vote for the type of person you wish to become',
  'I think this reframing is the most useful idea in the book',
  'Takeaway: decide the type of person you want to be, then prove it with small wins',
  'Chapter 3: How to Build Better Habits in 4 Simple Steps',
  'The habit loop has four stages: cue, craving, response, and reward',
  'Definition: a cue is a bit of information that predicts a reward',
  '"The cue triggers a craving, which motivates a response, which provides a reward."',
  'Make it obvious, make it attractive, make it easy, make it satisfying',
  'Why do bad habits feel so automatic compared with good ones?',
];
for (const n of NOTES) await submit(n);
await page.waitForTimeout(500);
{
  const s = await state();
  const kinds = Object.values(s.blocks).reduce((m, b) => { const k = b.meta.kind ?? b.type; m[k] = (m[k] ?? 0) + 1; return m; }, {});
  check('agent built book root + 3 chapters', kinds.book === 1 && kinds.chapter === 3, JSON.stringify(kinds));
  check('notes classified (quote, example, question, takeaway, reflection, definition)', ['quote', 'example', 'question', 'takeaway', 'reflection', 'definition'].every((k) => kinds[k] >= 1));
  check('summaries synthesised', (kinds.summary ?? 0) >= 2);
  check('typed edges', s.connections.length >= Object.keys(s.blocks).length - 1 && s.connections.every((c) => c.relation));
  const status = await page.textContent('[data-testid=agent-status]');
  check('inline status line under the input', /Added|Merged|Now in|Ch/.test(status ?? ''), status);
  await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    s.autoLayout(s.book.rootId);
    s.setViewport({ x: 140, y: 120, zoom: 0.32 });
  });
  await page.waitForTimeout(300);
  await shot(page, '03-agent-map');
}

// ── 4. Export → clear → import (Replace) is identical ──
{
  // Add a diagram so the PDF has an embedded image later.
  await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    s.addBlock('diagram', { x: -600, y: 0 }, 'graph LR\n  Cue --> Craving --> Response --> Reward --> Cue');
  });
  await page.waitForTimeout(500);
  const original = await state();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const file = join(OUT, dl.suggestedFilename());
  await dl.saveAs(file);
  check('export filename from book title + date', /^atomic-habits-\d{4}-\d{2}-\d{2}\.canvasgpt\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const json = JSON.parse(readFileSync(file, 'utf8'));
  check('export is versioned and has no secrets', json.format === 'canvasgpt' && json.schemaVersion === 1 && !/xai-|sk-ant|apiKey/i.test(readFileSync(file, 'utf8')));
  await page.evaluate(() => window.__canvasgpt.canvas.getState().resetCanvas());
  check('canvas cleared', (await blockCount()) === 0);
  await page.setInputFiles('[data-testid=import-input]', file);
  await page.waitForSelector('[data-testid=import-dialog]');
  await shot(page, '04-import-dialog');
  await page.click('[data-testid=import-dialog] >> text=Replace');
  await page.waitForTimeout(300);
  const restored = await state();
  check('import (Replace) restores the canvas identically', JSON.stringify(restored) === JSON.stringify(original));
  // Invalid file is rejected and leaves the canvas alone.
  const bad = join(OUT, 'bad.canvasgpt.json');
  writeFileSync(bad, JSON.stringify({ format: 'canvasgpt', schemaVersion: 1, canvas: { blocks: 3 } }));
  await page.setInputFiles('[data-testid=import-input]', bad);
  await page.waitForTimeout(300);
  const toast = await page.textContent('[data-testid=agent-status]');
  check('invalid file rejected with a toast; canvas unchanged', /Import failed/.test(toast ?? '') && JSON.stringify(await state()) === JSON.stringify(original), toast);
}

// ── 5. PDF export from the demo book map ──
{
  await page.click('[aria-label=Export]');
  await page.click('text=A4 PDF…');
  await page.waitForSelector('[data-testid=pdf-dialog]');
  await shot(page, '05-pdf-dialog');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-testid=pdf-export-btn]')]);
  await dl.saveAs(SAMPLE_PDF);
  const info = execFileSync('pdfinfo', [SAMPLE_PDF]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
  const size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(info);
  const text = execFileSync('pdftotext', ['-layout', SAMPLE_PDF, '-']).toString();
  check('PDF has multiple A4 portrait pages', pages >= 2 && Math.abs(Number(size[1]) - 595.28) < 2 && Math.abs(Number(size[2]) - 841.89) < 2, `${pages} pages, ${size?.[0]}`);
  check('PDF text is extractable', /Atomic Habits/.test(text) && /James Clear/.test(text) && /compound interest/.test(text) && /cue, craving/.test(text));
  check('PDF has page numbers and cross-references', new RegExp(`1\\s*/\\s*${pages}`).test(text) && /\((see p\.\d+|this page)\)/.test(text));

  const bytes = statSync(SAMPLE_PDF).size;
  check('PDF is a real file of a sensible size', bytes > 4000, String(bytes));
  const imgList = execFileSync('pdfimages', ['-list', SAMPLE_PDF]).toString();
  const imgCount = [...imgList.matchAll(/^\s+\d+\s+\d+\s+image/gm)].length;
  check('PDF embeds the mermaid diagram as an image', imgCount >= 1, imgList.trim() || 'no images');
  check('PDF does not dump drawing data URLs as text', !/data:image\//.test(text));
  const pdfToast = await page.textContent('[data-testid=agent-status]');
  check('success toast after PDF export', /Exported .+\.pdf/.test(pdfToast ?? ''), pdfToast);
  execFileSync('pdftoppm', ['-png', '-r', '60', SAMPLE_PDF, join(OUT, 'pdf-page')]);
  // Landscape variant: page count only.
  await page.click('[aria-label=Export]');
  await page.click('text=A4 PDF…');
  await page.click('text=Landscape · 3 columns');
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-testid=pdf-export-btn]')]);
  const land = join(OUT, 'sample-export-landscape.pdf');
  await dl2.saveAs(land);
  const info2 = execFileSync('pdfinfo', [land]).toString();
  check('landscape PDF', /Page size:\s+841\.\d+ x 595\.\d+/.test(info2), /Pages:\s+\d+/.exec(info2)?.[0]);
}

// ── 6. Folders and canvases: switch back and forth, reload ──
{
  await page.click('[data-testid=sidebar-toggle]');
  await page.click('[data-testid=new-folder]');
  await page.waitForSelector('[data-testid=rename-input]');
  await page.fill('[data-testid=rename-input]', 'Books');
  await page.press('[data-testid=rename-input]', 'Enter');
  await page.click('[data-testid=new-canvas]');
  await page.waitForSelector('[data-testid=rename-input]');
  await page.fill('[data-testid=rename-input]', 'Alpha');
  await page.press('[data-testid=rename-input]', 'Enter');
  await page.click('[aria-label="Text (T)"]');
  await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    s.updateBlock(s.blockOrder[0], { content: 'ALPHA ONLY' });
  });
  await page.click('[data-testid=new-canvas]');
  await page.waitForSelector('[data-testid=rename-input]');
  await page.fill('[data-testid=rename-input]', 'Beta');
  await page.press('[data-testid=rename-input]', 'Enter');
  await page.click('[aria-label="Code (C)"]');
  await page.click('[aria-label="Note (N)"]');
  // Move Alpha and Beta into the Books folder by drag-and-drop.
  const folder = page.locator('[data-testid=ws-node-folder][data-name="Books"]');
  await page.locator('[data-testid=ws-node-canvas][data-name="Alpha"]').dragTo(folder);
  await page.locator('[data-testid=ws-node-canvas][data-name="Beta"]').dragTo(folder);
  await page.waitForTimeout(300);
  const tree = await page.evaluate(() => {
    const ix = window.__canvasgpt.workspace.getState().index;
    const byName = Object.fromEntries(Object.values(ix.nodes).map((n) => [n.name, n]));
    return { alphaParent: ix.nodes[byName.Alpha.parentId]?.name, betaParent: ix.nodes[byName.Beta.parentId]?.name };
  });
  check('drag-and-drop moves canvases into a folder', tree.alphaParent === 'Books' && tree.betaParent === 'Books', JSON.stringify(tree));
  await shot(page, '06-sidebar');
  const contents = async () => Object.values((await state()).blocks).map((b) => `${b.type}:${b.content.slice(0, 20)}`).sort();
  const beta = await contents();
  await page.click('[data-testid=ws-node-canvas][data-name="Alpha"]');
  await page.waitForTimeout(200);
  const alpha = await contents();
  check('Alpha shows only its block', alpha.length === 1 && alpha[0] === 'text:ALPHA ONLY', alpha.join(','));
  check('Beta has its own two blocks', beta.length === 2 && beta.every((x) => !x.includes('ALPHA')), beta.join(','));
  await page.click('[data-testid=ws-node-canvas][data-name="Beta"]');
  await page.waitForTimeout(200);
  check('switching back to Beta restores it', JSON.stringify(await contents()) === JSON.stringify(beta));
  await page.click('[data-testid=ws-node-canvas][data-name="My Canvas"]');
  await page.waitForTimeout(200);
  const myCount = await blockCount();
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(300);
  check('reload reopens the last canvas intact', (await blockCount()) === myCount && myCount > 20, `${myCount} blocks`);
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    const id = Object.values(w.index.nodes).find((n) => n.name === 'Alpha').id;
    await w.openCanvas(id);
  });
  await page.waitForTimeout(200);
  const a2 = await contents();
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    await w.openCanvas(Object.values(w.index.nodes).find((n) => n.name === 'Beta').id);
  });
  await page.waitForTimeout(200);
  check('after reload, Alpha and Beta are intact', JSON.stringify(a2) === JSON.stringify(alpha) && JSON.stringify(await contents()) === JSON.stringify(beta));
  // Quick switcher.
  await page.evaluate(() => window.__canvasgpt.canvas.getState().clearSelection?.());
  await page.mouse.click(900, 500);
  await page.keyboard.press('Control+k');
  const qs = await page.locator('[data-testid=quick-switcher]').count();
  check('Cmd/Ctrl+K quick switcher opens', qs === 1);
  if (qs) { await page.keyboard.type('alpha'); await page.keyboard.press('Enter'); await page.waitForTimeout(200); }
  check('quick switcher opens a canvas', JSON.stringify(await contents()) === JSON.stringify(alpha));
}

// ── 7. Retention banner (≤ 5 days left) ──
{
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    await w.flush();
    const id = w.activeId;
    const DAY = 86400000;
    const ix = structuredClone(w.index);
    ix.nodes[id].lastActive = Date.now() - 27 * DAY;
    // Write directly to IndexedDB (idb-keyval default store) so the reload sees an old canvas.
    await new Promise((res, rej) => {
      const r = indexedDB.open('keyval-store');
      r.onsuccess = () => {
        const tx = r.result.transaction('keyval', 'readwrite');
        const st = tx.objectStore('keyval');
        st.put(ix, 'canvasgpt-workspace');
        const g = st.get(`canvas:${id}`);
        g.onsuccess = () => { st.put({ ...g.result, lastActive: Date.now() - 27 * DAY }, `canvas:${id}`); };
        tx.oncomplete = () => res(undefined);
        tx.onerror = () => rej(tx.error);
      };
    });
    sessionStorage.clear();
  });
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(300);
  const banner = page.locator('[data-testid=retention-banner]');
  const text = (await banner.count()) ? await banner.textContent() : '';
  check('banner shows with 3 days left, computed from pre-open lastActive', /deleted in 3 days\. Download it to keep a copy\./.test(text), text);
  await shot(page, '07-retention-banner');
  await page.click('[data-testid=retention-dismiss]');
  check('dismiss hides the banner', (await banner.count()) === 0);
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(200);
  check('stays hidden for the session', (await banner.count()) === 0);
}

// ── 8. Node resize: edges, corner, no extras, persists across reload ──
{
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    w.setSidebarOpen(false);
    await w.createCanvas(null, 'Resize Test');
    const s = window.__canvasgpt.canvas.getState();
    s.resetCanvas();
    s.setViewport({ x: 0, y: 0, zoom: 1 });
    const id = s.addBlock('text', { x: 120, y: 120 }, 'Resize me', { size: { width: 240, height: 160 } });
    s.selectBlock(id);
  });
  await page.waitForTimeout(200);
  const start = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const b = s.blocks[s.blockOrder[0]];
    return { id: b.id, x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height, n: Object.keys(s.blocks).length, c: s.connections.length };
  });
  const block = page.locator(`[data-block-id="${start.id}"]`);
  await block.hover();
  const handleCount = await page.locator(`[data-block-id="${start.id}"] [data-resize]`).count();
  check('eight resize handles are present', handleCount === 8, String(handleCount));
  await shot(page, '08-resize-handles');

  const drag = async (name, dx, dy) => {
    const h = page.locator(`[data-block-id="${start.id}"] [data-resize="${name}"]`);
    const box = await h.boundingBox();
    if (!box) throw new Error(`no handle ${name}`);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + dx, cy + dy, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(80);
  };
  const read = async () => page.evaluate((id) => {
    const b = window.__canvasgpt.canvas.getState().blocks[id];
    return { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height };
  }, start.id);

  await drag('e', 80, 0);
  const afterE = await read();
  check('right-edge drag grows width and leaves x,y,height put',
    afterE.w === start.w + 80 && afterE.x === start.x && afterE.y === start.y && afterE.h === start.h,
    JSON.stringify(afterE));

  await drag('w', -60, 0);
  const afterW = await read();
  check('left-edge drag moves x so the right edge stays put',
    Math.abs((afterW.x + afterW.w) - (afterE.x + afterE.w)) < 1 && afterW.w === afterE.w + 60 && afterW.y === afterE.y && afterW.h === afterE.h,
    JSON.stringify({ afterE, afterW }));

  await drag('se', 40, 30);
  const afterSE = await read();
  check('SE corner drag changes width and height and leaves the origin put',
    afterSE.w === afterW.w + 40 && afterSE.h === afterW.h + 30 && afterSE.x === afterW.x && afterSE.y === afterW.y,
    JSON.stringify(afterSE));

  const extras = await page.evaluate((id) => {
    const s = window.__canvasgpt.canvas.getState();
    return { n: Object.keys(s.blocks).length, c: s.connections.length, ids: s.blockOrder };
  }, start.id);
  check('resize created no extra blocks or connections', extras.n === start.n && extras.c === start.c, JSON.stringify(extras));

  const saved = afterSE;
  await page.evaluate(async () => { await window.__canvasgpt.workspace.getState().flush(); });
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(300);
  const afterReload = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const b = Object.values(s.blocks)[0];
    return b ? { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height, n: Object.keys(s.blocks).length } : null;
  });
  check('resized size and position survive a reload',
    afterReload && afterReload.n === 1 && afterReload.w === saved.w && afterReload.h === saved.h && afterReload.x === saved.x && afterReload.y === saved.y,
    JSON.stringify(afterReload));
}

// ── 9. Collapse / expand ──
{
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    w.setSidebarOpen(false);
    await w.createCanvas(null, 'Collapse Test');
    const s = window.__canvasgpt.canvas.getState();
    s.resetCanvas();
    s.setViewport({ x: 0, y: 0, zoom: 1 });
    const a = s.addBlock('text', { x: 80, y: 120 }, 'Stay open for reading', { size: { width: 260, height: 160 } });
    const b = s.addBlock('note', { x: 400, y: 120 }, 'Collapse me please', { size: { width: 260, height: 160 }, meta: { kind: 'idea', title: 'A useful idea' } });
    s.selectBlock(b);
  });
  await page.waitForTimeout(200);
  const info = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const note = Object.values(s.blocks).find((b) => b.content.includes('Collapse me'));
    const open = Object.values(s.blocks).find((b) => b.content.includes('Stay open'));
    return {
      noteId: note.id, openId: open.id, n: Object.keys(s.blocks).length,
      x: note.position.x, y: note.position.y, w: note.size.width, h: note.size.height,
    };
  });
  const noteEl = page.locator(`[data-block-id="${info.noteId}"]`);
  const openEl = page.locator(`[data-block-id="${info.openId}"]`);
  await noteEl.hover();
  const beforeBox = await noteEl.boundingBox();
  await noteEl.locator('[data-collapse-toggle]').click();
  await page.waitForTimeout(150);
  const collapsedState = await page.evaluate((id) => {
    const b = window.__canvasgpt.canvas.getState().blocks[id];
    return { collapsed: b.collapsed, x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height };
  }, info.noteId);
  const afterBox = await noteEl.boundingBox();
  check('toggle collapses the block: stored size kept, visual height shrinks, x/y/width unchanged',
    collapsedState.collapsed === true
      && collapsedState.w === info.w && collapsedState.h === info.h
      && collapsedState.x === info.x && collapsedState.y === info.y
      && afterBox && beforeBox && afterBox.height < beforeBox.height - 40
      && Math.abs(afterBox.width - beforeBox.width) <= 2
      && Math.abs(afterBox.x - beforeBox.x) <= 2
      && Math.abs(afterBox.y - beforeBox.y) <= 2,
    JSON.stringify({ collapsedState, beforeBox, afterBox }));
  const openBox = await openEl.boundingBox();
  check('the other block stays expanded',
    openBox && Math.abs(openBox.height - 160) <= 4,
    JSON.stringify(openBox));
  await page.evaluate(() => window.__canvasgpt.canvas.getState().deselectAll());
  await openEl.click({ position: { x: 40, y: 8 } });
  await noteEl.hover();
  await shot(page, '09-collapse');

  await noteEl.locator('[data-collapse-toggle]').click();
  await page.waitForTimeout(150);
  const expanded = await page.evaluate((id) => {
    const b = window.__canvasgpt.canvas.getState().blocks[id];
    const el = document.querySelector(`[data-block-id="${id}"]`);
    const r = el.getBoundingClientRect();
    return { collapsed: !!b.collapsed, w: b.size.width, h: b.size.height, vh: r.height, vw: r.width };
  }, info.noteId);
  check('expand restores the exact stored size',
    expanded.collapsed === false && expanded.w === info.w && expanded.h === info.h && Math.abs(expanded.vh - info.h) <= 2,
    JSON.stringify(expanded));

  // Collapse again, make sure it survives a reload, then expand.
  await noteEl.locator('[data-collapse-toggle]').click();
  await page.waitForTimeout(150);
  const nBefore = await blockCount();
  await page.evaluate(async () => { await window.__canvasgpt.workspace.getState().flush(); });
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(300);
  const afterReload = await page.evaluate((id) => {
    const s = window.__canvasgpt.canvas.getState();
    const b = s.blocks[id];
    const el = document.querySelector(`[data-block-id="${id}"]`);
    const r = el && el.getBoundingClientRect();
    return b ? { collapsed: b.collapsed, w: b.size.width, h: b.size.height, n: Object.keys(s.blocks).length, vh: r && r.height } : null;
  }, info.noteId);
  check('collapsed state and stored size survive a reload, with no extra blocks',
    afterReload && afterReload.collapsed === true && afterReload.w === info.w && afterReload.h === info.h
      && afterReload.n === nBefore && afterReload.vh && afterReload.vh < info.h - 40,
    JSON.stringify(afterReload));
  await page.locator(`[data-block-id="${info.noteId}"] [data-collapse-toggle]`).click();
  await page.waitForTimeout(150);
  const restored = await page.evaluate((id) => {
    const b = window.__canvasgpt.canvas.getState().blocks[id];
    const r = document.querySelector(`[data-block-id="${id}"]`).getBoundingClientRect();
    return { collapsed: !!b.collapsed, h: b.size.height, vh: r.height };
  }, info.noteId);
  check('expand after reload restores the original height',
    restored.collapsed === false && restored.h === info.h && Math.abs(restored.vh - info.h) <= 2,
    JSON.stringify(restored));
}

// ── 10. Growing a block pushes neighbours aside ──
{
  await page.evaluate(async () => {
    const w = window.__canvasgpt.workspace.getState();
    w.setSidebarOpen(false);
    await w.createCanvas(null, 'Push Test');
    const s = window.__canvasgpt.canvas.getState();
    s.resetCanvas();
    s.setViewport({ x: 0, y: 0, zoom: 1 });
    const a = s.addBlock('text', { x: 100, y: 100 }, 'Grow me', { size: { width: 200, height: 120 } });
    s.addBlock('text', { x: 340, y: 100 }, 'Neighbour', { size: { width: 200, height: 120 } });
    s.selectBlock(a);
  });
  await page.waitForTimeout(200);
  const pushStart = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const a = Object.values(s.blocks).find((b) => b.content === 'Grow me');
    const b = Object.values(s.blocks).find((b) => b.content === 'Neighbour');
    return {
      a: { id: a.id, x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      b: { id: b.id, x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height },
    };
  });
  const growEl = page.locator(`[data-block-id="${pushStart.a.id}"]`);
  await growEl.hover();
  const eHandle = page.locator(`[data-block-id="${pushStart.a.id}"] [data-resize="e"]`);
  const hb = await eHandle.boundingBox();
  if (!hb) throw new Error('no east handle');
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 80, hb.y + hb.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const afterGrow = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const a = Object.values(s.blocks).find((b) => b.content === 'Grow me');
    const b = Object.values(s.blocks).find((b) => b.content === 'Neighbour');
    const gap = b.position.x - (a.position.x + a.size.width);
    const overlap = a.position.x < b.position.x + b.size.width && a.position.x + a.size.width > b.position.x
      && a.position.y < b.position.y + b.size.height && a.position.y + a.size.height > b.position.y;
    return {
      a: { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      b: { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height },
      gap, overlap,
    };
  });
  check('growing into a neighbour moves it and leaves no overlap',
    afterGrow.a.w === pushStart.a.w + 80
      && afterGrow.a.x === pushStart.a.x && afterGrow.a.y === pushStart.a.y
      && afterGrow.b.x > pushStart.b.x && afterGrow.b.y === pushStart.b.y
      && afterGrow.overlap === false && afterGrow.gap >= 24 - 0.5,
    JSON.stringify({ pushStart, afterGrow }));
  await page.evaluate(() => window.__canvasgpt.canvas.getState().undo());
  await page.waitForTimeout(80);
  const afterUndo = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const a = Object.values(s.blocks).find((b) => b.content === 'Grow me');
    const b = Object.values(s.blocks).find((b) => b.content === 'Neighbour');
    return {
      a: { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      b: { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height },
    };
  });
  check('undo restores the resized block and the neighbour',
    afterUndo.a.x === pushStart.a.x && afterUndo.a.y === pushStart.a.y
      && afterUndo.a.w === pushStart.a.w && afterUndo.a.h === pushStart.a.h
      && afterUndo.b.x === pushStart.b.x && afterUndo.b.y === pushStart.b.y
      && afterUndo.b.w === pushStart.b.w && afterUndo.b.h === pushStart.b.h,
    JSON.stringify(afterUndo));

  // Grow again so we can check persistence across reload.
  await growEl.hover();
  const hb2 = await eHandle.boundingBox();
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y + hb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb2.x + hb2.width / 2 + 80, hb2.y + hb2.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const savedPush = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const a = Object.values(s.blocks).find((b) => b.content === 'Grow me');
    const b = Object.values(s.blocks).find((b) => b.content === 'Neighbour');
    return {
      a: { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      b: { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height },
    };
  });
  await page.evaluate(async () => { await window.__canvasgpt.workspace.getState().flush(); });
  await page.reload();
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(300);
  const afterPushReload = await page.evaluate(() => {
    const s = window.__canvasgpt.canvas.getState();
    const a = Object.values(s.blocks).find((b) => b.content === 'Grow me');
    const b = Object.values(s.blocks).find((b) => b.content === 'Neighbour');
    return a && b ? {
      a: { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      b: { x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height },
      n: Object.keys(s.blocks).length,
    } : null;
  });
  check('pushed layout survives a reload',
    afterPushReload && afterPushReload.n === 2
      && afterPushReload.a.w === savedPush.a.w && afterPushReload.a.x === savedPush.a.x
      && afterPushReload.b.x === savedPush.b.x && afterPushReload.b.y === savedPush.b.y,
    JSON.stringify({ savedPush, afterPushReload }));
  await shot(page, '10-push-neighbours');
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// ── Key gate: saving a key unlocks (fresh context) ──
{
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p2 = await ctx2.newPage();
  await p2.goto(URL);
  await p2.waitForSelector('[data-testid=agent-add-key]');
  check('fresh session starts locked', await p2.locator('[data-testid=agent-input]').isDisabled());
  await p2.click('[data-testid=agent-add-key]');
  await p2.waitForSelector('[data-testid=xai-key-input]');
  await p2.fill('[data-testid=xai-key-input]', 'xai-fake-test-key');
  await p2.click('[data-testid=xai-settings] button[type=submit]');
  await p2.waitForSelector('[data-testid=xai-settings]', { state: 'hidden' });
  check('saving a key unlocks the input', await p2.locator('[data-testid=agent-input]').isEnabled());
  check('Add key button is gone after save', await p2.locator('[data-testid=agent-add-key]').count() === 0);
  await p2.screenshot({ path: join(OUT, 'keygate-unlocked.png') });
  await ctx2.close();
}

// ── Key gate: a rejected key shows an inline error (fresh context, mocked 401) ──
{
  const ctx3 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx3.addInitScript(() => { localStorage.setItem('canvasgpt_xai_key', 'xai-bad-key'); });
  const p3 = await ctx3.newPage();
  await p3.route('**/api/agent/chat', (route) => {
    if (route.request().method() === 'POST' && route.request().postData() && route.request().postData().includes('"messages"')) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid api key' }) });
    }
    return route.continue();
  });
  await p3.goto(URL);
  await p3.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await p3.waitForTimeout(400);
  check('a stored key unlocks the input', await p3.locator('[data-testid=agent-input]').isEnabled());
  await p3.fill('[data-testid=agent-input]', 'Habits are the compound interest of self-improvement');
  await p3.press('[data-testid=agent-input]', 'Enter');
  await p3.waitForSelector('[data-testid=agent-key-error]', { timeout: 10000 });
  const err = await p3.textContent('[data-testid=agent-key-error]');
  check('rejected key shows an inline error', /Grok key was rejected/.test(err ?? ''), err);
  await p3.click('[data-testid=agent-fix-key]');
  await p3.waitForSelector('[data-testid=xai-settings]');
  await p3.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'xai-key-input');
  const focused = await p3.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  check('Fix key opens settings on the key field', focused === 'xai-key-input' && await p3.locator('[data-testid=xai-settings]').isVisible(), focused);
  await ctx3.close();
}

await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (process.env.SAMPLE_PDF_COPY) copyFileSync(SAMPLE_PDF, process.env.SAMPLE_PDF_COPY);
process.exit(failed.length ? 1 : 0);
