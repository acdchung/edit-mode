// Small elements: click and drag must move them, not grab padding, gap or resize handles
// (the user, 2026-11-30). Runs on the console copy (5393).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const R = (f, a) => p.evaluate(f, a);
const wait = (ms = 80) => p.waitForTimeout(ms);
await p.goto('http://localhost:5393'); await p.waitForSelector('.people-table');
await R(() => fetch('/@edit-mode/canvas', { method: 'PUT', body: JSON.stringify({ html: '' }) })); await p.reload(); await p.waitForSelector('.people-table');
await p.keyboard.press('Alt+KeyE'); await wait(700);
// The Export button, placed freely on the canvas.
await R(() => {
  const n = [...document.querySelectorAll('.run-actions .btn')][0].cloneNode(true);
  for (const x of [n, ...n.querySelectorAll('*')]) { const src = x.dataset.src; x.removeAttribute('data-src'); if (src) x.dataset.emFrom = `${src}#0`; }
  n.style.cssText = 'position: absolute; left: 300px; top: 300px; margin: 0;';
  document.querySelector('[data-em-canvas]').append(n);
});
await wait(300); await p.keyboard.press('Shift+Digit1'); await wait(300);
const q = '[data-em-canvas] .btn';
const rect = () => R((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, q);
const css = () => R((q) => { const c = getComputedStyle(document.querySelector(q)); return [c.padding, c.gap, c.margin, c.width, c.height].join(' | '); }, q);
const zoomTo = async (z) => { // ⌃-wheel steps around the button until the zoom is z
  for (let i = 0; i < 40; i++) {
    const now = await R(() => new DOMMatrix(getComputedStyle(document.body).transform).a); if (Math.abs(now / z - 1) < 0.02) return;
    const r = await rect(); await p.mouse.move(r.x + r.w / 2, r.y + r.h / 2);
    await p.keyboard.down('Control'); await p.mouse.wheel(0, Math.max(-60, Math.min(60, -100 * Math.log(z / now)))); await p.keyboard.up('Control'); await wait(40);
  }
};
const free = () => R((q) => { // share of the element's own area where a press reaches the canvas (a move), not a handle
  const r = document.querySelector(q).getBoundingClientRect(), s = document.querySelector('edit-mode-root').shadowRoot; let n = 0, ok = 0; const took = {};
  for (let x = r.left + 1; x < r.right - 1; x += 2) for (let y = r.top + 1; y < r.bottom - 1; y += 1) { n++; const e = s.elementFromPoint(x, y); if (e?.matches('.glass')) ok++; else took[e?.className?.split?.(' ').slice(0, 2).join('.') ?? e?.tagName] = (took[e?.className?.split?.(' ').slice(0, 2).join('.') ?? e?.tagName] ?? 0) + 1; }
  return { share: Math.round((ok / n) * 100), took };
}, q);
const centre = async () => { for (let i = 0; i < 12; i++) { const r = await rect(), dx = r.x - 400, dy = r.y - 300; if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return; await p.mouse.move(700, 450); await p.mouse.wheel(dx, dy); await wait(50); } };
for (const z of [0.5, 0.66, 1, 2]) {
  await zoomTo(z); await centre(); await R((q) => window.__editMode.select(document.querySelector(q)), q);
  const r = await rect(); await p.mouse.move(r.x + r.w / 2, r.y + r.h / 2 + 1); await p.mouse.move(r.x + r.w / 2, r.y + r.h / 2); await wait(120);
  const f = await free();
  check(`${z * 100}% (${Math.round(r.w)}×${Math.round(r.h)} on screen): at least 75% of the button moves it`, f.share >= 75, `${f.share}% ${JSON.stringify(f.took)}`);
  for (const [name, fx, fy] of [['middle', 0.5, 0.5], ['left', 0.25, 0.5], ['right', 0.75, 0.5], ['text', 0.6, 0.35]]) {
    const before = await css(), a = await rect();
    await p.mouse.move(a.x + a.w * fx, a.y + a.h * fy); await wait(60); await p.mouse.down(); await p.keyboard.down('Control'); await p.mouse.move(a.x + a.w * fx + 30, a.y + a.h * fy + 24, { steps: 6 }); await wait(40); await p.mouse.up(); await p.keyboard.up('Control'); await wait();
    const c = await rect();
    check(`${z * 100}%: dragging its ${name} moves it, and only that`, Math.abs(c.x - a.x - 30) < 3 && Math.abs(c.y - a.y - 24) < 3 && (await css()) === before, `moved ${Math.round(c.x - a.x)},${Math.round(c.y - a.y)}; ${before === (await css()) ? 'same css' : before + ' → ' + (await css())}`);
    await p.keyboard.press('Meta+z'); await wait();
  }
}
// Small doesn't mean stuck: every resize handle still works from just outside the edge.
await zoomTo(0.66); await centre(); await R((q) => window.__editMode.select(document.querySelector(q)), q); await wait();
for (const [d, fx, fy, ox, oy] of [['n', 0.5, 0, 0, -3], ['s', 0.5, 1, 0, 3], ['w', 0, 0.5, -3, 0], ['e', 1, 0.5, 3, 0], ['nw', 0, 0, -3, -3], ['ne', 1, 0, 3, -3], ['sw', 0, 1, -3, 3], ['se', 1, 1, 3, 3]]) {
  const a = await rect(), x = a.x + a.w * fx + ox, y = a.y + a.h * fy + oy;
  const hit = await R(([x, y]) => document.querySelector('edit-mode-root').shadowRoot.elementFromPoint(x, y)?.dataset?.dir, [x, y]);
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + Math.sign(ox) * 12, y + Math.sign(oy) * 12, { steps: 5 }); await wait(40); await p.mouse.up(); await wait();
  const c = await rect();
  check(`66%: the ${d} handle resizes from outside`, hit === d && (!ox || c.w > a.w + 6) && (!oy || c.h > a.h + 6), `${hit} ${Math.round(a.w)}×${Math.round(a.h)} → ${Math.round(c.w)}×${Math.round(c.h)}`);
  await p.keyboard.press('Meta+z'); await wait();
}
// The rotate zones still work, just beyond the corner handles.
{ const a = await rect(); const t = await R(([x, y]) => document.querySelector('edit-mode-root').shadowRoot.elementFromPoint(x, y)?.className, [a.x + a.w + 14, a.y + a.h + 14]); check('66%: rotate zone beyond the corner', /rot/.test(t), t); }
// A big frame keeps its bars, and only the bars: pressing elsewhere in its padding moves it.
await R(() => { const f = document.createElement('div'); f.dataset.emKind = 'frame'; f.className = 'big-test'; f.style.cssText = 'position: absolute; left: 300px; top: 600px; display: flex; gap: 24px; padding: 32px; width: 400px; height: 200px; background: #fff; box-sizing: border-box;'; f.innerHTML = '<div style="width:100px;height:60px;background:#ddd"></div><div style="width:100px;height:60px;background:#ddd"></div>'; document.querySelector('[data-em-canvas]').append(f); });
await zoomTo(1); await wait(200);
{ const big = '.big-test';
  const br = () => R((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, big);
  await R((s) => window.__editMode.select(document.querySelector(s)), big);
  let a = await br(); await p.mouse.move(700, 450); await p.mouse.wheel(a.x - 300, a.y - 300); await wait(150); a = await br();
  await p.mouse.move(a.x + 200, a.y + 170); await wait(150);
  const bars = await R(() => [...document.querySelector('edit-mode-root').shadowRoot.querySelectorAll('.spacing .sz')].map((z) => { const r = z.getBoundingClientRect(); return { id: z.dataset.id, x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }));
  check('big frame: four padding bars and a gap bar, each small', bars.length === 5 && bars.every((z) => Math.max(z.w, z.h) <= 18.1 && Math.min(z.w, z.h) <= 10.1), JSON.stringify(bars.map((z) => [z.id, z.w, z.h])));
  await p.mouse.move(a.x + 40, a.y + 14); await wait(60); await p.mouse.down(); await p.mouse.move(a.x + 80, a.y + 40, { steps: 6 }); await p.keyboard.down('Control'); await p.mouse.move(a.x + 81, a.y + 41); await wait(40); await p.mouse.up(); await p.keyboard.up('Control'); await wait();
  let c = await br(); check('big frame: dragging in its padding, off the bar, moves it', Math.abs(c.x - a.x - 41) < 4 && Math.abs(c.y - a.y - 27) < 4, `${c.x - a.x},${c.y - a.y}`);
  await p.keyboard.press('Meta+z'); await wait(); a = await br(); await p.mouse.move(a.x + 200, a.y + 170); await wait(120);
  const top = await R(() => { const r = document.querySelector('edit-mode-root').shadowRoot.querySelector('.sz[data-id="pad:top"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await p.mouse.move(...top); await wait(60); await p.mouse.down(); await p.mouse.move(top[0], top[1] + 10, { steps: 5 }); await p.mouse.up(); await wait();
  const pad = await R((s) => getComputedStyle(document.querySelector(s)).paddingTop, big); check('big frame: dragging the bar still changes the padding', pad === '42px', pad); }
check('no page errors', !errors.length, errors.join(' | '));
console.log(fails ? `${fails} FAILED` : 'all passed');
await b.close(); process.exit(fails ? 1 : 0);
