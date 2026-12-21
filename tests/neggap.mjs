// Negative gap (Figma's negative spacing, 2026-12-20): the Gap field goes below 0 in auto
// layout and the children overlap; CSS has no negative gap, so it's drawn with negative
// margins (util.js NEG_GAP) and Push gets `gap: -Npx`. The Gap icon follows the direction.
// Runs on the sample copy (5390): COPY=<sample copy dir> (the canvas part resets its canvas).
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.signup');
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(400);

const field = p.locator('edit-mode-root input[aria-label="Gap between children"]');
const type = async (v) => { await field.click(); await p.keyboard.press('Meta+a'); await p.keyboard.type(v); await p.keyboard.press('Enter'); await p.waitForTimeout(150); };
const icon = () => p.evaluate(() => {
  const f = document.querySelector('edit-mode-root').shadowRoot.querySelector('input[aria-label="Gap between children"]');
  return f.parentElement.querySelector('.pre').dataset.icon || 'gap';
});
// How far the button reaches back over the input (positive = overlap), along the stack.
const overlap = () => p.evaluate(() => {
  const [a, c] = [...document.querySelector('#root .signup').children].map((k) => k.getBoundingClientRect());
  return getComputedStyle(document.querySelector('#root .signup')).flexDirection === 'column' ? Math.round(a.bottom - c.top) : Math.round(a.right - c.left);
});
const entry = () => p.evaluate(() => window.__editMode.changes.list().find((e) => e.property === 'gap'));
const undoAll = async () => { for (let i = 0; i < 20 && (await html()) !== start; i++) { await p.keyboard.press('Meta+z'); await p.waitForTimeout(80); } return (await html()) === start; };

await p.evaluate(() => window.__editMode.select(document.querySelector('#root .signup'))); await p.waitForTimeout(200);
check('a row: the Gap icon points sideways', (await icon()) === 'gap', await icon());
await type('-20');
check('typing −20: the children overlap by 20px', (await overlap()) === 20, `${await overlap()}px`);
check('…the field reads −20', (await field.inputValue()) === '-20', await field.inputValue());
let e = await entry();
check('…Push gets gap: -20px', e?.to === '-20px' && e?.from === '8px', JSON.stringify(e));
await field.click(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(150);
check('↓ goes on below 0 (−21)', (await field.inputValue()) === '-21' && (await overlap()) === 21, `${await field.inputValue()} / ${await overlap()}px`);
await p.keyboard.press('Escape');

await p.evaluate(() => { window.__editMode.changes.set(document.querySelector('#root .signup'), 'one', 'flex-direction', 'column'); window.__editMode.panel.refresh(true); });
await p.waitForTimeout(200);
check('a column: the Gap icon points up and down', (await icon()) === 'gapV', await icon());
check('…the overlap follows the direction (now vertical)', (await overlap()) === 21, `${await overlap()}px`);
await type('4');
check('typing 4: no overlap, a 4px gap', (await overlap()) === -4, `${await overlap()}px`);
check('…no negative margin left behind', await p.$eval('#root .signup', (el) => !/--em-gap/.test(el.getAttribute('style') || '')));
check('…Push gets gap: 4px', (await entry())?.to === '4px', JSON.stringify(await entry()));
check('⌘Z all the way puts the page back', await undoAll());

// Canvas copies: a negative gap on a copy is listed for Push as gap below 0.
await p.keyboard.press('Shift+Digit1'); await p.waitForTimeout(300);
const btn = await p.evaluate(() => { const x = document.querySelector('edit-mode-root').shadowRoot.querySelector('.dup-page').getBoundingClientRect(); return [x.x + x.width / 2, x.y + x.height / 2]; });
await p.mouse.move(...btn); await p.waitForTimeout(100); await p.mouse.click(...btn); await p.waitForTimeout(800);
await p.evaluate(() => window.__editMode.select(document.querySelector('[data-em-canvas] .signup'))); await p.waitForTimeout(200);
await type('-12');
await p.waitForTimeout(600); // the canvas diff refreshes 300ms after a change
const diff = await p.evaluate(() => window.__editMode.state.canvasDiff.flatMap((r) => r.changes).filter((c) => /gap|--em/.test(c.property || '')));
check('a copy on the canvas: Push lists one gap: -12px', diff.length === 1 && diff[0].property === 'gap' && diff[0].to === '-12px' && diff[0].from === '8px', JSON.stringify(diff));
check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
if (process.env.COPY) writeFileSync(`${process.env.COPY}/.editmode/canvas.json`, '{"html":""}');
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
