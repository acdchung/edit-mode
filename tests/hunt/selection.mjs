// Bug hunt against Figma (2026-12-20): selection, keys, structure and undo on the live page (sample copy 5390).
// Exploratory: each line prints `ok` or `BUG` with what Figma does. Not a pass/fail suite; read the output.
// Known on purpose (not bugs): X/Y hidden on the live page; arrows outside auto layout on the page write margins.
// Lessons: Delete on the live page hides (display: none), so count visible elements; holding ⌃ at the press is a
// right-click on a Mac (press first, then ⌃); 30× ⌘Z undoes canvas drawing too.
import { chromium } from 'playwright-core';
const URL = process.env.URL || 'http://localhost:5390';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
const out = [];
const note = (area, what, ok, detail = '') => out.push(`${ok ? 'ok  ' : 'BUG '} [${area}] ${what}${detail ? '  — ' + detail : ''}`);
const R = (q) => `edit-mode-root ${q}`;
const wait = (ms = 80) => p.waitForTimeout(ms);
await p.goto(URL); await p.waitForSelector('.cta-primary');
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await wait(300);
const sel = () => p.evaluate(() => { const s = window.__editMode.state.selected; return s ? (s.className || s.tagName).toString() : null; });
const multi = () => p.evaluate(() => (window.__editMode.state.multi || []).map((s) => s.className || s.tagName));
const pick = async (q, i = 0) => { await p.evaluate(([q, i]) => window.__editMode.select(document.querySelectorAll(q)[i]), [q, i]); await wait(); };
const ctr = async (q, i = 0) => { const bb = await p.locator(q).nth(i).boundingBox(); return [bb.x + bb.width / 2, bb.y + bb.height / 2]; };
const key = async (k) => { await p.keyboard.press(k); await wait(); };
const undoAll = async () => { for (let i = 0; i < 30; i++) await p.keyboard.press('Meta+KeyZ'); await wait(150); };
const field = (label) => p.locator(R(`input[aria-label="${label}"]`)).first();
const type = async (label, v) => { const f = field(label); await f.click(); await f.fill(String(v)); await key('Enter'); };
const val = async (label) => { try { return await field(label).inputValue({ timeout: 500 }); } catch { return '(no field)'; } };
const step = async (name, fn) => { try { await fn(); } catch (e) { note('crash', name, false, e.message.split('\n')[0]); } await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await wait(); };

await step('enter', async () => {
  await pick('.card-grid'); await key('Enter');
  const m = await multi();
  note('select', 'Enter on a frame selects all its children (Figma)', m.length === 3, `selected: ${await sel()} multi=${m.length}`);
  await pick('.card', 1); await key('Shift+Enter');
  note('select', 'Shift+Enter selects the parent (Figma)', (await sel()) === 'card-grid', `selected: ${await sel()}`);
});
await step('cmdA none', async () => {
  await p.evaluate(() => window.__editMode.select(null)); await key('Meta+KeyA');
  const m = await multi();
  note('select', '⌘A with nothing selected selects all top-level layers (Figma)', m.length > 1 || !!(await sel()), `selected: ${await sel()} multi=${m.length}`);
});
await step('opacity digits', async () => {
  await pick('.card', 0); await key('Digit5');
  note('shortcut', 'Typing 5 sets opacity to 50% (Figma)', (await val('Opacity')) === '50', `opacity field: ${await val('Opacity')}`);
  await undoAll();
});
await step('shift-click toggles off', async () => {
  await pick('.card', 0);
  const [x, y] = await ctr('.card', 1); await p.keyboard.down('Shift'); await p.mouse.click(x, y); await wait();
  const n1 = (await multi()).length;
  await p.mouse.click(x, y); await p.keyboard.up('Shift'); await wait();
  const n2 = (await multi()).length;
  note('select', 'Shift-click a selected layer removes it from the selection', n1 === 2 && n2 <= 1, `after add ${n1}, after second shift-click ${n2}`);
});
await step('esc from multi', async () => {
  await pick('.card', 0); const [x, y] = await ctr('.card', 1); await p.keyboard.down('Shift'); await p.mouse.click(x, y); await p.keyboard.up('Shift'); await wait();
  await key('Escape');
  note('select', 'Esc with two cards selected → their parent (Figma selects the parent)', (await sel()) === 'card-grid' && (await multi()).length <= 1, `selected: ${await sel()} multi=${(await multi()).length}`);
});
await step('right-click unselected', async () => {
  await pick('.hero-title'); const [x, y] = await ctr('.card', 2);
  await p.mouse.click(x, y, { button: 'right' }); await wait(120);
  const open = await p.locator(R('.cmenu')).isVisible();
  note('menu', 'Right-click on an unselected layer selects it first (Figma)', /card|routes/.test(await sel() || ''), `selected: ${await sel()}, menu open: ${open}`);
  await key('Escape');
});
await step('dup', async () => {
  await pick('.card', 0); await key('Meta+KeyD');
  const n = await p.$$eval('.card', (a) => a.length);
  const s = await p.evaluate(() => { const s = window.__editMode.state.selected; return [...document.querySelectorAll('.card')].indexOf(s); });
  note('structure', '⌘D duplicates and selects the copy', n === 4 && s === 1, `cards ${n}, selected index ${s}`);
  await key('Meta+KeyZ');
  note('undo', 'one ⌘Z removes the duplicate', (await p.$$eval('.card', (a) => a.length)) === 3);
});
await step('copy paste', async () => {
  await pick('.card', 0); await key('Meta+KeyC'); await pick('.card', 2); await key('Meta+KeyV'); await wait(200);
  const n = await p.$$eval('.card', (a) => a.length);
  const idx = await p.evaluate(() => [...document.querySelectorAll('.card')].indexOf(window.__editMode.state.selected));
  note('structure', '⌘C a card, select another, ⌘V → pasted after the selected one, and selected (Figma)', n === 4 && idx === 3, `cards ${n}, selected index ${idx}, sel ${await sel()}`);
  await undoAll();
});
await step('cut paste', async () => {
  await pick('.card', 0); await key('Meta+KeyX'); await wait(150);
  const n1 = await p.$$eval('.card', (a) => a.length);
  await pick('.card', 1); await key('Meta+KeyV'); await wait(200);
  const n2 = await p.$$eval('.card', (a) => a.length);
  note('structure', '⌘X then ⌘V moves the card', n1 === 2 && n2 === 3, `after cut ${n1}, after paste ${n2}`);
  await undoAll();
  note('undo', 'undo all after cut/paste → page exactly as it started', (await html()) === start);
});
await step('delete undo', async () => {
  await pick('.card', 1); await key('Backspace');
  const s = await sel();
  note('select', 'After Delete, Figma leaves nothing selected', s === null, `selected after delete: ${s}`);
  await key('Meta+KeyZ');
  note('undo', '⌘Z brings back the deleted card, and selects it', (await p.$$eval('.card', (a) => a.length)) === 3 && (await sel()) === 'card', `sel ${await sel()}`);
  await key('Meta+Shift+KeyZ');
  note('undo', '⇧⌘Z redoes the delete', (await p.$$eval('.card', (a) => a.length)) === 2);
  await undoAll();
});
await step('group page', async () => {
  await pick('.card', 0); const [x, y] = await ctr('.card', 1); await p.keyboard.down('Shift'); await p.mouse.click(x, y); await p.keyboard.up('Shift'); await wait();
  await key('Meta+KeyG'); await wait(150);
  const g = await p.evaluate(() => { const s = window.__editMode.state.selected; return s && s.querySelectorAll(':scope > .card').length; });
  note('structure', '⌘G on two cards wraps them in a group and selects it', g === 2, `group holds ${g} cards, sel ${await sel()}`);
  await key('Meta+Shift+KeyG'); await wait(150);
  const g2 = await p.evaluate(() => document.querySelector('.card-grid').querySelectorAll(':scope > .card').length);
  note('structure', '⇧⌘G right after ⌘G on the page ungroups it (Figma allows)', g2 === 3, `cards directly in grid: ${g2}`);
  await undoAll();
  note('undo', 'undo all after group → page exactly as it started', (await html()) === start);
});
await step('arrows', async () => {
  await pick('.hero-title'); const r0 = await p.locator('.hero-body').boundingBox();
  await key('ArrowRight'); await key('Shift+ArrowDown');
  const r1 = await p.locator('.hero-body').boundingBox();
  const t = await p.evaluate(() => getComputedStyle(document.querySelector('.hero-title')).cssText || [getComputedStyle(document.querySelector('.hero-title')).marginLeft, getComputedStyle(document.querySelector('.hero-title')).marginTop].join(' '));
  note('nudge', 'Arrow nudges on a page element move only it (Figma); here they write margins', Math.abs(r1.y - r0.y) < 0.5, `hero-body moved by ${(r1.y - r0.y).toFixed(1)}px (screen) when the title was nudged down 10; margins ${t}`);
  await undoAll();
});
await step('text edit undo', async () => {
  await pick('.hero-title'); await key('Enter'); await wait(100);
  const editing = await p.evaluate(() => !!window.__editMode.state.editing);
  await p.keyboard.press('Meta+KeyA'); await p.keyboard.type('Hello there'); await key('Escape');
  const t = await p.$eval('.hero-title', (e) => e.textContent);
  note('text', 'Enter on a text layer starts editing; typing replaces it', editing && t === 'Hello there', `editing ${editing}, text "${t}"`);
  await key('Meta+KeyZ');
  note('undo', 'one ⌘Z after a text edit restores the whole text (Figma)', (await p.$eval('.hero-title', (e) => e.textContent)) === 'Climb something new this weekend', `"${await p.$eval('.hero-title', (e) => e.textContent)}"`);
  await pick('.hero-title'); await key('Enter'); await p.keyboard.press('Meta+KeyA'); await p.keyboard.type('Abc'); await p.keyboard.press('Meta+KeyZ'); await wait();
  const t2 = await p.$eval('.hero-title', (e) => e.textContent);
  await key('Escape');
  note('text', '⌘Z while typing undoes the typing (Figma)', t2 !== 'Abc', `"${t2}"`);
  await undoAll();
});
await step('W field', async () => {
  await pick('.card', 0);
  await type('Width', '100+50'); await wait();
  const w = await p.$eval('.card', (e) => e.getBoundingClientRect().width / (window.__editMode.state.view?.z || 1));
  note('panel', 'W field takes math (100+50 → 150)', (await val('Width')) === '150', `W ${await val('Width')}`);
  await type('Width', 'abc'); note('panel', 'W field ignores junk (keeps 150)', (await val('Width')) === '150', `W ${await val('Width')}`);
  await type('Opacity', '150'); note('panel', 'Opacity clamps to 100', (await val('Opacity')) === '100', `opacity ${await val('Opacity')}`);
  await type('Corner radius', '-5'); note('panel', 'Corner radius clamps at 0', (await val('Corner radius')) === '0', `radius ${await val('Corner radius')}`);
  await undoAll();
});
await step('xy on page', async () => {
  await pick('.card', 1);
  note('panel', 'X/Y shown for a layer on the page (Figma always shows them)', (await val('X position')) !== '(no field)' && await field('X position').isVisible(), `X ${await val('X position')}`);
});
await step('layers rename', async () => {
  await pick('.card', 1); await wait(200);
  const row = p.locator(R('.lrow.sel .lname')).first();
  await row.dblclick(); await wait(150);
  const editable = await p.evaluate(() => { const a = document.querySelector('edit-mode-root').shadowRoot.activeElement; return a ? a.tagName + (a.isContentEditable ? ' editable' : '') : null; });
  note('layers', 'Double-click a layer name to rename it (Figma; ⌘R too)', /INPUT|editable/.test(editable || ''), `focus: ${editable}`);
});
await step('hover after select', async () => {
  await pick('.card', 0); await key('Tab'); const s1 = await p.evaluate(() => [...document.querySelectorAll('.card')].indexOf(window.__editMode.state.selected));
  await key('Shift+Tab'); await key('Shift+Tab'); const s2 = await p.evaluate(() => [...document.querySelectorAll('.card')].indexOf(window.__editMode.state.selected));
  note('select', 'Tab / Shift+Tab walk siblings (wrapping)', s1 === 1 && s2 === 2, `tab → ${s1}, two shift-tabs → ${s2}`);
});
await step('click empty canvas', async () => {
  await pick('.card', 0);
  await p.mouse.click(1440 - 330, 860); await wait(); // bottom right, likely gray canvas below the page? depends
  note('select', 'Clicking empty canvas deselects', (await sel()) === null, `selected: ${await sel()}`);
});
await step('marquee', async () => {
  await p.evaluate(() => window.__editMode.select(null));
  // zoom out so the page has canvas around it, then drag a box over the cards from outside the page
  await key('Shift+Digit1'); await wait(300);
  const page = await p.locator('main.page').boundingBox();
  const c = await p.locator('.card').nth(0).boundingBox(); const d = await p.locator('.card').nth(2).boundingBox();
  await p.mouse.move(page.x - 20, c.y + 5); await p.mouse.down(); await p.mouse.move(d.x + 10, d.y + d.height - 5, { steps: 8 }); await p.mouse.up(); await wait();
  note('select', 'Drag from empty canvas draws a selection box (marquee) and selects what it touches (Figma)', (await multi()).length >= 2, `selected ${await sel()}, multi ${(await multi()).length}`);
  await key('Shift+Digit0'); await wait(200);
});
await step('drag reorder', async () => {
  await key('Meta+Digit0'); await wait(200);
  await pick('.card', 0);
  const [x, y] = await ctr('.card', 0); const [x2, y2] = await ctr('.card', 2);
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 20, y, { steps: 3 }); await p.mouse.move(x2 + 40, y2, { steps: 8 }); await p.mouse.up(); await wait(200);
  const names = await p.$$eval('.card-title', (a) => a.map((e) => e.textContent.split(' ')[0]));
  note('move', 'Drag the first card past the third reorders it', names[2] === 'Moonlight', names.join(','));
  await key('Meta+KeyZ');
  note('undo', '⌘Z after a drag restores the order', (await html()) === start);
});
await step('alt drag', async () => {
  await pick('.card', 0);
  const [x, y] = await ctr('.card', 0); const [x2, y2] = await ctr('.card', 1);
  await p.keyboard.down('Alt'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 20, y, { steps: 3 }); await p.mouse.move(x2 + 40, y2, { steps: 8 }); await p.mouse.up(); await p.keyboard.up('Alt'); await wait(200);
  note('move', '⌥-drag duplicates', (await p.$$eval('.card', (a) => a.length)) === 4);
  await undoAll();
});
await step('resize handle', async () => {
  await pick('.card', 0); await wait(100);
  const bb = await p.locator('.card').nth(0).boundingBox();
  await p.mouse.move(bb.x + bb.width, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + bb.width - 40, bb.y + bb.height / 2, { steps: 5 }); await p.mouse.up(); await wait();
  const w = await val('Width');
  note('resize', 'Dragging the right handle 40px left shrinks the card by 40', Math.abs(+w - (bb.width - 40)) < 2, `W ${w} vs ${(bb.width - 40).toFixed(0)}`);
  await undoAll();
});
await step('final', async () => { await undoAll(); note('undo', 'after everything + undo all → page as it started', (await html()) === start); });

console.log(out.join('\n'));
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
await b.close();
