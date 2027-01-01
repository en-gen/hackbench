# Design review, 2026-12-18

A second, wider review of HackBench, following
[design-review-2026-11-13.md](design-review-2026-11-13.md). Read only: no
product code was changed.

- **Commit reviewed:** `e6b19d1d` on `develop`.
- **Method:** 61 review passes in six waves (14 by area, 11 by lens, 11 for
  gaps, fuzzing, hack ROMs, history and the tracker, then 10 of model-based
  fuzzing, a prototype, second-opinion bug hunts and issue drafts, then 7 of fault injection, hack
  ROM fuzzing and more second hunts, then 8 comparing every hand-ported
  Layer 1 object handler with the disassembly). Every findings file was
  then handed to a second agent whose only job was to refute it. Each appendix
  in [design-review-2026-12-18/](design-review-2026-12-18/) merges one findings
  file with its verdict.
- **Evidence scope:** one Windows machine shared with other sessions, so every
  timing carries about 10 percent noise. Timings are Node-side on the vanilla
  ROM unless a line says otherwise. Nothing was run in the app: no Theia build,
  no Playwright, no Electron, no full unit suite. "Confirmed" means reproduced
  by a probe or traced in code with no escape; "Plausible" means not refuted.
- **How much survived:** summed over the first 36 appendices, 8 High rows, about 100
  Medium rows and about 330 Low rows remain, and about 230 reviewer claims
  were refuted or downgraded. Passes overlap, so the rows are not all
  distinct: the 8 High rows are 4 distinct defects (rows 1, 2 and 4 of
  section 2, plus keyboard access to palette swatches, #251), 2 known
  performance items and 1 design prerequisite. The appendices list every
  refuted claim, so a reader can see what was thrown out and why.

## 1. Verdict

The core is sound. 7,200 damaged copies of the vanilla ROM, about 435,000
calls, produced no hang, no crash, no out-of-memory and no accidental
exception: every throw was a deliberate refusal with a reason
([43](design-review-2026-12-18/43-fuzz-rom.md)). The 65816 core passes the
SingleStep suite (514 passed, 0 skipped). 2,700 damaged project folders found
one Medium defect ([44](design-review-2026-12-18/44-fuzz-project.md)).
Duplication is low (0.26 percent in product code). No refusal on a hack ROM
was found to be a confident vanilla-shaped answer.

What is wrong is narrower than the finding count suggests. Five missing
mechanisms explain most of it (section 4), and three process facts matter more
than any single bug (section 3).

The earlier review recommended a read-set cache as the route to fast live
updates. A measured probe says that is the wrong first step: see section 5.

## 2. Act on these first

| # | Finding | Evidence | Issue |
| --- | --- | --- | --- |
| 1 | **A map can hang the backend.** The return probe in `src/rom/dispatch/HandlerWalk.ts:311-395` has a step budget per call, not per walk, and does not remember provisional verdicts, so cost doubles with each level of a call chain. It is reached from a sprite's MAIN pointer through `GfxRoutineReader.ts:141`. | Synthetic ROM, three independent runs: 0.3 s at 16 routines, 6.8 s at 20, 27.5 s at 22; the default depth of 64 never finishes. Not seen on a corpus ROM. | none |
| 2 | **Nine Theia service test files run in no CI job.** They skip when Theia is absent in the `unit` job, and the Theia job names three other files. | `.github/workflows/ci.yml:244-256`; `describe.skipIf(!theiaInstalled)`. | none (#259 is related) |
| 3 | **No CI, CodeQL or Scorecard run on a push to `develop` since 2026-11-14.** All 15 commits since are bot auto-merges; the ruleset has `strict = false`. | `gh run list --event push`; `.github/workflows/dependabot-auto-merge.yml:36,71`. Cause is Plausible, effect Confirmed. | none |
| 4 | **The agent manuals contradict the live merge rules.** `docs/agents/tech-lead-reference.md:108-121` says one approval is required; the ruleset requires 0. (`.claude/agents/steward.md:19-22` only sets the merge mode and does not state an approval count; corrected 2026-12-19.) Six needs-owner draft PRs have been open since 11-13. The session hook also labels a worktree as the main checkout (`tools/scripts/protocol-inject.mjs:53`). | Ruleset read through `gh`; hook output reproduced. | none |
| 5 | **Hack ROMs build 0 of 512 maps.** One byte-pattern check (`src/rom/model/L1Model.ts:52`, `src/rom/LevelTableGate.ts:266`) fails on all four real hacks; all four share the same hook, so one recognizer unlocks them. The refusal is honest. The lack of wrong output is accidental: it holds only because this first gate refuses everything, so the fix must ship with the gates behind it. | Four hacks plus vanilla (488 of 512), one run. | #327, #776, #620 |
| 6 | **A no-op edit adds an Undo step and wipes Redo.** `map16-decode.ts:741-755` returns ok when old equals new; `WorkingRomRegistry.persist` then stages a layer and clears redo. | Code read by two reviewers and by me. | none |
| 7 | **Faults during an edit or undo damage the redo history.** An edit refused on a failed rename still wipes Redo (`WorkingRomRegistry.ts:485`); a failed delete during undo leaves a ghost redo entry and a stray file (`:581`); after a partial redo clear the next undo overwrites a redo file (`OpsStore.ts:161`). The store uses bare `renameSync` (`OpsStore.ts:250`) where `renameWithRetry` exists, and names layer files by count. An earlier claim that Redo stays refused for good did not reproduce. | About 11,000 injected faults, synthetic ROM, one Windows machine; two micro repros re-run. | none (#634 closed, residual) |
| 8 | **Editing slows as layers pile up.** Nothing re-stamps after the registry's own write, so for 2 s every read re-parses every layer file. | 500 layers: edit 246 to 302 ms, read 122 to 136 ms against 14 ms. `WorkingRomRegistry.ts:394-406`. | none |

Rows 1 and 6 to 8 are small fixes (one shared step counter; one equality
check; one restamp). Row 2 is one CI line.

## 3. Process findings

- **Throughput.** 76, 100 and 85 merged PRs in the three weeks from
  2026-09-28, then 1 or 2 a week since mid-November. All 9 December commits
  are dependency bumps ([47](design-review-2026-12-18/47-history.md)).
- **Tracker.** 560 open issues, 283 with no label, 307 untouched for 60 days
  or more. #211 ("triage the backlog") is itself three months old. About 45
  issues are one mechanism: reading a ROM table without first proving the code
  around it is stock. 23 confirmed findings have no issue
  ([48](design-review-2026-12-18/48-tracker.md)).
- **A ruled retirement is not done.** The table-engine sprite model was ruled
  out on 2026-10-10 (#586) and `map-sprites.ts:473` still calls it. About
  2,260 lines stay in the shipping set for it.
- **Nothing checks documentation or the harness.** CodeRabbit's path filter
  skips workflows, hooks, gates and manifests (`.coderabbit.yaml:31-36`), and
  no gate checks that a path, link or symbol named in a doc exists. 27 wrong
  claims were found in docs ([12](design-review-2026-12-18/12-docs-harness.md)).
- **Tests that cannot fail.** 6 of 13 tests in `AnimationLoader.test.ts`
  assert nothing; 12 of 17 in `RehydrateBuildGraph.test.ts` end in
  `toBeDefined()`; `testRegistrationGate` misses at least 4 shapes that drop
  cases silently; `lintGate` accepts `|| true`. About 42 files (about 243
  cases) are ROM-gated with no synthetic twin, so CI never runs them
  ([10](design-review-2026-12-18/10-tests.md),
  [25](design-review-2026-12-18/25-tests-a.md),
  [26](design-review-2026-12-18/26-tests-b.md)).

## 4. Five missing patterns

Each of these came up independently in at least four passes.

| Pattern | What it replaces | Findings it closes | Size |
| --- | --- | --- | --- |
| **One ROM wrapper per working-copy version.** A read-only `RomFile` built once per bytes array. | 17 sites that copy the whole 1 to 4 MB ROM per RPC (`WorkingRomRegistry.ts:56-63`), which makes every core cache miss. | 13-1, 29-2, 05-2, 41-8, 45-4, 20-2. An open sequence went 494 to 154 ms in an experiment; cold builds on a 4 MB hack cost 6.2x more without it. #1102. | about 60 lines |
| **One result type.** The D103 `{status, reason}` shape everywhere. | 11 gate shapes across about 40 gates, 5 loader shapes, five "unreadable project" shapes across six servers, about 200 `readByte(..) ?? 0` sites that turn "absent" into zero. | 03-3, 03-4, 04 proposal 1, 29-1, 29-4, 43-1. | large, mechanical |
| **One project-view base.** Token, subscription, restart guard, selection restore. | Hand-rolled copies in 7 widgets with 18 stale-reply tokens in 5 or 6 spellings; three explorers with no token at all. | 21-2, 21-4, 22 pattern 2, 09 pattern 1, 08-4; about 14 open issues. #1105, #248. | 150 to 250 lines removed |
| **Typed, bounded byte reads.** `le16`, `le24`, `s8`, `operand16` in one file, plus branded `SnesAddr` and `CartOffset`. | About 200 inline reads, 13 helper copies, 4 opcode tables, 3 LoROM converters, 9 fingerprint variants. | 13 proposal 2, 04 proposal 2, 30 proposal 1 (would have caught 30-1), 24 pattern 2. | about 230 lines touched |
| **One edit commit path.** `setWord` and `setGfx` through one helper that owns the no-op check, the restamp and the listener guard. | Two near-copies; bare listener loops at about 7 sites. | Rows 6 and 8 above, 21-5, 21-14. | about 30 lines removed |

Two deletions belong beside them:

- **The reference tree** (#1100): about 30,700 lines, 10 webpack configs, one
  CI step that is 50 s of a 114 s job, 35 test files. Two imports block it:
  `palette-inspector.tsx:22-23` and `map16-decode.ts:68`
  ([28](design-review-2026-12-18/28-reference-tree.md)).
- **Hand-ported object handlers.** About 6,400 lines that the byte interpreter
  agrees with on over 90 percent of vanilla. Two confirmed wrong ports
  (`pipeVariant5`, `handle_0DBADC`) and one hardcoded table with a vanilla
  fallback (`handle_0DDAC8:4360`) are in this code. The differential must
  cover non-blank grids and vertical levels first
  ([02](design-review-2026-12-18/02-object-handlers.md)).

## 5. Speed: what was measured

Nothing outside the map view is slow (under 40 ms). For the map view, in the
order the numbers support:

| Step | Measured | Risk |
| --- | --- | --- |
| Cache `notWordTableJump` in the existing run cache | 26 to 50 percent off the sprite stage; it is about 20 percent of a 0.4 to 0.9 s map open | Needs the `mapperProblem` guard first. #1123 |
| One `RomFile` per working-copy version, plus a memoized level catalog | 494 to 154 ms for an open sequence | Not proven safe on edited ROMs |
| Skip redundant wrapped rows on image Layer 2 vertical maps | Map 0xF7: 1,637 to 247 ms, identical output on 488 vanilla maps | Needs a synthetic test for partly overwritten rows |
| Frames for a parent-drawn sprite reuse the cached run | 880 ms against 52 ms on map $006 | `map-sprites.ts:1564` |
| Cache `buildMapTree` per bytes | 62 to 81 ms per call, 241 ms cold | #1134 covers part |
| Stop returning the Map16 sheet from an edit | 3.5 MB reply that the view drops, then refetches | `map16-server.ts:71` |
| Scalar accumulators in `composeScreen` | about 30 percent of 24 to 31 ms per screen, on the UI thread | #1068 to #1070 |

**Live updates after an edit.** A 2-byte palette edit takes 5 ms to apply and
about 0.9 s to show, because caches are keyed on the identity of the bytes
array. The read-set probe
([46](design-review-2026-12-18/46-readset-probe.md)) measured what a read-set
cache would buy at today's function boundaries: 1.00x to 1.04x. The model of
one map reads 341,000 distinct bytes, 65 percent of the ROM, because the exit
graph walks all 512 level streams through 8 KB windows. Recording reads is
cheap (0 to 4 percent) and exact ranges are the right granularity, but the
order of work is:

1. One tracked read path. Three kinds of read bypass `RomFile` today (the
   sprite bus, the guards, the byte interpreter); 11 of 24 bytes read only by
   the bus changed sprite output.
2. Stop over-reading: 31.7 MB copied per model for 96,000 to 264,000 bytes
   touched.
3. Split the facts: exit graph (325,000 bytes) apart from the rest of the
   model (97,000), palette colors apart from the level model.
4. Only then a cache. The ceiling the probe computed is about 4.5x for
   palette, Map16 and level edits, and "nothing to redo" for edits to free
   space, relocated graphics and sprite tables. Nobody has built it.

This replaces the read-set recommendation in the 2026-11-13 review.

## 6. Wave 4: has the review run dry?

Four second, independent bug hunts over the hotspots (sprites, map view, edit
store, loaders) found 16 new findings, all Low, and no new High or Medium
([65](design-review-2026-12-18/65-hunt-sprites.md),
[66](design-review-2026-12-18/66-hunt-mapview.md),
[67](design-review-2026-12-18/67-hunt-store.md),
[68](design-review-2026-12-18/68-hunt-loaders.md)). On those files, more
reading is unlikely to pay. What did pay in wave 4 was running things:

- **Edit store against a reference model.** 5,600 random sequences, 181,962
  steps, 0 violations of 8 invariants; a planted defect turned it red. Disk
  faults and graphics saves were not driven, so rows 6 and 7 of section 2
  stand ([61](design-review-2026-12-18/61-store-model-fuzz.md)). A trimmed
  copy (about 200 lines) is worth committing as a standing test.
- **Encoders and decoders.** Over 100,000 synthetic round trips through
  LC_LZ2, BPS, IPS, bitplanes, BGR555 and LoROM mapping: none failed; 9 Low
  edge findings ([62](design-review-2026-12-18/62-codec-roundtrip.md)).
- **Layer 1 differential on filled grids.** Four handlers (`0DB9C0`, `0DB863`,
  `0DB7AA`, extended `0DA7C1`) zero a cell's page byte where the ROM leaves
  it: 0 cases on the blank grid the existing sweep uses, 4,524 on a filled
  one. Medium, no issue. The sweep needs a filled-grid mode (about 160 s)
  ([63](design-review-2026-12-18/63-l1-differential.md)).
- **Fact-split prototype.** Keying a map on its own slice of the exit graph
  made an edit to another level about 12x cheaper to re-open (668 to 57 ms,
  map 0x105, re-run by the verifier). Splitting the sprite stage into seed and
  per-sprite draws gave 2.6x to 3.4x on palette, Map16 and graphics edits.
  About 226 lines of prototype plus 17 hook lines in 6 files. Baselines varied
  1.9x between sessions on the loaded machine, and the store's soundness is
  not shown ([64](design-review-2026-12-18/64-fact-split-prototype.md)).
- **`tools/`.** A file named `yarn.lock` or `package-lock.json` in any folder
  skips every text rule of the content gate (`check-content.mjs:88,442`,
  reproduced twice). Nothing type-checks `tools/`; `tsc` finds 3 errors. A
  docs-only PR skips the unit job although unit tests parse
  `docs/protocols`. The run lock could not be broken
  ([60](design-review-2026-12-18/60-tools.md)).
- **Issue drafts.** [69](design-review-2026-12-18/69-issue-drafts.md) holds 40
  drafts in the house format for the confirmed findings with no issue, ordered
  by payoff. None was filed.

## 7. Wave 5: faults, hacks and more second hunts

- **Disk faults on the edit store.** About 11,000 injected faults (I/O error,
  busy, disk full, process death, read-only disk). Exports were never torn
  and a crash during an edit always reopened. The defects are row 7 of
  section 2: 2 Medium, 7 Low
  ([70](design-review-2026-12-18/70-store-fault-fuzz.md)). Two small changes
  close most of them: name layer files by highest index plus one, and use the
  retrying rename.
- **Hack ROM fuzz.** 21,000 mutants of 16 hack base ROMs, about 2.7 million
  calls: no hang, crash, out-of-memory, accidental exception or
  vanilla-shaped answer. Output was compared by hash against vanilla, not by
  pixels against an emulator. Of 146 hacks in the wider store, 15 are refused
  at open (13 are SA-1 and get a map-mode message that does not say so), and
  of the 131 readable ones 11 already build maps
  ([71](design-review-2026-12-18/71-hack-fuzz.md)).
- **Model tree.** 89 of 107 files under `src/rom/model` (about 11,650 lines)
  are loaded only by the reference tree
  ([72](design-review-2026-12-18/72-model-tree.md)).
- **Three more second hunts** (gates and dispatch, backend servers, non-map
  widgets): 21 new findings, all Low
  ([73](design-review-2026-12-18/73-hunt-gates-handlers.md),
  [74](design-review-2026-12-18/74-hunt-servers.md),
  [75](design-review-2026-12-18/75-hunt-widgets.md)). With wave 4 that is
  seven independent second reads and no new High or Medium from reading.
- **Issue drafts re-traced.** [76](design-review-2026-12-18/76-drafts-retrace.md)
  re-opens every draft in appendix 69: three are duplicates (#250, #1125,
  #259) and several citations are corrected there. Use 76 where the two
  differ.

## 8. Wave 6: every object handler against the disassembly

All 122 hand-ported Layer 1 handlers were compared with the disassembly in
eight slices, with filled-grid differentials on the vanilla ROM
([80](design-review-2026-12-18/80-ports.md) to
[87](design-review-2026-12-18/87-ports.md)). 1 Medium and 30 Low survive; no
vanilla level draws wrong because of any of them except the Medium.

- **Switch palace blocks (Medium; #190 is related).** `handle_0DEC8E`
  (`extendedHandlers.ts:788`, extended objects $8A to $8D) ignores the switch
  palace flags, so it always draws the block. Four vanilla levels use it.
  Which state an editor should show is a product decision.
- **Screen-edge quirks the ports "fix".** Five handlers draw what the routine
  intends where the ROM drifts or carries into the next screen
  (`pipeVariant6`, `0DEABF`, `0DC31E`, `0DEB6A`, `CODE_0DA82A`). #655 covers
  part and waits on an owner ruling.
- **Why the tests are green.** The differential sweep places objects at
  columns 0, 3 and 15 only (`l1Differential.ts:73`), on a blank grid, so
  drift at columns 10 to 14 and page-byte errors are never compared.
- **Stale comments.** Four object numbers are off by one
  (`standardHandlers.ts:413, 442, 788, 815`), and three comments say a loop
  "runs forever" or needs a width the ROM does not need.
- **Hardcoded constants.** Thresholds, masks and tiles that are plain
  immediates in the ROM are hardcoded with no opcode check throughout (#551),
  and 91 `?? 0` fallbacks turn an unreadable operand into tile 0. Ports are
  matched by address only, and 2 of 7 corpus ROMs patch a routine the ports
  depend on.

This supports the deletion in section 4: the interpreter gets these cases
right by construction, and the ports are where every wrong answer was found.

## 9. Per area

One line each; the appendix has the full table.

| Appendix | Surviving | Headline |
| --- | --- | --- |
| [01 CPU and sprites](design-review-2026-12-18/01-cpu-sprites.md) | 0 H, 1 M, 10 L | Uncached table check; one memoized per-ROM context would fix it |
| [02 Object handlers](design-review-2026-12-18/02-object-handlers.md) | 0, 2, 7 | Two wrong ports, one vanilla fallback |
| [03 Loaders](design-review-2026-12-18/03-loaders.md) | 0, 1, 14 | Palette view claims a path it does not check |
| [04 Gates](design-review-2026-12-18/04-gates.md) | 0, 1, 12 | Start position may be refused on every Lunar Magic ROM; 11 result shapes |
| [05 Model and overworld](design-review-2026-12-18/05-model-overworld.md) | 0, 1, 10 | `buildMapTree` uncached; color math never reads CGWSEL |
| [06 Project store](design-review-2026-12-18/06-project.md) | 0, 1, 18 | Doc says patch offsets include the header; BPS strips it |
| [07 Backend protocols](design-review-2026-12-18/07-backend-protocols.md) | 0, 2, 11 | Map16 edit reply; three reasons sent and never shown |
| [08 Map frontend](design-review-2026-12-18/08-map-frontend.md) | 0, 3, 12 | 7 hidden canvases per screen for tests; sprite layer rebuilt 3 to 5 times |
| [09 Shell frontend](design-review-2026-12-18/09-shell-frontend.md) | 0, 1, 15 | One failed SPC load is cached until reload |
| [10 Tests](design-review-2026-12-18/10-tests.md) | 1, 5, 13 | Nine files never run; gate misses shapes |
| [11 Tooling and CI](design-review-2026-12-18/11-tooling-ci.md) | 0, 4, 10 | No push CI; unpinned `npx tsx` in two tests (#814) |
| [12 Docs and harness](design-review-2026-12-18/12-docs-harness.md) | 1, 9, 12 | Manuals against the ruleset; nothing checks docs |
| [13 Patterns](design-review-2026-12-18/13-patterns.md) | 0, 1, 8 | Whole-ROM copy per call |
| [14 Security](design-review-2026-12-18/14-security.md) | 1, 2, 8 | The hang; no `THEIA_HOSTS` on `start:browser`; bot bumps with no cooldown |
| [20 Measurement](design-review-2026-12-18/20-measure.md) | 2, 3, 6 | The table in section 5 |
| [21 Async and races](design-review-2026-12-18/21-async-races.md) | 0, 4, 13 | Layer files named by count (#658); every edit refetches every widget |
| [22 Edit paths](design-review-2026-12-18/22-edit-paths.md) | 0, 6, 10 | No-op edit; long alias rename fails silently |
| [23 Dead code](design-review-2026-12-18/23-dead-code.md) | 0, 0, 12 | About 250 dead lines (#1346); one real import cycle in scroll files |
| [24 Dispatch](design-review-2026-12-18/24-gaps-dispatch.md) | 0, 4, 6 | Stale accumulator after `AND #imm`; walk coverage depends on path order |
| [25](design-review-2026-12-18/25-tests-a.md), [26 Tests](design-review-2026-12-18/26-tests-b.md) | 0, 5, 15 | Tests that assert nothing; ROM-gated files with no twin |
| [27 UX and accessibility](design-review-2026-12-18/27-ux-a11y.md) | 1, 10, 9 | Palette swatches and all three canvases are mouse only (#251) |
| [28 Reference tree](design-review-2026-12-18/28-reference-tree.md) | 0, 2, 7 | Two imports block deletion |
| [29 Architecture](design-review-2026-12-18/29-architecture.md) | 0, 5, 11 | `readByte` allocates a copy per read; fact store proposal |
| [30 Types and API](design-review-2026-12-18/30-types-api.md) | 0, 1, 7 | Block contents looked up by raw tile id, not acts-like id (#643) |
| [40 Less-read ROM files](design-review-2026-12-18/40-uncovered-rom.md) | 0, 0, 13 | Large-sprite character wrap is latent |
| [41 Node decoders](design-review-2026-12-18/41-node-decode.md) | 0, 1, 8 | Child-sprite frames re-run the whole map |
| [42 Sprite model rest](design-review-2026-12-18/42-sprites-rest.md) | 0, 0, 10 | Table engine runs only under test |
| [43 ROM fuzz](design-review-2026-12-18/43-fuzz-rom.md) | 0, 0, 4 | Clean |
| [44 Project fuzz](design-review-2026-12-18/44-fuzz-project.md) | 0, 1, 8 | Half-finished undo |
| [45 Hack ROMs](design-review-2026-12-18/45-hack-roms.md) | 0, 1, 3 | 0 of 512 maps |
| [46 Read-set probe](design-review-2026-12-18/46-readset-probe.md) | 1, 4, 3 | Design blockers, no shipped defect |
| [47 History](design-review-2026-12-18/47-history.md) | 0, 2, 4 | A map feature is a five-file change |
| [48 Tracker](design-review-2026-12-18/48-tracker.md) | 1, 15, 7 | Untriaged; 23 findings with no issue |
| [49 Small widgets and CSS](design-review-2026-12-18/49-small-widgets-css.md) | 0, 1, 7 | Label clipped in a 16 px button with no art |
| [50 Completeness](design-review-2026-12-18/50-completeness.md) | 0, 0, 7 | Coverage map; see section 11 |

Appendices 20 and 46 rate known performance items and design prerequisites as
High; this report counts neither as a defect.

## 10. Refuted

Kept here because each was reported with confidence:

- The Properties view crashing on an empty sprite box.
- `readEntrySite` being missing; three "dead links".
- The palette walk "wrongly" stepping through conditional branches: the code
  is documented and the rule file's wording is what is wrong (04-3).
- The unsandboxed emulator core as a vulnerability: the core is documented as
  trusted; it remains a hardening item (09-1).
- Two app instances overwriting each other's layers as a High: real mechanism
  (#658), small window.
- "27,126 throws" from the ROM fuzz: 26,917 are one function that refuses by
  documented design.

## 11. Not covered

- Nothing was run in the app, so layout, audio, reconnect and frontend speed
  claims are traced, not observed.
- Fuzzing mutated file bytes only, and no output was compared against an
  emulator.
- About 3,500 lines of capture and report scripts under `tools/` that were
  skimmed only, and about a dozen non-map widget files were not read.
- The private nightly workflow and the ROM runner repository were not visible.
- Line-number citations were corrected where a verifier or section writer
  opened the file; one early pass (09) had cited lines past the end of files,
  so treat an unverified Low row's line number as approximate.

## 12. Status of the 2026-11-13 findings

`develop` moved 28 commits since that review, 15 of them bot merges, so its
findings stand. Re-checked at this commit and unchanged: the whole-ROM copies,
the per-request `RomFile` rebuilds, the Map16 edit reply, the stale session
hook text in `CLAUDE.md`. Changed by this review: the read-set recommendation
(section 5).
