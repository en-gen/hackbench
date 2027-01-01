# History lens: what the git log and PR list say

Reviewed: `git log` on this checkout (738 commits, `develop` at e6b19d1d) and the list of 393 merged PRs in en-gen/hackbench from 2026-09-27 to 2026-12-14. The reviewer computed churn, co-change, PR size, time to merge and fix chains with scripts. The verifier re-ran the PR size and time numbers and spot-checked PR titles and stats with `gh pr view`, and the churn counts with `git log`. Limits: one machine, one pass, titles used as the rework signal (no review-round counts, no issue history, no open PRs). The kind-of-commit percentages are a title-keyword heuristic and were not re-run. The history lens has no code bugs, so the findings below are design and process observations with a measured basis.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 47-1 | Medium | Confirmed | `theia/extension/src/node/map-sprites.ts:473` | The retired table-engine sprite model is still live. `map-sprites.ts` calls `findDescriptor`, `resolveIdentity` and `drawSpriteParts` from `SpriteDrawEngine`, and nothing under `src/rom/model/sprites/generic` has changed since 2026-09-24 (verifier re-run). The retirement was ruled on 2026-10-10 (about -1,500 lines) and is filed but not done. The issue text claiming the map layer no longer calls the descriptors is stale. | Execute #586, or correct its text and record that the descriptors stay on the live path for the ids that use them. | #586 |
| 47-2 | Medium | Plausible | `theia/extension/src/common/project-protocol.ts:1` | One 725-line RPC type file serves all six product lines and changed 39 to 42 times in about 11 weeks. It co-changes with the map view widget 21 times and with `map-sprites.ts` 15 times. A map feature is by default a five-file change (core model, server, protocol, widget, Playwright spec). That this file causes PR conflicts was not measured. | Split the protocol by product line, with a map overlay slice that owns its protocol, server function and spec. | none |
| 47-3 | Low | Plausible | `theia/extension/src/node/map-screen.ts:1` | Map rules were patched per map after each new capture: 7 PRs on the off-map canvas and gutter, 9 on Layer 2 and Layer 3 placement, 5 on which entrance a map draws from. This is from PR titles only; the diffs were not read. | Add an explicit model (a canvas extent value, a layer placement rule keyed by hardware mode) with a sweep over all captured maps as the acceptance test. | none |
| 47-4 | Low | Confirmed | `docs/testing.md:1` | Large and owner-gated PRs merge slowly. 59 PRs over 1,000 lines have a median of 7.8 h open versus 0.7 h for 289 smaller non-dependency PRs. 61 `needs-owner` PRs have a median of 8.6 h versus 0.7 h. Size and the label overlap, so the numbers show correlation, not cause. | Split big PRs by seam, as the Layer 1 priority plane PRs did. | none |
| 47-5 | Low | Plausible | `test/suite/support/syntheticSpriteRom.ts:1` | Pins that depend on capture content break on every re-capture. #1385, #1403 and #1416 each edited floors for re-captured maps. The synthetic ROM builder changed 20 times, 11 of them together with `SpriteRunner.ts`. | Assert a property over the corpus (sprite within N px of the capture) instead of a frozen number. | none |
| 47-6 | Low | Plausible | `src/rom/model/serialize.ts:1` | The VS Code wire-format triple (`MapPayload.ts`, `rehydrate.ts`, `serialize.ts`) changed together 25 times in all-time history, and the reference tree is still compiled and tested. | Freeze it with a gate if it stays, or retire it with the reference tree. | none |

## Patterns

- Co-change clusters since 2026-09-27: `map-view.spec.cjs` with `map-view-widget.tsx` 22 times; widget with `project-protocol.ts` 21; `project-protocol.ts` with `map-sprites.ts` 15; `SpriteRunner.ts` with `map-sprites.ts` 12; `SpriteRunner.ts` with `syntheticSpriteRom.ts` 11. Verifier re-count (`git log --since=2026-09-27`) gave 39, 40, 39 and 33 commits for the top four files against the reviewer's 42, 42, 40 and 33. The ranking holds.
- Sprite work lands as one module per sprite family plus an id-specific branch in `map-sprites.ts` (`FiveEeries`, `RotatingRing`, `TorpedoLauncher`, `ThreePlatforms`, `RopeLength`, `CastleFlames`). A table-driven spawner description (INIT and MAIN trace plus draw rule) would turn each of these from a module into data. Size not estimated by the reviewer.
- Three sprite generations coexist (table engine, interpreter, per-sprite modules). Retiring the first is ruled (#586), est. about -1,500 lines.
- Test-after-fix: chains for castle flames, block contents and sprite appearance ownership show test PRs 1 to 10 days after the fix (#1025, #1028, #1057, #1337). The reviewer reads this as against "test first"; the verifier notes a later test can be a stronger one, so it is not proven.
- Replacement happens by deletion, not revert: #419 removed 6,442 lines, the old Mesen harness 1,296, the duplicate-helper cleanup (#1006) 764, the facts strip and Header panel (#1225) 713 net deleted.
- Fix chains of 3 or more PRs: 15 found. Others include the preview tab state machine (3 PRs), OAM piece wrap (4 PRs in 4 days), content gate (6 PRs), slow-test timeouts (5 PRs, ended by the load-scaled gate in #1330).

## Measurements

| What | Number | Scope | Verifier re-ran |
|---|---|---|---|
| Merged PRs | 393 | `gh pr list`, 2026-09-27 to 2026-12-14 | Yes |
| PR size | median 236 lines, 59 over 1,000, 2 over 5,000 | same | Yes |
| Time open | median 1.4 h, 74 over 24 h, 27 over 72 h | same | Yes |
| Big PRs versus others | 7.8 h versus 0.7 h | same | Yes |
| `needs-owner` PRs | 61, median 8.6 h | same | Yes |
| Commits in December | 9, all dependency bumps | `git log` | Yes |
| File churn since 09-27 | 39 to 42 commits for top three files | `git log` | Yes, with small drift |
| Weekly merged count | 76, 100, 85, 25, 10, 62, 20 from 09-28 | one machine | No |
| Test code growth versus source | 3.4 times faster than theia source | net lines since 09-21 | No |
| Kind shares (fix 33% to 4%) | title heuristic | no | No |

## Refuted or downgraded

- "No decision to retire SpriteDrawEngine is recorded": wrong. `docs/decisions/2026-10-05-sprite-table-engine.md` says the `*Appearance` classes are retired, and #586 records the 2026-10-10 ruling. The real finding is "ruled, not executed" (47-1).
- "Fix share fell from 33% to 4%": downgraded. It is a title heuristic and post-rewrite titles are issue-style, so the 4% is a floor of unknown size.
- "Test code grew 3.4 times faster": not re-run; counts may include fixtures and files moved in the 09-21 import.
- "Weeks 10-12 and 10-19 show a stalled queue": numbers are real, the cause is a reading. A few big PRs could explain it.
- "RMW order bug passed SingleStepTests": inferred, not read from #592. Weakened to Plausible.
- "#1288 then #1307: the first did not hold": inferred from titles, diffs not read.
- Big PRs and `needs-owner` PRs correlating with rework: the open-time gap is confirmed, the rework link is not shown.
- Churn counts: small drift (39 versus 42), ranking unchanged.
- The report mixes PR and issue numbers in places (#614 carries #593).

## Still open from earlier reviews

- `13-patterns.md` line 192 (file-size and duplicate-helper findings): consistent with this lens; the same files (`map-view-widget.tsx`, `map-sprites.ts`, `SpriteDrawEngine.ts`) lead both lists.

## Not covered

- Issue history and review-comment counts per PR, so rework is inferred from titles.
- Open (unmerged) PRs and branches.
- April to May authorship, which pre-dates the Theia shell.
- Whether `project-protocol.ts` causes real merge conflicts (no conflict data pulled).
- Whether the diffs in each fix chain changed the same rule.
