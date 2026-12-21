// The right-click menu, and groups made by code (2026-12-20).
// Menu: right-click selects (at the current level) and opens Figma's menu; what can't
// apply is greyed out with its reason; items do what their shortcuts do.
// Groups: a box that paints nothing, holding only freely placed things (a table-sized
// seat wrapper around a seat card and its invisible click button), is framed around what
// it holds, and a click on its empty area goes to what's under it.
// Runs on the sample copy (5390). COPY=<sample copy dir>; SHOT=<png> saves the menu.
import { chromium } from 'playwright-core';
import { rmSync, writeFileSync } from 'node:fs';
if (!process.env.COPY) throw new Error('Set COPY to the sample copy folder');
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
rmSync(`${process.env.COPY}/.editmode/canvas.json`, { force: true });
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1470, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const R = (f, a) => p.evaluate(f, a);
await p.goto('http://localhost:5390'); await p.waitForSelector('.hero');
// A seat like the Practice table's: a wrapper as big as the hero, holding a card and its invisible button.
await R(() => {
  const hero = document.querySelector('.hero'); hero.style.position = 'relative';
  const w = document.createElement('div'); w.className = 'seatwrap'; w.style.cssText = 'position: absolute; inset: 0; pointer-events: none';
  w.innerHTML = '<div class="seatcard" style="position: absolute; left: 30px; top: 20px; width: 120px; height: 44px; background: #333; border-radius: 12px"></div>' +
    '<button class="seatbtn" style="position: absolute; left: 30px; top: 20px; width: 120px; height: 44px; background: transparent; border: 0; pointer-events: auto"></button>';
  hero.append(w);
});
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(600);
const S = (q) => `edit-mode-root ${q}`;
const menuOpen = () => R(() => !document.querySelector('edit-mode-root').shadowRoot.querySelector('.cmenu').hidden);
const item = (id) => R((id) => { const b = document.querySelector('edit-mode-root').shadowRoot.querySelector(`.cmenu [data-c="${id}"]`); return b ? { label: b.querySelector('.cl > span').textContent, off: b.disabled, why: b.querySelector('.pop-why')?.textContent || '' } : null; }, id);
const click = async (id) => { await p.locator(S(`.cmenu [data-c="${id}"]`)).click(); await p.waitForTimeout(200); };
const center = (q) => R((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, q);
const sel = () => R(() => { const s = window.__editMode.state.selected; return s ? (s.className || s.tagName) : null; });

// --- The menu on the live page.
const start = await html();
await R(() => window.__editMode.select(document.querySelector('.cta-primary')));
await p.mouse.click(...(await center('.cta-primary')), { button: 'right' }); await p.waitForTimeout(200);
check('right-click opens the menu', await menuOpen());
check('…on what was selected', /cta-primary/.test(await sel()), await sel());
const ung = await item('ungroup');
check('Ungroup on the live page: greyed out, with its reason', ung.off && /Wrappers from the code/.test(ung.why), JSON.stringify(ung));
check('Copy, Delete, Group and Hide are there', !(await item('copy')).off && !(await item('del')).off && !(await item('group')).off && (await item('hide')).label === 'Hide');
if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
await click('hide');
check('Hide hides it, and closes the menu', await p.$eval('.cta-primary', (e) => getComputedStyle(e).display === 'none') && !(await menuOpen()));
await p.keyboard.press('Meta+z'); await p.waitForTimeout(150);
check('one ⌘Z brings it back', (await html()) === start);
await p.mouse.click(...(await center('.hero-title')), { button: 'right' }); await p.waitForTimeout(200);
check('right-click on something else selects it first', !/cta-primary/.test(await sel()), await sel());
await p.keyboard.press('Escape'); await p.waitForTimeout(100);
check('Esc closes the menu', !(await menuOpen()));
await R(() => window.__editMode.select(null));
await p.mouse.click(1440, 880, { button: 'right' }); await p.waitForTimeout(200);
const cp = await item('copy');
check('on empty canvas: actions greyed out, "Select a layer first"', await menuOpen() && cp.off && /Select a layer/.test(cp.why), JSON.stringify(cp));
await p.mouse.click(1440, 880); await p.waitForTimeout(100);
check('a click elsewhere closes it', !(await menuOpen()));

// --- A group made by code.
await R(() => window.__editMode.select(document.querySelector('.seatwrap'))); await p.waitForTimeout(150);
const fit = await R(() => {
  const f = document.querySelector('edit-mode-root').shadowRoot.querySelector('.frame:not(.passive)').getBoundingClientRect();
  const c = document.querySelector('.seatcard').getBoundingClientRect(), w = document.querySelector('.seatwrap').getBoundingClientRect();
  const near = (a, b) => Math.abs(a - b) < 1.5;
  return { ok: near(f.left, c.left) && near(f.top, c.top) && near(f.width, c.width) && near(f.height, c.height), frame: [f.width, f.height].map(Math.round), card: [c.width, c.height].map(Math.round), wrap: [w.width, w.height].map(Math.round) };
});
check('a code group is framed around what it holds, not its own box', fit.ok, JSON.stringify(fit));
const label = await R(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.frame:not(.passive) .size').textContent);
check('…its size label too', label === '120 × 44', label);
await R(() => window.__editMode.select(null));
const empty = await R(() => { const r = document.querySelector('.hero').getBoundingClientRect(); return [r.right - 40, r.bottom - 20]; });
await p.keyboard.down('Meta'); await p.mouse.click(...empty); await p.keyboard.up('Meta'); await p.waitForTimeout(150);
check('a click on its empty area goes to what\'s under it', !/seat/.test(await sel() || ''), await sel());
await R(() => window.__editMode.select(null));
await p.keyboard.down('Meta'); await p.mouse.click(...(await center('.seatcard'))); await p.keyboard.up('Meta'); await p.waitForTimeout(150);
check('a click on what it holds still picks that', /seat(card|btn)/.test(await sel() || ''), await sel());

// --- Ungroup and Remove auto layout on a canvas copy.
await R(() => window.__editMode.select(null));
await p.keyboard.press('Shift+Digit1'); await p.waitForTimeout(300);
const btn = await R(() => { const x = document.querySelector('edit-mode-root').shadowRoot.querySelector('.dup-page').getBoundingClientRect(); return [x.x + x.width / 2, x.y + x.height / 2]; });
await p.mouse.move(...btn); await p.mouse.click(...btn); await p.waitForTimeout(800);
await p.keyboard.press('Shift+Digit1'); await p.waitForTimeout(300); // fit: the copy in view
const target = await R(() => { const c = document.querySelector('[data-em-canvas] .hero'); c.dataset.t = 'w'; return !!c; });
await R(() => window.__editMode.select(document.querySelector('[data-t="w"]'))); await p.waitForTimeout(100);
await p.mouse.click(...(await center('[data-t="w"] .hero-title')), { button: 'right' }); await p.waitForTimeout(200);
const u2 = await item('ungroup');
check('Ungroup on the canvas: on', target && !u2.off, JSON.stringify(u2));
const kids = await R(() => document.querySelector('[data-t="w"]').children.length);
await click('ungroup');
const after = await R(() => ({ gone: !document.querySelector('[data-t="w"]'), title: !!document.querySelector('[data-em-canvas] .hero-title') }));
check('…it ungroups (the wrapper goes, what it held stays)', kids > 0 && after.gone && after.title, JSON.stringify(after));
await p.keyboard.press('Meta+z'); await p.waitForTimeout(200);
check('…one ⌘Z puts it back', await R(() => !!document.querySelector('[data-t="w"]')));
const flexCopy = await R(() => { const f = [...document.querySelectorAll('[data-em-canvas] [data-em-from] *')].find((n) => getComputedStyle(n).display === 'flex' && n.children.length > 1); if (f) f.dataset.t = 'f'; return !!f; });
await R(() => window.__editMode.select(document.querySelector('[data-t="f"]'))); await p.waitForTimeout(100);
await p.mouse.click(...(await center('[data-t="f"]')), { button: 'right' }); await p.waitForTimeout(200);
const al = await item('unal');
check('a flex layer offers Remove auto layout', flexCopy && al && !al.off, JSON.stringify(al));
if (al) await click('unal');
check('…which removes it', await R(() => getComputedStyle(document.querySelector('[data-t="f"]')).display !== 'flex'));
check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
writeFileSync(`${process.env.COPY}/.editmode/canvas.json`, '{"html":""}');
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
