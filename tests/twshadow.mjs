// Effects on a Tailwind v4 shadow (2026-12-20): Tailwind puts four empty shadows
// (`0 0 #0000`) before the class's own, and buttons often animate box-shadow
// (`transition-[box-shadow] duration-100`). The panel listed the empty ones, and
// read shadows mid-transition, so hiding or removing one added rows instead.
// Runs on the sample copy (5390). OLD=1 forces the transition back on (shows the old bug).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.cta-primary');
// What Tailwind v4 makes of `shadow-[0_4px_0_#22573a,0_8px_16px_rgb(0_0_0/0.3)] transition-[box-shadow] duration-100`.
await p.evaluate((old) => {
  const s = document.createElement('style');
  s.textContent = `${['inset-shadow', 'inset-ring-shadow', 'ring-offset-shadow', 'ring-shadow', 'shadow'].map((v) => `@property --tw-${v} { syntax: "*"; inherits: false; initial-value: 0 0 #0000; }`).join('\n')}
  .cta-primary { --tw-shadow: 0 4px 0 #22573a, 0 8px 16px rgb(0 0 0 / 0.3);
    box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
    transition-property: box-shadow; transition-duration: 100ms; }
  ${old ? 'main .cta-primary.cta-primary { transition: box-shadow 100ms !important; }' : ''}`;
  document.head.append(s);
}, !!process.env.OLD);
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(200);
const R = (q) => `edit-mode-root ${q}`;
const rows = () => p.evaluate(() => [...document.querySelector('edit-mode-root').shadowRoot.querySelectorAll('.fx-list > .fx')].map((f) => (f.querySelector('input')?.value || '') + (f.classList.contains('off') ? ' (hidden)' : '')));
const shadow = () => p.$eval('.cta-primary', (e) => getComputedStyle(e).boxShadow);
const icon = async (i, n) => { await p.locator(R('.fx-list > .fx')).nth(i).locator('.crow > .icon').nth(n).click(); await p.waitForTimeout(250); }; // n: 0 eye, 1 remove
const undoAll = async () => { for (let i = 0; i < 20 && (await html()) !== start; i++) { await p.keyboard.press('Meta+z'); await p.waitForTimeout(80); } return (await html()) === start; };

await p.evaluate(() => window.__editMode.select(document.querySelector('.cta-primary'))); await p.waitForTimeout(150);
let r = await rows();
check('lists the two real shadows, not Tailwind\'s empty ones', r.length === 2, JSON.stringify(r));
await icon(0, 0); r = await rows();
check('hiding the first: still two rows, the first hidden', r.length === 2 && /hidden/.test(r[0]) && !/hidden/.test(r[1]), JSON.stringify(r));
check('…and only the second draws', !/34, 87, 58/.test(await shadow()) && /0px 8px 16px/.test(await shadow()), await shadow());
await icon(0, 0); r = await rows();
check('showing it again: two visible rows', r.length === 2 && !r.some((x) => /hidden/.test(x)), JSON.stringify(r));
check('…both draw', /34, 87, 58/.test(await shadow()) && /0px 8px 16px/.test(await shadow()), await shadow());
await icon(0, 1); r = await rows();
check('removing the first: one row left', r.length === 1, JSON.stringify(r));
check('…and only the second draws', !/34, 87, 58/.test(await shadow()) && /0px 8px 16px/.test(await shadow()), await shadow());
await icon(0, 1); r = await rows();
check('removing the last: no rows, no shadow', r.length === 0 && !/px [1-9]/.test(await shadow()), `${JSON.stringify(r)} ${await shadow()}`);
check('⌘Z all the way puts the page back', await undoAll());
check('transitions are off while editing', await p.$eval('.cta-primary', (e) => getComputedStyle(e).transitionDuration) === (process.env.OLD ? '0.1s' : '0s'));
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(300);
check('…and back after Edit Mode off', await p.$eval('.cta-primary', (e) => getComputedStyle(e).transitionDuration) === '0.1s');
check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
