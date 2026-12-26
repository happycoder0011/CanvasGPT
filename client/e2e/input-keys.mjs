/**
 * Typing into the agent input must never be touched by canvas/camera shortcuts:
 * Enter enqueues, Space types a space, arrows/Cmd+-/Shift+1 are ignored,
 * and IME composition is ignored. Also: shortcuts still work when focus is NOT in a field.
 *   CANVASGPT_URL=http://localhost:5173/app PLAYWRIGHT=... node e2e/input-keys.mjs
 */
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const URL = process.env.CANVASGPT_URL || 'http://localhost:5173/app';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const browser = await chromium.launch();
const IN = '[data-testid=agent-input]';

async function open(ctx) {
  const page = await ctx.newPage();
  await page.goto(URL); await page.waitForSelector(IN);
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready);
  await page.waitForTimeout(400);
  return page;
}
const vp = (page) => page.evaluate(() => JSON.stringify(window.__canvasgpt.canvas.getState().viewport));
const blocks = (page) => page.evaluate(() => Object.keys(window.__canvasgpt.canvas.getState().blocks).length);

async function typingSuite(page, label, submitted) {
  await page.evaluate(() => { window.__canvasgpt.canvas.getState().resetCanvas(); window.__canvasgpt.canvas.getState().setViewport({ x: 0, y: 0, zoom: 1 }); window.__spacePrevented = []; const pd = Event.prototype.preventDefault; Event.prototype.preventDefault = function () { if (this.type === 'keydown' && (this.key === ' ' || this.key === 'Enter') && this.isTrusted) window.__spacePrevented.push([this.key, true]); return pd.call(this); }; });
  // a block is selected so Enter / arrows would act on it if the camera handlers leaked
  const id = await page.evaluate(() => { const g = window.__canvasgpt.canvas.getState(); const id = g.addBlock('text', { x: 300, y: 200 }, 'sel'); window.__canvasgpt.canvas.getState().selectBlock(id); return id; });
  await page.waitForTimeout(150);
  await page.click(IN);
  const v0 = await vp(page);
  await page.keyboard.type('hello big world');
  check(`${label}: spaces are typed into the input`, (await page.inputValue(IN)) === 'hello big world', await page.inputValue(IN));
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+-'); await page.keyboard.press('Control+0'); await page.keyboard.press('Shift+!'); await page.keyboard.press('Shift+@'); // these type '!' and '@' (Shift+1/2 must not fit the camera)
  check(`${label}: arrows / Cmd+- / Cmd+0 / Shift+1 / Shift+2 in the input do not move the camera or the node`, (await vp(page)) === v0 && (await page.evaluate((id) => JSON.stringify(window.__canvasgpt.canvas.getState().blocks[id].position), id)) === '{"x":300,"y":200}');
  check(`${label}: preventDefault was never called on a Space keydown`, await page.evaluate(() => window.__spacePrevented.filter(([k]) => k === ' ').length === 0));
  const val0 = await page.inputValue(IN);
  // IME composition: synthetic composing keydowns on the input are ignored
  await page.evaluate(() => { const i = document.querySelector('[data-testid=agent-input]'); for (const k of ['ArrowLeft', 'ArrowDown', 'Enter']) i.dispatchEvent(new KeyboardEvent('keydown', { key: k, isComposing: true, keyCode: 229, bubbles: true, cancelable: true })); });
  check(`${label}: IME-composing keys are ignored`, (await vp(page)) === v0 && (await page.inputValue(IN)) === val0, `${await vp(page)} ${await page.inputValue(IN)}`);
  const n0 = await blocks(page);
  // Shift+Enter is a newline, not a submit
  await page.keyboard.press('Shift+Enter'); await page.keyboard.type('line two');
  check(`${label}: Shift+Enter adds a newline and does not submit`, (await page.inputValue(IN)).includes('\n') && (await blocks(page)) === n0);
  await page.press(IN, 'Enter');
  await page.waitForTimeout(600);
  check(`${label}: Enter enqueues the note (input clears, note is processed)`, await submitted(n0), `value="${await page.inputValue(IN)}"`);
  const editing = await page.evaluate(() => !!document.querySelector('[data-block-id] textarea'));
  check(`${label}: Enter in the input did not put the selected node into edit mode`, !editing);
}

// 1) offline mode (no key): continue without AI, then type + Enter creates a note
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await open(ctx);
  check('no key: input starts locked', await page.locator(IN).isDisabled());
  await page.click('[data-testid=continue-without-ai]'); await page.waitForTimeout(200);
  check('offline mode unlocks the input', await page.locator(IN).isEnabled());
  await typingSuite(page, 'offline', async (n0) => { await page.waitForFunction((n) => Object.keys(window.__canvasgpt.canvas.getState().blocks).length > n, n0, { timeout: 8000 }).catch(() => {}); return (await page.inputValue(IN)) === '' && (await blocks(page)) > n0; });
  await ctx.close();
}
// 2) with a key: Enter sends the request (mocked), input clears
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => { localStorage.setItem('canvasgpt_xai_key', 'xai-test-key'); });
  const page = await ctx.newPage();
  let posts = 0;
  await page.route('**/api/agent/chat', (route) => {
    const body = route.request().postData() || '';
    if (route.request().method() === 'POST' && body.includes('"messages"')) { posts++; return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid api key' }) }); }
    return route.continue();
  });
  await page.goto(URL); await page.waitForSelector(IN);
  await page.waitForFunction(() => window.__canvasgpt?.workspace.getState().ready); await page.waitForTimeout(400);
  check('with a key: input is enabled', await page.locator(IN).isEnabled());
  await typingSuite(page, 'with key', async () => { await page.waitForTimeout(800); return (await page.inputValue(IN)) === '' && (posts >= 1 || (await page.locator('[data-testid=agent-key-error], [data-testid=queue-chip]').count()) > 0); });
  await ctx.close();
}
// 3) outside a field the shortcuts do work (Enter edits, arrows pan, Shift+1 fits)
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await open(ctx);
  await page.click('[data-testid=continue-without-ai]'); await page.waitForTimeout(200);
  await page.evaluate(() => { const g = window.__canvasgpt.canvas.getState(); g.resetCanvas(); window.__canvasgpt.canvas.getState().setViewport({ x: 0, y: 0, zoom: 1 }); });
  await page.mouse.click(700, 120); await page.waitForTimeout(100);
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(100);
  check('arrow key pans when nothing is focused', JSON.parse(await vp(page)).x > 0);
  await ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r).length;
console.log(bad ? `\n${bad} input-key check(s) FAILED` : `\n${results.length}/${results.length} input-key checks passed`);
process.exit(bad ? 1 : 0);
