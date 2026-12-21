// A Push that fails (2026-12-21, UX audit): a pass that changed files before stopping can be
// undone; one that changed nothing keeps the previous pass's Undo and removes images it copied.
// No browser for the server part; the message on the page is checked on the sample copy (5390)
// with the server's answers faked. Run: node failpush.mjs   (URL= for another copy)
import { createRunner } from '../src/runner.js';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ok = (n, c, d = '') => console.log((c ? 'PASS' : 'FAIL') + '  ' + n + (d ? '  — ' + d : ''));
const root = mkdtempSync(join(tmpdir(), 'em-fail-'));
mkdirSync(join(root, 'src'));
const css0 = ':root { --a: #000; }\n';
writeFileSync(join(root, 'src/app.css'), css0);
mkdirSync(join(root, '.editmode/assets'), { recursive: true });
writeFileSync(join(root, '.editmode/assets/0123456789ab.png'), 'png');
const r = createRunner({ root, claudePath: fileURLToPath(new URL('./fake-claude.mjs', import.meta.url)), log: () => {} });
const run = async (mode, changes = [{ kind: 'style', property: 'color', value: 'red' }]) => {
  process.env.FAKE_CLAUDE = mode;
  const { id } = r.push({ url: 'x', viewport: {}, changes, context: [] });
  while (r.isRunning()) await new Promise((res) => setTimeout(res, 50));
  return id;
};
const css = () => readFileSync(join(root, 'src/app.css'), 'utf8');

// 1. A good pass, then a failure that changed nothing: the good pass can still be undone.
const good = await run('edit');
const img = [{ kind: 'style', property: 'background-image', value: 'url(/@edit-mode/assets/0123456789ab.png)' }];
const bad = await run('fail', img);
let st = r.status();
ok('a failed pass that changed nothing is reported', st.failed?.id === bad && /Ran out/.test(st.failed.error), JSON.stringify(st.failed));
ok('…and the previous pass can still be undone', st.last?.id === good && st.last.undoable);
ok('…and the image it copied into the project is gone', !existsSync(join(root, 'public/images/0123456789ab.png')));
r.undo();
ok('undoing the earlier pass restores the file', css() === css0, JSON.stringify(css()));

// 2. A failure after changing a file: it can be undone.
const half = await run('fail-edit');
st = r.status();
ok('a pass that stopped partway is the last one', st.last?.id === half && st.last.ok === false && st.last.files?.includes('src/app.css'));
ok('…and it can be undone', st.last.undoable === true);
const u = r.undo();
ok('undo puts the half-changed file back', css() === css0 && u.restored?.includes('src/app.css'), JSON.stringify(u.restored));
ok('…and nothing is left to undo', r.status().last.undoable === false);
rmSync(root, { recursive: true, force: true });

// 3. On the page: the message says what changed and offers Undo.
const PAGE = process.env.URL || 'http://localhost:5390';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: process.env.OUT ? 2 : 1 });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
let mode = 'half'; let polls = 9; // idle on load
await p.route('**/@edit-mode/push', (rt) => rt.fulfill({ json: { id: 'batch-x' } }));
await p.route('**/@edit-mode/status', (rt) => {
  polls++;
  const running = polls < 2 ? 'batch-x' : null;
  const last = mode === 'half' ? { id: 'batch-x', ok: false, error: 'Ran out of turns.', files: ['src/App.jsx', 'src/app.css'], undoable: true }
    : { id: 'batch-old', ok: true, files: ['src/App.jsx'], undoable: true };
  rt.fulfill({ json: { running, last, ...(mode === 'nothing' ? { failed: { id: 'batch-x', ok: false, error: 'Ran out of turns.', files: [] } } : {}), conventions: true } });
});
await p.goto(PAGE); await p.waitForFunction(() => window.__editMode);
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await p.waitForTimeout(400);
const toastText = () => p.locator('edit-mode-root .toast').innerText().catch(() => '');
async function pushOnce() {
  polls = 0;
  await p.evaluate(() => { const E = window.__editMode; const el = document.querySelector('.hero-title') || document.querySelector('h1'); E.changes.set(el, 'one', 'color', 'rgb(255, 0, 0)'); });
  await p.locator('edit-mode-root .pill button.act', { hasText: 'Push' }).click();
  await p.locator('edit-mode-root .dialog .pbtn.primary').click(); await p.waitForTimeout(3500);
}
await pushOnce();
let t = await toastText();
if (process.env.OUT) await p.locator('edit-mode-root .toast').screenshot({ path: process.env.OUT + '/failpush.png' });
ok('stopped partway: the message says 2 files changed', /stopped partway/.test(t) && /2 files/.test(t), t.replace(/\n/g, ' | '));
ok('…with an Undo button that opens the Undo dialog', await p.locator('edit-mode-root .toast .pbtn').isVisible() &&
  (await p.locator('edit-mode-root .toast .pbtn').click(), await p.waitForTimeout(200), /Undo previous/.test(await p.locator('edit-mode-root .dialog').innerText().catch(() => ''))));
ok('…and the edits are still on the page', await p.evaluate(() => window.__editMode.changes.count) === 1);
await p.keyboard.press('Escape');
mode = 'nothing';
await p.evaluate(() => window.__editMode.changes.undo?.());
await pushOnce();
t = await toastText();
ok('changed nothing: the message says so, no Undo', /Nothing in your code changed/.test(t) && !(await p.locator('edit-mode-root .toast .pbtn').count()), t.replace(/\n/g, ' | '));
ok('no page errors', !errors.length, errors.join('; '));
await b.close();
