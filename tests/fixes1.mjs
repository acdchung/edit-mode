// Figma behaviours found missing or wrong in the 2026-12-20 bug hunt, fixed together:
// resize past the opposite edge, the Text tool's untouched box, ⇧↵, ⌥⌘G, ungrouping a group made
// on the live page, a code group's size, Tab between W and H, short hex, line height in %, Delete.
// Runs on the sample copy (5390); COPY=<sample copy> resets its canvas at the end.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'fs';
const COPY = process.env.COPY;
const b = await chromium.launch({ channel: 'chrome' });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
await p.goto('http://localhost:5390'); await p.waitForSelector('.cta-primary');
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(400);
const wait = (ms = 100) => p.waitForTimeout(ms);
const key = async (k) => { await p.keyboard.press(k); await wait(); };
const R = (q) => `edit-mode-root ${q}`;
const field = (label) => p.locator(R(`input[aria-label="${label}"]`)).first();
const val = (label) => field(label).inputValue();
const type = async (label, v) => { const f = field(label); await f.click(); await f.fill(String(v)); await key('Enter'); };
const pick = async (q, i = 0) => { await p.evaluate(([q, i]) => window.__editMode.select(document.querySelectorAll(q)[i]), [q, i]); await wait(); };
const sel = () => p.evaluate(() => { const s = window.__editMode.state.selected; return s ? (s.dataset.emKind || s.className || s.tagName) : null; });
const n = () => p.evaluate(() => window.__editMode.state.multi.length);
const undoAll = async () => { for (let i = 0; i < 30; i++) await p.keyboard.press('Meta+KeyZ'); await wait(200); };
const drag = async (x1, y1, x2, y2) => { await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move(x1 + 3, y1 + 3, { steps: 2 }); await p.keyboard.down('Control'); await p.mouse.move(x2, y2, { steps: 8 }); await p.mouse.up(); await p.keyboard.up('Control'); await wait(150); };

// --- On the live page.
// ⇧↵ selects the parent; at the top level it stays.
await pick('.card', 1); await key('Shift+Enter');
check('⇧↵ selects the parent', (await sel()) === 'card-grid', await sel());
await key('Shift+Enter'); await key('Shift+Enter'); await key('Shift+Enter');
check('⇧↵ at the top level keeps the selection', !!(await sel()), await sel());
await key('Escape'); await key('Escape'); await key('Escape');

// Delete leaves nothing selected; ⌘Z brings it back.
await pick('.card', 1); await key('Backspace');
check('Delete leaves nothing selected', (await sel()) === null, await sel());
await key('Meta+KeyZ');
check('⌘Z after Delete brings it back', (await html()) === start);

// ⌘G on the page, then ⇧⌘G ungroups it: nothing left for Push, page as it was.
await pick('.card', 0);
{ const r = await p.locator('.card').nth(2).boundingBox(); await p.keyboard.down('Shift'); await p.mouse.click(r.x + r.width / 2, r.y + 20); await p.keyboard.up('Shift'); await wait(); }
check('two cards selected', (await n()) === 2, String(await n()));
await key('Meta+KeyG');
const grouped = await p.evaluate(() => window.__editMode.changes.list().map((c) => c.kind).join(','));
await key('Meta+Shift+KeyG');
const after = await p.evaluate(() => window.__editMode.changes.list().map((c) => `${c.kind}:${c.element}`).join(','));
const order = await p.$$eval('.card-grid > *', (a) => a.map((e) => e.querySelector('.card-title')?.textContent.split(' ')[0] || e.tagName).join(','));
check('⇧⌘G ungroups a group made on the page', !(await p.$('.card-grid > div:not(.card)')) && (await n()) === 2, `${grouped} → order ${order}, selected ${await n()}`);
check('…and Push gets the cards\' new order only (card 3 now sits after card 1)', /move/.test(after) && !/group/.test(after), after);
await key('Meta+KeyZ');
check('⌘Z brings the group back', !!(await p.$('.card-grid > div:not(.card)')));
await undoAll();
check('undo all: page as it started', (await html()) === start);
// A code wrapper doesn't ungroup.
await pick('.hero'); await key('Meta+Shift+KeyG');
check('⇧⌘G on a code wrapper changes nothing', (await html()) === start);
await key('Escape');

// ⌥⌘G on the page wraps like ⌘G (one wrapper in the code).
await pick('.card', 0);
{ const r = await p.locator('.card').nth(1).boundingBox(); await p.keyboard.down('Shift'); await p.mouse.click(r.x + r.width / 2, r.y + 20); await p.keyboard.up('Shift'); await wait(); }
await key('Meta+Alt+KeyG');
check('⌥⌘G on the page wraps them', (await p.evaluate(() => window.__editMode.state.selected?.querySelectorAll(':scope > .card').length)) === 2);
await undoAll();

// Tab from W goes to H.
await pick('.card', 0);
{ const f = field('Width'); await f.click(); await f.fill('300'); await p.keyboard.press('Tab'); await wait(); }
const focus = await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.getAttribute('aria-label'));
check('Tab in W commits and goes to H', (await val('Width')) === '300' && focus === 'Height', `W ${await val('Width')}, focus ${focus}`);
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.blur()); await undoAll();

// Short hex.
await pick('.cta-primary');
for (const [t, want] of [['A', 'rgb(170, 170, 170)'], ['3c', 'rgb(60, 60, 60)'], ['#b', 'rgb(187, 187, 187)'], ['F00', 'rgb(255, 0, 0)']]) {
  await type('Fill', t);
  const got = await p.$eval('.cta-primary', (e) => getComputedStyle(e).backgroundColor);
  check(`hex "${t}" → ${want}`, got === want, got);
}
await undoAll();

// Line height in %.
await pick('.hero-title');
await type('Line height', '150%');
check('line height 150% stays 150%', (await val('Line height')) === '150%' && (await p.$eval('.hero-title', (e) => e.style.lineHeight)) === '150%', `${await val('Line height')} / ${await p.$eval('.hero-title', (e) => e.style.lineHeight)}`);
{ const f = field('Line height'); await f.click(); await p.keyboard.press('ArrowUp'); await wait(); await p.keyboard.press('Shift+ArrowUp'); await wait(); }
check('↑ and ⇧↑ keep it in % (161%)', (await val('Line height')) === '161%', await val('Line height'));
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.blur());
await type('Line height', '1.2');
check('a plain 1.2 is still a multiplier', (await val('Line height')) === '1.2', await val('Line height'));
await undoAll();
check('undo all: page as it started (2)', (await html()) === start);

// A group made by code: an empty, zero-height box around things placed by position.
await p.evaluate(() => {
  const w = document.createElement('div');
  w.className = 'seats';
  w.style.cssText = 'position: relative; height: 0px';
  w.innerHTML = '<div class="seat" style="position: absolute; left: 40px; top: 10px; width: 100px; height: 40px; background: #333"></div>' +
    '<div class="seat" style="position: absolute; left: 200px; top: 30px; width: 60px; height: 60px; background: #555"></div>';
  document.querySelector('.hero').append(w);
});
await wait(200);
await pick('.seats');
check('a code group\'s W/H are what it holds (220 × 80)', (await val('Width')) === '220' && (await val('Height')) === '80', `${await val('Width')} × ${await val('Height')}`);
await type('Width', '440');
const seats = await p.$$eval('.seat', (a) => a.map((e) => `${e.offsetLeft},${e.offsetWidth}×${e.offsetHeight}`).join(' '));
check('W 440 scales what it holds across (sizes and spots, Figma); the box stays 0 tall', seats === '40,200×40 360,120×60' && (await p.$eval('.seats', (e) => e.offsetHeight)) === 0, seats);
check('…and W now reads 440', (await val('Width')) === '440', await val('Width'));
await key('Meta+KeyZ');
// Its handles sit around what it holds and resize that.
{ const r = await p.evaluate(() => { const s = [...document.querySelectorAll('.seat')].map((e) => e.getBoundingClientRect()); return { right: Math.max(...s.map((x) => x.right)), top: Math.min(...s.map((x) => x.top)), bottom: Math.max(...s.map((x) => x.bottom)) }; });
  const y = (r.top + r.bottom) / 2;
  await p.mouse.move(r.right, y); await p.mouse.down(); await p.mouse.move(r.right + 50, y, { steps: 6 }); await p.mouse.up(); await wait(150);
  const s2 = await p.$$eval('.seat', (a) => a.map((e) => `${e.offsetLeft},${e.offsetWidth}`).join(' ')) + ` sel ${await sel()}`;
  check('dragging the group\'s right handle 50px: what it holds scales from the left edge (W 270)', (await val('Width')) === '270' && /^40,/.test(s2), `${s2}; group W ${await val('Width')}`); }
await undoAll();
await p.evaluate(() => document.querySelector('.seats').remove());

// Resizing past the opposite edge on the live page stops at 1px.
await pick('.card', 0);
{ const s = await p.locator('.card').nth(0).boundingBox();
  await drag(s.x + s.width, s.y + s.height / 2, s.x - 80, s.y + s.height / 2);
  const wcss = await p.$eval('.card', (e) => e.style.width);
  check('on the live page, past the opposite edge stops at 1px (never 0)', wcss === '1px', `written ${wcss}, shows W ${await val('Width')} (its content keeps it wider)`);
  await undoAll(); }
check('undo all: page as it started (3)', (await html()) === start);

// --- On the canvas.
await key('Meta+Digit0');
const area = await p.evaluate(() => { const r = document.querySelector('[data-em-canvas]').getBoundingClientRect(); return r.x; });
await p.mouse.move(700, 450); await p.mouse.wheel(area - 300, 0); await wait(200);
const X0 = await p.evaluate(() => document.querySelector('[data-em-canvas]').getBoundingClientRect().x + 80), Y0 = 150;
await key('KeyF'); await drag(X0, Y0, X0 + 400, Y0 + 300);
await key('KeyR'); await drag(X0 + 100, Y0 + 50, X0 + 200, Y0 + 110); // 100 × 60 at 100, 50
// Resize past the opposite edge.
{ const s = await p.evaluate(() => { const r = window.__editMode.state.selected.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await drag(s.x + s.w, s.y + s.h / 2, s.x - 50, s.y + s.h / 2);
  check('right handle dragged 50px past the left edge: the box carries on out that side (W 50, X 50)', (await val('Width')) === '50' && (await val('X position')) === '50', `W ${await val('Width')} X ${await val('X position')}`);
  await key('Meta+KeyZ');
  await drag(s.x + s.w / 2, s.y, s.x + s.w / 2, s.y + s.h + 30);
  check('top handle dragged 30px past the bottom: H 30, Y 110', (await val('Height')) === '30' && (await val('Y position')) === '110', `H ${await val('Height')} Y ${await val('Y position')}`);
  await key('Meta+KeyZ'); }

// The Text tool: Esc without typing leaves nothing (and no undo step); typing keeps it.
await p.evaluate(() => window.__editMode.select(null));
const canvasHtml = () => p.$eval('[data-em-canvas]', (e) => e.innerHTML);
const before = await canvasHtml();
const steps0 = await p.evaluate(() => window.__editMode.changes.depth());
await key('KeyT'); await p.mouse.click(X0 + 40, Y0 + 200); await wait(150); await key('Escape');
check('Text tool, Esc without typing: no text layer left', (await canvasHtml()) === before && (await sel()) === null, `selected ${await sel()}`);
check('…and no undo step', (await p.evaluate(() => window.__editMode.changes.depth())) === steps0);
await key('KeyT'); await p.mouse.click(X0 + 40, Y0 + 200); await wait(150); await p.keyboard.type('Hi'); await key('Escape');
check('Text tool, typing "Hi": kept', /Hi<\/p>/.test(await canvasHtml()));
await key('Escape');
// ⌥⌘G frames the selection: a frame around them, nothing moves.
await p.evaluate(() => { const c = document.querySelector('[data-em-canvas]'); window.__editMode.select(c.querySelector('[data-em-kind="rectangle"]')); });
{ const t = await p.evaluate(() => { const r = document.querySelector('[data-em-canvas] [data-em-kind="text"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await p.keyboard.down('Shift'); await p.mouse.click(...t); await p.keyboard.up('Shift'); await wait(); }
const spots = () => p.evaluate(() => [...document.querySelectorAll('[data-em-canvas] [data-em-kind="rectangle"], [data-em-canvas] [data-em-kind="text"]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y].map(Math.round).join(','); }).join(' '));
const s0 = await spots();
await key('Meta+Alt+KeyG');
check('⌥⌘G makes a frame around the selection', (await sel()) === 'frame' && (await p.evaluate(() => window.__editMode.state.selected.children.length)) === 2, await canvasHtml());
check('…and nothing moves', (await spots()) === s0, `${s0} → ${await spots()}`);
await key('Meta+KeyZ');
check('⌘Z takes the frame away', (await spots()) === s0 && (await p.evaluate(() => document.querySelectorAll('[data-em-canvas] [data-em-kind="frame"]').length)) === 1);
// One thing: ⌥⌘G frames it too (Figma).
await p.evaluate(() => window.__editMode.select(document.querySelector('[data-em-canvas] [data-em-kind="rectangle"]')));
await key('Meta+Alt+KeyG');
check('⌥⌘G on one rectangle frames it', (await sel()) === 'frame' && (await p.evaluate(() => window.__editMode.state.selected.firstElementChild?.dataset.emKind)) === 'rectangle', await canvasHtml());
await undoAll();
check('nothing reached Push from the canvas', (await p.evaluate(() => window.__editMode.changes.list().length)) === 0);
check('no page errors', errors.length === 0, errors.join(' | '));

await p.evaluate(() => fetch('/@edit-mode/canvas', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: '' }) })).catch(() => {});
console.log(results.join('\n'));
console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
await b.close();
if (COPY) writeFileSync(`${COPY}/.editmode/canvas.json`, '{"html":""}');
