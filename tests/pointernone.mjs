// Layers with `pointer-events: none` can be picked (2026-12-20): a game table's labels
// and seat wrappers were `pointer-events-none`, so double-click couldn't go into them
// and ⌘-click went past them. Runs on the sample copy (5390).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.hero-title');
await p.evaluate(() => { const s = document.createElement('style'); s.textContent = '.hero-title, .hero-title * { pointer-events: none }'; document.head.append(s); });
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(250);
await p.keyboard.press('Shift+Digit0'); await p.waitForTimeout(200);
const at = await p.evaluate(() => { const r = document.querySelector('.hero-title').getBoundingClientRect(); return [r.x + Math.min(40, r.width / 2), r.y + r.height / 2]; });
const selected = () => p.evaluate(() => { const s = window.__editMode.state.selected; return s ? (s.className || s.tagName) : null; });
const isTitle = () => p.evaluate(() => window.__editMode.state.selected === document.querySelector('.hero-title'));

await p.keyboard.down('Meta'); await p.mouse.click(...at); await p.keyboard.up('Meta'); await p.waitForTimeout(150);
check('⌘-click picks a pointer-events: none layer', await isTitle(), await selected());
await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(100);
await p.evaluate(() => window.__editMode.select(null));
await p.mouse.click(...at); await p.waitForTimeout(150);
const path = [await selected()];
for (let i = 0; i < 6 && !(await isTitle()); i++) { await p.mouse.dblclick(...at); await p.waitForTimeout(200); path.push(await selected()); }
check('click, then double-click goes in until it reaches it', await isTitle(), path.join(' → '));
await p.evaluate(() => window.__editMode.select(null)); await p.waitForTimeout(100);
const during = await p.$eval('.hero-title', (e) => getComputedStyle(e).pointerEvents);
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(300);
const after = await p.$eval('.hero-title', (e) => getComputedStyle(e).pointerEvents);
check('the page keeps its own pointer-events once Edit Mode is off', during === 'auto' && after === 'none', `${during} → ${after}`);
check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
