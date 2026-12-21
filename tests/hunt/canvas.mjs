// Bug hunt against Figma (2026-12-20): the canvas: drawing, moving, resizing, groups, frames, auto layout, reload (demo copy 5391, COPY= resets its canvas).
// Exploratory: each line prints `ok` or `BUG` with what Figma does. Not a pass/fail suite; read the output.
// Known on purpose (not bugs): X/Y hidden on the live page; arrows outside auto layout on the page write margins.
// Lessons: Delete on the live page hides (display: none), so count visible elements; holding ⌃ at the press is a
// right-click on a Mac (press first, then ⌃); 30× ⌘Z undoes canvas drawing too.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'fs';
const URL = 'http://localhost:5391';
const COPY = process.env.COPY;
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const out = [];
const note = (area, what, ok, detail = '') => out.push(`${ok ? 'ok  ' : 'BUG '} [${area}] ${what}${detail ? '  — ' + detail : ''}`);
const R = (q) => `edit-mode-root ${q}`;
const wait = (ms = 80) => p.waitForTimeout(ms);
await p.goto(URL); await p.waitForTimeout(800);
await p.evaluate(() => document.querySelectorAll('*').forEach((e) => e.getAnimations?.().forEach((a) => a.pause())));
await p.keyboard.press('Alt+KeyE'); await wait(500);
const key = async (k) => { await p.keyboard.press(k); await wait(); };
const field = (label) => p.locator(R(`input[aria-label="${label}"]`)).first();
const val = async (label) => { try { const f = field(label); if (!(await f.isVisible())) return '(hidden)'; return await f.inputValue({ timeout: 500 }); } catch { return '(none)'; } };
const type = async (label, v) => { const f = field(label); await f.click(); await f.fill(String(v)); await key('Enter'); };
const S = () => p.evaluate(() => { const s = window.__editMode.state.selected; if (!s) return null; const r = s.getBoundingClientRect(); return { kind: s.dataset.emKind || s.tagName, x: r.x, y: r.y, w: r.width, h: r.height, n: (window.__editMode.state.multi || []).length, text: s.textContent.slice(0, 20) }; });
const tool = () => p.evaluate(() => window.__editMode.state.tool);
const drag = async (x1, y1, x2, y2, mods = []) => { await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move(x1 + 3, y1 + 3, { steps: 2 }); for (const m of mods) await p.keyboard.down(m); await p.mouse.move(x2, y2, { steps: 8 }); await p.mouse.up(); for (const m of mods) await p.keyboard.up(m); await wait(150); }; // modifiers after the press: ⌃ at the press is a right-click
const step = async (name, fn) => { try { await fn(); } catch (e) { note('crash', name, false, e.message.split('\n')[0]); } };

// Make room: zoom out until the canvas area is on screen at 100%-ish, then pan there.
await key('Meta+Digit0'); // 100%
const area = await p.evaluate(() => { const c = document.querySelector('[data-em-canvas]'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y }; });
// pan right by scrolling horizontally so the canvas left edge is at ~300px
await p.mouse.move(700, 450); await p.mouse.wheel(area.x - 300, 0); await wait(200);
const C = await p.evaluate(() => { const r = document.querySelector('[data-em-canvas]').getBoundingClientRect(); return { x: r.x, y: Math.max(r.y, 60) }; });
const X0 = C.x + 80, Y0 = 150; // our drawing origin (screen)
note('setup', 'canvas area on screen', X0 > 250 && X0 < 900, `canvas at ${C.x.toFixed(0)},${C.y.toFixed(0)}`);

await step('frame click', async () => {
  await key('KeyF'); await p.mouse.click(X0 + 600, Y0 + 400); await wait(150);
  const s = await S();
  note('draw', 'Frame tool: a click makes a 100×100 frame and goes back to Move', s && Math.round(s.w) === 100 && (await tool()) === 'select', JSON.stringify(s) + ' tool ' + (await tool()));
  await key('Backspace');
});
let F;
await step('frame drag', async () => {
  await key('KeyF'); await drag(X0, Y0, X0 + 400, Y0 + 300);
  F = await S();
  note('draw', 'Frame tool: drag 400×300', F && Math.round(F.w) === 400 && Math.round(F.h) === 300 && (await val('Width')) === '400', `${JSON.stringify(F)} W ${await val('Width')}`);
  note('panel', 'Top-level frame shows X/Y', (await val('X position')) !== '(hidden)', `X ${await val('X position')} Y ${await val('Y position')}`);
});
await step('rect in frame', async () => {
  await key('KeyR'); await drag(X0 + 20, Y0 + 20, X0 + 120, Y0 + 80);
  const s = await S(); const parent = await p.evaluate(() => window.__editMode.state.selected.parentElement.dataset.emKind);
  note('draw', 'Rectangle drawn inside a frame lands in it at the drawn spot', parent === 'frame' && (await val('X position')) === '20' && (await val('Y position')) === '20', `parent ${parent} X ${await val('X position')} Y ${await val('Y position')} W ${await val('Width')}`);
});
await step('square', async () => {
  await key('KeyR'); await drag(X0 + 150, Y0 + 20, X0 + 230, Y0 + 50, ['Shift']);
  const s = await S(); note('draw', 'Shift-drag draws a square', s && Math.abs(s.w - s.h) < 1, `${s?.w}×${s?.h}`);
  await key('Backspace');
});
await step('alt draw', async () => {
  await key('KeyR'); await drag(X0 + 200, Y0 + 150, X0 + 240, Y0 + 170, ['Alt']);
  const s = await S(); note('draw', '⌥-drag draws from the centre (Figma)', s && Math.abs(s.x + s.w / 2 - (X0 + 200)) < 2, `left ${s?.x.toFixed(0)} w ${s?.w} (centre should be ${X0 + 200})`);
  await key('Backspace');
});
await step('nested frame', async () => {
  await key('KeyF'); await drag(X0 + 250, Y0 + 150, X0 + 350, Y0 + 250);
  const parent = await p.evaluate(() => window.__editMode.state.selected?.parentElement?.dataset.emKind || window.__editMode.state.selected?.parentElement?.tagName);
  note('draw', 'Frame tool inside a frame makes a nested frame (Figma)', parent === 'frame', `parent: ${parent}, sel ${JSON.stringify(await S())}`);
  await key('Backspace');
});
await step('text', async () => {
  await key('KeyT'); await p.mouse.click(X0 + 40, Y0 + 150); await wait(150);
  const editing = await p.evaluate(() => !!window.__editMode.state.editing);
  await p.keyboard.type('Hi'); await key('Escape');
  const s = await S();
  note('text', 'Text tool: click, type "Hi", Esc → a text layer saying Hi', editing && s?.text === 'Hi', `editing ${editing}, text "${s?.text}"`);
  await key('Escape'); // deselect
  await key('KeyT'); await p.mouse.click(X0 + 40, Y0 + 220); await wait(150); await key('Escape'); await wait(100);
  const n = await p.evaluate(() => [...document.querySelector('[data-em-canvas]').querySelectorAll('[data-em-kind="text"]')].map((e) => e.textContent));
  note('text', 'Text tool: click then Esc without typing leaves no empty/placeholder text (Figma removes it)', n.length === 1, `text layers: ${JSON.stringify(n)}`);
  if (n.length > 1) { await key('Backspace'); }
});
// select the rectangle
const pickKind = async (kind, i = 0) => { await p.evaluate(([k, i]) => window.__editMode.select(document.querySelectorAll(`[data-em-canvas] [data-em-kind="${k}"]`)[i]), [kind, i]); await wait(); };
await step('move', async () => {
  await pickKind('rectangle'); const s = await S();
  await drag(s.x + s.w / 2, s.y + s.h / 2, s.x + s.w / 2 + 50, s.y + s.h / 2 + 30, ['Control']);
  note('move', 'Drag a rectangle 50,30 (snapping off)', (await val('X position')) === '70' && (await val('Y position')) === '50', `X ${await val('X position')} Y ${await val('Y position')}`);
  await key('ArrowRight'); await key('Shift+ArrowDown');
  note('move', 'Arrow 1px / Shift+arrow 10px', (await val('X position')) === '71' && (await val('Y position')) === '60', `X ${await val('X position')} Y ${await val('Y position')}`);
  await type('X position', 10); await type('Y position', 10);
  note('panel', 'Typing X/Y', (await val('X position')) === '10', `X ${await val('X position')}`);
});
await step('resize', async () => {
  await pickKind('rectangle'); let s = await S();
  await drag(s.x + s.w, s.y + s.h, s.x + s.w + 50, s.y + s.h + 10, ['Shift', 'Control']);
  s = await S(); note('resize', 'Shift-resize from a corner keeps proportions (100×60 → 150×90)', (await val('Width')) === '150' && (await val('Height')) === '90', `W ${await val('Width')} H ${await val('Height')}`);
  await key('Meta+KeyZ');
  s = await S();
  await drag(s.x + s.w, s.y + s.h / 2, s.x + s.w + 20, s.y + s.h / 2, ['Alt', 'Control']);
  note('resize', '⌥-resize grows from the centre (Figma): right handle +20 → W 140, X 0', (await val('Width')) === '140' && (await val('X position')) === '0', `W ${await val('Width')} X ${await val('X position')}`);
  await key('Meta+KeyZ');
  s = await S();
  await drag(s.x + s.w, s.y + s.h / 2, s.x - 50, s.y + s.h / 2, ['Control']);
  note('resize', 'Dragging the right handle past the left edge flips (Figma) — W should be 50', (await val('Width')) === '50', `W ${await val('Width')} X ${await val('X position')}`);
  await key('Meta+KeyZ');
});
await step('dup on canvas', async () => {
  await pickKind('rectangle'); const x0 = await val('X position');
  await key('Meta+KeyD');
  note('structure', '⌘D on a free rectangle: copy on top at the same spot (Figma), selected', (await val('X position')) === x0 && (await p.evaluate(() => document.querySelectorAll('[data-em-canvas] [data-em-kind="rectangle"]').length)) === 2, `X ${await val('X position')} (was ${x0})`);
  await key('Backspace');
});
await step('group', async () => {
  await pickKind('rectangle'); const t = await p.evaluate(() => document.querySelector('[data-em-canvas] [data-em-kind="text"]').getBoundingClientRect());
  await p.keyboard.down('Shift'); await p.mouse.click(t.x + t.width / 2, t.y + t.height / 2); await p.keyboard.up('Shift'); await wait();
  const n = (await S())?.n; const before = await p.evaluate(() => [...document.querySelectorAll('[data-em-canvas] [data-em-kind="rectangle"], [data-em-canvas] [data-em-kind="text"]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y].map(Math.round).join(','); }).join(' '));
  await key('Meta+KeyG');
  const g = await S();
  note('structure', '⌘G on rectangle + text → a group', g?.kind === 'group', `multi before ${n}; sel ${JSON.stringify(g)}`);
  const after = await p.evaluate(() => [...document.querySelectorAll('[data-em-canvas] [data-em-kind="rectangle"], [data-em-canvas] [data-em-kind="text"]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y].map(Math.round).join(','); }).join(' '));
  note('structure', 'Grouping moves nothing', before === after, `${before} → ${after}`);
  await key('Meta+Shift+KeyG');
  const after2 = await p.evaluate(() => [...document.querySelectorAll('[data-em-canvas] [data-em-kind="rectangle"], [data-em-canvas] [data-em-kind="text"]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y].map(Math.round).join(','); }).join(' '));
  const sel = await S();
  note('structure', 'Ungroup moves nothing and keeps both selected', before === after2 && sel?.n === 2, `${after2}, multi ${sel?.n}`);
  await key('Meta+Alt+KeyG');
  const fr = await S();
  note('structure', '⌥⌘G frames the selection (Figma "Frame selection")', fr?.kind === 'frame' && fr?.n <= 1, JSON.stringify(fr));
});
await step('auto layout', async () => {
  await p.evaluate(() => window.__editMode.select(document.querySelector('[data-em-canvas] > [data-em-kind="frame"]'))); await wait();
  const before = await p.evaluate(() => { const f = document.querySelector('[data-em-canvas] > [data-em-kind="frame"]'); return [f.getBoundingClientRect().width, f.getBoundingClientRect().height].map(Math.round).join('×'); });
  await key('Shift+KeyA');
  const after = await p.evaluate(() => { const f = document.querySelector('[data-em-canvas] > [data-em-kind="frame"]'); const cs = getComputedStyle(f); return [cs.display, cs.flexDirection, Math.round(f.getBoundingClientRect().width) + '×' + Math.round(f.getBoundingClientRect().height)].join(' '); });
  note('autolayout', '⇧A on the frame turns on auto layout', /flex/.test(after), `${before} → ${after}; gap ${await val('Gap between children')}`);
  await type('Gap between children', 24);
  note('autolayout', 'Gap 24', (await val('Gap between children')) === '24', `gap ${await val('Gap between children')}`);
  await key('Meta+KeyZ'); await key('Meta+KeyZ');
});
await step('rotate', async () => {
  await pickKind('rectangle');
  const w0 = await val('Width'); await type('Rotation', 45);
  note('panel', 'Rotation 45° keeps W/H', (await val('Width')) === w0 && (await val('Rotation')) === '45', `W ${await val('Width')} rot ${await val('Rotation')}`);
  await key('Meta+KeyZ');
});
await step('drag out', async () => {
  await pickKind('rectangle'); const s = await S();
  await drag(s.x + 10, s.y + 10, X0 + 500, Y0 + 50, ['Control']);
  const parent = await p.evaluate(() => { const s = window.__editMode.state.selected; return s.parentElement.hasAttribute('data-em-canvas') ? 'canvas' : s.parentElement.dataset.emKind; });
  note('move', 'Drag a rectangle out of its frame onto the canvas', parent === 'canvas', `parent ${parent}`);
  await key('Meta+KeyZ');
});
await step('copy paste in frame', async () => {
  await pickKind('rectangle'); const x = await val('X position'); await key('Meta+KeyC');
  await p.evaluate(() => window.__editMode.select(document.querySelector('[data-em-canvas] > [data-em-kind="frame"]'))); await wait();
  await key('Meta+KeyV'); await wait(200);
  const s = await S(); const parent = await p.evaluate(() => window.__editMode.state.selected?.parentElement?.dataset.emKind);
  note('structure', '⌘C a rect, select its frame, ⌘V → pasted in the frame at the same X/Y (Figma)', s?.kind === 'rectangle' && parent === 'frame' && (await val('X position')) === x, `sel ${s?.kind} parent ${parent} X ${await val('X position')} (was ${x})`);
  await key('Backspace');
});
await step('select all in frame', async () => {
  await pickKind('rectangle'); await key('Meta+KeyA');
  note('select', '⌘A inside a frame selects every layer in it', (await S())?.n >= 2, `multi ${(await S())?.n}`);
  await key('Escape');
});
const snap1 = await p.evaluate(() => document.querySelector('[data-em-canvas]').innerHTML);
await step('reload', async () => {
  await wait(800); await p.reload(); await wait(1200);
  const snap2 = await p.evaluate(() => document.querySelector('[data-em-canvas]')?.innerHTML);
  note('save', 'Reload keeps the canvas exactly (data-em-new is stripped on load: expected)', snap1.replace(/ data-em-new="\d+"/g, '') === snap2, snap2 ? `lengths ${snap1.length} vs ${snap2.length}` : 'no canvas after reload');
  if (snap1.replace(/ data-em-new="\d+"/g, '') !== snap2 && snap2) { writeFileSync('canvas-before.html', snap1); writeFileSync('canvas-after.html', snap2); }
});
await step('delete frame undo', async () => {
  await p.evaluate(() => window.__editMode.select(document.querySelector('[data-em-canvas] > [data-em-kind="frame"]'))); await wait();
  const h0 = await p.evaluate(() => document.querySelector('[data-em-canvas]').innerHTML);
  await key('Backspace'); await key('Meta+KeyZ');
  const h1 = await p.evaluate(() => document.querySelector('[data-em-canvas]').innerHTML);
  note('undo', 'Delete frame + ⌘Z → identical', h0 === h1);
  const m = await p.evaluate(() => { const r = window.__editMode.state.selected; return r?.dataset?.emKind; });
  note('undo', '⌘Z after delete reselects the frame', m === 'frame', `sel ${m}`);
});
console.log(out.join('\n'));
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
// leave the copy's canvas empty
await p.evaluate(() => fetch('/@edit-mode/canvas', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: '' }) })).catch(() => {});
await b.close();
if (COPY) writeFileSync(`${COPY}/.editmode/canvas.json`, '{"html":""}');
