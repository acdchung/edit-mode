// Spike: a proxy in front of any dev server that adds one script to every HTML page,
// serves its own /@edit-mode/* files, and passes everything else through untouched
// (including the hot-reload websocket). No dependencies.
// node proxy.mjs <target port> <listen port>
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';

const [target, listen] = process.argv.slice(2).map(Number);
const probe = fs.readFileSync(new URL('./probe.js', import.meta.url), 'utf8');
const TAG = '<script src="/@edit-mode/probe.js"></script>';

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/@edit-mode/probe.js')) {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(new URL('./probe.js', import.meta.url), 'utf8'));
  }
  const headers = { ...req.headers, host: `localhost:${target}` };
  delete headers['accept-encoding']; // plain bytes back, so HTML can be edited
  const up = http.request({ host: 'localhost', port: target, method: req.method, path: req.url, headers }, (r) => {
    const html = /text\/html/.test(r.headers['content-type'] || '');
    if (!html) { res.writeHead(r.statusCode, r.headers); return r.pipe(res); }
    // HTML: add the script as the first thing in <head>, so it runs before the app.
    const h = { ...r.headers }; delete h['content-length']; delete h['content-encoding'];
    res.writeHead(r.statusCode, h);
    let injected = false, buf = '';
    r.setEncoding('utf8');
    r.on('data', (chunk) => {
      if (injected) return res.write(chunk);
      buf += chunk;
      const m = /<head[^>]*>/i.exec(buf);
      if (m) { res.write(buf.slice(0, m.index + m[0].length) + TAG + buf.slice(m.index + m[0].length)); injected = true; buf = ''; }
      else if (buf.length > 65536) { res.write(buf); injected = true; buf = ''; } // no <head>: leave it alone
    });
    r.on('end', () => { if (buf) res.write(buf); res.end(); });
  });
  up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
});

// Websockets (hot reload): a raw pipe to the dev server.
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(target, 'localhost', () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${/^host$/i.test(req.rawHeaders[i]) ? `localhost:${target}` : req.rawHeaders[i + 1]}`);
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head?.length) up.write(head);
    up.pipe(socket); socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

server.listen(listen, () => console.log(`proxy :${listen} → :${target}`));
