# Spike: Edit Mode on any React dev server (2026-11-28)

Throwaway code from the spike; the findings and the plan are in ROADMAP.md › "Any React dev server". Not used by Edit Mode.

- `bulk.mjs`: finds each element's original `file:line:col` from React itself (`fiber._debugStack`, the first frame after React's own) plus the bundle's source map (inline, Vite; or a `.map` file beside the chunk, Next.js; server components point at the server chunk on disk, `about://React/Server/file:///…`). Compares the result with the Vite plugin's `data-src`.
- `proxy.mjs`: a dependency-free proxy in front of a dev server. It adds one script as the first thing in `<head>`, serves `/@edit-mode/*` itself, and pipes everything else (including the hot-reload websocket) through.
- `probe.js`: the script it adds. It runs before the app, wraps `WebSocket`, and while `window.__emHold` is true holds the dev server's hot-reload messages; setting it to false replays them in order.
