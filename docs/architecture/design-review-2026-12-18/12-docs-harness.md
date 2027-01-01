# Documentation and the agent harness

Reviewed at origin/develop e6b19d1d: CLAUDE.md, `.claude/` (agents, rules, settings), `tools/scripts/protocol-inject.mjs`, `docs/` (agents, protocols, runbooks, architecture, decisions, rom), README, CONTRIBUTING and CHANGELOG. The reviewer read the harness files line by line, ran link and symbol-existence scripts, and checked about 606 claims (27 wrong or stale). The verifier re-read the cited lines, ran the SessionStart hook against this worktree, queried the live develop ruleset with `gh api`, and counted `git tag`. I re-opened the cited lines for every High and Medium item at this commit. Limits: nothing was run in the app. The owner's memory rulings of 2026-11-03 and 2026-11-04 could not be opened by the verifier, so their exact wording is taken from the reviewer. Whether CodeRabbit's required status stays red while threads are open is unproven. Plugin-side behavior was read, not run. About 48 docs/rom citations were checked, not all docs.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 12-1 | High | Confirmed | `.claude/agents/steward.md:19-22`; `docs/agents/tech-lead-reference.md:108-121` | Both files say develop needs one approving review and tell the steward to arm `gh pr merge --auto --squash`. The live ruleset 24086635 requires 0 approvals (required checks: Build & Test, Theia type-check, CodeQL, CodeRabbit). The newer rule (no auto-merge on team PRs, merge only on CodeRabbit approval plus green CI) lives only in owner memory. | Rewrite Merging and `steward.md` to the current rule, drop the auto-merge command, and record the 2026-11-03 and 2026-11-04 rulings as decision files. | none |
| 12-2 | Medium | Confirmed | `docs/agents/tech-lead-reference.md:117-122`; `.github/PULL_REQUEST_TEMPLATE.md:40`; `.claude/agents/steward.md:19`; `.claude/agents/implementer.md:28`; `docs/protocols/night-shift.md:22,24`; `docs/runbooks/morning-brief.md:8` | The `needs-owner` draft gate is still in six places, though the owner ruled on 2026-11-03 that PRs are not gated by them. Six such drafts (#1404, #1406, #1407, #1409, #1415, #1417) have sat open since 2026-11-13 and 14 (as of 2026-12-18, GitHub state read by the reviewer). | Remove the gate text, then decide what happens to the six drafts. | none |
| 12-3 | Medium | Confirmed | `docs/agents/tech-lead.md:35-42`; `tools/scripts/protocol-inject.mjs:30`; `docs/protocols/night-shift.md` changes 3 and 9 | The self-clear and resume-prompt loop is still documented and injected, though the owner ruled on 2026-11-04 that teams are disposable. The verifier ran the hook: it prints the night-shift changes live, including "Tech leads run in auto permission mode so a self-clear does not block". | Delete the self-clear machinery and the `2026-10-09-self-clear-round-trip` decision's live parts; keep `handoff`. | none |
| 12-4 | Medium | Confirmed | `.coderabbit.yaml:31-36`; `docs/agents/tech-lead-reference.md:77-81` | CodeRabbit is filtered to `src/**` and `theia/**` with `!**/*.md`, and operational Markdown skips Review and Verify. CI does read docs (content gate, `worktreeCommandGate`, `romTerminologyGate`, `protocolGate`), but nothing checks that paths or symbols named in docs exist. That is how 12-1 to 12-3 piled up. | Add a CI gate over tracked `.md` files: backticked repo paths exist, relative links resolve, CamelCase symbols appear in the tree. Prove it red on a planted dead path. | none |
| 12-5 | Medium | Confirmed | `CLAUDE.md:285-329`; `AGENTS.md` | The GitNexus block (3,287 bytes) says "MUST run impact analysis" and "NEVER rename with find-and-replace", but no GitNexus MCP server is configured in `.mcp.json` or the owner profile. `.gitnexus/` and the skills folder are gitignored (`.gitignore:148,154`), so fresh clones and linked worktrees lack them. The main checkout does have them and `npm run gitnexus` works, so this is dead weight, not a blocker. `#1939` is an upstream number. | Cut the block to one line (`npm run gitnexus` refreshes the index; the MCP tools are optional), or commit the server config and downgrade MUST to SHOULD. Drop the `AGENTS.md` copy. | none |
| 12-6 | Medium | Confirmed | `tools/scripts/protocol-inject.mjs:24-27,53`; `tools/scripts/protocol.mjs:338-339` | The hook labels the path "main checkout" but builds it from `CLAUDE_PROJECT_DIR`. The verifier ran it in this worktree and it printed the worktree's own `protocol.mjs`. Only `stateDirFor` resolves the real main checkout. `ba.md:3` says never to use a worktree's copy. The gate test runs with the repo's own directory, so it cannot catch this. | Resolve docsDir and protocolsDir from `mainCheckoutDir(cwd)`. Add a `protocolHookGate.test.ts` case with a linked-worktree cwd. | none |
| 12-7 | Medium | Confirmed | `docs/agents/ba.md:13,18`; `docs/agents/tech-lead-reference.md:169` vs `.claude/agents/planning.md:6,8`, `.claude/agents/overwatch.md:10` | Three files say who files issues three ways: BA, Planning (D40), and the Overwatch plugin. Earlier review item X12, still open. | Keep D40 (Planning files). Edit `ba.md:13,18` and `tech-lead-reference.md:169`. | none |
| 12-8 | Medium | Confirmed | `docs/agents/decision-briefs.md:14`; `docs/runbooks/morning-brief.md:12`; `docs/agents/tech-lead.md:33`; `.claude/agents/decisions.md:12-14` | Four files say who records a ruling four ways. Reviewer counts: 27 Ruled and 30 Proposed of 57 decision files, 12 of the Proposed already shipped, 0 promoted since 2026-11-13. The verifier re-counted 27 and 30 but not the 12 or the 0. | One rule (Decisions records, a docs PR promotes the file the same day). Batch-promote the shipped 12 or mark them "Implemented, not ruled". | none |
| 12-9 | Medium | Confirmed | `README.md:56-57,174-176`; `docs/architecture/project-format.md:160-163` | README says the project folder has "no Nintendo content", but project-format names the exception: op `old` and `new` are ROM-derived hex words. The README is the page users and lawyers read. | Add the exception sentence to the README, or link to project-format's copyright section. | none |
| 12-10 | Medium | Plausible | `.claude/agents/overwatch.md:14` vs `docs/agents/tech-lead.md:25` | "Teams never wait on Brian" against "nothing proceeds without the owner's explicit approval" (day-shift change 1). The plan-gate text exists; the verifier did not re-read both lines in full. | Rewrite day-shift change 1 to the Decisions route. | none |
| 12-11 | Low | Confirmed | `tools/scripts/protocol-inject.mjs:30` | Every SessionStart tells every session to register as BA or tech lead, including Planning, Decisions and Testing sessions. `protocol.mjs:327` accepts only `ba`, `tech-lead` and `both`. Role files override it. | Print the line only when no `--agent` role is set. | none |
| 12-12 | Low | Confirmed | `CHANGELOG.md:21,343,369-370` | CHANGELOG claims release 0.1.0 and links `v0.1.0`; `git tag -l 'v*'` is empty (verifier, this clone). A personal email sits at line 21. | Drop the 0.1.0 section or make it real; remove the email. | none |
| 12-13 | Low | Confirmed | `docs/rom/layer3-world-locked.md:6-7` | Names `entranceCameraX` in `src/rom/L3Loader.ts`. It is exported from `src/rom/L3EntranceCamera.ts:148`. | Change the path. | none |
| 12-14 | Low | Confirmed | `docs/decisions/2026-11-03-tide-l3-load-x.md:37` | Cites `map-screen.ts:264` for `drawL3Planes`. The function starts at `theia/extension/src/node/map-screen.ts:284`, and xOff is at `:306` (`wl ? -wl.camXPx : (l3.xPx ?? 0)`). The reviewer also cited `level-rendering.md:211`; the verifier did not find the same cite there. | Cite the symbol, not a line. | none |
| 12-15 | Low | Confirmed | `docs/architecture/project-format.md:94-99`; `docs/glossary.md:254-268` | Layer and op shapes are stale: gfx layers are `{kind:"gfx", chars}` (`src/project/OpsStore.ts:62-69`), and ops can carry `mask`. Earlier item X8. | Update both docs to `OpsLayer | GfxLayer | UnreadableLayer`. | none |
| 12-16 | Low | Confirmed | `docs/architecture/overview.md:97-104` | The edit sequence diagram shows an `applyOp` RPC persisting to ops; `palette-server.ts:44-50` calls `workingRoms.setWord` and the change reaches views through `WorkingCopyNotifier`. Earlier item X7. | Redraw to match `theia-shell.md:92-105`. | none |
| 12-17 | Low | Confirmed | `CLAUDE.md:7-13`; `docs/README.md:26`; `docs/agents/tech-lead-reference.md:3` | Say the hook injects the manuals. It prints paths only (`protocol-inject.mjs:30`). Earlier item X1. | Reword to "points at". | none |
| 12-18 | Low | Confirmed | `.mcp.json`; docs, CLAUDE.md and `.claude/` | Machine-local paths: the verifier counts 33 lines in 19 files (reviewer said 26 lines), excluding superpowers, plus a profile path in `.mcp.json`. `CONVENTIONS.md:43` bans them. Earlier item X11. | Replace with `<projects>` placeholders or env vars. | none |
| 12-19 | Low | Confirmed | `docs/runbooks/merge-detection.md:6`; `.claude/agents/grunt.md:4` | Runbook says "Sonnet grunt"; the grunt agent is `model: haiku`. | Pick one. | none |
| 12-20 | Low | Confirmed | `.claude/agents/implementer.md:26`; `docs/agents/tech-lead-reference.md:126-128` vs `docs/runbooks/merge-detection.md:8` | Repo says resolve the CodeRabbit thread yourself; the runbook says CodeRabbit usually resolves its own. The memory rule (not visible to the verifier) says leave it. | Align to the memory rule. | none |
| 12-21 | Low | Confirmed | `CLAUDE.md`; `.claude/rules/rom-interpretation.md:1-8` | Measured cost: CLAUDE.md is 18,635 bytes read on every agent call; the rules file is 16,179 bytes and loads for `src/**`, `test/**`, `tools/**`, node backend and `docs/rom/**`. The "about 9 KB removable" figure is an estimate. Whether to move content is a design call. | Cut the GitNexus block, duplicated tables and corpus history from CLAUDE.md; narrow the rules file's `paths:`. | none |
| 12-22 | Low | Confirmed | `changelog.d/coderabbit-allowance.md` vs `.coderabbit.yaml:47` | The fragment says auto reviews are off while the config has `auto_review.enabled: true`. 19 fragments (not 20) break the `<issue>-<slug>.md` rule. Dated fragments superseding each other is normal; only the release roll-up reads badly. | Delete the superseded CodeRabbit fragments; have `changelog-combine.mjs` refuse names without an issue number. | none |

## Patterns

- **Harness vs rulings.** The committed harness and the owner's current rulings disagree in three places (12-1, 12-2, 12-3), and the rulings live only in memory. One decision file per ruling would remove the divergence; nothing in CI would notice a new one (12-4).
- **One rule, many wordings.**
  - Corpus and CI rules ("CI has no ROM", `skipIf`, counts with and without the corpus): about 6 sites (`CLAUDE.md:209-216`, `codebase-map.md:87-108`, `testing.md:305`, three role files).
  - "No shell imports": 4 sites.
  - Worktree command: 3 copies, kept identical by `worktreeCommandGate.test.ts`. That gate is the model for any rule that must stay duplicated.
  - Outside contributors: 4 sites with different wording.
  - Fix: one home per rule and a pointer elsewhere. Estimated 1 to 2 KB off CLAUDE.md.
- **Who owns X, said several ways.** Filing issues (3 versions), recording rulings (4 versions), resolving CodeRabbit threads (2). A single "roles and ownership" table in `docs/agents/` would replace roughly a dozen scattered sentences.
- **Decision ids.** Queue ids, walk numbers ("D124 A") and R-numbers all appear in files. The reviewer counted about 84 ids in 214 files; the verifier did not re-run it. Use the file name as the only id.
- **Orphan docs.** The reviewer's link script found 48 docs with no inbound link (25 never named). The verifier did not re-run it. A generated "nothing orphaned" check in the 12-4 gate would catch these.
- **Docs that are issue history.** `docs/superpowers/plans/` (4,371 lines), the three `design-review-*` files (949 lines) and "Corrected" paragraphs in `docs/rom`. Moving them to a `history/` folder excluded from the claims gate would take about 5,000 lines out of the reader's path.
- **Remove-candidates (reviewer's, not verifier-checked):** the `simplify-reviewer` stage, the day-shift protocol's three stale changes, and per-run review-ledger rows. Keep the adversarial reviewer and verifier.

## Measurements

| What | Number | Scope |
| --- | --- | --- |
| `CLAUDE.md` size | 18,635 bytes; GitNexus block 3,287 bytes | e6b19d1d; verifier re-ran |
| `.claude/rules/rom-interpretation.md` size | 16,179 bytes | e6b19d1d; verifier re-ran |
| Develop ruleset required approvals | 0 | live GitHub, ruleset 24086635, verifier re-ran |
| Tags `v*` | none | this clone, verifier re-ran |
| Hook output in a worktree | prints worktree path as "main checkout" | verifier ran it once |
| Decision files | 27 Ruled, 30 Proposed | verifier counted by grep |
| Machine-local path lines | 33 in 19 files | verifier (reviewer: 26) |
| Claims checked | about 606, 27 wrong or stale | reviewer only |
| Relative links | 291 checked, 5 dead by the script; verifier showed 2 of the cited cases are not links | reviewer script |

## Refuted or downgraded

- **B3 (GitNexus), High to Medium.** The reviewer said no agent has the skills or the index. The main checkout has `.gitnexus/` and the skills; only fresh clones and linked worktrees lack them.
- **B12 (no gate reads docs), High to Medium.** CI already reads docs through several gates; what is missing is a claims check.
- **B9 (changelog fragments), Medium to Low.** 19 fragments break the name rule, not 20 (the count included `README.md`). Later fragments superseding earlier ones is normal.
- **B2c, Plausible.** The verifier did not re-read both lines in full.
- **B1 "approval needed", scope narrowed.** Whether CodeRabbit stays red on open threads is unproven.
- **B2 severity, High to Medium.** The verifier saw stale text plus six stuck PRs, not a runtime fault. The memory half of the rulings is unchecked.
- **B5, Medium to Low.** One misdirecting line that role files override.
- **R1 count.** Verifier counted more (33 lines, 19 files) than the reviewer (26 lines).

## Dropped

- **B10 dead links.** Wrong: `changelog.d/141-map-diff-pin.md:4` is written for the root `CHANGELOG.md`, where the link resolves, and the two superpowers hits are text to paste, not links.
- **A17 (`readEntrySite` does not exist).** Wrong: it is exported at `src/rom/SubmapFlagGate.ts:337` and called at `:485`. `biasThreshold` is pseudo-code, not a symbol.

## Still open from earlier reviews

- X1: hook paragraph in CLAUDE.md (12-17).
- X2: personal email and phantom 0.1.0 release in CHANGELOG (12-12).
- X3: decision ids not resolvable (Patterns).
- X4: pre-public numbers in docs (`theia-shell.md:356` cites #562 for a different PR).
- X5: no doc for the shipping render pipeline (`docs/rom/level-rendering.md:10-20`).
- X6: GitNexus mandatory but gitignored, duplicated in AGENTS.md (12-5).
- X7: overview edit sequence diagram (12-16).
- X8: glossary Op and Layer, project-format gfx layer shape (12-15).
- X9: contributors not told how to run Playwright.
- X10: Proposed decisions pile up, index unordered (12-8).
- X11: machine-local paths (12-18).
- X12: manuals disagree on who files issues (12-7).
- T7: docs-only PRs skip the gates that read docs (12-4).

## Not covered

- `docs/sprites/*` (about 6,300 lines), `docs/superpowers/*` (about 6,600 lines), `docs/ideas`, `docs/spikes`, `docs/mockups`: link and symbol scripts only.
- `docs/testing.md` except cited sections; CHANGELOG `[Unreleased]` except head and tail; 146 of the 154 changelog fragments.
- ROM facts in `docs/architecture/rom-layout.md` and `docs/sprites`. 15 SMWDisX citations in `docs/rom` were opened and all were correct.
- Gitignored local files (`.claude/state`, `.claude/probes`, generated skills).
- Overwatch plugin overlap (duplicate agent names, a "no harness.json" notice on every session, `.overwatch/` namespace sharing): the reviewer read it, the verifier did not check it. Plugin-side changes go through the Overwatch repo session.
