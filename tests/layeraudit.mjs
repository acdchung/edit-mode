// Layer audit (2026-12-20): on any page, the Figma-view layer count and every one-child frame that's
// still shown, with what keeps it. Read-only: point it at any dev server, no Edit Mode needed.
// node layeraudit.mjs <url> [util.js to compare, e.g. an older copy from git show] [width] [height]
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const [url, util = new URL('../src/overlay/util.js', import.meta.url).pathname, w = '1280', h = '900'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: +w, height: +h } });
await p.goto(url, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
await p.addScriptTag({ type: 'module', content: readFileSync(util, 'utf8') + '\nwindow.__u = { passThrough, groupBox, visualKids };' });
await p.waitForFunction(() => window.__u);
const r = await p.evaluate(() => {
  const { passThrough, groupBox, visualKids } = window.__u;
  const NOT = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|LINK|META|BR|NEXT-ROUTE-ANNOUNCER|NEXTJS-PORTAL|EDIT-MODE-ROOT)$/;
  const keep = (k) => !NOT.test(k.tagName) && k.getClientRects().length && !(k.closest('svg') && k.closest('svg') !== k);
  let root = document.body;
  for (let kids = [...root.children].filter(keep); kids.length === 1; kids = [...root.children].filter(keep)) root = kids[0];
  const why = (el) => {
    const cs = getComputedStyle(el), out = [];
    if (/^(A|BUTTON|LABEL|FORM|FIELDSET|DETAILS|SUMMARY|UL|OL|LI|TABLE|svg)$/i.test(el.tagName)) out.push('control/list tag');
    if (!/^(block|flow-root)$/.test(cs.display)) out.push(`display ${cs.display}`);
    if (cs.position !== 'static') out.push(`position ${cs.position}`);
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none') out.push('fill');
    if (['Top','Right','Bottom','Left'].some((s) => parseFloat(cs[`border${s}Width`]))) out.push('border');
    if (['Top','Right','Bottom','Left'].some((s) => parseFloat(cs[`padding${s}`]))) out.push('padding');
    if (cs.boxShadow !== 'none') out.push('shadow');
    if (cs.overflow !== 'visible') out.push(`overflow ${cs.overflow}`);
    if (cs.opacity !== '1') out.push(`opacity ${cs.opacity}`);
    if (cs.transform !== 'none') out.push(`transform ${cs.transform.slice(0, 40)}`);
    if (cs.filter !== 'none') out.push('filter');
    const kid = visualKids(el, keep)[0], a = el.getBoundingClientRect(), k = kid.getBoundingClientRect();
    const d = Math.round(a.width - k.width) + '×' + Math.round(a.height - k.height);
    if (d !== '0×0') out.push(`bigger by ${d}`);
    return out.join(', ');
  };
  let layers = 0, maxDepth = 0; const singles = [];
  const walk = (n, depth) => {
    for (const k of visualKids(n, keep)) {
      layers++; maxDepth = Math.max(maxDepth, depth);
      const kids = visualKids(k, keep);
      if (kids.length === 1 && !groupBox(k)) singles.push(`${'  '.repeat(Math.min(depth, 12))}${k.tagName.toLowerCase()}.${[...k.classList].slice(0, 4).join('.')} — ${why(k)}`);
      walk(k, depth + 1);
    }
  };
  walk(root, 1);
  return { layers, maxDepth, singles };
});
console.log(`${url}: ${r.layers} layers, deepest ${r.maxDepth}, ${r.singles.length} one-child frames shown`);
for (const s of r.singles) console.log(s);
await b.close();
