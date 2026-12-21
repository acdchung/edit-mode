# Edit Mode

**Design on your real, running product the way you would in Figma, and let Claude Code turn what you changed into code.**

![Edit Mode on the Payloom Console](docs/hero.png)

Designers work in Figma, but people use the product, which is code. Every handoff loses something: a spacing value, a font weight, a layout that comes back almost right. Edit Mode removes the handoff. Turn it on in the browser and your running React app becomes a Figma-style canvas: Layers, auto layout, constraints and the same shortcuts. What you select is the real screen, with real data.

- **Tweak the live page.** Change padding, size, colour or text right where they are.
- **Rework on the canvas.** Duplicate the page onto a canvas beside it. Every piece of the copy remembers the line of code it came from, so you can restructure freely and still get exact edits back.
- **Design something new.** Frames, auto layout and text, with real components pasted in from the page.
- **Push.** Edit Mode compares your design with the code, lists exactly what changed, and has Claude Code rewrite your source with your project's own components and tokens. **Undo** puts the files back.

It works on React apps, Next.js and Vite included. It runs only in development; nothing ships in your production build.

**[Use it on your own project](#use-it-on-your-own-project)** · [Try the demo](#try-the-demo) · [Full guide](docs/GUIDE.md)

## Try the demo

You need [Node.js](https://nodejs.org) 18 or newer. Push also needs [Claude Code](https://claude.com/claude-code) installed and logged in; everything else works without it.

```sh
git clone https://github.com/acdchung/edit-mode.git
cd edit-mode
npm install               # Edit Mode itself
cd console-app
npm install               # the demo app
npm run dev
```

Open http://localhost:5291 and press **⌥E** (Option-E). Then try this:

1. Click a name in the people table, choose **All like this** in the panel and change **H**.
2. Click the small copy icon beside the page's top-right corner (**Duplicate page**). Move or restyle something on the copy.
3. Press **Push** to see the list of changes. **Proceed** runs Claude Code on the demo app's files, and **Undo** in the pill restores them.

The repo has three example apps, all fictional: `console-app/` (a payroll review screen, the main demo), `demo-app/` (a landing page) and `sample-app/` (a small test bed).

## Use it on your own project

You need a React 18 or 19 app on Next.js or Vite, running its development server.

**With Claude Code (recommended):** install the plugin once (inside Claude Code), then run `/edit-mode` in any project. It starts your app if needed and gives you an address to open; press **⌥E** there.

```
/plugin marketplace add acdchung/edit-mode
/plugin install edit-mode@edit-mode
```

**From a terminal:** start your dev server, then, in the project's folder, run this with its port and open the address it prints:

```sh
npx --yes github:acdchung/edit-mode#$(git ls-remote https://github.com/acdchung/edit-mode HEAD | cut -f1) 3000
```

(The `#…` part picks the newest version: without it, npx keeps reusing whichever version it downloaded first.)

Both of these run a small helper in front of your dev server, so nothing is installed into the project. Edit Mode keeps its working files in a git-ignored `.editmode/` folder.

**As a Vite plugin** (React + Vite): `npm install --save-dev github:acdchung/edit-mode`, then in `vite.config.js`:

```js
import editMode from 'edit-mode';

export default defineConfig({
  plugins: [editMode(), react()],
});
```

Add an `EDITMODE.md` with your team's conventions (see the [guide](docs/GUIDE.md)), or let the Push dialog draft one.

**Good to know**

- Push runs Claude Code in your project: it sends code to Claude and edits your files. On a company codebase, check that's allowed first.
- The helper answers only on your own computer, and changes can be requested only from the page it serves.
- Tested in Chrome on a Mac, with plain CSS and CSS Modules. Not tested yet: Tailwind, monorepos, HTTPS dev servers, Safari and Firefox. Webpack setups other than Next.js aren't supported.

## How it was built

I'm Andrew Chung, a product designer. I designed and built Edit Mode on my own, with Claude Code as my engineering partner. I made the product calls; Claude wrote the code and the browser tests. The working files are here too:

- `DESIGN.md`: my design rules for the tool, with my original words kept as comments
- `ROADMAP.md`: the plan, what was decided and why, and what each real Push taught us
- `CLAUDE.md`: the notes each Claude Code session starts from (architecture, testing rules, gotchas)
- `tests/`: the browser tests (Playwright), including pixel comparisons and replays of real Pushes

## The basics

| Key | What it does |
| --- | --- |
| ⌥E | Edit mode on/off |
| Click / double-click | Select a layer / go one level deeper (or edit text) |
| F / R / O / T | Frame, Rectangle, Ellipse, Text |
| ⇧A | Auto layout |
| ⇧1 | Fit the page and the canvas |
| ⌘Z / ⌘⇧Z | Undo / redo |
| ⌘↵ | Push |

The [full guide](docs/GUIDE.md) covers every shortcut, the panel, the canvas, Push, `EDITMODE.md` and how the code is laid out.

## License

[MIT](LICENSE). Edit Mode includes the [Geist](src/overlay/fonts/Geist-OFL.txt) font (SIL Open Font License) and icons from [Lucide](src/overlay/Lucide-LICENSE.txt) (ISC, with parts from Feather under MIT).
