// Layer names (Layers, the panel's title, the Push list), the way a designer would name them.
// In order: what you see (a text layer's words, an image's alt, an icon's name), the label
// the code gives it (aria-label), a class written as a name ("nav-links" → "Nav links"),
// the React component it's the outside of ("PricingCard"), then what kind of thing it is.
// Utility classes (Tailwind's "flex", "px-4", "md:grid") are never names: on a Tailwind
// page every layer was called "Flex" or "Relative" (2026-12-21, UX audit on a real app).

import { ATTR } from './util.js';
import { isRich, isText, textOf } from './changes.js';
import { currentFiber } from './labels.js';

const KIND = { frame: 'Frame', rectangle: 'Rectangle', ellipse: 'Ellipse', text: 'Text', image: 'Image', group: 'Group' };
const TAG = {
  button: 'Button', a: 'Link', nav: 'Nav', header: 'Header', footer: 'Footer', main: 'Main', section: 'Section',
  aside: 'Aside', article: 'Article', form: 'Form', label: 'Label', ul: 'List', ol: 'List', li: 'List item',
  p: 'Paragraph', h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading',
  table: 'Table', tr: 'Row', td: 'Cell', th: 'Cell', img: 'Image', video: 'Video', canvas: 'Canvas',
  textarea: 'Text field', select: 'Dropdown', input: 'Input', hr: 'Line', span: 'Text',
};

// Tailwind and other utility classes: no name in them.
const UTIL_WORD = /^(?:flex|grid|block|inline|inline-block|inline-flex|inline-grid|hidden|contents|table|relative|absolute|fixed|sticky|static|group|peer|truncate|italic|underline|overline|uppercase|lowercase|capitalize|shadow|border|rounded|grow|shrink|transition|transform|antialiased|invisible|visible|collapse|isolate|outline|ring|blur|filter|prose|sr-only|not-sr-only|dark|light)$/;
const UTIL_PREFIX = /^(?:w|h|min-w|min-h|max-w|max-h|size|gap|gap-x|gap-y|space-x|space-y|z|order|basis|flex|grow|shrink|grid|auto-cols|auto-rows|items|justify|self|place|text|font|leading|tracking|line-clamp|bg|from|via|to|border|rounded|ring|outline|shadow|opacity|blur|brightness|contrast|drop-shadow|grayscale|invert|sepia|saturate|hue-rotate|backdrop|transition|duration|ease|delay|animate|scale|rotate|translate|skew|origin|cursor|pointer-events|overflow|overscroll|object|aspect|fill|stroke|divide|decoration|underline-offset|whitespace|break|align|columns|will-change|touch|snap|scroll|resize|appearance|caret|accent|mix-blend|bg-blend|isolation|float|clear|indent|hyphens|tabular|field-sizing|perspective|backface|mask|text-shadow|d|is|has|js|css|sc|jsx|svelte|emotion|tw)-/;
// Words that are names as often as utilities count only with a utility's value after them ("top-0", not "top-bar").
const UTIL_VALUE = /^[mp][xytrblse]?-(?:\d|px|auto|\[|\()|^(?:top|right|bottom|left|start|end|inset|inset-x|inset-y)-(?:\d|px|auto|full|\[)|^(?:col|row)-(?:span|start|end|auto)|^list-(?:none|disc|decimal|inside|outside|image)|^content-(?:center|start|end|between|around|evenly|baseline|stretch|normal|none|\[)|^box-(?:border|content|decoration)|^select-(?:none|text|all|auto)|^not-/;
export const utility = (c) => /[:[\]/!@#%()]/.test(c) || /^-/.test(c) || UTIL_WORD.test(c) || UTIL_PREFIX.test(c) || UTIL_VALUE.test(c) || /\d[a-z]*\d/i.test(c) && !/-/.test(c);

const words = (raw) => {
  const w = raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return w ? w[0].toUpperCase() + w.slice(1) : '';
};
const short = (t) => (t.length > 40 ? t.slice(0, 40) + '…' : t);

// A class written as a name; CSS modules' "Card_header__x8f2a" gives "Header".
function classOf(el) {
  for (const c of el.classList) {
    const mod = /^[A-Za-z0-9]+_([A-Za-z0-9-]+)__[\w-]{4,}$/.exec(c);
    if (mod) return mod[1];
    if (!utility(c)) return c.replace(/--.*$/, '');
  }
  return '';
}

const typeName = (t) => (t && (t.displayName || t.name || t.render?.displayName || t.render?.name || typeName(t.type))) || '';
const goodName = (n) => (/^[A-Z][A-Za-z0-9]*$/.test(n) ? n : '');

// The component this element is the outside of: the component that wrote it in JSX, when no
// other element of that component wraps it. Only elements from the project's own code (a
// library's elements carry no data-src).
export function componentOf(el) {
  if (!el.hasAttribute(ATTR)) return '';
  const f = currentFiber(el);
  const owner = f?._debugOwner;
  if (!owner) return '';
  if (owner.tag === undefined) { // a server component (React 19): no fibers between, so ask its parent element
    const up = el.parentElement && currentFiber(el.parentElement)?._debugOwner;
    return up && up === owner.owner ? goodName(owner.name || '') : '';
  }
  for (let p = f.return; p; p = p.return) {
    if (p === owner || p === owner.alternate) return goodName(typeName(owner.type));
    if (p.tag === 5 || p.tag === 3) return ''; // inside another of its elements (or at the app's root)
  }
  return '';
}

export function layerName(el) {
  if (el.dataset?.emName) return el.dataset.emName; // a canvas item's name ("Page copy")
  const tag = el.tagName.toLowerCase();
  if (el.dataset?.emKind) return el.dataset.emKind === 'text' ? short(el.textContent.replace(/\s+/g, ' ').trim()) || 'Text' : KIND[el.dataset.emKind] || 'Frame';
  if (el.dataset?.emNew && !el.dataset.emCopyOf && !el.children.length && !isText(el)) return el.style.borderRadius === '50%' ? 'Ellipse' : 'Rectangle';
  const text = isText(el) ? textOf(el).replace(/\s+/g, ' ').trim() : isRich(el) ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  if (text) return short(text);
  if (tag === 'img' && el.alt) return short(el.alt);
  const aria = el.getAttribute('aria-label') || (tag === 'svg' && el.querySelector(':scope > title')?.textContent) || '';
  if (aria.trim()) return short(aria.trim());
  if (tag === 'svg') { // icon libraries name their icons in a class ("lucide-chevron-down")
    const icon = [...el.classList].map((c) => /^(?:lucide|tabler|icon|bi|fa|ri|hi|heroicon)-(.+)$/.exec(c)?.[1]).find(Boolean);
    return icon ? words(icon) : 'Vector';
  }
  const cls = classOf(el);
  if (cls) return words(cls);
  const comp = componentOf(el);
  if (comp) return comp;
  if (tag === 'input') return el.placeholder || 'Input';
  if (tag === 'span' && el.children.length) return 'Frame';
  return TAG[tag] || (el instanceof SVGElement ? 'Vector' : 'Frame');
}
