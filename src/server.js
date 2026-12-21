// Edit Mode's own routes under /@edit-mode/, shared by the Vite plugin (plugin.js)
// and the standalone helper that works in front of any dev server (proxy.js):
// the overlay's files, Push / Undo (runner.js), the canvas, variables, images,
// and, for the helper, `locate` (where an element comes from, see locate.js).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRunner } from './runner.js';
import { createLocator } from './locate.js';

export const BASE = '/@edit-mode';
const overlayDir = fileURLToPath(new URL('./overlay/', import.meta.url));

// The overlay pings every 2s while edit mode is on. The window is long so that
// Chrome's timer throttling in background tabs doesn't unfreeze it by accident.
const FREEZE_WINDOW_MS = 75_000;

// { root, publicDir, claudePath, log, onUnfreeze, devServer }
//   onUnfreeze(): edit mode went off (the plugin applies paused updates then)
//   devServer: the dev server's origin (the helper), so `locate` can read its files
export function createRoutes({ root, publicDir, claudePath, log, onUnfreeze = () => {}, devServer }) {
  const runner = createRunner({ root, publicDir, claudePath, log });
  const locator = createLocator({ root, devServer });
  let lastPing = 0;
  const frozen = () => runner.isRunning() || Date.now() - lastPing < FREEZE_WINDOW_MS;

  // `url` is the part after /@edit-mode. Returns false when it isn't ours.
  async function handle(req, res, url = req.url) {
    const name = url.split('?')[0].replace(/^\//, '');
    const send = (code, body) => {
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
      return true;
    };

    // Push edits files: only the page itself may ask (another website could otherwise post here).
    const from = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if (req.method !== 'GET' && req.method !== 'HEAD'
      && ((from && !sameHost(from, req.headers.host)) || site === 'cross-site' || site === 'same-site')) {
      return send(403, { error: 'Not from this page.' });
    }

    try {
      if (name === 'freeze' && req.method === 'POST') {
        const body = await readBody(req);
        if (body === 'on') lastPing = Date.now();
        else if (!runner.isRunning()) { lastPing = 0; onUnfreeze(); }
        return send(200, { ok: true });
      }
      if (name === 'status') return send(200, runner.status());
      if (name === 'push' && req.method === 'POST') {
        lastPing = Date.now(); // stay frozen until the page reloads
        return send(200, runner.push(JSON.parse(await readBody(req))));
      }
      if (name === 'cancel' && req.method === 'POST') return send(200, runner.cancel());
      if (name === 'undo' && req.method === 'POST') return send(200, runner.undo());
      if (name === 'draft-conventions' && req.method === 'POST') return send(200, runner.draftConventions());
      if (name === 'variables' && req.method === 'GET') return send(200, runner.readVars());
      if (name === 'variables' && req.method === 'PUT') return send(200, runner.writeVars(JSON.parse(await readBody(req))));
      if (name === 'canvas' && req.method === 'GET') return send(200, runner.readCanvas());
      if (name === 'canvas' && req.method === 'PUT') return send(200, runner.writeCanvas(JSON.parse(await readBody(req))));
      if (name === 'locate' && req.method === 'POST') {
        const { frames, page } = JSON.parse(await readBody(req));
        return send(200, { sources: await locator.locate(frames, page) });
      }
      if (name === 'assets' && req.method === 'POST') {
        const file = new URL(url, 'http://x').searchParams.get('name') || '';
        return send(200, runner.saveAsset(file, await readBytes(req)));
      }
      if (name.startsWith('assets/') && req.method === 'GET') {
        const asset = runner.readAsset(name.slice(7));
        if (!asset) return false;
        res.setHeader('Content-Type', asset.type);
        res.setHeader('Cache-Control', 'max-age=31536000, immutable'); // named by content
        res.end(asset.bytes);
        return true;
      }
    } catch (err) {
      return send(400, { error: err.message });
    }

    if (name === 'fonts/Geist-Variable.woff2') {
      // The overlay's own UI font (SIL OFL, see overlay/fonts/Geist-OFL.txt), bundled so it works offline.
      try {
        res.setHeader('Content-Type', 'font/woff2');
        res.setHeader('Cache-Control', 'max-age=86400');
        res.end(readFileSync(overlayDir + name));
        return true;
      } catch { return false; }
    }
    if (!/^[a-z-]+\.js$/.test(name)) return false;
    try {
      // Read on every request so overlay edits show up on refresh.
      const code = readFileSync(overlayDir + name, 'utf8');
      res.setHeader('Content-Type', 'text/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.end(code);
      return true;
    } catch {
      return false;
    }
  }

  return { handle, frozen, runner };
}

function sameHost(origin, host) {
  try { return new URL(origin).host === host; } catch { return false; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function readBytes(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
