# Tools and scripts (tools/**)

Reviewed `tools/` at origin/develop e6b19d1d. The reviewer read check-content.mjs, lib/rom-windows.mjs, run-lock.mjs, protocol and CI scripts, the shell and Python scripts, and the small TypeScript scripts line by line. The big capture and sprite-report scripts (capture_render.ts, spriteReport*.ts, the Lua dumpers, about 2,900 lines) were only skimmed. Probes ran in scratch git repos on one Windows machine: a copy of check-content.mjs in `range` mode, a run-lock concurrency driver, and a tsc config over `tools/scripts`. The verifier re-ran the lockfile probe, the em-dash pragma probe and the tsc probe. Nothing ran in the app, no vitest, no real git hook or push. Nothing was run against a real ROM.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 60-1 | Medium | Confirmed | tools/scripts/check-content.mjs:88,442,448 | `isLockfile` matches `yarn.lock` and `package-lock.json` at any folder depth, and the check returns before every text rule. Verifier probe (scratch repo, range mode): 80 disassembly lines in `sub/yarn.lock` were not reported; the same text in `sub/notlock.txt` was blocked as `disasm-listing`. Binary and path rules still apply. The verifier rates it Low to Medium under the accidents-only threat model. | Exempt only exact paths (root lockfiles and `theia/yarn.lock`), or keep the cheap rules (base64, byte tokens) on for lockfiles. | none |
| 60-2 | Medium | Plausible | tools/scripts/ci-changes.mjs:10; tools/scripts/ci-aggregate.mjs:11 | `isDoc` treats any `docs/` path or `.md` file as docs, so a docs-only PR may skip static and unit jobs. Unit and gate tests read the real `docs/protocols` (test/suite/unit/protocol.test.ts:146, test/suite/gates/protocolGate.test.ts:68, test/suite/unit/stateCutover.test.ts:379). The mechanism is confirmed; the verifier did not run a bad protocol file through the hook, so a bad file merging green and then erroring on each session turn is unproven. | Treat `docs/protocols/`, `.claude/`, `CLAUDE.md` and `changelog.d/` as code in ci-changes.mjs (about 4 lines), or run the protocol gate in the always-on content job. | none |
| 60-3 | Medium | Confirmed | tools/scripts/hack-sweep.ts:249; tools/scripts/spriteReportRun.ts:671; tools/scripts/capture_render.ts:864 | No tsconfig or CI step type-checks `tools/`. The verifier re-ran tsc over `tools/scripts` and got exactly 3 errors, all real type errors: `sweepOne` gets a narrower index entry type; `r.reason` read on a union arm without it; `drawPasses` gets `Record<string, number>` where a typed record is required. No runtime failure was shown (scripts run via tsx), so the verifier rates it Low to Medium. | Add `tsconfig.tools.json` and a `typecheck:tools` step in the static job; fix the 3 errors (make `SweepRun` generic over the entry type, narrow the return type, type the regs record). | none |
| 60-4 | Low | Confirmed | tools/scripts/check-content.mjs:156 | `em-dash` is listed in `EXEMPTABLE_RULES`, so the `allow em-dash` pragma is accepted, but `emDashHits` (about line 925) never reads pragmas. Verifier probe: a file with the pragma was still `BLOCKED (em-dash)`. | Drop `em-dash` from `EXEMPTABLE_RULES` (misuse becomes `bad-pragma`) or honor the pragma in `emDashHits`. | none |
| 60-5 | Low | Confirmed | tools/scripts/verify_offsets.ts:4; dump_hidden_map16.ts:6; dump_level.ts:18; diff_cells.ts:11; find_hidden_tiles.ts:17; gen_diff_images.ts:26; check_cgram.ts:38 | Seven scripts default to `~/Super Mario World (USA).vanilla.sfc`, which does not exist on this machine. The repo rule is `corpus.ts` (`romPath(VANILLA)`), which four other scripts already use. `find_sprite_levels.py` hardcodes user and project paths. | Delete the dead scripts (see Patterns), switch the rest to `romPath(VANILLA)`. | none |
| 60-6 | Low | Confirmed | tools/scripts/find_sprite_levels.py:31 | `parse_sprite_id` is `int(s.lstrip('$'), 16)`, but the docstring promises decimal too, so `10` gives $10, not $0A. The script also duplicates the smw-mcp `find_sprite_levels` tool. | Delete the script. | none |
| 60-7 | Low | Plausible | tools/scripts/check_cgram.ts:98 | Verdict script (exit 0/1/2 and a "compared zero" guard) with no committed red test; only `compareCgram` in src is covered. Breaks the "oracles must be proven able to fail" rule. The verifier did not re-grep every test spelling. | Move the loop into an exported function (as capture_gate_cli.ts does) and add a synthetic planted-defect test. | none |
| 60-8 | Low | Confirmed | tools/scripts/capture_gate_cli.ts:98 | `r.ok || matchesKnown(...)` short-circuits, so a fixed bug leaves its `--known` row with no signal, although the comment at line 74 promises it is flagged. | Call `matchesKnown` first, or fix the comment. | none |
| 60-14 | Low | Confirmed | tools/scripts/hack-fetch.ts:121 | `index.json` is written in place with `writeFileSync`; a crash mid-write truncates the store index. A first-of-day backup bounds the loss. Sibling hackSweepRun.ts:33 uses `writeFileAtomic`. | Use `writeFileAtomic` from src/project/atomicWrite. | none |
| 60-15 | Low | Confirmed | tools/scripts/check-theia-install.mjs:26 | Only `<root>/.worktrees` is skipped as a nested worktree; app-made worktrees live in `.claude/worktrees`, so a link from the main checkout into one is judged "inside" and not refused. Impact small. | Also skip `.claude/worktrees`. | none |
| 60-10 | Low | Plausible | tools/scripts/check-content.mjs:937,971 | `emDashHits` runs `git diff base head` (two trees) while the commit walk uses `head --not base`; a stale local base can show removed lines as added. The `diff --git a/x b/x` regex fails on quoted paths, so `path` keeps the previous file. Not reproduced; CI passes the real base. | `git diff base...head` and a `-z` parse. | none |
| 60-11 | Low | Plausible | tools/scripts/bisect.mjs:168; run-core.mjs:23; run-app.mjs:154; paired.mjs:214 | Captured child output uses Node's default 1 MiB `maxBuffer`; past it the child is killed and reported as exit null. Not measured. | Set `maxBuffer` (as check-content.mjs does) or stream to a file. | none |
| 60-12 | Low | Plausible | tools/scripts/perf/paired.mjs:228 | Harness overlay is restored in a `finally`; a killed process skips it, leaving the base checkout overlaid. run-app.mjs has a SIGINT handler, paired.mjs does not. | Add the same SIGINT cleanup. | none |
| 60-13 | Low | Plausible | tools/scripts/perf/run-core.mjs; run-app.mjs | Perf runners start vitest and Playwright without taking the run lock. | Wrap them in `run-lock.mjs acquire`, or state in the header that they are nightly only. | none |
| 60-16 | Low | Confirmed | tools/scripts/check-content.mjs:121 | The `build/icons` PNG allowlist checks only the 8-byte signature; any bytes after it pass. Safe against accidents only. | Walk the PNG chunks (about 15 lines). | none |
| 60-17 | Low | Plausible | tools/scripts/pr-image.sh | No test; output URL is not percent-encoded; an uploaded `x.before.png` prints a row for a possibly missing `x.after.png`; the pairing test is a substring match; `base64 -w0` is GNU only. | Encode URLs, exact-match the pair test. | none |
| 60-18 | Low | Plausible | tools/scripts/gitnexus-refresh.sh:25 | Falls back to unpinned `npx --yes gitnexus` when `.gitnexus/run.cjs` is absent; calls `python`, not `python3`. normalize-generated-docs.py:43 rewrites the file with zero replacements and turns CRLF into LF. | Pin the version; skip the write when nothing changed. | none |
| 60-19 | Low | Confirmed | tools/scripts/changelog-combine.mjs:40 | A literal TAB sits inside the string (`cat -A` shows `^I`), invisible in review. The script also writes CHANGELOG.md as LF only. | Use `'\t'`. | none |

## Patterns

- **Six "am I the main module" guards:** regex on argv[1] (check-content, five perf/*.mjs copies), realpath both sides (run-lock, check-theia-install), path.resolve compare (protocol), plain `===` (changelog-combine), `!argv[1] ||` (protocol-inject). A symlinked launch of protocol.mjs or changelog-combine.mjs exits 0 with no output. One `lib/isMain.mjs` would replace about 10 sites.
- **Four copies of "is this path inside the repo, through links":** hackFetch.ts, spriteReport.ts, capture_render.ts, check-theia-install.mjs. Same bug class each time (junctions, 8.3 names). One shared helper.
- **Duplicates that belong in src:** two PNG encoders (gen_diff_images.ts:55, spriteReport.ts:231) and two IPS appliers (hackFetch.ts:208-214 with a 16 MiB check, hack-sweep.ts:190-197 without). Move the IPS applier next to `decodeIps` in src/rom/Ips.ts; the unchecked copy loses its missing bound check.
- **Store and ROM location resolved four ways:** hack-fetch and hack-survey use `romPath(VANILLA)`; hack-sweep hardcodes `C:/Projects/hackbench-tools/hacks` (hack-sweep.ts:240-241); two env names for the fixtures dir (`HACKBENCH_FIXTURES_DIR`, `HB_MAPS_DIR`) and a hardcoded OneDrive default in 6 places.
- **Hand-rolled flag parsers** (run-lock, changelog-combine, hackFetch, reveal-sweep, rom-window-probe, check_cgram) next to `util.parseArgs` in capture_gate_cli, paired, compare, bisect, run-core.
- **Mesen dumpers** repeat the DUMPS_DIR chain and the Windows-only `mkdir` idiom (l1_dump.lua:301, l2:274, l3:215).
- **Deletion candidates, about 1,700 lines:** with no caller and no test, verify_offsets.ts (27), dump_hidden_map16.ts (17), find_sprite_levels.py (137). Move or delete with a stated owner: diff_cells.ts (101), dump_level.ts (107), find_hidden_tiles.ts (93), gen_diff_images.ts (623), stitch_map16_dumps.py (267). Delete check-staged-content.sh (3 lines, pinned by nothing).
- **Rule conformance:** CLAUDE.md says ROM-derived bytes are blocked on pre-push and in CI, but the `rom-window` rule cannot run in CI (no ROM) and prints `DID NOT RUN` with exit 0 (check-content.mjs:1127-1130). docs/testing.md says so honestly; CLAUDE.md should say "local only". No em-dashes in tools/**.

## Measurements

| What | Number | Scope |
|---|---|---|
| run-lock acquire race | 6 rounds of 12 parallel acquires on 3 slots: always exactly 3 held, never two of one team | Reviewer only, one machine, not re-run by verifier |
| tsc errors over tools/scripts | 3 | Re-run by verifier, DOM-lib probe config |
| Lockfile bypass | 80 listing lines unreported in `sub/yarn.lock` | Re-run by verifier, scratch repo, range mode |
| rom-window set build | up to 524,000 strings, about 40 MB, every pre-push when a ROM exists | Reviewer estimate, not measured |

## Refuted or downgraded

- No finding was refuted. Counts from the verifier: 11 confirmed, 8 plausible.
- 60-2 consequence: mechanism confirmed, but the verifier never ran a bad protocol file through the hook, so the green-merge-then-hook-error outcome is only plausible.
- 60-3: the reviewer's Medium was called generous by the verifier (Low to Medium): the three errors are real, but all sit in hand-run tsx scripts and none was shown to fail at runtime. Kept at Medium as a tree no compiler checks.
- 60-1: verifier rates it Low to Medium under the accidents-only model. Kept at Medium.
- run-lock.mjs race and bypass attacks failed (see Measurements); no finding.

## Still open from earlier reviews

- 11-2 (unpinned `npx tsx` in two unit tests) is the same family as 60-18.

## Not covered

- Only skimmed: capture_render.ts, capture_draw.ts, capture_decode.ts, capture_gate.ts, spriteReport.ts, spriteReportRun.ts, hackSweepReport.ts, hackSurvey.ts, gen_diff_images.ts beyond line 80, the three Lua dumpers beyond headers and file I/O. Decode math in these was not checked.
- Not run: vitest, git hooks, a real push (the ls-remote paths of `runPush` were read, not exercised), a real bisect, any perf run.
- Not profiled: spriteReport and capture_render per-map loops over 512 maps.
