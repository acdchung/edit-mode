#!/usr/bin/env node
// edit-mode: open any React app's dev server with Edit Mode added.
//
//   npx edit-mode             finds your dev server (port 3000 or 5173) and serves it on the next free port
//   npx edit-mode 3000        your dev server's port (or a URL: http://localhost:3000)
//   npx edit-mode 3000 --port 4000 --root ./web
//
// Run it in your project's folder (or pass --root): Push edits the files there.
import net from 'node:net';
import { resolve } from 'node:path';
import { startProxy } from '../src/proxy.js';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: edit-mode [dev server port or URL] [--port <port>] [--root <project folder>]');
  process.exit(0);
}
const root = resolve(flag('root') || process.cwd());
const wantPort = flag('port');
const claudePath = flag('claude');
const given = args[0];

const reachable = (url) => fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
const free = (p) => new Promise((ok) => { const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(p, 'localhost'); });

let target;
if (given) target = /^\d+$/.test(given) ? `http://localhost:${given}` : given;
else {
  for (const p of [3000, 5173, 5174, 8080, 4200, 3001]) if (await reachable(`http://localhost:${p}`)) { target = `http://localhost:${p}`; break; }
  if (!target) {
    console.error("Couldn't find your dev server on 3000 or 5173. Start it (npm run dev), then run: npx edit-mode <its port>");
    process.exit(1);
  }
}
if (!(await reachable(target))) console.warn(`Note: nothing answers at ${target} yet. Start your dev server; Edit Mode will pass pages through once it's up.`);

let port = wantPort ? +wantPort : +new URL(target).port + 1;
if (!wantPort) while (!(await free(port))) port++;

const stamp = () => new Date().toLocaleTimeString();
await startProxy({ target, port, root, claudePath, log: (m) => console.log(`${stamp()} [edit-mode] ${m}`) });
console.log(`\n  Edit Mode is ready: open http://localhost:${port}\n  (your app from ${target}, with Edit Mode added; press ⌥E on the page)\n  Project: ${root}\n`);
