# Second bug hunt: store and project layer

Reviewed WorkingRom, WorkingRomRegistry, OpsStore, Project, ExportPatch, Bps, atomicWrite, ProjectMeta, SaveStore, project-server and working-copy-notifier, all read in full, plus PaletteOp, EditEvent, RomRegistry, RecentProjects, project-connection and the IPS encoder where these call them. The reviewer ran five synthetic-data probes (esbuild bundles, no ROM corpus, one Windows machine, node 26). The verifier re-ran only two small checks (the N2 EEXIST open and the N1 regex) and did not re-run the random-trial probes or mutation-test any probe. Nothing was run in the app or on a real Windows device path. I re-opened the cited code at this commit; the line numbers hold.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 67-1 | Low | Confirmed | `src/project/SaveStore.ts:47` | The save-name device check matches only an exact name, so `NUL.Hack` passes unchanged while `Project.ts:140` (`RESERVED_DEVICE`, with an `(\..*)?` tail) would catch it. The verifier re-ran the regex. Windows treats the first dot segment as the device, so a save could go to the NUL device or fail at rename; that effect was not run. Needs a manifest `baseRom.title` of that form. | Export `RESERVED_DEVICE` from `Project.ts` and use it in `saveBaseName`. | none |
| 67-2 | Low | Confirmed | `src/project/atomicWrite.ts:21` | `openSync(tmp, 'wx')` throws EEXIST forever if a stale `<file>.<pid>.tmp` is left by a killed process and a later process reuses the PID. Nothing clears stale temps. Verifier re-ran the open step. Rare: needs a crash plus a reused PID. Affects every user of the helper (labels, meta, exports, saves). | Add a random suffix to the temp name and keep `wx`, or on EEXIST remove a regular file older than a minute and retry once. | none |
| 67-3 | Low | Confirmed | `theia/extension/src/node/project-server.ts:89` (`createProject`), `:100` (`openProject`) | `workingRoms.register` and `recent.remember` run after the project exists and have no try/catch. Both end in a plain `writeFileSync` (`RomRegistry.ts:139`, `RecentProjects.ts:113`). If one throws (locked or read-only app-data file), `createProject` rejects with the project already on disk, and a retry says "Directory is not empty"; `openProject` rejects an open that worked. Needs a locked app-data file. | Wrap the two bookkeeping calls in try/catch and return the project; the recent list is a convenience. | none |

## Patterns

- Reserved-name check exists twice and has diverged: `Project.ts:140` (with the dot tail) and `SaveStore.ts:47` (exact match only). One shared constant removes the divergence (about 1 line removed, one bug removed: 67-1).
- Non-atomic writes beside atomic ones: `atomicWrite` is used for labels, meta, exports and saves, while `RomRegistry.ts:139` and `RecentProjects.ts:113` use plain `fs.writeFileSync` (earlier 06-5 / 06-8). Routing both through `writeFileAtomic` would remove the torn-write risk, but 67-2 should be fixed first so the helper cannot lock out a file.
- Bookkeeping after a successful action is treated as fatal in `project-server.ts` (2 sites); a convenience write should not turn a success into a failure.
- Nit, folded in: `ExportPatch.ts:54` tests `inside.startsWith('..')`, which also matches an in-project export directory named `..x`. Use `inside === '..' || inside.startsWith('..' + path.sep)`. Not worth an issue (verifier: plausible, not re-checked).

## Measurements

| What | Result | Scope | Verifier re-ran |
|---|---|---|---|
| WorkingRom stack model, 400 random append/undo/redo/pop trials (headered and not, overlapping ops, last-byte ops, mixed masks) | 0 divergences from naive replay | synthetic, one machine | No |
| Registry plus disk, 600 random setWord/undo/redo/restart steps | bytes, stack and redo stack equal every step | synthetic, one machine | No |
| 3000 BPS encode/apply round trips, sizes 0 to 40 | all equal | synthetic, one machine | No |
| Export round trip, BPS and IPS, headered and not | applies back to target; IPS offsets carry header; `opCount` matches | synthetic, one machine | No |
| 300 sparse-random 1 MiB ROMs plus zeros and 0xFF through the word-edit path | only the true stale refusal is thrown | synthetic, one machine | No |
| N1 regex on `NUL.Hack` and `NUL` | `NUL.Hack` does not match, `NUL` does | one regex | Yes |
| N2 open with a leftover temp at the same PID | EEXIST | one machine | Yes |

## Refuted or downgraded

- No claim was refuted. The reviewer claimed nothing above Low and the verifier confirmed all three Low bugs.
- The `..x` nit was marked Plausible and not re-checked; it is kept only as a note above.
- The seven rediscovered items were not re-verified by the verifier; they are listed below as earlier IDs.

## Still open from earlier reviews

- 21-B1: a throwing listener in `WorkingRom.invalidate` leaves memory ahead of disk (`WorkingRom.ts:320`).
- 06-4: `createProject` stores manifest values (`summary: 123`, `authors: [1]`) that `assertManifestShape` then rejects on open (`Project.ts:226-231`, `:257`); the create variant is new detail.
- 22-1: stamp not refreshed after own writes.
- E13 and 44 notes: lexical layer sort breaks at 10,000 layer files; count-based layer naming.
- 06 note: `applyBps` `header >> 2` wraps at 2^31 (`Bps.ts:174`); needs a hostile patch, and the target CRC still guards.
- 06-5 / 06-8: `updateProject`, `RomRegistry` and `RecentProjects` write non-atomically.
- 06-6: a word write zeroes the bits its mask ignores (`PaletteOp.ts:85`).

## Not covered

Cross-process races (two app instances), real Windows device-path behavior for 67-1, and the ROM-corpus paths of `foldGfxRun` (covered by 43 and 03). The random-trial probes were not mutation-tested.
