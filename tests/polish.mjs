// The polish audit (2026-12-20): every surface of Edit Mode's own UI, in every state, measured at 2×.
// For each control it measures the space from each edge to the ink (text from cap top to baseline,
// icons by their drawn paths, chips/fields/switches by their painted box) and flags:
//   ends      unequal space at the two ends of a control or row
//   centre    content off-centre top to bottom, or one item in a row off the others' centre line
//   icons     icons of different sizes in one row
//   cut       text cut off (ellipsis, an input too narrow, clipped by a panel edge or the window)
//   overlap   siblings drawn over each other
//   scale     padding / margin / gap not on DESIGN.md's scale
//   tooltip   a tooltip that repeats what's already written on the control
// Runs on the sample copy (5390); never on the user's servers. Claude never runs: Push and status are faked.
// OUT=<dir> saves a 2× screenshot of each surface; COPY=<sample copy> resets its canvas.json at the end.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const URL = process.env.URL || 'http://localhost:5390';
const OUT = process.env.OUT;
if (OUT) mkdirSync(OUT, { recursive: true });
const TOL = 0.5; // CSS px: one device pixel at 2×
const SCALE = [0, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24]; // DESIGN.md › Spacing (2px steps up to 16, then 20/24)

const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
await ctx.addInitScript(() => { try { localStorage.setItem('edit-mode:layers', '1'); localStorage.removeItem('edit-mode:layers-width'); } catch {} });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('dialog', (d) => d.accept());

// Faked server answers (Claude never runs): status (undoable / running / failed) and push.
let fake = null;
await p.route('**/@edit-mode/status', async (route) => {
  if (!fake) return route.continue();
  const real = await (await route.fetch()).json();
  route.fulfill({ json: { ...real, ...fake } });
});
await p.route('**/@edit-mode/push', (route) => route.fulfill({ json: { id: 'polish-test' } }));

// ---------- What each surface is made of ----------
// sel: controls inside the shadow root; checks: which measurements apply. file: where it's built.
const RULES = {
  pill: [
    { sel: '.pill', file: 'main.js', checks: ['ends', 'centre', 'items'] },
    { sel: '.pill .toggle, .pill .act, .pill .status', file: 'main.js', checks: ['ends', 'centre', 'items'] },
    { sel: '.pill kbd, .pill .act .n', file: 'main.js', checks: ['ends', 'centre'] },
  ],
  tools: [
    { sel: '.tools', file: 'main.js', checks: ['ends', 'centre', 'items', 'icons'], frames: true }, // first icon to the start, "100%" to the end
    { sel: '.tools button', file: 'main.js', checks: ['ends', 'centre'], frames: true },
  ],
  zmenu: [
    { sel: '.zmenu:not(.cmenu) button', file: 'main.js', checks: ['ends', 'items'] },
    { sel: '.zmenu:not(.cmenu) kbd', file: 'main.js', checks: ['ends', 'centre'] },
  ],
  cmenu: [
    { sel: '.cmenu button:not(:disabled)', file: 'main.js', checks: ['ends', 'centre', 'items'] },
    { sel: '.cmenu button:disabled', file: 'main.js', checks: ['ends'] },
    { sel: '.cmenu kbd', file: 'main.js', checks: ['ends', 'centre'] },
  ],
  layers: [
    { sel: '.layers .lh', file: 'layers.js', checks: ['ends', 'centre', 'items', 'icons', 'column'], column: '.layers' },
    { sel: '.layers .lrow', file: 'layers.js', checks: ['centre', 'items', 'icons', 'column'], slots: true, column: '.layers' },
    { sel: '.layers .lbtn, .layers .lfx, .layers .caret:not(.none), .layers .licon', file: 'layers.js', checks: ['ends', 'centre'] },
  ],
  panel: [
    { sel: '.side .ph-row', file: 'panel.js', checks: ['items', 'icons', 'column'], slots: true, column: '.side' },
    { sel: '.side .sh, .side .sub', file: 'panel.js', checks: ['endsFull', 'items', 'icons', 'column'], slots: true, column: '.side' },
    { sel: '.side .row, .side .crow', file: 'panel.js', checks: ['endsFull', 'items', 'icons', 'column'], slots: true, column: '.side' },
    { sel: '.side .checkrow', file: 'panel.js', checks: ['items'] },
    { sel: '.side .seg button, .side .icon, .side .pick, .side .pbtn, .side .mbtn', file: 'panel.js', checks: ['ends', 'centre'] },
    { sel: '.side .field, .side .dd', file: 'panel.js', checks: ['endsFull', 'centre', 'items'] },
    { sel: '.side .foot, .side .foot > span', file: 'panel.js', checks: ['ends', 'centre', 'items'] },
    { sel: '.side kbd', file: 'panel.js', checks: ['ends', 'centre'] },
    { sel: '.side .mbtn', file: 'panel.js', checks: ['items'] },
  ],
  pop: [
    { sel: '.pop .pop-item:not(.off)', file: 'panel.js', checks: ['centre'] },
    { sel: '.pop .seg button, .pop .icon, .pop .pick', file: 'panel.js', checks: ['ends', 'centre'] },
    { sel: '.pop .field, .pop .var-item', file: 'panel.js', checks: ['endsFull', 'centre', 'items'] },
    { sel: '.pop .crow, .pop .checkrow', file: 'panel.js', checks: ['centre', 'items'] },
  ],
  dialog: [
    { sel: '.dialog .pbtn', file: 'main.js', checks: ['ends', 'centre', 'items'] },
    { sel: '.dialog kbd', file: 'main.js', checks: ['ends', 'centre'] },
    { sel: '.dialog .actions, .dialog .copyrow, .dialog .list li.design, .dialog .list li.design-width', file: 'main.js', checks: ['items'] },
    { sel: '.dialog .seg button, .dialog .list li .scope', file: 'main.js', checks: ['ends', 'centre'] },
  ],
  toast: [
    { sel: '.toast', file: 'main.js', checks: ['ends'] },
  ],
};

// ---------- The measuring, in the page ----------
// Returns findings for the rules, plus whole-surface checks under `roots` (cut, overlap, scale, tooltip).
function measure({ rules, roots, tol, scale }) {
  const sr = document.querySelector('edit-mode-root').shadowRoot;
  const out = [];
  // Entrances finished, endless ones (the spinner) held at their start, so nothing is measured mid-motion.
  const looping = sr.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity);
  for (const a of sr.getAnimations()) { if (looping.includes(a)) { a.pause(); a.currentTime = 0; } else try { a.finish(); } catch {} }
  const f2 = (n) => +n.toFixed(2);
  const shown = (el) => {
    if (!el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && +cs.opacity > 0.01;
  };
  const label = (el) => {
    const part = (n) => n.tagName.toLowerCase() + [...n.classList].filter((c) => !/^(on|sel|hov|open|in-sel)$/.test(c)).map((c) => '.' + c).join('');
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 3; n = n.parentElement) {
      parts.unshift(part(n));
      if (n.classList.length && parts.length > 1) break;
    }
    const text = (el.innerText || el.value || el.getAttribute('aria-label') || el.querySelector('[aria-label]')?.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return parts.join(' > ') + (text ? ` "${text}"` : '');
  };
  // Text metrics from the font itself: the cap height and the baseline in the content box.
  const cvs = document.createElement('canvas').getContext('2d');
  const fontOf = (cs) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const metric = new Map();
  const metricsOf = (cs) => {
    const key = fontOf(cs) + cs.letterSpacing;
    if (!metric.has(key)) {
      cvs.font = fontOf(cs);
      const m = cvs.measureText('H');
      metric.set(key, { cap: m.actualBoundingBoxAscent, asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent });
    }
    return metric.get(key);
  };
  const inkWidth = (cs, text) => {
    cvs.font = fontOf(cs);
    cvs.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
    const m = cvs.measureText(text);
    return { left: -m.actualBoundingBoxLeft, right: m.actualBoundingBoxRight, advance: m.width };
  };
  const alphaOf = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return 0; const v = m[1].split(/[,/]\s*|\s+/).filter(Boolean); return v.length > 3 ? +v[3] : 1; };
  const paints = (cs) => alphaOf(cs.backgroundColor) > 0.03 || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' ||
    ['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat(cs[`border${s}Width`]) > 0 && alphaOf(cs[`border${s}Color`]) > 0.03);
  const clipOf = (n, stop) => { // the visible part after overflow-clipping ancestors (up to stop's parent)
    let r = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    for (let a = n; a && a.nodeType === 1; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const q = a.getBoundingClientRect();
        if (cs.overflowX !== 'visible') { r.l = Math.max(r.l, q.left); r.r = Math.min(r.r, q.right); }
        if (cs.overflowY !== 'visible') { r.t = Math.max(r.t, q.top); r.b = Math.min(r.b, q.bottom); }
      }
      if (a === stop) break;
    }
    return r;
  };
  const clamp = (it, c) => ({ ...it, l: Math.max(it.l, c.l), r: Math.min(it.r, c.r), t: Math.max(it.t, c.t), b: Math.min(it.b, c.b) });
  function textInk(node, stop) {
    const t = node.nodeValue, s = t.search(/\S/);
    if (s < 0) return null;
    const e = t.trimEnd().length;
    const r = document.createRange(); r.setStart(node, s); r.setEnd(node, e);
    const rects = [...r.getClientRects()].filter((q) => q.width > 0);
    if (!rects.length) return null;
    const el = node.parentElement, cs = getComputedStyle(el), m = metricsOf(cs);
    let l = Infinity, rr = -Infinity, top = Infinity, bot = -Infinity;
    for (const q of rects) {
      l = Math.min(l, q.left); rr = Math.max(rr, q.right);
      const base = q.top + (q.height - (m.asc + m.desc)) / 2 + m.asc;
      top = Math.min(top, base - m.cap); bot = Math.max(bot, base);
    }
    const lines = new Set(rects.map((q) => Math.round(q.top))).size;
    return clamp({ l, r: rr, t: top, b: bot, kind: 'text', el, lines }, clipOf(el, stop));
  }
  function svgInk(svg, stop) { // what's drawn: the paths plus half the stroke (Lucide icons sit differently in their frames)
    const ctm = svg.getScreenCTM(); const k = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
    let l = Infinity, r = -Infinity, t = Infinity, bb = -Infinity;
    for (const g of svg.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse')) {
      const q = g.getBoundingClientRect();
      if (!q.width && !q.height) continue;
      const cs = getComputedStyle(g);
      const sw = cs.stroke !== 'none' ? (parseFloat(cs.strokeWidth) * k) / 2 : 0;
      l = Math.min(l, q.left - sw); r = Math.max(r, q.right + sw); t = Math.min(t, q.top - sw); bb = Math.max(bb, q.bottom + sw);
    }
    if (l === Infinity) return null;
    const box = svg.getBoundingClientRect();
    return clamp({ l, r, t, b: bb, kind: 'icon', el: svg, size: `${f2(box.width)}×${f2(box.height)}`, caret: !!svg.closest('.caret, .chev') }, clipOf(svg, stop));
  }
  function inputInk(el) {
    const cs = getComputedStyle(el), q = el.getBoundingClientRect();
    if (el.type === 'checkbox') return { l: q.left, r: q.right, t: q.top, b: q.bottom, kind: 'box', el };
    const v = el.value || el.placeholder;
    if (!v) return null;
    const w = inkWidth(cs, v), m = metricsOf(cs);
    const padL = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), padR = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth);
    const inner = q.width - padL - padR;
    const x0 = q.left + padL + (cs.textAlign === 'center' ? (inner - w.advance) / 2 : cs.textAlign === 'right' || cs.textAlign === 'end' ? inner - w.advance : 0) - el.scrollLeft;
    const base = q.top + q.height / 2 + (m.asc - m.desc) / 2;
    return { l: Math.max(x0, q.left + padL), r: Math.min(x0 + w.advance, q.right - padR), t: base - m.cap, b: base, kind: 'text', el };
  }
  function pseudoInk(el) {
    const res = [];
    for (const ps of ['::before', '::after']) {
      const cs = getComputedStyle(el, ps);
      if (cs.content === 'none' || cs.content === 'normal' || cs.display === 'none' || cs.position !== 'absolute' || !paints(cs)) continue;
      if (!/px$/.test(cs.left) || !/px$/.test(cs.top)) continue;
      const q = el.getBoundingClientRect(), ecs = getComputedStyle(el);
      const l = q.left + parseFloat(ecs.borderLeftWidth) + parseFloat(cs.left), t = q.top + parseFloat(ecs.borderTopWidth) + parseFloat(cs.top);
      res.push({ l, t, r: l + parseFloat(cs.width), b: t + parseFloat(cs.height), kind: 'box', el, pseudo: ps });
    }
    return res;
  }
  // Everything drawn inside a control. Painted children count as one box (a field, a chip, a switch).
  const SLOT = '.icon, .pick, .lbtn, .lfx, .sc-n';
  function inkOf(ctl, slots, frames) { // frames: icons by their frame and buttons' own fills left out (a bar of icon buttons)
    const items = [...pseudoInk(ctl)];
    const visit = (n) => {
      for (const c of n.childNodes) {
        if (frames && c.nodeType === 1 && c.tagName.toLowerCase() === 'svg' && shown(c)) { const q = c.getBoundingClientRect(); items.push({ l: q.left, r: q.right, t: q.top, b: q.bottom, kind: 'icon', el: c, size: `${f2(q.width)}×${f2(q.height)}` }); continue; }
        if (frames && c.nodeType === 1 && c.tagName === 'BUTTON' && shown(c)) { visit(c); continue; }
        if (slots && c.nodeType === 1 && c.matches(SLOT) && shown(c)) { const q = c.getBoundingClientRect(); items.push({ l: q.left, r: q.right, t: q.top, b: q.bottom, kind: 'slot', el: c }); continue; }
        if (c.nodeType === 3) { const t = textInk(c, ctl); if (t) items.push(t); continue; }
        if (c.nodeType !== 1 || !shown(c)) continue;
        if (c.tagName.toLowerCase() === 'svg') { const s = svgInk(c, ctl); if (s) items.push(s); continue; }
        if (c.tagName === 'INPUT' || c.tagName === 'TEXTAREA') { const s = inputInk(c); if (s) items.push(s); continue; }
        const cs = getComputedStyle(c);
        if (cs.position === 'absolute' && !paints(cs)) { visit(c); continue; }
        if (paints(cs)) { const q = c.getBoundingClientRect(); if (q.width && q.height) items.push(clamp({ l: q.left, r: q.right, t: q.top, b: q.bottom, kind: 'box', el: c }, clipOf(c, ctl))); continue; }
        items.push(...pseudoInk(c));
        visit(c);
      }
    };
    if (ctl.tagName === 'INPUT') { const s = inputInk(ctl); return s ? [s] : []; }
    visit(ctl);
    return items.filter((it) => it.r - it.l > 0.1 && it.b - it.t > 0.1);
  }
  const add = (check, el, file, detail) => out.push({ check, sel: label(el), file, detail });
  const columns = {};

  for (const rule of rules) {
    for (const el of sr.querySelectorAll(rule.sel)) {
      if (!shown(el)) continue;
      const bq = el.getBoundingClientRect(), ecs = getComputedStyle(el);
      const q = { left: bq.left + parseFloat(ecs.borderLeftWidth), right: bq.right - parseFloat(ecs.borderRightWidth), top: bq.top + parseFloat(ecs.borderTopWidth), bottom: bq.bottom - parseFloat(ecs.borderBottomWidth) };
      q.height = q.bottom - q.top;
      const items = inkOf(el, rule.slots, rule.frames);
      if (rule.checks.includes('column')) { // the centre of the last icon in the row, from the surface's right edge
        let last = [...el.querySelectorAll(SLOT + ', svg')].filter((n) => shown(n) && !n.closest('.caret, .field, .dd')).pop();
        last = last && (last.closest(SLOT) || last);
        const surf = el.closest(rule.column)?.getBoundingClientRect();
        if (last && surf) { const lq = last.getBoundingClientRect(); if (bq.right - parseFloat(ecs.paddingRight) - parseFloat(ecs.borderRightWidth) - lq.right < 4) (columns[rule.column] ||= []).push({ x: f2(surf.right - (lq.left + lq.right) / 2), el }); }
      }
      if (!items.length) continue;
      const wrapped = items.some((i) => i.lines > 1);
      const ink = { l: Math.min(...items.map((i) => i.l)), r: Math.max(...items.map((i) => i.r)), t: Math.min(...items.map((i) => i.t)), b: Math.max(...items.map((i) => i.b)) };
      const L = f2(ink.l - q.left), R = f2(q.right - ink.r), T = f2(ink.t - q.top), B = f2(q.bottom - ink.b);
      const reaches = !rule.checks.includes('endsFull') || R < 12; // a field: only when something sits at its right end
      if ((rule.checks.includes('ends') || rule.checks.includes('endsFull')) && reaches && !wrapped && Math.abs(L - R) >= 1) add(Math.abs(L - R) >= 1.5 ? 'ends' : 'near', el, rule.file, `left ${L} · right ${R}`);
      if (rule.checks.includes('centre') && !wrapped && Math.abs(T - B) > 2 * tol) add('centre', el, rule.file, `top ${T} · bottom ${B}`);
      const oneLine = items.every((a) => items.every((c) => Math.min(a.b, c.b) > Math.max(a.t, c.t) - 0.5)); // every item shares a line with every other
      if (rule.checks.includes('items') && items.length > 1 && oneLine && !wrapped) {
        // single-line rows only: every item's centre on the row's centre line
        const mid = (q.top + q.bottom) / 2;
        for (const it of items) {
          if (it.b - it.t > q.height - 0.5 && it.kind === 'box') continue; // full-height boxes (fields) are centred by being full height
          const off = f2((it.t + it.b) / 2 - mid);
          if (Math.abs(off) > tol) add('centre', it.el, rule.file, `${it.kind}${it.pseudo || ''} sits ${off > 0 ? off + ' below' : -off + ' above'} the centre of ${label(el)} (${f2(it.t - q.top)} above, ${f2(q.bottom - it.b)} below)`);
        }
      }
      if (rule.checks.includes('icons')) {
        const icons = inkOf(el).filter((i) => i.kind === 'icon' && !i.caret);
        const sizes = [...new Set(icons.map((i) => i.size))];
        if (sizes.length > 1) add('icons', el, rule.file, `icon sizes ${sizes.join(', ')}`);
      }
    }
  }

  for (const [surf, list] of Object.entries(columns)) {
    const xs = [...new Set(list.map((c) => c.x))].sort((a, b2) => a - b2);
    if (xs[xs.length - 1] - xs[0] >= 1) add('column', list.find((c) => c.x === xs[xs.length - 1]).el, surf, `the icons at the right ends of rows sit at ${xs.join(', ')}px from ${surf}'s edge (centres), not one column: ${xs.map((x) => label(list.find((c) => c.x === x).el)).join(' | ')}`);
  }

  // Whole-surface checks
  const seen = new Set();
  const once = (k) => (seen.has(k) ? false : (seen.add(k), true));
  for (const rootSel of roots) {
    for (const root of sr.querySelectorAll(rootSel)) {
      if (!shown(root)) continue;
      const rq = root.getBoundingClientRect();
      if (rq.left < -0.5 || rq.top < -0.5 || rq.right > innerWidth + 0.5 || rq.bottom > innerHeight + 0.5) add('cut', root, rootSel, `runs off the window (${f2(rq.left)}, ${f2(rq.top)} → ${f2(rq.right)}, ${f2(rq.bottom)})`);
      const all = [root, ...root.querySelectorAll('*')].filter((n) => !(n instanceof SVGElement) || n.tagName === 'svg');
      for (const el of all) {
        if (!shown(el)) continue;
        const cs = getComputedStyle(el);
        // cut: text cut short
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
        if ((el.tagName === 'INPUT' && el.type !== 'checkbox' && el.value) || (ownText && cs.overflowX !== 'visible')) {
          const full = (el.innerText || el.value || '').trim();
          if (!el.title) el.dispatchEvent(new PointerEvent('pointerenter')); // tooltips that appear only when cut off
          const told = el.title && el.title.trim().startsWith(full.replace(/…$/, '').slice(0, 20));
          if (el.scrollWidth > el.clientWidth + 0.5 && !told) add('cut', el, rootSel, `text needs ${el.scrollWidth}px, has ${el.clientWidth}px`);
        }
        // cut: drawn past the panel's edge
        if (el !== root && (ownText || el.tagName === 'svg' || el.tagName === 'INPUT')) {
          const c = clipOf(el.parentElement, root);
          const q = el.getBoundingClientRect();
          const past = Math.max(c.l - q.left, q.right - c.r, c.t - q.top, q.bottom - c.b);
          const scroller = [...(function* () { for (let a = el.parentElement; a && a !== root.parentElement; a = a.parentElement) yield a; })()].some((a) => /auto|scroll/.test(getComputedStyle(a).overflowY + getComputedStyle(a).overflowX));
          if (past > 0.5 && !scroller && !el.closest('.list:not(.open) li:nth-child(n + 5)')) add('cut', el, rootSel, `clipped by ${f2(past)}px at the edge`);
        }
        // overlap: in-flow siblings drawn over each other
        const kids = [...el.children].filter((k) => shown(k) && !/absolute|fixed/.test(getComputedStyle(k).position) && !(k instanceof SVGElement && k.tagName !== 'svg'));
        for (let i = 1; i < kids.length; i++) {
          const a = kids[i - 1].getBoundingClientRect(), c = kids[i].getBoundingClientRect();
          const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left), oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
          if (ox > 0.5 && oy > 0.5) add('overlap', kids[i], rootSel, `overlaps ${label(kids[i - 1])} by ${f2(ox)} × ${f2(oy)}`);
        }
        // scale: spacing values
        const props = [['padding', ['Top', 'Right', 'Bottom', 'Left'].map((s) => cs['padding' + s])], ['margin', ['Top', 'Right', 'Bottom', 'Left'].map((s) => cs['margin' + s])], ['gap', [cs.rowGap, cs.columnGap]]];
        const autoM = (s) => { try { return String(el.computedStyleMap().get('margin-' + s)) === 'auto'; } catch { return false; } };
        ['top', 'right', 'bottom', 'left'].forEach((s, i) => { if (autoM(s)) props[1][1][i] = '0px'; });
        if (el.tagName === 'KBD') props.pop();
        if (el.style.paddingLeft) props[0][1][3] = '0px'; // Layers indent: a step per depth, set inline
        for (const [prop, vals] of props) {
          const bad = vals.map((v) => parseFloat(v)).filter((v) => Number.isFinite(v) && !scale.includes(Math.abs(Math.round(v * 100) / 100)));
          if (prop === 'gap' && !/flex|grid/.test(cs.display)) continue;
          if (prop === 'margin' && el.tagName === 'svg') continue;
          if (bad.length && once(`scale|${label(el).replace(/ ".*$/, '')}|${prop}|${vals.join(' ')}`)) add('scale', el, rootSel, `${prop} ${prop === 'gap' ? `${cs.rowGap} / ${cs.columnGap}` : vals.join(' ')}`);
        }
        // tooltip: repeats the visible text, or the shortcut already shown on it
        const title = el.getAttribute('title');
        if (title) {
          const visible = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ');
          const shown2 = [...el.querySelectorAll('kbd')].map((k) => k.innerText.trim());
          const words = title.replace(/\s*\(.*\)\s*$/, '').trim();
          const truncated = el.scrollWidth > el.clientWidth + 0.5 || [...el.querySelectorAll('*')].some((k) => k.scrollWidth > k.clientWidth + 0.5 && getComputedStyle(k).overflowX !== 'visible');
          if (visible && words.toLowerCase() === visible.toLowerCase() && !truncated && once('tt|' + label(el))) add('tooltip', el, rootSel, `title "${title}" repeats the visible text`);
          else if (shown2.some((k) => title.includes(k)) && once('tt|' + label(el))) add('tooltip', el, rootSel, `title "${title}" repeats the shortcut shown on it`);
        }
      }
    }
  }
  for (const a of looping) a.play();
  return out;
}

// ---------- Driving ----------
const findings = [];
let surface = '';
async function audit(name, kinds, roots) {
  surface = name;
  await p.waitForTimeout(60);
  const rules = kinds.flatMap((k) => RULES[k]);
  const res = await p.evaluate(measure, { rules, roots, tol: TOL, scale: SCALE });
  for (const f of res) {
    const key = `${f.check}|${f.sel.replace(/ ".*$/, '')}|${f.detail.replace(/"[^"]*"/g, '')}`;
    const had = findings.find((x) => x.key === key);
    if (had) { had.n++; continue; }
    findings.push({ surface: name, key, n: 1, ...f });
  }
}
async function shot(name, sel, pad = 8) {
  if (!OUT) return;
  const loc = p.locator(`edit-mode-root ${sel}`).first();
  const bb = await loc.boundingBox().catch(() => null);
  if (!bb) return;
  const clip = { x: Math.max(0, bb.x - pad), y: Math.max(0, bb.y - pad), width: Math.min(1440, bb.width + pad * 2), height: Math.min(900, bb.height + pad * 2) };
  await p.screenshot({ path: join(OUT, `${name}.png`), clip });
}
const ui = (sel) => p.locator(`edit-mode-root ${sel}`).locator('visible=true');
async function clickUi(sel, i = 0) {
  const bb = await ui(sel).nth(i).boundingBox({ timeout: 2000 }).catch(() => null);
  if (!bb) throw new Error(`not on screen: ${sel}`);
  await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await p.waitForTimeout(120);
}
async function hoverUi(sel, i = 0) {
  const bb = await ui(sel).nth(i).boundingBox();
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await p.waitForTimeout(80);
}
const away = () => p.mouse.move(700, 880);
const esc = async (n = 1) => { for (let i = 0; i < n; i++) await p.keyboard.press('Escape'); await p.waitForTimeout(60); };
const selectEl = (q, i = 0) => p.evaluate(([q, i]) => window.__editMode.select(document.querySelectorAll(q)[i]), [q, i]);
const setStyle = (q, prop, v, i = 0) => p.evaluate(([q, prop, v, i]) => window.__editMode.changes.set(document.querySelectorAll(q)[i], 'one', prop, v), [q, prop, v, i]);
const PANEL = ['panel'];
const panelRoots = ['.side'];

await p.goto(URL);
await p.waitForSelector('.signup');
await p.evaluate(() => document.fonts.ready);

// --- The pill, off
await away();
await audit('pill off', ['pill'], ['.pill']);
await shot('pill-off', '.pill');

// --- The pill, off with Undo (a pass that can be undone)
fake = { last: { id: 'x', ok: true, undoable: true, files: ['src/App.jsx'] } };
await p.reload(); await p.waitForSelector('.signup'); await p.waitForTimeout(400);
await audit('pill off + Undo', ['pill'], ['.pill']);
await shot('pill-undo', '.pill');
await clickUi('.pill .act'); // the Undo dialog
await audit('Undo dialog', ['dialog'], ['.dialog']);
await shot('dialog-undo', '.dialog');
await clickUi('.dialog .pbtn.ghost');
fake = null;
await p.reload(); await p.waitForSelector('.signup'); await p.waitForTimeout(300);

// --- On: pill, toolbar, Layers, panel with nothing selected
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(500);
await away();
await audit('pill on (nothing to push)', ['pill'], ['.pill']);
await shot('pill-on', '.pill');
await audit('toolbar', ['tools'], ['.tools']);
await shot('tools', '.tools');
await audit('panel: nothing selected', PANEL, panelRoots);
await shot('panel-nothing', '.side');
await audit('layers', ['layers'], ['.layers']);
await shot('layers', '.layers');

// Toolbar states: a tool on, the zoom menu
await p.keyboard.press('KeyR'); await p.waitForTimeout(60);
await audit('toolbar (Rectangle on)', ['tools'], ['.tools']);
await shot('tools-rect', '.tools');
await p.keyboard.press('KeyV');
await clickUi('.tools .zoom-btn');
await audit('zoom menu', ['zmenu'], ['.zmenu:not(.cmenu)']);
await shot('zoom-menu', '.zmenu:not(.cmenu)');
await clickUi('.tools .zoom-btn');

// Colour menu from the canvas background (nothing selected)
await clickUi('.side .swatch');
await audit('colour menu (canvas background)', ['pop'], ['.pop']);
await shot('pop-color-canvas', '.pop');
await esc();

// --- A frame (auto layout) with fill, stroke and an effect: every section filled in
await setStyle('.signup', 'box-shadow', '0px 4px 12px 0px rgba(0, 0, 0, 0.2)');
await setStyle('.signup', 'border', '1px solid rgb(200, 200, 200)');
await setStyle('.signup', 'background-color', 'rgb(250, 250, 250)');
await setStyle('.signup', 'padding', '8px');
await selectEl('.signup');
await away();
await audit('pill on (3 to push)', ['pill'], ['.pill']);
await shot('pill-push', '.pill');
await audit('panel: frame', PANEL, panelRoots);
await shot('panel-frame', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 1e5));
await p.waitForTimeout(60);
await audit('panel: frame (scrolled)', PANEL, panelRoots);
await shot('panel-frame-bottom', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 0));
await audit('layers: selected row + effect mark', ['layers'], ['.layers']);
await shot('layers-selected', '.layers');

// Layers: hovering a row shows its lock and eye
{
  const rows = await ui('.layers .lrow').count();
  for (let i = 0; i < rows; i++) {
    if (await ui('.layers .lrow').nth(i).evaluate((r) => !r.classList.contains('sel') && !!r.querySelector('.caret:not(.none)'))) { await hoverUi('.layers .lrow', i); break; }
  }
  await audit('layers: hovered row', ['layers'], ['.layers']);
  await shot('layers-hover', '.layers');
  await away();
}

// Menus from the frame's panel: W sizing, the fill colour menu, the effect type, stroke sides
await clickUi('.side [aria-label="Width sizing"]');
await audit('menu: sizing', ['pop'], ['.pop']);
await shot('pop-sizing', '.pop');
await esc();
{
  const sw = ui('.side .swatch');
  const n = await sw.count();
  await clickUi('.side .swatch', n > 1 ? 1 : 0);
  await audit('colour menu (fill)', ['pop'], ['.pop']);
  await shot('pop-color-fill', '.pop');
  // its Variables / Recent tabs
  const tabs = ui('.pop .cp-tabs button');
  if (await tabs.count()) { await clickUi('.pop .cp-tabs button', 1); await audit('colour menu (Recent tab)', ['pop'], ['.pop']); await shot('pop-color-recent', '.pop'); }
  await esc();
}
if (await ui('.side [aria-label="Stroke sides"]').count()) {
  await clickUi('.side [aria-label="Stroke sides"]');
  await audit('menu: stroke sides', ['pop'], ['.pop']);
  await shot('pop-sides', '.pop');
  await esc();
}
{
  const fxKind = ui('.side .fx .dd');
  if (await fxKind.count()) {
    await clickUi('.side .fx .dd');
    await audit('menu: effect type', ['pop'], ['.pop']);
    await shot('pop-effect', '.pop');
    await esc();
  }
}

// --- Right-click menu on the frame
{
  const r = await p.evaluate(() => { const q = document.querySelector('.signup').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
  await p.mouse.click(r.x, r.y, { button: 'right' });
  await p.waitForTimeout(150);
  await away();
  await audit('right-click menu', ['cmenu'], ['.cmenu']);
  await shot('context-menu', '.cmenu');
  await esc();
}

// --- Text
await selectEl('.hero-title');
await away();
await audit('panel: text', PANEL, panelRoots);
await shot('panel-text', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 1e5));
await audit('panel: text (scrolled)', PANEL, panelRoots);
await shot('panel-text-bottom', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 0));
if (await ui('.side [aria-label="Type details"]').count()) {
  await clickUi('.side [aria-label="Type details"]');
  await audit('menu: type details', ['pop'], ['.pop']);
  await shot('pop-details', '.pop');
  await esc();
}
{
  const fontDd = ui('.side [aria-label="Fonts"]');
  if (await fontDd.count()) {
    await clickUi('.side [aria-label="Fonts"]');
    await p.waitForTimeout(300);
    await audit('menu: fonts', ['pop'], ['.pop']);
    await shot('pop-fonts', '.pop');
    await esc();
  }
}

// --- A gradient fill (the card thumbnail) and an image fill
await selectEl('.card-thumb');
await away();
await audit('panel: gradient', PANEL, panelRoots);
await shot('panel-gradient', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 1e5));
await audit('panel: gradient (scrolled)', PANEL, panelRoots);
await shot('panel-gradient-bottom', '.side');
await p.evaluate(() => document.querySelector('edit-mode-root').shadowRoot.querySelector('.pb').scrollTo(0, 0));
{
  const kind = ui('.side .dd.kind');
  if (await kind.count()) { await clickUi('.side .dd.kind'); await audit('menu: fill type', ['pop'], ['.pop']); await shot('pop-filltype', '.pop'); await esc(); }
}
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAB9oA/2ATHG3AAAAAElFTkSuQmCC';
await setStyle('.card-thumb', 'background-image', `url("data:image/png;base64,${PNG}")`, 1);
await setStyle('.card-thumb', 'background-size', 'cover', 1);
await selectEl('.card-thumb', 1);
await away();
await audit('panel: image', PANEL, panelRoots);
await shot('panel-image', '.side');

// --- Several selected
await selectEl('.card', 0);
await p.keyboard.press('Meta+a'); await p.waitForTimeout(150);
await away();
await audit('panel: several selected', PANEL, panelRoots);
await shot('panel-multi', '.side');
await esc(2);

// --- New design + a canvas copy, so the Push dialog has every kind of list
// Zoomed out and panned so the canvas and the Duplicate page button are clear of the panels.
await p.keyboard.press('Meta+Minus'); await p.keyboard.press('Meta+Minus'); await p.waitForTimeout(200);
await p.mouse.move(700, 500); await p.mouse.wheel(700, 0); await p.waitForTimeout(300);
{
  const area = await p.evaluate(() => { const r = document.querySelector('[data-em-canvas]').getBoundingClientRect(); return { x: r.left, y: r.top }; });
  await p.keyboard.press('KeyF');
  await p.mouse.move(area.x + 40, area.y + 40); await p.mouse.down(); await p.mouse.move(area.x + 100, area.y + 80, { steps: 4 }); await p.mouse.up();
  await p.waitForTimeout(300);
  await p.keyboard.press('KeyR');
  await p.mouse.move(area.x + 50, area.y + 50); await p.mouse.down(); await p.mouse.move(area.x + 70, area.y + 65, { steps: 3 }); await p.mouse.up();
  await p.waitForTimeout(400);
  // the rectangle, placed freely in a canvas frame: X/Y and Constraints
  await away();
  await audit('panel: placed on the canvas', PANEL, panelRoots);
  await shot('panel-canvas', '.side');
  if (await ui('.side .dd').filter({ hasText: /Left|Top/ }).count()) {
    await clickUi('.side .dd', await ui('.side .dd').evaluateAll((l) => l.findIndex((d) => /Left|Top/.test(d.textContent))));
    await audit('menu: constraints', ['pop'], ['.pop']);
    await shot('pop-constraints', '.pop');
    await esc();
  }
  await esc(2);
}
await clickUi('.dup-page');
await p.waitForTimeout(900);
await p.evaluate(() => { const c = document.querySelector('[data-em-canvas] .eyebrow'); if (c) window.__editMode.changes.set(c, 'one', 'color', 'rgb(200, 30, 30)'); });
await p.waitForTimeout(500);
await away();
await p.keyboard.press('Meta+Enter'); await p.waitForTimeout(400);
if (!(await ui('.dialog').count())) { await clickUi('.pill .act'); }
if (await ui('.dialog h4.sec').count() < 3) errors.push(`the Push dialog should list the page, the canvas copy and the new design: ${await ui('.dialog h4.sec').allInnerTexts()}`);
await audit('Push dialog', ['dialog'], ['.dialog']);
await shot('dialog-push', '.dialog');
if (await ui('.dialog .more').count() && await ui('.dialog .more').first().isVisible()) {
  await clickUi('.dialog .more');
  await audit('Push dialog (Show all)', ['dialog'], ['.dialog']);
  await shot('dialog-push-all', '.dialog');
}

// --- Pushing (faked: Claude never runs), then a failed run's toast
fake = { running: true };
await clickUi('.dialog .pbtn.primary');
await p.waitForTimeout(600);
await away();
await audit('pill pushing', ['pill'], ['.pill']);
await shot('pill-pushing', '.pill');
fake = { running: false, last: { id: 'polish-test', ok: false, error: 'Claude stopped before finishing. Your edits are still here.' } };
await p.waitForTimeout(1600);
await audit('toast (error)', ['toast'], ['.toast']);
await shot('toast-error', '.toast');
fake = null;

// --- A plain toast (⌘C) and the Discard dialog
await selectEl('.hero-title');
await p.keyboard.press('Meta+c'); await p.waitForTimeout(250);
await away();
await audit('toast', ['toast'], ['.toast']);
await shot('toast', '.toast');
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(300);
await audit('Discard dialog', ['dialog'], ['.dialog']);
await shot('dialog-discard', '.dialog');

// ---------- Clean up: discard, empty the canvas ----------
await clickUi('.dialog .pbtn.primary'); await p.waitForTimeout(300);
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(500);
await p.evaluate(() => { document.querySelector('[data-em-canvas]')?.replaceChildren(); });
await p.waitForTimeout(700);
await p.keyboard.press('Alt+KeyE'); await p.waitForTimeout(300);
if (process.env.COPY) writeFileSync(join(process.env.COPY, '.editmode/canvas.json'), '{"html":""}');
await b.close();

// ---------- Report ----------
const order = ['ends', 'centre', 'column', 'icons', 'cut', 'overlap', 'scale', 'tooltip', 'near'];
findings.sort((a, b2) => order.indexOf(a.check) - order.indexOf(b2.check));
const notes = findings.filter((f) => f.check === 'near');
findings.splice(0, findings.length, ...findings.filter((f) => f.check !== 'near'));
for (const f of notes) console.log(`note  ends 1–1.5px apart: ${f.sel}  — ${f.detail}  [${f.surface}]${f.n > 1 ? `  ×${f.n}` : ''}`);
for (const f of findings) console.log(`FAIL  ${f.check.padEnd(7)} ${f.sel}  — ${f.detail}  [${f.surface} · ${f.file}]${f.n > 1 ? `  ×${f.n}` : ''}`);
if (errors.length) console.log('page errors:', errors);
console.log(findings.length || errors.length ? `\n${findings.length} findings${errors.length ? `, ${errors.length} page errors` : ''}` : '\nall clean');
process.exit(findings.length || errors.length ? 1 : 0);
