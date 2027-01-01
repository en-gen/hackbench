# Port versus disassembly, slice 1 of 8 (first 16 handlers of standardHandlers.ts)

The reviewer compared the first 16 of the 123 `handle_XXXXXX` functions in `src/rom/objectHandlers/standardHandlers.ts` (0DA8C3, 0DAA26, 0DAAB4, 0DB1D4, 0DB1C8, 0DB3BD, 0DB3E3, 0DB42D, 0DB461, 0DB075, 0DB571, 0DB49E, 0DBA0A, 0DB51F, 0DB547, 0DB5B7) line by line with their SMWDisX routines (bank_0D.asm). Each handler's operand offsets were recounted by hand. A differential probe then ran the interpreter (which executes the handler's own bytes) against `expandObject` over all 256 sizes, 6 placements and every tileset dispatcher, on blank, page-one and random filled grids, plus 512 solid fills for the two merge handlers. Result: 0 new port-versus-ROM differences; the only differences are the five allow-listed size-0 and past-table rows (#369/#690). The verifier did not re-run the probe; it re-derived the object-number claim from the ASM and read the port for the rest. Evidence limits: vanilla ROM only, one machine, nothing run in the app, no vertical levels, no hack ROMs, interpreter assumed correct except where the ASM was read by hand.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 80-1 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:413, 442, 788, 815; test/suite/unit/ObjectExpander.test.ts:733, 782, 801, 1076, 1120 | Doc comments give four handlers the wrong object number: 0DB42D says 29 (real 28), 0DB461 says 30 (real 29), 0DB51F says 32 (real 31), 0DB547 says 33 (real 32). The dispatch index is objNo - 1 (bank_0D.asm:1347, table from :1352). The 0DB3E3 header "objects 24-26" is really 24-27. The tests repeat the labels. Comment only, no output change. | Correct the numbers in the four comments and the matching test labels. | none |
| 80-2 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:80, 167-200, 238-259, 389, 514-553, 613; src/rom/objectHandlers/cursor.ts:517-569 | Compare thresholds, loop counts and the `objNo - 0x18` / `size - 0x68` offsets are hardcoded with no opcode gate, though they are plain immediates in the ROM. The verifier matched `CPX #$07` (asm 1977, 3037, 3144) and `SBC #$17` (asm 3494) to the port. Already the ungated-operand family; output is unchanged on vanilla. | When a handler becomes a descriptor, gate each opcode with the existing `gateFixed` and read the immediates; no per-handler edit now. | #551 (open), #519 (closed) |
| 80-3 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:76, 137-140, 244-245, 367, 395-396, 423-424, 500-511, 620, 704-706; src/rom/objectHandlers/cursor.ts:219-231 | `?? 0` fallbacks (91 in the file) turn a missing table byte into tile 0, and `readLongOperand`/`readImmByte` turn an unreadable operand into 0, so a truncated ROM reads its table at address 0 instead of warning. Only a truncated or corrupt ROM reaches it. | Warn or refuse on an unreadable operand rather than substituting 0. | none |
| 80-4 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:865 | The comment "avoid writing the right cap when the ASM would loop forever" is wrong: 0DB5B7 uses DEC _0 / BNE, so W=0 runs 255 middles then the cap. The port omits the cap at W=0, which the allow-list row for 0x0db5b7 covers. Comment slip only. | Reword the comment to name the 256-pass wrap. | #369, #690 |

## Patterns

- Ungated operand reads: 14 of the 16 handlers read `handlerAddr + N` operands with no opcode gate. Only 0DB571 (`gateOpcode`) and 0DB49E (`resolveJsr/JmpTarget`) check. Every offset was correct. Applying `gateFixed` (already used in 0DDF3A) across the file is the named pattern; the 16 sites here are a small share of the work, so the line estimate belongs to #551.
- The two merge helpers (cursor.ts:497-580) and all their offsets matched bank_0D.asm:3084-3170. Nothing to change.
- `?? 0` appears 91 times in standardHandlers.ts; one shared "read operand or fail" helper would replace them and remove the silent-zero risk (see 80-3).

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Probe runs, 11 clean leaves | 0 disagreements on blank, page-one and random fills | vanilla ROM, one machine, reviewer run, not re-run by verifier |
| Probe, 5 allow-listed leaves | 390 (0DAA26), 5,820 (0DAAB4), 480 (0DB51F), 480 (0DB547), 96 (0DB5B7) on blank; identical on filled grids | same |
| Merge handlers 0DB075, 0DB49E | 512 solid fills, 160 runs per leaf per fill, 0 disagreements, 0 refused | same |
| Vanilla use of allow-listed cases | 0 across all 512 level slots | same |

## Refuted or downgraded

- 80-2 was presented as a finding; the verifier kept it Low and noted it is the already-open ungated-operand family (#551), not new.
- 80-1 originally missed the test-file copies of the wrong labels; the verifier extended it (ObjectExpander.test.ts:782).
- The reviewer's "no new difference in 16 handlers" is Plausible only: the verifier read the port and ASM but did not re-run the probe.

## Still open from earlier reviews

- 02-3 (0DBADC) and 63-1: outside this slice, unaffected.
- 02 "Silent failures / ungated operand reads" (#551): rediscovered here.
- 11-05 #11 / #369 / #690: size-0 wraps and past-table index in 0DAA26, 0DAAB4, 0DB51F, 0DB547, 0DB5B7: rediscovered, allow-listed.
- 24-4 / 24-8: silent zero fallbacks, same family as 80-3.

## Not covered

- Vertical levels (no column wrap in the port, 63-3 / #654) and hack ROMs.
- 0DB571 was read against the ASM only, not re-run on filled grids.
- The item-memory branch of 0DA8C3 (object 5), skipped by design in port and interpreter.
- Interpreter correctness, except where the same ASM was read by hand (14 of 16 handlers by both routes).
- Operand offsets and loop counts were not independently re-audited by the verifier.
