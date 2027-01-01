# Map, Map16 and Overworld frontends (theia/extension/src/browser)

The reviewer read the three canvas widgets in full (map-view-widget.tsx, map16-view-widget.tsx, overworld-view-widget.tsx), the map explorer, the view models, the grid, zoom and off-map helpers, and the map, Map16 and zoom CSS, at e6b19d1d. The verifier then traced each finding through the code and searched issues and earlier reviews. I re-opened the cited code for every kept finding at this commit; the line numbers match. Evidence limits: nothing was run (no tests, no app, no profiler), so every cost is by reading or arithmetic, not measured. The verifier traced code paths but ran no probes. About 20 Low findings (P8 to P14, PT7 to PT13, S1 to S4, A3, A4, R1 to R3) were not checked by the verifier and are folded into Patterns as Unverified.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 08-1 | Medium | Confirmed | `theia/extension/src/browser/map-view-widget.tsx:1848` (sync `:976`, comment `:1851`) | Every screen of the map mounts 6 plane canvases and 1 sprite canvas, and `sync()` paints each with `putImageData`. The compositor reads the cached `ImageData` (`shot.planes[k].data`, `:1115`), not these canvases; only Playwright specs read them (15 specs use `data-plane`). The reviewer's worst case is about 85 MB of canvas backing on a 32-screen map scrolled end to end (arithmetic, not measured). Only fetched screens are painted, so that is a ceiling. | Mount the plane and sprite canvases only under a test flag, or only for visible screens; plan the migration of the 15 specs first. Fix the false comment at `:1851`. | none |
| 08-2 | Medium | Confirmed | `theia/extension/src/browser/map-view-model.ts:130` (callers `map-view-widget.tsx:1122,1147,1149,1196,1199`) | `spriteLayer` filters and sorts every sprite and allocates three full-screen buffers per call. One `paintComposite` calls it three times (doors, planes, flames), `syncSprites` and `syncDisplay` add more, and a hover lift reruns all of it. `paintComposite` ignores the `screenDoors` cache. Traced, cost not measured. | Memoize `spriteLayer` per (sprites object, screen, layer) keyed on `spritesVersion`; copy pixels through `Uint32Array` views instead of a `subarray` per pixel. | none (node half: 2026-11-13 L6) |
| 08-3 | Medium | Confirmed | `theia/extension/src/browser/map16-view-widget.tsx:1100` | The Map16 tile browser canvas has only click and mousemove handlers: 512 tiles are selectable by pointer only. Already tracked. | `role="grid"` or `listbox` with arrow keys moving `selection.tileId`. | #251 |
| 08-4 | Low | Confirmed | `theia/extension/src/browser/map-view-widget.tsx:395` (selection kept: `:621`; New branch clears at `:446`) | A reused (preview) map tab keeps the old map's selected sprite until the new sprites reply. The stored-tile box draws at the old position on the new map, and `onActivateRequest`/`onAfterShow` (`:1556-1567`) publish the old sprite index with the new map's source to the Properties panel. The window is the sprite load time (about 1.6 s per the 2026-11-13 review). Verifier: Low to Medium. | Call `this.selectSprite(undefined)` in `open()` when the map differs, not only in the `isNew` branch. | none |
| 08-5 | Low | Plausible | `theia/extension/src/browser/map-view-widget.tsx:1175` | Indicator displays rebuild on every fractional refit zoom during a resize in fit mode: a `getImageData` readback, a `zoom`-squared `scaleNearest` buffer (7 MB at 4x for one 256x432 screen, arithmetic), and a per-cell indicator filter. Only screens with indicators, only while resizing. | Reuse the composite's `out` array as `base`; build at `ceil(zoom)` and scale the fraction with CSS, or wait until the resize settles. | none |
| 08-6 | Low | Confirmed | `theia/extension/src/browser/map16-view-widget.tsx:609` (paint `:733`) | Hover calls `paintCanvas`, which resizes the canvas, builds an offscreen canvas and re-blits the sheet to move a DOM outline. Real cost is small (about 131k pixels). Same as #250. | Call `positionOutlines()` only on hover; keep the offscreen bitmap per pixel buffer. | #250 |
| 08-7 | Low | Plausible | `theia/extension/src/browser/map-view-widget.tsx:895` | `fetchScreen` drops a reply only on `generation`; a palace or switch toggle changes the key without bumping it. A late old-key reply can replace `mapLayout` (refused cells, notes, Layer 3). `fetchBeyond` guards this at `:863`. Needs differing layouts and out-of-order replies; not shown. | Cache images under the old key, but adopt the layout only when `key === this.key(screen)`. | none |
| 08-8 | Low | Plausible | `theia/extension/src/browser/map16-view-widget.tsx:695` | `pendingEdits.delete(key)` runs before the superseded branch, so the control can show the old value until the refresh's sheet lands, which is the flicker `pendingEdits` exists to prevent. Order of push versus reply is unproven; the window is short. | Clear a pending key only when the new sheet's committed value equals it. | none |
| 08-9 | Low | Confirmed | `theia/extension/src/browser/map16-tile-editor.tsx:259` | The quadrant `role="button"` div acts on Enter and Space with no `preventDefault` and no `e.repeat` check, so Space scrolls the pane. Selecting twice is idempotent, so scroll is the real cost. | `preventDefault()` and ignore repeats, or use a real `<button>`. | none (#251 covers keyboard in general) |
| 08-10 | Low | Confirmed | `theia/extension/src/browser/map-explorer-widget.tsx:337` (toasts `:372`, `:397`) | The two early returns do not reset `mapAliases`; `tree.notes` and `groupsError` toast on every load, and every group edit reloads. | One `resetProject()` helper; dedupe the toasts as the aliases toast is. | none |
| 08-11 | Low | Confirmed | `theia/extension/src/browser/off-map-extent.ts:283` | Off-map sprites sort in one list; the on-map path (`map-view-model.ts:55-64`) splits Layer 2 `fixedTo` flames. Visible only for a flame sprite past an edge. | Reuse `stackOrder`, or skip `fixedTo` sprites. | none |
| 08-12 | Low | Confirmed | `theia/extension/src/browser/overworld-view-widget.tsx:207` | The Layer 2 toggle shows pressed while disabled; the map view uses `pressed && !reason`. | Same expression. | none |
| 08-13 | Low | Confirmed (latent) | `theia/extension/src/browser/sprite-props.ts:165` | `quietText` indexes `WHY_NOT_DRAWN` without `Object.hasOwn`, unlike its siblings. Reason codes come from the node side, so not reachable today. | Add the same guard. | none |
| 08-14 | Low | Plausible | `theia/extension/src/browser/map-view-widget.tsx:413` | `open()` does not reset `icons`, `switchArt`, `switchWhy`, `switchDetail`; the toolbar can show the old map's palace and switch art until `loadIcons` replies. Whether the art differs map to map was not checked. | Reset them in `open()`. | none |
| 08-15 | Low | Confirmed | `theia/extension/src/browser/off-map-extent.ts:281` | The off-map canvas covers the whole padded strip (about 14 MB for a 32-screen horizontal map, arithmetic) to hold a few pixels. Only maps with sprites past an edge. | Up to four band canvases sized to each pad. | none |

## Patterns

- **Loose state instead of one type (Plausible, design debt, not bugs).** `map-view-widget.tsx` keeps 5 `why` plus `detail` field pairs (`:227-281`) though a `Why` type exists at `:148`. Collision is 3 booleans and 5 optionals (`:348-363`). A `Loadable<T>` per resource and a `Collision` phase type would remove the hand-kept impossible combinations. Size not estimated by the verifier.
- **Toggle state outside the store built for it.** `map-view-state-store.ts:7` says layers, grid and collision are not in it; `open(from)` copies six booleans by hand (`:401-406`), and `toggleL1`, `toggleL2`, `toggleL3` are three identical methods. Moving them into the store would make pinning one call.
- **"Latest reply wins" counter written 9 times** (`generation`, `startSeq`, `collisionSeq`, `detailsGeneration`, `reloadToken` x2, `loadGeneration`, `FramePlayer.generation`, `outcomeGen`). None is bumped on dispose. Verifier: real, but the effect is wasted decode after close, nothing visible breaks, so Low. A small `Latest` helper would cover all nine.
- **A shared `PixelCanvasView` base (reviewer estimate).** Zoom wiring, load tokens, project-event wiring (3 copies), focus, stable canvas refs, pointer mapping and a coalesced view update would move into one base. The reviewer estimates 150 to 250 lines removed, not counted line by line. Also closes the Overworld hand-rolled zoom stepper (`overworld-view-widget.tsx:231`, a copy of `ZoomStepper`) and the Map16 inline ref (`:1105`, #250).
- **Unverified Low items:** scroll work not coalesced to a frame (P7, verifier called the hover part overstated); render hoists (P8); unconditional canvas resize in `paintComposite` and `syncGutterLayers` (P9); Overworld recomposite on CSS-only zoom (P10); Ctrl+wheel arms a discarded centre anchor (P11); search expands ancestors serially (P12); two sprite-bitmap caches (P13, `map-view-model.ts:44` and `off-map-extent.ts:266`); test-hook JSON in hot paths (P14); two ways to scale pixel art (PT7); pointer mapping three ways (PT8); duplicate `Rect` and four 16 px constants (PT9); group name from two sources (PT10); Map16 `reload`/`refresh` near-copies (PT11); two undisposed disposables (PT12); `playing` duplicates the timer handle (PT13).
- **Comments that contradict code (S1, Unverified):** `map-view-widget.tsx:1851` (false, see 08-1), `map16.css:6-9` and `:227`, `map-view-model.ts:1-4`. `map-view-model.ts` is a 580-line grab bag that could split into sprite-layer and indicator-display modules; `.hb-map-view-note` is defined twice in `style/index.css`; `map-view-widget.tsx` is 1,966 lines and growing.
- **Keyboard and a11y (A3, A4, Unverified):** the color-row radiogroup lacks arrow navigation, refused-cell `<g>` has no role, search buttons are `div`s, zoom indicator has no `aria-live`.

## Measurements

None. The reviewer ran nothing and the verifier ran no probes. Every cost figure above is arithmetic from buffer sizes (for example 256x432x4 = 442 KB per plane), not a timing or memory sample.

## Refuted or downgraded

- P1 "High, never used": downgraded to Medium. Canvases are used by 15 Playwright specs, only fetched screens are painted, and `ImageData` is already cached, so 85 MB is a worst case.
- P4 "every Map16 update repaints everything": downgraded to Low. Detail repaint runs only while editing, color parsing is on at most 16 colors, and it duplicates #250.
- P7 "scroll work not coalesced": downgraded to Low. `setHoverSprite(undefined)` returns early when nothing is hovered, so the anchor churn happens only during a sprite hover.
- PT1 "no dispose bumps a counter": downgraded from Medium to Low. Theia guards the render after dispose; the cost is wasted decode.
- A1 "map cannot be panned by keyboard": downgraded. Recent Chromium makes a scroller keyboard focusable, so arrows likely work; sprite selection by keyboard is still missing. Not run.
- B1: reviewer Medium, verifier Low to Medium; listed Low because the window is the sprite load time.
- P3 and P4 were presented as new; #250 already tracks both.
- PT2 to PT4: structure points, not bugs; "256 combinations" is arithmetic, not reachable states.

## Still open from earlier reviews

- #250: Map16 inline canvas ref, still at `map16-view-widget.tsx:1105`; the hover repaint (08-6) is the same issue.
- #251: Map16 keyboard access (08-3).
- 2026-11-05 new 3: any working-copy edit deselects the map's sprite (`loadSprites` still calls `selectSprite(undefined)`, `map-view-widget.tsx:621`).
- 2026-11-05 new 4: one screen's success clears another's failure (`:942-946`); the failed screen refetches on every scroll.
- 2026-11-05 latent: the screen cache is cleared only by `refresh` and is unbounded across switch states (`:297`, `:527`).
- 2026-11-13 L6: compositor allocates per pixel; 08-2 is the frontend half.
- 2026-11-13 section 2 step 3: edit events carry `domain` and `ranges` that no view reads; all three views refetch everything on any edit.
- 2026-11-05 cohesion: `map-view-widget.tsx` has four separable jobs, now 1,966 lines.

## Not covered

- Nothing was run or measured; no Playwright spec was read beyond counting those that use `data-plane`, so 08-1 needs a spec migration plan.
- Read only where they touch this area: `layer-icon.tsx`, `pixel-image-button.tsx`, `switch-toggle.tsx`, the properties widgets (`properties-follow.ts`, `properties-model.ts` for 08-4), `ColorMath.ts` internals, node-side `map-*.ts` servers.
- `map16.css` was read only at its header, outline and canvas rules.
- The explorer search and tree beyond the cited ranges got a lighter read.
