// Where an element comes from, without a build plugin (the helper, proxy.js).
//
// React (development builds) keeps, on every element, the stack of the JSX call
// that made it. The overlay (overlay/labels.js) sends us that call's frame, a
// spot in the built code (a URL or, for a server component, a file on disk), and
// the source map next to the built code turns it into the original
// "file:line:col", the same `data-src` the Vite plugin writes. Elements made
// inside a library (an icon component) have no source of their own: null.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_MAPS = 300;

export function createLocator({ root, devServer }) {
  const maps = new Map(); // built file (URL or path) → { consumer, mtime }
  let SourceMapConsumer;
  let isNext = null; // learnt from the first frames: a Next.js dev server resolves its own

  async function consumerFor(file) {
    const disk = !/^https?:/.test(file);
    const mtime = disk ? statSync(file).mtimeMs : 0;
    const hit = maps.get(file);
    if (hit && hit.mtime === mtime && (disk || Date.now() - hit.at < 2000)) return hit.consumer;
    SourceMapConsumer ??= (await import('source-map-js')).SourceMapConsumer;
    const code = disk ? readFileSync(file, 'utf8') : await (await fetch(file)).text();
    // The file's own sourceMappingURL comment: inline (Vite) or a file beside it (Next.js).
    const ref = [...code.matchAll(/[#@] sourceMappingURL=(\S+)/g)].at(-1)?.[1];
    let raw;
    if (ref?.startsWith('data:')) raw = Buffer.from(ref.slice(ref.indexOf(',') + 1), ref.includes(';base64,') ? 'base64' : 'utf8').toString();
    else if (disk) raw = readFileSync(ref ? join(dirname(file), decodeURIComponent(ref)) : `${file}.map`, 'utf8');
    else raw = await (await fetch(new URL(ref || `${file.split('?')[0]}.map`, file))).text();
    const consumer = new SourceMapConsumer(JSON.parse(raw));
    if (maps.size >= MAX_MAPS) maps.delete(maps.keys().next().value);
    maps.set(file, { consumer, mtime, at: Date.now() }); // over http the same address can hold newer code: kept briefly
    return consumer;
  }

  // A source path from a map → a file in the project, relative to root (or null).
  function inProject(source, file) {
    let abs;
    if (source.startsWith('file://')) abs = fileURLToPath(source);
    else if (/^[a-z][\w+.-]*:\/\//i.test(source) && !/^https?:/.test(source)) {
      // webpack://_N_E/./app/page.js, turbopack:///[project]/app/page.js
      abs = join(root, source.replace(/^[a-z][\w+.-]*:\/\/[^/]*\//i, '').replace(/^\[project\]\//, '').replace(/^\.\//, ''));
    } else if (/^https?:/.test(file)) {
      // Relative to the built file's URL; the dev server serves the project from its root (Vite: /@fs/ for files outside it).
      const path = decodeURIComponent(new URL(source, file).pathname);
      abs = path.startsWith('/@fs/') ? path.slice(4) : join(root, path);
    } else abs = isAbsolute(source) ? source : resolve(dirname(file), source);
    abs = abs.split('?')[0];
    const rel = relative(root, abs);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || /(^|[\\/])node_modules[\\/]/.test(rel) || !existsSync(abs)) return null;
    return rel.split('\\').join('/');
  }

  // "at Name (where:line:col)" or "at where:line:col"; `where` may hold brackets itself
  // (Next.js: …?id=[project]/app/page.js [app-rsc] (ecmascript)?3).
  function parse(frame) {
    const t = String(frame || '').trim().replace(/^at\s+/, '');
    const open = t.endsWith(')') ? t.indexOf(' (') : -1;
    const where = open >= 0 ? t.slice(open + 2, -1) : t;
    const m = /^((?:about:\/\/React\/[^/]+\/)?(?:file|https?|webpack-internal):\/\/.+):(\d+):(\d+)$/.exec(where);
    if (!m) return null;
    const server = /^about:\/\/React\//.test(m[1]);
    return { raw: m[1], url: m[1].replace(/^about:\/\/React\/[^/]+\//, ''), line: +m[2], col: +m[3], server, method: open >= 0 ? t.slice(0, open) : '' };
  }

  // Next.js resolves its own frames (what its error overlay uses): the only way for a server
  // component after a hot update, whose code lives in the server's memory. Null when this isn't Next.js.
  async function viaNext(list, server, page) {
    if (!devServer || !list.length) return null;
    const frames = list.map((f) => {
      const file = f.url.startsWith('http') ? devServer + new URL(f.url).pathname + new URL(f.url).search : f.raw; // a server frame as React wrote it (about://React/Server/…)
      return { file, methodName: f.method || '<unknown>', arguments: [], line1: f.line, column1: f.col, lineNumber: f.line, column: f.col };
    });
    try {
      const res = await fetch(`${devServer}/__nextjs_original-stack-frames`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ frames, isServer: server, isEdgeServer: false, isAppDirectory: !list.some((f) => f.url.includes('(pages-dir-')) }),
      });
      if (!res.ok) return null;
      const out = await res.json();
      return list.map((_, i) => {
        const o = out?.[i]?.status === 'fulfilled' ? out[i].value?.originalStackFrame : null;
        const line = o?.line1 ?? o?.lineNumber, col = o?.column1 ?? o?.column;
        if (!o?.file || line == null || col == null) return null;
        const rel = inProject(o.file.startsWith('file://') || isAbsolute(o.file) ? o.file : join(root, o.file), join(root, 'x'));
        return rel && `${rel}:${line}:${col}`;
      });
    } catch {
      return null;
    }
  }

  // Our own reading of the source map next to the built code (Vite, and anything else).
  async function viaMaps(f, page) {
    let file = f.url;
    if (file.startsWith('webpack-internal:')) return null; // only the dev server has that code (Next.js resolves it)
    if (file.startsWith('file://')) {
      if (/\?id=/.test(file)) return null; // a hot-updated server module: its code isn't the file on disk
      file = fileURLToPath(file.split('?')[0]); // a server component: the server's build on disk
      if (!existsSync(file)) file = decodeURIComponent(file);
      if (relative(root, file).startsWith('..')) return null; // only the project's own build
    } else {
      if (!devServer) return null;
      const u = new URL(file);
      if (page && u.origin !== new URL(page).origin) return null; // not from this page's server
      file = devServer + u.pathname + u.search; // read it from the dev server itself
    }
    const pos = (await consumerFor(file)).originalPositionFor({ line: f.line, column: f.col - 1 });
    if (!pos.source || pos.line == null) return null;
    const rel = inProject(pos.source, file);
    return rel && `${rel}:${pos.line}:${pos.column + 1}`;
  }

  // frames: ["at Counter (http://localhost:3001/_next/static/chunks/x.js:29:215)", …]; page: the page's origin.
  async function locate(frames = [], page = '') {
    const parsed = frames.map(parse);
    const out = parsed.map(() => null);
    if (isNext ?? parsed.some((f) => f && (f.server || /\/_next\/|^webpack-internal:/.test(f.url)))) {
      for (const server of [true, false]) {
        const idx = parsed.map((f, i) => (f && f.server === server ? i : -1)).filter((i) => i >= 0);
        const got = await viaNext(idx.map((i) => parsed[i]), server, page);
        if (got) { isNext = true; idx.forEach((i, k) => { out[i] = got[k]; }); }
      }
    }
    await Promise.all(parsed.map(async (f, i) => {
      if (!f || out[i]) return;
      try { out[i] = await viaMaps(f, page); } catch { out[i] = null; }
    }));
    return out;
  }

  return { locate };
}
