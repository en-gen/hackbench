# Ports vs disassembly, slice 7 of 8 (extended handlers 93-107)

The reviewer read 15 of the 123 `handle_*` functions (all in `src/rom/objectHandlers/extendedHandlers.ts`) against `bank_0D.asm` and against the handler operand bytes in the vanilla ROM. They ran a probe comparing the port (`expandObject`) with the byte interpreter on 36 extended types: 3,840 cases, three starting grids, 16 columns, 5 rows, tileset 0, with 0 interpreter refusals. Further probes covered every slice object in the 7 corpus ROMs (one object at a time, blank grid, horizontal levels) and switch flags cleared one at a time. The verifier re-read the ASM, re-ran its own probe (vanilla, blank grid, row 10, columns 0 to 15, ext $49 $85 $8A $4A), diffed the shared routine bytes in the 7 ROMs, and searched issues. I re-opened the cited code at e6b19d1d and corrected line numbers. Limits: vanilla ROM for the main probes, the interpreter is the oracle (bytes, not an emulator), nothing run in the app, no vitest suite run, and the 11 handlers called clean were not re-probed by the verifier.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 86-1 | Medium | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:788` | `handle_0DEC8E` (ext $8A-$8D) never reads `cur.switchFlags`, but the ROM draws nothing when the matching palace flag is set (`bank_0D.asm:7901-7907`). Four vanilla levels use it (`$0C9`, `$0CA`, `$1D7`, `$1D8`), so marking a palace pressed in the map view still shows its block. Probe (vanilla, one object, only the matching palace cleared): 4 cells differ per type. | Gate on `cur.switchFlags` for the matching palace and return, as `handle_0DB583` and `handle_0DB58B` (`extendedHandlers.ts:359-388`) do. Add a differential row that varies flags. | none (#351 closed, origin of the differential) |
| 86-2 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:417` | Drift family: `0DEABF` (ext $49), `0DEC33` (ext $85) and `0DEC8E` reset the column every row, while the ROM keeps the advanced pointer once a row crosses a screen edge (`bank_0D.asm:7772-7790`, `7854-7872`, `7901-7919`; `bank_0D/MEMO.md:93`). Verifier probe (vanilla, blank grid, row 10): `0DEABF` differs at columns 10-15 only, `0DEC8E` at columns 14-15 only. No vanilla use at a drifting column. | Decide first: draw what the game draws (needs the pointer-carry model the interpreter has) or keep "draw the intent". If keeping, widen the allow-list rows to cover all drifting columns. | #655 (umbrella ruling) |
| 86-3 | Low | Confirmed | `test/suite/support/l1Differential.ts:73` | The sweep places columns 3, 0 and 15 only, so columns 10-14 for `0DEABF` and 14 for `0DEC8E` are never compared. The allow-list rows for both (`test/suite/support/l1AllowList.ts:117`) use `r.col === 15`, so they would not absorb those columns either. Nothing is red and nothing is pinned. | Add columns 10 and 14 to `PLACEMENTS`, or widen the two predicates to the true drift range. | none |
| 86-4 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:562` | `handle_0DA7C1` (ext $4A) calls `writeTile`, which stores the cursor page (0), but the ROM writes the low byte only (`bank_0D.asm:1762-1778`). Over a page-1 cell the port draws `$010` where the ROM leaves `$110`. Blank grid: 0 differences. Both vanilla uses (`$101`, `$1D3`) sit over page-0 cells. Same as 63-1. | Write the low byte only, keeping the existing page byte. | none |
| 86-5 | Low | Confirmed | `src/rom/objectHandlers/dispatch.ts:342` | `dispatchExtended` picks a port by table address alone. Kaizo Kindergarten v1.09 and Seven_Vanilla_Levels replace `CODE_0DA95B` (it adds `$13D7` to the pointer), yet the port draws stock output. The interpreter refuses every slice object there (for example Kaizo: ext $83 x261, $50 x116), so the port's output is unchecked on 2 of 7 corpus ROMs. Verifier confirmed the ROM bytes of all 7 ROMs; the interpreter counts are the reviewer's. | Check the shared write routine's bytes before running a port and refuse when they differ. | #556, #263 (related, not same wording) |
| 86-6 | Low | Plausible | `src/rom/objectHandlers/extendedHandlers.ts:610` | Four handlers return silently for an out-of-range table index (`0DCE67` at 610, `0DCE94` at 640, `0DEC8E` at 792, `0DC259` at 834) where the ROM has no bound check and reads past the table. Reached only if a hack points another extended number at these routines; none found in the corpus tables. | Drop the guards (ROM behavior) or route through `refuseUnported`. | none |

## Patterns

- Eleven of 15 handlers were clean on every probe grid. The sibling pair `handle_0DB583` and `handle_0DB58B` honors switch flags, and `handle_0DEC8E` does not: that is 86-1.
- Operand reads in these 15 handlers have no opcode gate, and a missing byte becomes tile 0 through `?? 0` (for example `extendedHandlers.ts:394-395`, `429`). `readGatedLongOperand` exists at `cursor.ts:240`. Same family as 02 "ungated operand reads" and 24-4. Sites: all 15 handlers. Gating would remove a silent-wrong-tile risk, size not estimated.
- Stock structure constants (widths, row counts, `SBC #$47` style bases, stride `$1B0` in `MAP16_BYTES_PER_SCREEN_H`) are hardcoded in about 13 handlers, where the ROM holds them as immediates. Reading the base immediate, as `0DEC8E` and `0DE95F` already do, would remove a class of hardcoded-value risk. Only the stride matters in practice, because 2 corpus ROMs change it (86-5). A table in the report lists each literal and its operand address; it is in `scratchpad\review2\86-ports.md`.
- Silent early return for an out-of-range index appears 4 times (86-6) and is the "silent failure" pattern from 02-patterns.

## Measurements

| What | Number | Evidence scope | Verifier re-ran |
|---|---|---|---|
| Port vs interpreter cases | 3,840 cases, 0 refusals | Vanilla, tileset 0, 36 extended types, 3 grids, 16 columns, 5 rows | No (own narrower probe) |
| `0DEABF` drift columns | 10-15 (verifier saw 73-78 cells at cols 10-15) | Vanilla, blank grid, row 10 | Yes |
| `0DEC33` drift columns | 1-15 (verifier 105-119 cells) | Vanilla, blank grid, row 10 | Yes |
| `0DEC8E` drift columns | 14 (4 cells), 15 (3 cells) | Vanilla, blank grid, row 10 | Yes |
| Switch flag cleared, ext $8A-$8D | 4 cells differ each | Vanilla, one object, only matching palace cleared | No (verifier read the ASM and port) |
| `0DA7C1` on all-page-1 grid | 80 of 80 cases differ | Vanilla, reviewer's probe | Verifier: 0 diffs on blank grid |
| Hack corpus: Grand Poo World 2 1.1 ext $85, Invictus 1.0 ext $49 | 35 of 35, 1 of 10 placements differ | Blank grid, object alone, no emulator | No |
| Shared routine bytes at file `$6A95B` | Kaizo and Seven_Vanilla_Levels differ, other 5 ROMs stock | 7 corpus ROMs | Yes |

## Refuted or downgraded

- Reviewer: `0DEC33` drift at columns 1-15 is a gap in the allow-list. Verifier: overstated, the row at `l1AllowList.ts:112` uses `r.col !== 0` and already absorbs every non-zero column; the report wrongly cited it as `col === 15`. Folded into 86-2 as a known quirk.
- Reviewer: F3 is "Medium as a fidelity gap". Verifier: Low, no vanilla placement drifts.
- Reviewer: F5 Low-Medium. Verifier: Low, facts confirmed but no defect in one handler.
- Reviewer: F4 Low. Verifier: nit, behavior for a hack reaching it is a guess either way. Kept as Low, Plausible.
- Hack corpus counts (Grand Poo World 2, Invictus): not re-run, listed as Plausible context in 86-2 only.

## Still open from earlier reviews

- 63-1: `0DA7C1` page byte overwrite, rediscovered here as 86-4.
- 24-4 and the 02 "ungated operand reads" bullet: same family as 86-5 and the operand-read pattern.

## Not covered

- The other 108 handlers (other slices).
- The 11 clean handlers were not re-probed by the verifier.
- Non-zero tilesets, vertical levels, rows beyond the 5 sampled, and hack ROMs other than the single-object corpus run.
- In-game behavior of the drift in real hacks (no emulator).
- Nothing run in the app or in the vitest suite.
