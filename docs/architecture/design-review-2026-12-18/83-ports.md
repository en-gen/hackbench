# Port versus disassembly, slice 4 of 8 (19 standard-object handlers)

Reviewed 18 handlers plus the shared catwalk-strip helper in src/rom/objectHandlers/standardHandlers.ts (about lines 2908 to 3705: handle_0DD182 through handle_0DEE89). The reviewer read SMWDisX bank_0D.asm line by line, recomputed operand offsets against the vanilla ROM, and ran a probe that compared the port with the repo's byte interpreter: 152,400 non-refused cases on 3 grid fills, 19 (tileset, object) pairs, screens 5 and 30, 5 columns, 3 rows. The verifier re-ran that probe (identical output) and re-read 7 of the handlers. I opened the cited code at e6b19d1d and confirmed the comment and guard lines. Limits: vanilla ROM only, one machine, nothing run in the app. The oracle is the repo's byte interpreter, so a misreading shared by both would be invisible. Screen 0, vertical levels (#654), hack ROMs and unsampled rows were not probed. Result: no new difference between port and ROM; no High or Medium findings.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 83-1 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2918 | Comment says the loop "runs forever" in the real game. The ROM draws 257 tiles and returns (DEX from 0 wraps to $FF, then BNE loops 255 more; SMWDisX bank_0D.asm:5986-5997). Probe: 240 diffs at size 0, vanilla ROM, one machine. | Reword the comment to "ROM draws 257 tiles". | #369 |
| 83-2 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:3259 | The 0DDD87 doc says UP-LEFT and UP-RIGHT, "two rows higher". The ROM adds $1F or $21 to LevelLoadPos (row +2, lower on screen) and the code does `startRow + 2`. The doc contradicts the code. | Change to "down-left / down-right, two rows lower". | none |
| 83-3 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:3332 | The 0DE135 doc says the ASM loop "requires W >= 1". With W=0 the ASM runs 257 tiles (bank_0D.asm:7345-7356); it is not a requirement. | Say W=0 draws 257 wide and the port draws 2 (allow-listed). | #369 |
| 83-4 | Low | Plausible | src/rom/objectHandlers/standardHandlers.ts:3284 | Tile bytes and compare literals the ROM holds are hardcoded in this slice: 0DDD87 tiles $CA/$CB/$F1 and $CC/$CD/$F2 (:3284), fill $3F (:3311), width and row constants (:3282-3287), 0DD1D9 `cycX >= 6` (:3083), 0DD24E `x < 2` (:2994), 0DDCA9 `0x3a` (:3123), 0DECC9 `0x34` and page test (:3413), and the three catwalk strip tiles (:3480-3486). All match vanilla (reviewer checked the operand bytes; verifier re-checked 3 handlers). They break "never hardcode a value the ROM holds" only if a hack edits those immediates. | Read each from its operand offset like the sibling 0DEDB9 does (+11, +19, +30). Do the catwalk strip first: 0DEEC0 reuses it. | none |

## Patterns

- Size-0 wrap family, 5 handlers plus one nibble case, all already allow-listed in test/suite/support/l1AllowList.ts (rows near :79, :83, :92-96, :104). The ROM draws 257 tiles; the port is not the same for all: 0DD182, 0DD1A5 and 0DE135 draw 1 to 2 tiles, 0DED43 (catwalk strip, guard at :3478) and 0DEDB9 (guard at :3520) draw 0. 0DD1D9 low nibble 4 to 15 reads past the 4-byte tables in the ROM, while the port masks `X & 0x03` (:3044, :3047). One shared "ROM wraps to 257" helper would replace 6 hand-written guards with different results (about 20 lines removed, risk: the 6 cases agree with each other). No vanilla level hits any of them (probe2 over all 512 level ids, standard objects only; 0DE135 shows up in 160 horizontal and 36 vertical cases, none with W=0).
- Page byte: every handler in the slice writes the page before every tile and none reads the existing tile, so none has the 63-1 gap. Filled-grid probe showed 0 new disagreements.
- Operand reads: 0 of 35 operand reads in the slice are gated on the opcode. `readLongOperand` and `readImmByte` return 0 for an unreadable byte. Already counted in the earlier "61 of 79 ungated" finding (02 Patterns); not repeated.
- Clean handlers (13): 0DD24E, 0DDCA9, 0DDCEA, 0DDD2E, 0DDD5C, 0DDD87, 0DECC9, 0DED99, 0DEDDB, 0DEE17, 0DEE52, 0DEE89, plus 0DD182 at sizes 1 and up. 0DDD87 is the only sideways mover; probed at columns 0, 1, 14, 15 on screens 5 and 30, no disagreement.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Probe cases, port versus byte interpreter | 152,400 per grid, 3 grids, 0 new disagreements | Vanilla ROM, one machine, screens 5 and 30; verifier re-ran, output identical |
| Size-0 diffs per known handler (0DD182, 0DED43, 0DEDB9) | 240 each | Same probe; verifier re-ran |
| Vanilla levels hitting a disagreeing case | 0 | Reviewer's probe2, 512 level ids, standard objects only; not re-run by the verifier |

## Refuted or downgraded

- Nothing refuted. The verifier rated the "13 handlers clean" and "no new difference" claims Plausible, not Confirmed: a negative result is only as strong as the sampled space (2 screens, 5 columns, 3 rows).
- The hardcode table was downgraded to Plausible and Low: values are right for vanilla, and only 3 handlers were re-verified.
- The 5 size-0 and nibble families are known (#369), so they are not new findings and are not listed above.

## Still open from earlier reviews

- 02 Patterns: the #369/#690 size-0 wrap group ("Still open" 11-05 #11).
- 02 Patterns: "Comment slips" (the runs-forever comment, 83-1).
- 02 Patterns: "stock values written into source" (83-4 adds the catwalk strip and the compare literals it did not name).
- 02: "61 of 79 ungated" operand reads.

## Not covered

- Vertical levels (port does not model the column wrap, #654; 63-3 owns that differential). Vertical vanilla use in this slice: 0DDCEA, 0DDD2E, 0DDD5C, 0DDD87, 0DE135, 0DD1D9 in levels C2, EA, 109, 12A, 134, 1ED.
- Screen 0: the 0DDD87 branch 0 staircase at column 0 writes before the buffer start in the ROM; the port refuses.
- Hack ROMs: operand reads were not run against edited handler bytes.
- Rows between the sampled 2, 18 and 26, and any bug shared by the interpreter and the port.
