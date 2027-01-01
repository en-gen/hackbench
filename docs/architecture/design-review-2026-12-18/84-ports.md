# Ports vs disassembly, slice 5 of 8 (standardHandlers.ts:3749-4749)

Reviewed 19 object handlers in `src/rom/objectHandlers/standardHandlers.ts` (lines 3749 to 4749) against `bank_0D.asm` in SMWDisX. The reviewer ran the interpreter (`interpret.ts`) against `expandObject` on four grid fills (blank, every cell page 1, every cell $0E, random mix), all 256 sizes, 3 columns and 3 rows, and compared the whole grid. The verifier read the ASM at bank_0D.asm:4304-4344 and 2107-2115, read `cursor.ts` `writeTile`/`setPage`, re-ran one probe (`p3.ts`), and searched issues and the allow-list. Evidence limits: vanilla ROM only, horizontal levels only, one machine, one run, nothing run in the app, no hack ROMs. The 14 "clean" handlers were not re-swept by the verifier, so their status is Plausible. I re-opened the cited code in the repo at this commit; both line ranges are right.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 84-1 | Low | Confirmed | `src/rom/objectHandlers/standardHandlers.ts:3888-3898` | `handle_0DB9C0` top row writes `cur.page` into both cells. The ROM keeps each cell's existing page byte, and on the merge path sets page 1 once, before the first cell only (ASM 4333-4343). Page-1 fill, size $30: 4 cells port $0B9/$0BA, ROM $1B9/$1BA. $0E fill, size $10: cell (r2,c84) port $10C, ROM $00C. Blank fill: 0 diffs. 2304 of 2304 runs differ on page-1 and slope fills, 2192 of 2304 on the random fill (vanilla ROM, one machine). Not reached by any vanilla level per the 512-map loader result (not re-run). | Use a low-byte-only write for the three top-row writes; keep `setPage0` at 3905, which is correct for the bottom row. | none (part of 63-1; #1347 is a refactor and does not fix it) |
| 84-2 | Low | Confirmed | `src/rom/objectHandlers/standardHandlers.ts:4268-4269` | `handle_0DB863` calls `setPage0` before the first slope cell, but the ASM at 4123 is a load, not a call, so the first cell keeps its page. Object 59 size $22 on an all-$140 grid: one cell differs, (r2,c85), port $0B1, ROM $1B1. The reviewer's 256-size sweep found only the origin cell differing, in 241 of 256 sizes. | Drop `setPage0` at 4268 so the origin cell keeps its page. | none (part of 63-1) |

## Patterns

- Page handling is the recurring defect: the ROM has page-keeping low-byte stores, a load that looks like a call, and real `Stz`/`Sta1` calls. The port collapses these into `writeTile` plus `setPage0`/`setPage1`. A page-keeping write primitive (already proposed in 63) would fix 84-1 and 84-2 and make the three-way distinction visible at each site. Estimated: about 4 sites in this slice, a few lines changed, removes one class of page bugs.
- Hardcoded constants that the ROM reads from the handler's own operands. About 9 handlers in the slice hardcode tile or count immediates (0DB966, 0DB9C0, 0DB604, 0DBB2C, 0DBB63, 0DDAC8, the four 0DDB06/8F/C02/C61 diagonals, 0DF02B), while 0DED6B, 0DEF67, 0DB863 and 0DBA4C read theirs. Sibling 0DEF67 reads its operands; 0DF02B hardcodes $0F and $EA. All matched vanilla in the probes. They would matter only on hacks that edit those operands.
- Opcode gating is inconsistent: only 0DBA4C checks the opcode at its operand offsets (4 of 5 reads there). Ungated: 0DED6B, 0DEF67, 0DB966, 0DB9C0, 0DBADC, 0DB604, 0DBB63, 0DED12, 0DB863, 0DB6C3. One shared gated-operand read helper would make the gate the default.
- Unreadable table bytes become 0 (`?? 0`) at 3756-3757, 3835-3836, 3952-3953, 4007, 4054 and others, so a short ROM draws tile 0 instead of refusing. `readLongOperand`/`readImmByte` do the same (see 24-4).
- Loop counts were checked against the ASM for all 19 handlers (DEC/BPL, DEC/BMI, DEX/BPL, CPX/BNE forms) and match the ports.

## Measurements

| What | Number | Scope | Verifier re-ran |
|---|---|---|---|
| Handlers clean on all four fills | 14 of 19 | vanilla ROM, horizontal, 3 cols x 3 rows, all 256 sizes, one machine | no |
| 84-1 runs differing | 2304/2304 page-1 and slope, 2192/2304 random, 0 blank | same | spot cases only (size $30 and size $10) |
| 84-2 origin-cell diffs | 241 of 256 sizes, 1 cell each | same | one size ($22) only |

## Refuted or downgraded

- The reviewer said 63-1's fix target (`setPage0` near 3905) was the wrong line. Verifier: the line is right for the bottom row; 63 only said dropping `setPage0` is not enough. Substance stands (fix the top-row writes), wording overstated.
- 84-1 severity: reviewer gave no severity; verifier put it at Medium-Low because it needs a page-1 or $0E cell under the object and no vanilla level does. Listed here as Low.
- The "clean" list and the hardcoded-constants table: verifier marked these Plausible, not re-checked line by line (3889-3893 confirmed hardcoded).
- Size $81 on 0DBADC: reviewer said 130 blocks, verifier counted 2132 differing cells. Consistent (several cells per block), not a contradiction.

## Still open from earlier reviews

- 63-1: page write in the 0DB9C0 and 0DB863 area (refined here by 84-1 and 84-2).
- 02-2: 0DDAC8 hardcodes `DATA_0DDAC4/0DDAC6` and `?? 0x5b`; port $15B vs ROM $1A4 at size $4 (allow-listed `0x0ddac8, lo>=2`).
- 02-3, 02-4: 0DBADC page write and size $81-$FF block count (allow-listed 0dbadc rows).
- 02-5: 0DBB63 reads its table at fixed `0x0da8c3 + 0x6c`, index 14 (0 diffs on vanilla).
- 0DED12 size low nibble 0: port 2 tiles, ROM 257 (allow-list row 0ded12, #690).
- 0DB604 size low nibble 0: interpreter refuses (allow-listed refusal).
- 24-4: unreadable operand bytes read as 0.

## Not covered

- Vertical levels (63-3 owns them).
- Hack ROMs; every "clean" and constant check is vanilla only.
- Other columns and rows than 3 and 3; objects that run off the grid were compared where they fall.
- Tilesets: each handler swept in its one dispatcher tileset only.
- Vanilla use of the 84-1 case was not re-measured.
- The other 126 handlers in the 145-handler list (other slices).
