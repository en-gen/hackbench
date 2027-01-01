# Second bug hunt: Theia browser widgets (not the map view)

The reviewer read the widget code under theia/extension/src/browser/ (Music, Emulator, Map16, Overworld, project shell, preview tabs, grid overlay, properties follow). The verifier then re-read the cited code for each finding and searched the issue list. Nothing was run: no probes, tests or builds, one machine, read-only. About a dozen files were not read (see Not covered), so the absence of Medium bugs there is unproven. The line numbers below were re-checked at e6b19d1d for the items whose cited lines I opened.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 75-1 | Low | Confirmed | theia/extension/src/browser/music-explorer-widget.tsx:459-509 | `playTrack` and `playSfx` do not check for disposal after `await spcPlayback.play`. If the panel closes while the SPC engine loads, `dispose()` has already stopped playback; the play then resolves, audio starts and `startTicker()` (line 567) makes an interval that updates a dead widget and cannot be stopped. | After the await, if the widget is disposed, call `spcPlayback.stop()` and return; clear the ticker in `dispose`. | none |
| 75-2 | Low | Plausible | theia/extension/src/browser/emulator-widget.tsx:605-645 | `start()` reads `lastManifestPath` after two awaits, so a project switch during Start is not seen by the later guard. A ROM from project A may boot under project B and write SRAM into B's slot. Window is narrow; ROM ownership after refresh was not shown. | Capture the manifest and a start token before the first await; abort if either changed after each await. | none |
| 75-3 | Low | Confirmed (code), trigger Plausible | theia/extension/src/browser/map16-view-widget.tsx:305-310 | The animation `setInterval` keeps the interval of the sheet that started it; `syncAnimationToSheet` (line 446-453) never restarts it. Whether tilesets differ in interval was not checked, and the "interval 0 spins the timer" claim is unproven. | Restart the timer when `intervalMs` changes; clamp to at least 16 ms. | none |
| 75-4 | Low | Confirmed | theia/extension/src/browser/map16-view-widget.tsx:609-621 | Every hover tile change calls the full `paintCanvas()` (line 733: resizes the canvas, builds an offscreen canvas and ImageData) only to move outline boxes. No cost was measured. | Call `positionOutlines()` only on hover. | #250 |
| 75-5 | Low | Confirmed | theia/extension/src/browser/hackbench-contribution.ts:259-279 | When `closeOtherProjectViews` returns false (user cancels a dirty GFX save, line 278), `show` returns silently after "Created X" has shown. The project exists on disk but is not opened, with no message. | Show "Project created but not opened" on the false path. | none |
| 75-6 | Low | Confirmed | theia/extension/src/browser/map16-tile-editor.tsx:259-261 | The quadrant `role="button"` handles Space in `onKeyDown` without `preventDefault`, so Space also scrolls the pane. | `e.preventDefault()` on Space and Enter. | none |
| 75-7 | Low | Confirmed | theia/extension/src/browser/grid-overlay.tsx:70-72 | `JSON.stringify(lines)` and `getComputedStyle(document.body)` run in the render body on every render, not only when lines change. A large grid is thousands of line objects. Not measured. | Stringify inside the `useMemo` that builds `lines`; read the color in an effect. | none |
| 75-8 | Low | Confirmed (as perf) | theia/extension/src/browser/overworld-view-widget.tsx:88-90 | `onEdit` reloads the whole overworld (both layers, base64 RGBA) on every project edit, filtering only on the manifest path. One RPC and decode per edit per open tab. | Filter on the edit's subject kind if the event carries one. | none |
| 75-9 | Low | Plausible | theia/extension/src/browser/properties-follow.ts:329 | The frame loop restarts when the sprite object identity changes. If the map view republishes new DTOs after each edit, the animation restarts from frame 0. Not traced. | Key the restart on sprite id, not object identity. | none |
| 75-10 | Low (nit) | Confirmed (shrunk) | theia/extension/src/browser/preview-tabs.ts (`preview` / `pin`) | If `apply()` throws after `getOrCreateWidget`, the new widget stays detached with its subscriptions until the next open of that key reuses it. Not a permanent leak. | Dispose the widget in a catch when this call created it. | #204 (related) |

## Patterns

- Stale-reply tokens are done four ways: requestToken, reloadToken, refreshGeneration, loadGeneration. A small shared `latest()` helper would make the 75-2 class of race (and earlier 21-6) hard to write. Sites: the four widgets that hold one; savings are risk, not lines.
- The zoom +/- row in overworld-view-widget.tsx:231-255 is hand-written although `ZoomStepper` serves Map16, GFX and Maps. Replacing it removes roughly 25 lines (reviewer estimate).
- `PreviewTabs` callers each rebuild the preview-or-pin sequence; fixing 75-10 once in `PreviewTabs` covers them all.
- Small: `mergeIntoGroup` in the map explorer pushes in place on a fresh copy (safe but reads as aliasing); `ZoomController.step` copies and reverses `levels` on every call.
- Rule conformance: none found against CLAUDE.md or the ROM rules. The browser tree reads no files; the Overworld widget imports pure `compositeOverworld`. palette-inspector's reference-tree import is the known #261.

## Measurements

None. Nothing was run. The verifier re-ran nothing; it traced code and searched issues.

## Refuted or downgraded

- N6 (now 75-10): reviewer said the widget leaks until exit; verifier found `getOrCreateWidget` caches by key, so the next open reuses it. Shrunk to a nit.
- N3 (75-3): the "interval 0 spins the timer" and "tilesets differ in interval" parts are unproven; only the missing restart is confirmed.
- N4 (75-4): confirmed but already tracked in #250, so a duplicate.
- N2 and N9: kept as Plausible; the verifier could not show the trigger.
- Hardening notes (emulator-driver `stop()` suspend rejection, unawaited `checkStale`, `framePhase` NaN, `setVolume(NaN)`): not counted, not checked by the verifier.

## Still open from earlier reviews

09-3, 09-4, 09-5, 09-8, 09-9, 09-10, 09-11, 09-12, 09-13, 09-15, 09-16, 21-2, 21-6, 21-9, 21-10, 21-13, 21-15, 21-16, 27-1, 27-5, 49-1, 22-5, #261, B3, B5; 2026-11-05 bug 5 (palette hex accepts $8000 to $FFFF) and bug 6 (New Project dialog keeps entries). Small additions: NewProjectDialog builds `directory` with a hard-coded `/` while its preview uses the detected separator (cosmetic); `describeRom` can show the older pick's info if two RPCs resolve out of order (class 21-2).

## Not covered

Not read: gamepad-panel.tsx, controller-art.ts, layer-icon.tsx, brand-contribution.ts, grid-toggle-contribution.ts, ctrl-wheel-guard-contribution.ts, perf-contribution.ts, hidden-outline-view-contribution.ts, the palette, music and map explorer contributions (only skimmed), the *-frontend-module.ts files, project-push-client, refused badge and overlay, map-grid, off-map-extent, and src/webview/shared/frameClock. Unchecked doubt: `SystemColorThemePicker` restores `showQuickPick` in a `finally` right after a synchronous `super.selectColorTheme()`; if Theia shows the picker after an await, the System row would be missing. Not checked against Theia source.
