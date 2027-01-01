# Model-based fuzz of the edit store

The reviewer ran a seeded model-based fuzz probe against the edit store: real `WorkingRomRegistry`, `OpsStore`, `exportPatch`, `applyBps` and `decodeIps`/`applyPatches`, with a real temp project per sequence and a synthetic 512 KB ROM built in the probe. It drove 5,600 sequences (5 to 60 steps each, 181,962 steps) of edits, undo, redo, reopen, export and file tampering, and checked ten invariants after each step. Result: 0 violations, 0 exceptions. The verifier re-ran samples (seeds 1 to 40 and 3001 to 3040), re-ran the planted-defect check, and re-read the cited code. Evidence limits: one Windows machine, synthetic ROM only (no copier header), single process, no Gfx layer, no injected I/O faults, and the model copies the write rule from the code, so it checks consistency, not correctness of that rule. The full 5,600 sequences were not re-run by the verifier.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 61-1 | Low | Confirmed | src/rom/PaletteOp.ts:70-72, src/project/WorkingRom.ts:450 | A word edit at the last file byte is accepted: the missing high byte reads as 0 in the stale check and only one byte is written. It persists, reopens and exports consistently. No real palette or map word lives there. | Refuse an edit whose word spans past the end of the ROM, in `applyWords`, with a synthetic fixture test. | none |
| 61-2 | Low | Confirmed | src/rom/PaletteOp.ts:85, src/project/WorkingRom.ts:449-450 | A default-mask edit with `old == new` still writes a layer and clears bit 15 of the stored word. The stale check ignores bit 15 too. A Map16 caller that forgets `FULL_WORD_MASK` would lose bit 15 and the layer would look like a no-op. Already filed. | Covered by the existing issue; no new work from this review. | #239 |

## Patterns

- The fuzz model is a plain byte array replayed from a plain applied stack plus a redo stack. It is small enough to reuse as a standing oracle for any future change to `WorkingRom` or `OpsStore`. The probe lives in the reviewer's scratch area, not in the repo. Committing a trimmed version (about 200 lines, using the synthetic ROM the house rules already require) would add a regression net for the whole store.
- Mirror addresses (`$80xxxx`) map to the same offset as `$00xxxx` in `opFileOffset` (WorkingRom.ts:441). That is legitimate LoROM behavior. #239 covers the missing address gate. Nit only.
- The model encodes `new & mask`, the stale compare `(cur & mask) == (old & mask)` and the `?? 0` read from the implementation. A wrong rule shared by both would pass, which is why #239 shows as "matched on purpose" and not as a violation.

## Measurements

| What | Number | Scope |
|---|---|---|
| Sequences, steps, violations | 5,600 / 181,962 / 0 | Seeds 1 to 5600, one Windows machine, synthetic 512 KB ROM. Verifier re-ran only a sample. |
| Verifier sample re-run, seeds 1 to 40 | 1,260 steps, 0 violations | Verifier re-ran. |
| Verifier sample re-run, seeds 3001 to 3040 | 1,488 steps, 0 violations | Verifier re-ran. |
| Worker 0 counters | 700 sequences, 22,424 steps, every counter equal to steps | Verifier read the output file. |
| Export applied to base equals working bytes | 8,999 checks passed | Reviewer only, BPS and IPS. |
| Refused edit or redo leaves `ops/` and memory unchanged | 21,294 checks each | Reviewer only. |
| Planted defect (model ignores mask), byte check fired | 27 of 30 (reviewer), 19 of 20 (verifier re-run) | Verifier re-ran. |

## Refuted or downgraded

- Reviewer item 1 (edit at the last byte accepted) was listed as a behavior worth noting. The verifier confirmed it but called it overstated as a concern: Low, nit.
- Reviewer item 2 (bit 15 cleared on `old == new`) is a duplicate of #239, not a new finding.
- Reviewer item 3 (`$80xxxx` mirrors accepted) is legitimate LoROM behavior; folded into Patterns as a nit.
- Plant check count: the reviewer said 27 of 30, the verifier measured 19 of 20. Same conclusion: the byte check is live.

## Still open from earlier reviews

- 44-1 and 06-2: need I/O fault injection, not driven by this probe.
- 22-1: needs timing, not driven by this probe.
- #239: masked writes clear bits outside the mask and there is no address gate (open).

## Not covered

- Gfx layer save (needs the arena cart; the synthetic Gfx cart is not 512 KB).
- Injected I/O failures, id collisions (none seen in 182k steps), multi-process writers.
- The RACY stamp window (same mtime and size, file rewritten within 2 s): the touch step used a future mtime, so it was not hit. Reopen used a fresh registry, so the long-lived cache path was not exercised.
- Copier-header ROM.
