// The helper (bin/edit-mode.js): Edit Mode in front of any React dev server, nothing
// added to the project. It starts its own helper (with the fake `claude`) in front of
//   APP=next  a Next.js app (App Router + a Pages Router page): DEV=<its port>, COPY=<its folder>
//   APP=vite  the sample app WITHOUT the Vite plugin:            DEV=<its port>, COPY=<its folder>
// and checks: labels from React (same as the plugin's), editing and Push (fake Claude),
// hot reloads held while editing (released by one reload), the canvas comparison,
// the app still working through the helper. Restores the files it edits.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const { APP, DEV, COPY } = process.env;
if (!APP || !DEV || !COPY) throw new Error('Set APP=next|vite, DEV=<dev server port>, COPY=<app folder>');
if (!COPY.includes('/scratchpad/')) throw new Error('COPY must be a scratchpad copy: this deletes its .editmode and edits its source');
const HELPER = +DEV + 100;
const cfg = APP === 'next'
  ? { file: 'app/page.js', title: '.title', titleSrc: 'app/page.js:8:7', from: 'Server-rendered title', expect: { '.title': 'app/page.js:8:7', '.body strong': 'app/page.js:9:39', '.item .badge': 'app/page.js:12:54', '.counter-btn': 'components/Counter.js:9:7', '.page': 'app/page.js:7:5' } }
  : { file: 'src/components/Hero.jsx', title: '.hero-title', titleSrc: 'src/components/Hero.jsx:5:7', from: 'Climb something new this weekend', expect: { '.hero-title': 'src/components/Hero.jsx:5:7', '.card-title': 'src/components/Card.jsx:5:7', '.card-meta .badge': 'src/components/Card.jsx:7:9', '.btn': 'src/components/Hero.jsx:7:7' } };

let fails = 0;
const results = [];
const check = (name, ok, detail = '') => { if (!ok) fails++; results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const file = `${COPY}/${cfg.file}`;
const orig = fs.readFileSync(file, 'utf8');
fs.rmSync(`${COPY}/.editmode`, { recursive: true, force: true });
const helper = spawn(process.execPath, [fileURLToPath(new URL('../bin/edit-mode.js', import.meta.url)), DEV, '--port', String(HELPER)], {
  cwd: COPY, env: { ...process.env, EDIT_MODE_CLAUDE: fileURLToPath(new URL('./fake-claude.mjs', import.meta.url)) }, stdio: ['ignore', 'pipe', 'pipe'],
});
let helperOut = '';
helper.stdout.on('data', (d) => (helperOut += d)); helper.stderr.on('data', (d) => (helperOut += d));
for (let i = 0; i < 50 && !helperOut.includes('ready'); i++) await new Promise((r) => setTimeout(r, 100));
const b = await chromium.launch({ channel: 'chrome' });
try {
  check('the helper starts and says where to open', helperOut.includes(`http://localhost:${HELPER}`), helperOut.trim().split('\n')[0]);
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  let loads = 0; p.on('load', () => loads++);
  const url = `http://localhost:${HELPER}`;
  await p.goto(url); await p.waitForSelector(cfg.title); await p.waitForTimeout(2500);
  const R = (f, a) => p.evaluate(f, a);
  const wait = (ms = 80) => p.waitForTimeout(ms);
  const key = async (k) => { await p.keyboard.press(k); await wait(80); };
  const S = (src) => R((src) => new Function('root', `return (${src})(root)`)(document.querySelector('edit-mode-root').shadowRoot), src);

  // ---------- Labels from React ----------
  check('Edit Mode is added to the page (nothing in the project)', await R(() => !!document.querySelector('edit-mode-root') && window.__EDIT_MODE__?.proxy === true));
  const got = await R((sels) => Object.fromEntries(sels.map((s) => [s, document.querySelector(s)?.getAttribute('data-src') ?? null])), Object.keys(cfg.expect));
  check('every element is labelled with its file:line:col, from React itself', JSON.stringify(got) === JSON.stringify(cfg.expect), JSON.stringify(got));
  const repeated = await R((s) => [...document.querySelectorAll(s)].map((e) => e.getAttribute('data-src')), APP === 'next' ? '.item' : '.card-title');
  check('…repeated items share their line (so "All like this" works)', repeated.length > 1 && new Set(repeated).size === 1, JSON.stringify(repeated));
  if (APP === 'next') {
    await p.click('.counter-btn');
    check('the app still works through the helper (a client component’s state)', (await p.$eval('.counter-btn', (e) => e.textContent)) === 'Clicked 1');
  }

  // ---------- Editing and Push ----------
  await key('Alt+KeyE'); await wait(800);
  check('⌥E turns Edit Mode on', await R(() => window.__editMode.state.on));
  await R((q) => window.__editMode.select(document.querySelector(q)), cfg.title); await wait(120);
  await key('Enter'); await key('Meta+a'); await p.keyboard.type('Edited title'); await key('Escape'); await wait(150);
  const list = await R(() => window.__editMode.changes.list());
  check('a text edit goes to Push with its source', list.length === 1 && list[0].kind === 'text' && list[0].source === cfg.titleSrc && list[0].to === 'Edited title', JSON.stringify(list));
  await key('Meta+z');

  // ---------- The canvas ----------
  await key('Escape'); await key('Shift+Digit1'); await wait(300); // the whole page in view (Duplicate page sits beside its right edge)
  const dup = await S(`(root) => { const r = root.querySelector('.dup-page').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }`);
  await p.mouse.move(...dup); await wait(100); await p.mouse.click(...dup); await wait(800); await key('Escape');
  let d = await R(() => window.__editMode.compareCanvas().flatMap((r) => r.changes));
  check('Duplicate page, untouched: nothing to push', await R(() => !!document.querySelector('[data-em-canvas] [data-em-from]')) && d.length === 0, JSON.stringify(d.map((c) => `${c.kind} ${c.element} ${c.property ?? ''}`)));
  await R((q) => window.__editMode.select(document.querySelector(`[data-em-canvas] ${q}`)), cfg.title); await wait(100);
  await key('Enter'); await key('Meta+a'); await p.keyboard.type('Canvas title'); await key('Escape'); await wait(150);
  d = await R(() => window.__editMode.compareCanvas().flatMap((r) => r.changes));
  check('…a text change on the copy points at the original’s source', d.length === 1 && d[0].source === cfg.titleSrc && d[0].to === 'Canvas title', JSON.stringify(d));
  await wait(700); await p.reload(); await p.waitForSelector(cfg.title); await wait(2500);
  d = await R(() => window.__editMode.compareCanvas().flatMap((r) => r.changes));
  const links = await R(() => ({ from: document.querySelectorAll('[data-em-canvas] [data-em-from]').length, was: document.querySelectorAll('[data-em-canvas] [data-em-from-was]').length, labels: document.querySelectorAll('#root [data-src], body > main [data-src], [data-src]').length }));
  // (Next: the copy also keeps "Clicked 1" from before the reload, a real difference from the page's "Clicked 0".)
  check('…and after a reload (labels come back before the copy is compared)', d.some((c) => c.source === cfg.titleSrc && c.to === 'Canvas title') && d.every((c) => c.source === cfg.titleSrc || /Clicked/.test(c.to)) && links.was === 0, JSON.stringify([d.map((c) => `${c.kind} ${c.source}`), links]));
  await R(() => { for (const n of [...document.querySelector('[data-em-canvas]').children]) n.remove(); }); await wait(700);

  // ---------- Hot reloads held while editing ----------
  const before = loads;
  const text = () => p.$eval(cfg.title, (e) => e.textContent);
  fs.writeFileSync(file, orig.replace(cfg.from, 'Saved while editing'));
  await wait(3500);
  check('a code change while editing doesn’t reach the page', (await text()) === cfg.from && loads === before, `${await text()} (reloads ${loads - before})`);
  await key('Alt+KeyE'); // off: the held change arrives as one reload
  for (let i = 0; i < 40 && (await text().catch(() => '')) !== 'Saved while editing'; i++) await wait(150);
  check('…turning Edit Mode off brings it in (one reload)', (await text()) === 'Saved while editing' && loads - before === 1, `${await text()} (reloads ${loads - before})`);
  fs.writeFileSync(file, orig);
  for (let i = 0; i < 40 && (await text().catch(() => '')) !== cfg.from; i++) await wait(150);
  check('with Edit Mode off, hot reload works as usual', (await text()) === cfg.from, await text());

  // ---------- Push (the fake Claude) ----------
  await wait(1500); // the labels of the reloaded page
  await key('Alt+KeyE'); await wait(800);
  await R((q) => window.__editMode.select(document.querySelector(q)), cfg.title); await wait(100);
  await key('Enter'); await key('Meta+a'); await p.keyboard.type('Pushed title'); await key('Escape'); await wait(400);
  const pushBtn = await S(`(root) => { const b = [...root.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Push') && !x.disabled); if (!b) return null; const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }`);
  if (pushBtn) { await p.mouse.click(...pushBtn); await wait(400); }
  const proceed = await S(`(root) => { const b = root.querySelector('.dialog .pbtn.primary'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }`);
  if (proceed) await p.mouse.click(...proceed);
  let state = null;
  for (let i = 0; i < 60 && !state?.last?.ok; i++) { await wait(250); try { state = JSON.parse(fs.readFileSync(`${COPY}/.editmode/state.json`, 'utf8')); } catch {} }
  const batch = state?.last?.id && JSON.parse(fs.readFileSync(`${COPY}/.editmode/${state.last.id}/changes.json`, 'utf8'));
  check('Push hands Claude the change with its source (fake Claude here)', !!batch && JSON.stringify(batch).includes(cfg.titleSrc) && JSON.stringify(batch).includes('Pushed title'), JSON.stringify(state?.last ?? helperOut.slice(-300)));
  check('no page errors', !errors.length, errors.join(' | '));
} finally {
  fs.writeFileSync(file, orig);
  helper.kill();
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
  await b.close();
}
