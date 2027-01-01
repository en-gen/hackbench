# Port versus disassembly, slice 8 of 8 (last 12 extended handlers)

Reviewed the last 12 of 145 handlers in `src/rom/objectHandlers/extendedHandlers.ts` (0DE9AA, 0DEA3E, 0DE0AE, 0DDA68, 0DDA80, 0DEB6A, 0DEC68, 0DC2E9, 0DECC1, 0DA80D, 0DA846, 0DA87D). The reviewer read bank_0D.asm, recounted every `handler+N` operand offset, and ran a probe over the 29 extended object numbers at rows 0 to 26 and columns 0, 3, 8, 13, 15 of screen 5, on blank, page-1 and mixed grids, comparing the interpreter with the port. The verifier read the ASM and the port itself and checked the probe's cell addresses against its own trace; it did not re-run the probe. I re-opened the cited port lines at this commit and they match. Evidence limits: vanilla ROM only, one machine, horizontal levels only, tileset 0, nothing run in the app; vertical levels are owned by #654.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 87-1 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:1119`, `:1160`, `:1235` | 0DEB6A, 0DC2E9 and 0DA846 reset `cur.col = col0` every row. The ROM never restores the pointer, so a row that crosses a screen edge continues in the new screen at the origin column. Ext $80 at col 8 of screen 5, y=0: ROM row 1 starts at c104, port at c88, 260 cells differ (probe, vanilla, one machine). Ext $84 at col 8 differs in 220 cells; $93 and $94 at col 15 in 4 cells. No vanilla use ($80 and $84 appear in no level; $93 and $94 only in vertical levels at cols 4 and 6). | Do not change yet: the fix would reverse the port's declared "intent" policy, which needs the #655 ruling first. Then keep the screen the row ended in and drop the matching allow-list rows. | #655 |
| 87-2 | Low | Confirmed | `src/rom/objectHandlers/extendedHandlers.ts:1210`, `:1234`, `:1255` | 0DA80D, 0DA846 and 0DA87D step rows with `advanceRowRaw` (the `CODE_0DA97D` step), but the ROM uses `CODE_0DA82A`, which adds $200 to the pointer high byte on overflow. On a horizontal level, ext $91 at y=15 writes its 2nd tile at r5c96 in the ROM and r16c80 in the port (probe, vanilla). Same for $92 to $96 at rows 14 or 15. Vanilla uses $91 to $96 only in vertical levels $108 and $1ED, where the port is right. Only hacks placing them on a horizontal level at rows 14 or 15 differ. | None needed for vanilla. Add a comment on the three handlers that `CODE_0DA82A` differs from `CODE_0DA97D`, or add a wide row-step helper if horizontal is wanted. | none (#654 owns the vertical model) |
| 87-3 | Low | Plausible | `src/rom/objectHandlers/extendedHandlers.ts:1184` | 0DECC1 builds its jump target as bank $0D plus the 16-bit operand. The ROM's `JMP` is 16-bit, so the bank is the handler's own bank; the two differ only if a hack relocates the handler. | Use the handler's own bank instead of the literal $0D. | 02-6 |

## Patterns

- Block-stamp shape: 0DE9AA, 0DEA3E and 0DECC1 (plus 0DE9ED outside the slice) are one routine, an n-by-n block read row-major from a table, bookmarked rows, page 0. 0DDA68 and 0DDA80 are the 1- and 2-row cases. 0DA80D, 0DA846 and 0DA87D are page-1 variants that differ only in the row step. A `blockStamp(cur, table, x0, n)` helper would replace about 60 lines with about 15 across four handlers. 0DECC1's doc comment says it enters 0DE9ED but it re-implements the loop, which is why the bank hardcode exists.
- Row-step primitives: 87-1 and 87-2 are one defect class, handlers that lack a bookmark restore. The port hides the ROM's drift with `cur.col = col0`. Each row step should name which of `CODE_0DA97D`, `CODE_0DA82A` or a bookmark restore it ports.
- Ungated operand reads: none of the 12 gates its operand reads with an opcode check (`readGatedLongOperand` exists at `cursor.ts:240`). All use `readLongOperand`, which zero-fills unreadable bytes, plus `?? 0` on every table read (an unreadable tile becomes tile 0). Same class as 24-4. Only matters for hacks.
- Hardcoded values the ROM holds as immediates (all correct on vanilla, none affects vanilla): base subtractors ($61, $66, $71, $75, $7C, $91, $93, $95), loop counts (3x3, 4x4, 14 rows, 2 rows), skip tile $25 written as a literal in 0DC2E9 rather than `TILE_EMPTY`, tile $5F in 0DE0AE, start index 8 in 0DECC1. The data tables themselves are read from the ROM through the handler operands, which is correct.

## Measurements

| What | Number | Evidence scope | Verifier re-ran |
|---|---|---|---|
| Cells differing, ext $80 at col 8, y=0 | 260 | probe, vanilla ROM, one machine | No (addresses checked against own ASM trace) |
| Cells differing, ext $84 at col 8 | 220 | same | No |
| Cells differing, ext $93/$94 at col 15 | 4 | same | No |
| Handlers clean / with findings | 7 / 5 | probe plus ASM read, 12 handlers | Partly (read 0DEC68 and 0DECC1 bodies) |

## Refuted or downgraded

- 87-1 as a new defect: the verifier confirmed the ROM behavior but ruled it not new. The mechanism is already in the allow-list and #655 is the open owner ruling on these exact leaves, so the suggested fix is blocked on that ruling. Severity stays Low (no vanilla use).
- Reviewer's claim that the real-level oracle agrees on all 11 vertical maps for 87-2: the verifier did not re-run it, so that sentence is plausible only.
- Reviewer's "clean" verdict on 7 handlers: the verifier rates it Plausible, since only two were read body-to-ASM; the rest rests on the probe.

## Still open from earlier reviews

- 63-5: column 8 and 13 gap in the sweep for 0DEB6A and 0DC2E9, rediscovered here as part of 87-1.
- 02-6: 0DECC1 hardcodes bank $0D, rediscovered as 87-3.
- 24-4: ungated operand reads, same class as the pattern above.
- 63-1 and 02-3: page-byte problems; none occur in this slice (filled grids show no extra difference).

## Not covered

- Vertical levels (#654).
- Hack ROMs; only vanilla ASM and vanilla ROM bytes.
- Other callers of `CODE_0DA82A` outside this slice (verifier suggests grepping `JSR CODE_0DA82A` in bank_0D.asm).
- CPU-flag behavior inside `interpret.ts`, taken as the oracle.
- Columns other than 0, 3, 8, 13, 15 and screens other than 5.
