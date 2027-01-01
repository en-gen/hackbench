# Test quality, slice A (first half of test/ by path, ending at test/suite/unit/MusicData.test.ts)

Reviewed 314 files (about 63,000 lines; 239 are `*.test.ts` with about 3,500 test blocks) by reading about 25 files fully and running scripted scans over the rest (zero-expect blocks, weak matchers, skip counts, duplicate windows, import-graph coverage). Single-file vitest runs only, on one machine with the ROM present (so 0 skipped locally; CI has no ROM). The verifier re-ran an instrumented copy of GfxLayers.differential and re-opened the AnimationLoader and EntrancePositionGate claims. No mutation runs, no no-ROM counts, nothing run in the app. I re-opened the cited code at e6b19d1d; line numbers below are corrected where they drifted.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 25-1 | Medium | Confirmed | test/suite/unit/AnimationLoader.test.ts:170-251 | The "A/B compare our VRAM chars vs Mesen dump" test counts mismatches and only logs them (:250). If the Mesen dump is missing it logs and returns (:173-175). It cannot fail on any mismatch. | Assert the mismatch count (`toBe(0)` or the known pinned count) and gate on the dump with `skipIf` instead of returning. | none |
| 25-2 | Medium | Confirmed | test/suite/unit/AnimationLoader.test.ts:64, 127, 150, 253, 280 | Five more tests have no `expect` in the body; they are console dumps registered as tests and pass unless the loader throws. With 25-1, 6 of 13 tests in the file assert nothing (expects exist only at lines 36-124 and 314-329). Verifier rated this Low-Medium. | Turn each dump into an assertion on the printed values, or delete it. | none |
| 25-3 | Low | Confirmed | test/suite/integration/mapBuilder.test.ts:23, 42, 68, 74; test/suite/integration/smwRom.test.ts:15 | `toBeTruthy()` on objects only proves the call returned. Two tests (:36 Iggy's Castle, :47 Yoshi's Island 4) are `not.toThrow()` and nothing else. smwRom:15 `expect(rom).toBeTruthy()` is the same. Both files are ROM-gated. The reviewer's wider claim (whole integration directory has no CI cover) was overstated, see Refuted. | Assert one concrete field per test (tile count, level name, pointer value). | none |
| 25-4 | Low | Confirmed | test/suite/unit/GfxLayers.differential.test.ts:95-97 | The blanket `catch {}` ("a refused edit is fine") hides a large refusal rate: the verifier measured 47 of 240 steps refused (about 20 percent, instrumented copy, one machine). The walk is not empty (stack reached 19 layers). There is still no count assertion on accepted edits (`expect(problems)` at :117 is the only check). | Count accepted appends and assert a floor; catch only the specific refusal error; find out which op is refused. | none |
| 25-5 | Low | Confirmed | test/suite/unit/EntrancePositionGate.synthetic.test.ts:96 | `expect(v.l3?.camYPx).toBeDefined()` is a tautology: `camYPx` is typed `number` (L3Model.ts:64) and always assigned (L3Model.ts:223). The next line asserts the real value. | Delete the line. | none |
| 25-6 | Low | Plausible | test/suite/unit/LevelParser.exitScreen.test.ts:89-90; AnimationSource.corpus pins (:22-23) | Pins (227 exits, 129 differing, a 16-hex digest) have no stated derivation, so a reviewer cannot tell why those numbers. Corpus-only. Verifier did not open these in depth. | Add a comment saying how the numbers were derived and when to re-pin. | none |
| 25-7 | Low | Plausible | test/suite/gates/legacyOverworldAreasGate.test.ts:34-40 | Asserts only `toEqual([])` over a walk of src/rom, with no "walk saw N files" check, so an empty walk would pass. Verifier did not trace it. | Assert the walk visited at least the known file count. | none |

## Patterns

- Gates and data loops are mostly sound: plant-and-fail twins exist, and loops carry count tripwires (workingCopyGate:34, noCopiedGameCode:160, exitScreen BASELINE_COUNT). The early `if (r.status !== 'ok') return` narrowing was always preceded by an `expect(...ok)` at all 9 sites checked. legacyOverworldAreasGate is the one sibling without a tripwire (25-7).
- Weak matchers: 110 lines of `toBeDefined`/`toBeTruthy`/`not.toBeNull` (33/18/59). Most are legitimate presence checks on optional objects. Worst files: MapScreenL3 (10), EntrancePositionGate.synthetic (8), MapScreen (7). `planeOf(...)toBeTruthy()` at MapScreen.test.ts:252/260 and `worldLocked toBeDefined` at MapScreenL3.test.ts:342/365 skip the payload.
- Console-only "tests": 39 `console.log` calls inside tests (AnimationLoader.test 20, launchTiles 9). Pattern to adopt: a log line in a test needs a matching assertion; a lint rule banning `console.log` in `test/**` would catch this class (about 39 lines to clean up).
- 43 files have every top-level block ROM-gated, so CI runs nothing in them (about 170 skip/runIf lines, about 25 are comments). Many are corpus-count tests that are corpus-only by nature; the verifier found unit twins for mapBuilder and smwRom.
- Text-pin test: dependabotAutoMerge.test.ts asserts 9 of 11 times that the workflow contains exact YAML lines. Deliberate per its header; it passes a semantically broken workflow that keeps the lines (Low).
- Type escapes: 113 `as never`, 7 `as any` in tests; they can hide signature drift (Low).
- Timeouts: 60 raised-timeout sites. 25 gate files use a uniform 30 s config. GfxLayers.differential:118 uses 60 s against 1.5 s local and 5.4 s CI (about 11x headroom); ConnectionDi:45 is 20 s.
- Duplicates: only 2 duplicate 8-line windows (both in MapScreen.test.ts); GraphicsDecoder:46/82 "blank tile" tests are near-twins. No real duplication problem.
- No-test product files (no vitest import, even transitively; Playwright specs not counted): largest are theia/extension/src/browser/map-view-widget.tsx (1,967 lines), map-explorer-widget.tsx (1,152), map16-view-widget.tsx (1,132), music-explorer-widget.tsx (873), emulator-widget.tsx (860), plus node/emulator-server.ts (181) and node/palette-server.ts (149), the only two backend servers with no vitest import. In the core, src/rom/EditStack.ts (102) and src/rom/OverworldAnimation.ts (76) have no direct test import; both are reachable only from the reference tree.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Test files scanned | 314 (239 `*.test.ts`, about 3,500 blocks) | static scan, one machine |
| Blocks with no expect | 36 found; 14 are helper-assert false positives; 6 real, all in AnimationLoader.test.ts | scan plus reviewer read |
| AnimationLoader.test.ts run | 13 passed, 0 skipped | single-file run, ROM present |
| mapBuilder / smwRom / GfxLayers.differential runs | 8/0, 7/0, 2/0 passed/skipped | single-file runs, ROM present |
| GfxLayers.differential refusals | 47 of 240 steps refused, stack reached 19 layers | verifier re-ran an instrumented copy, one machine |
| Files with no vitest import, even transitively | 72 of 404 scanned (100 not imported directly) | import-graph walk; Playwright not counted |

The verifier re-ran only the GfxLayers.differential measurement; the rest are reviewer numbers the verifier did not repeat.

## Refuted or downgraded

- "GfxLayers.differential can pass with 120 steps of nothing" (Medium, reasoned only): refuted by an instrumented run (47 of 240 refused, 19 layers built). Only the missing count assertion survives, Low (25-4).
- "integration/ directory is a Medium CI hole; 10 of 14 have no synthetic twin": overstated, now Low. mapBuilder has 5 unit twins (unit/model/MapBuilder*.test.ts) and smwRom has 4 (SmwRom.*.test.ts); the rest are corpus-count tests that are corpus-only by nature. Only two files with weak assertions remain (25-3).
- "AnimationLoader Mesen A/B is High": downgraded to Medium; it is a console-only comparison in a ROM-only unit file, not a gate.
- "Five other AnimationLoader console tests are Medium": downgraded to Low-Medium (25-2).
- Info: L1Interpret.leafSweep.nightly.test.ts never runs in the normal suite; confirmed but intentional (`**/*.nightly.test.ts` excluded at vitest.config.ts:25, run by vitest.corpus.config.ts). Not a finding.
- Verifier noted the reviewer's mapBuilder lines :25/:41/:49 do not match this commit; the real truthy lines are :23, :42, :68, :74 (corrected in 25-3).

## Still open from earlier reviews

None found. The reviewer did not read the 2026-11-05 or 2026-11-13 design reviews; the verifier checked them and found no mention of these test-quality points, and `gh issue list` showed no matching issue.

## Not covered

- Slice B (MusicData.* onward), and test/suite/unit/model/, which sorts after MusicData.
- About 214 of 239 test files were scanned by script only; 222 "expect only inside a loop or if" blocks were listed but about 20 inspected.
- No mutation runs; no no-ROM registered/skipped counts; Playwright specs not scanned for the no-test widget files.
