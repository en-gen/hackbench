# Ports vs disassembly, slice 6 of 8 (extendedHandlers.ts, 16 handlers)

Reviewed 16 extended-object handlers (0DA53D to 0DA760, `src/rom/objectHandlers/extendedHandlers.ts:42-561`) against SMWDisX `bank_0D.asm` and its helper routines. The reviewer checked all 21 operand offsets against the vanilla ROM bytes, then ran each port against the byte interpreter on filled grids (128 extended types x 16 columns x 27 rows, six fill modes) and on a vertical level (13 columns x 7 rows). The reviewer also scanned all 512 vanilla level streams for the two handlers with findings. The verifier re-ran only the two handlers with findings, on a blank grid. The other 14 "clean" verdicts were not independently re-run. Evidence limit: vanilla ROM only, one machine, nothing run in the app.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 85-1 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:425` (0DEABF), `src/rom/objectHandlers/extendedHandlers.ts:298` (0DC31E) | Neither ASM routine restores the screen pointer (no CODE_0DA6BA) after a row, so a row whose last tile lands on column 15 pushes later rows one screen right. The port resets the column per row and stays on the object's own screen. Ext $49 differs from the interpreter on 162 of 432 runs (start cols 10 to 15) and ext $90 on 54 of 432 (cols 14 and 15); verifier reran both on a blank grid, vanilla ROM. Hack-only: vanilla uses ($49 at x=0, $90 at cols 8 to 12) never reach it. | Model the drift (bump the bookmark screen after a row ends on col 15), or widen the sweep and the allow-list predicate to the real condition (`col + width > 15`) so it is pinned. Both must change together. | #655 (covers the col 15 rows only) |
| 85-2 | Low | Confirmed | `test/suite/support/l1AllowList.ts:118`, `test/suite/support/l1Differential.ts:73` | The allow-list absorbs 0DEABF and 0DC31E only for `r.col === 15`, and the sweep places objects at cols 3, 0 and 15 only. Cols 10 to 14 ($49) and col 14 ($90) are never compared, so the 85-1 drift is invisible to the oracle. Same blind spot as 63-5. | Add placements at cols 10 to 14 and widen the predicate with the 85-1 fix. | #655 |
| 85-3 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:409` | The comment says the ASM resets the column per row for 0DEABF. It does not (see 85-1). | Reword the comment to say the column comes from LevelLoadPos and the pointer is left advanced. | none |
| 85-4 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:215` | Comment calls the dragon coin "extended type 0x30". The dispatch table (bank_0D.asm, entry at line 1127) routes $41 to CODE_0DB2CA. | Fix the comment to $41. | none |

## Patterns

- Operand offsets: 14 of 16 handlers read their table or constant operands at fixed offsets without checking the opcode (`readLongOperand` and `readImmByte` return 0 on an unreadable byte). Only 0DB583 and 0DB58B gate on the opcode (`readGatedLongOperand`). All offsets are correct on vanilla. This is the earlier ungated-operand finding (02, 24), not new. Applying the gated reader to the other 13 would remove the hack-ROM divergence risk. Verifier spot-checked 0DEABF only.
- Hardcoded results of ASM immediates (12 rows): `extType - 0x10`, `0x13` page threshold, `- 0x42`, `- 0x44`, `- 0x47`, 6 per row and `0x4e`, 3 x 2, 2 x 2, 9 x 5 and 6 x 4, merge compares ($25, $49, $54). Several port comments name the ASM offset and then hardcode the value. No table is a JS literal; all tables come from the handler's own LDA.L operand. Estimated risk removed: low (hack ROMs that patch these immediates would diverge).
- Silent early return on an out-of-range index in 0DA57B, 0DA656, 0DA673, instead of the refusal list. Same as the 02 "silent failures" pattern.
- `extendedHandlers.ts:470` `A < 0x49 || A < 0x54` equals `A < 0x54` (logical identity, nit; folded into 02).

## Measurements

| What | Number | Scope |
|---|---|---|
| Ext $49 (0DEABF) differs from interpreter, blank grid | 162 of 432 runs | vanilla ROM, one machine; reviewer and verifier both ran |
| Ext $90 (0DC31E) differs from interpreter, blank grid | 54 of 432 runs | same; verifier reran |
| Other 14 handlers, filled grids, 6 modes | 0 differences in-block | reviewer only, vanilla ROM |
| Vertical level, in-block | 0 differences; objects crossing row 15 to 16 differ (13 to 75 of 91 per type) | reviewer only; documented missing wrap (#654, 63-3) |
| Vanilla use of $49 / $90 | 8 uses at x=0 / 15 uses at cols 8 to 12 | reviewer scan of 512 levels |

## Refuted or downgraded

- Nothing was refuted. The verifier found no overstated difference.
- Silent-return and ungated-operand rows, and "14 of 16 clean": the verifier marked Plausible only (not re-run), so they are not listed as findings.
- The `A < 0x49 || A < 0x54` item was rated Nit.

## Still open from earlier reviews

- 02 and 24: ungated operand reads in the handlers.
- 02: silent returns on out-of-range index.
- 63-3 and #654: vertical-level column and half wrap.
- 63-5: sweep placement blind spot (col 8), here for two more handlers.

## Not covered

- Handlers outside slice 6 (items 81 to 96 only; slices 1 to 5 and 7 to 8 are other reports).
- The 14 clean handlers were not independently re-run by the verifier.
- Hack ROMs that patch the hardcoded immediates, and any run in the app.
