// The Layers panel (left side): the page's element tree, like Figma's.
//
// Rows are rebuilt from the DOM whenever it changes (edits, undo/redo,
// React re-renders), so there's no separate model to fall out of sync.
// Order is DOM order, top to bottom, which matches how a page reads
// (Figma lists the topmost layer first; on a web page that's usually last).

import { NOT_LAYER, canvasArea, describe, effectsOf, friendlyName, layerView, onCanvas, visualKids, visualParent } from './util.js';
import { isRich, isText, textOf } from './changes.js';
import { ICON } from './icons.js';

const INDENT = 14;

const h = (tag, cls, html) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html != null) el.innerHTML = html;
  return el;
};

export function createLayers({ state, changes, host, pageRoot, select, selectAll, onToggle, duplicatePage, canvasReceives, moveOnCanvas }) {
  const el = h('div', 'layers glassy');
  el.hidden = true;
  el.innerHTML = `<div class="lh"><span>Layers</span><button class="lbtn lraw" aria-pressed="false" title="Show all layers (the code's own tree)" aria-label="Show all layers">${ICON.listTree}</button></div><div class="lb" role="tree"></div><div class="ldrop" hidden></div><div class="lresize" title="Drag to resize · double-click to reset"></div>`;

  // Drag the right edge to resize (Figma); the width is remembered per browser.
  const WIDTH_KEY = 'edit-mode:layers-width';
  const DEFAULT_W = 240;
  const clampW = (w) => Math.min(520, Math.max(200, Math.round(w)));
  const setWidth = (w) => {
    el.style.width = `${w}px`;
    try { w === DEFAULT_W ? localStorage.removeItem(WIDTH_KEY) : localStorage.setItem(WIDTH_KEY, String(w)); } catch {}
  };
  try { const saved = +localStorage.getItem(WIDTH_KEY); if (saved) el.style.width = `${clampW(saved)}px`; } catch {}
  const grip = el.querySelector('.lresize');
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = el.getBoundingClientRect().width;
    el.classList.add('resizing');
    const move = (ev) => setWidth(clampW(w0 + ev.clientX - x0));
    const up = () => {
      el.classList.remove('resizing');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => setWidth(DEFAULT_W));
  // "Show all layers": the code's own tree, wrappers included (for developers). Remembered per browser.
  const RAW_KEY = 'edit-mode:layers-raw';
  const rawBtn = el.querySelector('.lraw');
  const setRaw = (on) => {
    layerView.raw = on;
    rawBtn.classList.toggle('on', on);
    rawBtn.setAttribute('aria-pressed', String(on));
    try { on ? localStorage.setItem(RAW_KEY, '1') : localStorage.removeItem(RAW_KEY); } catch {}
    dirty = true;
  };
  rawBtn.addEventListener('click', () => setRaw(!layerView.raw));
  const body = el.querySelector('.lb');
  const dropLine = el.querySelector('.ldrop');

  const expanded = new WeakSet();
  const seen = new WeakSet(); // tops already opened once by default (after that, the user decides)
  let rows = []; // [{ el, row, depth }]
  const rowOf = new WeakMap();
  let dirty = true;
  let lastSel = null;
  let lastMulti = 0;
  let lastMark = null; // [selected, hovered, multi] last drawn
  let anchor = null; // where a Shift-click range starts
  let drag = null;
  let rowHover = null; // the element hovered through a row (rows get replaced on rebuild)
  try { if (localStorage.getItem(RAW_KEY) === '1') setRaw(true); } catch {}

  // ---------- What's a layer ----------
  const hiddenByUs = (n) => changes.hidden(n);
  const isLocked = (n) => { for (let x = n; x && x !== document.body; x = x.parentElement) if (state.locked.has(x)) return true; return false; };

  // Children in the Figma view: wrappers you can't see are opened up (util.js › passThrough).
  function kidsOf(n, underHidden) {
    return visualKids(n, (k) => {
      if (k === host || k.dataset?.emGone != null || NOT_LAYER.test(k.tagName) || k.closest('svg') !== k && k.closest('svg')) return false;
      if (k.getClientRects().length || hiddenByUs(k)) return true;
      return underHidden && getComputedStyle(k).display !== 'none';
    });
  }
  const leafOf = (n) => n.tagName.toLowerCase() === 'svg' || n instanceof SVGElement;

  function nameOf(n) {
    if (n === pageRoot()) return 'Page'; // the app's root element, like a Figma page
    if (n === canvasArea()) return 'Canvas';
    if (n.dataset.emName) return n.dataset.emName; // a canvas frame's name ("Page", "Page copy")
    const kind = { frame: 'Frame', rectangle: 'Rectangle', ellipse: 'Ellipse', image: 'Image', group: 'Group' }[n.dataset.emKind];
    if (kind) return kind; // drawn on the canvas
    const tag = n.tagName.toLowerCase();
    if (n.dataset.emNew && !n.children.length && !isText(n)) return n.style.borderRadius === '50%' ? 'Ellipse' : 'Rectangle';
    const text = isText(n) ? textOf(n).replace(/\s+/g, ' ').trim() : isRich(n) ? n.textContent.replace(/\s+/g, ' ').trim() : '';
    if (text) return text.length > 40 ? text.slice(0, 40) + '…' : text;
    if (tag === 'img') return n.alt || 'Image';
    if (n.dataset.emNew) return 'Frame';
    if (tag === 'svg') return n.classList[0] || 'Vector';
    if (tag === 'input' && !n.classList.length) return n.placeholder || 'Input';
    return friendlyName(n);
  }

  function iconOf(n) {
    const tag = n.tagName.toLowerCase();
    if (n.dataset.emKind === 'frame') return /flex/.test(getComputedStyle(n).display) ? (getComputedStyle(n).flexDirection.startsWith('column') ? ICON.stackCol : ICON.stackRow) : ICON.frame;
    if (n.dataset.emKind === 'rectangle') return ICON.rect;
    if (n.dataset.emKind === 'ellipse') return ICON.ellipse;
    if (n.dataset.emKind === 'image') return ICON.image;
    if (n.dataset.emKind === 'group') return ICON.group;
    if (tag === 'svg') return ICON.vector;
    if (/^(img|picture|video)$/.test(tag)) return ICON.image;
    if (isText(n) || isRich(n)) return ICON.text;
    if (n.dataset.emNew && !n.children.length) return n.style.borderRadius === '50%' ? ICON.ellipse : ICON.rect;
    const cs = getComputedStyle(n);
    if (/flex/.test(cs.display)) return cs.flexDirection.startsWith('column') ? ICON.stackCol : ICON.stackRow;
    return n.children.length ? ICON.frame : ICON.rect;
  }

  // Effects (util.js effectsOf: opacity, shadow, blur, blend, mask, rotate or scale) are easy to
  // lose in a deep tree, so their rows carry a mark. A closed row with effects somewhere inside gets
  // a faint one; clicking it selects those layers one after another.
  const fxOf = (n) => (n === canvasArea() ? [] : effectsOf(getComputedStyle(n)));
  const fxInside = (n) => [...n.querySelectorAll('*')].filter((d) => d !== host && !NOT_LAYER.test(d.tagName) &&
    !(d.closest('svg') && d.closest('svg') !== d) && onCanvas(d) === (n === canvasArea() || onCanvas(n)) &&
    d.getClientRects().length && fxOf(d).length);
  const fxTurn = new WeakMap();
  function fxMark(n, fx, inside) {
    const list = fx.length ? [n, ...inside] : inside;
    if (!list.length) return null;
    const mark = h('button', 'lfx' + (fx.length ? '' : ' inside'), ICON.effects);
    mark.title = fx.length ? fx.join(', ') : `Effects on ${inside.length} ${inside.length === 1 ? 'layer' : 'layers'} inside`;
    mark.setAttribute('aria-label', fx.length ? `Effects: ${fx.join(', ')}` : mark.title);
    mark.addEventListener('pointerdown', (e) => e.stopPropagation());
    mark.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = fxTurn.get(n) ?? 0;
      fxTurn.set(n, i + 1);
      select(list[i % list.length]);
    });
    return mark;
  }

  // ---------- Build ----------
  function build() {
    dirty = false;
    const root = pageRoot();
    const scroll = body.scrollTop;
    body.textContent = '';
    rows = [];
    // The hovered row is about to be replaced without a pointerleave: drop its
    // hover so the outline on the page doesn't get stuck.
    if (rowHover && state.hovered === rowHover) state.hovered = null;
    rowHover = null;
    if (!root || root === document.body) {
      for (const k of kidsOf(document.body, false)) add(k, 0, false);
    } else {
      if (!seen.has(root)) { seen.add(root); expanded.add(root); }
      add(root, 0, false);
    }
    // The design canvas beside the page: its own section, open by default.
    const area = canvasArea();
    if (area) {
      if (!seen.has(area)) { seen.add(area); expanded.add(area); }
      add(area, 0, false);
    }
    body.scrollTop = scroll;
    lastMark = null;
    mark();
  }

  function add(n, depth, underHidden) {
    const hidden = underHidden || hiddenByUs(n);
    const kids = leafOf(n) ? [] : kidsOf(n, hidden);
    const open = kids.length && expanded.has(n);
    const row = h('div', 'lrow');
    row.setAttribute('role', 'treeitem');
    row.style.paddingLeft = `${4 + depth * INDENT}px`;
    row.title = describe(n);
    row.classList.toggle('dim', hidden);
    row.classList.toggle('locked', state.locked.has(n));
    const caret = h('span', 'caret' + (kids.length ? '' : ' none') + (open ? ' open' : ''), kids.length ? ICON.caret : '');
    const iconHtml = iconOf(n);
    const icon = h('span', 'licon', iconHtml);
    const name = h('span', 'lname');
    name.textContent = nameOf(n);
    const lock = h('button', 'lbtn lock' + (state.locked.has(n) ? ' on' : ''), state.locked.has(n) ? ICON.lock : ICON.unlock);
    lock.title = state.locked.has(n) ? 'Unlock' : 'Lock';
    const eye = h('button', 'lbtn eye' + (hiddenByUs(n) ? ' on' : ''), hiddenByUs(n) ? ICON.eyeOff : ICON.eye);
    eye.title = hiddenByUs(n) ? 'Show' : 'Hide';
    // The Canvas row is a section header: open/close only (no hide, lock, select or drag).
    if (n === canvasArea()) {
      const dup = h('button', 'lbtn dup', ICON.copy);
      dup.title = 'Duplicate the page onto the canvas';
      dup.setAttribute('aria-label', 'Duplicate page');
      dup.addEventListener('pointerdown', (e) => e.stopPropagation());
      dup.addEventListener('click', (e) => { e.stopPropagation(); duplicatePage(); });
      row.append(caret, icon, name, dup);
    }
    const fx = fxOf(n);
    const fxBtn = n === canvasArea() ? null : fxMark(n, fx, kids.length && !open ? fxInside(n) : []);
    if (n !== canvasArea()) row.append(caret, icon, name, ...(fxBtn ? [fxBtn] : []), lock, eye);
    if (kids.length) row.setAttribute('aria-expanded', String(!!open));
    body.append(row);
    const entry = { el: n, row, depth, hidden: hiddenByUs(n), icon: iconHtml, fx: fx.join() };
    rows.push(entry);
    rowOf.set(n, entry);

    caret.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    caret.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!kids.length) return;
      const next = !expanded.has(n);
      if (e.altKey) for (const d of [n, ...n.querySelectorAll('*')]) next ? expanded.add(d) : expanded.delete(d); // ⌥-click: all the way down
      else next ? expanded.add(n) : expanded.delete(n);
      build();
    });
    for (const b of [lock, eye]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
    lock.addEventListener('click', (e) => { e.stopPropagation(); toggleLock(n); });
    eye.addEventListener('click', (e) => { e.stopPropagation(); toggleHidden(n); });
    // The Canvas row is a header, not a layer: hovering it outlines nothing (like a page in Figma's Pages list).
    if (n !== canvasArea()) row.addEventListener('pointerenter', () => { if (!drag) state.hovered = rowHover = n; });
    row.addEventListener('pointerleave', () => { if (!drag && state.hovered === n) state.hovered = rowHover = null; });
    row.addEventListener('pointerdown', (e) => pressRow(e, entry));

    if (open) for (const k of kids) add(k, depth + 1, hidden);
  }

  // Selection, hover and multi-selection marks, without rebuilding.
  function mark() {
    // state.multi is replaced (never mutated) on every selection change.
    const { selected, hovered, multi } = state;
    if (lastMark && lastMark[0] === selected && lastMark[1] === hovered && lastMark[2] === multi) return;
    lastMark = [selected, hovered, multi];
    for (const r of rows) {
      const picked = state.multi.includes(r.el);
      r.row.classList.toggle('sel', picked);
      r.row.classList.toggle('in-sel', !picked && state.multi.some((m) => m.contains(r.el)));
      r.row.classList.toggle('hov', r.el === state.hovered && !picked);
      r.row.setAttribute('aria-selected', String(picked));
    }
  }

  // Open the tree down to the selection and scroll it into view.
  function reveal(n, others = []) {
    let changed = false;
    for (const m of [n, ...others]) {
      for (let x = m.parentElement; x && x !== document.body; x = x.parentElement) {
        if (!expanded.has(x)) { expanded.add(x); changed = true; }
      }
    }
    if (changed || !rowOf.get(n) || !rows.includes(rowOf.get(n))) build();
    const r = rowOf.get(n);
    if (!r) return;
    const top = r.row.offsetTop;
    const bottom = top + r.row.offsetHeight;
    if (top < body.scrollTop) body.scrollTop = top - 8;
    else if (bottom > body.scrollTop + body.clientHeight) body.scrollTop = bottom - body.clientHeight + 8;
  }

  // Called from the overlay's animation frame.
  function sync() {
    if (el.hidden) return;
    if (dirty && !drag) build();
    // Open the tree to every selected element (Shift-click adds reveal too).
    const multiKey = state.multi.length;
    if (state.selected !== lastSel || multiKey !== lastMulti) {
      lastSel = state.selected;
      lastMulti = multiKey;
      if (lastSel?.isConnected) reveal(state.multi.at(-1)?.isConnected ? state.multi.at(-1) : lastSel, state.multi.filter((m) => m.isConnected));
    }
    mark();
  }

  // Rebuild after anything changes the page.
  // Inline style edits (resizing, scrubbing a field) fire every frame; rebuild
  // only when they change what a row shows: hidden, or its layout icon.
  const observer = new MutationObserver((list) => {
    if (dirty) return;
    dirty = list.some((m) => {
      if (m.attributeName !== 'style') return true;
      const r = rowOf.get(m.target);
      return !!r && rows.includes(r) && (hiddenByUs(m.target) !== r.hidden || iconOf(m.target) !== r.icon || fxOf(m.target).join() !== r.fx);
    });
  });
  const watch = (on) => {
    if (on) observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    else observer.disconnect();
  };

  // ---------- Clicks ----------
  function pressRow(e, entry) {
    if (e.button !== 0) return;
    e.preventDefault();
    const n = entry.el;
    if (n === canvasArea()) { // section header: a click opens or closes it
      expanded.has(n) ? expanded.delete(n) : expanded.add(n);
      build();
      return;
    }
    if (e.shiftKey && anchor && rows.some((r) => r.el === anchor)) {
      const a = rows.findIndex((r) => r.el === anchor);
      const b = rows.indexOf(entry);
      const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.el);
      selectAll(range.filter((x) => !range.some((y) => y !== x && y.contains(x))));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      anchor = n;
      const has = state.multi.includes(n);
      const next = has ? state.multi.filter((x) => x !== n) : [...state.multi.filter((x) => !x.contains(n) && !n.contains(x)), n];
      if (next.length) selectAll(next); else select(null);
      return;
    }
    anchor = n;
    const keep = state.multi.length > 1 && state.multi.includes(n);
    if (!keep) select(n);
    drag = { el: n, x: e.clientX, y: e.clientY, started: false, keep, drop: null };
    el.setPointerCapture(e.pointerId);
  }

  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      if (drag.el === pageRoot()) return; // the page itself stays put
      drag.started = true;
      el.classList.add('dragging');
    }
    drag.drop = dropAt(e.clientX, e.clientY);
    showDrop(drag.drop);
    state.hovered = drag.drop?.container ?? null;
  });

  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    el.classList.remove('dragging');
    dropLine.hidden = true;
    showDrop(null);
    state.hovered = null;
    if (!d.started) { if (d.keep && e.type === 'pointerup') select(d.el); return; }
    if (e.type !== 'pointerup' || !d.drop) { dirty = true; return; }
    if (d.drop.canvas) { // on the canvas: into or out of any frame (main.js does the move)
      const els = d.keep ? state.multi.filter((k) => onCanvas(k)) : [d.el];
      if (moveOnCanvas(els, d.drop.container, { anchor: d.drop.anchor })) expanded.add(d.drop.container);
      if (els.length > 1) selectAll(els); else select(d.el);
      dirty = true;
      return;
    }
    const { container, toIndex } = d.drop;
    const others = [...container.children].filter((k) => k !== d.el);
    if (container !== d.el.parentElement || others[toIndex] !== d.el.nextElementSibling) {
      changes.batch(null, () => changes.move(d.el, state.scope, toIndex, container));
      expanded.add(container);
    }
    select(d.el);
    dirty = true;
  };
  el.addEventListener('pointerleave', () => { if (!drag && rowHover && state.hovered === rowHover) state.hovered = rowHover = null; });
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  // Where a dragged row would land. On the live page a drag only reorders:
  // before or after a sibling in the same frame as you see it here (its
  // siblings may sit in different code parents across a skipped wrapper).
  // Moving into another frame changes structure: that's the canvas's job.
  function dropAt(x, y) {
    const moving = drag.el;
    if (onCanvas(moving)) return canvasDropAt(y, moving);
    const root = pageRoot();
    const frame = visualParent(moving, root);
    const hitRow = rows.find((r) => { const b = r.row.getBoundingClientRect(); return y >= b.top && y < b.bottom; })
      ?? (y > body.getBoundingClientRect().bottom - 4 ? rows[rows.length - 1] : null);
    if (!frame || !hitRow) return null;
    const sibs = kidsOf(frame, false).filter((k) => k !== moving);
    if (!sibs.length) return null;
    const spot = (s, after) => {
      const others = [...s.parentElement.children].filter((k) => k !== moving);
      return { container: s.parentElement, toIndex: others.indexOf(s) + (after ? 1 : 0) };
    };
    // Just below the frame's own (open) row: first among its children.
    if (hitRow.el === frame) {
      const b = hitRow.row.getBoundingClientRect();
      return (y - b.top) / b.height > 0.5 && expanded.has(frame) ? { ...spot(sibs[0], false), row: hitRow, where: 'first' } : null;
    }
    if (!sibs.includes(hitRow.el)) return null; // inside another frame, or another level
    const b = hitRow.row.getBoundingClientRect();
    const after = (y - b.top) / b.height >= 0.5;
    // "After" an open frame: the line goes below everything inside it.
    let lineRow = hitRow;
    if (after) for (let i = rows.indexOf(hitRow) + 1; i < rows.length && rows[i].depth > hitRow.depth; i++) lineRow = rows[i];
    return { ...spot(hitRow.el, after), row: hitRow, lineRow, where: after ? 'after' : 'before' };
  }


  // On the canvas, rows move anywhere (Figma): the middle of a frame's row
  // drops into it; its top or bottom edge, before or after it.
  function canvasDropAt(y, moving) {
    const hitRow = rows.find((r) => { const b = r.row.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
    if (!hitRow || hitRow.el === moving || moving.contains(hitRow.el) || !onCanvas(hitRow.el) && hitRow.el !== canvasArea()) return null;
    const b = hitRow.row.getBoundingClientRect();
    const f = (y - b.top) / b.height;
    const els = [moving];
    if (canvasReceives(hitRow.el, els) && (hitRow.el === canvasArea() || (f > 0.25 && f < 0.75))) {
      return { canvas: true, container: hitRow.el, anchor: undefined, row: hitRow, where: 'into' };
    }
    const parent = hitRow.el.parentElement;
    if (!canvasReceives(parent, els)) return null;
    const after = f >= 0.5;
    let lineRow = hitRow;
    if (after) for (let i = rows.indexOf(hitRow) + 1; i < rows.length && rows[i].depth > hitRow.depth; i++) lineRow = rows[i];
    let next = hitRow.el.nextElementSibling;
    while (next === moving) next = next.nextElementSibling;
    return { canvas: true, container: parent, anchor: after ? next : hitRow.el, row: hitRow, lineRow, where: after ? 'after' : 'before' };
  }

  function showDrop(drop) {
    for (const r of el.querySelectorAll('.lrow.into')) r.classList.remove('into');
    if (drop?.where === 'into') { dropLine.hidden = true; drop.row.row.classList.add('into'); return; }
    dropLine.hidden = !drop;
    if (dropLine.hidden) return;
    const box = el.getBoundingClientRect();
    const b = drop.row.row.getBoundingClientRect();
    const depth = drop.where === 'first' ? drop.row.depth + 1 : drop.row.depth;
    const y = drop.where === 'before' ? b.top : (drop.lineRow ?? drop.row).row.getBoundingClientRect().bottom;
    dropLine.style.top = `${y - box.top - 1}px`;
    dropLine.style.left = `${4 + depth * INDENT + 18}px`;
  }

  // ---------- Hide and lock ----------
  function toggleHidden(n) {
    if (hiddenByUs(n)) {
      if (changes.has(n, 'one', 'display')) changes.revert(n, 'one', 'display');
      else changes.set(n, 'one', 'display', '');
    } else changes.set(n, 'one', 'display', 'none');
    dirty = true;
  }

  // Lock is overlay-only (Figma: can't be picked on the canvas). Not pushed.
  function toggleLock(n) {
    if (state.locked.has(n)) state.locked.delete(n); else state.locked.add(n);
    dirty = true;
  }

  // ---------- Open / close ----------
  function setOpen(open) {
    el.hidden = !open;
    watch(open);
    if (open) { dirty = true; lastSel = null; sync(); }
    onToggle(open);
  }

  return {
    el,
    sync,
    setOpen,
    get open() { return !el.hidden; },
    isLocked,
    // ⇧⌘H / ⇧⌘L (Figma): like the eye and the lock, for the selection. Several: if every one is
    // already hidden (locked), all show (unlock); otherwise all hide (lock). One ⌘Z for hiding.
    toggleHiddenAll: (els) => {
      const show = els.every(hiddenByUs);
      changes.batch(`hide:${Date.now()}`, () => { for (const n of els) if (hiddenByUs(n) === show) toggleHidden(n); });
    },
    toggleLockAll: (els) => {
      const unlock = els.every((n) => state.locked.has(n));
      for (const n of els) if (state.locked.has(n) === unlock) toggleLock(n);
    },
    rowFor: (n) => (rows.includes(rowOf.get(n)) ? rowOf.get(n).row : null), // for tests
  };
}
