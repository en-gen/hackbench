# Project store and project format (src/project)

Reviewed every file in `src/project/`, the BPS and IPS encoders (`src/rom/Bps.ts`, `src/rom/Ips.ts`), the word-op reducer (`src/rom/PaletteOp.ts`), the gfx fold entry (`src/rom/GfxLayer.ts:71-145`), and `docs/architecture/project-format.md` and `rom-layout.md` against the code, at develop e6b19d1d. The reviewer read line by line and ran four synthetic vitest probes outside the repo. The verifier re-ran all four (4 of 4 pass), read the cited code and searched existing issues. Evidence limits: no ROM, no unit suite, no Theia build, nothing run in the app, one Windows machine. The two-instance race and the Windows file-lock cases were reasoned, not reproduced live. Linux and macOS behavior was not run. Where reviewer and verifier disagreed, the verifier's severity is used: only one finding stays Medium.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 06-1 | Medium | Confirmed | `docs/architecture/project-format.md:145` | The doc says offsets include the copier header and the patch applies to the same file variant. For BPS (the default) the code strips the header from both sides, so a user with a headered ROM is told the opposite of what the file does. Only IPS keeps the header. | Fix the doc: BPS is headerless, IPS keeps the header. Fix #246's text at the same time, since its premise is half out of date. | #246 |
| 06-2 | Low | Confirmed (mechanism) | `src/project/OpsStore.ts:159`, `:279` | A partial `clearRedo` (`rmSync` failing part-way) leaves a numbering gap, and the next undo writes index `count` over the existing top redo file. Probe: redo `[a, b, c]` minus `0000.json`, push `d`, read back `[b, d]`, so `c` is lost. The real trigger (EBUSY or EPERM mid-delete on Windows) is plausible but not shown. The comment at `WorkingRomRegistry.ts:466` ("disk was never touched") is false for this case. | Rename `ops/redo` to a trash name in one atomic step, then delete it best effort. Name new layers `max(index) + 1` and sort numerically. | #666 |
| 06-3 | Low | Confirmed (probe) | `src/project/OpsStore.ts:108` | Word layers from disk are not validated: `mask: 0` passes the stale check for any `old` and writes `$0000` (probe: word `$1234` restored to `$0000`). A non-string `address`, `old` or `new` surfaces as "s.trim is not a function", an address over 24 bits aliases, and file size is unbounded. Needs a hand-made ops file or an RPC caller; the UI does not do it. | One `parseWordLayer(unknown)` used by `loadFrom` and `setWord`, like `isGfxCharEdit` for gfx. Accept only a sane mask. | #239 (partly) |
| 06-4 | Low | Confirmed (probe) | `src/project/Project.ts:373` | `updateProject` merges `changes` without validation. `{ summary: 5 }` is written and the next `openProject` throws "summary is not a string". The frontend sends strings, so this is a contract gap. The write is also in place, not atomic. | `assertManifestShape(merged)` before the write, and write with `writeFileAtomic`. | #243 (write half) |
| 06-5 | Low | Confirmed (probe), by design for color | `src/rom/PaletteOp.ts:85` | A word write stores `new & mask` over both bytes, so bit 15 of a word holding `$8123` is cleared. The comment says this is intended for BGR555. The risk is a future partial mask (`$00FF` would zero the high byte) and an unrequested byte change in an export. The second half (a word at the last byte writes one byte) is practically unreachable. | `out = (current & ~mask) | (new & mask)`; refuse `offset + 2 > length`. | #239 |
| 06-6 | Low | Plausible | `src/project/OpsStore.ts:242`, `:250` | Two app instances on one project: layers are named by file count, the temp name has no pid and `renameSync` replaces the target. Verifier: stage, clear and rename run back to back in one synchronous call, so the window is microseconds. Not reproduced. | Commit with an exclusive create (`linkSync`, retry next index); single-instance lock. | none (11-13 B2 covers the missing lock) |
| 06-7 | Low | Plausible | `src/project/WorkingRomRegistry.ts:485`, `src/project/OpsStore.ts:249` | `commitLayer` is a bare `renameSync` that runs after the redo future is cleared. A transient Windows EPERM would refuse the edit (loud `io-error`) and the redo history is already gone. `renameWithRetry` exists in `atomicWrite.ts:47` and is unused here. | Use `renameWithRetry`; better, one OpsStore writer on `atomicWrite.ts`. | none (#666 adjacent) |
| 06-8 | Low | Plausible | `src/project/OpsStore.ts:163`, `:244` | No fsync anywhere in OpsStore, so "never in neither" for undo and redo holds for a process crash, not power loss. `WorkingRomRegistry.ts:577` states the guarantee without that scope. | fsync the destination before the unlink or rename that depends on it; state the scope in the comment. | #225, #243 |
| 06-9 | Low | Plausible | `src/project/OpsStore.ts:97`, `src/rom/WorkingRom.ts:285` | A torn top redo file loads as `unreadable`, and `redo()` tries it first and refuses, so deeper redo layers cannot be redone until a new edit clears the area. Needs a crash inside `appendTo`. | Quarantine unreadable entries at the top on load, or let a refused one be discarded. | #225 (same root) |
| 06-10 | Low | Plausible | `src/rom/WorkingRom.ts:272`, `src/project/WorkingRomRegistry.ts:571` | `undo()` notifies listeners before the disk move. A throwing listener leaves memory undone and disk unchanged, and the stamp is unchanged, so the cache is trusted after 2 s. The rollbacks at `:592` and `:629` run unguarded inside a `catch`. | Notify after persisting, or drop the stamp in every catch path. | 11-13 B1; none for undo |
| 06-11 | Low | Confirmed | `src/project/RecentProjects.ts:75` | `list()` drops entries whose manifest is missing now and writes the shorter list back, so a project on a drive not mounted at launch is forgotten. | Hide missing entries without persisting; drop on a failed click. | #243 |
| 06-12 | Low | Confirmed | `src/project/SaveStore.ts:134`, `:263`, `:218` | `loadSave` reads without a size bound while `storeSave` and `importSave` enforce `MAX_SAVE_BYTES`. `migrateLegacy` uses bare `renameSync` inside read paths, and `listForeignSaves` migrates and lists twice. | `readBounded(file, MAX_SAVE_BYTES)`; `renameWithRetry`; migrate once on open. | none |
| 06-13 | Low | Confirmed | `src/project/BoundedRead.ts:41` | `readBounded` stops at the first zero-length read, so a ROM that shrinks mid-read is hashed as a short file and `createProject` records a partial identity. Rare. | Throw when `got !== stat.size`. | none |
| 06-14 | Low | Confirmed, narrow | `src/project/WorkingRomRegistry.ts:299`, `src/project/DataBanksConfig.ts:67` | With no `objectCode` on disk and a read-only project folder, data-bank detection and a failing atomic write repeat on every `get()`. On a writable folder it is stored on the first call. | Remember the detected value on the cache entry; retry the write only on open. | none |
| 06-15 | Low | Confirmed (code), cost overstated | `src/project/WorkingRomRegistry.ts:288`, `:299`, `:396` | Every `get()` does two `openProject` calls (one via `readMeta`) and one `stat` per layer file. Real, but tens of layers is sub-millisecond; a 1,000-layer project is not realistic. Not measured. | Pass the parsed project into `readMeta`; cheap directory-level check before per-file stats. | #666 (opsStamp in passing) |
| 06-16 | Low | Confirmed (code), cost overstated | `src/rom/WorkingRom.ts:330`, `theia/extension/src/node/gfx-server.ts:71` | `bytesChangedBy` builds two full ROM prefixes and compares them, once per GFX Save click on a 1 to 4 MB buffer (milliseconds, not measured). The count is already in the layer's replaced record. | Compute from `replaced[].old` when `index` is the top. `scopeLine` (`WorkingRom.ts:338`) is test-only and can go. | none |
| 06-17 | Low | Plausible | `src/rom/WorkingRom.ts:395`, `src/rom/GfxLayer.ts:118` | Open folds each run of consecutive gfx layers separately, and each fold loads the whole GFX table. Alternating palette and gfx edits gives N full folds. Per-fold cost not measured; the proposed fix changes undo records and was not checked. | Measure first; then consider guarding the decompressor bytes so all gfx layers fold as one run. | none |
| 06-18 | Low | Confirmed, known | `src/rom/Bps.ts:89`, `docs/architecture/rom-layout.md:441` | `encodeBps` emits only SourceRead and TargetRead, so a GFX save that shifts the packed arena ships the moved streams as literals (`rom-layout.md` records 102,185 bytes for a one-pixel edit; that is the doc's figure, not re-measured). The patch is correct, only larger. The doc already schedules the relay for retirement. | Greedy SourceCopy at the last delta before TargetRead; build into a growable `Uint8Array`. | none |
| 06-19 | Low | Confirmed | `src/project/Project.ts:20`, `src/rom/PaletteOp.ts:21` | Stale doc and comment items: `Project.ts:20` says `export/` holds ".ips output"; `PaletteOp.ts:21` cites a nonexistent `WorkingRom.computeBytes`; `WorkingRomRegistry.ts:590` cites `setColor` (now `setWord`); `project-format.md` omits `groups.json`, the gfx layer shape and the manifest schema fields. | Fix the comments and add the missing doc lines. | 11-13 X8 (gfx shape) |

## Patterns

- **Three copies of one per-machine JSON store**: `RomRegistry.ts:126-141`, `CoreRegistry.ts:177-192`, `RecentProjects.ts:99-114` each have the same `read()` and a non-atomic `write()`. One `JsonFileStore<T>` over `writeFileAtomic` fixes 11-13 B2 for all three and removes about 45 lines.
- **Two write disciplines**: `atomicWrite.ts` is used by ExportPatch, ProjectMeta and most of SaveStore (5 sites); raw `fs` writes are used by OpsStore (stage, commit, redo append, unlink, `rmSync`), `Project.updateProject` and `createProject`, `RomRegistry`, `CoreRegistry`, `RecentProjects` and `migrateLegacy` (about 10 sites). OpsStore uses both inside one file (`:159` against `:239`). The `atomicWrite.ts` header claims to be the one writer.
- **`setWord` and `setGfx` are one function twice** (`WorkingRomRegistry.ts:433-461`, `:506-546`): a `commitEdit(manifestPath, layer, onRefuse)` holds it once. `undo` and `redo` (`:563-634`) are mirror images; a `moveTop(from, to)` helper removes duplicated destination-first and compensate logic.
- **Validation has one shared rule for gfx and none for word layers** (06-3). Extend the gfx pattern.
- **Small duplicates**: `isPlainObject` four times (`Aliases.ts:84`, `MapGroups.ts:66`, `DataBanksConfig.ts:21`, inline at `OpsStore.ts:105` and `Project.ts:176`); the Windows reserved-name regex twice (`Project.ts:140`, `SaveStore.ts:47`); `addrHex` (`WorkingRomRegistry.ts:120`) re-implements `hexs(n, 6)` from `src/rom/hex.ts:9`; `LayerScope` declared twice (`WorkingRom.ts:48`, `PatchLayer.ts:36`).
- **Where a named pattern would help: an intent journal.** Writing `ops/.pending.json` ("move id X from ops to redo") before each move and replaying or discarding it on open would make edit, undo and redo recoverable after a crash or half-failed delete (06-2, 06-8, 06-9) and would remove the "a layer in both is applied" rule in `persistedOps`. Risk removed, not lines.
- **Read paths that write**: `resolveDataBanks` (06-14), `RecentProjects.list()` (06-11), `listSaves` and `loadSave` rename (06-12).
- **Result type vs throw**: the registry returns discriminated unions; ExportPatch, Project, OpsStore and SaveStore throw; the RPC layer translates each differently. Not wrong, but uneven.
- **Dead or test-only code**: `WorkingRom.scopeLine` (`:338`), `MapGroups.seedIfVanilla` (`:135`, production uses `resolveGroups`), the `preview` scope and the `exportableBytes` filter (11-13 D8). `OpsStore.pixel()` copies each pixel twice on load (`:65`, `:130`). About 20 to 30 lines.
- **Style**: "colour", "behaviour", "favour" remain at `WorkingRom.ts:6,9,26,209`, `OpsStore.ts:16`, `WorkingRomRegistry.ts:100,117`.

## Measurements

None. Probes showed mechanisms only (4 of 4 pass, re-run by the verifier); no timing or size was measured. The 102,185-byte BPS figure is quoted from `rom-layout.md`.

## Refuted or downgraded

- Reviewer rated the two-instance layer overwrite Medium; verifier: Low, the cross-process window is microseconds and it was not reproduced (06-6).
- Reviewer rated partial `clearRedo` Medium; verifier: mechanism confirmed, trigger unproven, already tracked as #666 (kept Low, 06-2).
- Reviewer rated missing rename retry Medium; verifier: Low, the failure is loud and only the redo future is lost (06-7).
- Perf 1, 2 and 5 (every request O(layers), GFX save copies, BPS literals) were Medium; verifier: code is real but cost is a millisecond per user click or a larger patch only, so Low. Perf 3 (fold per gfx run) was Medium; verifier: Plausible and unmeasured, Low.
- IPS refusing a record at `$454F46` after a split: overstated; the refusal is deliberate (commented), only for files over 4.33 MB, and IPS is secondary. Folded into Low notes, not listed.
- `roms[sha256]` plain-object lookup: Nit, `entry.path` is undefined so `existsSync` is false; hardening only.
- Broken manifest reported as broken aliases file: Nit, the map RPC fails on the manifest first.
- Word write dropping bit 15: confirmed but by design for BGR555 (06-5).
- Reviewer's "Medium" count of 8 therefore becomes 1.

## Still open from earlier reviews

- Layer files named by count and sorted as text, past 9999 `10000.json` sorts before `9999.json`: #225, #658 (`OpsStore.ts:50`, `:161`, `:242`).
- Layer files and manifest written without fsync or retry, redo files straight to final name: #225, #243.
- `deleteSave` can report failure after the file is gone: 11-05 New 1 (`SaveStore.ts:164`).
- `applyOnTop` copies the whole ROM per edit: 11-13 section 2 (`WorkingRom.ts:351`).
- Every call re-reads every layer for 2 s after a write: 11-13 section 2 point 6.
- A throwing listener leaves an edit live and unpersisted: 11-13 B1.
- Per-machine registries non-atomic and lenient, no single-instance lock: 11-13 B2.
- Registry never evicts a working copy: 11-13 B8.
- Crash-left temp with a reused pid blocks atomic writes: 11-13 B9.
- `preview` scope dead, guarantee false: 11-13 D8.
- `project-format.md` omits the gfx layer shape: 11-13 X8.
- Export builds one object per changed byte: 11-13 section 10.
- `OpsStore` and `Project.ts` bypass `atomicWrite.ts`: 11-13 section 10.

## Not covered

- `GfxArena`, `GfxTable` and the fold internals past `GfxLayer.ts:145`.
- `decodeIps` and `applyBps` were read, not attacked. One note: `applyBps` uses `header >> 2` (`Bps.ts:174`) on a value that can exceed 2^31 from a crafted patch; it fails closed, but `Math.floor(header / 4)` is safer.
- Theia callers were read only where they bear on a finding.
- Linux and macOS behavior; any live reproduction of the two-instance or Windows lock cases.
