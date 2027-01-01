# Second bug hunt: object handlers, gates, dispatch readers
Reviewed at origin/develop e6b19d1d: cursor.ts, interpret.ts, dispatch.ts, romData.ts, extendedHandlers.ts, the gate helpers in standardHandlers.ts, LevelTableGate.ts, SubmapFlagGate.ts, LevelStart.ts, OverworldEntrances.ts, PaletteAnimationDetect.ts, BytePattern.ts and dispatch/*.ts, by reading plus ten probe scripts (synthetic cart, mutation of one gate byte, 60,000 random object-expansion runs and 40,000 random interpreter runs, a per-slot start sweep over 8 corpus ROMs). The verifier re-ran probes p3, p7, p8 and p10. Evidence limits: vanilla and corpus ROMs only, one machine, nothing run in the app, and the roughly 5,000-line handler bodies in standardHandlers.ts were not read line by line. No High or Medium finding was claimed or found.

## Findings
| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 73-1 | Low | Confirmed | src/rom/PaletteAnimationDetect.ts:380-386, 457-460 | The level reach check accepts any of nine relative-branch opcodes that target $00A418. Flipping the $F0 at $00A3D5 to $D0 still reports the stock palette cycle as available (probe, vanilla ROM, verifier re-ran). | Gate the opcode ($F0 at A3D5, $80 at A3EE) next to the target, as the ROM rules step 2 asks. | none |
| 73-2 | Low | Confirmed | src/rom/dispatch/HandlerWalk.ts:104, 356 | `JSR (abs,X)` ($FC) is listed as a computed jump and breaks the return probe, but it is a call that returns. A synthetic handler whose callee ends in it reaches nothing; the control callee reaches the sub. Direction is conservative, but a drawing sprite can become `unreached`. | In `probeReturns` step over $FC like a call; keep it a stop in `path()` only if the "cannot bound the table" policy stays. | none |
| 73-3 | Low | Confirmed (code read) | src/rom/LevelStart.ts:214-235 | `readLevelStart` scans every screen-exit object of a source map, but `buildLevelExitGraph` (SmwRom.ts:567-583) keeps only the last exit per screen (#957). With two exits on one screen, the start can be read from an exit the game never files. Needs a hack; no probe run. | Iterate the same last-per-screen set as the graph, through one shared helper. | none |
| 73-4 | Low | Confirmed | src/rom/RomFile.ts:92-96 | `readAtFileOffset` only rejects a negative sum, so on a headered ROM an offset of -4 returns copier-header bytes (`matchesAt(rom, -4, ...)` true). Callers can form negative offsets (LevelTableGate.ts:93, 102, 319, 323; OverworldEntrances.ts:321-326). Practical impact is near nil; it breaks the "header is skipped" promise in BytePattern.ts. | Reject `fileOffset < 0`. | none |
| 73-5 | Low | Plausible | src/rom/LevelStart.ts:177-194 | Each call rebuilds the level catalog, overworld entrances and the exit graph (parses all 512 levels), none cached. Measured, one machine, vanilla: first call 58 to 78 ms; 235 calls 11.4 s (12.4 s on the .magic ROM). Verifier did not re-time. Fine for one map open, 12 s for any sweep. | `cachedByVersion` the three-part result, as LevelTableGate does. | none |
| 73-6 | Low | Confirmed (code read) | src/rom/objectHandlers/interpret.ts:87, 240-260 | The comment says ext $01 writes `LEVEL_LOAD_OBJECT` ($1928), but `write8` accepts only the tile cell; ext 0 and 1 refuse in the interpreter. Production uses the interpreter only for the cloud slope, so no wrong tile results; the differential just cannot compare those two. | Permit the $1928 write or reword the comment to "read only". | none |
| 73-7 | Low | Confirmed (nit) | src/rom/objectHandlers/extendedHandlers.ts:1184 | `handle_0DECC1` hardcodes bank $0D; sibling `handle_0DA64D` (line 90) uses the handler's bank. No real path found where it runs from another bank. | Use `cur.handlerAddr & 0xff0000`. | none |
| 73-8 | Low | Plausible | src/rom/objectHandlers/GfxRoutineReader.ts:159-190 | If a handler draws through one routine, then branches to two others, `routines.length` is 3 but `selected` is returned for the two sides and the first is dropped. Not seen on the corpus (17 `selected`, identical on 8 ROMs); needs a hack. Verifier did not re-trace. | After a candidate branch, require the union of both sides to equal `routines`, else `ambiguous`. | none |
| 73-9 | Low | Plausible | src/rom/dispatch/HandlerWalk.ts:518-547 | `bySpriteNumber` is judged at the AND, not at the table load, so an earlier Y can mislabel a per-sprite test; `LDA #imm16` leaves a stale accumulator descriptor. A variant of 24-1. Not re-traced by the verifier. | Capture `yHoldsSpriteNumber` into the descriptor at the load; set the accumulator unknown for `LDA #` when 16-bit. | known 24-1 |
| 73-10 | Low | Unverified (overstated) | src/rom/objectHandlers/cursor.ts:277 | `bufferCell(27, -1, false)` returns row 0, col 15 while (26, -1) returns null. This is arithmetic only; the game builds a linear offset, so the alias may match the ROM. Model question unproven. | Decide against the ROM first; if it does not wrap, return null for `col < 0`. | none |

## Patterns
- "Last exit per screen" is treated three ways: SmwRom `lastPerScreen`, LevelStart (all exits), MapTree (unknown). One shared helper removes the 73-3 risk.
- Operand reads with no opcode gate and `?? 0`: cursor.ts:512-518, 567-568 and 219-232 (24-4); extendedHandlers.ts has 44 `readLongOperand(cur, ...)` at fixed offsets against 3 gated sites (02/11-13 D3).
- Opcode-table duplication is already tracked in 24 Pattern 2.
- Small cleanups: extendedHandlers.ts:470 `A < 0x49 || A < 0x54` is just `A < 0x54`; romData.ts:34 comment says 128 entries but the constant at line 40 is 256; dispatch.ts imports 77 standard and 46 extended handler names to build two tables, and a registry keyed by address would shrink that (not a bug).

## Measurements
| What | Number | Scope |
|---|---|---|
| Random expandObject runs, throws or out-of-range cells | 60,000 runs, 0 | vanilla, horizontal and vertical, all tilesets; not re-run by verifier |
| Random interpreter runs, non-refusal throws | 40,000 runs, 0 | same; not re-run |
| readLevelStart 235 non-trivial calls | 11.4 s vanilla, 12.4 s .magic | one machine; not re-run |
| Hack ROMs refused by `startGate` | 512 of 512 slots on all 5 | per-slot sweep, 8 corpus ROMs |
| INSN_LEN entries checked against the 65816 table | 256 of 256 correct | read |

## Refuted or downgraded
- 73-10 (bufferCell negative column): verifier called it overstated; the arithmetic is as stated but the ROM may do the same, so it is unproven.
- 73-7 (hardcoded bank): confirmed but a nit; no practical path to another bank.
- 73-4 (negative offset): confirmed but a nit; a hit needs a pattern in the first 12 bytes of the cart.
- 73-5, 73-8, 73-9: downgraded from claimed to Plausible; not re-measured or re-traced.

## Still open from earlier reviews
- 24-4: cursor operands read without an opcode gate.
- 24-1 (and variant 73-9): stale accumulator in HandlerWalk.
- 24-2 family: HandlerWalk `read` results carrying stops (74 of 75 vanilla; judged by design, not a defect).
- 04-1: `startGate` (LevelStart.ts:140) refuses every Lunar Magic ROM.
- 02/11-13 D3: ungated `readLongOperand` sites in extendedHandlers.ts.

## Not covered
The standardHandlers.ts handler bodies (only gates, dispatch, 0DB571 and 0DB49E were read), interpretedDraw.ts and interpretedGate.ts beyond a read, any Lunar Magic ROM trace for 04-1, and behavior in the running app.
