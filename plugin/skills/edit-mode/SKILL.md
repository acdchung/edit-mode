---
name: edit-mode
description: Open the user's running React app (Next.js, Vite or any React dev server) with Edit Mode, a Figma-style visual editor whose Push turns their edits into code. Use when the user runs /edit-mode, or asks to open, start or use Edit Mode on their app or project.
---

# Open this project in Edit Mode

Edit Mode is a visual editor that runs on top of the app's own dev server. It adds nothing to the project: a small helper serves the app on a second port with Edit Mode added. The user edits there, and **Push** runs Claude Code in the project to write the changes into the code (with Undo).

Do these steps, then tell the user the result in a few plain sentences. The user may be a designer: explain without jargon.

## 1. Check it's a React app

Find the app's folder: the one with a `package.json` that lists `react` (in a monorepo, ask which app if there are several). If there's no React app, stop and say Edit Mode works on React apps (Next.js, Vite, and other React setups).

Run everything below from that folder.

## 2. Find the dev server (start it if it isn't running)

- Look for one already running: check the ports from the project's `dev` script (`next dev -p 4000`, `vite --port 5174`), then the defaults, 3000 (Next.js) and 5173 (Vite), e.g. `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000`.
- If none answers, start it in the background with the project's own script (`npm run dev`, or `pnpm dev` / `yarn dev` / `bun dev` if the project uses that package manager), wait until its log says it's ready, and note the port it prints.
- It must be a **development** server (`next dev`, `vite`): a production build (`next start`, `vite preview`) has none of the information Edit Mode needs.

## 3. Start Edit Mode in front of it

First get the newest commit of Edit Mode, so the user runs the latest version (npx keeps reusing a GitHub package it downloaded before, however old, unless the command names the commit):

```sh
git ls-remote https://github.com/acdchung/edit-mode HEAD
```

It prints the commit id, then `HEAD`. Then, in the app's folder, in the background (it keeps running), with that id:

```sh
npx --yes github:acdchung/edit-mode#<commit id> <dev server port>
```

If `git ls-remote` fails (offline, no git), run it without `#<commit id>` and tell the user it may be an older version they downloaded before.

The first run of a new version downloads it (a few seconds). Its output says where to open, e.g. `Edit Mode is ready: open http://localhost:3001`. Pass `--port <n>` to choose that port.

If Edit Mode is already running for this project, check it's the newest: the process's folder (`ps`, the `edit-mode` path under `~/.npm/_npx/<hash>/`) has a `package-lock.json` whose `resolved` for `edit-mode` ends in its commit id. If that isn't the commit `git ls-remote` printed, stop that helper (by its process id) and start the newest one as above.

If the user's project already has the Edit Mode Vite plugin in its `vite.config`, don't start the helper: their dev server already has Edit Mode; just point them at it.

## 4. Tell the user how to use it

- Open the address it printed (offer to open it in their browser). Their app looks and works as usual there.
- Press **⌥E** (Option-E) to turn Edit Mode on. Click to select, double-click to go deeper, change things in the panel on the right, drag to move. The small copy icon beside the page makes a copy on the canvas to rework freely.
- **Push** lists every change; **Proceed** has Claude Code apply them to the code, then the page reloads with the real code. **Undo** in the bottom pill puts the files back.
- While Edit Mode is on, code changes wait (so they can't wipe edits in progress) and arrive when it's turned off.
- Edit Mode keeps its working files in `.editmode/` in the project, which ignores itself in git. A team can add an `EDITMODE.md` with its code conventions; the Push dialog can draft one.

To stop it, stop the background `npx` process (and the dev server, if you started it).

## If something goes wrong

- **Push lists changes without a file:** it may be a production build, React 17 or older, or a webpack setup other than Next.js (not supported yet). Check `react` in `package.json` and that the dev server is the development one.
- **The page at Edit Mode's address is blank or errors:** open the dev server's own address to see if the app itself works; Edit Mode's address only passes it through.
- **Push says Claude can't be found:** Push runs the `claude` command; set `EDIT_MODE_CLAUDE` to its path, or pass `--claude <path>` to the helper.
