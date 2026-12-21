// Stopping a Push (2026-12-21, UX audit: no way to stop a running Push, and the pill spun forever
// if Edit Mode's helper stopped). Cancel stops Claude: nothing changed is said plainly, a pass that
// had changed files can be undone. A pass the helper stopped in the middle of is settled the next
// time it starts. The server part runs in a temp folder with fake-claude.mjs; the pill and its
// messages are checked on the sample copy (5390) with the server's answers faked.
// Run: node cancelpush.mjs   (URL= for another copy)
import { createRunner } from '../src/runner.js';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
let fails = 0;
const ok = (n, c, d = '') => { if (!c) fails++; console.log((c ? 'PASS' : 'FAIL') + '  ' + n + (d ? '  — ' + d : '')); };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const root = mkdtempSync(join(tmpdir(), 'em-cancel-'));
mkdirSync(join(root, 'src'));
const css0 = ':root { --a: #000; }\n';
writeFileSync(join(root, 'src/app.css'), css0);
const claudePath = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url));
const r = createRunner({ root, claudePath, log: () => {} });
const css = () => readFileSync(join(root, 'src/app.css'), 'utf8');
const start = (runner, mode) => { process.env.FAKE_CLAUDE = mode; return runner.push({ url: 'x', viewport: {}, changes: [{ kind: 'style', property: 'color', value: 'red' }], context: [] }).id; };
const until = async (f, ms = 8000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await sleep(50); };

// 1. Cancel before it changed anything.
let id = start(r, 'slow'); await sleep(600);
ok('while Claude works, status says so', r.status().running === id);
let t0 = Date.now(); r.cancel(); await until(() => !r.isRunning());
ok('Cancel stops it quickly', !r.isRunning() && Date.now() - t0 < 4000, `${Date.now() - t0}ms`);
let st = r.status();
ok('…reported as cancelled, nothing changed', st.failed?.id === id && st.failed.cancelled === true && !st.failed.files.length, JSON.stringify(st.failed));
ok('…and the file is untouched', css() === css0);
let threw = ''; try { r.cancel(); } catch (e) { threw = e.message; }
ok('cancelling with nothing running is refused', /Nothing is running/.test(threw));

// 2. Cancel after it changed a file: undoable.
id = start(r, 'slow-edit'); await sleep(600);
r.cancel(); await until(() => !r.isRunning());
st = r.status();
ok('cancelled partway: the last pass, cancelled, with its file', st.last?.id === id && st.last.cancelled === true && st.last.files?.includes('src/app.css'), JSON.stringify(st.last));
ok('…and it can be undone', st.last.undoable === true);
r.undo();
ok('undo puts the file back', css() === css0);

// 3. Edit Mode stopped mid-pass: the next start settles it.
id = start(r, 'slow-edit'); await sleep(600);
const r2 = createRunner({ root, claudePath, log: () => {} }); // a fresh start, as after restarting the helper
st = r2.status();
ok('a pass left unfinished is settled at the next start', st.running === null && st.last?.id === id && /Edit Mode stopped/.test(st.last.error || ''), JSON.stringify(st.last));
ok('…and what it changed can be undone', st.last.undoable === true && st.last.files.includes('src/app.css'));
ok('…and it is settled only once', JSON.parse(readFileSync(join(root, '.editmode/state.json'), 'utf8')).pending === undefined);
r.cancel(); await until(() => !r.isRunning()); // the old process's Claude, stopped
rmSync(root, { recursive: true, force: true });

// 4. On the page.
const PAGE = process.env.URL || 'http://localhost:5390';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', deviceScaleFactor: process.env.OUT ? 2 : 1 });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
let server = 'idle'; let cancels = 0;
await p.route('**/@edit-mode/push', (rt) => rt.fulfill({ json: { id: 'batch-x' } }));
await p.route('**/@edit-mode/cancel', (rt) => { cancels++; server = 'cancelled'; rt.fulfill({ json: { ok: true } }); });
await p.route('**/@edit-mode/status', (rt) => {
  if (server === 'down') return rt.abort();
  const old = { id: 'batch-old', ok: true, files: ['src/App.jsx'], undoable: true };
  if (server === 'idle') return rt.fulfill({ json: { running: null, last: old, conventions: true } });
  if (server === 'running') return rt.fulfill({ json: { running: 'batch-x', last: old, conventions: true } });
  if (server === 'cancelled') return rt.fulfill({ json: { running: null, last: old, failed: { id: 'batch-x', ok: false, cancelled: true, error: 'You cancelled it.', files: [] }, conventions: true } });
  rt.fulfill({ json: { running: null, last: { id: 'batch-x', ok: false, error: 'Edit Mode stopped while Claude was working.', files: ['src/app.css'], undoable: true }, conventions: true } });
});
await p.goto(PAGE); await p.waitForFunction(() => window.__editMode);
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await p.waitForTimeout(400);
const pill = () => p.locator('edit-mode-root .pill').innerText().catch(() => '');
const toastText = () => p.locator('edit-mode-root .toast').innerText().catch(() => '');
async function pushOnce() {
  await p.evaluate(() => { const E = window.__editMode; const el = document.querySelector('.hero-title') || document.querySelector('h1'); E.changes.set(el, 'one', 'color', 'rgb(255, 0, 0)'); });
  await p.locator('edit-mode-root .pill button.act').click();
  server = 'running';
  await p.locator('edit-mode-root .dialog .pbtn.primary').click(); await p.waitForTimeout(1500);
}
server = 'idle';
await pushOnce();
ok('while Claude works, the pill offers Cancel', /Claude is updating your code/.test(await pill()) && await p.locator('edit-mode-root .pill button.act', { hasText: 'Cancel' }).isVisible(), (await pill()).replace(/\n/g, ' | '));
if (process.env.OUT) await p.locator('edit-mode-root .pill').screenshot({ path: process.env.OUT + '/cancel-pill.png' });
await p.locator('edit-mode-root .pill button.act', { hasText: 'Cancel' }).click();
await p.waitForTimeout(1600);
let tx = await toastText();
ok('Cancel asks the helper once, then says nothing changed', cancels === 1 && /Push cancelled/.test(tx) && /Nothing in your code changed/.test(tx), `${cancels} · ${tx.replace(/\n/g, ' | ')}`);
ok('…the edits are still there, and Push is back', await p.evaluate(() => window.__editMode.changes.count) === 1 && await p.evaluate(() => window.__editMode.state.phase) === 'idle');

server = 'idle';
await pushOnce();
server = 'down';
await p.waitForTimeout(5500);
tx = await toastText();
ok('the helper stops: the pill and a message say so', /Can’t reach Edit Mode/.test(await pill()) && /Start Edit Mode again/.test(tx), `${(await pill()).replace(/\n/g, ' | ')} · ${tx.replace(/\n/g, ' | ')}`);
if (process.env.OUT) await p.locator('edit-mode-root .pill').screenshot({ path: process.env.OUT + '/cancel-lost.png' });
server = 'back';
await p.waitForTimeout(1600);
tx = await toastText();
ok('…back again: how the pass ended, with Undo', /stopped partway/.test(tx) && /Edit Mode stopped/.test(tx) && await p.locator('edit-mode-root .toast .pbtn').isVisible(), tx.replace(/\n/g, ' | '));
ok('no page errors', !errors.length, errors.join('; '));
await b.close();
console.log(fails ? `${fails} failed` : 'all passed');
