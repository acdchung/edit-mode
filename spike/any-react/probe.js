// Spike: runs before the app. Holds the dev server's hot-reload messages while
// window.__emHold is true, then delivers them in order when it's turned off.
(() => {
  window.__emProbe = { loadedBeforeApp: !document.querySelector('script[src*="_next"], script[src*="/@vite"], script[type="module"][src]'), sockets: [], held: 0, delivered: 0 };
  const Native = window.WebSocket;
  const isHmr = (url, protocols) => /webpack-hmr|turbopack-hmr|_next|__vite|vite-hmr/.test(String(url)) || [].concat(protocols || []).some((p) => /vite-hmr|vite-ping/.test(p));
  const queues = [];
  class Held extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      if (!isHmr(url, protocols)) return;
      window.__emProbe.sockets.push(String(url));
      const queue = [];
      queues.push([this, queue]);
      // Added first, so it runs before the app's own listeners (and onmessage).
      super.addEventListener('message', (e) => {
        if (e.__emReplay || !window.__emHold) return;
        e.stopImmediatePropagation();
        queue.push(e.data);
        (window.__emProbe.log ||= []).push(String(e.data).slice(0, 120));
        window.__emProbe.held++;
      });
    }
  }
  window.WebSocket = Held;
  let hold = false;
  Object.defineProperty(window, '__emHold', {
    get: () => hold,
    set: (v) => {
      hold = !!v;
      (window.__emProbe.log ||= []).push('hold ' + hold + ' queues ' + queues.map(([w, q]) => w.readyState + ':' + q.length).join(','));
      if (hold) return;
      for (const [ws, queue] of queues) {
        for (const data of queue.splice(0)) {
          const e = new MessageEvent('message', { data });
          e.__emReplay = true;
          ws.dispatchEvent(e);
          window.__emProbe.delivered++;
          (window.__emProbe.log ||= []).push('replayed');
        }
      }
    },
  });
})();
