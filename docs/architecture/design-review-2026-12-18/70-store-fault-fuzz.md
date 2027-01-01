# Disk-fault injection on the edit store

The reviewer built a harness that injects one disk fault at a time into the edit store (`src/project/OpsStore.ts`, `src/project/WorkingRomRegistry.ts`, `src/project/atomicWrite.ts`). It ran 128 cases (random prefix steps, then edit, edit-with-redo, undo, redo, export bps or ips) and 11,052 injected faults in the final run. Fault modes: EIO, EBUSY/EPERM, ENOSPC with half a write, process death before or after a call, a sticky read-only disk, a sticky lock, and a partial recursive delete of `ops/redo`. The oracle compares disk state after a reopen with the before state or the after state. A planted defect (undo pops before pushing to redo) was caught 98 times, so the oracle can fail. The verifier read the cited code at e6b19d1d and re-ran the two micro repros (F4 and F5 reproduced). It did not re-run the 11k-fault matrix, so the fault counts are the reviewer's. Evidence limits: one Windows machine, a synthetic 256 KB ROM, no Gfx layers, nothing run in the app, no power-loss durability test. I re-checked the line numbers for the kept items at this commit.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 70-1 | Medium | Confirmed (by code reading) | `src/project/OpsStore.ts:250` | `commitLayer` and the other store renames use bare `renameSync`. `atomicWrite.ts:46` has `renameWithRetry` for the Windows EPERM/EBUSY case (antivirus, OneDrive), and the store does not use it. A transient rename failure is the most likely real-world trigger for 70-2, 70-5 and 70-6. The verifier added this point; the reviewer did not list it. | Use `renameWithRetry` in `commitLayer` and the other store renames. One-line change per site. | none |
| 70-2 | Medium | Confirmed | `src/project/WorkingRomRegistry.ts:485` (also `src/project/OpsStore.ts:250,279`) | A refused edit destroys the redo history. `persist` calls `clearRedo` before `commitLayer`; if the rename fails, `cleared` is already true, so the layer is popped but redo is not restored. Edit returns io-error, redo is gone on disk and in memory (shortest repro: edit, edit, undo, undo, then an edit with the rename of `0000.json.tmp` failing; 14 cases per fault mode, harness). The code comment at lines 465-471 admits the window. Only redo history is lost, no committed layer. Verifier rated it Low-Medium. | Move `ops/redo` aside with one rename, rename the staged layer, then delete the aside folder; rename it back on failure. | #634 (closed 2026-10-06; its fix covers a failed write, not a failed rename) |
| 70-3 | Low | Confirmed | `src/project/WorkingRomRegistry.ts:581` and `:643` | A layer left in both `ops/` and `ops/redo/` (failed unlink, or a crash between destination write and source delete) shows as a duplicate redo entry, and the stale `redo/0000.json` is hidden by `persistedOps` but never deleted. Micro repro (verifier re-ran): undo with unlink failing, then undo again gives `redo=[id,id]`. The reviewer's "redo refused forever" was not reproduced; the harm is a ghost entry and a permanent stray file. | In `get()` and `persistedOps`, delete the redo copy when an id is in both areas. | none (review id 44-1) |
| 70-4 | Low | Confirmed | `src/project/OpsStore.ts:159-164` | `appendTo` writes `ops/redo/NNNN.json` in place with `writeFileSync`, no temp and rename. ENOSPC or a kill mid-write leaves truncated JSON; `redo()` then returns `stale`. 19 of 19 cases at that cell (harness). The lenient loader keeps the project openable. | Write redo files with `writeFileAtomic` and discard on failure. | none |
| 70-5 | Low | Confirmed | `src/project/OpsStore.ts:161,279` | After a partial `clearRedo` (recursive rm fails after the first file), `undo` names the new redo file by file count and overwrites a surviving one. Micro repro (verifier re-ran): redo B is overwritten by A, no error shown. Root cause: layer files are named by count. 21 of 21 `RM_PARTIAL` cases reached a third state (harness). | Name files by max index + 1; use the 70-2 rename-aside fix instead of a recursive delete. | none (review id 06-2) |
| 70-6 | Low | Confirmed | `src/project/OpsStore.ts:46,161,242` | `layerFiles` starts with `fs.existsSync(dir)`, which returns false on any error, not only ENOENT. The next layer then takes index 0000 and the rename replaces layer 0, with status ok. Trigger is a one-off stat failure on a directory just written, so very rare; the loss is silent. The reviewer rated it Medium-Low; the verifier downsized it. | Use `readdirSync` and treat only ENOENT as empty. Name by max index + 1 (shares the 70-5 fix). | none |
| 70-7 | Low | Confirmed (by code reading) | `src/project/OpsStore.ts:244`; `src/project/WorkingRomRegistry.ts:491,621` | Failed staged writes leave `NNNN.json.tmp`: `staged` is undefined if the write inside `stageLayer` throws, and `appendLayer` in `redo()` has no discard. 31 and 13 cases (harness). Invisible to load and stamp because of the suffix filter. | Have `stageLayer` unlink its own temp on a throw; add a discard to `appendLayer`. | none |
| 70-8 | Low | Confirmed (by code reading) | `src/project/WorkingRomRegistry.ts:620-630` | `redo()` reports io-error but the layer is applied on the next `get()`: memory is rolled back, yet both areas hold the layer (44 cases, harness). Same cause as 70-3. | Same fix as 70-3. | none |
| 70-9 | Low | Confirmed, needs a second failure | `src/project/atomicWrite.ts:21` | If the cleanup `rmSync(tmp)` also fails after a failed export write, the temp name `out.bps.<pid>.tmp` stays and `openSync(tmp,'wx')` fails with EEXIST on every retry until restart. Export bytes were never torn. | Unique temp name per call (pid plus counter). | none (review id 67-2) |

## Patterns

- Layer file names come from the file count (`layerFiles(dir).length`) at three sites (`OpsStore.ts:161`, `:242`, and the stamp). Any gap or leftover collides. Naming by max index + 1 closes 70-5 and 70-6 together, a few lines.
- The store has two write styles: `writeFileAtomic` plus `renameWithRetry` in `atomicWrite.ts`, and bare `writeFileSync`/`renameSync` in `OpsStore.ts` (`appendTo`, `stageLayer`, `commitLayer`). The second is the source of 70-1, 70-4 and 70-7. Routing all store writes through the atomic helpers would remove the class; roughly 10 lines changed.
- "Clear then commit" ordering (70-2) and "write destination, then delete source" (70-3, 70-8) are both safe only if every step succeeds. One crash-safe move primitive (rename aside, rename in, delete aside) would cover edit, undo and redo.
- Held up: edit with no redo present, undo and redo on single faults, export (0 torn files in all export faults), and kills at any call (only a `.json.tmp` is left). Same fault matrix, one machine.

## Measurements

| What | Number | Scope | Re-run by verifier |
|---|---|---|---|
| Cases / injected faults, final run | 128 / 11,052 | One Windows machine, synthetic 256 KB ROM, no Gfx | No |
| Earlier run, fewer fault modes | 112 / 7,620 | Same | No |
| Planted-defect catches | 98 `third-state-on-disk` in 8 cases, 532 faults | Same harness | Files checked, not rebuilt |
| Faults skipped (fewer calls than the dry run) | 1,828 | Call ordinals approximate | No |
| 70-3 and 70-5 micro repros | Duplicate redo entry; redo B overwritten | Micro scripts | Yes |

## Refuted or downgraded

- 70-2 (reviewer Medium): downsized to Low-Medium. Only redo is lost, no committed layer; kept at Medium here because the bare `renameSync` (70-1) makes the trigger realistic on Windows.
- 70-3 (reviewer Medium, "known 44-1"): downsized to Low-Medium. The "redo refused with io-error forever" part was not reproduced; only a ghost second entry and a stray file.
- 70-6 (reviewer Medium-Low): downsized to Low. The loss is real but needs a rare stat failure.
- 70-4 (reviewer Medium-Low): downsized to Low. Needs disk-full or a kill during undo, and only redo is affected.
- 70-5 (reviewer Low, "confirmed with a user-visible loss"): stays Low; needs a partial recursive delete.
- 70-9: confirmed, but needs the cleanup itself to fail. The reviewer's "export-retry-throws after a death in the same process" case was already dropped as a harness artifact (a real restart has a new pid).
- Fault counts were not re-run by the verifier.

## Still open from earlier reviews

- 44-1: confirmed, narrower than stated (now 70-3).
- 06-2: confirmed with a user-visible loss (now 70-5).
- 67-2: confirmed (now 70-9).
- 44-3, 44-6, 06-3, 06-4: not in scope of this lens.

## Not covered

- Gfx layers (`setGfx`), `SaveStore`, manifest writes, `RomRegistry` and other `writeFileSync` users.
- Faults in the ROM reads of `get()` beyond the first, network drives, Linux and macOS rename semantics, and fsync durability after a real power loss (a "death" in the harness is a clean stop).
- Two simultaneous faults beyond the sticky modes.
- Whether a test covers the residual rename window of #634 (the verifier did not search the tests exhaustively).
