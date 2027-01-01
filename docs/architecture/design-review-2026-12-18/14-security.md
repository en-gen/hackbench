# Security and robustness against hostile input

The reviewer read the code at develop e6b19d1d, with a threat model of a user opening a ROM, a `.hbproj` folder, a patch or a save someone else made, in the Electron app, in `start:browser` mode, and through the public repo's CI. A Sonnet sub-agent swept the ROM-driven loops in `src/rom`. The verifier re-traced the findings and built one probe: a synthetic 32 KB ROM with a chain of routines, run through `walkHandler`, which reproduced B1 (here 14-1) as exponential. I re-opened the cited code for the High and Medium items at this commit and the line numbers hold, except where noted. Evidence limits: nothing was run in the live app; no DNS-rebinding test was done; the private validation repo's runner was not read; the step totals for the budget findings are ceilings computed from caps, not measured; one machine, synthetic ROM only for the one probe.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 14-1 | High | Confirmed | `src/rom/dispatch/HandlerWalk.ts:324`, `:393` (probe at `:311-395`); entry `src/rom/dispatch/GfxRoutineReader.ts:141,163,167` | `probeReturns` never memoizes a depth-cap or cycle verdict, and its 1500-step budget is per probe, so a chain of routines that each branch and call the next doubles the work per level. Verifier probe (synthetic 32 KB ROM, one machine): probe depth 14, 16, 18, 20, 22 took 53, 160, 651, 2889, 17648 ms, about 4x per two levels. The default depth is 64, so it never finishes and the one backend event loop freezes. It can also hit a real romhack by accident, and `walkHandler` runs up to 3 times per sprite with a fresh memo each time. | Put one shared step counter on `ProbeCtx`, spent by every recursive probe, and return 'budget' when it runs out. Add a test that plants a branching non-returning chain (the verifier's probe is a ready fixture). | none |
| 14-2 | Medium | Plausible | `theia/browser-app/package.json:24`, `docs/runbooks/owner-launch.md:7`, `theia/browser-app/playwright.config.cjs:75` | Browser mode sets no `THEIA_HOSTS`, so Theia accepts a WebSocket whose Origin host equals the request Host header, and hands the token cookie to any request. A DNS-rebinding page in a browser that lets the rebind through could drive the backend file service (read and write any user file). Exposed only while `start:browser` runs; the browser side was not tested. The verifier would rate it Medium to Low. Electron is not affected (per-launch token). | Set `THEIA_HOSTS=127.0.0.1:3000,localhost:3000` in `start:browser`, the runbook and the Playwright `webServer` env, or add a backend contribution that refuses non-loopback `Host`. | none |
| 14-3 | Medium | Plausible | `.github/dependabot.yml:3`, `.github/workflows/dependabot-auto-merge.yml` | Dependabot npm patch and minor bumps auto-merge after checks with no `cooldown`, 0 required reviews and no `ignore-scripts`. A hijacked package with a `postinstall` could run on CI and, via the private nightly job, on the ROM runner (that last hop was not verified: the runner repo was not read). `ci.yml` also runs plain `npm ci` at `:99`, `:137`, `:236`. Verifier rating: Medium to Low, needs an upstream compromise. | Add `cooldown: { default-days: 7 }` to both ecosystems; use `npm ci --ignore-scripts` on the self-hosted runner and run the one needed script (`prepare`) explicitly. | none |
| 14-4 | Low | Confirmed | `src/project/OpsStore.ts:95,175`; `src/project/ProjectMeta.ts:27`; `src/project/SaveStore.ts:74,134`; `theia/extension/src/node/emulator-server.ts:67` | Six project-folder reads use plain `readFileSync`, not `readBounded`. A 1.9 GB `saves/<title>.1.srm` is read and sent to the renderer on any OS. A FIFO named `ops/0000.json` hangs the backend on macOS or Linux (not Windows). 100,000 tiny op files make open slow. | Route them through `readBounded` (about 1 MiB per JSON, `MAX_SAVE_BYTES` per `.srm`, 64 MiB per wasm) and add a layer-count ceiling in `layerFiles`. | none |
| 14-5 | Low | Confirmed | `src/project/OpsStore.ts:279-281` (also `:160-163`, `:239-245`), `SaveStore.ts`, `ProjectMeta.ts:40-46` vs `src/project/ExportPatch.ts:51-61` | The realpath guard against a symlinked folder exists only for `export/`. `clearRedo` does a recursive `rmSync` on `ops/redo` with no check, so a symlinked `ops` could delete a victim's `redo` folder. Needs a symlinked project folder, rare on Windows. | One `insideProject(projectDir, subdir)` helper taken from `ExportPatch.ts`, called by every writer. | none |
| 14-6 | Low | Confirmed | `src/project/RomRegistry.ts:140`, `CoreRegistry.ts:191`, `RecentProjects.ts:113`, `Project.ts:269`, `:378`, `OpsStore.ts:163`, `:244` | Seven writers use plain `writeFileSync` while `writeFileAtomic` exists. A crash mid-write truncates a registry (read then treats it as empty, so every project asks to locate the ROM) or leaves a half-written manifest. | Use `src/project/atomicWrite.ts` at all seven sites. | none |
| 14-7 | Low | Plausible | `src/rom/objectHandlers/interpret.ts:71`, loop `:381-382`; `interpretedDraw.ts:50` | `STEP_BUDGET` 250,000 is per object, and a refusal is not remembered. A crafted ROM with up to about 2,730 looping objects could cost about 6.8e8 steps per `expandMap`. The total is a ceiling; the "tens of seconds" was not measured. | Pass a per-map total budget to `interpret()` and skip the interpreter for the rest of the level after the first 'step budget' refusal. | none |
| 14-8 | Low | Plausible | `src/rom/sprites/interp/SpriteRunner.ts:104-112`; `RevealSearch.ts:100-141`; `theia/extension/src/node/map-sprites.ts:140` | Sprite runs cap at 200k steps per call and 1M per run, with no per-map cap. Worst case about 1.7e9 steps for one map, but only if every sprite is hostile, and replies are cached per map (`map-sprites.ts:1306-1322`), so it is paid once per map. | Cache the verdict per (sprite id, seed class), or add a per-map total (for example 20M) and mark the rest "unverified: budget". | none |
| 14-9 | Low | Plausible | `src/rom/collision/TileProbe.ts:37`; `src/rom/collision/MapCollision.ts:231,239` | Collision probing multiplies by distinct tiles (up to 512). It yields and cancels between tiles, so it stalls rather than freezes; `calibrate` and `probeAir` do not yield. | A per-layer total step cap checked after each tile. | none |
| 14-10 | Low | Plausible | `src/project/MapGroups.ts:92`; `theia/extension/src/browser/map-explorer-widget.tsx:378`; `theia/extension/src/browser/hackbench-contribution.ts:227` | Group names from a shared `meta/groups.json` and the 21-character ROM title are interpolated into Theia toasts, which render sanitized markdown. A crafted name could show a clickable link in HackBench's own UI (phishing grade). The link rendering was not run. | One `plainMessage(s)` helper that escapes markdown, used by every `messages.*` call that interpolates data. | none |
| 14-11 | Low | Plausible | `src/project/CoreRegistry.ts:63-131`; `theia/extension/src/browser/emulator-driver.ts:121-123` | A core the user picks runs as a script in the main renderer, and the check is a `.js` suffix, a sibling wasm and two marker strings. The code comment already says it is not a security boundary, and the user chooses the file, so this is the same trust as running a download. | Add a UI line when locating a core ("a core is a program; only use one you trust"), or pin known builds by SHA-256. | none |

## Patterns

- **Per-call budgets, no per-request total (14-1, 14-7, 14-8, 14-9).** Every interpreter has a per-call cap; none has a total per RPC request. One `WorkBudget` passed down from the RPC entry, with `spend(n)` throwing a refusal, would close all four the same way. The `cancelled()` callback in `MapCollision` is half of it already. Risk removed: four slow-or-hang paths; small code (about 30 lines plus call sites).
- **Bounded reads (14-4).** `readBounded` exists and covers the ROM and manifest; six project-folder reads bypass it. A gate test banning `readFileSync` in `src/project` and `theia/extension/src/node` outside the helper, in the style of `workingCopyGate.test.ts`, would keep it closed.
- **Inside-project guard (14-5).** Done once in `ExportPatch.ts:51-61`, needed in about four writers.
- **Atomic write (14-6).** `writeFileAtomic` is used by meta, saves and export; seven writers skip it.
- **Loopback Host check (14-2).** The spike servers check the Host header (`spikes/libretro-view-engine/t0/serve.py:40-42`); the shipped browser build relies on Theia's same-origin check.
- **Messages built from data (14-10).** Every `messages.*` call that interpolates strings may carry markdown; one escaping helper covers them.
- **Low items folded here:** no Content-Security-Policy in either app (feasible policy: `default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; connect-src 'self' ws://localhost:*`, test against Monaco); Theia's Electron navigation guard compares only the path (upstream, theoretical, not checked by the verifier); tools-only BPS apply truncates large headers to int32 at `src/rom/Bps.ts:174` (a CRC check rejects the result; use `Math.floor(header / 4) + 1`); `Project.ts:4-7` claims "no cartridge-derived bytes at all" while `OpsStore.ts:10-17` and `saves/` hold some; error text carries absolute user paths (`Project.ts:174`, `:316`, `BoundedRead.ts:31`); the owner's email and local Windows paths sit in about 15 tracked files (agent docs, `.mcp.json`, two scripts, spike scripts); `EmulatorServiceImpl.project()` re-checks what `workingRoms.get` checks anyway.
- **Dependencies:** `npm audit --omit=dev` shows 0 vulnerabilities in root production dependencies. The Theia group shows advisories (`ws`, `follow-redirects`, `semver`, `minimatch`, `glob`) all transitive through `@theia/*` 1.75.0 with negligible real exposure; `resolutions` can bump `ws` and `follow-redirects` as done for `dompurify` and `js-yaml`.

## Measurements

| What | Number | Scope |
|---|---|---|
| `walkHandler` time vs probe depth 14, 16, 18, 20, 22 | 53, 160, 651, 2889, 17648 ms | Verifier re-ran: synthetic 32 KB ROM, 70-routine chain, one machine |
| Object interpreter worst case | about 6.8e8 steps per map | Computed from caps, not run |
| Sprite runs worst case | about 1.7e9 steps per map | Computed from caps, not run |
| L3 stripe RLE puts | about 33M per load, a few hundred ms | Verifier's estimate, not measured |

## Refuted or downgraded

- Reviewer: B3 object interpreter budget is Medium. Verifier: Low to Medium, only gated handlers run it and the total was not measured. Kept Low (14-7).
- Reviewer: B4 sprite runs Medium/Low. Verifier: Low, a ceiling that needs every sprite hostile, and replies are cached per map.
- Reviewer: B5b L3 stripe RLE amplification is a finding. Verifier: overstated, about 33M cheap puts is a few hundred ms and memory is bounded. Dropped to info.
- Reviewer: B7 hostile core is Medium/Low. Verifier: overstated, the comment says so and the user picks the file. Low (14-11).
- Reviewer: B2 and B6 Medium. Verifier: Medium to Low, because B2 needs browser mode plus a permissive browser and B6 needs an upstream compromise and an unverified runner path. Kept at Medium with the caveat.
- Reviewer: B2 at `package.json:20`. The line is 24.
- B12 (no CSP) was skipped by the verifier as not a bug claim; B13 and B14 were not checked or are info only.

## Still open from earlier reviews

- T11 (design-review-2026-11-13): `ci.yml` tag pins, no job timeouts, no dependency audit in CI, Dependabot does not cover `theia/` for version updates.
- X2 (design-review-2026-11-13): owner email in `CHANGELOG.md:21`, now also in two agent docs.

## Not covered

- The 58k lines of `src/rom` were not read line by line; only the sub-agent sweep and one re-trace.
- No live DNS-rebinding test, no live run of the app.
- The private validation repo beyond the nightly gate and ref resolver (`e2e-playwright.yml`, `perf-nightly` unread).
- Theia frontend widgets beyond HTML sinks and messages; packaging, signing and auto-update (none exist yet).
