# Motion tokens

Every duration, easing and spring in Edit Mode's own UI. The rules behind them are in `DESIGN.md` › Motion; this is the list of values. When a value changes in the code, change it here too. Values are in `src/overlay/styles.js` unless another file is named.

## Easings

| Name | Value | Used for |
| --- | --- | --- |
| `--ease` | `cubic-bezier(0.23, 1, 0.32, 1)` | Anything that moves, scales or opens |
| `ease` | CSS keyword | Color changes |
| `linear` | CSS keyword | The spinner only |

## Springs

None.

## Durations

| Duration | Easing | What |
| --- | --- | --- |
| 120ms | `--ease` | Menus and popovers opening (`grow`: fade in, scale from .97) |
| 120ms | `--ease` | Layers caret turning; color swatch growing to 1.1 on hover (mouse only) |
| 120ms | `ease` | Color changes on buttons, fields and icons |
| 160ms | `--ease` | Press feedback: scale to .97, or .95 for small icon buttons |
| 160ms | `--ease` | The Edit switch's knob sliding |
| 160ms | `ease` | The Edit switch's track color (on the knob, `--ease`) |
| 180ms | `--ease` | Dialogs and toasts appearing (`rise`: fade in, up 6px, scale from .98) |
| 180ms | `--ease` | The pill: contents fading in (`fade`), and its width changing (`morph` in `main.js`; inline width cleared at 200ms) |
| 800ms | `linear` | One turn of the spinner, repeating |

## Instant on purpose

Panels, the toolbar, Layers, selection, hover outlines, drag feedback, and everything opened from the keyboard.

## How long toasts stay

Set per message by `toast()` in `main.js`: 9s by default; 1.8s, 2.5s, 3s, 3.5s or 15s for particular messages; some stay until dismissed.

## Reduced motion

- **Turned off:** dialogs, toasts, menus, the pill's fade and width, the switch, the Layers caret, swatch transitions.
- **Not turned off:** press feedback (scale), color changes, the spinner.
