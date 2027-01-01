# Issue tracker as a design document (open issues, en-gen/hackbench, 2026-12-18)

The reviewer read the open-issue dump (all 560 open issues, #13 to #1418, titles plus keyword search of bodies, about 40 bodies read in full or in part) and checked about 55 issues, plus 23 earlier High and Medium findings, against the tree at e6b19d1d. The verifier re-ran the counts with a fresh `gh issue list`, re-timed `probeReturns`, and re-checked the "already fixed" and "no issue exists" claims. I re-opened the cited code for the kept items. Evidence limits: one machine, GitHub state as of 2026-12-18, cluster membership is title-based and unchecked, nothing was run in the app, and the "already fixed" calls are code reads, not runs. Items in the Findings table rated Plausible rest on the earlier reviews' verdicts, not a fresh run.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 48-1 | High | Confirmed | `src/rom/dispatch/HandlerWalk.ts:311-395` | `probeReturns` is exponential. A depth-limited verdict is never memoized (`:324`, `:393`), so each of two JSR sites re-explores the whole tail. Verifier timings (one machine): depth 14/16/18/20 = 55/171/672/3236 ms, about 4x per two levels; the earlier review saw 17.6 s at depth 22; the default depth of 64 never finishes. A map holding such a sprite can hang the backend. | Memoize the depth-free part of the answer (or bound total steps per probe, not just depth), and add a planted-failure timing test. | none |
| 48-2 | Medium | Confirmed | `.github/workflows/ci.yml:244-256` | Nine Theia-service unit files never run in CI: ProjectServer.{dataBanks,loadMaps,mapDetails}, Map16WriteGate, MusicServer.synthetic, ConnectionDi, OverworldDecode, RomReadBounds, appIconWindow. They skip when Theia is absent; the `theia-typecheck` job runs only three other files and the plain `unit` job has no Theia install. | Add the nine to the Theia job with `HB_REQUIRE_THEIA=1`, as the three neighbors already do. | none (#259 is related but about corpus skips) |
| 48-3 | Medium | Confirmed | issue tracker | The backlog is untriaged. Counts reproduced exactly: 560 open, 283 with no label, 83 with no milestone, 142 in "Infrastructure", 2 touched in the last 7 days, 307 untouched for 60 days or more. #211 (triage the backlog) is itself still open after 3 months. About 15 open issues are likely done (see Patterns), and roughly 30 are duplicates or near-duplicates. | One triage pass: close the confirmed-fixed and duplicate sets below, move capture and grader tooling issues to `hackbench-validation`, label the unlabeled. | #211 |
| 48-4 | Medium | Plausible | `.github/workflows/dependabot-auto-merge.yml:36,71`, `.github/workflows/ci.yml:13-14` | After a bot auto-merge into `develop`, there is no push CI. `ci.yml` does list a `push` trigger for `develop`, but a merge made with the default workflow token does not start workflows. Not re-run by the verifier. | Merge with a token that triggers workflows, or run a post-merge check on a schedule. | none |
| 48-5 | Medium | Plausible | `.github/dependabot.yml` | Bot auto-merge with no cooldown and no install-script restriction: a bad dependency version could run install scripts on the dev machine and CI before anyone looks. | Add a cooldown and `ignore-scripts` for bot PRs. | none |
| 48-6 | Medium | Plausible | `.coderabbit.yaml:31-36` | CodeRabbit skips CI, hook and gate files, and there is no CODEOWNERS, so changes to the gates that guard the repo get no automated review. | Owner decision: review those paths or add CODEOWNERS. | #1125 (partial) |
| 48-7 | Medium | Plausible | `test/suite/gates/testRegistrationGate.test.ts:58-70,140-150` | The registration gate misses 7 skip shapes, so a test can vanish from a run without the gate going red. Not re-run by the verifier. | Add the 7 shapes with planted-failure cases; check #223 first, it may cover them. | #223 (partial) |
| 48-8 | Medium | Plausible | `theia/extension/src/browser/map16-view-widget.tsx:695-721`, `theia/extension/src/node/map16-decode.ts:570-578` | A Map16 edit returns a 3.5 MB reply that the widget discards when a newer load supersedes it, and the same 683 KB sheet is sent twice. | Return only the changed cells, or skip building the reply for a superseded load. | #250 (partial) |
| 48-9 | Medium | Plausible | `theia/extension/src/browser/map-view-model.ts:130-168` | `spriteLayer` is rebuilt three times per paint; each build allocates a full-screen RGBA plus priority buffer and composes every sprite. | Build once per paint and share. | none |
| 48-10 | Medium | Plausible | `src/rom/RomFile.ts:98-105,132-146` | `readByte` and `readWord` go through `readAt`, which copies (`_copy`) on every call. Cost matters only for scans. | Add a no-copy path for one- and two-byte reads. | none |
| 48-11 | Medium | Plausible | `theia/extension/src/browser/emulator-driver.ts:8-12,346` | Emulator speed follows the display refresh rate because the core's main loop is driven by the browser's frame callback. Medium only if reproduced on a high-refresh display. | Measure at 60 and 144 Hz; pace from the core's frame counter if it drifts. | none |
| 48-12 | Medium | Plausible | `test/suite/unit/model/RehydrateBuildGraph.test.ts:148-328` | 12 `toBeDefined` assertions sit under test names that claim behavior. | Replace with value assertions. | none |
| 48-13 | Medium | Plausible | `theia/browser-app/test/*-view.spec.cjs` | Only the map view has a drawn-state hook; other specs use about 111 `waitForTimeout` sleeps (one repo-wide count, from the earlier review). | Add a drawn hook per view; replace the sleeps. | none |
| 48-14 | Medium | Plausible | `test/suite/unit/AnimationLoader.test.ts:170-251` | The Mesen A/B comparison logs mismatches but never asserts, so it cannot fail. | Assert, with a planted mismatch case. | none |
| 48-15 | Medium | Plausible | `test/suite/unit/SpriteEngineCartReads.test.ts`, `scrollSim_capture.ts:193` | Sprite cart-read tests have no synthetic twin (CI has no ROM), and the scroll-sim oracle has no planted failure. | Build synthetic fixtures; add a planted defect. | none |
| 48-16 | Medium | Plausible | `docs/agents/tech-lead-reference.md:108-121` plus 6 stuck PRs | The harness docs say a PR merges on "one approving review"; the live ruleset needs 0 approvals (verifier read the API). Six PRs sit as draft plus needs-owner (#1404, #1406, #1407, #1409, #1415, #1417). Related stale harness items (self-clear loop, three owners for filing issues, four versions of who records a ruling) came from the harness review, not re-checked. | Update the docs to match the ruleset; decide what happens to the six PRs. `steward.md:19-22` is not stale on this point. | #1203, #1125 (partial) |
| 48-17 | Low | Confirmed | `theia/browser-app/package.json:24` | DNS-rebinding exposure in browser mode: no `THEIA_HOSTS` restriction. Reviewer said Medium or Low; no issue found. | Set an allowed-hosts list in browser mode. | none |
| 48-18 | Low | Confirmed | `src/rom/PaletteStockTables.ts:91-103` | `col1Cell` checks only the LDA opcode at a fixed address (`readLdaImmWord`), not the call path. The opcode half was done under closed #233 and #270. | Add the path check as part of the guarded-read work (cluster A). | none |
| 48-19 | Low | Confirmed | `src/rom/objectHandlers/standardHandlers.ts:1378-1418` | The `pipeVariant5` port draws a 4-wide pipe where the ROM widens. Production renders it through the interpreter on horizontal levels, so only vertical levels run the port. | Retire the port under the existing plan. | #440, #657 (open); #342 (closed) |
| 48-20 | Low | Plausible | `src/rom/objectHandlers/standardHandlers.ts:4360-4376` | `handle_0DDAC8` tables are transcribed with a `?? 0x5b` fallback, so an index past the table silently draws tile $5B. | Use the ROM table or throw. | #657 (lists the row) |
| 48-21 | Low | Confirmed | `docs/architecture/project-format.md:145-147`, `src/project/ExportPatch.ts:63` | The doc says patch offsets include the copier header; for BPS the code strips it. | Fix the doc text. | #246 |
| 48-22 | Low | Confirmed | `src/project/Project.ts:269,378`, `src/project/OpsStore.ts:163` | These still write the manifest and layer file in place (bare `writeFileSync`); `atomicWrite` is used only by `ExportPatch`, `ProjectMeta`, `SaveStore`. | Route through `atomicWrite`. | #243, #225 |
| 48-23 | Low | Plausible | `test/suite/unit` (MapBuilder, rehydrate, serialize tests) | Tests cover code the app never loads. | Delete the code and tests together. | #1100 (partial) |

Dropped: the earlier-review item "`?? 0` turns an absent read into zero" at `palette-server.ts:57-70`. I found no `?? 0` in that file at this commit (the lines hold a comment block on bounds), so I could not tie the claim to code. Related text is under #241.

## Patterns

- One mechanism, "read a ROM table or call target without proving the code around it is stock", accounts for about 45 open issues (47 listed, all open per the verifier). Each reader hand-rolls its check or has none. Proposal: one guarded-read primitive returning `ok` or a reason, plus a registry-generated planted-failure test per reader. The design issues #881/#937 exist but no issue builds the primitive. It would fold roughly 45 issues into one and remove a risk class; the reviewer put the count of members at 47, membership unchecked.
- Project-state subscription done several ways (about 14 issues: #242, #247, #543, #663, #665, #671, #1105 and others). Three views come back blank after restart (#543, #247, #665). Proposal: one `ProjectContext` subscription helper with disposal (#1105), built on the existing `WorkingRomRegistry` subscribe API.
- Derived data recomputed per call or request (about 15 issues). `WorkingRomRegistry.romFileOf` copies bytes per call, so every cache keyed on the file object misses across RPCs (13 P1). Proposal: version-keyed derived-state cache with stable byte identity.
- Test flakes under load (about 18 issues). Two ruled-or-proposed decisions raise fixed budgets; open #1209 and #1341 ask for load-scaled budgets. One side must win before more work.
- ROM bytes in source or tests (about 18 issues): one fixture builder that cannot emit vanilla bytes, plus the gate.
- Capture and grader tooling that moved to `hackbench-validation` still has about 26 to 28 issues here (#138, #141, #144 and others). Move them to that tracker.
- Duplicates to close one of each: #680/#681 (identical, confirmed), #919/#1056 (same missing opcode check, confirmed), #449/#1323 (identical title), #438/#690, #543/#247/#665, #663/#671, #1000/#943 (overlapping, not proven identical), #625/#713 (judgment call). Not duplicates: #1166 and #1335 (related by wording rule only).
- Sprite preview: five issues for one feature (#1094, #1136, #1140, #1141, #16); cache issues #1114, #1123, #1153 are one problem.
- Already fixed, safe to close with a pointer (verifier confirmed): #629, #1204, #535, #184, #193. Likely fixed, reviewer judgment from code presence only: #131 is NOT one (see Refuted), #209 only by title.
- Contradictions to rule on: test time budgets (decisions vs #1209/#1341); public history (#1091 vs #1092 vs #207); plugin interface filed twice in different milestones (#1000 in 0.6 gates 0.7 and 0.8); map editor scope (`docs/decisions/2026-10-10-map-editor-scope.md:30` still `[OPEN]` on whether a map whose Layer 2 is an object stream is background or foreground; #883, #939, #1232 each assume an answer); 31 of 58 decision files are "Proposed" (verifier counted 30 to 34, within one).
- Milestones: 0.1 Vanilla levels has 70 open (208 closed, 75% done) but about 10 cleanup issues (#1344 to #1350, #1100) keep it open; 0.5 Level editing has 51 open and no placement or save code exists in `theia/extension/src`; 0.6 to 0.9 are mostly needs-design stubs; 0.85 Hack compatibility (68 open) is mostly cluster A. Reviewer judgment, not measured.

## Measurements

| What | Number | Scope |
| --- | --- | --- |
| Open issues / no label / no milestone / Infrastructure | 560 / 283 / 83 / 142 | `gh issue list`, 2026-12-18; verifier re-ran, exact match |
| Updated under 7 days / 60 days or more | 2 / 307 | same; verifier re-ran, exact match |
| Created by month | 74 Apr-May (72 Apr, 2 May), 124 Sep, 255 Oct, 107 Nov, 0 Dec | verifier re-ran |
| 0.1 Vanilla levels open | 70 | verifier re-ran |
| `probeReturns` time at depth 14/16/18/20 | 55/171/672/3236 ms | one machine; verifier re-ran; reviewer's earlier 17.6 s at depth 22 not re-run |
| Ruleset required approvals on `develop` | 0 | live API; verifier re-read |
| Six needs-owner draft PRs | all six open and draft | verifier re-checked |
| Cluster lists (A 47, D 18, E 18, F 28) | all listed issues open | verifier checked openness, not membership |

## Refuted or downgraded

- Reviewer: #480 (IPS decoder amplification) is fixed by the 16 MiB budget. Verifier: not fixed; `src/rom/Ips.ts:133-137` still pushes one object per decoded byte, so a 2 KB RLE patch still makes 16.7M objects. Keep open.
- Reviewer: #131 (type-check `test/`) is fixed by `ci.yml:114`. Verifier: `tsconfig.test.json` covers only the provider tests and one unit test, and its header says a whole-tree check would be red (#316). Keep open.
- Reviewer: #209 (make the repo public) is fixed. Verifier: the repo is public, but the body's checklist (secret scanning, push protection, CodeQL, CODEOWNERS, Pages) is open; retitle or split. Its text is also stale (104 open issues, 22 alerts).
- Reviewer: `pipeVariant5` draws a 4-wide pipe and has no issue. Verifier: the code is as described but #440 and #657 (open) and #342 (closed) cover it; Low to Medium.
- Reviewer: harness cites `steward.md:19-22` for "one approving review". Verifier: only `tech-lead-reference.md:108` says it; High downgraded to Medium, effect mostly harmless.
- Reviewer: #1166 and #1335 are duplicates. Verifier: related (sprite "Unverified" note vs "could not draw this sprite"), not duplicates.
- Reviewer: "about 110" issues in #533 to #749 with no label and no milestone. Verifier: the range holds 90 issues, 67 with neither; and "74 from April" is 72 April plus 2 May.
- Reviewer: the "17 built, 15 likely fixed" cleanup list. Verifier: inflated by #480 and #131; closing both would close live issues.
- Reviewer: Theia unit tests need "none" as the nearest issue. Verifier: #259 is nearby (CI hides tests) but a different cause; file separately and cross-link.

## Still open from earlier reviews

- 14 B1: exponential `probeReturns` (now 48-1, no issue).
- 10 H1: nine Theia-service test files not in CI (48-2).
- 10 H2: registration gate misses 7 skip shapes (48-7).
- 11 B1, 14 B6, 14 B2, 11 R3: bot-merge push CI, auto-merge scripts, DNS rebinding, CodeRabbit path skips (48-4, 48-5, 48-17, 48-6).
- 12 B1: stale merge-rule docs (48-16).
- 02 #1 and 02 (`handle_0DDAC8`): 48-19, 48-20.
- 03 B2: `col1Cell` opcode-only gate (48-18).
- 07 P1/P2, 08 P2, 09 B2, 29: 48-8, 48-9, 48-11, 48-10.
- 10 M-B1, 10 H4, 10 P1, 25, 26 #1/#4: 48-12 to 48-15, 48-23.
- 06: BPS doc vs code (48-21).

## Not covered

- Not every issue body was read; cluster membership comes from titles plus keyword hits, so a few members may be mislabeled.
- The April stubs (#13 to #82) were judged from code presence, not opened one by one.
- The 453 closed issues were not reviewed for reopen candidates.
- Whether #223 covers the 7 skip shapes in 48-7 was not read in full.
- Contradiction 9 (the D126 byte rule against the memory index and `.claude/rules` wording) was not re-read by the verifier.
- Findings rated Plausible were not re-run by the verifier, and I checked only that their cited code exists.
