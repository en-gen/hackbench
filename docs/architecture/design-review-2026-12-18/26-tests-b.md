# Test quality, slice B (second half of test/ plus every Playwright spec)

Reviewed: the vitest files from `test/suite/unit/Project.test.ts` onward (274 files, about 65.9k lines, about 4,070 `it` blocks) and the 58 Playwright `.cjs` specs in `theia/browser-app/test/` (about 625 tests). Method: mechanical scans of every file, full reads of about 25 files and the key regions of about 10 specs, and one `HACKBENCH_ROMS=/nonexistent` vitest run on five ROM-leaning files (62 registered, 16 passed, 46 skipped). A second reviewer then opened the cited code for the Medium findings and re-read the CI file; I re-opened the cited lines at e6b19d1d. Limits: no Playwright, Theia build or full suite was run; counts come from naive brace-matching scans and are "about"; the private nightly workflow was not visible; vanilla-corpus behavior on the owner's machine was not run.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 26-1 | Medium | Confirmed | `test/suite/unit/sprites/SpriteEngineCartReads.test.ts:118` (and `:179`, `:265`); `test/suite/support/corpus.ts:46` | About 42 files (about 243 cases) are fully ROM- or fixture-gated with no synthetic twin, so CI (no ROM, `ci.yml:142`) skips them. The worst is the sprite engine trio (`SpriteEngineCartReads` 46, `WalkCycle` 35, `Equivalence` 18 cases), and `hasRoms()` is all-or-nothing, so one missing hack ROM skips all 99 even locally. Skips are registered and counted, not dropped. Counts not recounted by the verifier. | For each of the 27 ROM-only files build a 3 to 5 handler synthetic cart (as `SyntheticSpriteRomNoVanilla.test.ts` does) and keep the corpus file as the "real cart agrees" twin. | none |
| 26-2 | Medium | Confirmed | `test/suite/unit/scrollSim_capture.ts:193`; `test/suite/unit/scrollSim_cmd0c.test.ts:55` | `firstMismatch` and `detectActiveFrames` decide pass or fail for about 12 cases, and no committed test feeds them a wrong row. An empty `fields` list returns null (pass). In `scrollSim_cmd0c`, if rows 0 and 1 have equal Mario x,y, `activeFrames` is 0 and the case checks one frame (traced, not run). The captures also live in a per-user OneDrive default (`unit/fixtures/loadMesenFixture.ts:48`), so these files run on one machine. | Add a 20-line synthetic test for `firstMismatch` (one differing field returns a string; empty fields is rejected) and assert `activeFrames` is above a floor per level. | none |
| 26-3 | Medium | Confirmed | `test/suite/unit/model/RehydrateBuildGraph.test.ts:144` to `:322` (e.g. `:169`) | 12 of 17 cases end in `expect(map).toBeDefined()` under a `// Covers: ... branch` comment; `buildGraph` always returns `{ map }`, and the line-169 comment admits "If this doesn't throw". Same style: `model/BranchCleanup.test.ts` (12 "Covers:" comments), `model/SerializeSynthetic.test.ts` (7), `model/SerializeHelpers.test.ts:126,144,184` (softer: truthy check on a real value). 33 such comments in 4 files raise the CI coverage number without checking values. | Assert the value each branch decides (for example `marioStartPx.x` 72 appears in the header, absent gives 0), or delete the case. | none |
| 26-4 | Low | Confirmed | `test/suite/unit/SpcBuilder.test.ts:81`, `:89`, `:105` | Three cases have no `expect(`: two only `console.log` (the "ROM block headers look correct" case has an empty body), and the third writes files into `mkdtempSync` (line 108) with no `rmSync` anywhere in the file. ROM-gated, so it affects the owner's machine only. | Delete the three, or pin the sizes the earlier case already pins; add `rmSync` in an `afterAll`. | none |
| 26-5 | Low | Confirmed | `test/suite/unit/SubmapFlagGate.indexHooks.test.ts:165` | The refusal case asserts only `.not.toEqual([])`, so a refusal for the wrong reason passes; its sibling at `:170` checks the message. 8 such uses in slice B, and bare `toThrow()` 45 times in slice B (87 over the whole unit tree). | Assert a message fragment as at `:175`; pass an argument to `toThrow`. | none |
| 26-6 | Low | Confirmed | `test/suite/unit/QuietMarker.corpus.test.ts:87` | `it.each(IDS)` over 256 ids inside `describe.each([VANILLA, MAGIC])` calls `loadClasses(freshRom(name))` per case: 512 ROM loads to read one class each. ROM-gated, so CI never pays. Same shape in `RevealC7.corpus.test.ts:20,22` (12 cases). | Load once in a `beforeAll`, loop ids over the cached value. | none |
| 26-7 | Low | Confirmed | `test/suite/unit/cpu/SingleStep.test.ts:24` | Cases come from a fixed 256 x 2 opcode loop with `it.skipIf` per file (allowed by the repo rule), but a partial vector set is a skip, not a failure, so nothing proves the vectors were present when it last passed. 512 skips with no vectors. | One case asserting the vector-file count equals 512 when the directory exists. | none |
| 26-8 | Low | Confirmed | `.github/workflows/ci.yml:142` | CI runs every vitest case with `--testTimeout=60000` (12x the default), so a case that becomes slow by accident passes silently up to 60 s. The comment justifies it by coverage slowdown on byte-flip sweeps (14 s vs 47 s, one CI sweep). Also 46 explicit timeouts of 10 s or more in slice B, all ROM-gated. | Drop the global value and use the existing per-file `slow()` helper in `support/loadTimeout` for the few files that need it. | none |
| 26-9 | Low | Plausible | `test/suite/unit/sprites/spriteGrade.captures.test.ts:207`; `test/suite/unit/SpritePosition.test.ts:245` | Pinned floors (graded 2088, exact 1633, maxOff 398 and ten per-id counts) are justified only by one 1,700-char comment line "re-measured 2026-11-14, one machine". A harmless capture refresh fails the test and a reviewer cannot see which number moved. Not opened by the verifier. | Move the pins to a small JSON with a per-pin date. | none |
| 26-10 | Low | Confirmed | `.github/workflows/ci.yml:202` | No Playwright spec runs in this repo's CI (comment says so). The suite runs via a private nightly; the 71 `test.skip(!fs.existsSync(ROM))` lines would skip everything with exit 0 if the ROM were missing. Whether the private workflow guards this was not visible. | Fail the nightly when the skipped count is above 0 (for example an `HB_REQUIRE_ROM` env). | none |
| 26-11 | Low | Confirmed | `theia/browser-app/test/activity-bar.spec.cjs:29` | `waitForTimeout(4000)` follows the shell wait in the `beforeEach` of 56 files (reviewer said 59; 125 uses of the 4 s value in all, 290 `waitForTimeout` in all). The reviewer's "about 42 minutes per full run" is an upper bound, not measured. Real flake source and wasted time. | Wait on a readiness signal (a `data-ready` attribute or the contribution's start flag), and delete waits that precede an `expect.poll`. Needs a Playwright run to confirm none hides a race. | none |
| 26-12 | Low | Confirmed | `theia/browser-app/test/*.spec.cjs` (59 files) | Boot block copy-pasted: `APP`, `ROM`, and `GET_SVC` scanning the private `_bindingDictionary` of the Theia container. A Theia rename breaks all 59 at once. No `boot.cjs` helper exists. | One `test/boot.cjs` exporting `{APP, ROM, GET_SVC, openProject}`; mechanical edit of 58 files. | #661 |
| 26-13 | Low | Plausible | `test/suite/unit/sprites/spriteTrace.test.ts:67`, `:136` | Loops over `readdirSync(root)` inside a `skipIf` case; an empty directory passes with zero checks. Same shape at `spriteSpawn.test.ts:99`. Each is guarded upstream, so no vanishing-case defect. Not opened by the verifier. | Assert a minimum directory count. | none |

## Patterns

- Gate-pattern follow and miss: the "Synthetic*" and "*NoVanilla" files show the team knows how to build a no-ROM twin; about 27 ROM-only files (about 217 cases) did not. A synthetic-cart helper shared by the sprite tests would remove the need for the 5-ROM all-or-nothing gate (26-1).
- Coverage-chasing style (33 "Covers:" comments in 4 files) is the same defect done in four files; one rule ("a case must assert a value the branch decides") covers all.
- Duplicate titles: 26 occurrences in 9 files. `SerializeHelpers.test.ts` has 10 cases titled "serializes correctly" (lines 263 to 369) with 4-line identical bodies; one `it.each` table saves about 150 lines across the family. Others: `SpriteCollision.test.ts:159/183`, `model/EditorStoreActions.test.ts:161/177`, `BallAndChainAppearance.test.ts:110,136`.
- Playwright selectors: 142 distinct CSS classes, 612 uses (`.theia-TreeNode` 61, `.hb-gfx-view-canvas` 28, `.hb-palette-swatch` 24), against 273 uses of `data-control=`. Moving the 17 most-used class selectors to `data-control` would stop widget restyles from breaking specs.
- Zero-expect cases that are fine: `scrollSim_*` (throw from the loop), `SpritePriority` (`expectDoors`), `frameClock` (`assertCadenceIndependentOfRefreshRate`), `YoshiWings.planted` (`checks()`).
- Playwright cleanup: all 52 specs that use `mkdtempSync` remove it; state is module-level `let tmp`, safe only with `workers: 1` (`playwright.config.cjs:79`). 12 swallowed errors, all in teardown. One `force: true` click (`l3.click`).
- `frameClock.test.ts:150` (`measureClock`) re-implements the clock's decision loop; the 2 percent wall-clock case at `:253` is the independent check. `explorer-search.spec.cjs:220` is a faithful second implementation of the match rules, maintenance-heavy but a good oracle.
- Positive examples to copy: `YoshiWings.planted.test.ts`, `SpriteEngineCartReads`, `QuietMarker.test.ts`. The "Planted defects for the verifier" headers in the Playwright specs (for example `map-net-door.spec.cjs:7`) are comments only; no committed test runs them.

## Measurements

| What | Number | Scope |
|---|---|---|
| Five ROM-leaning files with `HACKBENCH_ROMS=/nonexistent` | 62 registered, 16 passed, 46 skipped (the 16 are `RehydrateBuildGraph`) | one machine, reviewer run; not re-run by verifier |
| Files fully ROM/fixture-gated, no ungated twin | 42 files, about 243 cases | naive scan, about; verifier did not recount |
| `describe.skipIf` blocks | 185 in 113 files | scan |
| Cases with zero `expect(` | 32 (about 10 real) | scan |
| Cases with only defined/truthy assertions | 24 cases in 7 files | scan |
| `waitForTimeout` in Playwright | 290 total, 125 of them 4000 ms; 56 files carry the 4000 wait | scan; verifier recounted files (56, not 59) |
| Playwright CSS-class selectors | 142 distinct, 612 uses | scan |

## Refuted or downgraded

- Reviewer rated finding 1 High; verifier set Medium, because skips are registered and counted, which the repo rule allows.
- Reviewer: SingleStep generates cases from a directory listing (Medium). Verifier: it is a fixed 256 x 2 loop with per-case `skipIf`, the allowed pattern; only the partial-set gap remains, so Low (26-7).
- Reviewer: 59 files carry the 4 s wait and it costs about 42 minutes. Verifier: 56 files; the 42 minutes is an upper bound and was not measured. Reviewer Medium, verifier Low-Medium; I kept Low (slack and flake risk, no wrong verdict).
- SpcBuilder zero-expect finding (reviewer Medium): verifier Low, since it is ROM-gated and only affects the owner's machine.
- Boot-block duplication (reviewer Medium): verifier Low and already filed as #661.
- Reviewer's non-findings kept out: `force: true` (55 of 56 are cleanup), 12 swallowed Playwright errors in teardown, presence-only Playwright tests (4 of 625, two are acceptable menu-reachability checks), try/catch in 5 cases (all assert after).
- Reviewer findings 8 (duplicate titles), 14 to 19 and 22 were style or non-findings; the verifier skipped them by instruction and I folded them into Patterns.

## Still open from earlier reviews

- None. The reviewer read design-review-2026-11-13 and 2026-11-05 headings and found no overlap with this slice.

## Not covered

- Slice A (first half of `test/`) is another area.
- Slice B was not read line by line; mechanical scans cover every file, full reads cover about 25 files.
- Not run: any Playwright, Theia build, Electron or the full suite.
- Whether the private `e2e-playwright.yml` fails on an all-skipped run, and whether any 4 s wait hides a real race.
- Which specs run in the nightly (taken from comments and workflow names only).
- Findings 26-9 and 26-13 were not opened by the verifier.
