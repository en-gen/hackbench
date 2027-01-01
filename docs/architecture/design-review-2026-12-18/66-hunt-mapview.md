# Map view files: second bug hunt

The reviewer read map-view-widget.tsx (all 1966 lines), map-view-model.ts, map-view-state.ts, map-view-state-store.ts, off-map-extent.ts, zoom-controller.ts, map-screen.ts and ColorMath.ts line by line at e6b19d1d. project-protocol.ts was read for types only (lines 100 to 430; the rest was grepped). The reviewer ran one probe on ZoomController and `reduce`. The verifier re-ran both probes on one machine with a fresh esbuild bundle. No finding was run in the app and no corpus ROM was checked, so the visible effect of 66-1 is unproven. No High or Medium bug was found. The area looks nearly dry.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 66-1 | Low | Confirmed (code defect); visible effect Plausible | theia/extension/src/browser/map-view-widget.tsx:1033 (also :1038, :1962; off-map-extent.ts:151) | The gutter repaint key `want` has no `showL1`, but `composeGutter` is given `layerShown`, which gates Layer 1 on `showL1`. If the grid holds Layer 1 tiles past the last screen, toggling Layer 1 returns early on the same key and leaves them painted. The doc comments on `composeGutter` and `syncGutterLayers` say "no Layer 1", which contradicts the code. Not run on a ROM; #1327 says Layer 1 tiles run past the edge on real hacks. | Add `+this.showL1` to `want`, and correct the two doc comments. | none (#1327 is related but about fetching) |
| 66-4 | Low | Confirmed (by grep); size is arithmetic | theia/extension/src/browser/map-view-widget.tsx:1179 | `displays` and `bare` are only deleted per mounted screen inside `syncDisplay`, never cleared in `open()` or `refresh()`. A reused tab going from a 32-screen map to a small one keeps entries for unmounted screens. Each holds a zoom-sized RGBA image (about 1.1 MB at 1.6x, 7 MB at 4x); at most 30 stale entries, so tens of MB normally and about 200 MB worst case at zoom 4. Arithmetic only, not measured. | Clear both maps in `open()` and `refresh()`. | none |
| 66-2 | Low | Confirmed (mechanism); reach tiny | theia/extension/src/browser/zoom-controller.ts:125 (also :146; widget :489, :962) | `set` always assigns `this.zoom` but notifies only when the change is over EPS (0.001). A sub-EPS `refit()` moves the value silently. The widget compares floats strictly, so `restoreAnchor` and `placeStart` can be skipped for one commit. Verifier bundle: fit 0.5 then 0.5004 gives value 0.5004 with the listener count unchanged. A 1 px resize moves the fit by more than EPS on normal maps, so only very large padded maps hit it. | Notify whenever the stored value changes, or compare with EPS in the widget. | none |

## Patterns

- Cache keys that gate a repaint should be built from the same inputs the draw call reads. 66-1 is the one site found where they differ: the sprite and composite keys (:1111) include `showL1`, the gutter key does not.
- Per-screen caches (`displays`, `bare`, `gutterLast`) are cleared inconsistently on open. `open()` (:395 to :430) clears `gutterLast` but not the other two. One shared "reset per-map caches" helper would remove the gap.
- 66-3 (low cost): `mapLayout = r` (map-view-widget.tsx:936) keeps the whole first reply, including six base64 plane strings, although the planes are already decoded into `screens`. The verifier calls this a bounded extra of about one reply per tab (replaced when layout differs, cleared on open), not a leak. 05-3 measured 1.18 MB of JSON for one screen (other review, not re-measured here). Keeping `Omit<Layout, 'planes'>` would drop it.
- 66-5 (nit, unreachable): `reduce` at map-view-state.ts:45 uses `a.palace in s.flags`, so `'toString'` passes. Only typed UI keys reach it. `Object.hasOwn` is what sibling code uses (08-B4 reported the same shape in sprite-props.ts).

## Measurements

| What | Number | Scope |
|---|---|---|
| ZoomController fit 0.5 then 0.5004 | value 0.5004, listener count 1 (unchanged); a 0.6 change gives 2 | Fresh esbuild bundle, one machine. Verifier re-ran it. Not planted-defect tested. |
| `reduce` with palace `toString` | adds a `toString:false` key | Reviewer probe p.ts, verifier re-ran p.cjs. |
| 66-4 stale image sizes | 1.1 MB at 1.6x, 7 MB at 4x per entry | Arithmetic, not measured. |

## Refuted or downgraded

- 66-1: reviewer said "arguably Medium"; the verifier kept it Low, and the visible effect Plausible because no ROM run exists.
- 66-2: reviewer called it latent Low; the verifier calls it a nit. The next render sets `renderedZoom` (:1590), so it heals.
- 66-3: reviewer implied dead weight for the tab's life; the verifier says one reply per tab is held and it is cleared on open, so "leak" is overstated.
- 66-4: bounded by the screen count (at most 32); the MB figures are unmeasured arithmetic.
- 66-5: confirmed but unreachable, so a nit.

## Still open from earlier reviews

- 08: off-map-extent.ts:283 sorts `fixedTo` flames with other sprites while stackOrder splits them.
- 21 B-10: opening a New slot does not bump `startSeq`.
- 05 L10: the L1ModelCache FIFO of 8 evicts the open map (map-screen.ts:592).
- 08: first-reply layout race on old cache keys (fetchScreen, :923 to :941).
- 08 P5-adjacent and 08-2: `spriteLayer` rebuilt per call (paintComposite :1122, screenDoors :1239, spriteDoors, spritePlanes, flamePlanes).

## Not covered

No real-ROM probe (a corpus map with Layer 1 past the end, for 66-1). No timing. project-protocol.ts lines 430 to 725 were only grepped.
