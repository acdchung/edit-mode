// Where things start (2026-12-21, UX audit on a real app: the toolbar sat over its buttons,
// the off pill over its main button). Off: the pill waits in the bottom-right corner. On: the
// page's content fits between the panels, above the toolbar, never above 100% (a page as tall as
// the window whole; a longer one by width, from where you'd scrolled). Automated browsers start
// at 100% unless `edit-mode:start-fit` is 1. Sample copy (5390), read-only.
import { chromium } from 'playwright-core';
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const URL = process.env.URL || 'http://localhost:5390';
const b = await chromium.launch({ channel: 'chrome' });
const errors = [];
async function open(vp, { fit = true, layers = '1' } = {}) {
  const ctx = await b.newContext({ viewport: vp, reducedMotion: 'reduce' });
  await ctx.addInitScript(([fit, layers]) => { localStorage.setItem('edit-mode:layers', layers); if (fit) localStorage.setItem('edit-mode:start-fit', '1'); }, [fit, layers]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(URL); await p.waitForSelector('.card'); await p.waitForFunction(() => window.__editMode);
  return p;
}
const pill = (p) => p.evaluate(() => { const r = document.querySelector('edit-mode-root').shadowRoot.querySelector('.pill').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, cx: r.left + r.width / 2 }; });
// The page's words, images and controls on screen, and the space Edit Mode leaves free.
const where = (p) => p.evaluate(() => {
  const root = document.querySelector('edit-mode-root').shadowRoot;
  let l = Infinity, t = Infinity, r = -Infinity, bt = -Infinity;
  for (const el of document.querySelectorAll('main *')) {
    if (el.closest('[data-em-canvas]')) continue;
    if (!/^(IMG|INPUT|BUTTON)$/.test(el.tagName) && ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
    const q = el.getBoundingClientRect(); if (!q.width) continue;
    l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); bt = Math.max(bt, q.bottom);
  }
  const layers = root.querySelector('.layers');
  const tools = root.querySelector('.tools').getBoundingClientRect();
  return { content: { l, t, r, b: bt }, free: { l: layers && !layers.hidden ? layers.getBoundingClientRect().right : 0, r: innerWidth - 12 - 252, b: tools.top },
    zoom: window.__editMode && document.querySelector('edit-mode-root').shadowRoot.querySelector('.zoom-btn').textContent };
});

// Off: the corner.
let p = await open({ width: 1440, height: 900 });
let pr = await pill(p);
check('off: the pill sits in the bottom-right corner, 18px in', Math.abs(pr.right - (1440 - 18)) < 1 && Math.abs(pr.bottom - (900 - 18)) < 1, JSON.stringify(pr));
// On: the page fits.
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await p.waitForTimeout(400);
let w = await where(p);
check('on: never above 100%', parseInt(w.zoom) <= 100, w.zoom);
check('on: the page\'s content is clear of Layers, the panel and the toolbar', w.content.l >= w.free.l && w.content.r <= w.free.r && w.content.b <= w.free.b, JSON.stringify(w));
pr = await pill(p);
check('on: the pill is centred under the toolbar', Math.abs(pr.cx - 720) < 1, JSON.stringify(pr));
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(300);
pr = await pill(p);
check('off again: back in the corner', Math.abs(pr.right - (1440 - 18)) < 1, JSON.stringify(pr));
await p.context().close();

// A page longer than the window, scrolled down: its width fits, from where you were.
p = await open({ width: 1100, height: 520 });
await p.evaluate(() => scrollTo(0, 300)); await p.waitForTimeout(100);
const at = await p.evaluate(() => { const h = document.querySelector('.section-title'); return h.getBoundingClientRect().top; });
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await p.waitForTimeout(400);
w = await where(p);
const at2 = await p.evaluate(() => document.querySelector('.section-title').getBoundingClientRect().top);
check('long page: the content\'s width fits between the panels', w.content.l >= w.free.l && w.content.r <= w.free.r, JSON.stringify(w));
check('…and what you were looking at stays in view near the top', at2 > 0 && at2 < at + 40, `before ${Math.round(at)}, after ${Math.round(at2)}`);
await p.context().close();

// Automated browsers (the suites) keep 100%.
p = await open({ width: 1440, height: 900 }, { fit: false, layers: '0' });
await p.keyboard.press('Alt+KeyE'); await p.waitForFunction(() => window.__editMode.state.on); await p.waitForTimeout(300);
check('without edit-mode:start-fit, an automated browser starts at 100%', (await where(p)).zoom === '100%');
await p.context().close();

check('no page errors', !errors.length, errors.join('; '));
await b.close();
console.log(fails ? `${fails} failed` : 'all passed');
