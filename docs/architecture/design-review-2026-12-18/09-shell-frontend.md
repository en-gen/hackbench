# Shell and frontend outside maps, Electron, app packages

Reviewed `theia/extension/src/browser` (emulator, controller, gamepad, audio, SPC, music, volume, save slots, palette, gfx, properties, project, frontend modules, contributions, dialogs, edit stack, reconnect, theme, brand), `electron-main`, `electron-browser`, and the four `theia` package manifests, at develop e6b19d1d. The reviewer read the code and the Theia 1.75.0 framework source. The verifier re-checked every finding against this tree, traced Theia internals, and re-ran one timing probe (frame meter). Nothing was built or run in the app: no Electron, no Playwright, no emulator core. Findings about speed, audio and reconnect are code-path inference only. Many line numbers in the reviewer's file were wrong; the ones below are the verifier's, spot-checked at this commit.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 09-1 | Medium | Plausible | theia/extension/src/browser/emulator-driver.ts:84-100 | The user-located emulator core runs in a same-origin iframe with no `sandbox`, so it can reach `parent`, including Theia's Electron preload API (`openWithSystemApp` goes to `shell.openExternal` unchecked). Mechanism traced; not exploited. `CoreRegistry.ts:62` documents the core as trusted, so this is hardening. | Add `sandbox="allow-scripts"` and drive the core by `postMessage`, or move it to a Worker. At minimum, say in the UI that a core is trusted code. | none |
| 09-2 | Low | Plausible | theia/extension/src/browser/emulator-driver.ts:8-12, :268 | Core speed follows display refresh: the main loop is requestAnimationFrame-paced with no fps argument, and the driver's own comment records 45 to 75 fps. A 144 Hz display would run the game roughly 2x fast. Inferred, not reproduced. | Throttle the loop to 60.0988 Hz with a fixed-step accumulator, and assert the rate on a high-refresh profile. Medium if reproduced. | none |
| 09-3 | Low | Confirmed | theia/extension/src/browser/palette-explorer-widget.tsx:186-190, :300-347; music-explorer-widget.tsx:197-201 | Palettes reloads on every edit and builds nodes with `selected: false`, so the highlight vanishes after each edit. Audio does the same on a change event or rename. (Graphics clears selection on purpose, not a bug.) | Move Maps' `restoreSelectionAndExpansion` (map-explorer-widget.tsx:855) into `ExplorerTreeWidget`. | none |
| 09-4 | Low | Confirmed | theia/extension/src/browser/spc-playback.ts:108-148 | `this.loading` is set once and never cleared when the load resolves null, so one failed SPC engine load (backend reconnecting, slow WASM compile over 10 s) makes every later Play fail until reload. The stub `<div>` and `<script>` also stay in the DOM. | Clear `this.loading` on both failure branches and remove the stub and script. | none |
| 09-5 | Low | Confirmed | theia/extension/src/browser/gfx-explorer-contribution.ts:75; palette-explorer-contribution.ts:47 | Graphics and Palettes call `openView` in `onStart`, so they reopen on every launch after the user closes them. Maps, Audio and Emulator use `initializeLayout`. | Move both `openView` calls to `initializeLayout`. | none |
| 09-6 | Low | Confirmed | theia/extension/src/browser/hackbench-contribution.ts:317-359 | `refreshRecentMenu` unregisters, awaits, then registers with no token. Two refreshes in flight (call sites :159, :191, :281) register two menu item sets (traced, not run). | Add a generation token or serialize refreshes. | none |
| 09-7 | Low | Confirmed | theia/extension/src/browser/hackbench-contribution.ts:361-364, :377-396 | Open Recent and Clear Recently Opened have no try/catch; a backend error is an unhandled rejection with no user message. `openPath` handles it. | Wrap both as `openPath` does. | none |
| 09-8 | Low | Confirmed | theia/extension/src/browser/hackbench-frontend-module.ts:70-71 | Both singleton dialogs (New Project, Project Properties) are disposed after first use (`Dialog.open` default) and reused. Works only because Lumino attach does not check disposal. Opening Properties twice rejects and `editProperties` does not catch it. Latent. | `open(false)` in both or bind transient; catch the reject; reset fields on open. | none (cousin of 2026-11-05 bug 6) |
| 09-9 | Low | Confirmed | theia/extension/src/browser/project-properties-dialog.ts:220-236; hackbench-contribution.ts:477 | Properties always returns a value, so every save calls `updateProject` and re-announces the project, even with no change. Views reload (emulator re-downloads the ROM, explorers rebuild, Audio loses its playing mark). | Skip `updateProject` when metadata is unchanged; split the event (see Patterns). | none (angle on 2026-11-13 D6) |
| 09-10 | Low | Confirmed | theia/extension/src/browser/music-explorer-widget.tsx:147, :658 | `playingTrack` holds a node object; a reload builds new nodes, so the playing mark never matches again while audio continues. | Hold the row id, not the node; stop playback on project change. | none (related to 2026-11-05 bug 2) |
| 09-11 | Low | Confirmed | theia/extension/src/browser/emulator-frame-meter.ts:60-91; emulator-widget.tsx:133-138 | The fps readout keeps every 250 ms sample. Verifier probe: `stats()` on 28,800 samples (2 h) costs about 3.8 ms per call, called every 30 ticks (about 0.5 s). Under 1% of a core, one machine, one run. | Keep a ring of recent samples for the readout. | #249 (angle) |
| 09-12 | Low | Confirmed | theia/extension/src/common/music-protocol.ts:220-239 | `trackSpc` and `sfxSpc` return `number[]` "because this crosses JSON-RPC", but `emulator-protocol.ts` passes `Uint8Array`. A 66 KB SPC becomes a 66,000-element array, then `Uint8Array.from` copies it. | Return `Uint8Array`; drop the copy at music-explorer-widget.tsx:473, :501. | none |
| 09-13 | Low | Confirmed | theia/extension/src/browser/palette-group-view-widget.tsx:61, :136 | Each open palette tab calls `loadPalettes` (all groups) on every edit with no debounce; the emulator debounces the same event by 150 ms (emulator-widget.tsx:159). | Add a per-group RPC and a short debounce. | none (angle on 2026-11-13 section 2) |
| 09-14 | Low | Confirmed | theia/extension/src/browser/hackbench-contribution.ts:93-117 | The Electron build hides workspace menu entries only; the commands and keybindings stay in the command palette. | Unregister the same command ids. | none |
| 09-15 | Low | Plausible | theia/extension/src/browser/reconnect-contribution.ts (whole file, 53 lines) | Nothing refetches on ONLINE; after a backend restart in the browser build views and the edit stack keep old data until the next edit. Whether Theia re-pushes state was not run. | Re-fire the project context on OFFLINE to ONLINE; add a version to the edit event. | none |
| 09-16 | Low | Plausible | theia/extension/src/browser/edit-stack-contribution.ts:121-141 | No stale-reply token on the edit stack refresh; a project switch could let a reply for project A land after B. Order holds today only by transport. | Add a token as the widgets do. | none (related #1105) |

## Patterns

- Seven registration styles for six features. Placement uses `onStart` for Graphics and Palettes (finding 09-5) and `initializeLayout` for the rest. Explorer-to-tab wiring has three mechanisms. The service proxy binding is written 6 times and the widget factory 9 times: `bindServiceProxy(...)` and `bindWidgetFactory(...)` helpers would remove about 80 lines. A `FeatureContribution` base owning placement and a `wireOnCreate` helper would replace the repeated `onDidCreateWidget` plus `getWidgets` plus `openView` block (gfx-explorer-contribution.ts:62-76, palette-explorer-contribution.ts, verbatim twice).
- Explorer load logic written three times (Palettes, Graphics, Audio): no-op `storeState`, `setRoot`, message row factory, `onRomChanged`. Only Palettes has a stale-reply token and a catch. A `loadGuarded(manifestPath, fetch, build)` plus selection restore on `ExplorerTreeWidget` would remove 09-3 and the #248 gap; roughly 100 to 150 lines (reviewer's estimate, not counted).
- Stale-reply guards in five spellings (`refreshGeneration`, `requestToken`, `reloadToken`, `bootGeneration`, none in 4 sites). A `latest()` helper makes the omission visible.
- `ProjectContext` re-announces by self-assigning (`hackbench-contribution.ts:491-493`). Three events (switched, metadata, core) would remove the cause of 09-9 and part of 09-10.
- Copies: popover logic twice (volume-split-button.tsx, save-slot-picker.tsx; a `usePopover` hook); `sameBytes` twice (emulator-driver.ts:113, emulator-widget.tsx:40); `decodeRgba` twice; a ROM picker three times and a core picker three paths despite a comment saying they must not drift; dialog row builders twice; Audio volume is a raw slider that ignores `VolumeState` and clamps to a literal 1.5.
- Undo is still decided in two modules (gfx-explorer-contribution.ts:46-60 and edit-stack-contribution.ts:57-80).
- Rule non-conformance: frontend imports `PROJECT_EXT` from `src/project/Project.ts` (new-project-dialog.ts:21, hackbench-contribution.ts:37); `palette-inspector.tsx:22-23` imports the reference tree (#261); extension compiles the core with TypeScript 5.4 while the root uses 6.x (#669); `DOM` lib is on for the whole extension program; "colour" spelling in 5 files.
- Small simplifications (not listed above): a `tapNode` override that only calls super (gfx-explorer-widget.tsx:276-284); `disposeCore()` runs twice with no project (emulator-widget.tsx:461-476); three near-identical row builders in the Audio explorer; five `// prettier-ignore` lines in properties files; per-event allocations in emulator-input.ts:134 and gamepad-input.ts:226.
- Low nits kept out of the table: Reload button only stops (tooltip wording, by design), Start refetches ROM on cold boot only, volume writes storage per slider event (emulator-widget.tsx:810), Properties re-decodes per render, Audio tree re-renders twice a second while playing, Audio explorer loads four calls serially, two audio engines can play at once (missing feature), brand observer may never disconnect, GFX Save reloads twice.

## Measurements

| What | Number | Scope | Verifier re-ran |
| --- | --- | --- | --- |
| `stats()` cost on 28,800 samples (2 h of 250 ms samples) | about 3.8 ms per call, every about 0.5 s | one machine, probe script, one run | yes |
| Emulator core fps | "45 to 75 fps" | the driver's own code comment, not measured by review | no |

## Refuted or downgraded

- B1 core privileges (Medium): downgraded to Low to Medium hardening; the core is documented as trusted and the user must locate it. Kept as Medium, Plausible.
- B2 speed follows refresh (Medium): downgraded to Low; the 2x at 144 Hz is inference, not run.
- B3 explorer highlight: Confirmed for Palettes and Audio, wrong for Graphics (it clears selection on purpose); Low, not Medium.
- B8 New Project stale ROM identity: overstated; the pick sits behind a modal file dialog, so two picks inside one backend read is theoretical.
- B11 Reload only stops: overstated; the doc comment says it stays stopped on purpose, only the tooltip is off.
- B14 audio resume after await: overstated; Chromium uses sticky activation for Web Audio and Electron relaxes the policy.
- B16 Properties throws on empty sprite box: wrong; `map-sprites.ts:361-366` always yields a placeholder box of at least 8 x 8.
- P1 everything on UI thread (Medium): overstated, an architecture limit; the three rAF loops are cheap. Low design note.
- P7 Start downloads ROM again, B19 GFX double reload, B15 two audio engines: downgraded to nits.
- B17 brand observer: plausible nit; the slot detaches in practice.

## Still open from earlier reviews

- #248: GFX and Audio explorers have no stale-reply token.
- #249: frame meter keeps every sample, since-start average (see 09-11).
- #261: `palette-inspector.tsx:22-23` imports the reference tree.
- 2026-11-05 bug 2: project change does not stop Audio playback.
- 2026-11-05 bug 5: palette hex field accepts $8000 to $FFFF.
- 2026-11-05 bug 6: New Project dialog keeps last entries and error text.
- 2026-11-05 cohesion: frontend imports `src/project/Project.ts`; explorers wired three ways; undo in two modules.
- 2026-11-05 D182: emulator keeps running when its panel is hidden.
- 2026-11-13 D6: one `onChanged` event for switch, metadata and core change.
- 2026-11-13 D7: per-widget stale-reply and restore logic.
- 2026-11-13 B2: no single-instance lock in Electron main.
- 2026-11-13 B3: GFX view has no restore guard.
- 2026-11-13 B4: "Clear Recently Opened" registered on every refresh.
- 2026-11-13 B5: GFX explorer load has no catch.
- 2026-11-13 B6: Audio play requests race.
- 2026-11-13 section 6: development-mode-only build, unused Monaco and Problems shipped, non-passive wheel listener, `@smwcentral/spc-player` only a root dependency.
- 2026-11-13 section 10: emulator downloads the ROM on every project change, gamepad loop runs all session, GFX repaints the whole bitmap, palette swatches are mouse-only, dialog labels not tied to inputs.

## Not covered

- Anything at runtime: no build, Electron, Playwright or emulator run.
- The EmulatorJS core internals (RetroArch config keys, OpenAL lookahead).
- Bundle size and startup cost of suppressed Theia packages (no built bundle).
- `controller-art.ts` beyond its header, and the CSS files.
- `preview-tabs.ts`, `map-explorer-contribution.ts`, `overworld-contribution.ts` (read only for the registration table).
- Playwright coverage of each finding.
- Verifier-flagged but unchecked: whether a switch to a project with no core loses unsaved SRAM (emulator-widget.tsx:461-476, SRAM persists on dispose at :251 so likely fine), and the SPC polling interval not cleared if the widget is disposed mid-load (spc-playback.ts:108-148).
