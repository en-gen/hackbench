# 28. The reference-only tree (src/providers, src/webview, src/extension.ts and its src-root helpers)

The reviewer sized the VS Code reference tree (48 files, 16,322 lines, plus 101 core files and 14,382 lines that only it reaches), classified what it holds that the Theia app does not, and read the places where the shipping tree touches it. Method: reading, a relative-import graph probe, test-file counts by regex, and the disassembly (SMWDisX) for the ROM claims. The verifier re-read the code and the disassembly for every finding; it ran no probes and did not re-measure line totals, test counts, or the CI timing. Evidence limits: the CI cost (50 s of a 114 s static job, 4 GB heap) is one CI run on 2026-11-14; `npm run compile` was not run; nothing was run in the app; the 4,879-line `mapEditor/main.ts` was read by function index and selected regions only. The tree is unshipped, and D100 (2026-10-17) already ruled it should be deleted (#1100, open, milestone 0.1). This report adds what deletion loses and what must happen first.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 28-1 | Medium | Confirmed | theia/extension/src/browser/palette-inspector.tsx:22-23 | The shipping inspector imports `frameClock`, `FrameSubscription` and `hex2` from `src/webview/shared`. These are the only two imports of the reference tree from outside it, so they block deleting it. | Move `frameClock.ts` (181 lines) and its test to `src/rom` or `theia/extension/src/common`. Use `src/rom/hex.ts`, which has the same `hex2` (the webview copy is a 7-line duplicate). | #261, #1100 |
| 28-2 | Medium | Confirmed | theia/extension/src/node/map16-decode.ts:68 | The Theia backend imports `vramFromChars` from `src/rom/model/chars/CharFactory`. That file imports `PSwitchAlternateBehavior`, which imports `editorStore`, which imports `reactive` from `@vue/reactivity`. The backend carries a Vue UI store, and `@vue/reactivity` cannot be dropped. | Move the 7 `chars/*` files out of the legacy model folder and cut `editorStore` from `PSwitchAlternateBehavior`. Then drop `@vue/reactivity` from root `package.json`. | #261 |
| 28-3 | Low | Plausible | .github/workflows/ci.yml:117-120 | The "Compile extension" step builds 10 webpack configs for an unshipped extension. By the reviewer's reading of one CI run (2026-11-14, run 43571307064) it takes 50 s of the 114 s static job and needs a 4 GB heap. Timing and the 30,700-line total were not re-measured. | Delete per #1100 after the prerequisites in 28-1, 28-2, 28-4. Also drop the "Type-check test stub" step and the `NODE_OPTIONS` line. | #1100 |
| 28-4 | Low | Confirmed | theia/extension/src/node/spc-assets.ts:36 | `require.resolve('@smwcentral/spc-player/dist/spc.js')` resolves from the root `node_modules`. The package is declared only in root `package.json:240`, not in the Theia extension. Nothing is broken today; trimming root dependencies with the reference tree would silently break Theia's SPC player. | Declare `@smwcentral/spc-player` in `theia/extension/package.json` before trimming root dependencies. | none |
| 28-5 | Low | Confirmed | src/rom/OverworldLoader.ts:116-118 | `readOwBaselineLevelIndex` returns the raw LDA operand at `$0096CC`, which is `MainMapLvls + TitleScreenLevel` = $EB, not a level index. `CODE_05D8A2` subtracts $24 first (`bank_05.asm:7216-7222`). The reference viewer then calls `getLevelRawData(0xEB)` (OverworldViewerProvider.ts:145-148), reading slot $0EB instead of $0C7. The unit test (`OverworldLoader.areas.test.ts:56-60`) writes $C7, a byte vanilla never holds, so it cannot catch this. The doc comment above it still holds an unfinished thought ("wait that's not right"). Shipping decodes it correctly. Reference-only code; no user sees it. | Dies with the tree. Keep the `OW_ADDR` constant: `SmashLanding.ts:54` uses it (the reviewer said it goes dead; the verifier corrected that). | none |
| 28-6 | Low | Confirmed | src/webview/romMap/main.ts:161 | The ROM Map catalog row labels `LevelMusicTable` at `$0584DB` as 512 bytes ("512 levels"). The table is 8 bytes (`bank_05.asm:513-521`; `src/rom/MusicData.ts` says 8). The other 504 bytes are the start of the level loader, painted as "music". Unshipped. | If the catalog is kept or backlogged, fix the size to 8. Otherwise it dies with the tree. | none |
| 28-7 | Low | Plausible | src/webview/mapEditor/main.ts:3980-4003 | `cmdAffectsL1` and `cmdAffectsL2` contradict their own comments and the scroll tables. The L1 table (`bank_05.asm:4518-4534`) has handlers for cmds 0, 1, 4, 5, 8, A, B, C, but the comment says only 1 and C. The L2 code excludes only 0 and 7 although the comment also excludes 5 (index 5 is `Return05BC49`). The effect on tab visibility was not traced. D140 A already drops the scroll panel. | None needed if the tree is deleted. If any of it is ported, read the tables instead of restating them. | none |
| 28-8 | Low | Confirmed | src/webview/mapEditor/main.ts:1565-1576 | `horizontalScrollPixelShift(3)` returns null, but `CODE_00F79D` (`bank_00.asm:13727-13735`) shifts by 1 for setting 3, as for 2. Vanilla `DATA_05D720` holds only 0 to 2, so it matters on hacks only. | Dies with the tree. | none |
| 28-9 | Low | Plausible | src/providers/MapEditorProvider.ts:98 | Five sites read sprites with `rom.readAt(ptr, 0x200)` (170 entries): MapEditorProvider.ts:98,344, EditSession.ts:197, MapBuilder.ts:162, L3Smash.ts:29. A longer stream is cut at 170 entries, and `deleteSprite` would then write only the parsed part plus the terminator. The delete consequence was not run. Shipping reads to the terminator (`map-sprites.ts` `readStream`). The `L3Smash.ts` comment "128 sprites fit" is wrong (it is 170) but harmless: it reads only and refuses a stream with no terminator. | Dies with the tree. Correct the L3Smash comment if the file stays. | none |

## Patterns

- Five reference-only providers or webviews read vanilla constants where shipping reads from the ROM or refuses: `STOCK_COL1` (`PaletteLoader.ts:357`) passed at `GfxViewerProvider.ts:132`, `TilesetCompareProvider.ts:149,238`, `OverworldViewerProvider.ts:155`; `SPRITE_TILESET = 0x11` hard-coded at `OverworldViewerProvider.ts:78`; `?? 0xeb` and `?? 0` fallbacks. All break `rom-interpretation.md` item 4 and show the tree is a poor oracle. They matter only as a reason not to port from it. Source: reviewer reading, not separately re-run by the verifier.
- Every reference provider reads the base ROM from disk, never the working copy, the opposite of the CLAUDE.md rule that views read the working copy. Fine for a read-only viewer.
- `webpack.config.js`: 9 near-identical webview configs (293 lines) differing only in entry and filename. Dies with the tree.
- `src/webview/shared/hex.ts` (7 lines) duplicates `src/rom/hex.ts` (12 lines).
- The same RGBA and tile serialization is copied per provider (GFX, palette, map editor, twice in one function). Dies with the tree.
- Dead files inside the tree: `src/webview/audioEngine/main.ts` (144 lines, no webpack entry) and `src/index.ejs` (22 lines, referenced nowhere).
- Named pattern proposed: delete the tree in one PR, as #1100 item 2 already says. Sites replaced: `src/providers/`, `src/webview/`, six src-root files, 101 reference-only core files, 10 webpack configs, 2 CLAUDE.md files, the vitest `vscode` alias and stub, 35 test files (about 361 cases, about 4% of 8,372 by regex; a further 83 files touch reference-only modules). Estimated removal: about 30,700 lines of source, one CI step, 9 root devDependencies, plus `@vue/reactivity` after 28-2. These counts are the reviewer's, not re-checked by the verifier.
- Knowledge that exists only in the tree (the reviewer's loss list). Two items have real design content and should be pointed at from open issues before deletion: (1) sprite and object edit ops (`LevelEdits`, `EditStack`, `EditSession`, `levelsSharingSprites`), needed by #1116 and #22; (2) the emulator level-launch spike (`encodeOverride`, boot patch sites, demo freeze, title savestate cache, WRAM discovery), needed by #1142. The rest (ROM Map region catalog, Level Graph, Tileset Compare, ROM Stats, overworld events and warps UI, level header panel with overrides, camera rectangle, minimap) is UI that the reviewer judged better rebuilt on the shipping model; scroll playback is already dropped by D140 A; header editing is #20.
- Four commits touched the tree after the archive was pushed on 2026-09-27: #419, #456, #590, #909. The archive refresh (#1100 acceptance 1) is not done.
- Root `package.json` fields that exist only for the reference: `displayName`, `engines.vscode`, `main`, `activationEvents`, the whole `contributes` block (5 commands, 9 custom editors, views), the `"//"` comment key, scripts `compile`/`watch`/`package`, and devDependencies `@types/vscode`, `@vscode/codicons`, `copy-webpack-plugin`, `css-loader`, `style-loader`, `ts-loader`, `webpack`, `webpack-cli`, `vscode-uri`. `tsconfig.json` also carries `types: ["node","vscode"]`.
- `expanderBrowserSafe.test.ts` guards the reference bundle against Node `crypto`. Retarget it at `theia/extension/src/browser` instead of dropping it, since nothing else guards the Theia frontend.
- Low, reference-only costs (not measured): `EditSession.layersFor` re-reads and re-decodes every IPS file per render; `MapEditorProvider._sendLevelData` posts the whole ROM (1 to 4 MB) on every re-render; three providers call `deriveOverworldEntrances(rom)` uncached.

## Measurements

| What | Number | Scope | Verifier re-ran |
|---|---|---|---|
| Reference tree size | 48 files, 16,322 lines | reviewer count at e6b19d1d | no |
| Core files only the reference reaches | 101 files, 14,382 lines | reviewer's import graph (relative imports only) | no |
| `npm run compile` in CI | 50 s of a 114 s static job | one CI run, 2026-11-14 | no (step and heap flag confirmed at ci.yml:117-120) |
| `tsc --noEmit` with and without the reference | 2.9 s vs 2.6 s | one machine, one run | no |
| `tsc -p tsconfig.webview.json` | 3.2 s | one machine, one run | no |
| Tests importing the tree | 14 files, 191 cases; union with whole-module tests 35 files, 361 cases | regex of `it(`, undercounts `.each` | no |

## Refuted or downgraded

- Reviewer: `@smwcentral/spc-player` declared only in root `package.json` is a Medium prerequisite. Verifier: true, but nothing is broken today; it is a latent hazard on trimming, so Low (28-4).
- Reviewer: 4.1 overworld baseline bug is Medium. Verifier: the code is confirmed wrong, but it is unshipped, so Low (28-5).
- Reviewer: `readOwBaselineLevelIndex` and its constant go dead on deletion. Verifier: `OW_ADDR` is still used by `SmashLanding.ts:54`, so only the function dies.
- Reviewer: scroll helpers are wrong against the ASM (4.4). Verifier: the mismatch with the tables is real but its effect on tab visibility was not traced, so Plausible. The verifier also put the comment at lines 3965-3975, not where the reviewer quoted.
- Reviewer: the recommendation to delete after 5 steps. Verifier: confirmed, but it restates D100 and #1100; it adds only the spc-player and chars prerequisites.
- No finding was dropped. File:line was re-checked at this commit for 28-1, 28-2, 28-4, 28-5, 28-6, 28-8, 28-3; they match.

## Still open from earlier reviews

- D1 (2026-11-13): two rendering architectures share `src/rom/model`; the legacy one serves only the reference. Still present; #1100.
- T13 (2026-11-13): the reference extension costs about 50 s and a 4 GB heap per PR, and is the only type-check of `src/webview`. Still present.
- 2026-11-05 review and #261: shipping frontend imports the reference tree, and the backend reaches `@vue/reactivity`. Both still present (28-1, 28-2).
- #1100: open since 2026-10-17, ruled; archive refresh not done.

## Not covered

- `mapEditor/main.ts` was not read line by line; other webviews were read by header, function index and grep. `webviewUtils.ts`, `SmwFileSystemProvider.ts` and most of `EmulatorPreviewProvider` were not read in full.
- `npm run compile` and webpack were not run. The share of the 9-minute unit-test job spent on reference tests was not measured.
- ROM Map `freeSpace` rows, the `0x0DE191` and `0x05F800` rows, and the EmulatorPreview scenario patches were not checked against the disassembly.
- Whether `build/icons/*/unmute.svg` and `mute.svg` are used by the Theia app was not checked.
- Test counts and line totals were not re-checked by the verifier. The import graph resolves relative imports only.
