// Without the Vite plugin (the helper in front of any dev server), elements carry no
// data-src from the build. React keeps where each element was made (development
// builds): React 19 the stack of its JSX call (`_debugStack`), React 18 its source
// (`_debugSource`). This labels elements with the same data-src the plugin writes,
// asking the helper to read the source maps (/@edit-mode/locate), so the rest of
// Edit Mode works as it does with the plugin. New elements are labelled as they appear.

import { ATTR } from './util.js';

// React's own frames (the JSX runtime, the server-components client), skipped by name or file.
const SKIP = /\bat (?:exports\.|Object\.)?(?:jsxDEV|jsxs?|createElement|fakeJSXCallSite|react_stack_bottom_frame)\b|\/node_modules\/|react-server-dom|react-dom_|react_jsx|jsx-dev-runtime/;
const cache = new Map(); // frame → "file:line:col" | null
let fiberKey = null;

function fiberOf(el) {
  if (fiberKey && el[fiberKey]) return el[fiberKey];
  const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$')); // own keys only (a for…in walks the whole prototype)
  if (!k) return null;
  fiberKey = k;
  return el[k];
}
// The frame of the JSX call that made it (the first frame that isn't React's own).
function frameOf(el) {
  const f = fiberOf(el);
  if (!f) return null;
  const s = f._debugSource;
  if (s?.fileName) return { direct: s }; // React 18
  const lines = String(f._debugStack?.stack || '').split('\n').slice(1);
  return lines.find((l) => /\d+:\d+\)?\s*$/.test(l) && !SKIP.test(l))?.trim() || null;
}

const ROOT = () => (window.__EDIT_MODE__?.root || '').replace(/\/$/, '');
const rel18 = (s) => { const r = ROOT(); const f = s.fileName.startsWith(r + '/') ? s.fileName.slice(r.length + 1) : s.fileName; return /node_modules/.test(f) ? null : `${f}:${s.lineNumber}:${s.columnNumber ?? 1}`; };

let busy = null;
async function label(nodes) {
  const want = new Map(); // frame → [el…]
  for (const el of nodes) {
    if (el.hasAttribute(ATTR) || el.closest('edit-mode-root, [data-em-canvas]')) continue;
    const fr = frameOf(el);
    if (!fr) continue;
    if (fr.direct) { const v = rel18(fr.direct); if (v) el.setAttribute(ATTR, v); continue; }
    if (cache.has(fr)) { const v = cache.get(fr); if (v) el.setAttribute(ATTR, v); continue; }
    (want.get(fr) || want.set(fr, []).get(fr)).push(el);
  }
  if (!want.size) return;
  const frames = [...want.keys()];
  let sources = [];
  try {
    const res = await fetch('/@edit-mode/locate', { method: 'POST', body: JSON.stringify({ frames, page: location.origin }) });
    sources = (await res.json()).sources || [];
  } catch { return; }
  frames.forEach((fr, i) => {
    cache.set(fr, sources[i] ?? null);
    if (sources[i]) for (const el of want.get(fr)) if (el.isConnected && !el.hasAttribute(ATTR)) el.setAttribute(ATTR, sources[i]);
  });
}

// Label the page now and whatever appears later. `ready` resolves after the first pass.
export function startLabels() {
  if (!window.__EDIT_MODE__?.proxy) return Promise.resolve();
  let queued = new Set();
  let timer = 0;
  const flush = () => {
    timer = 0;
    const nodes = [...queued].filter((n) => n.isConnected);
    queued = new Set();
    busy = (busy || Promise.resolve()).then(() => label(nodes));
  };
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      queued.add(n);
      for (const k of n.querySelectorAll('*')) queued.add(k);
    }
    if (queued.size && !timer) timer = setTimeout(flush, 150);
  }).observe(document.body, { childList: true, subtree: true });
  // React may hydrate after this runs (no fibers yet, and hydrating adds no nodes): look again.
  labelAll();
  for (const ms of [500, 2000]) setTimeout(labelAll, ms);
  return busy;
}
// Label everything not labelled yet (also when Edit Mode turns on).
// Waits (up to 5s) for React to have started on the page, so a reload's canvas isn't
// matched to a page with no labels yet.
export function labelAll() {
  if (!window.__EDIT_MODE__?.proxy) return Promise.resolve();
  busy = (busy || Promise.resolve()).then(started).then(() => label([...document.body.querySelectorAll('*')]));
  return busy;
}
async function started() {
  const any = () => [...document.body.querySelectorAll('*')].slice(0, 200).some((el) => fiberOf(el));
  for (let t = 0; t < 5000 && !any(); t += 100) await new Promise((r) => setTimeout(r, 100));
}
