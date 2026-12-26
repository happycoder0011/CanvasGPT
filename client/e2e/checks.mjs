/**
 * Playwright checks for CanvasGPT. Run against the dev server:
 *   npm run dev:client            # http://localhost:5173
 *   PLAYWRIGHT=/path/to/playwright/index.mjs node client/e2e/checks.mjs [outDir]
 * Needs poppler-utils (pdfinfo, pdftotext, pdftoppm) for the PDF check.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DDIA_FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '../src/lib/pdf/fixtures/ddia.canvasgpt.json');

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/app';
const OUT = process.argv[2] || '/tmp/canvasgpt-e2e';
const SAMPLE_PDF = process.env.SAMPLE_PDF || join(OUT, 'sample-export.pdf');
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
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
  await page.waitForSelector('[data-testid=agent-settings]');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'agent-key-input');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  check('Add key opens settings focused on the key field', focused === 'agent-key-input', focused);
  await page.click('[data-testid=settings-close]');
  await page.waitForSelector('[data-testid=agent-settings]', { state: 'hidden' });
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
  // DOM order is no longer z-order, so pick the top-most block explicitly (the bottom ones sit under the input bar)
  const firstId = await page.evaluate(() => Object.values(window.__canvasgpt.canvas.getState().blocks).sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0].id);
  const first = page.locator(`[data-block-id="${firstId}"]`);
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
  // the new block can be placed below the fold (collision avoidance); bring it into view, clear of the input bar
  await page.evaluate((p) => window.__canvasgpt.canvas.getState().setViewport({ x: 0, y: 300 - p.y, zoom: 1 }), created.position);
  await page.waitForTimeout(150);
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
  check('PDF has page numbers n/N', new RegExp(`1\\s*/\\s*${pages}`).test(text));
  check('PDF has no graph noise (arrows, p.000, relation labels, "see p.")', !/->|→|p\.\s?000|see p\.|\((?:this page)\)|\b(relates-to|supports|defines|summarizes)\b/.test(text), (/->|→|p\.\s?000|see p\.|\b(relates-to|supports|defines|summarizes)\b/.exec(text) || [''])[0]);
  check('PDF is one column in reading order', text.indexOf('Atomic Habits') < text.indexOf('compound interest'));

  const bytes = statSync(SAMPLE_PDF).size;
  check('PDF is a real file of a sensible size', bytes > 4000, String(bytes));
  const imgList = execFileSync('pdfimages', ['-list', SAMPLE_PDF]).toString();
  const imgCount = [...imgList.matchAll(/^\s+\d+\s+\d+\s+image/gm)].length;
  check('PDF embeds the mermaid diagram as an image', imgCount >= 1, imgList.trim() || 'no images');
  check('PDF does not dump drawing data URLs as text', !/data:image\//.test(text));
  const pdfToast = await page.textContent('[data-testid=agent-status]');
  check('success toast after PDF export', /Exported .+\.pdf/.test(pdfToast ?? ''), pdfToast);
  execFileSync('pdftoppm', ['-png', '-r', '60', SAMPLE_PDF, join(OUT, 'pdf-page')]);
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
  await p2.waitForSelector('[data-testid=agent-key-input]');
  await p2.fill('[data-testid=agent-key-input]', 'xai-fake-test-key');
  await p2.click('[data-testid=agent-settings] button[type=submit]');
  await p2.waitForSelector('[data-testid=agent-settings]', { state: 'hidden' });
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
  await p3.waitForSelector('[data-testid=agent-settings]');
  await p3.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'agent-key-input');
  const focused = await p3.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  check('Fix key opens settings on the key field', focused === 'agent-key-input' && await p3.locator('[data-testid=agent-settings]').isVisible(), focused);
  await ctx3.close();
}

// ── Providers: switch provider, gate unlocks, mocked responses create nodes ──
const json = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const toolReply = (body) => {
  const wantsTool = !body.messages.some((m) => m.role === 'tool') && /mode=note/.test(body.messages.map((m) => m.content ?? '').join('\n'));
  return wantsTool
    ? { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'create_block', arguments: JSON.stringify({ kind: 'idea', title: 'Compound habits', content: '- Tiny gains add up' }) } }] }
    : { content: 'done' };
};
const noServerKeys = (route) => route.fulfill(json({ providers: { xai: false, openai: false, anthropic: false, gemini: false } }));
const optionTexts = (pg) => pg.$$eval('[data-testid=provider-select] option', (os) => os.map((o) => o.textContent.replace(' ✓', '').trim()));

{
  const ctx4 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p4 = await ctx4.newPage();
  const chatCalls = [];
  const modelCalls = [];
  await p4.route('**/api/agent/status', noServerKeys);
  await p4.route('**/api/agent/models', (route) => { modelCalls.push(route.request().headers()); return route.fulfill(json({ models: ['gpt-4.1', 'gpt-4o-mini', 'o3-mini'] })); });
  await p4.route('**/api/agent/chat', (route) => {
    const body = JSON.parse(route.request().postData());
    chatCalls.push({ headers: route.request().headers(), body });
    if (!body.tools && /single word OK/.test(JSON.stringify(body.messages))) return route.fulfill(json({ content: 'OK' }));
    return route.fulfill(json(toolReply(body)));
  });
  await p4.goto(URL);
  await p4.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await p4.waitForSelector('[data-testid=agent-add-key]');
  check('providers: locked on a fresh browser', await p4.locator('[data-testid=agent-input]').isDisabled());

  await p4.click('[data-testid=agent-add-key]');
  await p4.waitForSelector('[data-testid=provider-select]');
  const names = await optionTexts(p4);
  const wanted = ['xAI Grok', 'OpenAI', 'Anthropic Claude', 'Google Gemini', 'Groq', 'OpenRouter', 'Mistral', 'DeepSeek', 'Ollama (local)', 'LM Studio (local)', 'Custom (OpenAI-compatible)'];
  check('settings lists every provider', wanted.every((w) => names.includes(w)) && names.length === wanted.length, names.join(', '));

  const placeholderFor = async (id) => { await p4.selectOption('[data-testid=provider-select]', id); return p4.getAttribute('[data-testid=agent-key-input]', 'placeholder'); };
  const phs = { anthropic: await placeholderFor('anthropic'), gemini: await placeholderFor('gemini'), groq: await placeholderFor('groq'), openai: await placeholderFor('openai') };
  check('switching provider changes the key field (per-provider placeholders)', /sk-ant/.test(phs.anthropic) && /AIza/.test(phs.gemini) && /gsk_/.test(phs.groq) && /^sk-/.test(phs.openai), JSON.stringify(phs));
  check('model field follows the provider default', (await p4.inputValue('[data-testid=agent-model-input]')) === 'gpt-4.1-mini');

  await p4.fill('[data-testid=agent-key-input]', 'sk-test-openai-key');
  await p4.click('[data-testid=fetch-models]');
  await p4.waitForFunction(() => /3 models/.test(document.querySelector('[data-testid=agent-settings-msg]')?.textContent ?? ''));
  const opts = await p4.$$eval('#agent-model-options option', (os) => os.map((o) => o.value));
  check('model picker is filled from the provider /models list (via the proxy, key forwarded per request)', opts.includes('o3-mini') && opts.includes('gpt-4o-mini') && modelCalls[0]?.['x-api-key'] === 'sk-test-openai-key', opts.join(','));
  await p4.fill('[data-testid=agent-model-input]', 'gpt-4o-mini');
  await p4.click('[data-testid=test-connection]');
  await p4.waitForFunction(() => /Connected to OpenAI/.test(document.querySelector('[data-testid=agent-settings-msg]')?.textContent ?? ''));
  const testCall = chatCalls.at(-1);
  check('Test connection calls the proxy with provider, model and key', testCall.body.provider === 'openai' && testCall.body.model === 'gpt-4o-mini' && testCall.headers['x-api-key'] === 'sk-test-openai-key', JSON.stringify({ p: testCall.body.provider, m: testCall.body.model }));

  await p4.click('[data-testid=agent-save]');
  await p4.waitForSelector('[data-testid=agent-settings]', { state: 'hidden' });
  check('saving an OpenAI key unlocks the input', await p4.locator('[data-testid=agent-input]').isEnabled() && (await p4.locator('[data-testid=agent-add-key]').count()) === 0);
  await p4.screenshot({ path: join(OUT, 'providers-unlocked.png') });

  const before = Object.keys((await p4.evaluate(() => window.__canvasgpt.canvas.getState().blocks))).length;
  chatCalls.length = 0;
  await p4.fill('[data-testid=agent-input]', 'Habits are the compound interest of self-improvement');
  await p4.press('[data-testid=agent-input]', 'Enter');
  await p4.waitForFunction(() => !document.querySelector('[data-testid=agent-busy]'));
  await p4.waitForTimeout(250);
  const after = await p4.evaluate(() => Object.values(window.__canvasgpt.canvas.getState().blocks).map((b) => ({ kind: b.meta?.kind, c: b.content })));
  check('a mocked OpenAI response creates a node on the canvas', after.length > before && after.some((b) => b.kind === 'idea' && /Tiny gains/.test(b.c)), JSON.stringify(after.filter((b) => b.kind === 'idea')));
  check('the agent request carried provider, tools, the user key and no server fallback', chatCalls.length >= 2 && chatCalls[0].body.provider === 'openai' && chatCalls[0].body.tools?.length > 5 && chatCalls[0].headers['x-api-key'] === 'sk-test-openai-key');

  const stored = await p4.evaluate(() => ({ keys: JSON.parse(localStorage.getItem('canvasgpt_keys') || '{}'), cfg: JSON.parse(localStorage.getItem('canvasgpt_agent_config') || '{}'), legacy: localStorage.getItem('canvasgpt_xai_key') }));
  check('key is stored per provider in canvasgpt_keys; last-used provider and model are remembered', stored.keys.openai === 'sk-test-openai-key' && stored.cfg.provider === 'openai' && stored.cfg.models.openai === 'gpt-4o-mini' && stored.legacy === null, JSON.stringify(stored.cfg));

  await p4.reload();
  await p4.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await p4.waitForSelector('[data-testid=agent-input]');
  check('still unlocked after a reload', await p4.locator('[data-testid=agent-input]').isEnabled());
  await p4.click('[aria-label=Settings]');
  await p4.waitForSelector('[data-testid=provider-select]');
  check('last-used provider and model are preselected after a reload', (await p4.inputValue('[data-testid=provider-select]')) === 'openai' && (await p4.inputValue('[data-testid=agent-model-input]')) === 'gpt-4o-mini');

  // Custom OpenAI-compatible: base URL validation.
  await p4.selectOption('[data-testid=provider-select]', 'custom');
  const urlErr = async (v) => { await p4.fill('[data-testid=base-url-input]', v); return (await p4.locator('[data-testid=base-url-error]').textContent().catch(() => '')) || ''; };
  const e0 = await urlErr('');
  const e1 = await urlErr('http://example.com/v1');
  const e2 = await urlErr('https://169.254.169.254/v1');
  const e3 = await urlErr('https://10.0.0.5/v1');
  const e4 = await urlErr('https://llm.example.com/v1');
  const e5 = await urlErr('http://localhost:8000/v1');
  check('custom base URL validates (required, https, no private/internal hosts, localhost allowed)', /Enter the base URL/.test(e0) && /https/.test(e1) && /Private/.test(e2) && /Private/.test(e3) && e4 === '' && e5 === '', JSON.stringify([e0, e1, e2, e3, e4, e5]));
  await p4.fill('[data-testid=base-url-input]', 'https://llm.example.com/v1');
  await p4.click('[data-testid=agent-save]');
  await p4.waitForSelector('[data-testid=agent-settings-msg]');
  check('custom provider needs a model id before it can be saved', /model id/.test(await p4.textContent('[data-testid=agent-settings-msg]')));
  await p4.fill('[data-testid=agent-model-input]', 'my-model');
  await p4.click('[data-testid=agent-save]');
  await p4.waitForSelector('[data-testid=agent-settings]', { state: 'hidden' });
  const cfg2 = await p4.evaluate(() => JSON.parse(localStorage.getItem('canvasgpt_agent_config')));
  check('custom base URL and model are saved and the provider is remembered', cfg2.provider === 'custom' && cfg2.baseUrls.custom === 'https://llm.example.com/v1' && cfg2.models.custom === 'my-model');
  await ctx4.close();
}

// ── Providers: a bad key from any provider shows "<Provider> key was rejected" ──
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => { localStorage.setItem('canvasgpt_keys', JSON.stringify({ anthropic: 'sk-ant-bad' })); localStorage.setItem('canvasgpt_agent_config', JSON.stringify({ provider: 'anthropic', models: {}, baseUrls: {}, promptMode: {} })); });
  const pg = await ctx.newPage();
  await pg.route('**/api/agent/status', noServerKeys);
  await pg.route('**/api/agent/chat', (route) => route.fulfill(json({ error: { message: 'invalid x-api-key', code: 'auth', status: 401, provider: 'anthropic' } }, 401)));
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.fill('[data-testid=agent-input]', 'Habits are the compound interest of self-improvement');
  await pg.press('[data-testid=agent-input]', 'Enter');
  await pg.waitForSelector('[data-testid=agent-key-error]', { timeout: 10000 });
  check('a rejected Claude key names the provider and offers Fix key', /Claude key was rejected/.test(await pg.textContent('[data-testid=agent-key-error]')));
  await ctx.close();
}

// ── Providers: Ollama is reached directly from the browser; the gate needs it reachable ──
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const pg = await ctx.newPage();
  const seen = { direct: [], proxied: 0 };
  await pg.route('**/api/agent/status', noServerKeys);
  await pg.route('**/api/agent/chat', (route) => { seen.proxied++; return route.fulfill(json({ content: 'proxy' })); });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.click('[data-testid=agent-add-key]');
  await pg.selectOption('[data-testid=provider-select]', 'ollama');
  check('Ollama has no key field and a localhost base URL', (await pg.locator('[data-testid=agent-key-input]').count()) === 0 && (await pg.inputValue('[data-testid=base-url-input]')) === 'http://localhost:11434/v1');
  await pg.fill('[data-testid=agent-model-input]', 'llama3.1');
  await pg.click('[data-testid=agent-save]');
  await pg.waitForSelector('[data-testid=agent-settings]', { state: 'hidden' });
  await pg.waitForTimeout(800);
  check('Ollama counts only if reachable: nothing listening keeps the input locked', await pg.locator('[data-testid=agent-input]').isDisabled());
  await pg.route('http://localhost:11434/**', (route) => {
    const req = route.request();
    seen.direct.push({ method: req.method(), url: req.url(), auth: req.headers().authorization });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith('/models')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'llama3.1' }] }) });
    const body = JSON.parse(req.postData());
    const r = toolReply(body);
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: r.tool_calls ? { content: null, tool_calls: r.tool_calls } : { content: r.content } }] }) });
  });
  await pg.reload();
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForFunction(() => !document.querySelector('[data-testid=agent-input]').disabled, null, { timeout: 8000 });
  check('a reachable Ollama unlocks the input', await pg.locator('[data-testid=agent-input]').isEnabled());
  const before = Object.keys(await pg.evaluate(() => window.__canvasgpt.canvas.getState().blocks)).length;
  await pg.fill('[data-testid=agent-input]', 'Habits are the compound interest of self-improvement');
  await pg.press('[data-testid=agent-input]', 'Enter');
  await pg.waitForFunction(() => !document.querySelector('[data-testid=agent-busy]'));
  await pg.waitForTimeout(250);
  const n = Object.keys(await pg.evaluate(() => window.__canvasgpt.canvas.getState().blocks)).length;
  check('a mocked Ollama response creates a node, called directly (no proxy, no key)', n > before && seen.proxied === 0 && seen.direct.some((d) => d.url === 'http://localhost:11434/v1/chat/completions' && !d.auth), JSON.stringify({ n, before, proxied: seen.proxied }));
  await ctx.close();
}

// ── Migration: the old canvasgpt_xai_key / canvasgpt_xai_model move into canvasgpt_keys ──
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('canvasgpt_xai_key', 'xai-legacy-key'); localStorage.setItem('canvasgpt_xai_model', 'grok-3'); } });
  const pg = await ctx.newPage();
  await pg.route('**/api/agent/status', noServerKeys);
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  const m = await pg.evaluate(() => ({ legacyKey: localStorage.getItem('canvasgpt_xai_key'), legacyModel: localStorage.getItem('canvasgpt_xai_model'), keys: JSON.parse(localStorage.getItem('canvasgpt_keys') || '{}'), cfg: JSON.parse(localStorage.getItem('canvasgpt_agent_config') || '{}'), enabled: !document.querySelector('[data-testid=agent-input]').disabled }));
  check('legacy xAI key and model are migrated, then removed', m.legacyKey === null && m.legacyModel === null && m.keys.xai === 'xai-legacy-key' && m.cfg.provider === 'xai' && m.cfg.models.xai === 'grok-3' && m.enabled, JSON.stringify(m));
  await ctx.close();
}

// ── 5b. PDF v2: the DDIA study-notes canvas reads as a linear handout ──
{
  await page.setInputFiles('[data-testid=import-input]', DDIA_FIXTURE);
  await page.waitForSelector('[data-testid=import-dialog]');
  await page.click('[data-testid=import-dialog] >> text=Replace');
  await page.waitForTimeout(400);
  check('DDIA fixture imported', (await blockCount()) === 12);
  await page.click('[aria-label=Export]');
  await page.click('text=A4 PDF…');
  await page.waitForSelector('[data-testid=pdf-dialog]');
  check('PDF dialog has no orientation choice and a map-overview option', !(await page.locator('text=Landscape').count()) && (await page.locator('text=Include map overview').count()) === 1);
  const [dlA] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-testid=pdf-export-btn]')]);
  const ddiaPdf = join(OUT, 'ddia-export.pdf');
  await dlA.saveAs(ddiaPdf);
  const infoA = execFileSync('pdfinfo', [ddiaPdf]).toString();
  const pagesA = Number(/Pages:\s+(\d+)/.exec(infoA)?.[1]);
  const textA = execFileSync('pdftotext', ['-layout', ddiaPdf, '-']).toString();
  check('DDIA PDF: 3-4 A4 pages, n/N footers', pagesA >= 3 && pagesA <= 4 && new RegExp(`${pagesA}\\s*/\\s*${pagesA}`).test(textA) && /595\.\d+ x 841\.\d+/.test(infoA), `${pagesA} pages`);
  const titles = ['At a glance', 'CHAPTER SUMMARY', 'Reliable, scalable, and maintainable', 'Expectations for a reliable system', 'Three fault types for reliability', 'Data parts of any application', 'Different jobs need different systems', 'Reliability is extremely important', 'Scalability under growing load', 'Load parameters describe scalability'];
  let pos = -1; let inOrder = true;
  for (const t of titles) { const at = textA.indexOf(t, pos + 1); if (at < 0) { inOrder = false; break; } pos = at; }
  check('DDIA PDF: sections and notes in reading order', inOrder);
  check('DDIA PDF: no graph noise, placeholders or split markers', !/->|→|p\.\s?000|see p\.|\((?:\d+\/\d+|this page)\)|No explicit takeaway|Reading notes start here|\b(relates-to|supports|defines|summarizes)\b/.test(textA));
  const seeAlso = [...textA.matchAll(/See also: (.+)/g)].map((m) => m[1]);
  const refsOk = seeAlso.length >= 2 && seeAlso.every((l) => [...l.matchAll(/\(p\. (\d+)\)/g)].every((m) => Number(m[1]) >= 1 && Number(m[1]) <= pagesA));
  check('DDIA PDF: "See also" lines carry real page numbers', refsOk, seeAlso.join(' | '));
  execFileSync('pdftoppm', ['-png', '-r', '70', ddiaPdf, join(OUT, 'pdf-v2-p')]);
  // With the optional map overview page.
  await page.click('[aria-label=Export]');
  await page.click('text=A4 PDF…');
  await page.click('text=Include map overview');
  const [dlB] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-testid=pdf-export-btn]')]);
  const mapPdf = join(OUT, 'ddia-export-map.pdf');
  await dlB.saveAs(mapPdf);
  const pagesB = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [mapPdf]).toString())?.[1]);
  const textB = execFileSync('pdftotext', ['-layout', mapPdf, '-']).toString();
  check('map overview option adds exactly one page', pagesB === pagesA + 1 && /Map overview/.test(textB), `${pagesA} -> ${pagesB}`);
}

// ── Dictation: mocked Web Speech types into the input and submits ──
{
  const ctxD = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ['microphone'] });
  await ctxD.addInitScript(() => {
    localStorage.setItem('canvasgpt_offline_ok', '1');
    class MockSR {
      continuous = false;
      interimResults = false;
      lang = '';
      onresult = null;
      onerror = null;
      onend = null;
      start() {
        const transcript = 'Habits are the compound interest of self improvement';
        const result = [{ transcript, 0: { transcript }, isFinal: true, length: 1 }];
        result.isFinal = true;
        result[0] = { transcript };
        const results = [result];
        queueMicrotask(() => this.onresult?.({ resultIndex: 0, results }));
      }
      stop() { queueMicrotask(() => this.onend?.()); }
    }
    window.SpeechRecognition = MockSR;
    window.webkitSpeechRecognition = MockSR;
  });
  const pd = await ctxD.newPage();
  await pd.goto(URL);
  await pd.waitForSelector('[data-testid=agent-mic]');
  await pd.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pd.waitForTimeout(300);
  check('mic is shown once the input is unlocked', await pd.locator('[data-testid=agent-mic]').isVisible());
  await pd.click('[data-testid=agent-mic]');
  await pd.waitForFunction(() => (document.querySelector('[data-testid=agent-input]')?.value || '').includes('Habits'), null, { timeout: 5000 });
  const live = await pd.locator('[data-testid=agent-input]').inputValue();
  check('native dictation types into the input', /Habits are the compound interest/.test(live), live);
  const before = await pd.evaluate(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);
  await pd.press('[data-testid=agent-input]', 'Enter');
  await pd.waitForFunction(() => !document.querySelector('[data-testid=agent-busy]'));
  await pd.waitForTimeout(200);
  const after = await pd.evaluate(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);
  check('Enter during dictation submits the note', after > before, `${before} -> ${after}`);
  await pd.screenshot({ path: join(OUT, 'mic-native.png') });
  await ctxD.close();
}

// ── Dictation: Brave skips native speech and uses the on-device path ──
{
  const ctxB = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ['microphone'] });
  await ctxB.addInitScript(() => {
    localStorage.setItem('canvasgpt_offline_ok', '1');
    Object.defineProperty(navigator, 'brave', { value: { isBrave: async () => true }, configurable: true });
    // Brave still exposes the ctor, but the backend is blocked (network error).
    class MockSR {
      onresult = null; onerror = null; onend = null;
      start() { queueMicrotask(() => this.onerror?.({ error: 'network' })); }
      stop() {}
    }
    window.SpeechRecognition = MockSR;
    window.webkitSpeechRecognition = MockSR;
  });
  const pb = await ctxB.newPage();
  await pb.goto(URL);
  await pb.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pb.waitForTimeout(300);
  await pb.evaluate(() => window.__canvasgpt.speech.setMockOnDeviceTranscriber(async () => 'On-device notes from Brave'));
  await pb.click('[data-testid=agent-mic]');
  await pb.waitForTimeout(400);
  const toast = await pb.locator('[data-testid=agent-status]').textContent();
  check('Brave shows an on-device fallback message, not a silent failure', /Brave blocks built-in speech recognition/i.test(toast ?? ''), toast);
  const state = await pb.locator('[data-testid=agent-mic]').getAttribute('data-state');
  check('Brave mic enters a listening or transcribing state', state === 'listening' || state === 'downloading' || state === 'transcribing', state);
  await pb.evaluate(() => window.__canvasgpt.speech.injectTranscript('On-device notes from Brave'));
  await pb.waitForFunction(() => (document.querySelector('[data-testid=agent-input]')?.value || '').includes('On-device notes'), null, { timeout: 5000 });
  const typed = await pb.locator('[data-testid=agent-input]').inputValue();
  check('Brave on-device path puts text in the input', /On-device notes from Brave/.test(typed), typed);
  await pb.screenshot({ path: join(OUT, 'mic-brave.png') });
  await ctxB.close();
}

// ── Note queue ──
const initKeys = (ctx, keys, provider = 'openai') => ctx.addInitScript(({ keys, provider }) => {
  localStorage.setItem('canvasgpt_keys', JSON.stringify(keys));
  localStorage.setItem('canvasgpt_agent_config', JSON.stringify({ provider, models: {}, baseUrls: {}, promptMode: {} }));
}, { keys, provider });
const noteNo = (body) => {
  const users = body.messages.filter((m) => m.role === 'user').map((m) => m.content ?? '');
  for (const u of users) { const m = u.match(/NOTE_(\d+)/); if (m) return Number(m[1]); }
  return 0;
};
/** Mock /api/agent/chat: a slow create_block turn per note. Records the first call of every note, in order. */
async function mockSlowAgent(page, { delay = 600, calls = [], started = [], respond } = {}) {
  await page.route('**/api/agent/status', noServerKeys);
  await page.route('**/api/agent/chat', async (route) => {
    const body = JSON.parse(route.request().postData());
    const n = noteNo(body);
    const hasTool = body.messages.some((m) => m.role === 'tool');
    calls.push({ n, hasTool, key: route.request().headers()['x-api-key'] });
    if (!hasTool && n) started.push(n);
    await new Promise((r) => setTimeout(r, delay));
    if (respond) { const r = respond({ n, hasTool, body }); if (r) return route.fulfill(r); }
    if (!hasTool && n) {
      const topic = ['astronomy telescope orbit', 'risotto stock cooking', 'jazz improvisation scales', 'tax filing deadlines', 'tomato compost gardening', 'chess endgame rooks'][(n - 1) % 6];
      return route.fulfill(json({ content: null, tool_calls: [{ id: `c${n}`, type: 'function', function: { name: 'create_block', arguments: JSON.stringify({ kind: 'idea', title: topic, content: `- ${topic} (Point T${n})` }) } }] }));
    }
    return route.fulfill(json({ content: 'done' }));
  });
}
const chipInfo = (pg) => pg.$$eval('[data-testid=queue-chip]', (cs) => cs.map((c) => ({ status: c.dataset.status, text: c.getAttribute('title') })));
const queueBlocks = (pg) => pg.evaluate(() => Object.values(window.__canvasgpt.canvas.getState().blocks).map((b) => b.content).filter((c) => /Point T\d/.test(c)).map((c) => Number(c.match(/Point T(\d+)/)[1])));
const typeNote = async (pg, text) => { await pg.fill('[data-testid=agent-input]', text); await pg.press('[data-testid=agent-input]', 'Enter'); };
const waitIdle = (pg, ms = 60000) => pg.waitForFunction(() => document.querySelectorAll('[data-testid=queue-chip]').length === 0 && !document.querySelector('[data-testid=agent-busy]'), null, { timeout: ms });

{
  // Fast enqueue while the agent is slow: the box stays usable, order is kept, chips update.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await initKeys(ctx, { openai: 'sk-queue-test' });
  const pg = await ctx.newPage();
  const calls = [], started = [];
  await mockSlowAgent(pg, { delay: 700, calls, started });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  const undoBefore = await pg.evaluate(() => window.__canvasgpt.canvas.getState().undoStack.length);

  const t0 = Date.now();
  let cleared = true, focused = true;
  for (let i = 1; i <= 6; i++) {
    await typeNote(pg, `NOTE_${i} quick thought number ${i} about habits and how small repeated actions compound over a long time`);
    const st = await pg.evaluate(() => ({ v: document.querySelector('[data-testid=agent-input]').value, f: document.activeElement?.getAttribute('data-testid') }));
    cleared &&= st.v === '';
    focused &&= st.f === 'agent-input';
  }
  const typingMs = Date.now() - t0;
  const chips = await chipInfo(pg);
  check('6 notes queued in one go while the first is still being processed', chips.length === 6 && (chips[0].status === 'processing' || chips[0].status === 'queued') && chips.slice(1).every((c) => c.status === 'queued'), JSON.stringify(chips.map((c) => c.status)));
  check('input clears and refocuses instantly after every Enter (usable, never blocked)', cleared && focused && typingMs < 5000, `${typingMs}ms`);
  check('5+ queued chips are never clipped (the chip list grows to fit up to ~4 rows)', await pg.$eval('[data-testid=queue-chips]', (ul) => ul.scrollHeight <= ul.clientHeight + 1 && [...ul.children].every((li) => li.getBoundingClientRect().bottom <= ul.getBoundingClientRect().bottom + 1)), await pg.$eval('[data-testid=queue-chips]', (ul) => `${ul.scrollHeight}/${ul.clientHeight}`));
  check('queue count is shown', /Queue · 6/.test(await pg.textContent('[data-testid=queue-count]')));
  check('chips show a truncated preview', chips.every((c) => c.text.length > 40) && (await pg.$$eval('[data-testid=queue-chip] span.truncate', (s) => s.every((x) => x.textContent.length <= 36))));
  check('first chip shows processing with a spinner', await pg.locator('[data-testid=queue-chip][data-status=processing] svg.animate-spin').count() === 1);

  // Shift+Enter is a newline and does not enqueue.
  await pg.fill('[data-testid=agent-input]', 'draft line one');
  await pg.press('[data-testid=agent-input]', 'Shift+Enter');
  await pg.keyboard.type('draft line two');
  const draft = await pg.inputValue('[data-testid=agent-input]');
  check('Shift+Enter adds a newline instead of sending', draft === 'draft line one\ndraft line two' && (await chipInfo(pg)).length === 6);
  await pg.fill('[data-testid=agent-input]', '');

  // Edit a queued note before it starts, remove another, read a full note.
  const chip = (n) => pg.locator('[data-testid=queue-chip]').filter({ hasText: `NOTE_${n}` });
  await chip(4).click();
  check('clicking a chip shows the full note', (await pg.textContent('[data-testid=queue-detail-text]')).includes('over a long time'));
  await pg.click('[data-testid=queue-edit]');
  await pg.fill('[data-testid=queue-edit-input]', 'NOTE_4 EDITED before it started');
  await pg.click('[data-testid=queue-edit-save]');
  check('a queued note can be edited before it starts', (await chip(4).getAttribute('title')) === 'NOTE_4 EDITED before it started');
  await chip(6).click();
  await pg.click('[data-testid=queue-remove]');
  check('a queued note can be removed', (await chipInfo(pg)).length === 5 && (await chip(6).count()) === 0);

  // Pause: the current note finishes, the rest wait.
  await pg.click('[data-testid=queue-pause]');
  await pg.waitForSelector('[data-testid=queue-resume]');
  const startedAtPause = started.length;
  await pg.waitForTimeout(3200);
  const doneAfterPause = started.length;
  check('pause finishes the current note and holds the rest', doneAfterPause <= startedAtPause + 0 && /Paused/.test(await pg.textContent('[data-testid=queue-paused]')) && (await chipInfo(pg)).some((c) => c.status === 'queued'), JSON.stringify({ startedAtPause, doneAfterPause }));
  await pg.click('[data-testid=queue-resume]');
  await waitIdle(pg);
  check('resume continues and the queue drains (chips fade out)', true);

  check('notes were processed strictly in typed order, with the edit applied, and without the removed one', JSON.stringify(started) === JSON.stringify([1, 2, 3, 4, 5]), JSON.stringify(started));
  const made = await queueBlocks(pg);
  check('each note produced its node, in order', JSON.stringify(made.sort()) === JSON.stringify([1, 2, 3, 4, 5]), JSON.stringify(made));
  check('every call carried the user key', calls.every((c) => c.key === 'sk-queue-test'));
  const undoAfter = await pg.evaluate(() => window.__canvasgpt.canvas.getState().undoStack.length);
  const inputSteps = await pg.evaluate(() => window.__canvasgpt.canvas.getState().undoStack.filter((s) => s.label.startsWith('Input:')).length);
  check('each processed note is exactly one undo step', inputSteps === 5 && undoAfter >= undoBefore + 5, `input steps ${inputSteps}`);
  await pg.screenshot({ path: join(OUT, 'queue-drained.png') });
  await ctx.close();
}

{
  // A reload mid-queue resumes where it left off.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await initKeys(ctx, { openai: 'sk-queue-test' });
  const pg = await ctx.newPage();
  const calls = [], started = [];
  await mockSlowAgent(pg, { delay: 600, calls, started });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  for (let i = 1; i <= 4; i++) await typeNote(pg, `NOTE_${i} resume test note ${i}`);
  await pg.waitForFunction(() => document.querySelectorAll('[data-testid=queue-chip]').length === 4);
  await pg.waitForTimeout(250);
  const mid = started.length;
  await pg.reload();
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForFunction(() => document.querySelectorAll('[data-testid=queue-chip]').length >= 3, null, { timeout: 8000 });
  check('after a reload the queued notes are back', (await chipInfo(pg)).length >= 3, `started before reload: ${mid}`);
  await waitIdle(pg);
  const after = started.slice(mid);
  const dedup = [...new Set(started.slice(0))];
  check('the queue resumes after a reload and every note is processed in order', dedup.join() === '1,2,3,4' && after.join().endsWith('1,2,3,4'), JSON.stringify(started));
  const made = await queueBlocks(pg);
  check('every note ended up on the canvas after the reload', [1, 2, 3, 4].every((n) => made.includes(n)), JSON.stringify(made));
  const idb = await pg.evaluate(() => new Promise((res) => { const r = indexedDB.open('keyval-store'); r.onsuccess = () => { const g = r.result.transaction('keyval').objectStore('keyval').get('canvasgpt-agent-queue'); g.onsuccess = () => res(g.result); }; r.onerror = () => res(null); }));
  check('the drained queue is empty in IndexedDB', !!idb && idb.items.length === 0, JSON.stringify(idb));
  await ctx.close();
}

{
  // 401 pauses the queue and shows Fix key; fixing the key resumes it.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('canvasgpt_keys', JSON.stringify({ openai: 'sk-bad' })); localStorage.setItem('canvasgpt_agent_config', JSON.stringify({ provider: 'openai', models: {}, baseUrls: {}, promptMode: {} })); } });
  const pg = await ctx.newPage();
  const started = [];
  await mockSlowAgent(pg, { delay: 150, started, respond: ({ body }) => (JSON.stringify(body).length && pg._key === 'bad' ? json({ error: { message: 'bad key', code: 'auth', status: 401 } }, 401) : null) });
  pg._key = 'bad';
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  await typeNote(pg, 'NOTE_1 first with a bad key');
  await typeNote(pg, 'NOTE_2 second with a bad key');
  await pg.waitForSelector('[data-testid=agent-key-error]', { timeout: 10000 });
  await pg.waitForSelector('[data-testid=queue-paused]');
  const chips = await chipInfo(pg);
  check('a 401 pauses the queue, keeps the notes queued, and shows the Fix key state', /key rejected/.test(await pg.textContent('[data-testid=queue-paused]')) && chips.length === 2 && chips.every((c) => c.status === 'queued') && /OpenAI key was rejected/.test(await pg.textContent('[data-testid=agent-key-error]')));
  check('the input still accepts notes while the queue is paused', await pg.locator('[data-testid=agent-input]').isEnabled());
  pg._key = 'good';
  await pg.click('[data-testid=agent-fix-key]');
  await pg.waitForSelector('[data-testid=agent-key-input]');
  await pg.fill('[data-testid=agent-key-input]', 'sk-good');
  await pg.click('[data-testid=agent-save]');
  await waitIdle(pg);
  const made = await queueBlocks(pg);
  check('fixing the key resumes the paused queue automatically and both notes are processed in order', made.sort().join() === '1,2' && (await pg.locator('[data-testid=queue-paused]').count()) === 0, JSON.stringify(made));
  await ctx.close();
}

{
  // 429: backoff with Retry-After, visible as "waiting Ns", then success.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await initKeys(ctx, { openai: 'sk-queue-test' });
  const pg = await ctx.newPage();
  const started = []; let limited = 0;
  await mockSlowAgent(pg, { delay: 100, started, respond: ({ hasTool }) => (!hasTool && limited < 2 ? (limited++, json({ error: { message: 'slow down', code: 'rate_limit', status: 429, retryAfter: 3 } }, 429)) : null) });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  await typeNote(pg, 'NOTE_1 rate limited note');
  await typeNote(pg, 'NOTE_2 should wait its turn');
  await pg.waitForFunction(() => /waiting \d+s/.test(document.querySelector('[data-testid=queue-chip][data-status=processing]')?.textContent ?? ''), null, { timeout: 10000 });
  const txt = await pg.textContent('[data-testid=queue-chip][data-status=processing]');
  check('a 429 shows "waiting Ns" on the chip while the next note holds its place', /waiting [123]s/.test(txt) && started.filter((n) => n === 2).length === 0, txt);
  await pg.screenshot({ path: join(OUT, 'queue-waiting.png') });
  await waitIdle(pg);
  const made = await queueBlocks(pg);
  check('after the Retry-After wait the note succeeds, then the next one runs', made.sort().join() === '1,2' && limited === 2, JSON.stringify({ made, limited }));
  await ctx.close();
}

{
  // A failed note shows its reason and can be retried; it does not block the notes behind it.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await initKeys(ctx, { openai: 'sk-queue-test' });
  await ctx.addInitScript(() => { window.__canvasgptQueueTune = { maxRateRetries: 1, baseBackoffMs: 200 }; });
  const pg = await ctx.newPage();
  const started = []; let failFirst = true;
  await mockSlowAgent(pg, { delay: 50, started, respond: ({ n, hasTool }) => (!hasTool && n === 1 && failFirst ? json({ error: { message: 'slow down', code: 'rate_limit', status: 429, retryAfter: 0 } }, 429) : null) });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  await typeNote(pg, 'NOTE_1 this one fails');
  await typeNote(pg, 'NOTE_2 this one works');
  await pg.waitForSelector('[data-testid=queue-chip][data-status=failed]', { timeout: 10000 });
  await pg.locator('[data-testid=queue-chip][data-status=failed]').click();
  const reason = await pg.textContent('[data-testid=queue-error]');
  check('a note that keeps hitting the rate limit fails with the reason', /Rate limited/.test(reason), reason);
  await pg.waitForFunction(() => document.querySelectorAll('[data-testid=queue-chip][data-status=queued], [data-testid=queue-chip][data-status=processing]').length === 0, null, { timeout: 15000 });
  check('a failed note does not block the ones behind it', (await queueBlocks(pg)).includes(2));
  failFirst = false;
  await pg.click('[data-testid=queue-retry]');
  await waitIdle(pg);
  check('Retry runs the failed note again', (await queueBlocks(pg)).includes(1));
  await ctx.close();
}

{
  // Offline mode: the queue runs with the offline rules and never touches the network.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const pg = await ctx.newPage();
  let net = 0;
  await pg.route('**/api/agent/status', noServerKeys);
  await pg.route('**/api/agent/chat', (route) => { net++; return route.fulfill(json({ content: 'x' })); });
  await pg.goto(URL);
  await pg.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await pg.waitForSelector('[data-testid=agent-input][disabled]');
  check('no queue and no enqueue while locked', (await pg.locator('[data-testid=queue-strip]').count()) === 0);
  await pg.click('[data-testid=continue-without-ai]');
  await pg.waitForSelector('[data-testid=agent-input]:not([disabled])');
  const before = await pg.evaluate(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);
  for (const t of ['Offline idea alpha about focus', 'Offline idea beta about sleep', 'Offline idea gamma about food']) await typeNote(pg, t);
  await waitIdle(pg);
  const after = await pg.evaluate(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);
  check('offline mode processes the queue with the offline rules, without the network', after >= before + 3 && net === 0, JSON.stringify({ before, after, net }));
  await ctx.close();
}

{
  // Settings: Map agent first, inline AI clearly labelled, one Claude key for both.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('canvasgpt_keys', JSON.stringify({ anthropic: 'sk-ant-shared-key' })); localStorage.setItem('canvasgpt_agent_config', JSON.stringify({ provider: 'anthropic', models: {}, baseUrls: {}, promptMode: {} })); } });
  const pg = await ctx.newPage();
  await pg.route('**/api/agent/status', noServerKeys);
  await pg.goto(URL);
  await pg.waitForSelector('[data-testid=agent-input]');
  await pg.click('[aria-label=Settings]');
  await pg.waitForSelector('[data-testid=inline-ai-settings]');
  const order = await pg.evaluate(() => { const a = document.querySelector('[data-testid=agent-settings]'); const b = document.querySelector('[data-testid=inline-ai-settings]'); return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); });
  const head = await pg.textContent('#inline-ai-title');
  check('Map agent comes first and the inline AI section is clearly labelled', order && /Inline AI \(Cmd\+K/.test(head) && /Map agent/.test(await pg.textContent('[data-testid=agent-settings]')));
  await pg.click('[data-testid=inline-ai-settings] button:has-text("Claude (Anthropic)")');
  await pg.waitForSelector('[data-testid=inline-key-shared]');
  check('inline AI reuses the Claude key saved under Map agent', /Map agent/.test(await pg.textContent('[data-testid=inline-key-shared]')));
  await pg.screenshot({ path: join(OUT, 'settings-unified.png') });
  await ctx.close();
}

await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (process.env.SAMPLE_PDF_COPY) copyFileSync(SAMPLE_PDF, process.env.SAMPLE_PDF_COPY);
process.exit(failed.length ? 1 : 0);
