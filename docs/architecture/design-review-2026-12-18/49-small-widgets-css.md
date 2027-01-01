# Small widgets and CSS

Reviewed by reading, line by line: layer-icon, pixel-image-button (and model), switch-toggle, the Properties widget, model, follow and contribution files, preview-tabs, preview-id, preview-sequence, project-bound, project-context, project-push-client, the palette frame strip, swatch row, color format and view model, controller-art (ids and refs only), logo, file-filters, system-color-theme, and all 13 CSS files under `theia/extension/src/browser/style`. The reviewer cross-checked every `.hb-*` class against TS usage and the reverse. The verifier re-read the cited lines for findings 1 to 8 and spot-checked the rest. Nothing was run in the app, so every layout claim is traced from CSS and call sites, not seen. No measurements beyond counting (16x16 = 256 pixels). I re-opened the cited code for findings 49-1 to 49-3 at this commit and the lines are right.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 49-1 | Medium | Confirmed | `theia/extension/src/browser/style/pixel-button.css:38`, `theia/extension/src/browser/pixel-image-button.tsx:101` | With no art, the button shows its label as text inside a box fixed to 16x16 px (`overflow: hidden`, centered). Every real call site (`map-view-widget.tsx:1649`, `:1724`) uses a 16x16 frame at scale 1, so "Blue P-switch" shows as a clipped fragment. This is the state while art loads and when the ROM art cannot be read; only the tooltip carries the reason. Verifier rates it Low to Medium (error and loading state only). | Render a codicon or a first-letter chip in the fallback and keep the title and `aria-label`. Add a Playwright case with the art withheld that asserts the button is readable. | none (#321 is related, closed) |
| 49-2 | Low | Confirmed | `theia/extension/src/browser/palette-swatch-row.tsx:56`, `theia/extension/src/browser/palette-frame-strip.tsx:48` | The swatch tooltip prints `Index ${i}` with `i` the position within its row. The frame strip captions use the global number (`base + i`), 8 frames per row. Frame 8 shows caption "8" and tooltip "Index 0". Verifier: wrong text only, no data harm, so not Medium. | Let the caller supply the tooltip index the way it supplies the caption (`title?: (i) => string`, default row-local). | none |
| 49-3 | Low | Confirmed | `theia/extension/src/browser/style/map16.css:69`, `theia/extension/src/browser/map16-view-widget.tsx:985` | The two toolbar error notes carry `hb-map16-note hb-map16-error`. `.hb-map16-error` sets `padding: 0.8em 1em`, and the override rule at `map16.css:69` resets only font-style and color. The plain note at `:995` has no padding, so error states make the toolbar taller. | Add `padding: 0` to the override, or use a `hb-map16-note-error` modifier. | none |
| 49-4 | Low | Plausible | `theia/extension/src/browser/style/palette.css` (rule absent) | The gfx, music and map explorers each have `white-space: nowrap; min-width: 0` on their tree nodes (index.css:29, gfx.css:13, music.css:10) so a wrapped row cannot desync Theia's virtualized row height. The palette explorer has none, and its note rows are the longest text any explorer shows. Not observed in the app. | Add the same rule for `#hackbench\.palette-explorer`, or share one class across all four. | none |
| 49-5 | Low | Plausible | `theia/extension/src/browser/properties-widget.tsx:36`, `theia/extension/src/browser/pixel-image-button.tsx:53` | Both paint a canvas in `useEffect`. A size change resets the bitmap and the paint runs after, so one blank frame is possible. Only Properties switching between sprites of different size can hit it (button scale is constant). Not reproduced. | Use `useLayoutEffect` (already used in `gamepad-panel.tsx:53`). | none |
| 49-6 | Low | Confirmed | `theia/extension/src/browser/properties-widget.tsx:58`, `:132` | Every player tick re-decodes the current frame, rebuilds the union box and allocates a new buffer. The still case decodes on every render, so the canvas effect repaints each time. Cost is small (sprite-sized). | Cache framed buffers per `frames`, and `useMemo` the still decode. | none |
| 49-7 | Low | Confirmed | `theia/extension/src/browser/pixel-image-button.tsx:57` | The paint effect copies the picture one pixel at a time with a `subarray` each (256 allocations for 16x16), though at both call sites the sizes match and the copy is the identity. | Pass `image.rgba` straight through when sizes match, else copy by rows. | none |
| 49-8 | Low | Confirmed | `theia/extension/src/browser/layer-icon.tsx:26`, `:60`; `theia/extension/src/browser/style/index.css:486` | Classes `hb-layer-btn` and `hb-layer-icon` have no CSS rule and no test reference (verifier grepped theia and test). An orphan comment at index.css:486 describes a rule that is gone. | Drop the two classes (keep `data-glyph` and `data-part`) and the comment. | none |

Folded in, not listed: finding 6 of the reviewer (`framePhase` with stride or count 0 gives NaN, `palette-view-model.ts:46`) was rated a nit by the verifier, since it needs a malformed DTO. Notes on the stale `.hb-icon-btn` pointer in map16.css:563, locale-dependent `localeCompare` in `preview-id.ts:25`, the "colour" spelling in comments, and the `logo.ts` wording are under Patterns.

## Patterns

- CSS rules repeated four to five times with identical declarations (verifier: credible, not all diffed):
  - Explorer category icon: `.hb-map-icon`, `.hb-music-icon`, `.hb-gfx-icon`, `.hb-palette-tree-icon`.
  - Code-font identity text: `.hb-map-slot`, `.hb-music-command`, `.hb-gfx-id`, `.hb-gfx-map16-label`, plus the byte-identical `.hb-gfx-meta`/`.hb-gfx-map16-meta` pair and `.hb-map-name`. Two class names on one rule keep the test hook and drop about 14 lines.
  - Muted and error text: seven spellings (`.hb-palette-empty/-error`, `.hb-map16-empty/-error`, `.hb-gfx-view-empty/-error`, `.hb-map-view-error`, `.hb-emulator-message/-error`, `.hb-dialog-error`, `.hb-music-playback-error`). Shared `.hb-text-muted` and `.hb-text-error` in index.css (loaded by every module) would replace them; est. 30 to 50 lines.
  - Hatch gradient twice in palette.css and the 8 hover-background copies are already reported (23 item 8; 27, 08).
- Hex parsing: `palette-color-format.ts:47-58` repeats one regex and one error message. A `parseBgr555Word` helper would serve `normalizeBgr555Hex`, `bgr555HexToCssHex` and the backend `PaletteOp.parseBgr555Word`, and is the place for the missing range check (see Still open).
- Event naming: the same ROM-change event is `onRomChanged` (client callback), `onRomSwapped` (client emitter) and `ProjectContext.onRomChanged`; `ProjectContext.onChanged` is a fourth "changed". File is `project-push-client.ts`, class `ProjectFrontendClient`. Nit.
- `SUBJECT_RENDERERS` (`properties-widget.tsx:161`) is a module-level Map with no duplicate check; the repo idiom is a Theia contribution provider. Only worth it when #1023 adds a second subject kind; until then a `switch` is smaller. `hackbench-frontend-module.ts:119` binds `PropertiesModel` with `toConstantValue(new ...)` while siblings use `toSelf().inSingletonScope()`. Design opinion, not a defect (verifier: nit).
- Test-hook classes: 49 `hb-*` tokens in TS have no CSS rule. Most are Playwright hooks, but nothing marks which. Possible lost rules: `hb-map16-unavailable`, `hb-map16-toolbar-head`, `hb-map16-toggles`, `hb-music-panel`, `hb-gfx-canvas`, `hb-overworld-canvas`, `hb-collision-hatch`. A "hook only" comment convention or `data-*` attributes would settle it.
- Theme token fallbacks: `docs/ui-conventions.md:207` says every Theia token carries a literal fallback. Followed in index.css, map16.css, properties.css, gamepad.css; not in palette.css (`:110`, `:330`, `:346`), music.css, volume.css, save-slots.css, emulator.css. Low risk (Theia always defines focusBorder), but the sheet headers say "no fixed colour", so pick one rule.
- Small cleanups: stale pointer in map16.css:563 (`.hb-icon-btn` is in index.css, not zoom.css); `preview-id.ts:25` could use `a < b` and type values as primitives; `logo.ts:5` says "unfilled path" for a `currentColor` fill; "colour" in comments (palette-color-format.ts, css headers); `palette-frame-strip.tsx:19` builds then mutates a Set; controller-art.ts (16 KB, third-party CC0, left alone) has byte-duplicate gradients; `preview-tabs.ts:111` has a 14-line comment over 3 lines of code.

## Measurements

| What | Number | Scope |
|---|---|---|
| Pixels copied one by one in the button effect | 256 per 16x16 button | Counted from the code, verifier re-counted |
| Unused `.hb-*` CSS selectors | 3 (`.hb-music-bank*`, already in 27) | Reviewer's grep of 13 sheets against TS/TSX |
| `hb-*` tokens in TS without a CSS rule | 49 | Reviewer's grep, not re-run by the verifier |

## Refuted or downgraded

- Reviewer rated 49-2 (tooltip index) Medium; verifier says Low to Medium, wrong text only. Kept as Low.
- Reviewer rated 49-1 (fallback label) Medium; verifier says Low to Medium (loading and failure states, tooltip still gives the reason). Kept as Medium, the lower bound of what the verifier would accept for an unreadable state.
- `framePhase` zero guard: verifier OVERSTATED, needs a malformed DTO, hardening only. Folded in.
- Findings 9 to 12 (duplicate CSS, hex regex, event naming, registry): verifier PLAUSIBLE or nit, not re-read in full. Moved to Patterns.
- Reviewer's own dropped items stand: `placeInFrame` clipping, `PreviewSequence` supersede, `PreviewTabs.pin` double check, `SystemColorThemePicker` patching, `framesView` offset math, `ControllerDrawing` ids, `PropertiesModel` re-entrancy.
- Reviewer doubted earlier finding 13 (floating promise at `preview-tabs.ts:166`, claims `addWidget` is sync); typings not checked.

## Still open from earlier reviews

- 11-05: palette hex field accepts $8000 to $FFFF (`palette-color-format.ts:48`), no range check.
- 08 B1: properties-follow publishes the old sprite with the new map's source (`properties-follow.ts:21`).
- 09 D6: `ProjectContext.current` setter fires on every assignment.
- 27 B2: palette swatches are `<span onClick>` (`palette-swatch-row.tsx:53`).
- 27: `.hb-pixel-button:focus {outline: none}` ordering fragility (index.css:295 vs pixel-button.css:17).
- 27: unused `.hb-music-bank*` rules (music.css:603).
- 23 item 8: duplicated hatch gradient (palette.css:99 vs 298).
- 13: floating promise at `preview-tabs.ts:166` (reviewer thinks it is not real).

## Not covered

- Nothing was run in the app: no screenshots for findings 49-1 to 49-5.
- controller-art.ts path data and gradient geometry; only ids, refs, `data-btn` and `--hb-pad-*` were checked.
- `SCHEME_COLORS` and the full `controller-settings.ts`.
- Contrast and focus behavior of the CSS (covered in 27).
- The verifier found nothing the reviewer missed, but did not check controller-art either.
