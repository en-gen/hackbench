# Tooling, build, CI and repo hygiene

Reviewed: `tools/**`, `.github/**`, `.githooks/**`, root and Theia manifests, every tsconfig, ESLint, Prettier, webpack and vitest configs, `.gitignore`, `.coderabbit.yaml`, the changelog scripts and the license files, at develop e6b19d1d. The method was reading, `tsc --noEmit` with extra strict flags (root TS 6.0.3, Theia extension TS 5.4.5), one local `check-content.mjs history` run (7.8 s) and read-only `gh run list` / `gh api` calls. A verifier then re-read the code and `gh` output for the bug and decision items. I re-opened the cited lines for every Medium item at this commit. Evidence limits: one machine, read-only, no Theia build, no Playwright, no full unit run. CI timings come from one run (43571307064, 2026-11-14). The verifier did not re-run timings or strict-flag counts. Branch protection was read from the rules API for develop only.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 11-1 | Medium | Confirmed (effect), Plausible (cause) | `.github/workflows/dependabot-auto-merge.yml:36,71` | The last `push` run of `ci.yml` on develop is 2026-11-14 (eac945e3). The 15 Dependabot merges since then have no push CI, CodeQL push scan or Scorecard run. Likely cause: auto-merge is armed with `GITHUB_TOKEN`, and pushes by that token start no workflows (standard GitHub rule, not proven here). The develop ruleset has `strict_required_status_checks_policy=false`, so stacked bot merges can land untested combinations. | Arm auto-merge with a GitHub App token or a repo-scoped PAT so the push is a normal event, or add a `schedule` / `workflow_run` backstop on develop. | none |
| 11-2 | Medium | Confirmed | `test/suite/unit/CapturePageBundle.test.ts:44`, `test/suite/unit/RevealSweep.test.ts:79`, `package.json:205-207` | Two unit tests run `npx tsx ...` and `tsx` is in no `package.json` or lockfile, so CI fetches the latest `tsx` from npm on each run. `ci.yml:128` has no `persist-credentials: false`. The test comment records 52.3 s worst case, mostly npx resolution (machine and dates in that comment). | Add `tsx` as a pinned devDependency and call it from `node_modules/.bin`, or use `node --experimental-strip-types`. | #814 |
| 11-3 | Medium | Confirmed (a ruled choice, so a decision item) | `.coderabbit.yaml:31-36` | CodeRabbit is the approving reviewer, but its path filter is `src/**`, `theia/**` and `theia/yarn.lock`. There is no CODEOWNERS. A PR that edits workflows, `.githooks/pre-push`, `check-content.mjs`, `ci-aggregate.mjs`, `package.json` or `package-lock.json` gets no required review. The filter comment cites an owner ruling of 2026-10-18. | Add those paths to the filter, or add a CODEOWNERS requiring the owner on them. Take it to the owner as a decision. | none |
| 11-4 | Medium | Plausible | `.github/workflows/ci.yml:142` | The full unit suite runs under v8 coverage on every PR: 8m57s of a 9m43s job, while every other job ends inside 2 min (one run, 2026-11-14). Codecov is informational (`codecov.yml`). Earlier T3 measured 13m40s. | Run plain `vitest run` on PRs and coverage on develop pushes (needs 11-1 fixed), or shard the job and merge the lcov. | none (earlier T3) |
| 11-5 | Low | Confirmed, Medium at release | `THIRD_PARTY_LICENSES.md:57` | The file is 79 lines and covers spc-player and the VS Code typings, plus a stale "packaged extension" paragraph. A packaged Electron app would also ship Theia (EPL-2.0), Electron and Chromium notices and the rest of the roughly 730-package Theia tree. Nothing is packaged today, so this is a later release blocker, not a current violation. Transitive licenses were not scanned. | Correct the stale paragraph now. Generate the notice file from the production tree in the packaging step. | none |
| 11-6 | Low | Confirmed | `.github/workflows/ci.yml:158` | `Upload coverage artifact` has no `if`, so a red unit run uploads nothing, while the Codecov step above it has `!cancelled()` and says the failing run is the one worth having. `Timing gates (serial)` (line 145) is also skipped on a unit failure. | `if: ${{ !cancelled() }}` on the artifact step; consider it on the timing step. | none |
| 11-7 | Low | Confirmed | `tools/scripts/check-content.mjs:400,847` | `checkTextContent` honours `content-gate: allow` pragmas in commit messages (rules `disasm-listing`, `base64`, `byte-tokens` are exemptable, lines 151-158). `content-gate-reviewed.txt` says message exemptions are a reviewed SHA list. Needs an author already trying to evade. | Ignore pragmas for `<commit message ...>` and `<tag ...>` labels. | none |
| 11-8 | Low | Confirmed | `tools/scripts/check-content.mjs:88-90,442,448` | `isLockfile` matches `package-lock.json` or `yarn.lock` in any directory, and `checkBlob` returns no findings for it. A `docs/x/yarn.lock` full of byte tables passes the text rules. | Match only `package-lock.json` and `theia/yarn.lock`. | none |
| 11-9 | Low | Plausible | `theia/extension/package.json:14` | Extension pins TS `~5.4.0`, but the hoisted `.bin/tsc` is 5.9.3 (yarn.lock line 7012). `tsc -p .` with that shim gives 10 errors (typed-array and `ImageData` overloads) that `npm run typecheck:theia` does not show. Not re-run by the verifier. | Bump to `~5.9.3` and fix the 10 errors, or document `typecheck:theia` as the only entry. | none |
| 11-10 | Low | Confirmed | `.gitignore:2-6` vs `tools/scripts/check-content.mjs:24` | The gate blocks `smc sfc rom srm mss ips bps spc cdl`; `.gitignore` ignores five of them. An `.spc`, `.srm` or `.cdl` shows in `git add .` and is caught only at push. | Ignore the same list; add a gate test to keep them in sync. | none |
| 11-11 | Low | Confirmed | `tools/scripts/changelog-combine.mjs:137` | Plain `.sort()` puts `1002-...` before `824-...`. 166 fragments are waiting, so the first release section will be in arbitrary order. | Sort by numeric issue prefix, then name. | none |
| 11-12 | Low | Plausible | `.github/workflows/ci.yml:99,137,236` | `npm ci` runs in three jobs; in `theia-typecheck` it takes 39 of 70 s (one run). `cache: npm` caches `~/.npm`, not `node_modules`. | Cache `node_modules` on the lockfile hash, or fold the Theia checks into `static`. | none |
| 11-13 | Low | Confirmed (code) | `tools/scripts/gitnexus-refresh.sh:43`, `tools/scripts/pr-image.sh:31` | `python` (often absent as such on Linux and macOS) and `base64 -w0` (GNU only) are assumed. Project is Windows-first with Git Bash, so harm is small. (Reviewer cited `pr-image.sh:85`; the line is 31.) | `python3 \|\| python`, or port to Node. | none |
| 11-14 | Low | Confirmed (code) | `theia/extension/src/browser/hackbench-contribution.ts:492` | `this.context.current = this.context.current` re-announces the project through a setter side effect, hidden by `eslint-disable no-self-assign`. Style, not a bug. | A named `ProjectContext.reannounce()`. | none |

## Patterns

- **Free strictness left off.** `noImplicitReturns` and `noFallthroughCasesInSwitch` cost 0 errors in both trees and are off. `noImplicitOverride` costs 1 (root) and 10 (Theia). `noUnusedLocals` costs 4 and 1. Other counts (root, Theia): `noPropertyAccessFromIndexSignature` 45, 66; `exactOptionalPropertyTypes` 49, 105; `noUncheckedIndexedAccess` 804, 776 (unchanged from the earlier review). Reviewer's measurement, TS 6.0.3 root and 5.4.5 Theia, not re-run.
- **Ten near-identical webpack configs** (`webpack.config.js:15-293`). A `webview(name, plugins)` factory would remove about 200 lines. Reference-only code, so stopping the per-PR build (T13) is the better fix.
- **Four vitest configs restate the base** (`vscode` alias, `globalSetup`). A shared `base` object spread into each `defineConfig` removes the repeat without `mergeConfig` concatenating `include`.
- **Two dispatch workflows share about 30 lines** (`e2e-dispatch.yml:49-80`, `corpus-dispatch.yml:57-86`): default-branch check, dispatch, poll for `DISPATCH_ID`. One tested script or composite action removes the drift risk.
- **`content` job interpolates `${{ }}` in `run`** (`ci.yml:68,73`) while `changes` and `build-and-test` use `env:`. SHAs today, so no injection. Move to `env:`.
- **Boundary rules rest on review only.** ESLint gives all of `theia/extension/src/**` both Node and browser globals (`eslint.config.mjs:100-106`). Greps are clean today (no `fs`/`path`/`node:` under `browser/` or `common/`; no `@theia`/`vscode` under `src/rom` or `src/project`), so a `no-restricted-imports` gate is cheap now (T5).
- **Cross-install dependencies.** `@playwright/test` is a root devDependency while the 66 Playwright files live in `theia/browser-app`. Same class as `@vue/reactivity` and `@smwcentral/spc-player`.
- **Two package managers** (npm root, yarn 1 in `theia/`): two lockfiles, two installs, Dependabot version updates for the root only (`dependabot.yml:3-4`), three TypeScript versions (6.0.3, 5.4.5, 5.9.3). Cheapest step: a `/theia` entry in `dependabot.yml` (T11).
- **Unused devDependencies:** `@typescript-eslint/eslint-plugin` and `parser` (`package.json:219-220`) are imported nowhere; `eslint.config.mjs:2` uses the meta package. Drop both.
- **Hard-coded ROM and owner paths** in seven `tools/*.ts` scripts, two Python scripts and the committed `.mcp.json`, instead of `test/suite/support/corpus.ts` (used by `lib/rom-windows.mjs:15`). Route them through `corpus.ts`.
- **Casts and disables in product code.** `any` is 0 in shipped code. Casts that lie about a value: `mapStore.ts:60`, `CharFactory.ts:88,98`, `SwitchBlockTiles.ts:39`. Of 5 product `eslint-disable`s, 4 are justified; the self-assign (11-14) is not.
- **ESLint is not type-aware** and lacks `consistent-type-imports`, an import-cycle rule and `eslint-plugin-react-hooks` (hooks used in `grid-overlay.tsx`, `pixel-image-button.tsx`, `properties-widget.tsx`).
- **Small cleanups (about 10 lines in all):** `tsconfig.json:21` excludes a nonexistent `src/test/**/*`; `.prettierignore` repeats `.gitignore`; `normalize-generated-docs.py:43` rewrites unchanged files; `perf/accept.sh:157-158` splits a `printf` format across a newline; em-dashes in `.gitignore` and `ISSUE_TEMPLATE/config.yml:5`; `pre-push` has no `set -euo pipefail`; `check-theia-install.mjs` prints `cmd /c rmdir` on every platform; no `.nvmrc` or `engines.node` (CI floats on Node 22).
- **Release readiness** (reviewer, git grep): no production build (both apps `--mode development`), no packaging, signing or update channel, version typed in four manifests, no release workflow, 166 changelog fragments never released.

## Measurements

| What | Number | Evidence scope |
| --- | --- | --- |
| Critical path (Changes, Unit, Build & Test) | about 10 min | one CI run, 2026-11-14; not re-run |
| Unit job, coverage step | 8m57s of 9m43s | same run; not re-run |
| Static job | 1m54s | same run |
| Theia type-check job | 1m13s, of which root `npm ci` 39 s | same run |
| Content policy job | 13 s | same run |
| Push CI runs on develop since 2026-11-14 | 0 of 15 commits | verifier re-ran `gh run list --event push` |
| `check-content.mjs history`, local | 7.8 s | one machine; red locally on local-only tags, CI unaffected (D59) |
| Fragments waiting | 166 | reviewer count |

## Refuted or downgraded

- Reviewer's B1 caveat "safe only if branch protection demands an up-to-date branch": moot, the develop ruleset has strict = false, so the risk is real. Cause (`GITHUB_TOKEN`) stays Plausible.
- R3 (CodeRabbit scope) is a ruled choice, so the verifier kept it only as a decision item.
- THIRD_PARTY_LICENSES gap: Medium only at release time; Low now because nothing is packaged.
- No finding was refuted outright. The reviewer's `pr-image.sh:85` cite was corrected to line 31.
- Not checked by the verifier (style, duplication or measured numbers): strict-flag counts, ESLint families, webpack and vitest duplication, small cleanups, timings.

## Still open from earlier reviews

- T1: Playwright never runs before merge (`ci.yml:202-206`).
- T2 and T3: coverage is the critical path (now 11-4).
- T4: test and tools trees not type-checked (`tsconfig.json:20`).
- T5: no gate for core-no-shell and browser-no-Node.
- T7: docs-only PRs skip gates that read docs (`ci-changes.mjs:10`).
- T8: the shipping app is never built in PR CI.
- T11: actions pinned by tag in `ci.yml`, no `timeout-minutes`, no dependency audit, no Dependabot `/theia` entry.
- T13: the reference extension compiles on every PR (50 s, 4 GB heap).
- Section 6: only `strict` on, ESLint has no type information, development-mode-only build, Theia app depends on root-only packages.
- Section 10: hard-coded home-directory ROM paths; five unreferenced scripts (`diff_cells.ts`, `dump_hidden_map16.ts`, `dump_level.ts`, `find_hidden_tiles.ts`, `verify_offsets.ts`).

## Not covered

- `tools/scripts/protocol.mjs` and `tools/perf/*.mjs` were skimmed for shell-outs only.
- About 4,500 lines of local ROM tooling (`capture_*.ts`, `hackSweep*.ts`, `spriteReport*.ts`, `gen_diff_images.ts`) were checked for paths, spawning and archives only.
- Branch protection beyond the develop ruleset, transitive licenses, Electron's bundled Node version and Electron security settings.
- No Theia build, no Playwright, no full unit run.
