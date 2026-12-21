// Edit Mode overlay — runs in the browser, injected by the Vite plugin.
// Everything visual lives inside a Shadow DOM so app CSS can't touch it
// and its CSS can't touch the app.

import { STYLES } from './styles.js';
import { ATTR, CANVAS_ATTR, NEG_GAP_CSS, NOT_LAYER, box, groupBox, outline, canvasArea, describe, family, titleWhenCut, num, onCanvas, parseColor, passThrough, resolveColor, placedDesigns, placedOf, PLACED_ATTR, sameSource, setClass, setHidden, setText, view, visualKids, visualParent } from './util.js';
import { createCanvas } from './canvas.js';
import { createChanges, editsRich, isRich, isText } from './changes.js';
const editable = (el) => isText(el) || isRich(el); // a text layer: plain, or with styled words inside (10a)
import { collectTokens } from './tokens.js';
import { createVariables } from './variables.js';
import { createPanel } from './panel.js';
import { layerName } from './names.js';
import { createLayers } from './layers.js';
import { createSpacing } from './spacing.js';
import { BASE, cloneToCanvas, createDesign, keepLook, lookOf, matchLook } from './design.js';
import { ICON, KEY as GLYPH } from './icons.js';
import { IMAGE_FIT, isImageFile, uploadImage } from './assets.js';
import { frameBox, placeBox } from './constraints.js';
import { createSnapper } from './snap.js';
import { fontSource, loadGoogle, loadedByCode, notLoaded, restoreFonts, UI_FONT } from './fonts.js';
import { labelAll, startLabels } from './labels.js';
import { buildHtml, compareCanvas, componentName, designName, linkDesign, newDesigns, relinkCanvas, rememberLinks } from './compare.js';

if (!window.__editModeOverlay) {
  window.__editModeOverlay = true;
  // Our UI font, under a private name so it can't clash with a Geist the app loads itself.
  try { document.fonts.add(new FontFace(UI_FONT, 'url(/@edit-mode/fonts/Geist-Variable.woff2) format("woff2")', { weight: '100 900' })); } catch {}
  startLabels(); // without the Vite plugin: label elements from React itself (labels.js)
  init();
}

function init() {
  const KEY = { on: 'edit-mode:on', toast: 'edit-mode:toast', reapply: 'edit-mode:reapply', relink: 'edit-mode:relink', built: 'edit-mode:built', onPage: 'edit-mode:on-page' };
  const store = {
    get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
  };

  // ---------- DOM ----------
  const host = document.createElement('edit-mode-root');
  host.style.cssText =
    'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>${STYLES}</style>
    <div class="ui">
      <div class="glass" hidden></div>
      <button class="dup-page" hidden title="Duplicate page" aria-label="Duplicate page">${ICON.copy}</button>
      <div class="layer sibs"></div>
      <div class="layer hints"></div>
      <div class="layer guides"></div>
      <div class="hover" hidden></div>
      <div class="target" hidden></div>
      <div class="ghost" hidden></div>
      <div class="insert" hidden></div>
      <div class="layer measure"></div>
      <div class="layer spacing"></div>
      <div class="sz-label" hidden></div>
      <div class="frame" hidden>
        ${['nw', 'ne', 'sw', 'se'].map((d) => `<i class="rot" data-dir="${d}"></i>`).join('')}
        ${['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'].map((d) => `<i class="handle" data-dir="${d}"></i>`).join('')}
        <div class="size"></div>
      </div>
      <div class="layer multis"></div>
      <div class="dock off">
        <div class="slot"></div>
        <div class="tools glassy" hidden>
          <button data-tool="select" title="Select (V)" aria-label="Select tool">${ICON.select}</button>
          <button data-tool="frame" title="Frame (F) · on the canvas" aria-label="Frame tool">${ICON.frame}</button>
          <button data-tool="rect" title="Rectangle (R)" aria-label="Rectangle tool">${ICON.rect}</button>
          <button data-tool="ellipse" title="Ellipse (O)" aria-label="Ellipse tool">${ICON.ellipse}</button>
          <button data-tool="text" title="Text (T)" aria-label="Text tool">${ICON.text}</button>
          <span class="tsep"></span>
          <button class="layers-btn" title="Layers (⌥1)" aria-label="Layers panel" aria-pressed="false">${ICON.layers}</button>
          <button class="zoom-btn" title="Zoom" aria-label="Zoom" aria-haspopup="menu">100%</button>
        </div>
        <div class="zmenu glassy" role="menu" hidden></div>
        <div class="zmenu cmenu glassy" role="menu" hidden></div>
        <div class="pill glassy">
          <button class="toggle" aria-pressed="false" aria-label="Edit mode">
            <span class="switch"><i></i></span><span>Edit</span><kbd>${GLYPH.option}E</kbd>
          </button>
          <span class="pill-end"></span>
        </div>
      </div>
    </div>`;

  const $ = (sel) => shadow.querySelector(sel);
  const ui = $('.ui');
  const glass = $('.glass');
  const hoverBox = $('.hover');
  const frame = $('.frame');
  const sizeLabel = $('.size');
  const toggleBtn = $('.toggle');
  const pillEnd = $('.pill-end');
  const slot = $('.slot');
  const dock = $('.dock');
  const sibLayer = $('.sibs');
  const hintLayer = $('.hints');
  const ghostBox = $('.ghost');
  const measureLayer = $('.measure');
  const targetBox = $('.target');
  const insertLine = $('.insert');
  const dupPageBtn = $('.dup-page');
  dupPageBtn.addEventListener('click', () => duplicatePage());

  // ---------- State ----------
  const state = {
    designCount: 0, // new designs on the canvas waiting to go to code (countDesigns)
    canvasDiff: [], // B3: each copy on the canvas compared with the page (compare.js), refreshed shortly after changes
    multi: [], // all selected elements (siblings) when shift-clicking
    tool: 'select', // select | rect | ellipse | text
    on: false,
    hovered: null,
    selected: null,
    scope: 'one',
    hint: null,
    tokens: null,
    editing: null, // element whose text is being edited
    phase: 'idle', // idle | running (Claude is applying) | undoing
    server: null, // last /status response
    locked: new WeakSet(), // locked in the Layers panel: not pickable on the canvas (overlay-only)
    ratio: new WeakMap(), // constrain proportions: element → width / height (overlay-only)
  };
  let raf = 0;
  let pingTimer = 0;

  let placedCount = 0;
  let mounting = Promise.resolve(); // the canvas loading (design.js)
  const changes = createChanges(() => {
    scheduleCanvasDiff();
    // Designs on the page are saved with the canvas (design.js), so their edits are too.
    const n = placedDesigns().length;
    if (n || placedCount) design.touch();
    placedCount = n;
    renderPill();
    if (state.selected) panel.refresh(); // Layers watches the page itself
  }, {
    pageRoot: () => pageRoot(),
    // Canvas edits, and edits to designs moved onto the page (not code yet):
    // undoable, never pushed as page edits (Push compares or builds them instead).
    onCanvas: (el) => onCanvas(el) || !!placedOf(el),
    // Undo/redo put the selection back to what it was at that point, like Figma.
    getSelection: () => [...state.multi],
    setSelection: (els) => {
      const live = els.filter((x) => x.isConnected && x.getClientRects().length);
      if (live.length) selectAll(live);
      else if (state.selected && !state.selected.getClientRects().length) select(pickable(state.selected.parentElement));
    },
  });
  // Color variables (the app's, plus ones added or changed here): shown on the page while Edit Mode is on.
  const variables = createVariables({ onChange: () => { state.tokens = null; renderPill(); panel.varsChanged(); } });
  const panel = createPanel({
    variables,
    canvasBackground: () => canvas.background(),
    setCanvasBackground: (c) => { canvas.setBackground(c); canvasInk(); },
    defaultCanvasBackground: () => canvas.defaultBackground,
    shadow,
    state,
    changes,
    tokens: () => (state.tokens ||= collectTokens()),
    nameOf: (el) => (el === pageRoot() ? 'Page' : layerName(el)),
    setHint: (hint) => (state.hint = hint),
    setScope: (scope) => {
      state.scope = scope;
      panel.show(state.selected);
    },
    onEdit: () => panel.refresh(),
    groupSelection: () => groupSelection(),
    align: (how) => alignSelection(how),
    alignState: () => alignState(),
    autoLayoutSelection: () => autoLayoutSelection(),
    deleteSelection: () => deleteSelection(),
    toast: (...a) => toast(...a),
    ignoreAutoLayout: (on) => ignoreAutoLayout(on),
    removeAutoLayout: () => removeAutoLayout(),
    inAutoLayout: (k) => inAutoLayout(k),
  });
  const toolsBar = $('.tools');
  // Clicking toolbar, pill and panel buttons shouldn't leave them keyboard-focused
  // (that left a stray focus ring on the tool you'd clicked).
  shadow.addEventListener('mousedown', (e) => {
    if (e.composedPath()[0].closest?.('button, a')) e.preventDefault();
  });
  const multiLayer = $('.multis');
  const snapper = createSnapper($('.guides'), () => view.z);
  // What a canvas move or resize snaps to: canvas items, the live page, and the frames it's in.
  const ancestorsOf = (els) => { const out = []; for (let n = els[0]?.parentElement; n && n !== document.body; n = n.parentElement) out.push(n); return out.filter((n) => !n.hasAttribute(CANVAS_ATTR)); };
  function snapTargetsFor(els) {
    if (onCanvas(els[0])) return snapper.targets(els, { canvas: canvasArea(), page: document.body, near: ancestorsOf(els) });
    const parent = els[0].parentElement; // on the live page: its siblings and its parent
    return snapper.targets(els, { near: [parent, ...[...(parent?.children ?? [])].filter((k) => k.getClientRects().length)] });
  }
  for (const b of toolsBar.querySelectorAll('button[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
  ui.append(panel.el, panel.pop);

  // Layers panel (left). Open/closed is remembered per browser; open by default.
  const LAYERS_KEY = 'edit-mode:layers';
  const layersPref = () => { try { return localStorage.getItem(LAYERS_KEY) !== '0'; } catch { return true; } };
  const layersBtn = $('.layers-btn');
  const layers = createLayers({
    state, changes, host,
    duplicatePage: () => duplicatePage(),
    canvasReceives: (n, els) => receives(n, els),
    moveOnCanvas: (els, container, opts) => moveOnCanvas(els, container, opts),
    pageRoot: () => pageRoot(),
    select: (el) => select(el),
    selectAll: (els) => selectAll(els),
    onToggle: (open) => {
      ui.classList.toggle('layers-open', open);
      layersBtn.setAttribute('aria-pressed', String(open));
      layersBtn.classList.toggle('on', open);
    },
  });
  ui.append(layers.el);

  // Padding and gap handles on a selected auto-layout frame (spacing.js).
  const spacing = createSpacing({
    layer: $('.spacing'),
    label: $('.sz-label'),
    changes,
    state,
    focusGap: () => panel.focusGap(),
    drill: (x, y) => drill(x, y),
  });
  // Where the pointer is, wherever it is (the glass loses it over the handles).
  let cursor = null;
  window.addEventListener('pointermove', (e) => { cursor = { x: e.clientX, y: e.clientY }; }, true);

  // The design canvas beside the page (design.js), on the same board.
  const design = createDesign();

  // Canvas: zoom and pan the page (canvas.js). The free area is the space
  // between the panels and above the toolbar.
  const zoomBtn = $('.zoom-btn');
  const zmenu = $('.zmenu');
  ui.append(zmenu); // out of the dock: its transform would offset a fixed menu
  const canvas = createCanvas({
    extra: () => ({ area: design.el?.getBoundingClientRect() ?? null, content: design.contentRect() }),
    onChange: () => {
      zoomBtn.textContent = `${Math.round(view.z * 100)}%`;
      // The page moved under a still pointer: hover what's under it now.
      if (pointer && !press && !drag && !draw && !pan && state.tool === 'select') state.hovered = hoverAt(pointer.x, pointer.y, pointer);
    },
    area: () => ({
      left: layers.open && !ui.classList.contains('ui-hidden') ? layers.el.getBoundingClientRect().right : 0,
      // Always leave room for the properties panel: it appears as soon as something is selected.
      right: ui.classList.contains('ui-hidden') ? innerWidth : innerWidth - 12 - 252,
      top: 0,
      bottom: innerHeight - 110, // the toolbar and pill
    }),
  });
  const ZOOM_ITEMS = [
    ['in', 'Zoom in', `${GLYPH.command}+`],
    ['out', 'Zoom out', `${GLYPH.command}−`],
    ['fit', 'Zoom to fit', `${GLYPH.shift}1`],
    ['100', 'Zoom to 100%', `${GLYPH.shift}0`],
    ['sel', 'Zoom to selection', `${GLYPH.shift}2`],
  ];
  function zoomAction(id) {
    if (id === 'in') canvas.step(1);
    else if (id === 'out') canvas.step(-1);
    else if (id === 'fit') canvas.fit();
    else if (id === '100') canvas.reset();
    else if (id === 'sel' && state.selected) canvas.toSelection(unionRect(selection()));
  }
  zmenu.innerHTML = ZOOM_ITEMS.map(([id, label, keys]) => `<button role="menuitem" data-z="${id}"><span>${label}</span><kbd>${keys}</kbd></button>`).join('');
  const closeZoomMenu = () => { zmenu.hidden = true; zoomBtn.classList.remove('on'); };
  zoomBtn.addEventListener('click', () => {
    if (!zmenu.hidden) return closeZoomMenu();
    zmenu.querySelector('[data-z="sel"]').disabled = !state.selected;
    zmenu.hidden = false;
    zoomBtn.classList.add('on');
    const b = zoomBtn.getBoundingClientRect();
    zmenu.style.left = `${Math.min(innerWidth - zmenu.offsetWidth - 8, b.left)}px`;
    zmenu.style.bottom = `${innerHeight - b.top + 8}px`;
  });
  zmenu.addEventListener('click', (e) => {
    const b = e.composedPath().find((n) => n.dataset?.z);
    if (!b || b.disabled) return;
    closeZoomMenu();
    zoomAction(b.dataset.z);
  });
  shadow.addEventListener('pointerdown', (e) => {
    if (!zmenu.hidden && !e.composedPath().some((n) => n === zmenu || n === zoomBtn)) closeZoomMenu();
  });
  window.addEventListener('pointerdown', (e) => {
    if (!zmenu.hidden && !e.composedPath().includes(host)) closeZoomMenu();
  }, true);

  // ---------- Right-click menu (Figma's): the actions the shortcuts already do ----------
  // Right-click (or ⌃-click) a layer: it's selected (at the current level, like a click) unless
  // it's already in the selection, and the menu opens at the pointer. What can't apply is greyed
  // out with its reason (DESIGN.md: no help text in the panel; the reason shows where you try it).
  const cmenu = $('.cmenu');
  ui.append(cmenu);
  let menuActs = {};
  function menuItems() {
    const els = selection();
    const none = !els.length && 'Select a layer first';
    const flex = els.length > 0 && els.every((k) => /flex/.test(getComputedStyle(k).display));
    const hidden = els.length > 0 && els.every((k) => changes.hidden(k));
    const locked = els.length > 0 && els.every((k) => layers.isLocked(k));
    const C = GLYPH.command, S = GLYPH.shift, O = GLYPH.option;
    return [
      ['copy', 'Copy', `${C}C`, none, copySelection],
      ['paste', 'Paste', `${C}V`, !clipboard.length && 'Nothing copied yet', pasteClipboard],
      ['dup', 'Duplicate', `${C}D`, none, duplicateSelection],
      ['del', 'Delete', GLYPH.backspace, none, deleteSelection],
      '-',
      ['front', 'Bring to front', `${O}${C}]`, none, () => reorderSelection('front')],
      ['fwd', 'Bring forward', `${C}]`, none, () => reorderSelection('forward')],
      ['bwd', 'Send backward', `${C}[`, none, () => reorderSelection('backward')],
      ['back', 'Send to back', `${O}${C}[`, none, () => reorderSelection('back')],
      '-',
      ['group', 'Group selection', `${C}G`, none, groupSelection],
      ['frame', 'Frame selection', `${O}${C}G`, none, () => groupSelection('frame')],
      ['ungroup', 'Ungroup', `${S}${C}G`, none || (!els.every((k) => onCanvas(k) || changes.madeGroup(k)) && 'Wrappers from the code stay as the code has them')
        || (!els.some((k) => k.children.length) && 'Nothing inside to ungroup'), ungroupSelection],
      flex ? ['unal', 'Remove auto layout', `${O}${S}A`, none, removeAutoLayout] : ['al', 'Add auto layout', `${S}A`, none, autoLayoutSelection],
      '-',
      ['hide', hidden ? 'Show' : 'Hide', `${S}${C}H`, none, () => layers.toggleHiddenAll(els)],
      ['lock', locked ? 'Unlock' : 'Lock', `${S}${C}L`, none, () => layers.toggleLockAll(els)],
      '-',
      ['cprops', 'Copy properties', `${O}${C}C`, none, () => { state.styleClip = panel.copyStyle(); }],
      ['pprops', 'Paste properties', `${O}${C}V`, none || (!state.styleClip && 'Copy properties first'), () => panel.pasteStyle(state.styleClip)],
    ];
  }
  function openMenu(x, y) {
    const items = menuItems();
    menuActs = Object.fromEntries(items.filter((it) => it !== '-').map(([id, , , , fn]) => [id, fn]));
    cmenu.innerHTML = items.map((it) => (it === '-' ? '<hr>' : `<button role="menuitem" data-c="${it[0]}"${it[3] ? ' disabled' : ''}><span class="cl"><span>${it[1]}</span>${it[3] ? `<span class="pop-why">${it[3]}</span>` : ''}</span><kbd>${it[2]}</kbd></button>`)).join('');
    cmenu.hidden = false;
    // At the pointer, inside the window: flipped up or left where it would run off, growing from that corner.
    const w = cmenu.offsetWidth, h = cmenu.offsetHeight;
    const up = y + h > innerHeight - 8 && y - h > 8, left = x + w > innerWidth - 8;
    cmenu.style.left = `${left ? x - w : x}px`;
    cmenu.style.top = `${up ? y - h : Math.max(8, Math.min(y, innerHeight - h - 8))}px`;
    cmenu.style.transformOrigin = `${up ? 'bottom' : 'top'} ${left ? 'right' : 'left'}`;
  }
  const closeMenu = () => { cmenu.hidden = true; };
  cmenu.addEventListener('click', (e) => {
    const b = e.composedPath().find((n) => n.dataset?.c);
    if (!b || b.disabled) return;
    closeMenu();
    menuActs[b.dataset.c]?.();
  });
  cmenu.addEventListener('contextmenu', (e) => e.preventDefault());
  glass.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (state.phase !== 'idle' || state.editing || spaceDown) return;
    const t = hit(e.clientX, e.clientY, e.metaKey);
    if (!t) select(null);
    else if (!selection().includes(t)) select(t);
    openMenu(e.clientX, e.clientY);
  });
  shadow.addEventListener('pointerdown', (e) => { if (!cmenu.hidden && !e.composedPath().includes(cmenu)) closeMenu(); });
  window.addEventListener('pointerdown', (e) => { if (!cmenu.hidden && !e.composedPath().includes(host)) closeMenu(); }, true);
  window.addEventListener('wheel', () => { if (!cmenu.hidden) closeMenu(); }, { capture: true, passive: true });

  function toggleLayers() {
    const next = !layers.open;
    try { localStorage.setItem(LAYERS_KEY, next ? '1' : '0'); } catch {}
    layers.setOpen(next);
  }
  layersBtn.addEventListener('click', toggleLayers);

  const mount = () => document.documentElement.appendChild(host);
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);

  // window.__editMode is handy for poking at state from the browser console.
  window.__editMode = { state, changes, layers, panel, select: (el) => select(el), compareCanvas, relinkCanvas };

  const h = (tag, cls, html) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (html != null) el.innerHTML = html;
    return el;
  };

  // ---------- Toggle ----------
  // Where the page's content is (text, images, controls), as a screen rect inside the page:
  // what Edit Mode on fits between the panels. Full-width backgrounds don't count.
  function pageContent() {
    const page = document.body.getBoundingClientRect();
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const el of pageRoot().querySelectorAll('*')) {
      if (el === host || el.closest('[data-em-canvas]') || el.parentElement?.closest('svg')) continue;
      if (!/^(IMG|SVG|VIDEO|CANVAS|INPUT|TEXTAREA|SELECT|BUTTON|svg)$/.test(el.tagName) && ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const q = el.getBoundingClientRect();
      if (!q.width || !q.height || q.right <= page.left || q.left >= page.right) continue;
      l = Math.min(l, Math.max(q.left, page.left)); r = Math.max(r, Math.min(q.right, page.right));
      t = Math.min(t, q.top); b = Math.max(b, q.bottom);
    }
    return r > l ? { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t } : null;
  }
  // Automated browsers (the test suites) start at 100%; `edit-mode:start-fit` = 1 or 0 overrides.
  const startFit = () => { try { const v = localStorage.getItem('edit-mode:start-fit'); return v ? v === '1' : !navigator.webdriver; } catch { return true; } };

  function setOn(next, { force = false } = {}) {
    if (next === state.on) return;
    if (!next && changes.count && !force) {
      const n = changes.count;
      confirmDialog({
        title: `Discard ${n} change${n === 1 ? '' : 's'}?`,
        text: 'Turning off edit mode throws away edits you haven’t pushed.',
        ok: 'Discard',
        onOk: () => setOn(false, { force: true }),
      });
      return;
    }
    if (state.editing) stopText();
    closeDialog();

    state.on = next;
    toolsBar.hidden = !next;
    dock.classList.toggle('off', !next); // off: the pill waits in the corner, clear of the page's own controls
    layers.setOpen(next && layersPref());
    setTool('select');
    toggleBtn.setAttribute('aria-pressed', String(next));
    glass.hidden = !next;
    store.set(KEY.on, next ? '1' : null);

    if (next) {
      const whole = document.body.getBoundingClientRect().height <= innerHeight + 1; // an app screen, not a scrolling page
      canvas.enter();
      if (startFit()) canvas.start(pageContent(), whole);
      mounting = Promise.all([design.mount(), labelAll()]).then(([m]) => m); // copies are matched to the page by its labels
      mounting.then(() => setTimeout(() => {
        // After a Push or an Undo the code moved under the copies: match them to the page again.
        afterBuild(); // first: link what was just built, so re-linking sees it as built
        if (store.get(KEY.relink)) { try { if (relinkCanvas({ force: true })) store.set(KEY.relink, null); } catch (err) { console.error(err); } }
        scheduleCanvasDiff(0);
        restoreFonts(); // Google fonts used by edits and canvas designs: load them again
      }, 300));
      calmPage(true);
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      state.tokens = null;
      freeze(true);
      pingTimer = setInterval(() => freeze(true), 2000);
      loop();
      panel.show(state.selected); // nothing selected: the canvas colour
      canvasInk();
      variables.load();
      loadGoogle(); // so Push can tell Claude which fonts are free on Google Fonts, however they were picked
    } else {
      variables.hide(); // kept in .editmode/variables.json for next time
      design.unmount(); // saves the canvas first: discarding page edits must not touch it
      changes.discardAll();
      closeZoomMenu();
      canvas.exit();
      calmPage(false);
      closeMenu();
      select(null);
      state.hovered = null;
      clearInterval(pingTimer);
      freeze(false);
      cancelAnimationFrame(raf);
      render();
    }
    renderPill();
  }

  // The page's own looping animations (a drifting gradient, a pulse) run at a
  // quarter speed while editing, so the canvas stays calm; put back on exit.
  // Transitions are off while editing: an edit shows its end value at once (Figma
  // has none), and the panel reads it back right away; mid-transition reads
  // (a button with `transition-[box-shadow]`) made Effects add shadows.
  // Every layer can be picked: clicks are found with elementsFromPoint, which skips
  // `pointer-events: none` (a game table's labels and seats), so double-click
  // couldn't go into them. The glass takes the real clicks, so the page never
  // gets them. Inline pointer-events stay: lift() sets them so a drag finds what's under it.
  let slowed = [];
  const noTransitions = document.createElement('style');
  noTransitions.textContent = '*, *::before, *::after { transition: none !important; }\n' +
    'body *:not(edit-mode-root, [style*="pointer-events"], [style*="pointer-events"] *) { pointer-events: auto !important; }';
  // Negative gaps (util.js NEG_GAP) are drawn by this sheet; it stays after Edit Mode is off, with the edits.
  const negGapSheet = document.createElement('style');
  negGapSheet.textContent = NEG_GAP_CSS;
  function calmPage(on) {
    if (!negGapSheet.isConnected) document.head.append(negGapSheet);
    for (const [a, rate] of slowed) a.playbackRate = rate;
    slowed = [];
    if (!on) { noTransitions.remove(); return; }
    document.head.append(noTransitions);
    for (const a of document.getAnimations()) {
      const t = a.effect?.target;
      if (!t || t.getRootNode() !== document) continue; // Edit Mode's own UI lives in a shadow root
      if (a.effect.getTiming().iterations !== Infinity) continue; // loops only, not hovers or transitions
      slowed.push([a, a.playbackRate]);
      a.playbackRate /= 4;
    }
  }

  // Tell the dev server to hold hot-reload updates while editing.
  function freeze(on) {
    window.__editModeHold?.(on); // the helper (no Vite plugin): held in the page, hold.js
    fetch('/@edit-mode/freeze', { method: 'POST', body: on ? 'on' : 'off', keepalive: true }).catch(() => {});
  }

  toggleBtn.addEventListener('click', () => {
    if (state.phase === 'idle') setOn(!state.on);
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.on && changes.count && state.phase === 'idle') {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---------- Pill ----------
  // Rebuild the pill only when its shape changes, and morph its width when it does.
  const pill = $('.pill');
  let pillSig = '';
  // Canvas copies compared with the page (B3), recomputed a moment after
  // edits settle: a whole-page copy takes a few ms, too much for every frame.
  const skipCopies = new WeakSet(); // copies unticked in the Push dialog
  const scopes = new WeakMap(); // copy → Map(change key → 'all'): "All N" picked in the Push dialog
  const scopeKey = (c) => `${c.kind}|${c.source}#${c.index}|${c.property ?? ''}`;
  const staleSeen = new WeakSet(); // copies made on another screen: unticked once, yours to tick again
  function compareNow() {
    const out = compareCanvas().filter((r) => r.changes.length);
    for (const r of out) {
      if (r.stale && !staleSeen.has(r.top)) { staleSeen.add(r.top); skipCopies.add(r.top); }
      const m = scopes.get(r.top);
      if (m) for (const c of r.changes) if (m.get(scopeKey(c)) === 'all') { c.scope = 'all'; c.family = c.source; }
    }
    return out;
  }
  function rememberScope(top, c) {
    if (!scopes.has(top)) scopes.set(top, new Map());
    scopes.get(top).set(scopeKey(c), c.scope);
  }
  let diffTimer = 0;
  function scheduleCanvasDiff(ms = 300) {
    clearTimeout(diffTimer);
    diffTimer = setTimeout(() => {
      try { state.canvasDiff = state.on ? compareNow() : []; } catch (err) { console.error(err); state.canvasDiff = []; }
      countDesigns();
      renderPill();
    }, ms);
  }
  const canvasCount = () => state.canvasDiff.reduce((n, r) => n + (skipCopies.has(r.top) ? 0 : r.changes.length), 0);
  // New designs waiting to go to code (B3d), for the pill: so a new design on
  // its own can be pushed. One already built as a component counts again only
  // when it's set to be built again.
  const countDesigns = () => { state.designCount = state.on ? newDesigns().filter((n) => !n.dataset.emBuilt || buildMode(n) !== 'skip').length + placedDesigns().length : 0; };
  const pendingCount = () => changes.count + canvasCount() + state.designCount + variables.count();

  function renderPill() {
    const n = pendingCount();
    const sig = [state.phase, state.on, n > 0, !!state.server?.last?.undoable].join('|');
    if (sig === pillSig) {
      const badge = pillEnd.querySelector('.n');
      if (badge) badge.textContent = String(n);
      return;
    }
    pillSig = sig;
    const w0 = pill.getBoundingClientRect().width;
    buildPill();
    morph(pill, w0);
  }

  function morph(el, w0) {
    if (!w0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.style.transition = 'none';
    el.style.width = '';
    const w1 = el.getBoundingClientRect().width;
    if (Math.abs(w1 - w0) < 1) return;
    el.style.width = w0 + 'px';
    void el.offsetWidth;
    el.style.transition = 'width 180ms var(--ease)';
    el.style.width = w1 + 'px';
    clearTimeout(el._morph);
    el._morph = setTimeout(() => { el.style.width = ''; el.style.transition = ''; }, 200);
  }

  function buildPill() {
    pillEnd.replaceChildren();
    toggleBtn.disabled = state.phase !== 'idle';
    toggleBtn.querySelector('kbd').hidden = state.on;
    if (state.phase === 'running' || state.phase === 'undoing') {
      const s = h('span', 'status', '<span class="spin"></span>');
      s.append(state.lost ? 'Can’t reach Edit Mode' : state.phase === 'running' ? 'Claude is updating your code' : 'Restoring');
      pillEnd.append(h('span', 'sep'), s);
      if (state.phase === 'running' && !state.lost) {
        const stop = h('button', 'act', state.cancelling ? 'Cancelling' : 'Cancel');
        stop.disabled = !!state.cancelling;
        stop.addEventListener('click', cancelRun);
        pillEnd.append(h('span', 'sep'), stop);
      }
      return;
    }
    if (state.on) {
      const n = pendingCount();
      const push = h('button', 'act', 'Push');
      push.title = 'Send changes to Claude (⌘↵)';
      push.disabled = !n;
      if (n) push.append(h('span', 'n', String(n)));
      push.addEventListener('click', openPushDialog);
      pillEnd.append(h('span', 'sep'), push);
    } else if (state.server?.last?.undoable) {
      const undo = h('button', 'act', 'Undo');
      undo.title = 'Undo Claude’s last pass';
      undo.addEventListener('click', openUndoDialog);
      pillEnd.append(h('span', 'sep'), undo);
    }
  }

  // ---------- Dialogs & toast ----------
  function closeDialog() {
    slot.replaceChildren();
  }

  function actions(okLabel, onOk, hint) {
    const row = h('div', 'actions');
    if (hint) row.append(h('span', 'hint', hint));
    const cancel = h('button', 'pbtn ghost', 'Cancel');
    const ok = h('button', 'pbtn primary', okLabel);
    cancel.addEventListener('click', closeDialog);
    ok.addEventListener('click', () => { closeDialog(); onOk(); });
    row.append(cancel, ok);
    return { row, ok };
  }

  function confirmDialog({ title, text, ok, onOk }) {
    const d = h('div', 'dialog glassy');
    d.append(h('h3', '', title));
    if (text) d.append(Object.assign(h('p'), { textContent: text }));
    const a = actions(ok, onOk);
    d.append(a.row);
    slot.replaceChildren(d);
    a.ok.focus();
  }

  function openPushDialog() {
    if (state.phase !== 'idle') return;
    if (state.editing) stopText();
    clearTimeout(diffTimer);
    try { state.canvasDiff = compareNow(); } catch (err) { console.error(err); state.canvasDiff = []; }
    const list = changes.list();
    const vars = variables.pending();
    if (!list.length && !vars.length && !state.canvasDiff.length && !newDesigns().length && !placedDesigns().length) return;
    const d = h('div', 'dialog glassy');
    const title = h('h3');
    const setTitle = () => { const n = vars.length + list.length + canvasCount() + buildsToSend().length; title.textContent = n ? `Push ${n} change${n === 1 ? '' : 's'} to code` : 'Push to code'; }; // 0: only new designs, none picked yet
    setTitle();
    d.append(title);
    d.append(Object.assign(h('p'), { textContent: 'Claude will update your source to match. You can undo afterwards.' }));
    // A list of rows, folded to four with "Show all".
    const listBlock = (rows, render) => {
      const wrap = h('div', 'list-wrap');
      const ul = h('ul', 'list');
      for (const c of rows) ul.append(render(c));
      const more = h('button', 'more', `Show all ${rows.length}`);
      more.hidden = rows.length <= 4;
      more.addEventListener('click', () => {
        const open = ul.classList.toggle('open');
        more.textContent = open ? 'Show less' : `Show all ${rows.length}`;
      });
      wrap.append(ul, more);
      return wrap;
    };
    const plainRow = (c) => { const li = h('li'); li.textContent = c.text ?? describeChange(c); titleWhenCut(li); return li; };
    const hexOf = (v) => parseColor(resolveColor(v))?.hex.toUpperCase() ?? v;
    const describeVar = (v) => v.added ? `New variable ${v.name}  ${hexOf(v.value)}` : `${v.name}  ${hexOf(v.from)} → ${hexOf(v.value)}`;
    const blocks = [];
    if (vars.length) {
      blocks.push(h('h4', 'sec', 'Variables'));
      blocks.push(listBlock(vars, (v) => plainRow({ text: describeVar(v) })));
    }
    if (list.length) {
      if (state.canvasDiff.length) blocks.push(h('h4', 'sec', 'On the page'));
      blocks.push(listBlock(list, plainRow));
    }
    if (state.canvasDiff.length) {
      blocks.push(h('h4', 'sec', 'From the canvas'));
      for (const r of state.canvasDiff) {
        const row = h('label', 'checkrow copyrow');
        const box = h('input');
        box.type = 'checkbox';
        box.checked = !skipCopies.has(r.top);
        row.append(box, h('span', 'name', r.copy.name));
        if (r.stale) row.append(h('span', 'why', 'Made on another screen'));
        row.append(h('span', 'n', String(r.changes.length)));
        const block = listBlock(r.changes, (c) => {
          const li = h('li', c.conflict ? 'conflict' : '');
          const text = h('span', 'text');
          const paint = () => { text.textContent = describeChange(c); };
          paint();
          titleWhenCut(li, () => text.textContent, text, () => (c.conflict ? `also changed differently in ${c.conflict}` : ''));
          li.append(text);
          if (c.count > 1 && c.source && !/^(insert|group)$/.test(c.kind)) { // a repeated item: this one, or all of them
            const sc = h('button', 'scope');
            const label = () => { sc.textContent = c.scope === 'all' ? `All ${c.count}` : 'Just this one'; };
            label();
            sc.title = 'Apply to just this one, or to every one like it';
            sc.addEventListener('click', (e) => { e.preventDefault(); c.scope = c.scope === 'all' ? 'one' : 'all'; c.family = c.scope === 'all' ? c.source : undefined; rememberScope(r.top, c); label(); paint(); gate(); });
            li.append(sc);
          }
          return li;
        });
        box.addEventListener('change', () => {
          if (box.checked) skipCopies.delete(r.top); else skipCopies.add(r.top);
          block.classList.toggle('off', !box.checked);
          setTitle();
          renderPill();
          gate();
        });
        block.classList.toggle('off', !box.checked);
        blocks.push(row, block);
      }
    }
    // New designs (B3d): skip, place on the page, or make a component.
    // Designs moved onto the page always go, built where they sit.
    const designs = newDesigns();
    const onPage = placedDesigns();
    if (designs.length || onPage.length) {
      blocks.push(h('h4', 'sec', 'New designs'));
      const ul = h('ul', 'list designs');
      for (const n of onPage) {
        const li = h('li', 'design on-page');
        const name = h('span', 'text');
        name.textContent = designName(n);
        const at = placementOf(n);
        const where = h('span', 'where');
        where.textContent = at.replaces?.length ? `Replaces ${at.replaces.map(q).join(', ')}` : spotLabel(at);
        li.title = `${designName(n)} → built on the page, ${where.textContent.toLowerCase()}`;
        li.append(name, where);
        ul.append(li);
      }
      for (const n of designs) {
        const li = h('li', 'design');
        const name = h('span', 'text');
        name.textContent = designName(n);
        const spot = h('button', 'spot');
        spot.title = 'Change where it goes';
        spot.addEventListener('click', (e) => { e.preventDefault(); startPick(n); });
        const seg = h('span', 'seg');
        let paint = () => {
          const mode = buildMode(n);
          for (const b of seg.children) b.classList.toggle('on', b.dataset.mode === mode);
          const at = mode === 'place' ? placeOf(n) : null;
          spot.hidden = !at;
          spot.textContent = at ? spotLabel(at) : '';
          li.title = `${designName(n)} → ${mode === 'component' ? `its own component, ${componentName(designName(n))}` : mode === 'place' && at ? spotLabel(at) : 'not sent'}`;
        };
        for (const [mode, label] of [['skip', 'Skip'], ['place', 'Place'], ['component', 'Component']]) {
          const b = h('button', '', label);
          b.dataset.mode = mode;
          b.addEventListener('click', (e) => {
            e.preventDefault();
            if (mode === 'place') return startPick(n);
            n.dataset.emBuild = mode;
            paint(); setTitle(); gate(); countDesigns(); renderPill();
          });
          seg.append(b);
        }
        li.append(name, spot, seg);
        // Placed: its width as designed, or filling the spot it goes into.
        const wli = h('li', 'design-width');
        const wseg = h('span', 'seg');
        for (const [mode, label] of [['fixed', `As designed ${Math.round(box(n).width)}`], ['fill', 'Fill the spot']]) {
          const b = h('button', '', label);
          b.dataset.mode = mode;
          b.addEventListener('click', (e) => { e.preventDefault(); n.dataset.emWidth = mode; paint(); });
          wseg.append(b);
        }
        wli.append(h('span', 'text', 'Width'), wseg);
        const paintWidth = () => {
          wli.hidden = buildMode(n) !== 'place';
          for (const b of wseg.children) b.classList.toggle('on', b.dataset.mode === widthMode(n));
        };
        const paint0 = paint;
        paint = () => { paint0(); paintWidth(); };
        paint();
        ul.append(li, wli);
      }
      const wrapD = h('div', 'list-wrap');
      wrapD.append(ul);
      blocks.push(wrapD);
    }
    const a = actions('Proceed', push);
    a.ok.insertAdjacentHTML('beforeend', `<kbd>${GLYPH.command}${GLYPH.enter}</kbd>`);
    const hint = h('span', 'hint');
    a.row.prepend(hint);
    // Two ticked copies that change the same thing differently: pick one first.
    function gate() {
      const clash = conflicting();
      hint.textContent = clash ? `Untick ${clash[0]} or ${clash[1]}: they change the same thing differently` : '';
      a.ok.disabled = !!clash || !(vars.length + list.length + canvasCount() + buildsToSend().length);
    }
    gate();
    const conv = h('div', 'conv');
    conv.hidden = true;
    d.append(...blocks, conv, a.row);
    slot.replaceChildren(d);
    a.ok.focus();
    conventionsRow(conv, a.ok);
  }

  // No EDITMODE.md yet (the project's conventions, which Push follows):
  // offer to draft one from the codebase. Shown in the Push dialog only.
  async function conventionsRow(row, okBtn) {
    const s = await fetchStatus();
    if (!s || s.conventions || !row.isConnected) return;
    const text = h('span', '', 'No EDITMODE.md yet. Push will follow what it finds in your code.');
    const btn = h('button', 'pbtn ghost', 'Draft one');
    btn.title = 'Claude reads your codebase and writes EDITMODE.md (your styling, tokens and components) for you to review';
    row.replaceChildren(text, btn);
    row.hidden = false;
    btn.addEventListener('click', async () => {
      btn.disabled = okBtn.disabled = true;
      btn.replaceChildren(h('span', 'spin'), 'Drafting…');
      try {
        const res = await fetch('/@edit-mode/draft-conventions', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Drafting failed');
        let st;
        do { await new Promise((r) => setTimeout(r, 1500)); st = await fetchStatus(); } while (st?.running === 'draft');
        if (!st?.draft?.ok) throw new Error(st?.draft?.error || 'Drafting failed');
        // The dialog says it; a toast would replace the dialog, so only if it was closed meanwhile.
        if (row.isConnected) row.replaceChildren(h('span', '', 'Drafted EDITMODE.md. Review it in your code editor; Push follows it from now on.'));
        else toast('Drafted', 'EDITMODE.md is in your project. Review it in your code editor; Push follows it from now on.');
      } catch (err) {
        if (row.isConnected) row.hidden = true;
        toast('Couldn’t draft EDITMODE.md', err.message, { error: true, ms: 0 });
      } finally {
        okBtn.disabled = false;
      }
    });
  }

  function openUndoDialog() {
    const files = state.server?.last?.files?.length || 0;
    confirmDialog({
      title: 'Undo previous changes?',
      text: `Restores ${files} file${files === 1 ? '' : 's'} Claude changed, then brings back your edits so you can adjust and push again.`,
      ok: 'Undo',
      onOk: undoPass,
    });
  }

  let toastTimer = 0;
  function toast(label, text, { error = false, ms = 9000, action = null } = {}) {
    const t = h('div', 'toast glassy' + (error ? ' err' : ''));
    const b = h('b');
    b.textContent = label;
    const span = h('span');
    span.textContent = text;
    t.append(b, span);
    if (action) {
      const btn = h('button', 'pbtn primary', action[0]);
      btn.addEventListener('click', (e) => { e.stopPropagation(); closeDialog(); action[1](); });
      t.append(btn);
    }
    t.title = 'Click to dismiss';
    t.addEventListener('click', closeDialog);
    slot.replaceChildren(t);
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => t.isConnected && closeDialog(), ms);
  }

  // ---------- Describing changes ----------
  const NAMES = {
    'background-color': 'Fill', color: 'Text color', 'border-radius': 'Roundness', 'box-shadow': 'Shadow',
    'border-color': 'Stroke color', 'border-width': 'Stroke weight', 'border-style': 'Stroke',
    'outline-color': 'Stroke color', 'outline-width': 'Stroke weight', 'outline-style': 'Stroke',
  };
  const propName = (p) => NAMES[p] || p.charAt(0).toUpperCase() + p.slice(1).replace(/-/g, ' ');
  const pretty = (v) => {
    const s = String(v).replace(/rgba?\([^)]*\)/g, (c) => {
      const p = parseColor(c);
      if (!p) return c;
      if (p.a === 0) return 'none';
      return p.a === 1 ? p.hex : `${p.hex} ${Math.round(p.a * 100)}%`;
    })
      .replace(/url\([^)]*\)/g, 'image') // a data URL is hundreds of characters
      .replace(/(?:repeating-)?(linear|radial|conic)-gradient\([^)]*\)/g, (_, k) => `${k === 'conic' ? 'angular' : k} gradient`); // the panel's names
    return s.length > 40 ? s.slice(0, 39) + '…' : s;
  };
  const PIN = { h: { start: 'left', end: 'right', both: 'left and right', center: 'centered', scale: 'scaling' }, v: { start: 'top', end: 'bottom', both: 'top and bottom', center: 'centered', scale: 'scaling' } };
  // A font the project doesn't load (picked from this computer): it only shows where it's installed (6e).
  const fontNotLoaded = (c) => c.kind === 'style' && c.property === 'font-family' && !loadedByCode(c.value || c.to);
  const describeChange = (c) => describeOne(c) + (!fontNotLoaded(c) ? '' : fontSource(c.value || c.to) === 'google' ? ' · from Google Fonts' : ' · installed on your computer only');
  // What Claude is told about such fonts, on the change (or the new design) that uses them.
  function markFonts(c) {
    if (fontNotLoaded(c)) return { ...c, fontNotLoaded: true, fontSource: fontSource(c.value || c.to) };
    const fonts = c.kind === 'build' ? notLoaded(c.html) : [];
    return fonts.length ? { ...c, fontsNotLoaded: fonts } : c;
  }
  function describeOne(c) {
    const nm = (r) => r?.name ?? r?.element; // the layer's name; the code's tag and classes for Claude
    if (c.fromCanvas != null) {
      const who = nm(c) + (c.scope === 'all' ? ` (all ${c.count})` : c.count > 1 ? ' (just this one)' : '');
      const spot = c.after ? `after ${nm(c.after)}` : c.before ? `before ${nm(c.before)}` : 'first';
      if (c.kind === 'place') {
        const { h: ph, v: pv } = c.constraints;
        const pins = ph === pv && ph === 'center' ? 'centered' : `pinned ${PIN.h[ph]} and ${PIN.v[pv]}`;
        return `Place ${who} freely in ${nm(c.parent)}, ${pins}`;
      }
      if (c.kind === 'group') return `${c.autoLayout ? 'Auto layout frame' : 'Group'} around ${c.children.map(nm).join(', ')}`;
      if (c.kind === 'move') return `Move ${who} ${c.into ? `into ${nm(c.parent)}, ` : ''}${spot}`;
      if (c.kind === 'style' && c.also && c.property === 'background-image') return `Fill of ${who}: ${pretty(c.to === 'none' ? c.also['background-color'] ?? 'none' : c.to)}`;
      if (c.kind === 'insert') return `Add ${c.what === 'text' ? `text “${pretty(c.text ?? '')}”` : c.element.replace(/^new /, '')} in ${nm(c.parent)}, ${spot}`;
    }
    if (c.kind === 'insert' && c.what === 'copy') {
      return `Duplicate ${nm(c.copyOf)} into ${nm(c.parent)}` + (c.after ? `, after ${nm(c.after)}` : ', first');
    }
    if (c.kind === 'insert') {
      const what = c.what === 'text' ? `text “${pretty(c.text ?? '')}”` : `${c.what} ${c.styles.width?.replace('px', '') ?? ''}×${c.styles.height?.replace('px', '') ?? ''}`;
      return `Add ${what} in ${nm(c.parent)}` + (c.after ? `, after ${nm(c.after)}` : ', first');
    }
    if (c.kind === 'group' && c.children.length === 1) return `Wrap ${nm(c.children[0])} in ${nm(c)} (auto layout frame)`;
    if (c.kind === 'group') return `Group ${c.children.map(nm).join(', ')} in ${nm(c)}`;
    const who = nm(c) + (c.scope === 'all' ? ` (all ${c.count})` : c.count > 1 ? ' (just this one)' : '');
    if (c.kind === 'delete') return `Delete ${who}`;
    if (c.kind === 'move' && c.visual?.intent) return c.visual.intent.replace(/\.$/, '') + (c.scope === 'all' ? ` (all ${c.count})` : '');
    if (c.kind === 'move') {
      const where = c.after ? `after ${nm(c.after)}` : 'first';
      const moved = c.parent && c.fromParent && (c.parent.source !== c.fromParent.source || c.parent.index !== c.fromParent.index);
      return moved ? `Move ${who} into ${nm(c.parent)}, ${where}` : `Move ${who}: position ${c.from + 1} → ${c.to + 1}, ${where}`;
    }
    if (c.kind === 'text') { const words = (v) => (c.rich ? v.replace(/<br>/g, '\n').replace(/<em-keep[^>]*><\/em-keep>/g, '◆').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : v); const t = (v) => pretty(words(v)).replace(/\n/g, ' ↵ '); const named = c.name && !t(c.from).startsWith(c.name.replace(/…$/, '')); return `Text${named ? ` of ${who}` : c.scope === 'all' ? ` (all ${c.count})` : ''}: “${t(c.from)}” → “${t(c.to)}”`; }
    return `${propName(c.property)} of ${who}: ${pretty(c.from)} → ${pretty(c.to)}`;
  }

  // ---------- Push → Claude ----------
  function contextFor(list) {
    const seen = new Map();
    // A new design's spot and reused pieces are what Claude needs to look at.
    const refs = list.flatMap((c) => (c.kind === 'build' ? [c.placement?.parent, c.placement?.after, c.placement?.before, ...(c.reuse || [])].filter((r) => r?.source).map((r) => ({ ...r, scope: 'one' })) : [c]));
    for (const c of refs) {
      const key = `${c.source}#${c.scope === 'all' ? 'all' : c.index}`;
      if (seen.has(key) || !c.source) continue;
      const els = [...document.querySelectorAll(`[${ATTR}="${CSS.escape(c.source)}"]`)];
      const el = els[c.scope === 'all' ? 0 : c.index ?? 0];
      if (!el) continue;
      const clone = el.cloneNode(true);
      for (const n of [clone, ...clone.querySelectorAll('[style]')]) n.removeAttribute?.('style');
      const parent = el.parentElement?.closest(`[${ATTR}]`);
      seen.set(key, {
        element: describe(el),
        source: c.source,
        scope: c.scope,
        index: c.index,
        instances: els.length,
        classes: [...el.classList],
        text: (c.kind === 'text' ? c.from : el.textContent).trim().slice(0, 120),
        html: clone.outerHTML.slice(0, 1200),
        parent: parent ? { element: describe(parent), source: parent.getAttribute(ATTR) } : null,
      });
    }
    return [...seen.values()];
  }

  // ---------- New designs (B3d) ----------
  // Each top-level canvas item that isn't a copy: skipped (default), placed on
  // the page at a spot picked on the live page, or made a component. The
  // choice and the spot live on the item (saved with the canvas).
  const buildMode = (n) => (n.dataset.emBuild === 'component' ? 'component' : n.dataset.emBuild === 'place' && placeOf(n) ? 'place' : 'skip');
  const widthMode = (n) => (n.dataset.emWidth === 'fill' ? 'fill' : 'fixed'); // a placed design: as designed, or filling its spot
  const placeOf = (n) => { try { return JSON.parse(n.dataset.emPlace || 'null'); } catch { return null; } };
  const q = (r) => `“${r.name}”`;
  const spotLabel = (at) => (at.after ? `After ${q(at.after)}` : at.before ? `Before ${q(at.before)}` : `Inside ${q(at.parent)}`) + (at.after || at.before ? (at.parent.page ? '' : ` in ${q(at.parent)}`) : '');
  // A design on the page, where it sits: its parent (named as Layers shows
  // it) and its neighbours in the code (another design next to it is named,
  // it's built in the same Push). Neighbours deleted or hidden in this Push
  // are what it replaces.
  function placementOf(n) {
    const parent = n.parentElement;
    const sibs = [...parent.children].filter((k) => k !== host && !NOT_LAYER.test(k.tagName) && (k.hasAttribute(ATTR) || k.hasAttribute(PLACED_ATTR)));
    const i = sibs.indexOf(n);
    const ref = (k) => (!k ? null : k.hasAttribute(PLACED_ATTR) ? { element: `new design “${designName(k)}”`, name: designName(k), design: true } : pageRef(k));
    const seen = levelUp(n) || pageRoot();
    const where = { ...pageRef(parent), name: seen === pageRoot() ? 'Page' : layerName(seen), ...(seen === pageRoot() ? { page: true } : {}) };
    const gone = (k) => k && k.hasAttribute(ATTR) && getComputedStyle(k).display === 'none';
    const replaces = [sibs[i - 1], sibs[i + 1]].filter(gone).map(pageRef);
    return { parent: where, after: ref(sibs[i - 1]), before: ref(sibs[i + 1]), ...(replaces.length ? { replaces } : {}) };
  }
  function buildsToSend() {
    const onPage = placedDesigns().map((n) => {
      const name = designName(n);
      const r = box(n);
      n.dataset.emDesign ||= Math.random().toString(36).slice(2, 10);
      return { kind: 'build', id: n.dataset.emDesign, fromCanvas: 'new', onPage: true, mode: 'place', name, component: componentName(name), element: `new design “${name}”`,
        placement: placementOf(n), width: panel.sizeModeOf(n, 'width') === 'fill' ? 'fill' : 'fixed', size: { width: Math.round(r.width), height: Math.round(r.height) }, ...buildHtml(n) };
    });
    return [...onPage, ...newDesigns().filter((n) => buildMode(n) !== 'skip').map((n) => {
      const name = designName(n);
      const r = box(n);
      n.dataset.emDesign ||= Math.random().toString(36).slice(2, 10); // who it is, across the reload after Push
      return { kind: 'build', id: n.dataset.emDesign, fromCanvas: 'new', mode: buildMode(n), name, component: componentName(name), element: `new design “${name}”`,
        placement: buildMode(n) === 'place' ? placeOf(n) : null, ...(buildMode(n) === 'place' ? { width: widthMode(n) } : {}), size: { width: Math.round(r.width), height: Math.round(r.height) }, ...buildHtml(n) };
    })];
  }
  // After a Push that built new designs (once the page shows the new code).
  function afterBuild() {
    const raw = store.get(KEY.built);
    if (!raw) return;
    store.set(KEY.built, null);
    try {
      for (const b of JSON.parse(raw)) {
        const n = canvasArea()?.querySelector(`:scope > [data-em-design="${CSS.escape(b.id)}"]`);
        if (!n) continue;
        if (b.onPage) { n.remove(); continue; } // built where it sat on the page: its safety copy goes (it moved, Figma)
        if (b.mode === 'component') { n.dataset.emBuild = 'skip'; n.dataset.emBuilt = b.component; continue; }
        rememberLinks(n);
        if (linkDesign(n, b.placement)) n.dataset.emBuilt = b.component;
      }
    } catch (err) { console.error(err); }
  }

  // After Undo of a Push that built designs on the page: put them back where
  // they sat (as designs again); if their spot is gone, onto the canvas.
  // Returns how many couldn't go back on the page.
  async function restorePlaced() {
    const raw = store.get(KEY.onPage);
    store.set(KEY.onPage, null);
    if (!raw) return 0;
    let missing = 0;
    const find = (r) => (r?.source ? document.querySelectorAll(`[${ATTR}="${CSS.escape(r.source)}"]`)[r.index ?? 0] ?? null : null);
    // Once the app has rendered their spots and the canvas has loaded (the fallback).
    const items = JSON.parse(raw);
    for (let i = 0; i < 40 && !items.every((it) => find(it.placement.parent)); i++) await new Promise((r) => setTimeout(r, 100));
    await mounting;
    changes.batch(`restore:${Date.now()}`, () => {
      for (const { html, placement: at } of items) {
        const t = document.createElement('template');
        t.innerHTML = html;
        const el = t.content.firstElementChild;
        if (!el) continue;
        const after = find(at.after), before = find(at.before);
        const parent = after?.parentElement ?? before?.parentElement ?? find(at.parent);
        if (parent) {
          const kids = [...parent.children];
          const index = after?.parentElement === parent ? kids.indexOf(after) + 1 : before?.parentElement === parent ? kids.indexOf(before) : kids.length;
          changes.insert(el, parent, index, { what: 'copy', styles: {}, text: '' });
          continue;
        }
        missing++;
        el.removeAttribute(PLACED_ATTR);
        const area = canvasArea();
        if (!area) continue;
        let home = null;
        try { home = JSON.parse(el.dataset.emHome || 'null'); } catch {}
        el.removeAttribute('data-em-home');
        for (const [p, v] of [['position', 'absolute'], ['left', `${home?.left ?? 0}px`], ['top', `${home?.top ?? 0}px`]]) el.style.setProperty(p, v, 'important');
        changes.insert(el, area, area.children.length, { what: 'copy', styles: {}, text: '' });
      }
    });
    return missing;
  }

  // Where on the live page, as Push refers to page elements.
  const pageRef = (el) => {
    if (!el) return null;
    const src = el.getAttribute(ATTR) ?? el.closest(`[${ATTR}]`)?.getAttribute(ATTR) ?? null;
    const same = el.hasAttribute(ATTR) ? sameSource(el) : [el];
    return { element: describe(el), name: el === pageRoot() ? 'Page' : layerName(el), source: src, index: same.indexOf(el), ...(el === pageRoot() ? { page: true } : {}) };
  };
  // The spot under the pointer: before or after the layer there (by which half
  // the pointer is in, along its parent's direction). ⌘ goes deeper, as when selecting.
  // Without ⌘: the nearest block under the pointer that a design could sit
  // next to: card-sized, among siblings, and not one item of a repeated list
  // (table rows, list items). With ⌘: the deepest element.
  function blockAt(x, y) {
    const root = pageRoot();
    for (let n = deepHit(x, y); n && n !== root && root.contains(n); n = n.parentElement) {
      if (!n.hasAttribute(ATTR) || passThrough(n)) continue;
      const sibs = [...(n.parentElement?.children ?? [])].filter((k) => k.getClientRects().length && !NOT_LAYER.test(k.tagName));
      if (sibs.length < 2) continue;
      const src = n.getAttribute(ATTR);
      if (sibs.every((k) => k.getAttribute(ATTR) === src)) continue; // a row of a list
      const b = box(n);
      if (b.width >= 240 && b.height >= 56) return outermost(n, y);
    }
    return hit(x, y, false);
  }
  // A block that starts (or ends) where its parent does: near that edge you mean the parent
  // (the toolbar at the top of a card: "before the card", not "inside it, before the toolbar").
  function outermost(n, y) {
    const root = pageRoot();
    for (let p = n.parentElement; p && p !== root && root.contains(p); p = p.parentElement) {
      const r = n.getBoundingClientRect(), pr = p.getBoundingClientRect();
      const top = y < r.top + r.height / 2;
      if (Math.abs(top ? r.top - pr.top : pr.bottom - r.bottom) > 4 * view.z + 2) break;
      if (passThrough(p)) continue;
      // Near a top or bottom edge you mean above or below: never beside it in a row.
      const gcs = p.parentElement && getComputedStyle(p.parentElement);
      if (gcs && /flex/.test(gcs.display) && /^row/.test(gcs.flexDirection)) break;
      const sibs = [...(p.parentElement?.children ?? [])].filter((k) => k.getClientRects().length && !NOT_LAYER.test(k.tagName));
      if (p.hasAttribute(ATTR) && sibs.length >= 2) n = p;
    }
    return n;
  }
  function pickSpot(x, y, deep) {
    const el = deep ? hit(x, y, true) : blockAt(x, y);
    if (!el || onCanvas(el) || el === pageRoot() || !pageRoot().contains(el)) return null;
    const parent = deep ? levelUp(el) || pageRoot() : el.parentElement;
    const sibs = deep ? siblingsOf(el) : [...parent.children].filter((k) => k.getClientRects().length && !NOT_LAYER.test(k.tagName) && k !== host);
    const i = sibs.indexOf(el);
    const pcs = getComputedStyle(parent);
    const row = /flex/.test(pcs.display) && /^row/.test(pcs.flexDirection);
    const r = el.getBoundingClientRect();
    const first = row ? x < r.left + r.width / 2 : y < r.top + r.height / 2;
    // In the middle of the gap to the neighbour on that side (Figma), else on the edge.
    const nb = (first ? sibs[i - 1] : sibs[i + 1])?.getBoundingClientRect();
    const near = nb && (row ? Math.abs(nb.top - r.top) < r.height / 2 : true);
    const at = row
      ? (first ? (near && nb.right <= r.left ? (nb.right + r.left) / 2 : r.left) : (near && nb.left >= r.right ? (r.right + nb.left) / 2 : r.right))
      : (first ? (near && nb.bottom <= r.top ? (nb.bottom + r.top) / 2 : r.top) : (near && nb.top >= r.bottom ? (r.bottom + nb.top) / 2 : r.bottom));
    const line = row
      ? { left: at - 1, top: r.top, width: 3, height: r.height }
      : { left: r.left, top: at - 1, width: r.width, height: 3 };
    const after = first ? sibs[i - 1] ?? null : el;
    const before = first ? el : sibs[i + 1] ?? null;
    // Named as Layers shows it (invisible wrappers like <main> skipped); the code location stays the real parent.
    const seen = levelUp(el) || pageRoot();
    const where = { ...pageRef(parent), name: seen === pageRoot() ? 'Page' : layerName(seen), ...(seen === pageRoot() ? { page: true } : {}) };
    return { el, line, first, frame: seen, spot: { parent: where, after: pageRef(after), before: pageRef(before) } };
  }
  function startPick(n) {
    closeDialog();
    select(null);
    state.picking = { design: n };
    toast('Place', `Click where “${designName(n)}” goes on the page. ⌘ to go inside a section, Esc to cancel.`, { ms: 0 });
  }
  function endPick(spot) {
    const n = state.picking?.design;
    state.picking = null;
    insertLine.hidden = true;
    state.hovered = null;
    if (n && spot) { n.dataset.emBuild = 'place'; n.dataset.emPlace = JSON.stringify(spot); }
    closeDialog();
    openPushDialog();
  }

  // Ticked copies' changes, and the first pair of ticked copies that conflict.
  const canvasToSend = () => state.canvasDiff.filter((r) => !skipCopies.has(r.top)).flatMap((r) => r.changes);
  function conflicting() {
    const ticked = new Set(state.canvasDiff.filter((r) => !skipCopies.has(r.top)).map((r) => r.copy.name));
    const c = canvasToSend().find((x) => x.conflict && ticked.has(x.conflict));
    return c ? [c.copyName, c.conflict] : null;
  }

  async function push() {
    if (conflicting()) return;
    // Which fonts are on Google Fonts (rule 4 loads those for everyone): the list must be in first.
    await Promise.race([loadGoogle(), new Promise((r) => setTimeout(r, 4000))]); // offline: carry on without it
    const list = [...variables.pending(), ...changes.list(), ...canvasToSend(), ...buildsToSend()].map(markFonts); // variables first: the rest may use them
    if (!list.length) return;
    if (list.some((c) => c.fromCanvas != null)) store.set(KEY.relink, '1'); // the code moves under the copies: link them again on the next load
    // New designs being built: after the push, a placed one is linked to its new code, a component goes back to Skip.
    const built = list.filter((c) => c.kind === 'build').map((c) => ({ id: c.id, mode: c.mode, placement: c.placement, component: c.component, onPage: c.onPage }));
    store.set(KEY.built, built.length ? JSON.stringify(built) : null);
    // Designs on the page, as they are: Undo puts them back where they sat
    // (saved with the batch on the server, so Undo works from any tab).
    const onPage = placedDesigns().map((n) => ({ html: n.outerHTML, placement: placementOf(n) }));
    if (onPage.length) design.touch(); // their ids reach the canvas save (afterBuild finds the safety copies by them)
    closeDialog();
    select(null);
    state.phase = 'running';
    renderPill();
    try {
      const res = await fetch('/@edit-mode/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: location.href,
          viewport: { width: innerWidth, height: innerHeight },
          changes: list,
          context: contextFor(list),
          ...(onPage.length ? { onPage } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Push failed');
      waitForRun(data.id);
    } catch (err) {
      state.phase = 'idle';
      store.set(KEY.built, null);
      store.set(KEY.relink, null);
      renderPill();
      toast('Push failed', err.message, { error: true, ms: 0 });
    }
  }

  async function fetchStatus() {
    try {
      state.server = await (await fetch('/@edit-mode/status')).json();
    } catch {
      state.server = null;
    }
    return state.server;
  }

  // Stop Claude mid-pass: waitForRun reports it (nothing changed, or Undo for what it already changed).
  async function cancelRun() {
    state.cancelling = true;
    renderPill();
    try {
      const res = await fetch('/@edit-mode/cancel', { method: 'POST' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Couldn’t cancel.');
    } catch (err) {
      state.cancelling = false;
      renderPill();
      toast('Couldn’t cancel', err.message, { error: true, ms: 4000 });
    }
  }

  function waitForRun(id) {
    let misses = 0;
    const timer = setInterval(async () => {
      const s = await fetchStatus();
      // The helper (or dev server) stopped: say so, and keep asking; when it's back it reports how the pass ended.
      if (!s) {
        if (++misses === 4) {
          state.lost = true;
          renderPill();
          toast('Can’t reach Edit Mode', 'It stopped while Claude was working. Start Edit Mode again: this page shows how the push went, and Undo puts back anything it changed.', { error: true, ms: 0 });
        }
        return;
      }
      misses = 0;
      if (state.lost) { state.lost = false; renderPill(); }
      if (s.running) return;
      clearInterval(timer);
      state.cancelling = false;
      if (s.last?.id === id && s.last.ok) {
        store.set(KEY.toast, JSON.stringify({ id, summary: s.last.summary }));
        state.phase = 'idle';
        setOn(false, { force: true }); // unfreezes; the server reloads the page with Claude's changes
        setTimeout(() => location.reload(), 2000); // in case nothing triggered a reload
      } else {
        state.phase = 'idle';
        store.set(KEY.built, null);
        renderPill();
        const run = s.last?.id === id ? s.last : s.failed?.id === id ? s.failed : null;
        const n = run?.files?.length || 0;
        const files = `${n} file${n === 1 ? '' : 's'}`, them = n === 1 ? 'it' : 'them';
        if (run?.cancelled) {
          if (!n) toast('Push cancelled', 'Nothing in your code changed, and your edits are still here.', { ms: 4000 });
          else toast('Push cancelled partway', `Claude had already changed ${files}. Undo puts ${them} back and keeps your edits.`, { ms: 0, action: ['Undo', openUndoDialog] });
          return;
        }
        const why = run?.error || 'Unknown error.';
        if (!n) toast('Claude couldn’t finish', `${why} Nothing in your code changed, and your edits are still here.`, { error: true, ms: 0 });
        // It stopped partway: the files it changed stay changed until Undo puts them back.
        else toast('Claude stopped partway', `${why} It had already changed ${files}. Undo puts ${them} back and keeps your edits.`, { error: true, ms: 0, action: ['Undo', openUndoDialog] });
      }
    }, 1000);
  }

  async function undoPass() {
    state.phase = 'undoing';
    renderPill();
    try {
      const res = await fetch('/@edit-mode/undo', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Undo failed');
      store.set(KEY.reapply, JSON.stringify(data.changes.filter((c) => c.fromCanvas == null && c.kind !== 'variable'))); // canvas rows: the copies still have them
      store.set(KEY.onPage, data.onPage?.length ? JSON.stringify(data.onPage) : null); // designs that sat on the page go back there
      store.set(KEY.on, '1');
      store.set(KEY.relink, '1');
      if (data.skipped?.length) {
        store.set(KEY.toast, JSON.stringify({ label: 'Undone, mostly', summary: `Left alone because they were edited after Claude: ${data.skipped.join(', ')}` }));
      }
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      state.phase = 'idle';
      renderPill();
      toast('Undo failed', err.message, { error: true, ms: 0 });
    }
  }

  // ---------- Picking elements ----------
  // Clicking inside an SVG icon selects the whole <svg>, not a <path>.
  function pickable(el) {
    if (!(el instanceof Element)) return null;
    let svg = el.closest('svg');
    while (svg && svg.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg');
    if (svg) el = svg;
    if (el === document.documentElement || el === document.body || el === host || el.hasAttribute(CANVAS_ATTR)) return null;
    return el;
  }

  // The deepest element under the pointer (⌘-click, the Text tool, scrolling).
  // Locked layers (and what's inside them) are skipped: clicks fall through.
  // A wrapper you can't see is never picked: its frame is (Figma view, util.js › passThrough).
  function deepHit(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === host) continue;
      let p = pickable(el);
      while (p && passThrough(p) && p !== pageRoot()) p = p.parentElement;
      if (p && groupBox(p)) continue; // a group's empty area: what's under it (over its contents, they come first)
      if (!p || !layers.isLocked(p)) return p;
    }
    return null;
  }
  // Levels and siblings in the Figma view.
  // Two roots on the board: the page, and the design canvas beside it.
  const rootOf = (el) => (onCanvas(el) ? canvasArea() : pageRoot());
  const levelUp = (el) => visualParent(el, rootOf(el));
  const siblingsOf = (el) => visualKids(levelUp(el), (k) => k !== host && !NOT_LAYER.test(k.tagName) && k.getClientRects().length > 0);

  // The page's top level, like a Figma page's top-level frames: skip down
  // through wrappers with a single visible child (body > #root > main.page),
  // and the children of what's left are the top-level layers.
  const layerKids = (n) => [...n.children].filter((k) => k !== host && !NOT_LAYER.test(k.tagName) && !k.hasAttribute(CANVAS_ATTR) &&
    (k.getClientRects().length || changes.hidden(k))); // hidden with the eye: still a layer (hidden by the app: not)
  function pageRoot() {
    let n = document.body;
    for (let kids = layerKids(n); kids.length === 1 && !LEAF.test(kids[0].tagName); kids = layerKids(n)) n = kids[0];
    return n;
  }

  // What a click selects, the Figma way: the layer at the current level.
  // The level is the selection's parent (top level when nothing is selected);
  // a click outside it walks up until a level contains the click. Clicking a
  // level's own background selects that level's frame. `deep` (⌘) picks the
  // deepest element instead.
  function hit(x, y, deep = false) {
    const el = deepHit(x, y);
    if (deep || !el) return el;
    const root = rootOf(el);
    if (el === root || !root.contains(el)) return null; // the page background
    const sel = state.selected;
    let ctx = sel && sel !== root && root.contains(sel) ? levelUp(sel) : root;
    while (ctx !== root && (ctx === el || !ctx.contains(el))) ctx = levelUp(ctx);
    let n = el;
    while (levelUp(n) !== ctx) n = n.parentElement;
    return pickable(n) || n;
  }

  // One level deeper inside `el`, under (x, y): its child that holds the point.
  function hitInside(el, x, y) {
    const d = deepHit(x, y);
    if (!d || d === el || !el.contains(d)) return null;
    let n = d;
    while (levelUp(n) !== el) n = n.parentElement;
    return pickable(n) || n;
  }

  function select(el) {
    state.selected = el;
    state.multi = el ? [el] : [];
    panel.show(el);
  }

  // ---------- Pointer: select, drag to move, tools ----------
  // Press: select the layer under the pointer at the current level (see hit),
  // or the deepest one with ⌘. Pressing inside the selection keeps it, so a
  // selected card can be dragged by its title or image. Drag past 4px: move
  // it. Pressing one of several selected elements keeps them all until
  // release. Shift-click adds siblings to the selection.
  let press = null;
  let pointer = null; // last pointer position, to refresh hover when ⌘ is pressed
  let drag = null;
  let draw = null; // a shape being placed with a tool

  // Pressing on the canvas leaves the panel field you were in first, so its edit lands on what
  // was selected, and ⌘Z and the arrow keys work on the canvas again (Figma).
  glass.addEventListener('pointerdown', () => {
    if (shadow.activeElement?.matches('input, textarea')) shadow.activeElement.blur();
  });

  // Picking a spot on the page for a new design (B3d): the line shows where it goes.
  glass.addEventListener('pointerdown', (e) => {
    if (!state.picking || e.button !== 0 || spaceDown) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const s = pickSpot(e.clientX, e.clientY, e.metaKey || e.ctrlKey);
    if (s) endPick(s.spot);
  });
  glass.addEventListener('pointermove', (e) => {
    if (!state.picking || pan) return;
    e.stopImmediatePropagation();
    pointer = { x: e.clientX, y: e.clientY, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
    const s = pickSpot(e.clientX, e.clientY, e.metaKey || e.ctrlKey);
    state.hovered = s?.el ?? null;
    insertLine.hidden = !s;
    if (s) place(insertLine, s.line);
  });
  window.addEventListener('keydown', (e) => {
    if (!state.picking || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    endPick(null);
  }, true);

  // Space-drag or middle-drag pans the canvas (Figma).
  let pan = null;
  let spaceDown = false;
  glass.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'idle' || !(e.button === 1 || (e.button === 0 && spaceDown))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    glass.setPointerCapture(e.pointerId);
    pan = { x: e.clientX, y: e.clientY };
    state.hovered = null;
    glass.classList.add('panning');
  });
  glass.addEventListener('pointermove', (e) => {
    if (!pan) return;
    e.stopImmediatePropagation();
    canvas.panBy(e.clientX - pan.x, e.clientY - pan.y);
    pan = { x: e.clientX, y: e.clientY };
  });
  const endPan = (e) => {
    if (!pan) return;
    e.stopImmediatePropagation();
    pan = null;
    glass.classList.remove('panning');
  };
  glass.addEventListener('pointerup', endPan);
  glass.addEventListener('pointercancel', endPan);
  const trackSpace = (e) => {
    if (e.code !== 'Space' || state.editing) return;
    const path = e.composedPath();
    if (path.includes(host) && /^(INPUT|SELECT|TEXTAREA)$/.test(path[0].tagName)) return;
    if (!state.on) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    spaceDown = e.type === 'keydown';
    glass.classList.toggle('grab', spaceDown);
  };
  window.addEventListener('keydown', trackSpace, true);
  window.addEventListener('keyup', trackSpace, true);
  window.addEventListener('blur', () => { spaceDown = false; glass.classList.remove('grab'); });

  glass.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || state.phase !== 'idle') return;
    if (e.ctrlKey && !e.metaKey && /Mac/.test(navigator.platform)) return; // ⌃-click is a right-click on a Mac: the menu
    e.preventDefault();
    glass.setPointerCapture(e.pointerId);
    if (state.tool === 'text') {
      const onText = deepHit(e.clientX, e.clientY);
      if (onText && editable(onText)) { // like Figma: the Text tool edits text you click on
        setTool('select');
        select(onText);
        startText(onText);
        return;
      }
    }
    if (state.tool !== 'select') {
      const drop = toolDrop(e.clientX, e.clientY);
      if (drop) {
        draw = { x: e.clientX, y: e.clientY, drop };
        // Drawing freely on the canvas snaps (⌃ draws freely): the press point now, the corner as it moves.
        if (drop.free && onCanvas(drop.container)) {
          const c = drop.container;
          draw.ts = snapper.targets([], { canvas: canvasArea(), page: document.body,
            near: [...(c === canvasArea() ? [] : [c]), ...ancestorsOf([c])] });
          if (!e.ctrlKey) [draw.x, draw.y] = snapper.point(e.clientX, e.clientY, draw.ts);
        }
      }
      return;
    }
    if (e.shiftKey && state.selected) {
      const add = multiTarget(e.clientX, e.clientY, e.metaKey || e.ctrlKey);
      if (add) toggleMulti(add);
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    let el = hit(e.clientX, e.clientY, mod);
    if (state.multi.length > 1 && !mod) {
      // Pressing anywhere inside one of several selected elements grabs them all, even across containers.
      const d = deepHit(e.clientX, e.clientY);
      el = (d && state.multi.find((x) => x.contains(d))) || el;
    }
    const keep = !!(el && state.multi.length > 1 && state.multi.includes(el));
    if (!keep) select(el);
    press = { x: e.clientX, y: e.clientY, el, target: el, keep };
  });

  glass.addEventListener('pointermove', (e) => {
    const x = e.clientX;
    const y = e.clientY;
    pointer = { x, y, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
    if (draw) return showDraw(x, y, e.shiftKey, e.ctrlKey);
    if (state.tool !== 'select') { state.hovered = null; return showDrop(toolDrop(x, y), true); }
    if (press && !drag && press.target && Math.hypot(x - press.x, y - press.y) > 4) {
      // Several selected: they all move (pressed one leads), in page order.
      const els = press.keep ? [press.target, ...state.multi.filter((k) => k !== press.target)] : [press.target];
      if (e.altKey) {
        // ⌥-drag: drag copies and leave the originals where they were (Figma).
        const g = `altdrag:${Date.now()}`;
        const copies = els.map((k) => insertCopies([{ clone: cloneFor(k), from: k }], k, g, { duplicate: true })[0]);
        if (copies.every(Boolean)) { selectAll(copies); startDrag(copies, press); drag && (drag.group = g); }
      } else startDrag(els, press);
    }
    if (drag) return updateDrag(x, y);
    if (!press) state.hovered = hoverAt(x, y, e);
  });

  glass.addEventListener('pointerup', (e) => {
    if (draw) { finishDraw(...drawPoint(e.clientX, e.clientY, e.ctrlKey), e.shiftKey); draw = null; return; }
    if (drag) finishDrag();
    else if (press?.keep) select(press.el);
    press = null;
  });
  glass.addEventListener('pointercancel', () => {
    if (drag?.canvas) unlift(drag.canvas.lifted);
    drag = press = draw = null;
    endDragUI();
  });
  glass.addEventListener('pointerleave', () => {
    pointer = null;
    if (!press) state.hovered = null;
    if (state.tool !== 'select' && !draw) showDrop(null);
  });

  const flowKids = (parent) => [...parent.children].filter((k) => {
    if (k === host) return false;
    const cs = getComputedStyle(k);
    return cs.display !== 'none' && !/absolute|fixed/.test(cs.position) && k.getClientRects().length;
  });

  // Elements that hold text or are controls never become containers.
  const LEAF = /^(P|H[1-6]|SPAN|A|BUTTON|LABEL|IMG|INPUT|TEXTAREA|SELECT|svg|SVG|VIDEO|CANVAS|IFRAME|STRONG|EM|B|I|SMALL|CODE)$/;
  const isFrame = (n) => n.dataset?.emKind === 'frame'; // a canvas frame (kept across reloads)
  // Placed freely on the canvas (top level, or in a frame without auto layout): moves by x/y.
  const isLoose = (k) => onCanvas(k) && getComputedStyle(k).position === 'absolute';
  const canContain = (n) => (n.hasAttribute(ATTR) || !!n.dataset.emNew || !!n.dataset.emCopyOf || !!n.dataset.emFrom || isFrame(n) || n.dataset.emKind === 'group') && !LEAF.test(n.tagName) && !n.closest('svg');

  // The insertion line beside sibling `s` (rect `r`), centred in the gap to
  // its neighbour when there is one.
  function gapLine(sibs, s, r, after, horizontal) {
    const i = sibs.indexOf(s);
    const nb = sibs[after ? i + 1 : i - 1]?.getBoundingClientRect();
    if (horizontal) {
      let lx = after ? r.right : r.left;
      if (nb && Math.abs(nb.top - r.top) < r.height / 2) lx = after ? (r.right + nb.left) / 2 : (nb.right + r.left) / 2;
      return { left: lx - 1, top: r.top, width: 2, height: r.height };
    }
    let ly = after ? r.bottom : r.top;
    if (nb) ly = after ? (r.bottom + nb.top) / 2 : (nb.bottom + r.top) / 2;
    return { left: r.left, top: ly - 1, width: r.width, height: 2 };
  }

  // Where a new shape or text from a tool would land at (x, y): a container
  // and an index among its element children, plus the insertion line. Empty
  // boxes only take one if they were added in this session.
  function dropAt(x, y) {
    const hitEl = document.elementsFromPoint(x, y).find((n) => n !== host);
    let container = null;
    for (let n = hitEl; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (!canContain(n) || (!flowKids(n).length && !n.dataset.emNew && !isFrame(n))) continue;
      container = n;
      break;
    }
    if (!container) return null;
    return flowSpot(container, x, y);
  }

  // Where (x, y) falls among an auto-layout (or plain) container's children:
  // an index, plus the insertion line.
  function flowSpot(container, x, y) {
    const sibs = flowKids(container);
    if (!sibs.length) return { container, toIndex: 0, line: null };
    const cs = getComputedStyle(container);
    const horizontal = (/flex/.test(cs.display) && cs.flexDirection.startsWith('row')) || /grid/.test(cs.display);
    let best = null;
    let bestD = Infinity;
    for (const s of sibs) {
      const r = s.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < bestD) { bestD = d; best = { s, r }; }
    }
    const { s, r } = best;
    const after = horizontal ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
    const toIndex = [...container.children].indexOf(s) + (after ? 1 : 0);

    const line = gapLine(sibs, s, r, after, horizontal);
    return { container, toIndex, line };
  }

  // Live page: a drag only reorders, inside the frame the element sits in as
  // you see it (the Figma view, so its siblings may live in different code
  // parents, e.g. Nav next to Hero across a skipped <main>). Moving into
  // another frame is a change of structure: that's the canvas's job (ROADMAP
  // › "The plan from here"). `moving`: everything dragged (one frame only).
  const inFlow = (k) => k !== host && !NOT_LAYER.test(k.tagName) && k.getClientRects().length > 0 &&
    !/absolute|fixed/.test(getComputedStyle(k).position) && getComputedStyle(k).display !== 'none';
  function reorderAt(x, y, el, moving) {
    const frameEl = levelUp(el);
    if (!frameEl || !inFlow(el) || moving.some((m) => levelUp(m) !== frameEl)) return null;
    // Let go outside the frame (beyond a 24px margin): nothing moves.
    const fr = frameEl.getBoundingClientRect();
    if (x < fr.left - 24 || x > fr.right + 24 || y < fr.top - 24 || y > fr.bottom + 24) return null;
    const sibs = visualKids(frameEl, inFlow).filter((k) => !moving.includes(k));
    if (!sibs.length) return null;
    const cs = getComputedStyle(frameEl);
    const horizontal = (/flex/.test(cs.display) && cs.flexDirection.startsWith('row')) || /grid/.test(cs.display) ||
      /^inline/.test(getComputedStyle(el).display);
    let best = null;
    let bestD = Infinity;
    for (const s of sibs) {
      const r = s.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < bestD) { bestD = d; best = { s, r }; }
    }
    const { s, r } = best;
    const after = horizontal ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
    // In the code: right before or after that sibling, in its own parent.
    const container = s.parentElement;
    const others = [...container.children].filter((k) => !moving.includes(k));
    const toIndex = others.indexOf(s) + (after ? 1 : 0);

    const line = gapLine(sibs, s, r, after, horizontal);
    return { container, toIndex, line, frame: frameEl };
  }

  // Where a tool draws at (x, y). On the canvas: into the frame under the
  // pointer, or loose on the board (`free`: placed at x/y, like Figma's
  // top-level frames). The Frame tool only works on the canvas: structure
  // lives there (ROADMAP › "The plan from here").
  function toolDrop(x, y) {
    const area = canvasArea();
    const hits = document.elementsFromPoint(x, y);
    if (!area || !hits.includes(area)) return state.tool === 'frame' ? null : dropAt(x, y);
    // The canvas is freeform: things stay where you draw them. Only a frame
    // you've given auto layout stacks what goes into it.
    const into = hits.find((n) => n === area || (onCanvas(n) && isFrame(n)));
    if (into !== area && /flex|grid/.test(getComputedStyle(into).display)) return flowSpot(into, x, y);
    return { container: into, toIndex: into.children.length, line: null, free: true };
  }

  function showDrop(drop, alwaysTarget = false) {
    insertLine.hidden = !drop?.line;
    if (drop?.line) place(insertLine, drop.line);
    const box = drop?.frame ?? drop?.container;
    targetBox.hidden = !drop || drop.free || (!alwaysTarget && box === drag?.frame);
    if (!targetBox.hidden) place(targetBox, box.getBoundingClientRect());
  }

  // Move something placed freely by (dx, dy) CSS px, keeping its constraints.
  const setter = (k) => (p, v) => changes.set(k, 'one', p, v);
  function shiftBy(k, dx, dy) {
    const b = frameBox(k);
    placeBox(k, setter(k), { x: b.x + dx, y: b.y + dy });
  }

  // ---------- Moving things on the canvas (C4a) ----------
  // Figma's rules: let go over a frame and it goes inside (kept where you see
  // it in a frame without auto layout; into the flow of one with auto
  // layout); over the empty canvas, it's top-level. Rectangles, ellipses,
  // images and text don't take children, and wrappers the Figma view skips
  // pass the drop to their parent.
  const NO_KIDS = /^(image|rectangle|ellipse|text)$/;
  const ownText = (n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim());
  function receives(n, els) {
    if (!n) return false;
    if (n === canvasArea()) return true;
    return onCanvas(n) && canContain(n) && !NO_KIDS.test(n.dataset.emKind || '') && !ownText(n) && !passThrough(n) &&
      !els.some((e) => e === n || e.contains(n));
  }
  const takesFlow = (n) => n !== canvasArea() && /flex|grid/.test(getComputedStyle(n).display);
  // Where a canvas drag lands: { container, anchor } (anchor: the child it
  // goes before, null for the end; undefined in a free frame) plus the line.
  function canvasDropAt(x, y, els) {
    const into = document.elementsFromPoint(x, y).find((n) => n !== host && receives(n, els));
    if (!into) return null;
    if (!takesFlow(into)) return { container: into, anchor: undefined, line: null };
    const f = flowSpot(into, x, y);
    return { container: into, anchor: into.children[f.toIndex] ?? null, line: f.line };
  }

  // ---------- Designs onto the live page ----------
  // A canvas design dragged over the page goes before or after the block
  // under the pointer, picked as Push's Place does (the nearest card-sized
  // block; ⌘ goes as deep as selecting does), into the flow of its frame.
  // Placing freely on the page isn't possible: the page is code, and code has flow.
  function pageDropAt(x, y, deep) {
    const s = pickSpot(x, y, deep);
    if (!s) return null;
    return { container: s.el.parentElement, anchor: s.first ? s.el : s.el.nextElementSibling, line: s.line, frame: s.frame, page: true };
  }
  // How it sits in the page's flow: no longer placed at x/y, its size as
  // designed (Fill on the canvas becomes Fixed, as in Figma; Hug stays Hug).
  function sizing(k) {
    const b = box(k);
    return { w: b.width, h: b.height, wMode: panel.sizeModeOf(k, 'width'), hMode: panel.sizeModeOf(k, 'height') };
  }
  function joinPage(k, was) {
    const cs = getComputedStyle(k);
    if (/absolute|fixed/.test(cs.position)) changes.set(k, 'one', 'position', 'relative');
    for (const side of ['left', 'top', 'right', 'bottom']) if (cs.getPropertyValue(side) !== 'auto') changes.set(k, 'one', side, 'auto');
    if (k.style.getPropertyValue('translate')) changes.set(k, 'one', 'translate', 'none');
    // As designed: a fixed size doesn't shrink to fit a row (Figma).
    const pcs = getComputedStyle(k.parentElement);
    const main = /flex/.test(pcs.display) ? (/^row/.test(pcs.flexDirection) ? was.wMode : was.hMode) : null;
    if (main === 'fixed' && cs.flexShrink !== '0') changes.set(k, 'one', 'flex-shrink', '0');
    const b = box(k);
    for (const [p, size, mode] of [['width', was.w, was.wMode], ['height', was.h, was.hMode]]) {
      if (mode !== 'fill' && Math.abs(b[p] - size) < 0.5) continue;
      changes.set(k, 'one', p, mode === 'hug' ? 'fit-content' : `${Math.round(size)}px`);
    }
  }
  // Where it goes back to on the canvas if the page reloads (design.js saves it there).
  function homeOf(k, at) {
    if (!onCanvas(k)) return placedOf(k)?.dataset.emHome ?? null;
    const area = canvasArea();
    const r = k.getBoundingClientRect(), ar = area.getBoundingClientRect();
    const [l, t] = at ?? [(r.left - ar.left) / view.z - area.clientLeft, (r.top - ar.top) / view.z - area.clientTop];
    return JSON.stringify({ left: Math.round(l), top: Math.round(t) });
  }
  // Move canvas designs (or designs already on the page) into the page's
  // flow, before `anchor`. One undo step; the look is kept.
  function placeOnPage(els, container, { anchor, looks, homes, group } = {}) {
    const before = els.map((k, i) => ({
      look: looks?.[i] ?? lookOf(k),
      size: sizing(k),
      home: homeOf(k, homes?.find((h) => h[0] === k)?.slice(1)),
    }));
    changes.batch(group ?? `topage:${Date.now()}`, () => {
      els.forEach((k, i) => {
        k.setAttribute(PLACED_ATTR, ''); // first: from here on its edits aren't page edits
        if (before[i].home) k.dataset.emHome = before[i].home;
        const rest = [...container.children].filter((c) => c !== k);
        changes.move(k, 'one', anchor ? rest.indexOf(anchor) : rest.length, container);
        keepLook(before[i].look, (n, p, v) => changes.set(n, 'one', p, v));
        joinPage(k, before[i].size);
      });
    });
    selectAll(els);
    return true;
  }
  // ⌘V of canvas things with something on the page selected: copies of
  // them, as designs on the page (after it, or inside it if it's auto layout).
  function pasteToPage(items, anchor) {
    const live = items.filter((it) => it.from?.isConnected);
    const into = /flex|grid/.test(getComputedStyle(anchor).display) && !live.some((it) => it.from === anchor);
    const parent = into ? anchor : anchor.parentElement;
    if (!parent || !live.length) return [];
    let index = into ? parent.children.length : [...parent.children].indexOf(anchor) + 1;
    const made = live.map(({ from }) => ({ look: lookOf(from), size: sizing(from), home: homeOf(from), from }));
    const added = [];
    changes.batch(`paste:${Date.now()}`, () => {
      for (const m of made) {
        const el = m.from.cloneNode(true);
        const all = [el, ...el.querySelectorAll('*')];
        for (const n of all) for (const a of ['data-em-new', 'data-em-copy-of', 'data-em-design', 'data-em-build', 'data-em-place', 'data-em-built', 'contenteditable']) n.removeAttribute(a);
        el.setAttribute(PLACED_ATTR, '');
        if (m.home) {
          const h = JSON.parse(m.home);
          el.dataset.emHome = JSON.stringify({ left: h.left + 20, top: h.top + 20 }); // a copy: beside the original
        }
        changes.insert(el, parent, index++, { what: 'copy', styles: {}, text: '' });
        keepLook({ to: all, looks: m.look.looks }, (n, p, v) => changes.set(n, 'one', p, v));
        joinPage(el, m.size);
        added.push(el);
      }
    });
    return added;
  }

  // While dragging, the elements sit at the top of the canvas (nothing clips
  // them, nothing covers them) and look as they did. All of it is undone
  // before the real move, which is what gets recorded.
  function lift(els) {
    const area = canvasArea();
    const ar = area.getBoundingClientRect();
    const nodes = els.flatMap((k) => [k, ...k.querySelectorAll('*')]);
    const lifted = {
      styles: nodes.map((n) => [n, n.getAttribute('style')]),
      spots: els.map((k) => [k, k.parentElement, k.nextSibling]),
      looks: els.map((k) => (k.parentElement === area ? null : lookOf(k))),
      at: [],
    };
    const rects = els.map((k) => k.getBoundingClientRect()); // all first: lifting one reflows the rest
    els.forEach((k, i) => {
      const r = rects[i];
      const [l, t] = [(r.left - ar.left) / view.z - area.clientLeft, (r.top - ar.top) / view.z - area.clientTop];
      area.append(k);
      const set = (p, v) => k.style.setProperty(p, v, 'important');
      set('position', 'absolute');
      set('left', `${l}px`); set('top', `${t}px`); set('right', 'auto'); set('bottom', 'auto');
      set('width', `${r.width / view.z}px`); set('height', `${r.height / view.z}px`);
      set('margin', '0px'); set('pointer-events', 'none'); set('translate', 'none');
      if (lifted.looks[i]) keepLook(lifted.looks[i], (n, p, v) => n.style.setProperty(p, v, 'important'));
      lifted.at.push([k, l, t]);
    });
    return lifted;
  }
  function unlift({ styles, spots }) {
    for (const [k, parent, next] of spots) parent.insertBefore(k, next?.parentNode === parent ? next : null);
    for (const [n, st] of styles) { if (st == null) n.removeAttribute('style'); else n.setAttribute('style', st); }
  }

  // Move `els` into `container` (one undo step). In a frame without auto
  // layout they stay where `rects` (screen) say, at their size; into auto
  // layout they join the flow before `anchor`. `anchor` undefined: keep the
  // order if they're already in there, else add at the end. Their look is
  // kept wherever they go. Also used by Layers.
  function moveOnCanvas(els, container, { anchor, rects, looks, group } = {}) {
    const area = canvasArea();
    if (!area || !receives(container, els)) return false;
    const free = !takesFlow(container);
    rects ??= els.map((k) => k.getBoundingClientRect());
    const before = els.map((k, i) => ({
      look: k.parentElement === container ? null : looks?.[i] ?? lookOf(k),
      fill: free && /absolute|fixed/.test(getComputedStyle(k).position) === false
        ? { width: panel.sizeModeOf(k, 'width') === 'fill', height: panel.sizeModeOf(k, 'height') === 'fill' } : null,
    }));
    changes.batch(group ?? `canvasmove:${Date.now()}`, () => {
      // Freely placed things are placed from their frame's corner.
      if (free && container !== area && getComputedStyle(container).position === 'static') changes.set(container, 'one', 'position', 'relative');
      els.forEach((k, i) => {
        if (anchor !== undefined || k.parentElement !== container) {
          const rest = [...container.children].filter((c) => c !== k);
          changes.move(k, 'one', anchor ? rest.indexOf(anchor) : rest.length, container);
        }
        if (before[i].look) keepLook(before[i].look, (n, p, v) => changes.set(n, 'one', p, v));
        const cs = getComputedStyle(k);
        if (free) {
          const cr = container.getBoundingClientRect();
          const r = rects[i];
          if (cs.position !== 'absolute') changes.set(k, 'one', 'position', 'absolute');
          for (const side of ['margin-top', 'margin-right', 'margin-bottom', 'margin-left']) if (num(cs.getPropertyValue(side))) changes.set(k, 'one', side, '0px');
          // Something that filled its old container keeps its size (Figma: Fill becomes Fixed).
          if (before[i].fill?.width) changes.set(k, 'one', 'width', `${Math.round(r.width / view.z)}px`);
          if (before[i].fill?.height) changes.set(k, 'one', 'height', `${Math.round(r.height / view.z)}px`);
          // Where it was let go, under its constraints (Left/Top unless it has others).
          placeBox(k, setter(k), { x: (r.left - cr.left) / view.z - container.clientLeft, y: (r.top - cr.top) / view.z - container.clientTop });
        } else if (/absolute|fixed/.test(cs.position)) { // joins the flow
          changes.set(k, 'one', 'position', 'relative');
          for (const side of ['left', 'top', 'right', 'bottom']) if (cs.getPropertyValue(side) !== 'auto') changes.set(k, 'one', side, 'auto');
          if (k.style.getPropertyValue('translate')) changes.set(k, 'one', 'translate', 'none');
        }
      });
    });
    panel.show(state.selected);
    return true;
  }

  // `els`: what moves; the first one leads (it picks the drop spot).
  function startDrag(els, p) {
    const el = els[0];
    const parent = el?.parentElement;
    if (!parent || parent === document.documentElement || el === document.body) { press = null; return; }
    const r = unionRect(els);
    drag = { el, els: inOrder(els), parent, frame: levelUp(el), rect: r, dx: p.x - r.left, dy: p.y - r.top, drop: null };
    state.hovered = null;
    glass.classList.add('dragging');
    // On the canvas: lifted above everything and following the pointer, then
    // dropped into whatever frame is under it (Figma).
    // Designs moved onto the page drag the same way: back to the canvas, or elsewhere on the page.
    if (els.every((k) => (onCanvas(k) && k !== canvasArea()) || placedOf(k))) { drag.canvas = { x: p.x, y: p.y, lifted: lift(drag.els) }; return; }
    frame.classList.add('moving');
    multiLayer.classList.add('moving');
  }

  function updateDrag(x, y) {
    if (drag.canvas) {
      const { lifted } = drag.canvas;
      // Over the canvas: into a frame or onto the board; over the page: into its flow.
      drag.drop = canvasDropAt(x, y, drag.els) ?? pageDropAt(x, y, pointer?.metaKey || pointer?.ctrlKey);
      let sx = x - drag.canvas.x;
      let sy = y - drag.canvas.y;
      // Snap (⌃ places freely): its edges and centre to what's around.
      const key = `${view.z}|${canvasArea()?.getBoundingClientRect().left}|${canvasArea()?.getBoundingClientRect().top}`;
      if (drag.canvas.snapKey !== key) { // first move, or the view moved: measure again
        drag.canvas.snapKey = key;
        drag.canvas.ts = snapTargetsFor(drag.els);
        const r = unionRect(drag.els);
        const [ax, ay] = drag.canvas.applied || [0, 0]; // how far they've been moved so far (screen px)
        drag.canvas.r0 = { left: r.left - ax, top: r.top - ay, right: r.right - ax, bottom: r.bottom - ay, width: r.width, height: r.height };
      }
      const r0 = drag.canvas.r0;
      if (!pointer?.ctrlKey && !drag.drop?.page) {
        const at = (ax, ay) => ({ left: r0.left + ax, top: r0.top + ay, right: r0.right + ax, bottom: r0.bottom + ay, width: r0.width, height: r0.height });
        const s = snapper.move(at(sx, sy), drag.canvas.ts);
        sx += s.dx;
        sy += s.dy;
        snapper.show(at(sx, sy), drag.canvas.ts);
      } else snapper.clear();
      drag.canvas.applied = [sx, sy];
      const dx = sx / view.z;
      const dy = sy / view.z;
      for (const [k, l, t] of lifted.at) {
        k.style.setProperty('left', `${l + dx}px`, 'important');
        k.style.setProperty('top', `${t + dy}px`, 'important');
      }
      showDrop(drag.drop && { ...drag.drop, free: drag.drop.container === canvasArea() }, true);
      return;
    }
    drag.drop = reorderAt(x, y, drag.el, drag.els);
    showDrop(drag.drop);
    place(ghostBox, { left: x - drag.dx, top: y - drag.dy, width: drag.rect.width, height: drag.rect.height });
    ghostBox.hidden = false;
  }

  function endDragUI() {
    snapper.clear();
    ghostBox.hidden = insertLine.hidden = targetBox.hidden = true;
    glass.classList.remove('dragging');
    frame.classList.remove('moving');
    multiLayer.classList.remove('moving');
  }

  // Drop: everything dragged lands together, in page order, before `anchor`
  // (the container's child that was at toIndex). One undo step.
  function finishDrag() {
    const { els, drop, group, canvas: onBoard } = drag;
    drag = null;
    endDragUI();
    if (onBoard) {
      const rects = els.map((k) => k.getBoundingClientRect()); // where they were let go
      unlift(onBoard.lifted);
      if (drop?.page) placeOnPage(els, drop.container, { anchor: drop.anchor, looks: onBoard.lifted.looks, homes: onBoard.lifted.at, group });
      else if (drop) moveOnCanvas(els, drop.container, { anchor: drop.anchor, rects, looks: onBoard.lifted.looks, group });
      selectAll(els);
      return;
    }
    if (!drop) return;
    const { container } = drop;
    const anchor = [...container.children].filter((k) => !els.includes(k))[drop.toIndex] ?? null;
    const kids = [...container.children];
    const at = els.map((k) => kids.indexOf(k));
    const end = anchor ? kids.indexOf(anchor) : kids.length;
    const inPlace = at.every((i, n) => i === end - els.length + n); // already there, side by side
    if (!inPlace) {
      const scope = els.length > 1 ? 'one' : state.scope;
      changes.batch(group ?? `move:${Date.now()}`, () => {
        for (const k of els) {
          const rest = [...container.children].filter((c) => c !== k);
          changes.move(k, scope, anchor ? rest.indexOf(anchor) : rest.length, container);
        }
      });
    }
    panel.show(state.selected);
  }

  // Double-click goes one level deeper (Figma). On text that's already the
  // selection, it starts editing.
  function drill(x, y) {
    if (state.phase !== 'idle' || state.tool !== 'select') return;
    const sel = state.selected;
    if (!sel) return;
    const inner = hitInside(sel, x, y);
    if (inner) select(inner);
    else if (editable(sel)) startText(sel);
  }
  glass.addEventListener('dblclick', (e) => drill(e.clientX, e.clientY));

  // The glass covers the page, so pass scrolling through to whatever scrollable
  // element is underneath. (Over plain page areas the window scrolls by itself.)
  // Wheel: ⌘-scroll or pinch zooms around the pointer (Figma). Otherwise a
  // scrollable element under the pointer scrolls; if there isn't one, the
  // canvas pans (Shift turns vertical scrolling sideways).
  glass.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) {
      canvas.zoomAt(view.z * Math.exp(-e.deltaY * k * (e.ctrlKey && !e.metaKey ? 0.01 : 0.005)), e.clientX, e.clientY);
      return;
    }
    let dx = e.deltaX * k;
    let dy = e.deltaY * k;
    if (e.shiftKey && !dx) [dx, dy] = [dy, 0];
    const scroller = scrollableAt(deepHit(e.clientX, e.clientY), { deltaX: dx, deltaY: dy });
    if (scroller) scroller.scrollBy(dx / view.z, dy / view.z);
    else canvas.panBy(-dx, -dy);
  }, { passive: false });

  function scrollableAt(el, e) {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const y = /auto|scroll|overlay/.test(cs.overflowY) && n.scrollHeight > n.clientHeight && e.deltaY;
      const x = /auto|scroll|overlay/.test(cs.overflowX) && n.scrollWidth > n.clientWidth && e.deltaX;
      if (x || y) return n;
    }
    return null;
  }

  // ---------- Tools: rectangle, ellipse, text ----------
  function setTool(t) {
    state.tool = t;
    for (const b of toolsBar.querySelectorAll('button[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
    glass.dataset.tool = t;
    if (t === 'select') showDrop(null);
  }

  // The shape's box from the press point to (x, y); Shift makes it square.
  function drawBox(x, y, square) {
    let w = x - draw.x;
    let h = y - draw.y;
    if (square) {
      const m = Math.max(Math.abs(w), Math.abs(h));
      w = (w < 0 ? -1 : 1) * m;
      h = (h < 0 ? -1 : 1) * m;
    }
    return { left: Math.min(draw.x, draw.x + w), top: Math.min(draw.y, draw.y + h), width: Math.abs(w), height: Math.abs(h) };
  }

  // The dragged corner, snapped to what's around (canvas only; ⌃ draws freely).
  function drawPoint(x, y, free) {
    return draw.ts && !free && state.tool !== 'text' ? snapper.point(x, y, draw.ts) : [x, y];
  }

  function showDraw(x, y, square, free) {
    const { drop } = draw;
    draw.last = [x, y];
    showDrop(drop, true);
    if (state.tool === 'text') return;
    const b = drawBox(...drawPoint(x, y, free), square);
    if (draw.ts && !free) snapper.show({ ...b, right: b.left + b.width, bottom: b.top + b.height }, draw.ts);
    else snapper.clear();
    place(ghostBox, b);
    ghostBox.classList.toggle('round', state.tool === 'ellipse');
    ghostBox.hidden = false;
  }

  function finishDraw(x, y, square) {
    const { drop } = draw;
    const tool = state.tool;
    endDragUI();
    ghostBox.classList.remove('round');
    const box = drawBox(x, y, square);
    let w = Math.round(box.width / view.z); // screen → CSS px
    let h = Math.round(box.height / view.z);
    if (box.width < 4 && box.height < 4) w = h = 100; // a click makes a 100 × 100 shape

    let el;
    let info;
    if (tool === 'text') {
      el = document.createElement('p');
      el.textContent = 'Text';
      info = { what: 'text', styles: { margin: '0px', 'white-space': 'nowrap', width: 'fit-content' }, text: 'Text' }; // Auto width, like new Figma text
    } else if (tool === 'frame') {
      // A frame, like a new Figma frame: a fixed size, white, no auto layout
      // (what you put in stays where you put it; ⇧A adds auto layout).
      el = document.createElement('div');
      info = { what: 'frame', styles: { width: `${w}px`, height: `${h}px`, 'background-color': '#FFFFFF',
        position: 'relative', 'flex-shrink': '0', overflow: 'hidden' } }; // clips its content, like a new Figma frame
    } else {
      el = document.createElement('div');
      info = { what: tool === 'ellipse' ? 'ellipse' : 'rectangle',
        styles: { width: `${w}px`, height: `${h}px`, 'background-color': '#D9D9D9', 'flex-shrink': '0',
                  ...(tool === 'ellipse' ? { 'border-radius': '50%' } : {}) } };
    }
    if (drop.free) {
      // Freeform on the canvas or in a frame without auto layout: placed where it was drawn.
      const a = drop.container.getBoundingClientRect();
      const at = box.width < 4 && box.height < 4 ? { left: draw.x, top: draw.y } : box;
      const c = drop.container;
      Object.assign(info.styles, { position: 'absolute',
        left: `${Math.round((at.left - a.left) / view.z - c.clientLeft)}px`, top: `${Math.round((at.top - a.top) / view.z - c.clientTop)}px` });
    } else Object.assign(info.styles, rhythm(drop.container, drop.toIndex));
    if (onCanvas(drop.container)) el.dataset.emKind = info.what; // frame / rectangle / ellipse / text, kept across reloads
    for (const [k, v] of Object.entries(info.styles)) el.style.setProperty(k, v);
    const depth = changes.depth();
    changes.insert(el, drop.container, drop.toIndex, info);
    setTool('select');
    select(el);
    if (tool === 'text') { freshText = { el, depth }; startText(el); el.addEventListener('input', () => { if (freshText?.el === el) freshText.typed = true; }, { once: true }); }
  }

  // Spacing for a new element dropped into a normal (non auto layout)
  // container: the typical space between the container's existing children,
  // as margins, so the new element sits evenly instead of flush against its
  // neighbours. Auto layout and grid containers space children with their gap.
  function rhythm(container, index) {
    const cs = getComputedStyle(container);
    if (/flex|grid/.test(cs.display)) return {};
    const kids = flowKids(container);
    const rects = kids.map((k) => box(k)); // CSS px, whatever the zoom
    const gaps = rects.slice(1).map((r, i) => r.top - rects[i].bottom).filter((g) => g > 0.5);
    if (!gaps.length) return {};
    const gap = Math.round(gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]);
    const out = {};
    if (index > 0) out['margin-top'] = `${gap}px`;
    if (index < kids.length) out['margin-bottom'] = `${gap}px`;
    if (out['margin-top'] || out['margin-bottom']) {
      out['margin-top'] ??= '0px';
      out['margin-bottom'] ??= '0px';
    }
    return out;
  }

  // ---------- Copy, paste, duplicate ----------
  // The clipboard holds detached clones taken at copy time, so later edits to
  // the original don't change what gets pasted.
  let clipboard = [];
  const selection = () => (state.multi.length ? state.multi : state.selected ? [state.selected] : []);
  const inOrder = (els) => [...els].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

  // A clone that no longer claims to be the original: data-src becomes
  // data-em-copy-of. It isn't a code instance, but it joins the original's
  // family for "All like this" (see family() in util.js). A copy of a copy
  // keeps the first original's family.
  function cloneFor(el) {
    const c = el.cloneNode(true);
    for (const n of [c, ...c.querySelectorAll('*')]) {
      const from = n.getAttribute(ATTR) ?? n.dataset.emCopyOf ?? (n.dataset.emNew ? `new #${n.dataset.emNew}` : null);
      n.removeAttribute(ATTR);
      delete n.dataset.emNew;
      for (const a of BASE) n.removeAttribute(a); // a duplicate on the canvas is something you made (compare.js)
      if (from) n.dataset.emCopyOf = from;
    }
    c.removeAttribute('contenteditable');
    return c;
  }

  function copySelection() {
    const els = inOrder(selection());
    if (!els.length) return;
    clipboard = els.map((el) => ({ clone: cloneFor(el), from: el }));
    // Replace whatever the system clipboard held, so an image copied earlier
    // in another app doesn't win over this copy at ⌘V.
    navigator.clipboard?.writeText(els.map(describe).join('\n')).catch(() => {});
    toast('Copied', `${els.length === 1 ? describe(els[0]) : `${els.length} elements`}. Paste with ⌘V.`, { ms: 1800 });
  }

  // Insert copies of `items` after `anchor` (or inside it, if it's an empty box you added).
  function insertCopies(items, anchor, group, { duplicate = false } = {}) {
    const into = !duplicate && /flex|grid/.test(getComputedStyle(anchor).display) && !items.some((it) => it.from === anchor);
    const parent = into ? anchor : anchor.parentElement;
    if (!parent) return [];
    let index = into ? parent.children.length : [...parent.children].indexOf(anchor) + 1;
    const added = [];
    changes.batch(group, () => {
      for (const { clone, from } of items) {
        const el = clone.cloneNode(true);
        const copyOf = from.isConnected ? from : null;
        changes.insert(el, parent, index++, {
          what: 'copy',
          styles: {},
          text: el.textContent.trim().slice(0, 200),
          copyOf: copyOf ? { element: describe(copyOf), source: copyOf.getAttribute(ATTR), newId: copyOf.dataset.emNew,
                             index: sameSource(copyOf).indexOf(copyOf) } : { element: describe(el), source: el.dataset.emCopyOf },
        });
        added.push(el);
      }
    });
    return added;
  }

  // ---------- Align (Figma's alignment row) ----------
  // On the canvas, for things placed freely: one aligns to the frame it's in,
  // several align to the edges of the whole selection.
  function alignState() {
    const els = selection();
    if (!els.length || !els.every(onCanvas)) return { show: false };
    if (!els.every(isLoose)) return { show: true, ok: false, why: 'Inside auto layout, the frame’s layout places it. Use the frame’s alignment instead.' };
    if (els.length === 1 && els[0].parentElement === canvasArea()) return { show: true, ok: false, why: 'Nothing to align to: it isn’t inside a frame. Select more than one to align them.' };
    return { show: true, ok: true, spread: els.length >= 3 };
  }
  function alignSelection(how) {
    const st = alignState();
    if (!st.ok) return;
    const els = selection();
    if (/space$/.test(how)) {
      // Distribute spacing: equal gaps, in the order they sit; the outer two stay put.
      if (!st.spread) return;
      const h = how === 'hspace';
      const items = els.map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => (h ? a.r.left - b.r.left : a.r.top - b.r.top));
      const span = h ? items.at(-1).r.right - items[0].r.left : items.at(-1).r.bottom - items[0].r.top;
      const gap = (span - items.reduce((t, { r }) => t + (h ? r.width : r.height), 0)) / (items.length - 1);
      let at = h ? items[0].r.right : items[0].r.bottom;
      changes.batch(`distribute:${Date.now()}`, () => {
        for (const { el, r } of items.slice(1, -1)) {
          at += gap;
          const d = at - (h ? r.left : r.top);
          if (Math.abs(d) > 0.01) shiftBy(el, h ? d / view.z : 0, h ? 0 : d / view.z);
          at += h ? r.width : r.height;
        }
      });
      panel.refresh();
      return;
    }
    let ref;
    if (els.length === 1) {
      const p = els[0].parentElement; // the frame's inside (within its border)
      const r = p.getBoundingClientRect();
      const bl = p.clientLeft * view.z, bt = p.clientTop * view.z;
      ref = { left: r.left + bl, top: r.top + bt, right: r.left + bl + p.clientWidth * view.z, bottom: r.top + bt + p.clientHeight * view.z };
    } else ref = unionRect(els);
    changes.batch(`align:${Date.now()}`, () => {
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const dx = how === 'left' ? ref.left - r.left : how === 'right' ? ref.right - r.right
          : how === 'hcenter' ? (ref.left + ref.right) / 2 - (r.left + r.right) / 2 : 0;
        const dy = how === 'top' ? ref.top - r.top : how === 'bottom' ? ref.bottom - r.bottom
          : how === 'vcenter' ? (ref.top + ref.bottom) / 2 - (r.top + r.bottom) / 2 : 0;
        if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) shiftBy(el, dx / view.z, dy / view.z);
      }
    });
    panel.refresh();
  }

  // ---------- Copies onto the canvas (C3) ----------
  // Where ⌘V lands on the canvas. A selected canvas frame first: into it, at
  // the same spot the piece has on the page (its flow, if it has auto
  // layout). A selected canvas item: next to it. Otherwise under the
  // pointer, if it's over the canvas.
  function canvasTarget() {
    const area = canvasArea();
    if (!area) return null;
    const spot = (into, x, y) => (into !== area && /flex|grid/.test(getComputedStyle(into).display)
      ? { container: into, index: flowSpot(into, x, y).toIndex }
      : { container: into, at: { x, y } });
    const s = state.selected;
    if (s && onCanvas(s)) {
      if (isFrame(s)) return /flex|grid/.test(getComputedStyle(s).display) ? { container: s, index: s.children.length } : { container: s, samePlace: true };
      const r = s.getBoundingClientRect();
      const p = s.parentElement;
      return /flex|grid/.test(getComputedStyle(p).display)
        ? { container: p, index: [...p.children].indexOf(s) + 1 }
        : { container: p, at: { x: r.left + 20 * view.z, y: r.top + 20 * view.z } };
    }
    const hits = cursor ? document.elementsFromPoint(cursor.x, cursor.y) : [];
    if (hits.includes(area)) return spot(hits.find((n) => n === area || (onCanvas(n) && isFrame(n))), cursor.x, cursor.y);
    return null;
  }

  // Paste `items` onto the canvas. Things from the page become canvas copies
  // (identical look, source remembered: design.js); things already on the
  // canvas are duplicated as they are. Several keep their arrangement.
  function pasteToCanvas(items, { container, index, at, samePlace }) {
    const live = items.filter((it) => it.from?.isConnected);
    if (!live.length) return [];
    const u = unionRect(live.map((it) => it.from));
    const cr = container.getBoundingClientRect();
    const added = [];
    changes.batch(`paste:${Date.now()}`, () => {
      let i = index ?? container.children.length;
      for (const { from } of live) {
        const page = !onCanvas(from);
        const made = page ? cloneToCanvas(from, { ATTR, sameSource }) : null;
        const el = made ? made.copy : from.cloneNode(true);
        for (const a of ['data-em-new', 'data-em-copy-of']) el.removeAttribute(a);
        const r = from.getBoundingClientRect();
        // Same spot: where it sits on the page (relative to the page's top-left), or in its own frame.
        const same = samePlace && (page
          ? { left: box(from).left - box(pageRoot()).left, top: box(from).top - box(pageRoot()).top }
          : { left: num(getComputedStyle(from).left), top: num(getComputedStyle(from).top) });
        const place = same ? { position: 'absolute', left: `${Math.round(same.left)}px`, top: `${Math.round(same.top)}px` }
          : at
          ? { position: 'absolute', left: `${Math.round((at.x + (r.left - u.left) - cr.left) / view.z - container.clientLeft)}px`,
              top: `${Math.round((at.y + (r.top - u.top) - cr.top) / view.z - container.clientTop)}px` }
          : { position: 'static', left: 'auto', top: 'auto' };
        if (!made) for (const [k, v] of Object.entries(place)) el.style.setProperty(k, v);
        changes.insert(el, container, i++, { what: 'copy', styles: {}, text: '', copyOf: { element: describe(from) } });
        if (made) {
          const b = box(from);
          matchLook(made, { ...place, width: `${Math.round(b.width)}px`, height: `${Math.round(b.height)}px`,
            margin: '0px', 'flex-shrink': '0', 'align-self': 'auto', 'justify-self': 'auto', 'grid-area': 'auto', 'z-index': 'auto' });
        }
        added.push(el);
      }
    });
    return added;
  }

  // Duplicate page (Layers › Canvas): an identical copy of the whole page,
  // structure kept, in a page-wide frame to the right of what's on the canvas.
  // The page's full width (CSS px), as it sits on the board: the frame the
  // live page is drawn in, not its content column.
  const pageWidth = () => Math.round(box(document.body).width);

  function duplicatePage() {
    const area = canvasArea();
    const root = pageRoot();
    if (!area || !root) return;
    const right = Math.max(0, ...[...area.children].map((k) => k.offsetLeft + k.offsetWidth + 160));
    const f = document.createElement('div');
    f.dataset.emKind = 'frame';
    f.dataset.emName = 'Page copy';
    f.dataset.emCopy = 'page'; // a copy of the page, not a new design (compare.js)
    f.style.cssText = `position: absolute; overflow: hidden; left: ${area.children.length ? right : 0}px; top: 0px; width: ${pageWidth()}px; background-color: ${getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)' ? '#FFFFFF' : getComputedStyle(document.body).backgroundColor};`;
    // Left out: Edit Mode itself, the canvas, scripts, and pages the app keeps hidden
    // (Next.js keeps the pages you left, hidden by React's <Activity>). The page root is
    // <body> when it has several top-level layers.
    const skip = (o) => o === host || o.hasAttribute(CANVAS_ATTR) || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|LINK|META|NEXT-ROUTE-ANNOUNCER|NEXTJS-PORTAL)$/.test(o.tagName) ||
      (o.style.getPropertyValue('display') === 'none' && !changes.hidden(o));
    const made = cloneToCanvas(root, { ATTR, sameSource, skip });
    // What the board put on the body (zoom, shadow, padding for its margin) isn't the page's look.
    const seen = new Set();
    for (const [p, v, pr] of canvas.ownStyles(root)) {
      if (seen.has(p)) continue; // the first entry holds what was there before
      seen.add(p);
      if (v) made.copy.style.setProperty(p, v, pr); else made.copy.style.removeProperty(p);
      for (const q of Object.keys(made.looks[0])) if (q === p || q.startsWith(`${p}-`)) delete made.looks[0][q];
    }
    f.append(made.copy);
    changes.batch(`duplicate:${Date.now()}`, () => {
      changes.insert(f, area, area.children.length, { what: 'copy', styles: {}, text: '', copyOf: { element: 'page' } });
      // Where the content sits across the page: centered stays centered (it follows the frame's width), otherwise the same offset.
      const b = box(document.body);
      const r = box(root);
      const left = Math.round(r.left - b.left);
      const right = Math.round(b.right - r.right);
      const centered = Math.abs(left - right) <= 1;
      matchLook(made, { position: 'static', height: 'auto', width: `${Math.round(r.width)}px`,
        'margin-top': '0px', 'margin-bottom': '0px', 'margin-left': centered ? 'auto' : `${left}px`, 'margin-right': centered ? 'auto' : '0px' });
      // A root sized by the window or its parent (`h-dvh`, Next's `body flex-col` + `main flex-1`) keeps its height,
      // fixed like a Figma frame: a min-height isn't enough for children sized in % (`flex-1` > `h-full` > absolute
      // layers came out 0 tall). Only when it came out shorter, so a page that hugs its content still hugs.
      if (made.copy.offsetHeight < root.offsetHeight) made.copy.style.setProperty('height', `${root.offsetHeight}px`);
    });
    select(f);
    // The view stays put (no jump); only if the copy landed completely out of sight, fit page and canvas.
    const fr = f.getBoundingClientRect();
    if (fr.right < 0 || fr.left > innerWidth || fr.bottom < 0 || fr.top > innerHeight) canvas.fit();
    toast('Duplicated', 'An identical copy of the page is on the canvas, ready to work on.', { ms: 3000 });
  }

  function selectAll(els) {
    select(els[0] ?? null);
    if (els.length > 1) {
      state.multi = els;
      panel.show(state.selected);
    }
  }

  function pasteClipboard() {
    if (!clipboard.length) return;
    const target = canvasTarget();
    if (target) { selectAll(pasteToCanvas(clipboard, target)); return; }
    const designs = clipboard.filter((it) => onCanvas(it.from) || placedOf(it.from));
    if (designs.length) {
      if (designs.length < clipboard.length) { toast('Paste them separately', 'Things from the canvas and from the page can’t be pasted onto the page together.', { ms: 3000 }); return; }
      const on = selection().filter((k) => !onCanvas(k));
      if (!on.length) { toast('Select a spot on the page', 'It goes after what you select, or inside it if that’s auto layout.', { ms: 3000 }); return; }
      selectAll(pasteToPage(clipboard, inOrder(on).at(-1)));
      return;
    }
    const sel = selection();
    const anchor = sel.length ? inOrder(sel).at(-1) : clipboard.at(-1).from;
    if (!anchor?.isConnected) return;
    selectAll(insertCopies(clipboard, anchor, `paste:${Date.now()}`));
  }

  // ---------- Images (C3b): pasted or dropped from Finder ----------
  let pasteTimer = null;
  function armPaste() {
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(() => { pasteTimer = null; pasteClipboard(); }, 80); // no paste event came
  }
  window.addEventListener('paste', (e) => {
    if (!pasteTimer) return; // not our ⌘V (e.g. typing in a field)
    clearTimeout(pasteTimer);
    pasteTimer = null;
    e.preventDefault();
    const files = [...(e.clipboardData?.files || [])].filter(isImageFile);
    if (files.length) addImages(files, imageTarget());
    else pasteClipboard();
  }, true);

  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!state.on || !hasFiles(e)) return;
    e.preventDefault(); // a file dropped on the page would otherwise open it, losing your edits
    const d = imageDrop(e.clientX, e.clientY);
    e.dataTransfer.dropEffect = d ? 'copy' : 'none';
    showDrop(d && { container: d.container, line: d.line, free: d.container === canvasArea() }, true);
  }, true);
  window.addEventListener('dragleave', (e) => { if (state.on && hasFiles(e) && !e.relatedTarget) showDrop(null); }, true);
  window.addEventListener('drop', (e) => {
    if (!state.on || !hasFiles(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    showDrop(null);
    const files = [...e.dataTransfer.files].filter(isImageFile);
    if (!files.length) { toast('Only images', 'Drop PNG, JPG, GIF, WebP, AVIF or SVG files.', { ms: 2500 }); return; }
    const d = imageDrop(e.clientX, e.clientY);
    if (!d) { toast('Drop images on the canvas', 'For something on the page, use Fill › Image.', { ms: 3000 }); return; }
    addImages(files, d);
  }, true);

  // Where a dropped image lands: into the canvas frame under the pointer
  // (its flow if it has auto layout), or loose on the canvas, centered on the pointer.
  function imageDrop(x, y) {
    const area = canvasArea();
    const hits = document.elementsFromPoint(x, y);
    if (!area || !hits.includes(area)) return null;
    const into = hits.find((n) => n === area || (onCanvas(n) && isFrame(n)));
    if (into !== area && /flex|grid/.test(getComputedStyle(into).display)) {
      const f = flowSpot(into, x, y);
      return { container: into, index: f.toIndex, line: f.line };
    }
    return { container: into, at: { x, y } };
  }
  // Where a pasted image lands: like ⌘V for layers (canvasTarget), else to
  // the right of everything on the canvas.
  function imageTarget() {
    const t = canvasTarget();
    if (t?.samePlace) { // a selected frame: centered in it
      const r = t.container.getBoundingClientRect();
      return { container: t.container, at: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
    }
    return t;
  }

  const MAX_IMAGE = 1000; // CSS px on the longest side, so a big photo doesn't cover the board
  async function addImages(files, target) {
    const imgs = [];
    for (const f of files) {
      try { imgs.push(await uploadImage(f)); } catch (err) { toast('Couldn\'t add that image', err.message, { error: true, ms: 3500 }); }
    }
    const area = canvasArea();
    if (!imgs.length || !area) return;
    const sizes = imgs.map((im) => {
      const k = Math.min(1, MAX_IMAGE / Math.max(im.width, im.height));
      return [Math.round(im.width * k), Math.round(im.height * k)];
    });
    let t = target?.container?.isConnected ? target : null;
    let left;
    let top;
    if (!t) { // nowhere in particular: to the right of what's on the canvas
      t = { container: area, reveal: true };
      left = area.children.length ? Math.max(0, ...[...area.children].map((k) => k.offsetLeft + k.offsetWidth + 160)) : 0;
      top = 0;
    } else if (t.at) { // centered on the point, several side by side
      const c = t.container;
      const cr = c.getBoundingClientRect();
      const total = sizes.reduce((a, [w]) => a + w, 0) + 20 * (sizes.length - 1);
      left = Math.round((t.at.x - cr.left) / view.z - c.clientLeft - total / 2);
      top = Math.round((t.at.y - cr.top) / view.z - c.clientTop - Math.max(...sizes.map(([, hh]) => hh)) / 2);
    }
    const added = [];
    changes.batch(`image:${Date.now()}`, () => {
      let i = t.index ?? t.container.children.length;
      imgs.forEach((im, k) => {
        const [w, hh] = sizes[k];
        const el = document.createElement('div');
        el.dataset.emKind = 'image';
        el.dataset.emName = im.name;
        const styles = { width: `${w}px`, height: `${hh}px`, 'flex-shrink': '0', 'background-image': `url("${im.url}")`, ...IMAGE_FIT.fill };
        if (t.index == null) {
          Object.assign(styles, { position: 'absolute', left: `${left}px`, top: `${top}px` });
          left += w + 20;
        }
        for (const [p, v] of Object.entries(styles)) el.style.setProperty(p, v);
        changes.insert(el, t.container, i++, { what: 'image', styles, text: '' });
        added.push(el);
      });
    });
    selectAll(added);
    if (t.reveal) canvas.toSelection(unionRect(added));
  }

  function duplicateSelection() {
    const els = inOrder(selection());
    if (!els.length) return;
    const g = `duplicate:${Date.now()}`;
    // Each copy goes right after its own original, even across containers.
    const copies = els.map((el) => insertCopies([{ clone: cloneFor(el), from: el }], el, g, { duplicate: true })[0]);
    selectAll(copies.filter(Boolean));
  }

  function cutSelection() {
    copySelection();
    deleteSelection();
  }

  // ---------- Multi-select, group, auto layout ----------
  // What Shift-click adds: the element under the pointer at the same depth
  // as the selection, so with one card's title selected, Shift-clicking
  // another card's title adds that title (and Shift-clicking a card adds
  // the card when a card is selected). Shallower than the selection: the
  // element itself. ⇧⌘-click: exactly the deepest element.
  function multiTarget(x, y, deep) {
    const d = deepHit(x, y);
    if (deep || !d || !state.selected) return d;
    const root = rootOf(state.selected);
    if (d === root || !root.contains(d)) return null; // not across page and canvas
    const depth = (n) => { let k = 0; for (; n && n !== root; n = levelUp(n)) k++; return k; };
    const want = depth(state.selected);
    let n = d;
    while (n && n !== root && depth(n) > want) n = levelUp(n);
    return n && n !== root ? pickable(n) || n : d;
  }

  // Shift-click: add to / remove from the selection.
  function toggleMulti(n) {
    if (state.multi.includes(n)) {
      state.multi = state.multi.filter((x) => x !== n);
      if (n === state.selected) state.selected = state.multi[0] ?? null;
    } else if (!state.multi.some((x) => x.contains(n) || n.contains(x))) {
      state.multi = [...state.multi, n];
    }
    panel.show(state.selected);
  }

  // ⌘G groups; ⌥⌘G frames (Figma's "Frame selection"). On the live page both are a wrapper in the code.
  function groupSelection(kind = 'group') {
    const els = selection();
    if (els.length && els.every((k) => onCanvas(k)) && (els.length > 1 || kind === 'frame')) return canvasGroup(els, kind);
    if (state.multi.length < 2) return null;
    const wrap = changes.group(state.multi);
    select(wrap);
    return wrap;
  }

  // ---------- Structure on the canvas (C4c, C4f) ----------
  // Take `els` out of the flow (or out of where they were), placed by
  // position at `rects` (screen) inside their parent: Figma's absolute
  // position. The parent becomes their reference corner.
  function placeFreely(els, rects) {
    const fills = els.map((k) => ({ w: panel.sizeModeOf(k, 'width') === 'fill', h: panel.sizeModeOf(k, 'height') === 'fill' }));
    els.forEach((k, i) => {
      const p = k.parentElement;
      if (getComputedStyle(p).position === 'static') changes.set(p, 'one', 'position', 'relative');
      const cs = getComputedStyle(k);
      const r = rects[i];
      if (cs.position !== 'absolute') changes.set(k, 'one', 'position', 'absolute');
      for (const side of ['margin-top', 'margin-right', 'margin-bottom', 'margin-left']) if (num(cs.getPropertyValue(side))) changes.set(k, 'one', side, '0px');
      if (fills[i].w) changes.set(k, 'one', 'width', `${Math.round(r.width / view.z)}px`);
      if (fills[i].h) changes.set(k, 'one', 'height', `${Math.round(r.height / view.z)}px`);
      const pr = p.getBoundingClientRect();
      placeBox(k, setter(k), { x: (r.left - pr.left) / view.z - p.clientLeft, y: (r.top - pr.top) / view.z - p.clientTop });
    });
  }
  // Back into the flow of its auto-layout frame, at its place in the layer order.
  function joinFlow(k) {
    changes.set(k, 'one', 'position', 'relative');
    for (const side of ['left', 'top', 'right', 'bottom']) if (k.style.getPropertyValue(side) && k.style.getPropertyValue(side) !== 'auto') changes.set(k, 'one', side, 'auto');
    if (k.style.getPropertyValue('translate')) changes.set(k, 'one', 'translate', 'none');
  }
  const inAutoLayout = (k) => onCanvas(k) && k.parentElement && k.parentElement !== canvasArea() && /flex|grid/.test(getComputedStyle(k.parentElement).display);

  // Ignore auto layout (Figma's absolute position), on or off. Stays where it is.
  function ignoreAutoLayout(on) {
    const els = selection().filter(inAutoLayout);
    if (!els.length) return;
    const rects = els.map((k) => k.getBoundingClientRect());
    changes.batch(`ignoreal:${Date.now()}`, () => {
      if (on) placeFreely(els.filter((k) => !isLoose(k)), rects.filter((_, i) => !isLoose(els[i])));
      else els.filter(isLoose).forEach(joinFlow);
    });
    panel.show(state.selected);
  }

  // ⌥⇧A: remove auto layout. On the canvas everything inside stays where it
  // is, now placed freely, and the frame keeps its size (Figma). On the live
  // page the frame just stops being auto layout.
  function removeAutoLayout() {
    const frames = selection().filter((k) => /flex/.test(getComputedStyle(k).display));
    if (!frames.length) return;
    changes.batch(`removeal:${Date.now()}`, () => {
      for (const f of frames) {
        const kids = onCanvas(f) ? [...f.children].filter((k) => !isLoose(k) && k.getClientRects().length) : [];
        const rects = kids.map((k) => k.getBoundingClientRect());
        const b = box(f);
        if (onCanvas(f)) {
          changes.set(f, 'one', 'width', `${Math.round(b.width)}px`);
          changes.set(f, 'one', 'height', `${Math.round(b.height)}px`);
        }
        for (const p of ['display', 'flex-direction', 'justify-content', 'align-items', 'gap', 'flex-wrap']) if (changes.has(f, 'one', p)) changes.revert(f, 'one', p);
        if (/flex/.test(getComputedStyle(f).display)) changes.set(f, 'one', 'display', 'block');
        if (kids.length) placeFreely(kids, rects);
      }
    });
    panel.show(state.selected);
  }

  // ⌘G on the canvas: a group around them, the size of what's inside, with
  // everything staying where it is (in a free frame the group is placed
  // there; in auto layout it takes their place in the flow).
  function canvasGroup(els, kind = 'group') {
    els = inOrder(els);
    const rects = els.map((k) => k.getBoundingClientRect());
    const u = unionRect(els);
    const g = `group:${Date.now()}`;
    let wrap;
    // Things stacked in the normal flow of a plain parent (inside a copied
    // component): the group just wraps them and stays in the flow, so nothing
    // moves. Taking it out would let what's below slide up underneath.
    const p0 = els[0].parentElement;
    const inFlow = p0 !== canvasArea() && !/flex|grid/.test(getComputedStyle(p0).display) &&
      els.every((k) => !/absolute|fixed/.test(getComputedStyle(k).position));
    if (inFlow) {
      changes.batch(g, () => { wrap = changes.group(els); wrap.dataset.emKind = kind; });
      selectAll([wrap]);
      return wrap;
    }
    changes.batch(g, () => {
      wrap = changes.group(els);
      wrap.dataset.emKind = kind; // a frame from the selection: no fill and no clipping, so nothing looks different
      const p = wrap.parentElement;
      changes.set(wrap, 'one', 'width', `${Math.round(u.width / view.z)}px`);
      changes.set(wrap, 'one', 'height', `${Math.round(u.height / view.z)}px`);
      changes.set(wrap, 'one', 'flex-shrink', '0');
      if (p === canvasArea() || !/flex|grid/.test(getComputedStyle(p).display)) {
        if (getComputedStyle(p).position === 'static') changes.set(p, 'one', 'position', 'relative');
        changes.set(wrap, 'one', 'position', 'absolute');
        const pr = p.getBoundingClientRect();
        placeBox(wrap, setter(wrap), { x: (u.left - pr.left) / view.z - p.clientLeft, y: (u.top - pr.top) / view.z - p.clientTop });
      } else changes.set(wrap, 'one', 'position', 'relative');
      placeFreely(els, rects);
    });
    selectAll([wrap]);
    return wrap;
  }

  // ⇧⌘G: ungroup. What was inside takes its place, staying where it is.
  function ungroupSelection() {
    const mine = selection().filter((k) => !onCanvas(k) && changes.madeGroup(k)); // on the live page: groups made here, not yet in the code
    if (mine.length) {
      const freed = [];
      changes.batch(`ungroup:${Date.now()}`, () => { for (const w of mine) freed.push(...changes.ungroup(w)); });
      selectAll(freed);
      return;
    }
    const els = selection().filter((k) => onCanvas(k) && k.children.length && k.parentElement);
    if (!els.length) {
      if (state.selected && !onCanvas(state.selected)) toast('Only groups made here ungroup', 'Wrappers from the code stay as the code has them.', { ms: 2500 });
      return;
    }
    const g = `ungroup:${Date.now()}`;
    const freed = [];
    changes.batch(g, () => {
      for (const w of els) {
        const kids = [...w.children];
        const rects = kids.map((k) => k.getBoundingClientRect());
        const p = w.parentElement;
        // Everything moves out before it, keeping its look and spot (or its place in the flow).
        if (!moveOnCanvas(kids, p, { anchor: w, rects, group: g })) continue;
        changes.remove(w, 'one');
        freed.push(...kids);
      }
    });
    if (freed.length) selectAll(freed);
  }

  // ⌘] / ⌘[: forward / backward one step among its siblings; ⌥⌘] / ⌥⌘[:
  // to the front / back. Later in the code is in front; in auto layout it's
  // later in the flow (Figma). Layers keeps page order: forward moves a row down.
  function reorderSelection(how) {
    const els = inOrder(selection()).filter((k) => k.parentElement && k.parentElement !== document.body && k !== canvasArea());
    if (!els.length) return;
    const scope = els.length > 1 ? 'one' : state.scope;
    const later = how === 'forward' || how === 'front';
    const sibs = (k) => [...k.parentElement.children].filter((c) => c !== host && c !== canvasArea());
    changes.batch(`order:${Date.now()}`, () => {
      for (const k of later ? [...els].reverse() : els) {
        const list = sibs(k);
        const i = list.indexOf(k);
        const target = how === 'front' ? list.at(-1) : how === 'back' ? list[0] : list[i + (later ? 1 : -1)];
        if (!target || target === k || (how !== 'front' && how !== 'back' && els.includes(target))) continue;
        const rest = [...k.parentElement.children].filter((c) => c !== k);
        const at = rest.indexOf(target) + (later ? 1 : 0);
        changes.move(k, scope, at, k.parentElement);
      }
    });
    panel.show(state.selected);
  }

  // ⇧A, like Figma: several siblings → wrap them in an auto layout frame.
  // One element with children (or a box you drew) → make it auto layout.
  // One element without children (text, a shape) → wrap it in a frame that
  // hugs it, so you can give it fill, padding and radius (how buttons are made).
  function autoLayoutSelection() {
    const g = `autolayout:${Date.now()}`;
    let el = state.selected;
    if (!el) return;
    if (state.multi.length > 1) {
      el = changes.batch(g, () => changes.group(state.multi));
      panel.autoLayout(el, g, { wrapper: true });
    } else if (/flex/.test(getComputedStyle(el).display)) {
      el = changes.batch(g, () => changes.group([el])); // already auto layout: wrap it, like Figma
      panel.autoLayout(el, g, { wrapper: true });
    } else if (el.children.length || (el.dataset.emNew && canContain(el))) {
      panel.autoLayout(el, g);
    } else {
      el = changes.batch(g, () => changes.group([el]));
      panel.autoLayout(el, g, { wrapper: true });
    }
    if (onCanvas(el) && el.dataset.emNew) el.dataset.emKind ||= 'frame'; // a new auto-layout frame on the canvas
    select(el);
  }

  function deleteSelection() {
    const els = state.multi.length ? state.multi : [state.selected];
    const g = `delete:${Date.now()}`;
    changes.batch(g, () => { for (const x of els) changes.remove(x, els.length > 1 ? 'one' : state.scope); });
    select(null); // nothing selected afterwards (Figma)
  }

  // ---------- Text editing ----------
  const POINTER_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'];

  let textOutline = null; // the edited text's own inline outline, put back when editing ends
  // ---------- Formatting selected words (10b) ----------
  // ⌘B / ⌘I / ⌘U / ⇧⌘X toggle bold / italic / underline / strikethrough on the selected
  // words; ⌘K links them. Plain text turns rich on the first one (changes.textToRich).
  const FORMAT = { KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' };
  const wordsSelected = (el) => { const s = getSelection(); return s.rangeCount && !s.isCollapsed && el.contains(s.getRangeAt(0).commonAncestorContainer); };
  // Character offsets of the selection inside el (line breaks count as one), and back.
  function offsets(el) {
    const r = getSelection().getRangeAt(0);
    const at = (node, off) => { const pre = document.createRange(); pre.selectNodeContents(el); pre.setEnd(node, off); const f = pre.cloneContents(); return (f.textContent || '').length + f.querySelectorAll('br').length; };
    return [at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)];
  }
  function setOffsets(el, a, b) {
    const spots = [];
    let n = 0;
    const walk = (p) => { for (const k of p.childNodes) { if (k.nodeType === 3) { spots.push([k, n, n + k.nodeValue.length]); n += k.nodeValue.length; } else if (k.nodeName === 'BR') n += 1; else if (k.nodeType === 1 && getComputedStyle(k).display !== 'none') walk(k); } };
    walk(el);
    const find = (x) => { const s = spots.find(([, s0, s1]) => x >= s0 && x <= s1) || spots.at(-1); return s ? [s[0], Math.min(x - s[1], s[0].nodeValue.length)] : [el, 0]; };
    const r = document.createRange();
    r.setStart(...find(a)); r.setEnd(...find(b));
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }
  function formatKey(e) {
    const el = state.editing;
    const cmd = e.shiftKey ? (e.code === 'KeyX' ? 'strikeThrough' : null) : e.code === 'KeyK' ? 'link' : FORMAT[e.code];
    if (!cmd || !el || !wordsSelected(el)) return false;
    const [a, b] = offsets(el);
    const all = (() => { const r = document.createRange(); r.selectNodeContents(el); const f = r.cloneContents(); return (f.textContent || '').length + f.querySelectorAll('br').length; })();
    if (cmd !== 'link' && a === 0 && b >= all) return false; // all of it selected: the whole layer (font-weight…), as in Figma
    if (el.contentEditable === 'plaintext-only') {
      if (!changes.textToRich(el)) return false;
      el.contentEditable = 'true';
      setOffsets(el, a, b);
    }
    document.execCommand('styleWithCSS', false, false);
    if (cmd === 'link') openLink(el);
    else document.execCommand(cmd);
    return true;
  }
  // ⌘K: a small field under the selection; Enter links (an empty field unlinks), Esc cancels.
  const linkBox = h('div', 'linkbox glassy');
  const linkInput = h('input');
  linkInput.placeholder = 'Paste or type a link';
  linkInput.setAttribute('aria-label', 'Link');
  linkInput.spellcheck = false;
  linkBox.append(linkInput);
  linkBox.hidden = true;
  ui.append(linkBox);
  let linkRange = null;
  function openLink(el) {
    linkRange = getSelection().getRangeAt(0).cloneRange();
    const r = linkRange.getBoundingClientRect();
    const node = linkRange.commonAncestorContainer;
    const a = (node.nodeType === 1 ? node : node.parentElement).closest('a');
    linkInput.value = a && el.contains(a) ? a.getAttribute('href') || '' : '';
    linkBox.hidden = false;
    linkBox.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 268))}px`;
    linkBox.style.top = `${Math.min(r.bottom + 6, innerHeight - 44)}px`;
    linkInput.focus();
    linkInput.select();
  }
  function closeLink(apply) {
    if (linkBox.hidden) return;
    linkBox.hidden = true;
    const el = state.editing;
    if (!el) return;
    el.focus();
    getSelection().removeAllRanges();
    getSelection().addRange(linkRange);
    if (!apply) return;
    const url = linkInput.value.trim();
    document.execCommand(url ? 'createLink' : 'unlink', false, url || undefined);
  }
  linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); closeLink(true); }
    else if (e.key === 'Escape') { e.preventDefault(); closeLink(false); }
  });
  linkInput.addEventListener('blur', () => setTimeout(() => closeLink(false)));

  // ---------- Panel styles on selected words (10c) ----------
  // While typing, selecting some of the words (not all) puts the panel in "selected words"
  // mode: the Text section reads them and styles them. The first edit wraps them in a span
  // (in the copy being typed in); edits style it and any styled words inside it.
  let wordsRange = null;
  let wordsSpan = null;
  const allOf = (el) => { const r = document.createRange(); r.selectNodeContents(el); const f = r.cloneContents(); return (f.textContent || '').length + f.querySelectorAll('br').length; };
  function holders(el, r) { // the elements holding the selected words
    const root = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode;
    const out = new Set();
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (n.nodeValue.trim() && r.intersectsNode(n) && el.contains(n) && n.parentElement) out.add(n.parentElement);
    return [...out];
  }
  const wordsInfo = {
    text: () => (wordsSpan?.isConnected ? wordsSpan.textContent : String(wordsRange || '')),
    read: () => {
      const el = state.editing;
      if (wordsSpan?.isConnected) { const r = document.createRange(); r.selectNodeContents(wordsSpan); return [...new Set([wordsSpan, ...holders(el, r)])]; }
      return holders(el, wordsRange);
    },
    write: () => {
      if (!wordsSpan?.isConnected) {
        if (state.editing.contentEditable === 'plaintext-only') { // plain text: rich from now on (as with ⌘B)
          setSelectionTo(wordsRange);
          const [a, b] = offsets(state.editing);
          changes.textToRich(state.editing);
          state.editing.contentEditable = 'true';
          setOffsets(state.editing, a, b);
          wordsRange = getSelection().getRangeAt(0).cloneRange();
        }
        const span = document.createElement('span');
        span.append(wordsRange.extractContents());
        wordsRange.insertNode(span);
        wordsSpan = span;
        wordsRange = document.createRange();
        wordsRange.selectNodeContents(span);
      }
      return wordsInfo.read();
    },
  };
  const setSelectionTo = (r) => { getSelection().removeAllRanges(); getSelection().addRange(r); };
  document.addEventListener('selectionchange', () => {
    const el = state.editing;
    if (!el || document.activeElement !== el) return; // typing in a panel field: keep the words
    const s = getSelection();
    const r = s.rangeCount ? s.getRangeAt(0) : null;
    const [a, b] = r && !s.isCollapsed && el.contains(r.commonAncestorContainer) ? offsets(el) : [0, 0];
    if (r && b > a && !(a === 0 && b >= allOf(el))) {
      if (wordsSpan && !(wordsSpan.contains(r.startContainer) && wordsSpan.contains(r.endContainer) && String(r) === wordsSpan.textContent)) wordsSpan = null;
      wordsRange = r.cloneRange();
      panel.setRange(wordsInfo);
    } else if (panel.inRange()) {
      wordsRange = wordsSpan = null;
      panel.setRange(null);
    }
  });

  // Pasting into rich text: words only (not another page's markup).
  function plainPaste(e) {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  }
  function startText(el) {
    if (!changes.beginText(el)) return;
    state.editing = el;
    glass.hidden = true;
    frame.classList.add('editing');
    const richText = editsRich(el);
    el.contentEditable = richText ? 'true' : 'plaintext-only'; // rich: its bold words and links stay
    if (richText) {
      for (const a of el.querySelectorAll('svg, img')) a.setAttribute('contenteditable', 'false'); // icons can't be typed over
      el.addEventListener('paste', plainPaste);
    }
    // No browser focus ring: the selection frame (1px, square) is the only outline, as in Figma.
    textOutline = [el.style.getPropertyValue('outline'), el.style.getPropertyPriority('outline')];
    el.style.setProperty('outline', 'none', 'important');
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    for (const t of POINTER_EVENTS) window.addEventListener(t, guardWhileEditing, true);
  }

  let freshText = null; // { el, depth, typed }: text just made with the Text tool
  function stopText() {
    const el = state.editing;
    if (!el) return;
    state.editing = null;
    for (const t of POINTER_EVENTS) window.removeEventListener(t, guardWhileEditing, true);
    el.removeAttribute('contenteditable');
    for (const a of el.querySelectorAll('[contenteditable]')) a.removeAttribute('contenteditable');
    el.removeEventListener('paste', plainPaste);
    linkBox.hidden = true;
    wordsRange = wordsSpan = null;
    if (panel.inRange()) panel.setRange(null);
    if (document.activeElement === el) el.blur(); // a link or button would keep a focus ring after editing
    if (textOutline?.[0]) el.style.setProperty('outline', ...textOutline); else el.style.removeProperty('outline');
    if (el.getAttribute('style') === '') el.removeAttribute('style');
    textOutline = null;
    getSelection().removeAllRanges();
    changes.endText(state.scope); // rich text + "All like this": a structure change goes to every instance
    glass.hidden = !state.on;
    frame.classList.remove('editing');
    const fresh = freshText?.el === el ? freshText : null;
    freshText = null;
    if (fresh && (!fresh.typed || !el.textContent.trim())) { // the Text tool's box, left without typing or emptied: as if never drawn (Figma)
      changes.dropTo(fresh.depth);
      select(null);
    } else if (el.dataset.emNew && !el.textContent.trim()) { // empty new text: gone, like Figma
      changes.remove(el, 'one');
      select(null);
    }
    panel.refresh(true);
  }

  // While editing text the glass is lifted. Clicks inside the text move the
  // caret but never reach the app; a click anywhere else ends editing.
  function guardWhileEditing(e) {
    const path = e.composedPath();
    if (path.includes(host)) {
      if (path.includes(linkBox)) return; // the link field keeps you editing
      if (panel.inRange() && (path.includes(panel.el) || path.includes(panel.pop))) return; // styling the selected words
      if (e.type === 'pointerdown') stopText();
      return;
    }
    e.stopImmediatePropagation();
    if (path.includes(state.editing)) return;
    e.preventDefault();
    if (e.type === 'pointerdown') {
      stopText();
      const mod = e.metaKey || e.ctrlKey;
      if (e.shiftKey && state.selected) { const add = multiTarget(e.clientX, e.clientY, mod); if (add) toggleMulti(add); } // Shift-click adds, even mid-typing
      else select(hit(e.clientX, e.clientY, mod));
    }
  }

  // ---------- Resize handles ----------
  // One element: set its size. Several: the handles sit on the frame around
  // all of them, and each element's size scales by the same factor as that
  // frame (they stay in the page's flow, so their positions don't scale).
  // Shift, or constrain proportions on the primary, keeps proportions.
  for (const handle of frame.querySelectorAll('.handle')) {
    handle.addEventListener('pointerdown', (e) => {
      const el = state.selected;
      if (!el || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      const dir = handle.dataset.dir;
      // A group made by code (an empty box around things placed by position): its handles sit
      // around what it holds, and resizing scales those (Figma's group), never the empty box.
      // r0 (unionRect) is already that outline.
      const els = state.multi.length > 1 ? state.multi.filter((k) => k.isConnected && visible(k)) : [el];
      const grp = els.length === 1 && groupBox(el) ? panel.groupStart(el) : null;
      const scope = els.length > 1 ? 'one' : state.scope;
      const start = els.map((k) => [k, box(k), isLoose(k) && frameBox(k)]); // CSS px
      // One rotated layer: the handles sit on its own (turned) edges, so the drag is read
      // along its own axes, against its own size; no snapping (the guides are level).
      const deg = els.length === 1 ? tiltOf(el) : 0;
      const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
      const own = start[0][1];
      const r0 = deg ? { left: 0, top: 0, width: own.width * view.z, height: own.height * view.z, right: own.width * view.z, bottom: own.height * view.z } : unionRect(els);
      const x0 = e.clientX;
      const y0 = e.clientY;
      const group = `resize:${Date.now()}`;
      const ts = snapTargetsFor(els);
      // Past the opposite edge (Figma): one thing placed freely carries on out the other side;
      // anything in a layout (or several, or turned) stops at 1px.
      const flips = start.length === 1 && !!start[0][2] && !deg && !grp;

      const move = (ev) => {
        if (!(ev.buttons & 1)) return up(); // the button is up (a lost release): hovering must never resize
        const sx = ev.clientX - x0, sy = ev.clientY - y0;
        const dx = deg ? sx * cos + sy * sin : sx;
        const dy = deg ? -sx * sin + sy * cos : sy;
        let w = r0.width + (dir.includes('e') ? dx : dir.includes('w') ? -dx : 0);
        let h = r0.height + (dir.includes('s') ? dy : dir.includes('n') ? -dy : 0);
        if (!flips) { w = Math.max(w, view.z); h = Math.max(h, view.z); } // 1 CSS px
        const lock = (ev.shiftKey || state.ratio.has(el)) && r0.width && r0.height; // el: the primary // Shift or constrain proportions
        if (lock) {
          const ratio = r0.width / r0.height;
          const corner = /[ew]/.test(dir) && /[ns]/.test(dir);
          if (corner ? Math.abs(w / r0.width - 1) > Math.abs(h / r0.height - 1) : /[ew]/.test(dir)) h = w / ratio;
          else w = h * ratio;
          snapper.clear();
        } else if (!ev.ctrlKey && !deg && w > 0 && h > 0) { // snap the dragged edge, or the size to another's (⌃ resizes freely)
          const at = (ww, hh) => {
            const left = dir.includes('w') ? r0.right - ww : r0.left, top = dir.includes('n') ? r0.bottom - hh : r0.top;
            return { left, top, width: ww, height: hh, right: left + ww, bottom: top + hh };
          };
          const s = snapper.resize(at(w, h), dir, ts);
          w = s.width;
          h = s.height;
          snapper.show(at(w, h), ts, s.size);
        } else snapper.clear();
        // New size of each element: scaled with the frame (or, from nothing, the frame's own size).
        const size = (b0, frame0, now) => Math.round(frame0 ? b0 * (now / frame0) : now / view.z); // screen → CSS px; below 0 = flipped over
        changes.batch(group, () => {
          if (grp) { // a code group: what it holds scales about the opposite edge (Figma)
            const kx = lock || /[ew]/.test(dir) ? w / r0.width : 1, ky = lock || /[ns]/.test(dir) ? h / r0.height : 1;
            panel.scaleGroup(el, kx, ky, (dir.includes('w') ? r0.right : r0.left) / view.z, (dir.includes('n') ? r0.bottom : r0.top) / view.z, grp);
            return;
          }
          for (const [k, b, fb] of start) {
            const sw = size(b.width, r0.width, w), sh = size(b.height, r0.height, h); // signed
            const nw = Math.max(1, Math.abs(sw)), nh = Math.max(1, Math.abs(sh));
            if (fb) { // placed freely: the opposite edge stays put (Figma), constraints kept; past it, the box carries on out that side
              const to = {};
              if (lock || /[ew]/.test(dir)) Object.assign(to, { w: nw, x: dir.includes('w') ? (sw < 0 ? fb.x + fb.w : fb.x + fb.w - nw) : (sw < 0 ? fb.x - nw : fb.x) });
              if (lock || /[ns]/.test(dir)) Object.assign(to, { h: nh, y: dir.includes('n') ? (sh < 0 ? fb.y + fb.h : fb.y + fb.h - nh) : (sh < 0 ? fb.y - nh : fb.y) });
              if (deg) { // turned about its centre: move the centre along its own axes, so the opposite edge stays put on screen
                const ww = to.w ?? fb.w, hh = to.h ?? fb.h;
                const ex = dir.includes('e') ? 1 : dir.includes('w') ? -1 : 0, ey = dir.includes('s') ? 1 : dir.includes('n') ? -1 : 0;
                const hx = (ex * (ww - fb.w)) / 2, hy = (ey * (hh - fb.h)) / 2;
                const cx = fb.x + fb.w / 2 + hx * cos - hy * sin, cy = fb.y + fb.h / 2 + hx * sin + hy * cos;
                Object.assign(to, { x: cx - ww / 2, y: cy - hh / 2 });
              }
              placeBox(k, setter(k), to);
              continue;
            }
            if (lock || /[ew]/.test(dir)) panel.sizeOf(k, scope, 'width', nw);
            if (lock || /[ns]/.test(dir)) panel.sizeOf(k, scope, 'height', nh);
          }
          for (const [k] of start) if ((lock || /[ew]/.test(dir)) && isText(k)) panel.textWrap(k, scope); // one-line text wraps to its new width
        });
      };
      const up = () => {
        snapper.clear();
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    // Double-click an edge of text (Figma): a side → Auto width, the top or bottom → Auto height.
    handle.addEventListener('dblclick', (e) => {
      const el = state.selected;
      e.stopPropagation();
      if (!el || state.multi.length > 1 || !isText(el)) return;
      const dir = handle.dataset.dir;
      if (dir.length === 1) panel.textFit(el, /[ew]/.test(dir) ? 'auto-width' : 'auto-height');
    });
  }

  // Things drawn straight on the canvas (the Duplicate page icon) stay visible on a dark canvas.
  function canvasInk() {
    const [r, g, b] = (getComputedStyle(document.documentElement).backgroundColor.match(/[\d.]+/g) || [255, 255, 255]).map(Number);
    host.style.setProperty('--on-canvas', (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5 ? 'rgba(255, 255, 255, .6)' : 'rgba(0, 0, 0, .45)');
  }

  // ---------- Rotate (8d) ----------
  // Just outside each corner handle (Figma): drag to rotate around the centre, ⇧ snaps to
  // 15°. Several selected: each turns around its own centre by the same angle. One ⌘Z.
  for (const zone of frame.querySelectorAll('.rot')) {
    zone.addEventListener('pointerdown', (e) => {
      const el = state.selected;
      if (!el || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      zone.setPointerCapture(e.pointerId);
      const els = state.multi.length > 1 ? state.multi.filter((k) => k.isConnected) : [el];
      const scope = els.length > 1 ? 'one' : state.scope;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const angle = (ev) => (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI;
      const a0 = angle(e);
      const starts = els.map((k) => [k, panel.rotationOf(k)]);
      const group = `rotate:${Date.now()}`;
      const move = (ev) => {
        if (!(ev.buttons & 1)) return up();
        const d = angle(ev) - a0;
        changes.batch(group, () => {
          for (const [k, r0] of starts) panel.rotate(k, scope, ev.shiftKey ? Math.round((r0 + d) / 15) * 15 : Math.round(r0 + d));
        });
      };
      const up = () => {
        zone.removeEventListener('pointermove', move);
        zone.removeEventListener('pointerup', up);
        zone.removeEventListener('pointercancel', up);
        panel.refresh(true);
      };
      zone.addEventListener('pointermove', move);
      zone.addEventListener('pointerup', up);
      zone.addEventListener('pointercancel', up);
    });
  }

  // Text that ends (or starts) with an icon (a button's arrow): Chrome sends End, ⌘→ and ⌘↓
  // to the very start (and Home, ⌘←, ⌘↑ astray the other way). Put the caret past the icon
  // instead, when the caret is on that icon's line (or for ⌘↓ / ⌘↑, always). ⇧ extends.
  function edgeKey(e) {
    const el = state.editing;
    if (!el || e.altKey || e.ctrlKey) return false;
    const toEnd = (e.metaKey && e.key === 'ArrowDown') || e.key === 'End' || (e.metaKey && e.key === 'ArrowRight');
    const toStart = (e.metaKey && e.key === 'ArrowUp') || e.key === 'Home' || (e.metaKey && e.key === 'ArrowLeft');
    if (!toEnd && !toStart) return false;
    const shows = (n) => (n.nodeType === 1 ? n.dataset.emGone == null && getComputedStyle(n).display !== 'none' : n.nodeType === 3 && n.nodeValue !== '');
    const kids = [...el.childNodes];
    const edge = (toEnd ? kids.reverse() : kids).find(shows);
    if (!edge || !/^(svg|img)$/i.test(edge.nodeName)) return false;
    const s = getSelection();
    if (!s.rangeCount) return false;
    if (e.key === 'End' || e.key === 'Home' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') { // only on the icon's line
      const r = s.getRangeAt(0).cloneRange();
      r.collapse(!toEnd);
      const here = r.getClientRects()[0] ?? r.getBoundingClientRect(), at = edge.getBoundingClientRect();
      if (here.height && Math.abs(here.top + here.height / 2 - (at.top + at.height / 2)) > Math.max(here.height, at.height) / 2 + 2) return false;
    }
    const spot = toEnd ? el.childNodes.length : 0;
    if (e.shiftKey) s.extend(el, spot);
    else s.collapse(el, spot);
    return true;
  }

  // ---------- Keyboard ----------
  // Figma's text shortcuts: ⌘B / ⌘I / ⌘U, ⇧⌘> / ⇧⌘< font size ±1 (⌥: ±10), ⌥⌘L / ⌥⌘T / ⌥⌘R align text.
  // True when the key was one of them and there's text selected.
  function textKey(e) {
    if (!(e.metaKey || e.ctrlKey) || !state.selected) return false;
    if (!e.shiftKey && !e.altKey) {
      const kind = { KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' }[e.code];
      return kind ? panel.textKey(kind) : false;
    }
    if (e.shiftKey && (e.code === 'Period' || e.code === 'Comma')) return panel.textKey('size', (e.code === 'Period' ? 1 : -1) * (e.altKey ? 10 : 1));
    if (e.altKey && !e.shiftKey) {
      const align = { KeyL: 'left', KeyT: 'center', KeyR: 'right' }[e.code];
      return align ? panel.textKey('align', align) : false;
    }
    return false;
  }

  // Hold ⌥ to measure distances from the selection to what you hover.
  const trackAlt = (e) => { if (e.key === 'Alt') state.alt = e.type === 'keydown'; };
  window.addEventListener('keydown', trackAlt, true);
  window.addEventListener('keyup', trackAlt, true);
  window.addEventListener('blur', () => (state.alt = false));

  const redrawOnShift = (e) => {
    if (draw?.last && (e.key === 'Shift' || e.key === 'Control')) showDraw(draw.last[0], draw.last[1], e.shiftKey, e.ctrlKey);
  };
  window.addEventListener('keyup', redrawOnShift, true);

  // Hover shows what a click would pick: Shift previews what it would add,
  // ⌘ the deepest element. Pressing or releasing those keys updates it.
  function hoverAt(x, y, keys) {
    const deep = keys.metaKey || keys.ctrlKey;
    if (keys.shiftKey && state.selected) return multiTarget(x, y, deep);
    return hit(x, y, deep);
  }
  const rehover = (e) => {
    if (!/^(Meta|Control|Shift)$/.test(e.key)) return;
    if (pointer && !press && !drag && !draw && !pan && state.tool === 'select' && state.on) state.hovered = hoverAt(pointer.x, pointer.y, e);
  };
  window.addEventListener('keydown', rehover, true);
  window.addEventListener('keyup', rehover, true);

  window.addEventListener('keydown', (e) => {
    redrawOnShift(e);
    const path = e.composedPath();
    const inOverlay = path.includes(host);
    const target = path[0];
    const typing = inOverlay && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) && target.type !== 'checkbox'; // a checkbox isn't typing
    const onControl = inOverlay && (typing || /^(BUTTON|A|LABEL)$/.test(target.tagName));
    const mod = e.metaKey || e.ctrlKey;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };

    // Editing text (Figma): Enter is a new line; Esc or ⌘Enter finishes; other keys type.
    if (state.editing) {
      if (inOverlay && typing) return; // the link field (⌘K) handles its own keys
      if (e.key === 'Escape' || (e.key === 'Enter' && mod)) { stop(); stopText(); }
      else if (edgeKey(e)) stop(); // text that starts or ends with an icon: Chrome's End/Home go astray
      else if (mod && !e.altKey && formatKey(e)) stop(); // selected words: bold, italic, underline, strikethrough, link
      else if (textKey(e)) stop(); // no selection: ⌘B, ⌘I… style the whole text layer
      else if (e.key === 'Enter') { stop(); document.execCommand('insertLineBreak'); }
      else if (e.key === ' ') { stop(); document.execCommand('insertText', false, ' '); } // buttons eat Space otherwise
      else e.stopImmediatePropagation();
      return;
    }

    // ⌥E toggles edit mode (uses the physical key, since ⌥E types "´" on a Mac).
    if (e.altKey && !mod && e.code === 'KeyE' && !typing) {
      stop();
      if (state.phase === 'idle') setOn(!state.on);
      return;
    }
    if (!state.on || typing || state.phase !== 'idle') return;
    // A gradient stop handle in the panel: its own Delete and arrow keys.
    if (inOverlay && target.classList?.contains('gstop') && /^(Backspace|Delete|ArrowLeft|ArrowRight)$/.test(e.key)) return;

    if (e.key === 'Escape') {
      stop();
      if (!zmenu.hidden) closeZoomMenu();
      else if (!cmenu.hidden) closeMenu();
      else if (state.tool !== 'select') setTool('select');
      else if (panel.menuOpen()) panel.closeMenu();
      else if (slot.querySelector('.dialog')) closeDialog(); // notices don't swallow Esc
      else if (state.selected) {
        // Up one level; past the page's top level, deselect (Figma).
        const root = rootOf(state.selected);
        select(state.selected === root || !root.contains(state.selected) ? null : pickable(levelUp(state.selected)));
      }
      return;
    }
    if (mod && e.key === 'Enter') {
      stop();
      if (slot.querySelector('.dialog .list')) { if (!slot.querySelector('.dialog .pbtn.primary')?.disabled) push(); } // not while drafting EDITMODE.md
      else openPushDialog();
      return;
    }
    if (mod && e.code === 'KeyZ') {
      stop();
      if (e.shiftKey) changes.redo(); else changes.undo();
      return;
    }
    if (mod && e.code === 'KeyY') { stop(); changes.redo(); return; }
    if (mod && e.shiftKey && !e.altKey && e.code === 'KeyH' && state.selected) { stop(); layers.toggleHiddenAll(selection()); return; } // ⇧⌘H (Figma)
    if (mod && e.shiftKey && !e.altKey && e.code === 'KeyL' && state.selected) { stop(); layers.toggleLockAll(selection()); return; } // ⇧⌘L (Figma)
    if (textKey(e)) { stop(); return; }
    if (mod && e.altKey && !e.shiftKey && e.code === 'KeyC' && state.selected) { // ⌥⌘C: copy properties (Figma)
      stop();
      state.styleClip = panel.copyStyle();
      toast('Copied properties', '⌥⌘V pastes them onto what you select.', { ms: 2500 });
      return;
    }
    if (mod && e.altKey && !e.shiftKey && e.code === 'KeyV' && state.selected) { // ⌥⌘V: paste properties
      stop();
      if (state.styleClip) panel.pasteStyle(state.styleClip);
      return;
    }
    if (mod && e.code === 'KeyG' && !e.shiftKey) { stop(); groupSelection(e.altKey ? 'frame' : 'group'); return; } // ⌥⌘G: frame selection (Figma)
    if (mod && e.code === 'KeyG' && e.shiftKey) { stop(); ungroupSelection(); return; } // ⇧⌘G (Figma)
    if (mod && /^Bracket(Left|Right)$/.test(e.code) && state.selected) { // ⌘] ⌘[ ⌥⌘] ⌥⌘[ (Figma), also blocks the browser's Back
      stop();
      reorderSelection(e.code === 'BracketRight' ? (e.altKey ? 'front' : 'forward') : (e.altKey ? 'back' : 'backward'));
      return;
    }
    if (e.altKey && e.shiftKey && !mod && e.code === 'KeyA' && state.selected) { stop(); removeAutoLayout(); return; } // ⌥⇧A
    if (e.key === 'Tab' && state.selected && !mod) {
      // Tab / Shift-Tab: next / previous sibling (Figma).
      stop();
      const sibs = siblingsOf(state.selected);
      const i = sibs.indexOf(state.selected);
      const next = sibs[(i + (e.shiftKey ? -1 : 1) + sibs.length) % sibs.length];
      if (next) select(pickable(next) || next);
      return;
    }
    if (mod && e.code === 'KeyA' && state.selected) {
      // ⌘A: select everything next to the selection.
      stop();
      const sibs = siblingsOf(state.selected).filter((k) => pickable(k));
      selectAll([state.selected, ...sibs.filter((k) => k !== state.selected)]);
      return;
    }
    if (e.altKey && !mod && e.code === 'Digit1') { stop(); toggleLayers(); return; } // ⌥1, as in Figma
    const ALIGN_KEYS = { KeyA: 'left', KeyH: 'hcenter', KeyD: 'right', KeyW: 'top', KeyV: 'vcenter', KeyS: 'bottom' };
    if (e.altKey && !mod && !e.shiftKey && ALIGN_KEYS[e.code] && state.selected && onCanvas(state.selected)) { stop(); alignSelection(ALIGN_KEYS[e.code]); return; } // ⌥A/H/D/W/V/S (Figma)
    if (e.altKey && e.ctrlKey && !e.metaKey && /^Key[HV]$/.test(e.code) && state.selected && onCanvas(state.selected)) { stop(); alignSelection(e.code === 'KeyH' ? 'hspace' : 'vspace'); return; } // ⌃⌥H / ⌃⌥V: distribute
    // Zoom (Figma): ⌘+ / ⌘− / ⌘0, ⇧0 100%, ⇧1 fit, ⇧2 selection.
    if (mod && !e.altKey && /^(Equal|NumpadAdd)$/.test(e.code)) { stop(); canvas.step(1); return; }
    if (mod && !e.altKey && /^(Minus|NumpadSubtract)$/.test(e.code)) { stop(); canvas.step(-1); return; }
    if (mod && !e.altKey && !e.shiftKey && e.code === 'Digit0') { stop(); canvas.reset(); return; }
    if (e.shiftKey && !mod && !e.altKey && /^Digit[012]$/.test(e.code)) {
      stop();
      zoomAction({ Digit0: '100', Digit1: 'fit', Digit2: 'sel' }[e.code]);
      return;
    }
    if (mod && e.code === 'Backslash') { stop(); ui.classList.toggle('ui-hidden'); return; } // ⌘\ hides the panel and tools, like Figma
    if (mod && !e.shiftKey && !e.altKey) {
      // ⌘V: let the browser fire its paste event, which says whether an image
      // (copied in another app, or a file in Finder) is on the clipboard.
      if (e.code === 'KeyV') { e.stopImmediatePropagation(); armPaste(); return; }
      const action = { KeyC: copySelection, KeyD: duplicateSelection, KeyX: cutSelection }[e.code];
      if (action) { stop(); action(); return; }
    }
    if (e.shiftKey && !mod && !e.altKey && e.code === 'KeyA') { stop(); autoLayoutSelection(); return; }
    const TOOLS = { KeyV: 'select', KeyF: 'frame', KeyR: 'rect', KeyO: 'ellipse', KeyT: 'text' };
    if (!mod && !e.altKey && !e.shiftKey && TOOLS[e.code]) { stop(); setTool(TOOLS[e.code]); return; }

    const sel = state.selected;
    if (sel && !mod) {
      if (e.key === 'Enter' && !onControl && e.shiftKey) { // ⇧↵: the parent (Figma); at the top level, stays
        stop();
        const root = rootOf(sel);
        if (sel !== root && root.contains(sel)) select(pickable(levelUp(sel)) || sel);
        return;
      }
      if (e.key === 'Enter' && !onControl) {
        stop();
        if (editable(sel)) startText(sel);
        else if (sel.firstElementChild) {
          const first = visualKids(sel, (k) => k !== host && k.getClientRects().length > 0)[0] || sel.firstElementChild;
          select(pickable(first) || sel);
        }
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        stop();
        deleteSelection();
        return;
      }
      const arrows = { ArrowLeft: ['margin-left', -1], ArrowRight: ['margin-left', 1], ArrowUp: ['margin-top', -1], ArrowDown: ['margin-top', 1] };
      if (arrows[e.key]) {
        stop();
        // Inside auto layout, arrows move each selected element earlier/later
        // (Figma); elsewhere they nudge it with margin. Several selected move
        // as a block: one that hits the end (or a stuck neighbour) stays put.
        const els = inOrder(selection());
        const scope = els.length > 1 ? 'one' : state.scope;
        const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
        const [prop, dir] = arrows[e.key];
        const stuck = new Set();
        changes.batch(`nudge:${Date.now()}`, () => {
          for (const k of back ? els : els.reverse()) {
            if (isLoose(k)) { // placed freely on the canvas: nudge its position
              const d = dir * (e.shiftKey ? 10 : 1);
              shiftBy(k, prop === 'margin-left' ? d : 0, prop === 'margin-left' ? 0 : d);
              continue;
            }
            const pcs = k.parentElement && getComputedStyle(k.parentElement);
            if (pcs && /flex/.test(pcs.display)) {
              const along = pcs.flexDirection.startsWith('column') ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
              if (!along.includes(e.key)) continue;
              const nb = back ? k.previousElementSibling : k.nextElementSibling;
              if (!nb || stuck.has(nb)) { stuck.add(k); continue; }
              changes.move(k, scope, [...k.parentElement.children].indexOf(k) + (back ? -1 : 1), k.parentElement);
            } else {
              const now = num(getComputedStyle(k).getPropertyValue(prop));
              changes.set(k, scope, prop, `${now + dir * (e.shiftKey ? 10 : 1)}px`);
            }
          }
        });
        return;
      }
    }
    // Keep the app's own keyboard shortcuts quiet while editing.
    if (!inOverlay) e.stopImmediatePropagation();
  }, true);

  // ---------- Drawing ----------
  function place(box, r) {
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
  }

  // A rotated layer's own turn (its `rotate`; flips don't change the frame).
  const tiltOf = (el) => { const d = panel.rotationOf(el); return d % 360 ? d : 0; };
  // A frame or hover box on an element. Rotated (Figma): drawn at the layer's own size and
  // turned with it about the same point; its size label (if any) stays level, centred just
  // below the tilted footprint. Returns the screen footprint.
  function placeOn(f, el) {
    const r = outline(el); // a group: around what it holds
    const deg = tiltOf(el);
    const label = f.querySelector(':scope > .size');
    if (!deg) {
      place(f, r);
      if (f.style.transform) { f.style.transform = f.style.transformOrigin = ''; if (label) label.removeAttribute('style'); }
      return r;
    }
    // Where its own box sits: the footprint's centre is its centre turned about the origin.
    const z = view.z, [w, h] = ownSize(el).map((v) => v * z);
    const [ox, oy] = getComputedStyle(el).transformOrigin.split(' ').map((v) => parseFloat(v) * z);
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const vx = w / 2 - ox, vy = h / 2 - oy;
    const left = r.left + r.width / 2 - ox - (vx * c - vy * s), top = r.top + r.height / 2 - oy - (vx * s + vy * c);
    place(f, { left, top, width: w, height: h });
    f.style.transformOrigin = `${ox}px ${oy}px`;
    f.style.transform = `rotate(${deg}deg)`;
    if (label) Object.assign(label.style, { left: '50%', top: '50%', transformOrigin: '0 0', transform: `rotate(${-deg}deg) translate(-50%, ${r.height / 2 + 7}px)` });
    return r;
  }
  // Its own size in CSS px, read without touching it (box() swaps the rotation off for a
  // moment: every frame, that would set off the canvas's autosave).
  function ownSize(el) {
    const cs = getComputedStyle(el);
    const px = (p) => parseFloat(cs.getPropertyValue(p)) || 0;
    const side = (a, b) => (cs.boxSizing === 'border-box' ? 0 : px(`padding-${a}`) + px(`padding-${b}`) + px(`border-${a}-width`) + px(`border-${b}-width`));
    const w = parseFloat(cs.width), h = parseFloat(cs.height);
    return [Number.isFinite(w) ? w + side('left', 'right') : el.offsetWidth, Number.isFinite(h) ? h + side('top', 'bottom') : el.offsetHeight];
  }
  // Its size label: the layer's own size (not the tilted footprint).
  const sizeText = (el) => { if (!tiltOf(el)) { const r = outline(el); return `${fmtSize(r.width / view.z)} × ${fmtSize(r.height / view.z)}`; } const [w, h] = ownSize(el); return `${fmtSize(w)} × ${fmtSize(h)}`; };

  // Reuse divs in a layer so redrawing every frame stays cheap.
  function drawBoxes(layer, rects, cls) {
    while (layer.children.length > rects.length) layer.lastChild.remove();
    while (layer.children.length < rects.length) layer.append(document.createElement('div'));
    rects.forEach((r, i) => {
      const box = layer.children[i];
      setClass(box, 'box ' + cls);
      place(box, r);
    });
  }

  const visible = (el) => el.getClientRects().length > 0;

  // Screen rect around several elements.
  function unionRect(els) {
    const rs = els.map(outline);
    const left = Math.min(...rs.map((r) => r.left));
    const top = Math.min(...rs.map((r) => r.top));
    const right = Math.max(...rs.map((r) => r.right));
    const bottom = Math.max(...rs.map((r) => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // Extra selection frames (each element of a multi-selection, "All like
  // this"): same look as the main one, with handles and a size label, but
  // only the main frame's handles resize.
  const FRAME_HTML = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'].map((d) => `<i class="handle" data-dir="${d}"></i>`).join('') + '<div class="size"></div>';
  function drawFrames(layer, els) {
    while (layer.children.length > els.length) layer.lastChild.remove();
    while (layer.children.length < els.length) {
      const f = document.createElement('div');
      f.className = 'frame passive';
      f.innerHTML = FRAME_HTML;
      layer.append(f);
    }
    els.forEach((x, i) => {
      const f = layer.children[i];
      placeOn(f, x);
      setText(f.lastChild, sizeText(x));
    });
  }

  function render() {
    // React may replace the selected node on re-render; drop stale references.
    if (state.selected && !state.selected.isConnected) select(null);
    if (state.hovered && !state.hovered.isConnected) state.hovered = null;
    if (state.editing && !state.editing.isConnected) stopText(); // don't stay stuck in text editing
    const sel = state.selected;

    // Duplicate page: a small icon just right of the page's top-right corner, in the gap before the canvas
    // (above the page there's no room when it's zoomed to fit).
    setHidden(dupPageBtn, !state.on || !design.el || !!state.editing);
    if (!dupPageBtn.hidden) {
      const r = document.body.getBoundingClientRect();
      dupPageBtn.style.left = `${Math.round(r.right + 8)}px`; // left/top, not transform: the press scale would scale a translate too
      dupPageBtn.style.top = `${Math.round(r.top)}px`;
    }

    setHidden(hoverBox, !state.on || !state.hovered || state.multi.includes(state.hovered) || !!state.editing || spacing.dragging || spacing.hovering);
    if (!hoverBox.hidden) placeOn(hoverBox, state.hovered);

    // Several selected: the main frame (with the working handles) goes around
    // all of them, and each one also gets its own frame (DESIGN.md › Interaction).
    const many = state.multi.length > 1;
    const shown = many ? state.multi.filter((x) => x.isConnected && visible(x)) : [];
    setHidden(frame, many ? !shown.length : !sel || !visible(sel));
    frame.classList.toggle('group', many);
    const fr = frame.hidden ? null : many ? unionRect(shown) : placeOn(frame, sel); // the footprint (measure, spacing)
    frame.classList.toggle('small', !!fr && Math.min(fr.width, fr.height) < 40); // its handles grab outside only (styles.js)
    if (fr && many) {
      if (frame.style.transform) { frame.style.transform = frame.style.transformOrigin = ''; sizeLabel.removeAttribute('style'); }
      place(frame, fr);
      setText(sizeLabel, `${fmtSize(fr.width / view.z)} × ${fmtSize(fr.height / view.z)}`);
    } else if (fr) setText(sizeLabel, sizeText(sel));

    const sibs = sel && !many && state.scope === 'all' ? family(sel).filter((x) => x !== sel && visible(x)) : [];
    drawFrames(sibLayer, sibs); // "All like this": each instance framed like a selected element (handles + size)
    drawFrames(multiLayer, shown);

    drawMeasure(sel, fr);
    layers.sync();

    const hint = sel && state.hint;
    drawBoxes(hintLayer, hint ? spacingRects(sel, hint) : [], hint || '');

    // Padding and gap handles: one auto-layout frame selected, pointer over it, nothing else going on.
    const over = fr && cursor && cursor.x >= fr.left && cursor.x <= fr.right && cursor.y >= fr.top && cursor.y <= fr.bottom;
    spacing.render(sel, !!(state.on && !many && over && state.tool === 'select' && state.phase === 'idle'
      && !state.editing && !press && !drag && !draw && !pan));
  }

  // ⌥ measurement: red lines with distances between the selection and the
  // hovered element (or its parent when hovering it / nothing).
  function drawMeasure(sel, selRect) {
    const lines = [];
    if (state.on && state.alt && sel && selRect && !drag && !spacing.dragging && !state.editing) {
      let other = state.hovered && state.hovered !== sel ? state.hovered : levelUp(sel);
      if (other && sel.contains(other)) other = levelUp(sel);
      if (other) {
        const a = selRect; // the frame around the whole selection
        const b = outline(other);
        const mx = (a.left + a.right) / 2;
        const my = (a.top + a.bottom) / 2;
        const v = (x, y1, y2) => y2 - y1 > 0.5 && lines.push({ left: x, top: y1, width: 1, height: y2 - y1, d: y2 - y1 });
        const hz = (y, x1, x2) => x2 - x1 > 0.5 && lines.push({ left: x1, top: y, width: x2 - x1, height: 1, d: x2 - x1 });
        if (other.contains(sel)) {
          v(mx, b.top, a.top); v(mx, a.bottom, b.bottom); hz(my, b.left, a.left); hz(my, a.right, b.right);
        } else {
          const oy = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
          const ox = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
          const y = a.bottom > b.top && b.bottom > a.top ? oy : my;
          const x = a.right > b.left && b.right > a.left ? ox : mx;
          if (a.right <= b.left) hz(y, a.right, b.left);
          if (b.right <= a.left) hz(y, b.right, a.left);
          if (a.bottom <= b.top) v(x, a.bottom, b.top);
          if (b.bottom <= a.top) v(x, b.bottom, a.top);
        }
        lines.target = b;
      }
    }
    const want = lines.length * 2 + (lines.target ? 1 : 0);
    while (measureLayer.children.length > want) measureLayer.lastChild.remove();
    while (measureLayer.children.length < want) measureLayer.append(document.createElement('div'));
    lines.forEach((l, i) => {
      const line = measureLayer.children[i * 2];
      const label = measureLayer.children[i * 2 + 1];
      setClass(line, 'mline');
      place(line, l);
      setClass(label, 'mlabel');
      setText(label, fmtSize(Math.round((l.d / view.z) * 10) / 10));
      label.style.left = l.left + l.width / 2 + 'px';
      label.style.top = l.top + l.height / 2 + 'px';
    });
    if (lines.target) {
      const box = measureLayer.lastChild;
      setClass(box, 'mtarget');
      place(box, lines.target);
    }
  }

  const fmtSize = (n) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10);

  function spacingRects(el, kind) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const v = (p) => num(cs[p]) * view.z; // CSS px → screen
    const rect = (left, top, width, height) => ({ left, top, width, height });
    let out = [];

    if (kind === 'padding') {
      const [bt, br, bb, bl] = ['Top', 'Right', 'Bottom', 'Left'].map((s) => v(`border${s}Width`));
      const [pt, pr, pb, pl] = ['Top', 'Right', 'Bottom', 'Left'].map((s) => v(`padding${s}`));
      const innerW = r.width - bl - br;
      const innerH = r.height - bt - bb - pt - pb;
      out = [
        rect(r.left + bl, r.top + bt, innerW, pt),
        rect(r.left + bl, r.bottom - bb - pb, innerW, pb),
        rect(r.left + bl, r.top + bt + pt, pl, innerH),
        rect(r.right - br - pr, r.top + bt + pt, pr, innerH),
      ];
    } else if (kind === 'margin') {
      const [mt, mr, mb, ml] = ['Top', 'Right', 'Bottom', 'Left'].map((s) => v(`margin${s}`));
      out = [
        rect(r.left, r.top - mt, r.width, mt),
        rect(r.left, r.bottom, r.width, mb),
        rect(r.left - ml, r.top, ml, r.height),
        rect(r.right, r.top, mr, r.height),
      ];
    } else if (kind === 'gap') {
      const kids = [...el.children]
        .filter((c) => !/absolute|fixed/.test(getComputedStyle(c).position))
        .map((c) => c.getBoundingClientRect())
        .filter((k) => k.width || k.height);
      for (let i = 0; i < kids.length - 1; i++) {
        const a = kids[i];
        const b = kids[i + 1];
        const top = Math.min(a.top, b.top);
        const left = Math.min(a.left, b.left);
        if (b.left >= a.right - 0.5) out.push(rect(a.right, top, b.left - a.right, Math.max(a.bottom, b.bottom) - top));
        else if (b.top >= a.bottom - 0.5) out.push(rect(left, a.bottom, Math.max(a.right, b.right) - left, b.top - a.bottom));
      }
    }
    return out.filter((x) => x.width > 0.5 && x.height > 0.5);
  }

  function loop() {
    render();
    raf = requestAnimationFrame(loop);
  }

  // ---------- Start-up ----------
  renderPill();
  (async () => {
    const s = await fetchStatus();

    // A pass was running when the page loaded (e.g. after a manual refresh).
    if (s?.running && s.running !== 'draft') { // drafting EDITMODE.md isn't a pass
      setOn(true);
      state.phase = 'running';
      renderPill();
      waitForRun(s.running);
      return;
    }

    const reapply = store.get(KEY.reapply);
    if (store.get(KEY.on) || reapply) setOn(true);
    if (reapply) {
      store.set(KEY.reapply, null);
      const list = JSON.parse(reapply);
      // Wait for the app to render the elements before putting edits back.
      const first = list.find((c) => c.source)?.source;
      for (let i = 0; i < 40 && first && !document.querySelector(`[${ATTR}="${CSS.escape(first)}"]`); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const missing = changes.reapply(list) + await restorePlaced();
      toast('Undone', missing ? `Your edits are back, except ${missing} that no longer match the page.` : 'Your code is restored and your edits are back. Adjust and push again.');
    }

    const t = store.get(KEY.toast);
    if (t) {
      store.set(KEY.toast, null);
      const { label, summary } = JSON.parse(t);
      toast(label || 'Claude', summary || 'Done.', { ms: 15000 });
    }
    renderPill();
  })();
}
