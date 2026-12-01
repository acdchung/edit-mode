// The Push dialog's list: up to four rows show whole; five or more fold to exactly four with
// "Show all" (2026-12-01). Push is intercepted: Claude never runs. Sample copy (5390). OUT=<folder> saves images.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
let fails = 0;
const check = (n, ok, d = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
let pushes = 0;
await p.route('**/@edit-mode/push', (r) => { pushes++; r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"test"}' }); });
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const R = (f, a) => p.evaluate(f, a);
await p.goto('http://localhost:5390'); await p.waitForSelector('.card');
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(600);
// Rows with any visible part, and those that are whole, inside the list box.
const look = () => R(() => {
  const d = document.querySelector('edit-mode-root').shadowRoot.querySelector('.dialog'), ul = d.querySelector('.list'), B = ul.getBoundingClientRect(), more = d.querySelector('.more');
  const rows = [...ul.children].map((l) => l.getBoundingClientRect()).filter((r) => r.height);
  const seen = rows.filter((r) => r.top < B.bottom - 0.5 && r.bottom > B.top + 0.5);
  return { total: ul.children.length, seen: seen.length, whole: seen.filter((r) => r.top >= B.top - 0.5 && r.bottom <= B.bottom + 0.5).length,
    below: Math.round(B.bottom - seen.at(-1).bottom), scroll: ul.scrollTop, fits: ul.scrollHeight <= ul.clientHeight, more: more.getClientRects().length ? more.textContent : null, box: d.getBoundingClientRect().toJSON() };
});
const more = async () => { const r = await R(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.dialog .more').getBoundingClientRect().toJSON()); await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(80); };
const props = [['color', 'rgb(200, 0, 100)'], ['font-size', '41px'], ['letter-spacing', '3px'], ['font-weight', '300'], ['text-transform', 'uppercase'], ['opacity', '0.5'], ['font-style', 'italic']];
for (let n = 1; n <= props.length; n++) {
  await R(([k, v]) => window.__editMode.changes.set(document.querySelector('#root .hero-title'), 'one', k, v), props[n - 1]); await p.waitForTimeout(100);
  await p.keyboard.press('Meta+Enter'); await p.waitForTimeout(400);
  let l = await look(); const t = JSON.stringify({ ...l, box: undefined }), want = Math.min(n, 4);
  check(`${n} changes: ${n} rows listed`, l.total === n, t);
  check(`${n}: ${want} rows show, none cut off`, l.seen === want && l.whole === want, t);
  check(`${n}: the space under the last row is the list's 8px`, l.below === 8, t);
  check(`${n}: ${n > 4 ? `"Show all ${n}"` : 'no "Show all"'}`, l.more === (n > 4 ? `Show all ${n}` : null), t);
  if (process.env.OUT && (n === 4 || n === 6)) await p.screenshot({ path: `${process.env.OUT}/push-${n}.png`, clip: { x: l.box.x - 8, y: l.box.y - 8, width: l.box.width + 16, height: l.box.height + 16 } });
  if (n > 4) {
    await more(); l = await look();
    check(`${n}: Show all shows every row, whole`, l.seen === n && l.whole === n && l.more === 'Show less', JSON.stringify(l));
    await more(); l = await look();
    check(`${n}: Show less folds back to four`, l.seen === 4 && l.whole === 4 && l.more === `Show all ${n}`, JSON.stringify(l));
  }
  await p.keyboard.press('Escape'); await p.waitForTimeout(80);
}
check('nothing was pushed', pushes === 0); check('no page errors', !errors.length, errors.join(' | '));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close();
