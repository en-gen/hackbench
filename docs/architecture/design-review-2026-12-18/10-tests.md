# Tests: test/**, vitest configs, Playwright, support, gates, docs/testing.md

The reviewer read all four vitest configs, the CI test jobs, the support helpers and docs/testing.md (parts), sampled about 35 unit files, and delegated the 15 largest unit files, all 44 gate files and the Playwright suite to three sub-agents. Repo-wide counts came from scratch scripts (pattern counts, 6-line clone windows, the import closure of `theia/extension/src`). A verifier then re-checked each claim, ran one probe against the real `findRegistrationOffences`, and graded the findings. I reopened the code for every High and Medium item at e6b19d1d. Evidence limits: nothing was run in the app, no full suite, Theia build or Playwright run; per-file timings are single-file runs on one Windows machine with the corpus present; about 450 mid-size unit files were covered by counts only; the private validation repo workflows were not reachable.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 10-1 | High | Confirmed | `.github/workflows/ci.yml:244-256`; `test/suite/unit/Map16WriteGate.test.ts:262`, `MusicServer.synthetic.test.ts:21`, `ProjectServer.dataBanks.test.ts:26,60`, `ProjectServer.loadMaps.test.ts:43`, `ProjectServer.mapDetails.test.ts:113`, `ConnectionDi.test.ts:38`, `appIconWindow.test.ts:20`, `OverworldDecode.test.ts:295`, `RomReadBounds.test.ts:131` | Nine test files skip on `theiaInstalled`. The `unit` job installs no Theia, and the Theia job names only 3 files, so these 9 never run in CI. A regression in the Map16 write-gate service or the Music service refusals stays green. | Make the Theia job run every file that defines `theiaInstalled` (generate the list with `git grep -l`, or use a `*.theia.test.ts` suffix). Copy the `HB_REQUIRE_THEIA` tripwire into each. | none (#1387 was the earlier one-file version, closed) |
| 10-2 | Medium | Confirmed | `test/suite/gates/testRegistrationGate.test.ts:58-70,140-150` | The gate that protects CI skip honesty misses 7 shapes. The verifier's probe got 0 offences for `.filter(present)` loops, `.filter(hasRom).forEach`, `romPresent && it(...)` and a `statSync` guard (a plain `if (romPresent)` control got 1). No test file uses these shapes today, so this is a guard hole, not a live loss. | Replace the regexes with a TypeScript AST pass that taints any binding reaching a disk call and flags registration inside a tainted loop or short-circuit. | none |
| 10-3 | Medium | Confirmed | `test/suite/unit/model/RehydrateBuildGraph.test.ts:148,157,171,181,191,211,227,238,245,270,279,328` | 12 tests assert only `expect(map).toBeDefined()` under names that claim behavior (for example "uses marioStartPx.x"). Any branch outcome passes. The module is reference-only code. | Assert the effect (L2 preset type, start X, scroll simulator present or null), or delete with the module. | none |
| 10-4 | Medium | Confirmed (mechanism) | `theia/browser-app/test/map16-view.spec.cjs:1014-1020,1527-1530`; `gfx-view`, `palette-view`, `overworld-view` specs; hook only at `theia/extension/src/browser/map-view-widget.tsx:973` | Only the map view exposes a `data-drawn` hook. The other four canvas views use 111 `waitForTimeout` calls (37+30+34+10, exact count) before pixel reads. No flake was shown. | Add a `data-rendered="<generation>"` attribute to each canvas view and use `expect.poll`. | none |
| 10-5 | Medium | Plausible | `theia/browser-app/test/map-scroll-perf.spec.cjs:228-231` (bounds p95 25 ms, max 40 ms, frozen span 66 ms) | Wall-clock frame thresholds sit in the functional suite. Thresholds exist as stated; flake was not shown. | Keep the `displayBuilds === 0` assertions here and move timing bounds to `perf/`. | #1099, #973 (related) |
| 10-6 | Medium | Plausible | `src/rom/model/**`, `MapBuilder`, `rehydrate`, `scrollSim`, 13 scroll test files, 27 `*Appearance` tests | Tests of code the shipping app never loads. By import closure (an estimate): at least 31 files (5,811 lines) import only unreached modules, and at most 111 files (24,795 lines) import at least one. `MapBuilder`, `rehydrate` and `serialize` are imported only by the reference extension (verifier grep). Line totals were not re-derived. | Product call: delete with the reference stack, or wire into the app. Meanwhile exclude unreached modules from the coverage `include` (`vitest.config.ts:39`). | none (overlaps 2026-11-13 D2/D3) |
| 10-7 | Low | Confirmed | `theia/browser-app/test/map-view.spec.cjs:2295-2300`; `screenshots.spec.cjs:114-119` | "A map draws all of its screens" is `toHaveCount(20)` on canvases, but `openMap` waits for `data-drawn` on the first canvas only, so 19 blank canvases pass. The screenshot gate is a >5,000 byte check over a directory that is never cleared. (`activity-bar.spec.cjs:67` was not checked.) | Poll `data-drawn` on every canvas. Clear the screenshot directory in `beforeAll` and require pixel variance. | none |
| 10-8 | Low | Plausible | `theia/browser-app/test/map-view.spec.cjs:1223-1226,1580-1583,1785` | Three map-view tests skip whenever `HB_ROM` is set. The skip is deliberate (pinned numbers are vanilla's). It only loses coverage if the runner points `HB_ROM` at vanilla, which is unproven: no public workflow sets it. | Gate on the loaded ROM's SHA-256 matching the vanilla pin. | none |
| 10-9 | Low | Confirmed | `test/suite/gates/lintGate.test.ts:96-97,234-236,342-345` | The gate checks only `toContain('--max-warnings 0')`, so a script ending `|| true` passes. The header (:10-12) says flags come from package.json, but :97 hardcodes them. | Build argv from `pkg.scripts.lint`, or assert the whole script string. | none |
| 10-10 | Low | Confirmed | `test/suite/gates/contentGate.test.ts:657-661,960` | `catch { return }` on symlink failure ends the test as passed. Bites only on Windows without symlink rights; CI is Linux. | Use `ctx.skip()`, as `contentGateRomWindows.test.ts:480` does. | none |
| 10-11 | Low | Confirmed | `test/suite/gates/expanderBrowserSafe.test.ts:14,119` | `NODE_ONLY = /^(node:)?crypto$/` while the title says "reaches no Node-only module". Whether `fs` would show in the walked graph was not checked. | Use `builtinModules`. | none |
| 10-12 | Low | Confirmed | `test/suite/gates/playwrightPortGate.test.ts:22-23,48` | The regex needs `HB_PORT`, so `HB_RECONNECT_PORT \|\| 3100` (`reconnect.spec.cjs:20`) is missed. It scans only `*.spec.cjs`, so `test/demo.cjs:27` and `perf/support.cjs:10` (`HB_PORT \|\| 3000`) are never read. | Widen the regex and scan every `.cjs` under `test/` and `perf/`. | none |
| 10-13 | Low | Confirmed | `test/suite/unit/LevelStart.synthetic.test.ts:323-332` | `world()` builds a 4 MB ROM 256 times, once per opcode. Earlier review T3 measured 321 s under coverage. | Build once; write, assert and restore the byte per opcode. | none (earlier T3) |
| 10-14 | Low | Plausible | `test/suite/support/corpus.ts:50` | `freshRom` reloads the ROM each call (436 call sites), discarding every `WeakMap<RomFile>` cache in `src/rom`. Cost not measured. Four private memo helpers already exist. | Add a memoized `readOnlyRom(name)` for read-only tests and delete the private copies. | none |
| 10-15 | Low | Plausible | `test/suite/unit/SpriteReport.test.ts:877-928`; `MapScreenL2.test.ts:871,923`; `MapSpritesInterp.test.ts:781,800` | Hot files, single-file runs on one Windows machine with corpus: `SpriteReport` 132 s (89 s in one test), `MapScreenL2` 39.5 s (35 s in four copies of one 512-slot sweep), `MapSpritesInterp` 20 s. The verifier did not reproduce timings. | One sweep per ROM in `beforeAll`; 3-capture subset or nightly for `SpriteReport`; template git repo copied per test. | #745, #485 (related) |
| 10-16 | Low | Confirmed | `test/suite/unit/scrollSim_122.test.ts:52-64` | `activeFrames` can end at 0 after identical first rows, so only row 0 is checked. A small real gap in the capture loops. | `expect(cap.length).toBeGreaterThan(K)` beside each loop. | none |
| 10-17 | Low | Confirmed | `docs/testing.md:411`; `.gitattributes:3` | Doc says test files use CRLF, but `* text=auto eol=lf` is set. Misleads mutation planting. | Fix the sentence. | none |
| 10-18 | Low | Confirmed | `theia/browser-app/test/start-test-server.cjs:77-86` | `main()` prints the URL before the server is up (no `wait: true`), so the first `goto` can be refused. | Pass `wait: true`. | none |
| 10-19 | Low | Plausible | `theia/browser-app/playwright.perf.config.cjs`; `perf/support.cjs:10` | Default `HB_PORT \|\| 3000` could hit a real app. `isolateAppData()` refuses an unreferenced `HB_APP_URL`, so only the no-`HB_APP_URL` default is exposed. | Require `HB_APP_URL` in the perf config, as the e2e config does. | none |

## Patterns

- Same setup written per file (reviewer counts, repo-wide scans): 88 local ROM or cart builders in 72 files, 122 hand pokes of the map byte at `$7FD5` in 76 files, 44 4 MB allocations in 32 files. `test/perf/support/mockLoRom.ts:8-12` and `support/syntheticCart.ts:23` already do this. A shared `support/blankRom.ts` would save about 1,000 lines (reviewer estimate; the 15-largest-files sample measured 8%).
- 300 `if (!r.ok) throw` guards in 91 files and 234 `if (...) expect(` lines in 92 files. A `mustOk(r)` / `mustRefuse(r, re)` helper in `support/result.ts` would remove most of them.
- Per-map data in code form: 12 `scrollSim_*` files (1,421 lines, seed object copied twice per file) become one `describe.each` table, about 1,100 lines saved. 27 `*Appearance` files (5,803 lines, `syntheticChar` defined in 10 files) could save about 800 lines of helpers plus about 40% of each file, but see 10-6.
- Playwright boot preamble (`GET_SVC`, `APP`, `beforeEach`, `afterEach`) copied into 57 of 58 specs, 2,032 lines. A `test/fixtures.cjs` with `base.extend` saves about 2,300 lines. All specs reach into Theia's private `_bindingDictionary`.
- Playwright sleeps: 289 `waitForTimeout` (62 four-second ones in `beforeEach`) plus 32 promise sleeps. `multi-window.spec.cjs:96-98` already waits on the real condition. A shared fixture and `eslint-plugin-playwright` (`no-wait-for-timeout`, ratcheted) would cap it.
- Byte helpers redefined: `le16`/`le24` in `support/le.ts` against `word`/`long` in `support/asm65.ts:61-63`, `long` redefined locally in 6 files, 30 local `hex` helpers. One `support/bytes.ts`.
- Gate helpers: 7 tree walkers, two different `installGate`s (`contentGate:463`, `contentGateRomWindows:39`). `support/walk.ts` and `support/spawnNode.ts`.
- `lintGate.test.ts:24-28` writes fixtures into the repo, which forced `__fixtures__` skips into 4 walkers and a doc rule. ESLint `--stdin-filename` is already used at :283, so moving every fixture to stdin retires 4 skips.
- Sibling inconsistency: `loadMesenFixture.ts:48-49` hardcodes a OneDrive path while every other external input goes through the corpus helper.
- Folded Low gate items (Plausible or small): `dependabotAutoMerge.test.ts:63` counts only `gh pr merge --auto`; `codeqlWorkflowGate.test.ts:19` needs adjacent lines, so `types: [closed]` after `branches` passes; `playwrightAppDataGate` proves the config, not the specs; `hooksGate` has no test of `set-hooks-path.cjs`; `ciGate.test.ts:65` never reads `ci.yml:46`; `protocolHookGate.test.ts:177` hardcodes two protocol names.
- Folded Low test-quality items: 80 `toBeDefined()`-only assertions in 46 files, 64 `.not.toThrow()` in 41 files, 67 `console.log` calls on green runs in 20 files, `ci.yml:142` and `loadTimeout.ts:4` restate the 60 s floor with nothing tying them, 2 permanent `it.skipIf(!c.rect)` rows at `ObjectExpander.test.ts:1978`, capture count 2088 pinned in two files (`spriteGrade.captures.test.ts:208`, `SpriteReport.test.ts:921`).
- Config duplication: `vitest.config.ts`, `vitest.corpus.config.ts` and `vitest.timing.config.ts` restate the `vscode` alias, `environment` and `globalSetup`; `vitest.perf.config.ts` lacks the alias. `tsconfig.test.json` covers only a slice of `test/`, yet `npm test` (`package.json:199`) looks like the full check.

## Measurements

| What | Number | Evidence scope |
| --- | --- | --- |
| Test tree size | 631 files, 142,449 lines (112,791 code, 16,643 comment, ratio 0.15) | Reviewer script, this commit |
| Playwright | 58 specs, 29,307 lines | Reviewer count |
| Exact 6-line clone share | 3,001 of 89,352 normalized lines (3.4%) | Reviewer script, `dup.cjs` |
| `waitForTimeout` in the 4 canvas specs | 111 (37+30+34+10) | Verifier re-ran, exact match |
| `freshRom` / `RomFile.load` call sites | 436 (reviewer said 437) | Verifier recount |
| Hot-file times | 132 s, 39.5 s, 20 s | Reviewer sub-agent, one machine, not re-run by verifier |
| Probe of `findRegistrationOffences` | 7 shapes give 0 offences, control gives 1 | Verifier re-ran the real function (esbuild bundle) |
| Unreached-module test lines | 5,811 to 24,795 | Import closure estimate, grep cross-check only |

## Refuted or downgraded

- H2 (reviewer High): Medium. Real guard hole, but no current file uses those shapes, and the gate's "corrected shape" at :542 uses `skipIf(!present(f))`, not `.filter(present)`.
- H3 (reviewer High): Low and unproven. The skip is deliberate and no public workflow sets `HB_ROM`.
- H4 (reviewer High): Medium. The mechanism is true, but no failure was shown.
- H5 (reviewer High): Medium. Thresholds exist; flake not shown.
- M-B2 (`if (r.ok) expect` unguarded): the two named sites are not silent drops. `LineGuidedDraw.test.ts:261` has an `else` that asserts, and `CollisionProbe.corpus.test.ts:311` is an if/else-if chain with an assertion in each. The 234 count was not checked.
- M-B3 (loops with no ran-once guard): `SIG` is a fixed array, so the empty case is theoretical. Only `scrollSim_122` is a real small gap (10-16).
- M-B5 (nested `skipIf`): the sites are `it.skipIf` inside `describe.skipIf`, and the doc bans nested `describe.skipIf`. That an inner `it.skipIf` ends `pending` was not shown.
- M-B8 (plant runs only with a ROM): the oracle is an engine-vs-interpreter diff over real maps, so a synthetic plant needs a different test, not a port. Low.
- M-B9 (ROM policies disagree, 11 specs): about 7 specs have no skip (music-view and sfx-explorer do have checks). Low.
- M-B7: Low, not Medium (verifier range Low to Medium).
- M-G3 (publicRunnerGate denylist): `runs-on: [linux, x64]` does not select a self-hosted runner, and expressions are already flagged. Bypass is weak.
- M-G1, M-G2, M-G6: Plausible only, Low. M-G2 overstated "anywhere"; the regex needs adjacent lines.
- M-G4, M-G5 downgraded from Medium to Low (gate gaps with no live miss shown, except the `HB_RECONNECT_PORT` form).
- Reviewer counts of 5 High, 30 Medium, 36 Low reduce to 1 High, 5 Medium, 13 Low listed.

## Still open from earlier reviews

- T1: Playwright never runs automatically before merge (manual `e2e-dispatch.yml`). A ROM-free Playwright subset (41 tests in 6 specs, reviewer count) is the cheap partial fix.
- T2: 23% of unit cases never run in CI; `SerializeSynthetic.test.ts:118-179` still gates seven synthetic blocks on `!vanillaRomPresent`.
- T3: `LevelStart.synthetic.test.ts` 4 MB per opcode (now 10-13).
- T4: the test tree is not type-checked (#316).
- T5: no gate that the core imports no shell or that the browser imports no Node; `expanderBrowserSafe` checks only `crypto` (10-11).
- T6: `workingCopyGate` globs only `*-server.ts` and matches text.
- T9: fixed sleeps in Playwright; still no spec uses `hb:shell-ready`.
- T10: results depend on an unversioned folder (`SpecialMaps.test.ts:21`, `corpusResolver.test.ts:107`).
- T12: about 11% of `test/` tests tooling.
- 2026-11-13 D2/D3: reference stack and sprite table engine (overlaps 10-6).
- 2026-11-13: "115 hand-rolled synthetic ROM builders in 69 files"; today 88 in 72 files plus 122 pokes.

## Not covered

- About 450 mid-size unit files, seen only through repo-wide pattern counts.
- Full-suite timing and CI job timings; no committed timing data was found.
- The private `en-gen/hackbench-validation` workflows (nightly, `MAX_SKIPPED`, `corpus-nightly.yml`).
- `test/suite/support/*` builders (`syntheticSpriteRom.ts`, `syntheticGfxCart.ts`, `clusterPathStandIn.ts`, `l1Differential.ts`) read by exports and heads only.
- The `theia/browser-app/perf/*.cjs` suite, and the not-verified Low items (P2 to P9 detail counts, S1 to S8, L-B1 to L-B4, D-2 to D-8, D-10 to D-12, the 234 conditional-expect count, `activity-bar.spec.cjs`).
