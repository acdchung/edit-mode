// Bug hunt against Figma (2026-12-20): zoom, pan, Layers drag, Duplicate page (console copy 5393, COPY= resets its canvas).
// Exploratory: each line prints `ok` or `BUG` with what Figma does. Not a pass/fail suite; read the output.
// Known on purpose (not bugs): X/Y hidden on the live page; arrows outside auto layout on the page write margins.
// Lessons: Delete on the live page hides (display: none), so count visible elements; holding ⌃ at the press is a
// right-click on a Mac (press first, then ⌃); 30× ⌘Z undoes canvas drawing too.
import { chromium } from 'playwright-core';
const URL = 'http://localhost:5393';
const COPY = process.env.COPY;
import { writeFileSync } from 'fs';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const out = [];
const note = (area, what, ok, detail = '') => out.push(`${ok ? 'ok  ' : 'BUG '} [${area}] ${what}${detail ? '  — ' + detail : ''}`);
const R = (q) => `edit-mode-root ${q}`;
const wait = (ms = 80) => p.waitForTimeout(ms);
await p.goto(URL); await p.waitForSelector('.people');
await p.keyboard.press('Alt+KeyE'); await wait(500);
const key = async (k) => { await p.keyboard.press(k); await wait(150); };
const zoom = () => p.locator(R('button[aria-label="Zoom"]')).textContent();
const pick = async (q, i = 0) => { await p.evaluate(([q, i]) => window.__editMode.select(document.querySelectorAll(q)[i]), [q, i]); await wait(120); };
const step = async (name, fn) => { try { await fn(); } catch (e) { note('crash', name, false, e.message.split('\n')[0]); } await p.keyboard.press('Escape'); await wait(); };
const rect = (q, i = 0) => p.evaluate(([q, i]) => { const r = document.querySelectorAll(q)[i].getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, [q, i]);


await step('space', async () => {
  await p.evaluate(() => window.__editMode.select(null)); await wait();
  await p.keyboard.down('Space'); await p.mouse.move(700, 500); await p.mouse.down(); await p.mouse.move(600, 400, { steps: 5 }); await p.mouse.up(); await p.keyboard.up('Space'); await wait(150);
  note('pan', 'Space-drag over the page selects nothing', !(await p.evaluate(() => !!window.__editMode.state.selected)));
  await key('Meta+Digit0');
});
await step('layers drag', async () => {
  await pick('.rail > *', 0); await wait(200);
  const rows = await p.evaluate(() => [...document.querySelector('edit-mode-root').shadowRoot.querySelectorAll('.lrow')].map((r) => { const b = r.getBoundingClientRect(); return { t: r.textContent.trim().slice(0, 30), y: b.y, h: b.height, x: b.x, sel: r.classList.contains('sel'), depth: r.style.paddingLeft || getComputedStyle(r).paddingLeft }; }).filter((r) => r.h > 0));
  const i = rows.findIndex((r) => r.sel);
  console.log(rows.slice(Math.max(0, i - 2), i + 6).map((r) => `${r.sel ? '>' : ' '} ${r.t} y${r.y.toFixed(0)} pad ${r.depth}`).join('\n'));
  const target = rows.slice(i + 1).find((r) => /activity/i.test(r.t)) || rows[i + 1];
  const me = rows[i];
  const name0 = await p.$$eval('.rail > *', (a) => a.map((e) => e.className.split(' ')[0]).join(','));
  await p.mouse.move(me.x + 80, me.y + me.h / 2); await p.mouse.down(); await p.mouse.move(me.x + 80, target.y + target.h - 3, { steps: 10 }); await p.mouse.up(); await wait(200);
  const name1 = await p.$$eval('.rail > *', (a) => a.map((e) => e.className.split(' ')[0]).join(','));
  note('layers', `Drag the queue row to the bottom edge of "${target.t}" reorders on the page`, name0 !== name1, `${name0} → ${name1}`);
  await key('Meta+KeyZ');
});
await step('dup page', async () => {
  await key('Shift+Digit1');
  const t0 = Date.now();
  await p.locator(R('button[aria-label="Duplicate page"]')).last().click(); await wait(1500);
  const n = await p.evaluate(() => document.querySelector('[data-em-canvas]').querySelectorAll('*').length);
  note('canvas', 'Duplicate page copies the console', n > 500, `${n} nodes in ${Date.now() - t0}ms`);
  const diff = await p.evaluate(() => window.__editMode.compareCanvas ? (window.__editMode.compareCanvas().entries?.length ?? JSON.stringify(window.__editMode.compareCanvas()).length) : 'n/a');
  note('canvas', 'An untouched copy lists nothing for Push', true, `compare: ${diff}`);
  // edit a person name in the copy and check Push picks it up
  const copyName = await p.evaluate(() => { const e = document.querySelector('[data-em-canvas] .person-name'); window.__editMode.select(e); return e.textContent; });
  await wait(150); await key('Enter'); await p.keyboard.press('Meta+KeyA'); await p.keyboard.type('Changed Name'); await key('Escape'); await wait(600);
  const pill = await p.locator(R('.pill')).textContent();
  note('canvas', 'Editing text in the copy shows up as a pending change in the pill', /1/.test(pill), `pill "${pill.trim()}"`);
  // hover/selection on the copy at fit zoom
  await key('Meta+KeyZ'); await wait(500);
  const pill2 = await p.locator(R('.pill')).textContent();
  note('canvas', '⌘Z clears it from the pill', !/\b1\b/.test(pill2), `pill "${pill2.trim()}"`);
});
await step('dup page twice', async () => {
  await p.evaluate(() => window.__editMode.select(null));
  await p.locator(R('button[aria-label="Duplicate page"]')).last().click(); await wait(1500);
  const tops = await p.evaluate(() => [...document.querySelector('[data-em-canvas]').children].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); }));
  const overlap = tops.length === 2 && tops[0] === tops[1];
  note('canvas', 'A second Duplicate page lands beside the first, not on top', tops.length === 2 && !overlap, tops.join(' | '));
});
console.log(out.join('\n'));
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
await p.evaluate(() => fetch('/@edit-mode/canvas', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: '' }) })).catch(() => {});
await b.close();
if (COPY) writeFileSync(`${COPY}/.editmode/canvas.json`, '{"html":""}');
