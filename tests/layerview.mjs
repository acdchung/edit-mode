// Simpler layers (2026-12-20): a wrapper that paints nothing, has no effect and holds one thing
// starting at its top-left corner is skipped, whatever its display or position (util.js
// passThrough); resizing what it holds resizes it; Layers marks layers with effects, and a closed
// row with effects inside (util.js effectsOf). Fixture: common Tailwind/React wrapper patterns.
// Runs on the sample copy (5390).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
let fails = 0;
const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const p = await b.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); localStorage.removeItem('edit-mode:layers-raw'); } catch {} });
await p.goto('http://localhost:5390'); await p.waitForSelector('.signup');
await p.evaluate(() => {
  const s = document.createElement('section');
  s.className = 'fixture';
  s.style.cssText = 'position: relative; height: 260px; margin-top: 24px; background: #eee;';
  s.innerHTML = `
    <div class="seat-pos" style="position: absolute; left: 20px; top: 20px; width: 200px; height: 60px;">
      <div class="seat-card" style="position: absolute; inset: 0; display: flex; align-items: center; gap: 8px; background: #fff;">
        <span class="seat-name">Dan</span><span class="seat-money">$20</span>
      </div>
    </div>
    <div class="name-col" style="position: absolute; left: 260px; top: 20px; width: 160px; display: flex; flex-direction: column; background: #fafafa;">
      <span class="name-row" style="display: flex; align-items: center; gap: 8px;"><span class="name-text">Toby</span></span>
      <span class="sub">$40</span>
    </div>
    <div class="centered" style="position: absolute; left: 460px; top: 20px; width: 200px; display: flex; justify-content: center;"><span class="badge" style="background: #ddd;">Badge</span></div>
    <div class="faded" style="position: absolute; left: 20px; top: 120px; opacity: 0.5;"><div class="faded-card" style="width: 120px; height: 40px; background: #cde;"></div></div>
    <div class="clipper" style="position: absolute; left: 200px; top: 120px; overflow: hidden;"><div class="clipped" style="width: 120px; height: 40px; background: #dec;"></div></div>
    <div class="holder" style="position: absolute; left: 380px; top: 120px; width: 200px; height: 80px; display: flex; gap: 8px; background: #f4f4f4;">
      <div class="plain" style="width: 40px; height: 40px; background: #bbb;"></div>
      <div class="shadowed" style="width: 40px; height: 40px; background: #bbb; box-shadow: 0 2px 6px rgba(0,0,0,.3);"><span class="tilted" style="display: block; rotate: 8deg;">A</span></div>
    </div>`;
  document.querySelector('#root .page').append(s);
  for (const n of s.querySelectorAll('[style]')) n.style.cssText = n.style.cssText; // as React writes them (CSSOM form)
});
const html = () => p.$eval('#root', (e) => e.innerHTML.replace(/ style=""/g, ''));
const start = await html();
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(500);

const E = (q) => `document.querySelector('#root .fixture ${q}')`;
const pass = (q) => p.evaluate(`window.__editMode.layers.rowFor(${E(q)}) === null && !!${E(q)}`);
const parentOf = (q) => p.evaluate(`(() => { const em = window.__editMode; em.select(${E(q)}); return null; })()`)
  .then(() => p.keyboard.press('Escape')).then(() => p.waitForTimeout(150)).then(() => p.evaluate(() => window.__editMode.state.selected?.className));
const open = (q) => p.evaluate(`(() => { const em = window.__editMode; em.select(${E(q)}); })()`).then(() => p.waitForTimeout(250));

await open('.seat-name'); await open('.name-text'); await open('.faded-card'); await open('.clipped'); await open('.badge'); await open('.tilted');
await p.evaluate(() => window.__editMode.select(null)); await p.waitForTimeout(250);
check('a positioned box around a card that fills it: one layer (the box is skipped)', await pass('.seat-pos'));
check('…Esc from the card goes to the section, past the box', (await parentOf('.seat-card')) === 'fixture', await parentOf('.seat-card'));
check('a flex row around one name, with empty room after it: skipped', await pass('.name-row'));
check('…Esc from the name goes to the column', (await parentOf('.name-text')) === 'name-col', await parentOf('.name-text'));
check('a wrapper that centres its one child: still a frame', !(await pass('.centered')));
check('a wrapper with opacity: still a frame', !(await pass('.faded')));
check('a wrapper that clips: still a frame', !(await pass('.clipper')));

const fx = (q) => p.evaluate(`(() => { const r = window.__editMode.layers.rowFor(${E(q)}); const m = r?.querySelector('.lfx'); return m ? (m.classList.contains('inside') ? 'inside: ' : '') + m.title : ''; })()`);
await open('.faded'); await open('.shadowed'); await p.evaluate(() => window.__editMode.select(null)); await p.waitForTimeout(250);
check('Layers marks opacity', (await fx('.faded')) === 'Opacity 50%', await fx('.faded'));
check('…and a shadow', (await fx('.shadowed')) === 'Shadow', await fx('.shadowed'));
check('…not a plain layer or a clipping one', !(await fx('.plain')) && !(await fx('.clipper')), `${await fx('.plain')} | ${await fx('.clipper')}`);
// Close the holder: its row marks the effects inside (shadow, rotation).
await p.evaluate(`(() => { const r = window.__editMode.layers.rowFor(${E('.holder')}); r.querySelector('.caret').dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
await p.waitForTimeout(250);
check('a closed row with effects inside gets a faint mark', (await fx('.holder')) === 'inside: Effects on 2 layers inside', await fx('.holder'));
const clickMark = async () => { await p.evaluate(`window.__editMode.layers.rowFor(${E('.holder')}).querySelector('.lfx').click()`); await p.waitForTimeout(250); return p.evaluate(() => window.__editMode.state.selected?.className); };
const first = await clickMark();
check('…clicking it selects the first', first === 'shadowed', first);
await p.evaluate(() => window.__editMode.select(null)); await p.waitForTimeout(150);
await p.evaluate(`(() => { const r = window.__editMode.layers.rowFor(${E('.holder')}); if (r.getAttribute('aria-expanded') === 'true') r.querySelector('.caret').dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`);
await p.waitForTimeout(250);
const second = await clickMark();
check('…and the next one on the next click', second === 'tilted', second);
await open('.plain');
await p.evaluate(() => { const em = window.__editMode; em.changes.set(document.querySelector('#root .fixture .plain'), 'one', 'opacity', '0.6'); });
await p.waitForTimeout(300);
check('an opacity edit marks the row at once', (await fx('.plain')) === 'Opacity 60%', await fx('.plain'));

// Resizing the card resizes the skipped box it fills.
await open('.seat-card');
await p.evaluate(() => window.__editMode.panel.sizeOf(document.querySelector('#root .fixture .seat-card'), 'one', 'width', 300));
await p.waitForTimeout(200);
const sz = await p.evaluate(() => [document.querySelector('#root .fixture .seat-pos').offsetWidth, document.querySelector('#root .fixture .seat-card').offsetWidth, document.querySelector('#root .fixture .seat-card').style.width]);
check('resizing the card resizes the box it fills (the card still fills it)', sz[0] === 300 && sz[1] === 300 && !sz[2], JSON.stringify(sz));
check('…Push gets the width on the box', await p.evaluate(() => window.__editMode.changes.list().some((e) => e.property === 'width' && /seat-pos/.test(e.element))));
await open('.name-text');
await p.evaluate(() => window.__editMode.panel.sizeOf(document.querySelector('#root .fixture .name-text'), 'one', 'width', 90));
await p.waitForTimeout(200);
check('text that hugs in its row resizes itself, not the row', await p.evaluate(() => document.querySelector('#root .fixture .name-text').offsetWidth === 90 && document.querySelector('#root .fixture .name-row').offsetWidth === 160));

await p.locator('edit-mode-root .lraw').click(); await p.waitForTimeout(300);
check('"Show all layers" lists the skipped box', !(await pass('.seat-pos')));
await p.locator('edit-mode-root .lraw').click(); await p.waitForTimeout(200);
await p.evaluate(() => window.__editMode.select(null)); await p.waitForTimeout(100);
for (let i = 0; i < 20 && (await html()) !== start; i++) { await p.keyboard.press('Meta+z'); await p.waitForTimeout(80); }
{ const now = await html(); const i = [...now].findIndex((c, k) => c !== start[k]); check('⌘Z puts the page back', now === start, i < 0 ? '' : now.slice(i - 80, i + 120) + ' ||| ' + start.slice(i - 80, i + 120)); }
check('no page errors', errors.length === 0, errors.join(' | '));
await b.close();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
