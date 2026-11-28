// Shift+↑/↓ in a panel field: the field keeps the focus until you leave it (the user, 2026-11-24).
// Runs on the sample copy (5390).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = []; p.on('pageerror', e => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '0'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.cta-primary');
const html = () => p.$eval('#root', e => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(150);
const R = (q) => `edit-mode-root ${q}`;
const pick = async (q) => { await p.evaluate((q) => window.__editMode.select(document.querySelector(q)), q); await p.waitForTimeout(80); };
const btn = (label) => p.locator(R(`button[aria-label="${label}"]`)).first();
const focused = () => p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.getAttribute('aria-label') || null);
async function nudge(label, dir, expect) {
  const f = p.locator(R(`input[aria-label="${label}"]`)).first();
  await f.scrollIntoViewIfNeeded().catch(() => {});
  await f.click(); await p.waitForTimeout(60);
  const v0 = await f.inputValue();
  for (let i = 0; i < 3; i++) { await p.keyboard.press(`Shift+${dir > 0 ? 'ArrowUp' : 'ArrowDown'}`); await p.waitForTimeout(70); }
  const still = await focused();
  const v1 = await f.inputValue();
  check(`${label}: stays in the field through three Shift+${dir > 0 ? '↑' : '↓'}`, still === label, `focus: ${still}`);
  check(`${label}: ${v0} → ${expect}`, v1 === String(expect), `${v0} → ${v1}`);
  await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.activeElement?.blur()); await p.waitForTimeout(60);
}
await pick('.hero-title');
await nudge('Font size', 1, 74);
await nudge('Letter spacing', 1, 30);
await nudge('Opacity', -1, 70);
await nudge('Corner radius', 1, 30);
await btn('Type details').click(); await p.waitForTimeout(80);
await p.locator(R('.pop.details .checkrow')).click(); await p.waitForTimeout(80);
await nudge('Max lines', 1, 31);
await p.keyboard.press('Escape');
await pick('main .card');
await btn('Add fill').click(); await p.waitForTimeout(80);
await nudge('Fill opacity', -1, 70);
await btn('Add fill').click(); await p.waitForTimeout(80);
await nudge('Layer color opacity', -1, 70);
await btn('Add effect').click(); await p.waitForTimeout(80);
await nudge('Shadow X offset', 1, 30);
await nudge('Shadow color opacity', 1, 55);
await p.locator(R('.layers-list > .grad .kind')).click(); await p.waitForTimeout(80);
await p.locator(R('.pop .pop-item'), { hasText: 'Linear' }).first().click(); await p.waitForTimeout(100);
await nudge('Stop 1 position', 1, 30);
await p.locator(R('button[aria-label="Width sizing"]')).click(); await p.waitForTimeout(80);
await p.locator(R('.pop .pop-item'), { hasText: 'Add max width' }).click(); await p.waitForTimeout(80);
const mw = +(await p.locator(R('input[aria-label="Maximum width"]')).inputValue());
await nudge('Maximum width', -1, Math.round((mw - 30) * 10) / 10);
// One ⌘Z per field session, all the way back.
let n = 0; for (; n < 30 && (await html()) !== start; n++) { await p.keyboard.press('Meta+z'); await p.waitForTimeout(50); }
check('⌘Z all the way back', (await html()) === start, `${n} steps`);
// Leaving a nudged field by clicking away (2026-11-28): the edit stays, nothing else changes, one ⌘Z.
const at = (q) => p.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, q);
const same = async (q) => p.evaluate((q) => document.querySelector(q).getAttribute('style') || '', q);
async function nudgeThen(name, keys, leave) {
  const before = await html(), errs = errors.length;
  await pick('.hero-title');
  const f = p.locator(R('input[aria-label="Height"]')).first();
  const h0 = +(await f.inputValue());
  await f.click(); await p.waitForTimeout(60);
  for (const k of keys) { await p.keyboard.press(k); await p.waitForTimeout(40); }
  const edited = await html();
  const cta = await same('.cta-primary');
  await leave(); await p.waitForTimeout(150);
  check(`${name}: the field is left`, (await focused()) === null, `focus: ${await focused()}`);
  check(`${name}: no page error`, errors.length === errs, errors.slice(errs).join(' | '));
  check(`${name}: the edit stays (${h0} →)`, edited !== before && (await html()) === edited);
  check(`${name}: the other layer is untouched`, (await same('.cta-primary')) === cta);
  await p.keyboard.press('Meta+z'); await p.waitForTimeout(80);
  check(`${name}: one ⌘Z undoes it`, (await html()) === before);
}
const empty = async () => { await p.mouse.click(4, 990); await p.waitForTimeout(80); check('empty canvas: nothing selected', !(await p.evaluate(() => window.__editMode.state.selected))); };
await nudgeThen('↑ then empty canvas', ['ArrowUp', 'ArrowUp'], empty);
await nudgeThen('Shift+↓ then empty canvas', ['Shift+ArrowDown'], empty);
await nudgeThen('↑ then another layer', ['ArrowUp'], async () => { const c = await at('.cta-primary'); await p.keyboard.down('Meta'); await p.mouse.click(...c); await p.keyboard.up('Meta'); });
await nudgeThen('↑ then Enter', ['ArrowUp'], async () => { await p.keyboard.press('Enter'); });
// A value still being typed (math waits for Enter or leaving) lands on the layer it was typed for.
{
  const before = await html(); await pick('.hero-title');
  const f = p.locator(R('input[aria-label="Height"]')).first();
  await f.click(); await p.keyboard.press('Meta+a'); await p.keyboard.type('30*2'); await p.waitForTimeout(60);
  const cta = await same('.cta-primary'); const c = await at('.cta-primary');
  await p.keyboard.down('Meta'); await p.mouse.click(...c); await p.keyboard.up('Meta'); await p.waitForTimeout(120);
  check('30*2 then another layer: 60px on the first layer', /height: 60px/.test(await same('.hero-title')), await same('.hero-title'));
  check('30*2 then another layer: the other layer is untouched', (await same('.cta-primary')) === cta);
  await p.keyboard.press('Meta+z'); await p.waitForTimeout(80);
  check('30*2: one ⌘Z undoes it', (await html()) === before);
}
check('no page errors', !errors.length, errors.join(' | '));
console.log(results.join('\n'));
console.log(`${results.filter(r => r.startsWith('PASS')).length}/${results.length} passed`);
await b.close();
