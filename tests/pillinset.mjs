// The pill's ends match (2026-12-20): the space from the pill's edge to the first and last thing
// drawn in it is the same, off (switch … ⌥E) and on (switch … Push 2). Measured, not eyeballed.
// Runs on the sample copy (5390).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.signup');
// The ink: the first and last visible thing inside the pill (switch, kbd chip, count badge…).
const insets = () => p.evaluate(() => {
  const root = document.querySelector('edit-mode-root').shadowRoot;
  const pill = root.querySelector('.pill').getBoundingClientRect();
  const ink = [...root.querySelectorAll('.pill .switch, .pill kbd, .pill .act > *, .pill .act, .pill .status > *')]
    .filter((n) => n.getClientRects().length && !(n.classList.contains('act') && n.children.length))
    .map((n) => (n.classList.contains('act') ? (() => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); })() : n.getBoundingClientRect()));
  const left = Math.min(...ink.map((r) => r.left)), right = Math.max(...ink.map((r) => r.right));
  const sw = root.querySelector('.pill .switch').getBoundingClientRect();
  return { left: +(left - pill.left).toFixed(2), right: +(pill.right - right).toFixed(2), top: +(sw.top - pill.top).toFixed(2), bottom: +(pill.bottom - sw.bottom).toFixed(2) };
});
let r = await insets();
check('off: the same space at both ends', Math.abs(r.left - r.right) < 0.5, JSON.stringify(r));
check('off: the switch sits in the middle top to bottom', Math.abs(r.top - r.bottom) < 0.5, JSON.stringify(r));
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(400);
await p.evaluate(() => { const el = document.querySelector('#root .signup'); window.__editMode.changes.set(el, 'one', 'gap', '12px'); });
await p.waitForTimeout(400);
r = await insets();
check('on, with Push: the same space at both ends', Math.abs(r.left - r.right) < 0.5, JSON.stringify(r));
check('no tooltip repeating the shortcut that\'s already on the button', await p.evaluate(() => !document.querySelector('edit-mode-root').shadowRoot.querySelector('.toggle').title));
await p.keyboard.press('Meta+z'); await p.waitForTimeout(150);
await b.close();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
