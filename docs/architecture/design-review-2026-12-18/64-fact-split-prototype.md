# Fact-split prototype: what a read-set fact store buys for "re-open a map after an edit"

The reviewer built a throwaway prototype (nothing in the repo was edited) that patches the shipped `theia/extension/src/node/map-*.ts` code in memory and measures the backend work of re-opening a map after one edit: model, every screen, sprites, block contents. Three variants: V1 shared RomFile per bytes, V2 fact store with model split, V3 V2 plus sprite-run split. Maps 0x105 and 0xF7, 5 runs each, a SHA-1 digest of the replies against a cold recompute. The verifier re-ran base and V3 on 0x105 (3 runs, 6 edits) and two 0xF7 edits, plus the planted-defect check. Evidence limits: vanilla ROM only, one machine shared with many other node processes (baselines moved 1.9x between sessions), backend only (no RPC, no browser, no app run), one edit per run, no undo chains, no hack ROMs. V1 and V2 timings were not re-run by the verifier.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 64-1 | Medium | Confirmed | `theia/extension/src/node/map-sprites.ts:1302` (replies keyed by bytes identity; same shape in `map-screen.ts`, `map-block-contents.ts`) | Any edit hands out new bytes, so a map re-open recomputes everything, even when the edit was in another level's stream. Prototype: other-level edit 1277 to 66 ms as reported; the verifier's quiet-machine A/B was 668 to 57 ms on 0x105 (about 12x, not the reported 20x); graph-only recompute 42 to 66 ms reproduced. | Make the exit graph a fact and key the model, screens, sprites and blocks on the value of this map's slice of it (`via:<map>`). | #1102 (related, not the same) |
| 64-2 | Medium | Confirmed | `theia/extension/src/node/map-sprites.ts:903` (`interpDrawer`) and `compute` in the same file | The sprite stage (450 to 700 ms of every edit) reruns on palette, Map16 and GFX edits though the runs do not use colors. Prototype V3 on 0x105 (vanilla, one machine): 202, 258, 251 ms re-run by the verifier; the same-session base was about 660 ms, so the gain is 2.6 to 3.4x, not the reported 5 to 6x. | Split into a level seed fact plus one fact per sprite draw, keep rasterization (`drawSprites`) outside; about 20 lines of prototype code, 2 lines in `compute`. | none |
| 64-3 | Medium | Unverified | `theia/extension/src/node/map-screen.ts:115` (`drawPlanes`, called at 180 and 217) | On map 0xF7 the screens take about 1.6 s of every re-open that changes the model (13x redraw per 20-3), more than everything else combined there. An earlier probe (20-measure E2) measured 1637 to 247 ms for all screens. Not re-measured in this report. | Fix the `drawPlanes` redraw, independent of any cache. | none |
| 64-4 | Low | Plausible | `src/rom/sprites/interp/SpriteDispatch.ts:192` (`notWordTableJump`, used at 241) | Memoizing it in `RunCache` was claimed to cut the sprite stage by 26 to 50 % in an earlier probe (20-1); not measured here. | Add the memo (about 10 lines) before building any store. | none |
| 64-5 | Low | Confirmed | `src/rom/PaletteAnimationDetect.ts:357`, `src/rom/YoshiWings.ts:123`, `src/rom/SpcBuilder.ts:655` | Three readers take the whole ROM through `rom.buffer`. A read-tracking store would count each as "reads everything". None appeared in the 0x105 or 0xF7 facts. (`TileProbe.ts:158` only reads `.length`, in `src/rom/collision/`.) | Route through one tracked byte read when 46-1 lands. | none |

## Patterns

- Shipped caches key on bytes identity (`WeakMap<Uint8Array, ...>`), so any edit invalidates all of them. Fact splits in this prototype needed 17 facts for the model plus a seed and one fact per sprite draw. The model split itself saves little time (31 to 85 ms) but gives dependency precision: a palette edit invalidates only `rompal`, Map16 only `m16`, GFX only `vram`.
- Per-RomFile memos: about 12 `cachedByVersion(` call sites in `src` and 16 `new WeakMap<RomFile` (verifier's grep; the reviewer said 13 and 15). A memo filled inside fact A hides its reads from fact B, so a shared RomFile conflicts with read-set recording until the memos carry read-sets (46-3). The prototype used a new RomFile per fact computation, which is a large part of the V3 first-open penalty.
- One shared RomFile and SmwRom per working-copy bytes: 7 changed lines in 3 map files plus the registry change (`romFileOf`). Reported gain 8 to 18 % per edit (not re-run; the verifier called it within noise here). Overlaps #1102.
- Recording hooks: 17 changed lines in 6 files (`RomFile.ts`, `SpriteBus.ts`, `Guards.ts`, `interpret.ts`, `Machine.ts`, `BytePattern.ts`) plus a store of 206 lines. A named "tracked read" primitive on `RomFile` would replace the seven `.buffer` data sites.
- Draws keyed on the WRAM bytes they read (`SpriteBus.inputs`) would keep sprite draws across an own-stream edit: ceiling arithmetic only, 460 ms to roughly 10 to 30 ms, not built.

Recommended order from the report, with gains as reported unless noted: (1) memo `notWordTableJump`; (2) one tracked read primitive; (3) one RomFile per bytes; (4) fact store with the exit graph and `via:<map>`; (5) sprite seed plus draw split; (6) split `buildL1Inputs` into loader calls; (7) `drawPlanes`; (8) cursor-parse level streams (46-2); (9) key draws on WRAM reads; (10) per-screen dependencies.

## Measurements

Reviewer's V3 versus base, median ms, backend only, vanilla, one loaded machine. "Verifier" column is the verifier's same-session re-run.

| Map, edit | Base (reviewer) | V3 (reviewer) | Base (verifier) | V3 (verifier) |
|---|---|---|---|---|
| 0x105 palette word | 1239 | 201 | 679 | 202 |
| 0x105 Map16 word | 1246 | 261 | 664 | 258 |
| 0x105 GFX rewrite | 1258 | 254 | 655 | 251 |
| 0x105 own stream byte | 1289 | 717 | 649 | 716 and 868 |
| 0x105 other level byte | 1277 | 42 | 668 | 57 |
| 0x105 sprite table byte | 1197 | 534 | 670 | 552 |
| 0xF7 Map16 word | 3247 | 1684 | 2371 | 1883 |
| 0xF7 other level byte | 3905 | 45 | not re-run | 48 |

Not re-run by the verifier: all V1 and V2 columns, the stage splits, first-open times (0x105 base 706, V3 1003 ms; the V3 sprite split makes the first open about 300 ms slower), read-set sizes. Digests: 0 mismatches in the verifier's re-run of base and V3 (0x105 six edits times 3 runs, 0xF7 two edits). Planted defect (`PLANT=1`, 0xF7 sprite table edit) reported `mismatch=[sprites]`.

## Refuted or downgraded

- "Other-level edit is 20 to 30x faster": downgraded to about 12x on a quiet machine (668 to 57 ms); the baseline was taken under load.
- "Palette, Map16 and GFX re-open 1.0 to 1.26 s down to 0.20 to 0.26 s": downgraded to 2.6 to 3.4x; V3 numbers reproduced, base was 0.65 to 0.68 s.
- "Own-stream edit 1289 to 717 ms": near zero or negative gain on a quiet machine (base 649, V3 716 to 868).
- "Sprite-table edit 1197 to 534 ms": about 1.2x; the edit changes no reply on 0x105.
- "0xF7 Map16 3247 to 1684 ms": 1.26x on re-run (2371 to 1883), not 1.9x. Direction holds.
- "13 `cachedByVersion` memos and about 15 WeakMaps": slightly off, 12 and 16 by grep.
- Soundness is not shown. `vhash` skips functions and caps depth at 60, so a change only inside a function or deeper is treated as equal and the stale object kept. Two of the six 0x105 edits change no reply, so a wrongly kept fact cannot show on them. "0 mismatches" over 11 single-edit vanilla cases should not drive a real design.
- Kept as plausible, not re-run: V1 gain of 8 to 18 %, recording hooks costing nothing (706 vs 708 ms first open), V3 first-open 300 ms penalty.

## Still open from earlier reviews

- 20-1: memoize `notWordTableJump` in `RunCache`.
- 20-3 and 20-measure E2: `drawPlanes` 13x redraw.
- 46-1: one tracked byte read plus scan primitive on `RomFile`.
- 46-2: cursor-parse level streams (graph window overlap, 31.7 MB copied per model).
- 46-3: per-RomFile memos need read-sets.
- 13-1, 05-2, 20-6: one RomFile and SmwRom per working-copy bytes.
- 20-4, 20-5, 07-1: rasterization off the UI thread and smaller replies.
- Related existing issue: #1102 (one shared computed ROM state per layer version), not cited by the reviewer.

## Not covered

- Frontend paint, `composeScreen`, canvases, base64 decode, RPC and JSON size (17 to 50 MB per open), `WorkingRomRegistry.get`, the `rom-changed` path, any Playwright or in-app number.
- Map start, collision, details, palace icons, Map16 and GFX explorers, overworld, music.
- Hack ROMs (patched code, relocated routines, HiROM, copier headers, length changes), multi-edit chains, undo and redo array identity, eviction and memory, concurrent opens, flag variants.
- Per-level split of `buildLevelExitGraph` and per-screen dependencies: not prototyped.
