// The helper: Edit Mode in front of any dev server (Next.js, Vite, anything React),
// with nothing added to the project. It serves the app through a second port:
// every request goes to the dev server unchanged, except that HTML pages get
// Edit Mode added as the first thing in <head>, and /@edit-mode/* is answered
// here (server.js: the overlay, Push, Undo, the canvas…). Hot reload's
// websocket is piped straight through; the page holds it while editing (hold.js).
// Elements are labelled with their source from React itself (overlay/labels.js
// asks locate.js).

import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { BASE, createRoutes } from './server.js';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function startProxy({ target, port, root, publicDir = join(root, 'public'), claudePath, log = console.log }) {
  const dev = new URL(target); // the dev server, e.g. http://localhost:3000
  const routes = createRoutes({ root, publicDir, claudePath, log, devServer: dev.origin });
  const config = JSON.stringify({ root, proxy: true }).replace(/</g, '\\u003c');
  const TAGS = `<script>window.__EDIT_MODE__=${config}</script><script src="${BASE}/hold.js"></script><script type="module" src="${BASE}/main.js"></script>`;

  const server = http.createServer(async (req, res) => {
    // Only this computer, by its own name (a website can point its own name at 127.0.0.1).
    if (!LOCAL.test(req.headers.host || '')) { res.writeHead(403); return res.end('Open Edit Mode at localhost.'); }
    if (req.url.startsWith(`${BASE}/`)) {
      try {
        if (await routes.handle(req, res, req.url.slice(BASE.length))) return;
      } catch (err) {
        res.writeHead(500); return res.end(String(err?.message || err));
      }
      res.writeHead(404); return res.end();
    }
    const headers = { ...req.headers, host: dev.host };
    delete headers['accept-encoding']; // plain bytes back, so pages can be edited
    const up = http.request({ hostname: dev.hostname, port: dev.port, method: req.method, path: req.url, headers }, (r) => {
      const h = { ...r.headers };
      if (h.location) h.location = h.location.replace(dev.origin, `http://${req.headers.host}`); // redirects stay on this port
      if (!/text\/html/.test(h['content-type'] || '') || req.method === 'HEAD') { res.writeHead(r.statusCode, h); return r.pipe(res); }
      // A page: Edit Mode first in <head> (before the app's scripts), the rest streamed as it comes.
      delete h['content-length']; delete h['content-encoding']; delete h.etag;
      res.writeHead(r.statusCode, h);
      let done = false, buf = '';
      r.setEncoding('utf8');
      r.on('data', (chunk) => {
        if (done) return res.write(chunk);
        buf += chunk;
        const m = /<head(\s[^>]*)?>/i.exec(buf);
        if (m) { res.write(buf.slice(0, m.index + m[0].length) + TAGS + buf.slice(m.index + m[0].length)); done = true; buf = ''; }
        else if (buf.length > 200_000) { res.write(buf); done = true; buf = ''; } // no <head>: leave it alone
      });
      r.on('end', () => { if (buf) res.write(buf); res.end(); });
      r.on('error', () => res.destroy());
    });
    up.on('error', (err) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`Edit Mode couldn't reach your dev server at ${dev.origin} (${err.code || err.message}). Is it running?`);
    });
    req.pipe(up);
  });

  // Websockets (hot reload): a raw pipe to the dev server, Host rewritten.
  server.on('upgrade', (req, socket, head) => {
    if (!LOCAL.test(req.headers.host || '')) return socket.destroy();
    const up = net.connect(+dev.port || 80, dev.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${/^host$/i.test(req.rawHeaders[i]) ? dev.host : req.rawHeaders[i + 1]}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, 'localhost', () => resolve(server));
  });
}
