// Spike: every element on a running React page → its original file:line:col, from React's own
// debug stack (fiber._debugStack) + source maps, compared with the Vite plugin's data-src labels.
// node bulk.mjs <page url>   (playwright-core from tests/, source-map-js from sample-app/)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/edit-mode/sample-app/node_modules/');
const { SourceMapConsumer } = require('source-map-js');
const url = process.argv[2];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto(url); await p.waitForTimeout(3000);
const t0 = Date.now();
const rows = await p.evaluate(() => [...document.querySelectorAll('body *')].map((el) => {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$')); const f = key && el[key];
  return { want: el.getAttribute('data-src'), tag: el.tagName, frame: f ? String(f._debugStack?.stack || '').split('\n')[2]?.trim() : null };
}));
const t1 = Date.now();
await b.close();
const maps = new Map();
async function mapFor(file) {
  if (maps.has(file)) return maps.get(file);
  const code = file.startsWith('http') ? await (await fetch(file)).text() : fs.readFileSync(file, 'utf8');
  const ref = [...code.matchAll(/[#@] sourceMappingURL=(\S+)/g)].at(-1)?.[1];
  let raw;
  if (ref?.startsWith('data:')) raw = Buffer.from(ref.slice(ref.indexOf(',') + 1), ref.includes(';base64,') ? 'base64' : 'utf8').toString();
  else if (file.startsWith('http')) raw = await (await fetch(new URL(ref || file.split('/').at(-1) + '.map', file))).text();
  else raw = fs.readFileSync(ref ? decodeURIComponent(new URL(ref, 'file://' + file).pathname) : file + '.map', 'utf8');
  const m = new SourceMapConsumer(JSON.parse(raw)); maps.set(file, m); return m;
}
let same = 0, differ = [], noFiber = 0, lib = 0, nolabel = 0;
for (const r of rows) {
  if (!r.frame) { noFiber++; continue; }
  const m = /\(?((?:about:\/\/React\/Server\/)?(?:file|https?):\/\/[^\s)]+?):(\d+):(\d+)\)?$/.exec(r.frame);
  if (!m) { noFiber++; continue; }
  let file = m[1].replace(/^about:\/\/React\/Server\//, '').replace(/\?\d+$/, '');
  if (file.startsWith('file://')) file = decodeURIComponent(new URL(file).pathname);
  const pos = (await mapFor(file)).originalPositionFor({ line: +m[2], column: +m[3] - 1 });
  const abs = new URL(String(pos.source), file.startsWith('http') ? file : 'file://' + file).pathname.replace(/\?.*$/, '');
  const got = `${abs.replace(/^.*?\/(src\/)/, '$1')}:${pos.line}:${pos.column + 1}`;
  if (/node_modules/.test(String(pos.source))) { lib++; continue; }
  if (r.want == null) { nolabel++; continue; }
  if (got === r.want) same++; else differ.push([r.tag, r.want, got]);
}
console.log({ elements: rows.length, readFromPageMs: t1 - t0, resolveMs: Date.now() - t1, matchesPlugin: same, differs: differ.length, fromLibraries: lib, noReactInfo: noFiber, resolvedButPluginHadNoLabel: nolabel });
console.log(differ.slice(0, 5));
