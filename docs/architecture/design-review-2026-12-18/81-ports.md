# Port versus disassembly, slice 2 of 8 (standard handlers 17 to 32)

Reviewed 16 standard-object handlers in `src/rom/objectHandlers/standardHandlers.ts` (0DB224, 0DAB3E with its 10 pipe shapes, 0DAB0D, 0DB73F, 0DB7AA, 0DD103, 0DD145, 0DB916, 0DB91E, 0DB336, 0DCF12, 0DCF33, 0DC42E, 0DC44F, 0DC478, 0DC4C9; 25 leaf routines). The reviewer ran differential probes of the port (`expandObject`) against the byte interpreter on 32-screen grids (all 256 sizes, many placements, blank, page-1 and random fills, plus every standard object of the 512 vanilla levels at its real position), and read the ASM in full for 0DB224, 0DD103, 0DD145, 0DAE6D and the cursor helpers. The verifier re-ran the blank-grid probe for all pipe shapes, re-read the ASM for the one new finding, and grepped the allow-list and issues. Evidence limits: vanilla ROM only, one machine, horizontal levels only, no hack ROMs, nothing run in the app. The other handlers were compared by differential plus a read of the port, not line by line against the ASM.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 81-1 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:1463 | pipeVariant6 (CODE_0DAE6D) draws a slope lip at the wrong cell when a diagonal step starts at LevelLoadPos >= $EE (carry out of the byte). The ROM adds +$100 and never undoes it, so the interpreter writes the lip at screen+1 row 4 and the port draws the intended cell. Blank grid, vanilla ROM, one machine: 342 of 6,912 lo-nibble-6 runs of object $12 differ (204 of 4,992 fitting placements). Vanilla: 5 uses in 2 levels, 0 differ, so only hacks or edited levels are affected. | Add an allow-list row in the "game quirks: port draws the intent" group (test/suite/support/l1AllowList.ts:108) plus a differential placement at column 14 and 15 so the row can fail. Alternative: add 0DAE6D to INTERPRETED_HANDLERS. | none (#1107 tracks retiring the ports) |
| 81-2 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:1037, 1928, 1936, 1942, 1975, 1981, 1986 | Tile values are hardcoded where the ROM holds them as immediates and the neighbors are read with `readImmByte`: pipeVariant0 fill $3F (:1037), 0DD103 caps and middle $07/$0A/$08/$09/$0B and the $73 to $75 range (:1928-1942), 0DD145 $73/$74/$75 (:1975-1986). The 0DD103 range test is exact for stock code. A patched immediate would draw stock tiles. Verifier confirmed 0DAB6E and 0DD103; 0DD145 immediates not re-read. | Read each immediate with `readImmByte` after an opcode gate (byte offsets not yet computed), or retire the ports under #1107. | #1107 (indirect) |

## Patterns

- Operand reads without an opcode gate: 12 of the 16 handlers read operands with `readImmByte` or `readLongOperand` with no gate (0DB224 x6, 0DAB0D x3, 0DAB3E table base and all pipe variants, 0DB73F, 0DB7AA x10, 0DB336, 0DCF12, 0DCF33, 0DC42E, 0DC44F, 0DC478, 0DC4C9). Only 0DB916 and 0DB91E use `readGatedLongOperand` (:2029), and even there `writeSwitchBlockRect` takes X from an ungated `readImmByte(handlerAddr + 1)` (:2028). Verifier: plausible, 0DD103 and 0DAB3E bodies confirmed ungated, rest not re-checked.
- Unreadable bytes read as 0: `readImmByte` and `readLongOperand` return 0 for an unreadable byte (cursor.ts:219-231) and table reads use `?? 0` (:918, 925, 929, 1730, 2031, 2094, 2115, 2137, 2157, 2204-2206). A truncated or edited ROM draws tile $00 instead of refusing. One shared "refuse on unreadable" helper would replace about 12 sites.
- Table addresses: all table addresses in the slice come from the handler's own operands; no absolute vanilla address and no vanilla fallback appears in these 16 handlers.
- Sweep gap: the official differential sweep (test/suite/support/l1Differential.ts PLACEMENTS, lines 73-77) uses columns 0/3/15 and rows 2/18/10/0/26, so it never lands a diagonal at column 14/15 on row 14/15. A differential placement at column 14 would catch 81-1 and similar carry quirks.
- Loop counts, page bytes and cursor moves were checked by reading and match the ASM for 0DB224, 0DD103, 0DD145 and 0DAB3E (size low nibble reduced mod 10). Clean in every probe and in vanilla: 0DAB0D, 0DB73F, 0DB916, 0DB91E, 0DB336, 0DCF12, 0DCF33, 0DC42E, 0DC44F (the verifier re-ran only the 9 other pipe shapes; the rest of this list is the reviewer's).

## Measurements

| What | Number | Scope | Re-run by verifier |
|---|---|---|---|
| pipeVariant6 differences, object $12, all 256 sizes x 432 positions, blank grid | 342 of 6,912 | vanilla ROM, one machine | Yes (probe7) |
| Other pipe shapes (lo 0-4, 7, 8, 9) differences, same sweep | 0 | same | Yes |
| pipeVariant6 differences on placements that fit in 27 rows | 204 of 4,992 (plus 138 of 1,920 that do not fit) | same | No |
| Vanilla uses of 0DAE6D that differ | 0 of 5 uses in 2 levels | 512 vanilla levels, horizontal only | No |
| Other handlers over blank and filled fills, and in vanilla | 0 unexplained differences | same | No |

## Refuted or downgraded

- 81-1 reviewer severity Medium: verifier downgraded to Low. The ROM quirk is real and the port draws the intent, but only hacks or edited levels reach it, and the repo already allow-lists the same class (0DC4C9 drift). The verifier also found the cheaper fix is an allow-list row, not interpreting the handler. Wording "row 14/15 and column 14/15" is loose: the carry occurs for LevelLoadPos >= $EE.
- Rediscovered 02-1 (pipeVariant5, 0DADEB wrong shape, 6,480 of 6,912 in the re-run): overstated as a live defect. 0DADEB is in INTERPRETED_HANDLERS (interpretedGate.ts:11) and the dispatcher uses the interpreter when drawing (standardHandlers.ts:960), so only the unused port path differs. Info.
- Hardcoded values and operand gates were listed by the reviewer as rule non-conformance; the verifier ranks them Low and covered only indirectly by #1107.

## Still open from earlier reviews

- 02-1: pipeVariant5 (0DADEB) port shape wrong, masked by INTERPRETED_HANDLERS.
- 63-1 / 02-3: 0DB7AA (standardHandlers.ts:1843, 1882) `setPage0` overwrites a page-1 cell's page byte; 1,024 of 1,024 runs on the page-1 fill, 256 of 1,024 on random fill, 0 on blank (reviewer, not re-run; verifier: plausible). Allow-list row at l1AllowList.ts:107 covers only unfit rows.
- #369 / 02-9: size-0 wraps in 0DB224, 0DC478, 0DD103, 0DD145 (DEC/BNE wraps to 256); allow-listed at l1AllowList.ts:80, 89-91; 0 vanilla differences.
- 0DC4C9 drift past column 15 (l1AllowList.ts:109): known, no vanilla use in probe6.
- Stock-value hardcoding class (02 Patterns / 11-05 #12): 0DD103 and 0DD145 already named there.

## Not covered

- Vertical levels, hack ROMs, and the other 106 handlers (slices 1 and 3 to 8).
- Line-by-line ASM comparison for 0DAB0D, 0DB73F, 0DB336, 0DCF12, 0DCF33, 0DC42E, 0DC44F, 0DB916, 0DB91E, 0DC478, 0DC4C9 (differential and port read only).
- Level use via smw-mcp `find_l1_tile_levels` (tool failed: ROM_PATH points at a missing file); level use came from the reviewer's probe6 only.
