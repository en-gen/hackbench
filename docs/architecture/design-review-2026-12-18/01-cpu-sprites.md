# 65816 core, sprite interpreter, collision probe, L1 interpreter

Reviewed src/rom/cpu/**, src/rom/sprites/** (interp and ShellSprites), src/rom/collision/**, src/rom/objectHandlers/interpret.ts and theia/extension/src/node/map-sprites.ts at origin/develop e6b19d1d. The reviewer read every opcode group and ran SingleStep.test.ts against the SingleStepTests data (514 passed, 0 skipped, one machine, Node 26) and profiled sprite runs with probe scripts (vanilla ROM, Layer 1 level 105, 34 sprites, one machine). The verifier only read code and searched issues; it re-ran no probes, so every percentage below is the reviewer's own measurement. Evidence limits: vanilla ROM only, no hack ROM, no vertical level, nothing run in the app, sprite and collision unit suites not run. No CPU bug and no rule non-conformance was found.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 01-1 | Medium | Confirmed (code); 20.5 % figure Plausible | src/rom/sprites/interp/SpriteDispatch.ts:192 (notWordTableJump), :318-330 (resolveTables), called from SpriteRunner.ts runCore | `notWordTableJump` builds a machine and runs 256 probe calls with no cache, and `resolveTables` runs it on every sprite run (also neighbour runs, `startsBehind` reruns, reveal tries). CastleFlames.ts:139, RotatingRing.ts:110 and TorpedoLauncher.ts:138,145 call `checkExecutePtr` again. Reviewer measured 20.5 % of sprite time on level 105 (vanilla, one machine). Perf only, output is not wrong. | Cache the result per ROM (RunCache or cachedByVersion). The cache must first apply the `mapperProblem` guard, as `initTableOf` does, because the mapper byte is not a bus read and is not in the cache key. | #1123 |
| 01-2 | Low | Confirmed (code) | src/rom/sprites/interp/SpriteRunner.ts:387-412 | The `onWramWrite` hook does Set add/delete on every WRAM write (1.94 M writes on level 105, 5.1 % self time, vanilla, one machine). Only OAM tile bytes are read back, but `childTiles` (404-405, read at 672) also needs the raw offsets. | Return early for offsets nobody reads, keeping the `childTiles` path. Gain is smaller than the reviewer claimed. | none |
| 01-3 | Low | Confirmed (code) | src/rom/sprites/interp/SpriteBus.ts:169-192, Machine.ts:14-17 | Each opcode fetch maps the address two to three times (`romGuard`, `read`, `romByte`). `romByte`, `romOffset` and `read` were about 12 % self time (reviewer, one machine). | Build a page table once per ROM so the guard and the read share one lookup. Gain not measured. | none |
| 01-4 | Low | Plausible | src/rom/cpu/Cpu65816.ts:380-458 | Per-step Map and string work (`OTHER.get`, `INDEX_OPS.has(name)`, a four-element array per branch, `FLAG_OPS[op]`). `exec` plus `step` were 25 % of sprite self time. The 20 to 30 % gain is a guess. | Precompute a 256-entry dispatch table at module load; measure before and after. | none |
| 01-5 | Low | Confirmed (code), duplicate | src/rom/sprites/interp/SpriteBus.ts:96, Machine.ts | Every run builds a fresh machine and copies a 128 KB image (Machine 6.6 % inclusive, so that is the ceiling on the gain). TileProbe already restores from a dirty list. | One machine per interpRunner with snapshot and restore. | none (earlier 11-13 L4) |
| 01-6 | Low | Confirmed (code), partly duplicate | src/rom/sprites/interp/SpriteRunner.ts:818-1127 | `runCore` redoes per-ROM work each run (`mapperProblem`, `resolveLoop`, `shellLoad`, `resolvePointer`, `checkInitTables`, `checkGetRand`). Only `resolveTables` was shown to cost much. | Fold into 01-1 as one memoized per-ROM context. | none (earlier 11-13 L3, L5) |
| 01-7 | Low | Confirmed (code) | src/rom/sprites/interp/FiveEeries.ts:180-215 | FiveEeries has its own spawn loop. It passes no `expectNumber` (the check at SpriteRunner.ts:929-930 is skipped) and it continues after `SPAWN_SHORT` where `runSpawnedChildren` (SpawnedChildren.ts:71-84) stops. A hack spawner that stores another sprite number would be drawn with the eerie handler and no warning. Vanilla is unaffected. | Route FiveEeries through `runSpawnedChildren`. | none (earlier 11-05 table row) |
| 01-8 | Low | Confirmed (code), latent | src/rom/sprites/interp/RevealSearch.ts:124 vs SpriteRunner.ts:563 | The reveal search prefers `seed.loaded[0x14af]`; the runner lets `seed.onOff` override it. No caller sets `onOff` today. | One rule, in SpriteSeed. | none |
| 01-9 | Low | Confirmed (code), latent | src/rom/sprites/interp/SpriteDispatch.ts:262-270 | `initTableOf` does the RunCache lookup before any `mapperProblem` guard. Safe only because callers check first. | Put the guard at the top, as ClusterPath and LoadClass do. | none |
| 01-10 | Low | Confirmed (code) | src/rom/collision/TileProbe.ts:215 | `clearWritten()` fills 128 KB on every tracked run: about 10 ms of 164 ms (6 %) on 10 tiles of level 105 (reviewer, vanilla, one machine). | Keep a dirty list for `written`, as `restore` does for WRAM. | none |
| 01-11 | Low | Confirmed (code) | src/rom/sprites/interp/LevelLoader.ts:232,294,310 | `entriesOf` is computed three times per load. | Compute once in `loadLevelState` and pass it. | none (earlier 11-13 L5) |

## Patterns

- Spawner child loop is done two ways: ThreePlatforms uses `runSpawnedChildren`, FiveEeries has a private copy (01-7). Using the helper removes about 35 lines and one guard gap.
- Per-ROM checks are repeated per run instead of memoized: `resolveTables`, `shellLoad` (nine byte reads per call, also per neighbour), `mapperProblem`, `resolveLoop`. One `SpriteRomContext` built with `cachedByVersion` would replace these call sites and give 01-1 a home. Size not estimated by the reviewer.
- Fresh machine plus 128 KB copy per run in `runOnce`, `runCore`, the neighbour run, up to three `startsBehind` reruns, each reveal try and the camera probe. TileProbe already uses one machine with a dirty-list restore; that is the pattern to copy.
- The camera probe in map-sprites.ts:1043 builds its seed by hand without the `opening` the main run passes. interpDrawer takes 11 positional parameters (earlier D5). An options object or one seed helper would remove the divergence. The verifier found no visible effect (the probe reads only drawn parts), so this is hygiene.
- Three LoROM mappings: the bus mirrors (SpriteBus), `rom.readByte`/`readAt` returns null past the end, and interpret.ts `cart()` has its own. The check side is the stricter one, so a disagreement fails closed. Worth a comment, not a rewrite.
- Hand-seeded sprite runs (TorpedoLauncher.ts:195-235, RotatingRing, CastleFlames) do not share one seed and one check list with `SpriteRunner.load`. No wrong output shown; earlier 11-05 OAM decode duplication still applies.
- Small items not listed above: stale comment in LevelLoader.ts:430-442 (cites #798 as in progress, but it is merged; hand-seeded runs keeping cluster sprites is by design, so it is a comment fix); RopeLength.ts:77-84 reruns slot 0 on the rare gate-failed path; per-pass `hwWrites` and palette-list copies in SpriteRunner; map-sprites `scans` does a full upload run only to read `scansSlots`; interpret.ts builds about 30 closures and a Map per object; Compose.ts `vert` and `chain` are quadratic in walls (fine at current sizes). Not checked by the verifier.

## Measurements

All numbers are the reviewer's. The verifier did not re-run any of them.

| What | Number | Scope |
| --- | --- | --- |
| SingleStep.test.ts, CPU | 514 passed, 0 skipped, 32.5 s, 10,000 cases per opcode and mode | 512 data files, one machine, Node 26 |
| 34 interpRunner calls, Layer 1 level 105 | 571 to 593 ms, plus 24 to 38 ms level loader | vanilla ROM, one machine |
| Bus traffic on that run | 12.3 M reads, 1.94 M writes | same |
| `findReveal` share | 41.7 % inclusive | same, CPU profile |
| `resolveTables` / `notWordTableJump` | 22.0 % / 20.5 % inclusive | same |
| Machine constructor | 6.6 % inclusive | same |
| `onWramWrite` hook | 5.1 % self | same |
| CPU step cost | about 41 ns flat bus, 45 ns SpriteBus | toy loop, 30 M steps |
| TileProbe `clearWritten` | about 10 ms of 164 ms | 10 tiles, level 105, 3,016 fills |

## Refuted or downgraded

- 01-1 (reviewer: High): verifier set Medium. It is perf only, and #1123 already tracks it. The code claim is confirmed; the 20.5 % is plausible but unre-run. Verifier also added the mapper-guard requirement for the fix.
- Reveal search reruns the hidden probe (reviewer: Medium): overstated. It repeats one run only when the sprite drew at rest and the d=0 probe was the first blank one; the 41.7 % is mostly the 10 required probes and the search itself. Dropped from the table.
- `runCore` repeats per-ROM work (reviewer: Medium): overstated. The measured cost is almost all `resolveTables`. Kept as Low 01-6.
- Fresh machine per run, CPU dispatch, double opcode mapping, hook cost (reviewer: Medium): all Low. Gains are small, unmeasured, or the ceiling is a few percent.
- Three LoROM mappings (reviewer: Medium): overstated. Disagreement fails closed, no failing scenario given. Moved to Patterns.
- Camera probe seed lacks `opening` (reviewer: Low): Nit. `opening` only feeds `startsBehind`; drawn parts are the same.
- $4203 does not refresh $4214/$4215 (reviewer: Low): Nit, unproven. The reviewer's wording was also wrong: on bsnes the new value is (B << 8) | A, not the multiplicand. No SMW routine in scope reads it after a multiply. Dropped.
- Stale "#798 mid-change" comment and RopeLength rerun: Nits, folded into Patterns.
- TorpedoLauncher and RotatingRing hand seeding: Nit. No failing case given.

## Still open from earlier reviews

- 11-05 item 7: TOTAL_STEP_CAP is per Machine, not per sprite.
- #1153: `drawnByParent` reruns every sprite in mapSpriteFrames.
- 11-05 OAM decode duplication: `touchedOamParts` in CastleFlames, RotatingRing and TorpedoLauncher vs `readParts`.
- 11-13 L3: `notWordTableJump` uncached (now measured, 01-1, #1123).
- 11-13 L4: fresh machine per run (01-5).
- 11-13 L5: loader reruns per consumer, and `collisionRefusal` runs `loadLevelState` separately from the Probe.
- 11-13 L9: `compute` copies the whole ROM with `Buffer.from(bytes)` per call.
- D4: three 65816 evaluators.
- D5: interpDrawer has 11 positional parameters.

## Not covered

- No hack ROM and no vertical level profile; numbers are vanilla level 105 only.
- Gain of a dispatch table or page table was not measured.
- Sprite and collision unit suites were not run (only SingleStep.test.ts).
- RPC callers of map-sprites.ts and the caching above it were not traced.
- How many objects per level interpret.ts handles, and its budget hit rate, were not measured.
- Verifier skipped findings 14, 16, 18, 19, 23, 24, 25 (style and small perf items).
