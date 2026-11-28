// A REAL Push and Undo through the helper (a real Claude run: ask the user first).
//   DEV=<dev port> COPY=<scratchpad copy> SEL=<a plain text element> [URLPATH=/old] node helperpush.mjs
// Changes the element's words and colour, pushes, checks the page with Edit Mode off and
// the code, then Undoes and checks every file is back exactly.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { DEV, COPY, SEL, URLPATH = '/' } = process.env;
if (!COPY?.includes('/scratchpad/')) throw new Error('COPY must be a scratchpad copy');
const PORT = +DEV + 100, WORDS = 'Pushed by the helper';
const tree = () => { const o = {}; const walk = (d) => { for (const n of fs.readdirSync(d)) { if (/^(node_modules|\..*|next-env\.d\.ts)$/.test(n)) continue; const a = join(d, n); if (fs.statSync(a).isDirectory()) walk(a); else o[a] = fs.readFileSync(a, 'utf8'); } }; walk(COPY); return o; };
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); if (!ok) process.exitCode = 1; };
const before = tree();
const helper = spawn(process.execPath, [fileURLToPath(new URL('../bin/edit-mode.js', import.meta.url)), DEV, '--port', String(PORT)], { cwd: COPY });
await new Promise((ok) => helper.stdout.on('data', (d) => /ready/.test(d) && ok()));
const b = await chromium.launch({ channel: 'chrome' });
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
  const url = `http://localhost:${PORT}${URLPATH}`, wait = (ms) => p.waitForTimeout(ms);
  await p.goto(url); await p.waitForSelector(SEL); await wait(3500);
  await p.keyboard.press('Alt+KeyE'); await wait(1500);
  await p.evaluate((q) => window.__editMode.select(document.querySelector(q)), SEL); await wait(200);
  await p.keyboard.press('Enter'); await p.keyboard.press('Meta+a'); await p.keyboard.insertText(WORDS); await p.keyboard.press('Escape'); await wait(200);
  await p.evaluate((q) => { const { changes } = window.__editMode; changes.batch(null, () => changes.set(document.querySelector(q), 'one', 'color', 'rgb(200, 30, 90)')); }, SEL); await wait(500);
  const list = await p.evaluate(() => window.__editMode.changes.list().map((c) => [c.kind, c.source]));
  check('two changes, both with a file', list.length === 2 && list.every((c) => c[1]), JSON.stringify(list));
  if (process.exitCode) throw new Error('not pushing');
  const press = (src) => p.evaluate((src) => { const n = new Function('root', `return ${src}`)(document.querySelector('edit-mode-root').shadowRoot); if (!n) return null; const r = n.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, src).then((xy) => xy && p.mouse.click(...xy));
  const state = () => { try { return JSON.parse(fs.readFileSync(`${COPY}/.editmode/state.json`, 'utf8')).last; } catch { return null; } };
  const was = state()?.id;
  await press(`[...root.querySelectorAll('button.act')].find((x) => x.textContent.startsWith('Push'))`); await wait(500);
  await press(`root.querySelector('.dialog .pbtn.primary')`);
  for (let i = 0; i < 180 && (!state() || state().id === was); i++) await wait(1000);
  check('Claude applied it', state()?.ok && state().id !== was, JSON.stringify({ files: state()?.files, error: state()?.error }));
  await wait(6000); await p.goto(url); await p.waitForSelector(SEL); await wait(3000);
  const shown = await p.$eval(SEL, (e) => [e.textContent, getComputedStyle(e).color]);
  check('the real page shows both (Edit Mode off)', shown[0] === WORDS && shown[1] === 'rgb(200, 30, 90)' && !(await p.evaluate(() => window.__editMode.state.on)), shown.join(' | '));
  const after = tree(), changed = Object.keys(after).filter((f) => after[f] !== before[f]);
  check('no Edit Mode leftovers in the code', changed.length > 0 && changed.every((f) => !/!important|data-em-|data-src=/.test(after[f])), changed.map((f) => f.slice(COPY.length + 1)).join(', '));
  const undo = await p.evaluate(async () => (await fetch('/@edit-mode/undo', { method: 'POST' })).json()); await wait(800);
  const back = tree();
  check('Undo: every file is back exactly', JSON.stringify(Object.entries(back).sort()) === JSON.stringify(Object.entries(before).sort()), JSON.stringify(undo).slice(0, 120));
  check('no page errors', !errs.length, errs.join(' | '));
} finally { helper.kill(); await b.close(); }
