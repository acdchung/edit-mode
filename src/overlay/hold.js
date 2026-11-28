// Without the Vite plugin (the helper, proxy.js): hold hot reloads while editing,
// so saving a file can't wipe in-progress edits. A plain script the helper adds
// as the first thing in <head>, so it wraps WebSocket before the dev server's
// hot-reload client connects. While Edit Mode is on, that socket's messages are
// held; when it turns off and something was held, the page reloads once (as the
// Vite plugin does). main.js calls window.__editModeHold(on).
(() => {
  if (window.__editModeHold) return;
  let hold = false;
  let held = 0;
  const HANDSHAKE_MS = 2500;
  try { hold = sessionStorage.getItem('edit-mode:on') === '1'; } catch {}
  const Native = window.WebSocket;
  // Vite: protocol vite-hmr; Next.js: /_next/…hmr; webpack-dev-server: /ws or /sockjs-node.
  // Only sockets to the page's own server (the app's own websockets pass untouched).
  const isHmr = (url, protocols) => {
    if (/vite-hmr/.test([].concat(protocols || []).join())) return true;
    try { const u = new URL(url, location.href); return u.host === location.host && /\/_next\/|hmr|^\/ws\/?$|sockjs-node|__vite|__webpack/.test(u.pathname); } catch { return false; }
  };
  class Held extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      if (!isHmr(url, protocols)) return;
      // Added first, so it runs before the dev server's own listeners (and onmessage).
      // A connection's first moments are its handshake (Next.js waits for it before the
      // page starts): those always pass; only what comes after is held.
      let opened = Infinity;
      super.addEventListener('open', () => { opened = Date.now(); });
      super.addEventListener('message', (e) => {
        if (!hold || Date.now() - opened < HANDSHAKE_MS) return;
        e.stopImmediatePropagation();
        held++;
      });
    }
  }
  window.WebSocket = Held;
  window.__editModeHold = (on) => {
    hold = !!on;
    if (!hold && held) { held = 0; location.reload(); }
  };
})();
