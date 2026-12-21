// Duplicate page when the page root is <body> (2026-12-20). Next.js renders straight
// into <body>, and keeps the pages you left in it, hidden by React's <Activity>
// (inline `display: none !important`). Those counted as layers, so <body> became the
// page, and its copy took the board's zoom (translate + scale), the hidden pages,
// the scripts and the canvas with it. Runs on the sample copy (5390).
// COPY=<sample copy dir>; leaves its canvas empty.
import { chromium } from 'playwright-core';
import { rmSync, writeFileSync } from 'node:fs';
if (!process.env.COPY) throw new Error('Set COPY to the sample copy folder');
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const b = await chromium.launch({ channel: 'chrome' });
for (const second of [false, true]) {
  rmSync(`${process.env.COPY}/.editmode/canvas.json`, { force: true });
  const ctx = await b.newContext({ viewport: { width: 1470, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  const R = (f, a) => p.evaluate(f, a);
  await p.goto('http://localhost:5390'); await p.waitForSelector('.page');
  await R((second) => {
    const gone = document.createElement('main'); gone.className = 'left-page'; gone.textContent = 'The page you left';
    gone.style.setProperty('display', 'none', 'important'); // what <Activity mode="hidden"> does
    document.body.prepend(gone);
    if (second) { const bar = document.createElement('div'); bar.className = 'top-bar'; bar.style.cssText = 'height: 40px; background: #234'; document.body.append(bar); }
  }, second);
  await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(800);
  const tag = second ? ' (body is the page)' : ' (a hidden page beside it)';
  await p.keyboard.press('Shift+Digit1'); await p.waitForTimeout(300); // zoomed out: the body has the board's scale on it
  const btn = await R(() => { const x = document.querySelector('edit-mode-root').shadowRoot.querySelector('.dup-page').getBoundingClientRect(); return [x.x + x.width / 2, x.y + x.height / 2]; });
  await p.mouse.move(...btn); await p.waitForTimeout(100); await p.mouse.click(...btn); await p.waitForTimeout(800);
  const d = await R(() => {
    const f = document.querySelector('[data-em-canvas] > [data-em-name="Page copy"]'); const c = f.firstElementChild;
    const root = c.tagName === 'BODY' ? document.body : document.querySelector('#root .page');
    return { root: c.tagName === 'BODY' ? 'body' : c.className, z: +document.body.style.transform.match(/scale\(([\d.]+)\)/)[1], transform: getComputedStyle(c).transform, shadow: getComputedStyle(c).boxShadow,
      w: c.offsetWidth, h: c.offsetHeight, rootW: root.offsetWidth, rootH: root.offsetHeight,
      scripts: c.querySelectorAll('script').length, canvases: c.querySelectorAll('[data-em-canvas]').length + (c.matches('[data-em-canvas]') ? 1 : 0),
      left: !!c.querySelector('.left-page') || c.matches('.left-page'), host: !!c.querySelector('edit-mode-root'), bar: !!c.querySelector('.top-bar') };
  });
  check('what Duplicate page copies' + tag, d.root === (second ? 'body' : 'page'), d.root);
  check('copy has no zoom of its own (the board is zoomed out)' + tag, d.z < 1 && d.transform === 'none', `zoom ${d.z}, copy ${d.transform}`);
  check('…no board shadow' + tag, !/0px 2px 12px/.test(d.shadow), d.shadow);
  check('…the page\'s size' + tag, d.w === d.rootW && d.h === d.rootH, `${d.w}×${d.h} vs ${d.rootW}×${d.rootH}`);
  check('…without the hidden page, scripts, Edit Mode or the canvas' + tag, !d.left && !d.scripts && !d.canvases && !d.host, JSON.stringify(d));
  if (second) check('…with the other top-level layer' + tag, d.bar);
  check('no page errors' + tag, errors.length === 0, errors.join(' | '));
  await ctx.close();
}
await b.close();
writeFileSync(`${process.env.COPY}/.editmode/canvas.json`, '{"html":""}');
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
