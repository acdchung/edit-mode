// Push lists only what you changed on a canvas copy (2026-12-21, UX audit on a real app):
// what the page does differently on its own (positions the app sets in code, live text, another
// state with other pieces, a new order) isn't listed; your edits are, after a reload too; a copy
// opened on another screen keeps its links and is left unticked. Sample copy (5390):
// COPY=<sample copy dir> (resets its canvas, leaves it empty).
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
if (!process.env.COPY) throw new Error('Set COPY to the sample copy folder');
const COPY = process.env.COPY;
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
writeFileSync(`${COPY}/.editmode/canvas.json`, '{"html":""}');
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const R = (f, a) => p.evaluate(f, a);
const wait = (ms = 100) => p.waitForTimeout(ms);
const rows = () => R(() => window.__editMode.compareCanvas().flatMap((r) => r.changes.map((c) => `${c.kind} ${c.property || ''} ${c.element}`.trim())));
const copyOf = (sel, i = 0) => `document.querySelectorAll('[data-em-canvas] ${sel}')[${i}]`;
const onCopy = (code) => R(new Function(`const E = window.__editMode; ${code}`));

await p.goto('http://localhost:5390'); await p.waitForSelector('.card');
// The app sets a style in code (React's style prop), as a measured layout would.
await R(() => { document.querySelector('.hero-title').style.transform = 'translateX(0px)'; });
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await wait(600);
await R(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.dup-page').click()); await wait(800);
check('Duplicate page: nothing listed', (await rows()).length === 0, (await rows()).join(' | '));
check('…the copy remembers how it started (ids, children, text)', await R(() => {
  const c = document.querySelector('[data-em-canvas] .card-grid');
  return !!c?.dataset.emN && /:article\.card/.test(c.dataset.emKids || '') && document.querySelector('[data-em-canvas] .card-title')?.dataset.emText0?.length > 0;
}));

// The page changes on its own: the app moves a title, live text changes, another state adds a
// card, the list is sorted differently.
await R(() => {
  document.querySelector('.hero-title').style.transform = 'translateX(40px)';
  document.querySelector('.card-title').firstChild.nodeValue = 'Live data changed';
  const grid = document.querySelector('.card-grid');
  grid.append(grid.children[0].cloneNode(true)); // a fourth card the copy never had
  grid.prepend(grid.children[2]); // sorted differently
});
await wait(100);
check('the page changing on its own lists nothing', (await rows()).length === 0, (await rows()).join(' | '));

// Your edits on the copy.
await p.reload(); await p.waitForFunction(() => window.__editMode?.state.on); await wait(900);
await onCopy(`
  E.changes.set(${copyOf('.hero-title')}, 'one', 'color', 'rgb(255, 0, 0)');
  const t = ${copyOf('.card-title', 1)}; E.changes.beginText(t); t.firstChild.nodeValue = 'Renamed route'; E.changes.endText('one');
  E.changes.remove(${copyOf('.card', 2)}, 'one');
  E.changes.move(${copyOf('.signup')}, 'one', 0);`);
await wait(100);
let r = await rows();
check('your style edit is listed', r.some((x) => /^style color .*hero-title/.test(x)), r.join(' | '));
check('your text edit is listed', r.some((x) => /^text .*card-title/.test(x)));
check('your delete is listed, once', r.filter((x) => /^delete .*card/.test(x)).length === 1);
check('your move is listed', r.some((x) => /^move .*signup/.test(x)));
check('nothing else is listed (the app\'s translateX isn\'t yours)', r.length === 4, `${r.length}: ${r.join(' | ')}`);
await wait(600); // the canvas saves
await p.reload(); await p.waitForFunction(() => window.__editMode?.state.on); await wait(900);
const r2 = await rows();
check('after a reload: the same four', r2.length === 4 && r2.every((x) => r.includes(x)), r2.join(' | '));
// The page changes on its own again: still only your four.
await R(() => { const g = document.querySelector('.card-grid'); g.append(g.children[0].cloneNode(true)); document.querySelector('.hero-title').style.transform = 'translateX(80px)'; });
check('…and with the page changing on its own, still only your four', (await rows()).length === 4, (await rows()).join(' | '));

// Undo puts the copy back: nothing listed.
await p.reload(); await p.waitForFunction(() => window.__editMode?.state.on); await wait(900);
await onCopy(`for (let i = 0; i < 4; i++) E.changes.undo();`);
await onCopy(`for (const n of document.querySelectorAll('[data-em-canvas] *')) for (const a of ['color']) n.style.getPropertyPriority(a) === 'important' && n.style.removeProperty(a);`);

// A copy opened on another screen: links kept, unticked in Push.
await R(() => document.querySelector('[data-em-canvas]').replaceChildren()); await wait(700); // saved empty
await p.reload(); await p.waitForFunction(() => window.__editMode?.state.on); await wait(600);
check('(the canvas is empty again)', await R(() => !document.querySelector('[data-em-canvas]').children.length));
await R(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.dup-page').click()); await wait(800);
await onCopy(`E.changes.set(${copyOf('.hero-title')}, 'one', 'color', 'rgb(255, 0, 0)');`);
const links = () => R(() => [...document.querySelectorAll('[data-em-canvas] [data-em-from]')].map((n) => n.dataset.emFrom).join());
const before = await links();
// "Another screen": the app swaps the cards and the signup for other pieces from other lines.
await R(() => {
  for (const c of [...document.querySelectorAll('.routes *, .signup, .signup *')].filter((n) => !n.closest('[data-em-canvas]'))) { c.className = 'other-screen'; c.setAttribute('data-src', 'src/Other.jsx:9:9'); }
});
const res = await R(() => window.__editMode.compareCanvas().map((r) => ({ stale: r.stale, n: r.changes.length })));
check('another screen: the copy keeps its links', (await links()) === before);
check('…and is marked as made on another screen', res[0]?.stale === true, JSON.stringify(res));
await p.keyboard.press('Meta+Enter'); await wait(400);
const dlg = await R(() => { const d = document.querySelector('edit-mode-root').shadowRoot.querySelector('.dialog'); const box = d?.querySelector('.copyrow input'); return { text: d?.textContent || '', ticked: box?.checked }; });
check('…left unticked in Push, with the reason', dlg.ticked === false && /Made on another screen/.test(dlg.text), JSON.stringify(dlg).slice(0, 160));
await p.keyboard.press('Escape');

check('no page errors', !errors.length, errors.join('; '));
writeFileSync(`${COPY}/.editmode/canvas.json`, '{"html":""}');
await b.close();
console.log(fails ? `${fails} failed` : 'all passed');
