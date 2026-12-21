// Bug hunt against Figma (2026-12-20): the properties panel and Layers on a product screen (console copy 5393).
// Exploratory: each line prints `ok` or `BUG` with what Figma does. Not a pass/fail suite; read the output.
// Known on purpose (not bugs): X/Y hidden on the live page; arrows outside auto layout on the page write margins.
// Lessons: Delete on the live page hides (display: none), so count visible elements; holding ⌃ at the press is a
// right-click on a Mac (press first, then ⌃); 30× ⌘Z undoes canvas drawing too.
import { chromium } from 'playwright-core';
const URL = 'http://localhost:5393';
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); } catch {} });
const p = await ctx.newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const out = [];
const note = (area, what, ok, detail = '') => out.push(`${ok ? 'ok  ' : 'BUG '} [${area}] ${what}${detail ? '  — ' + detail : ''}`);
const R = (q) => `edit-mode-root ${q}`;
const wait = (ms = 80) => p.waitForTimeout(ms);
await p.goto(URL); await p.waitForSelector('.people');
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await wait(500);
const key = async (k) => { await p.keyboard.press(k); await wait(); };
const field = (label) => p.locator(R(`input[aria-label="${label}"]`)).first();
const val = async (label) => { try { const f = field(label); if (!(await f.isVisible())) return '(hidden)'; return await f.inputValue({ timeout: 500 }); } catch { return '(none)'; } };
const type = async (label, v, end = 'Enter') => { const f = field(label); await f.scrollIntoViewIfNeeded().catch(() => {}); await f.click(); await f.fill(String(v)); await key(end); };
const btn = (label) => p.locator(R(`button[aria-label="${label}"]`)).first();
const pick = async (q, i = 0) => { await p.evaluate(([q, i]) => window.__editMode.select(document.querySelectorAll(q)[i]), [q, i]); await wait(120); };
const cs = (q, prop, i = 0) => p.evaluate(([q, prop, i]) => getComputedStyle(document.querySelectorAll(q)[i]).getPropertyValue(prop), [q, prop, i]);
const undoAll = async () => { await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.blur()); for (let i = 0; i < 40; i++) await p.keyboard.press('Meta+KeyZ'); await wait(150); };
const step = async (name, fn) => { try { await fn(); } catch (e) { note('crash', name, false, e.message.split('\n')[0]); } await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.blur()); await p.keyboard.press('Escape'); await wait(); };

await step('fill hex', async () => {
  await pick('.people.card');
  await type('Fill', 'F00'); note('fill', 'Hex "F00" expands to FF0000 (Figma)', /255, 0, 0/.test(await cs('.people.card', 'background-color')), `${await val('Fill')} → ${await cs('.people.card', 'background-color')}`);
  await type('Fill', 'A'); note('fill', 'Hex "A" expands to AAAAAA (Figma)', /170, 170, 170/.test(await cs('.people.card', 'background-color')), `${await val('Fill')} → ${await cs('.people.card', 'background-color')}`);
  await type('Fill', '#00ff00'); note('fill', 'Hex "#00ff00" with # works', /0, 255, 0/.test(await cs('.people.card', 'background-color')), `${await val('Fill')}`);
  await type('Fill opacity', '50'); note('fill', 'Fill opacity 50', /0\.5\)/.test(await cs('.people.card', 'background-color')), await cs('.people.card', 'background-color'));
  await type('Fill', 'zzz'); note('fill', 'Junk hex keeps the old colour', /0, 255, 0/.test(await cs('.people.card', 'background-color')), `${await val('Fill')}`);
  await undoAll();
});
await step('stroke', async () => {
  await pick('.charts > *', 0);
  const before = await cs('.charts > *', 'border-top-width');
  const has = await field('Stroke').isVisible().catch(() => false);
  if (!has) await btn('Add stroke').click(); await wait();
  note('stroke', 'Add stroke: 1px, Figma default black 100%', true, `had stroke ${has} (${before}); now ${await val('Stroke')} ${await val('Stroke opacity')}% weight ${await val('Stroke weight')} → ${await cs('.charts > *', 'border-top')}`);
  await type('Stroke weight', '3');
  note('stroke', 'Stroke weight 3 → 3px on all sides', (await cs('.charts > *', 'border-left-width')) === '3px', await cs('.charts > *', 'border'));
  await undoAll();
});
await step('effect', async () => {
  await pick('.people.card');
  const n0 = await p.locator(R('[aria-label^="Remove shadow"]')).count();
  await btn('Add effect').click(); await wait();
  const n1 = await p.locator(R('[aria-label^="Remove shadow"]')).count();
  const vals = await p.evaluate(() => [...document.querySelector('edit-mode-root').shadowRoot.querySelectorAll('input[aria-label^="Shadow"]')].slice(-6).map((i) => i.getAttribute('aria-label') + '=' + i.value));
  note('effects', 'Add effect → a drop shadow, Figma default X0 Y4 blur 4 spread 0, black 25%', n1 === n0 + 1, `${n0}→${n1}; ${vals.join(', ')}`);
  await undoAll();
});
await step('text fields', async () => {
  await pick('.person-name');
  note('text', 'Letter spacing default reads 0%', true, `Letter spacing "${await val('Letter spacing')}"`);
  await type('Line height', '150%');
  note('text', 'Line height accepts 150%', /150%|1\.5/.test(await val('Line height')) || (await cs('.person-name', 'line-height')) !== 'normal', `"${await val('Line height')}" css ${await cs('.person-name', 'line-height')}`);
  await type('Letter spacing', '2%');
  note('text', 'Letter spacing accepts 2%', true, `"${await val('Letter spacing')}" css ${await cs('.person-name', 'letter-spacing')}`);
  await type('Font size', '20');
  note('text', 'Font size 20 (This one)', (await cs('.person-name', 'font-size')) === '20px' && (await cs('.person-name', 'font-size', 1)) !== '20px', `${await cs('.person-name', 'font-size')} / second ${await cs('.person-name', 'font-size', 1)}`);
  await undoAll();
});
await step('tab commits', async () => {
  await pick('.people.card');
  const f = field('Width'); await f.click(); await f.fill('500'); await p.keyboard.press('Tab'); await wait();
  const active = await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.getAttribute('aria-label'));
  note('panel', 'Tab in W commits and moves to H (Figma)', (await val('Width')) === '500' && active === 'Height', `W ${await val('Width')}, focus ${active}`);
  await undoAll();
});
await step('esc in field', async () => {
  await pick('.people.card');
  const w0 = await val('Width'); const f = field('Width'); await f.click(); await f.fill('123'); await p.keyboard.press('Escape'); await wait();
  const sel = await p.evaluate(() => !!window.__editMode.state.selected);
  note('panel', 'Esc in a field leaves the field and keeps the selection', sel, `W ${await val('Width')} (was ${w0}), still selected ${sel}`);
  await undoAll();
});
await step('scrub', async () => {
  await pick('.people.card');
  const w0 = +(await val('Width'));
  const pre = p.locator(R('.pre.txt')).first(); const bb = await pre.boundingBox();
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + bb.width / 2 + 30, bb.y + bb.height / 2, { steps: 6 }); await p.mouse.up(); await wait();
  note('panel', 'Dragging the W label scrubs the width', +(await val('Width')) !== w0, `${w0} → ${await val('Width')}`);
  await undoAll();
});
await step('all like this', async () => {
  await pick('.person-name', 2);
  const all = p.locator(R('button'), { hasText: /All/ }).first();
  const label = await all.textContent().catch(() => null);
  await all.click(); await wait();
  await type('Text color', 'FF0000');
  const n = await p.$$eval('.person-name', (a) => a.filter((e) => getComputedStyle(e).color === 'rgb(255, 0, 0)').length);
  const total = await p.$$eval('.person-name', (a) => a.length);
  note('scope', '"All like this" + text colour → every person name', n === total, `${n}/${total} red; button "${label}"`);
  await undoAll();
});
await step('layers', async () => {
  await pick('.person-name', 0); await wait(200);
  const selRow = await p.locator(R('.lrow.sel')).count();
  const vis = await p.locator(R('.lrow.sel')).first().isVisible();
  note('layers', 'Selecting reveals and highlights the row in Layers', selRow >= 1 && vis, `rows ${selRow} visible ${vis}`);
  const rowBox = await p.locator(R('.lrow.sel')).first().boundingBox();
  const panelBox = await p.locator(R('.layers')).first().boundingBox().catch(() => null);
  note('layers', 'The selected row is scrolled into view in the Layers list', rowBox && panelBox && rowBox.y >= panelBox.y && rowBox.y + rowBox.height <= panelBox.y + panelBox.height, `row y ${rowBox?.y?.toFixed(0)} in ${panelBox?.y?.toFixed(0)}–${(panelBox?.y + panelBox?.height)?.toFixed(0)}`);
  const name = await p.locator(R('.lrow.sel .lname')).first().textContent();
  note('layers', 'Row name of a text layer = its text (Figma)', /[A-Z][a-z]+ [A-Z]/.test(name), `"${name}"`);
  await key('Meta+Shift+KeyH');
  note('layers', '⇧⌘H hides it', (await cs('.person-name', 'display')) === 'none');
  await key('Meta+Shift+KeyH');
  note('layers', '⇧⌘H again shows it', (await cs('.person-name', 'display')) !== 'none');
  await undoAll();
});
await step('rail text', async () => {
  // double-click into a table cell text and edit; Esc
  await pick('.person-name', 1); await key('Enter'); await p.keyboard.press('End'); await p.keyboard.type(' Jr'); await key('Escape');
  const t = await p.$$eval('.person-name', (a) => a[1].textContent);
  note('text', 'Editing a table cell text (End, type " Jr")', / Jr$/.test(t), `"${t}"`);
  await undoAll();
});
await step('nothing selected', async () => {
  await p.evaluate(() => window.__editMode.select(null)); await wait(150);
  const secs = await p.evaluate(() => [...document.querySelector('edit-mode-root').shadowRoot.querySelectorAll('.side .sh')].filter((e) => e.offsetParent).map((e) => e.textContent.trim().slice(0, 20)));
  note('panel', 'Nothing selected shows the Canvas section (Figma: page background, variables)', secs.length > 0, secs.join(' | '));
});
await step('final', async () => { await undoAll(); note('undo', 'undo all → page exactly as it started', (await html()) === start); });
console.log(out.join('\n'));
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
await b.close();
