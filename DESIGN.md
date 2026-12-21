# Edit Mode: design rules

The user's taste, written down so it isn't re-corrected. These rules cover Edit Mode's own UI (the overlay in `src/overlay/`), not the apps it edits. Tokens live in `src/overlay/styles.js` (`:host`).

## Surfaces

- **Minimal, "high-class tech" dark UI.** Panels and bars use `.glassy`: `--glass` background, blur, `--lift` shadow and a `--hair` border.
- **Figma is the reference for every interaction and every visual convention.** Where a live web page can't work like Figma, pick the closest natural behavior and say so.
- **Panels stay where they are.** The properties panel, Layers, the toolbar and the pill never move on their own, not even when they cover the selection. You pan or zoom the canvas to see what's underneath.
  Why: a panel that jumps sides breaks muscle memory; the canvas is what moves, as in Figma.
  <!-- 2026-11-19: "one thing i want to change is any of the panels auto relocating to the other side of the screen ... since i can zoom out, the overlay should stay static (perhaps we add a grabber so users can place them wherever they want, but let's not auto move them)" -->
  Checked by `tests/brutal2.mjs` › "the panel stays put".
- **The Layers panel's width is yours:** drag its right edge (200–520px), remembered per browser. Deep trees need the room.
  <!-- 2026-11-20: "a resizable layers panel would be ideal, if i could drag it horizontally to resize" -->

## Typography

- **Geist (`--sans`) everywhere, at +0.01em letter spacing, including the panel header.** No mono/code font anywhere in the UI.
  - Geist is bundled (`src/overlay/fonts/Geist-Variable.woff2`, SIL OFL), served by the plugin at `/@edit-mode/fonts/` and loaded in `main.js` under the private name "Edit Mode Geist" so it can't clash with the app's own fonts (`fonts.js` ignores it when listing the project's fonts).
  - Inputs and buttons inherit the spacing explicitly (browsers reset it on controls).

  Why: SF Pro made the tool read like a generic Mac/AI app, and the code font in the header made it look like a developer inspector; Geist was picked over Inter and SF Pro in a side-by-side of the real panel, with the spacing opened up a touch.
  <!-- 2026-11-25: "I feel like the font is throwing me off and making this tool feel AI and not premium" → "I like Geist best, but the letter spacing is a tinyyyyy bit tight" → picked +0.01em over 0/+0.02/+0.03; header: "i want to switch the top font off of the code/dev type look, but no friendly name needed" -->
- **Icons are Lucide only**, generated into `icons.js`. Never draw custom SVGs or pull in another icon set.

## Spacing & layout

- **The properties panel stays dense:**
  - 252px wide (`.side`) with 28px fields (`.field`, `.dd`)
  - 8px between rows (`.row`, `.crow`); 10px between a section header and its content (`.sh`)
  - **Grouped rhythm** (2026-11-25): a group inside a section (Auto layout, Padding, Margin, Clip content) starts 16px below the rows before it, so groups read apart while rows within a group stay 8px; a label above a row (`.sb > .cap`, e.g. Canvas › Background) gets 6px below it, like `.sub`; sections have 16px above their header, empty sections (Fill/Stroke/Effects with nothing added) are 40px tall; the panel header has 14px/12px padding
  - 4px between controls inside a row, never less
  - row actions (eye, ×) always visible, in fixed 24×28 slots (`.crow > .icon`)
  - fix crowding with rhythm and alignment, never by widening the panel, making fields taller or hiding actions until hover

  Why: it's a tool used all day, like Figma; having everything visible on screen beats breathing room.
  <!-- 2026-11-19: "the spacing in the adjustments especially in the 'fill' section is really tight" → picked "Tight" over "Grouped"/"Airy" in a /prototype round: "I think tight is fine"; why confirmed: "rule 2 is fine" -->
  <!-- 2026-11-25: after the Geist switch, "we need spacing pass. especially for [the Canvas panel], this is way too tight" → picked "Grouped" over "Current"/"Airy" in a side-by-side of the real panel (fields, row gaps and width unchanged) -->
  Checked by `tests/polish1.mjs` › "panel density".

- **Measured evenness (the polish audit, 2026-12-20).** Every control has the same space at both ends and its content on one centre line, measured at 2× (text by its box, like Figma; icons by what's drawn). Checked across the whole UI by `tests/polish.mjs`; a 1px difference fails, under 1.5px between a glyph and text is only noted.
  - Spacing is on a 2px scale: 2, 4, 6 … 16, then 20 and 24. No 1/3/5/7/9px nudges.
  - Icons at the right ends of rows form one column: 24px slots in the panel, 22px slots in Layers (the header's icon too).
  - Inside a field, a leading label (icon or letter) starts 6px in and a trailing chevron ends 7px from the end, the same in every field and dropdown.
  - Menu rows are 28px everywhere (zoom, right-click, every dropdown); a shortcut chip sits on its label's centre line.
  - A tooltip only appears when the text is cut off; it never repeats what's on screen (`titleWhenCut` in util.js).
  <!-- 2026-12-20: "The Edit pill had 14px on one end and 17px on the other, and I want that level of sloppiness gone everywhere. Measure, don't eyeball" -->

## Interaction

- **Every element an action will affect is drawn with the exact selection frame:**
  - a solid 1px `--accent` border, 8 handles and the size label
  - this covers multi-selection, "All like this" instances, and the group bounding frame around a multi-selection (roadmap item 3), which uses the same style as the per-element frames
  - never a dashed, dimmed or handle-less variant

  Why: it should look the same as if each element had been selected by hand, so it's clear what's selected.
  <!-- 2026-11-18: "change the dashed outline to look the same as the original selected element"; 2026-11-19: "add the handles like the main selected element has too? so it look like how it would if you manually selected all three"; group frame confirmed: "rule 1 yes" -->
  Checked by `tests/polish1.mjs` › "same frame as the selection" (All like this and Shift-selection).

- **Fields that change together read as one linked pair.** With constrain proportions on, W and H get a `--accent` outline at 45% opacity, joined by an 8px accent line across the gap (`.row.linked`).
  Why: the link should be visible where you type, not only on the button.
  <!-- 2026-11-19: "it would also be nice when you lock the ratio for the W and H input field to be visually connected somehow" -->

- **No explanatory text in the panel.** When an option doesn't apply, grey it out in its menu with a one-line reason (`listPop`'s third item). Don't add notes, banners or help text to the panel itself.
  Why: the panel is dense on purpose; the reason only matters at the moment you try the option.
  <!-- 2026-11-20: "idk if we even need these plain language notes ... It takes up a lot of space and adds a lot of text is my concern" -->

- **Click and move come first.** Nothing drawn over an element may get in the way of selecting and dragging it. Padding and gap are grabbed only by their small purple bar, never by the whole band, and an element that's small on screen (under 96 × 40px) has no bars. Under 40px either way, the resize handles look the same but grab only outside the edge.
  Why: moving is what you do most, and spacing can always be changed in the panel.
  <!-- 2026-11-30: "when i hover over a small element like this button, i cannot click it to move it around. It keeps thinking i'm trying to change the padding or margin -- need to prioritize click and move, adjustments can always happen in the overlay bar" -->
  Checked by `tests/smallmove.mjs`.

- **Spacing fields (gap, padding, margin) are plain number inputs, with no preset lists.**
  <!-- 2026-11-19: "Let's remove the default options in spacing, just leave it as an input field" -->
  The one exception is the Gap field's menu, which holds a single choice, **Auto** (Figma's auto spacing), because a mode can't be typed as a number.
  <!-- 2026-11-20: "when we took away the defaut spacing options we took away the auto spacing. need to bring that back." -->

- **The canvas is freeform.** Nothing snaps or stacks on its own: new frames have no auto layout, and things stay where they're drawn or dropped. Structure appears only when the designer adds it (⇧A, frames), and converting never moves anything.
  Why: the designer builds structure as they go, like in Figma.
  <!-- 2026-11-20: "on the 2nd canvas, I dont want things to auto snap into place/alignment. I want things to stay freeform and then I build the structure as i go with autolayout and frames" -->

## Motion

From the `/emil-design-eng` review, accepted 2026-11-19 ("write all").

- **Anything used constantly appears instantly:** panels, the toolbar (⌥E), Layers (⌥1), selection, hover, drag feedback, and anything opened from the keyboard.
- **Only occasional UI animates:** dialogs, toasts, and menus opened by a click.
- **One easing:** `--ease` (`cubic-bezier(0.23, 1, 0.32, 1)`) at 120–180ms. Never `ease-in`, never over 300ms.
- **Popovers grow from their trigger** (`transform-origin` at the trigger's corner, scale from .97).
- **Pressable controls scale to .97 on press** (.95 for small icon buttons). Menu items don't.
- **Hover effects that move things are limited to mouse pointers** (`@media (hover: hover) and (pointer: fine)`).
- **Every animation is covered by `prefers-reduced-motion`.**
