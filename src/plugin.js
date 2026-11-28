// Edit Mode — Vite plugin (dev server only; does nothing in `vite build`).
//
//   import editMode from 'edit-mode';
//   export default defineConfig({ plugins: [editMode(), react()] });
//
// It does three things:
//   1. Tags host JSX elements with data-src="file:line:col" (see tag-source.js).
//   2. Injects the overlay (src/overlay/*) into index.html.
//   3. Pauses hot reload while edit mode is on, so saving a file can't wipe
//      in-progress edits. Updates that arrive meanwhile are applied (as one
//      page reload) when edit mode is turned off.
//   4. Push: hands the edits to Claude Code (see runner.js), and Undo.
//   5. Stores images you drop, paste or pick in .editmode/assets/ and serves them.
//
// Options: { claudePath } to point at a specific `claude` binary (or set EDIT_MODE_CLAUDE).

import { relative } from 'node:path';
import { tagSource } from './tag-source.js';
import { BASE, createRoutes } from './server.js';

export default function editMode(options = {}) {
  const include = options.include ?? /\.[jt]sx$|\.js$/;
  let root = process.cwd();
  let publicDir;
  let server;
  let routes;
  const pending = new Set();

  const frozen = () => !!routes?.frozen();

  return {
    name: 'edit-mode',
    apply: 'serve', // dev only
    enforce: 'pre', // run on the original source, before JSX is compiled away

    config() {
      // Handoff files in .editmode/ shouldn't trigger reloads.
      return { server: { watch: { ignored: ['**/.editmode/**'] } } };
    },

    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir || undefined; // false when the project turned it off: then <root>/public
    },

    configureServer(s) {
      server = s;
      routes = createRoutes({
        root, publicDir, claudePath: options.claudePath, log,
        onUnfreeze: () => {
          if (!pending.size) return;
          log(`edit mode off, applying ${pending.size} paused update(s)`);
          pending.clear();
          hot().send({ type: 'full-reload', path: '*' });
        },
      });
      server.middlewares.use(BASE, (req, res, next) => routes.handle(req, res).then((done) => done || next(), next));
    },

    handleHotUpdate({ file }) {
      if (frozen()) {
        if (!pending.has(file)) log(`paused hot reload while editing: ${relative(root, file)}`);
        pending.add(file);
        return []; // swallow the update
      }
      pending.clear();
    },

    transform(code, id) {
      const file = id.split('?')[0];
      if (file.includes('/node_modules/') || !include.test(file)) return null;
      return tagSource(code, relative(root, file), file);
    },

    transformIndexHtml() {
      return [
        {
          tag: 'script',
          children: `window.__EDIT_MODE__ = ${JSON.stringify({ root })};`,
          injectTo: 'head',
        },
        { tag: 'script', attrs: { type: 'module', src: `${BASE}/main.js` }, injectTo: 'body' },
      ];
    },
  };

  function hot() {
    return server.environments?.client?.hot ?? server.ws;
  }
  function log(msg) {
    server.config.logger.info(`[edit-mode] ${msg}`, { timestamp: true });
  }
}
