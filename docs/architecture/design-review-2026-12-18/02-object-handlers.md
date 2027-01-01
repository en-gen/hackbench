# Layer 1 object expansion (src/rom/objectHandlers, ObjectExpander, LevelParser)

The reviewer read src/rom/objectHandlers/** (standardHandlers.ts, extendedHandlers.ts, dispatch.ts, cursor.ts, interpret.ts, interpretedDraw.ts, interpretedGate.ts, romData.ts), ObjectExpander.ts, LevelParser.ts and dispatch/HandlerWalk.ts in full, traced the named routines in SMWDisX bank_0D.asm, and read the #351 differential support and tests. A shape-count script ran over the handler files. The verifier re-traced the ASM for the bug findings and read callers, the allow-list and tests. Evidence limits: vanilla ASM traces only; no vitest run, no probes, nothing run in the app, no interpreter speed measured. Patterns, performance and simplification items were not re-checked by the verifier.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 02-1 | Medium | Confirmed | src/rom/objectHandlers/standardHandlers.ts:1382 | `pipeVariant5` (CODE_0DADEB fallback) draws a 4-wide vertical pipe. The ROM draws a widening down-right slope (SMWDisX bank_0D.asm:2671-2729). Reach is vertical levels only (interpretedDraw.ts:44 refuses vertical) or an interpreter refusal; horizontal levels draw it through the interpreter (interpretedGate.ts:11). Test ObjectExpander.test.ts:1460 pins the wrong shape. | Teach the interpreter the vertical screen layout, or port the slope; replace the pinning test with one asserting the ROM shape. | #440 |
| 02-2 | Medium | Confirmed | src/rom/objectHandlers/standardHandlers.ts:4360 | `handle_0DDAC8` writes DATA_0DDAC4/0DDAC6 as JS literals with a `?? 0x5b` vanilla fallback, which breaks the read-it-from-the-ROM rule. Runtime effect is low (verifier: Medium by project rule only). | Read both tables from the handler's own operands and refuse when they are missing. | none |
| 02-3 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:3997 | `handle_0DBADC` calls `setPage0`, but the ASM never writes the high-byte buffer, so a page-1 tile under the block becomes page 0. The comment at 3996-3998 gives the wrong reason. Needs a page-1 cell under the block. | Drop `setPage0`; narrow the allow-list row (l1AllowList.ts:119) to the real reason. | none |
| 02-4 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:4000 | `handle_0DBADC` draws size+1 blocks (up to 256). The ASM loop is `DEC _F; BPL`, so sizes $81 to $FF draw one block. Size $80 matches (129). The allow-list row names a different reason, so the differential never flags it. | Use a shared `bplCount` helper (see Patterns). | none |
| 02-5 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:4144 | `handle_0DBB63` reads its table at absolute `0x0da8c3 + 0x6c` and hardcodes X=14 instead of following its own LDX/JMP operands. | Follow the handler's own operands. | none |
| 02-6 | Low | Confirmed | src/rom/objectHandlers/extendedHandlers.ts:1184 | `handle_0DECC1` builds the JMP target with a hardcoded bank `0x0d0000`; `handle_0DA64D` (line 90) uses the handler's own bank. Wrong only for a handler relocated off bank $0D. | Use `cur.handlerAddr & 0xff0000`. | none (#552 is the same routine, a different point) |
| 02-7 | Low | Confirmed | src/rom/LevelParser.ts:572 | `getSpriteStreamLength` returns a length past a truncated stream (5 bytes `00 40 A0 0E 01` returns 7); `getObjectStreamLength` (552) has the same +1 on a screen-exit record missing its 4th byte. Only non-test caller is the reference-only src/providers/RomMapProvider.ts. | `return Math.min(pos, data.length)` and flag the stream as truncated. | none |
| 02-8 | Low | Plausible | src/rom/LevelParser.ts:513 | `parseLevelScreenExits` always steps 3 bytes while `getObjectStreamLength` treats screen exits as 4, so the two disagree. No production caller; the function follows an LM trailer convention, so a real stream shape is unproven. | Reuse `decodeObjectTriple` exit detection and step 4, or delete it. | none |
| 02-9 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2448 | `handle_0DC5D8` safety cap of 64 is live at H=0: the ASM runs 255 more middle rows, the port draws 64. `handle_0DC4EF` (2288) cap is dead (at most 16 rows; comment says 32, code 64). Deleting both caps is wrong for 0DC5D8: it changes output toward the ROM and must be decided under #369. | Delete the 0DC4EF cap only; settle 0DC5D8 under #369. | #369 |

Folded into Patterns (not listed): wrong "infinite loop" and stale "merges skipped" comments, `A < 0x49 || A < 0x54`, misplaced doc comment on 0DA6D1, the `dispatchStandard` and cursor.ts performance items, and the MarioTileDispatch.ts and ObjectExpander.ts rule non-conformance bullets.

## Patterns

- Handlers fall into 8 shapes plus specials (reviewer's count, not re-run by the verifier): rectangle 7, row 6, column 7, cap/middle/cap 15, top row plus body 13, diagonal slope or stair about 25, sub-dispatcher 5, fixed stamp about 35, specials 12. standardHandlers.ts is 5,114 lines and extendedHandlers.ts 1,261.
- Retire the ports behind the interpreter (reviewer's recommendation, verifier did not assess). The #351 differential already agrees with the interpreter for over 90% of object/size/tileset cases on vanilla, yet production draws one handler (CODE_0DADEB) through it. Steps: vertical layout in interpretedDraw.ts, widen INTERPRETED_HANDLERS, keep a port only on refusal. Would delete most of about 6,400 lines and fix 02-1 and 02-2 as a side effect. Precondition: a differential on non-blank grids first.
- If ports stay: one descriptor per handler plus six combinators (rect, row, column, capRow, slope, stamp). Estimate: standardHandlers.ts about 5,100 to 1,500-2,000 lines, extendedHandlers.ts 1,261 to about 350, pipe variants about 620 to about 120.
- One `stampGrid(cur, tableAddr, start, cols, rows, page, opts)` would replace about 700 lines of fixed-stamp handlers in extendedHandlers.ts with about 150.
- Loop counting is done per handler. `bplCount` exists (standardHandlers.ts:4983) but only 0DDF3A uses it; 0DB49E hand-models the 256 wrap. A shared `bneCount(n) = n === 0 ? 256 : n` and `bplCount(n) = n < 0x80 ? n + 1 : 1` would fix the #369/#690 size-0 allow-list group and 02-4.
- Offset-to-cell math is written four times (cursor.ts:263, extendedHandlers.ts:192-203 and 958-969, standardHandlers.ts:4993-4995). One `cellOfBufferOffset(offset, vertical)` in cursor.ts.
- Sibling rigor differs: staircaseVariantA (standardHandlers.ts:2534) has no opcode gates, staircaseVariantB (2597) has 16. 61 of 79 standard handlers read operands with no opcode gate; 2 of 46 extended handlers gate. Nine extended handlers hardcode their SBC base while 0DE95F and 0DEC8E read it.
- Silent failures differ by handler: 0DAB3E refuses unknown sub-targets; 0DC341, 0DCF53, 0DD070 and dispatch.ts:345 and 380-386 return silently. Route all through the refusal list.
- Stock values written into source: about 17 standard routines (0DD103, 0DD145, 0DDD87, 0DB966, 0DB9C0, 0DBB2C, 0DDAF2 and subs, 0DF02B, 0DEF45, 0DEFA8, pipeVariant0 fill $3F and others) and extendedHandlers 0DDA57, 0DE971, 0DE0AE, 0DECC1. cursor.ts `pipeMergeTile` and `slopeMergeTile` hardcode their tables; ObjectExpander.ts:208-229 hardcodes boss-arena modes and tiles.
- MarioTileDispatch.ts:79-419 hand-ports three routines with every compare threshold hardcoded (reviewer: likely, not traced). Callers: TileFactory.ts, SlopeResolver.ts.
- Differential blind spot: it runs only on blank grids, so merge paths and "keep the existing page byte" writes are never compared. Vertical levels are compared by neither the differential nor levelStateVsExpander. 02-1 and 02-3 sit in this gap.
- Low perf items (reviewer, not run): `dispatchStandard` reads all 63 tileset pointers per object (dispatch.ts:394); `refuseOffBuffer` and `pipeMergeTile` allocate per tile; interpret.ts imports TILE_EMPTY from ObjectExpander, pulling the expander into the interpreter module.
- Comment slips: "infinite loop" on size-0 wraps (standardHandlers.ts:865, 2444, 2918-2921; the ASM runs 257 passes); stale "merges skipped" at 484-486, 944-947, 1804-1806; extendedHandlers.ts:470 `A < 0x49 || A < 0x54` equals `A < 0x54`; doc comment for 0DA6D1 sits above 0DB2CA (extendedHandlers.ts:214-220).

## Measurements

| What | Number | Scope |
|---|---|---|
| Handler shape count | 8 shapes over about 125 handlers | reviewer script, source read only; not re-run |
| 5-byte truncated sprite stream length | returns 7 | verifier trace, no run |
| Ungated operand reads | 61 of 79 standard, 44 of 46 extended | reviewer count, not re-run |

No timings were taken.


## Refuted or downgraded

- Reviewer: bug count "1 Medium-High, 3 Medium". Verifier: only pipeVariant5 reaches users, and only on vertical levels (rare cloud slope), so Medium. 0DBADC split into two Low items (rare sizes or a page-1 cell); the two LevelParser items are Low (reference-only or test-only code).
- Reviewer: pipeVariant5 renders on "every vertical level". Verifier: overstated; it is one object, and horizontal levels use the interpreter.
- Reviewer: both 0DC4EF and 0DC5D8 caps are dead. Verifier: only 0DC4EF is dead; 0DC5D8's cap is live at H=0 and deleting it changes output.
- Reviewer: `parseLevelScreenExits` misaligns real streams. Verifier: plausible only; it reads an LM trailer convention and nobody could show a real stream.
- Reviewer: truncated-stream length breaks "any caller". Verifier: arithmetic confirmed, impact limited to the reference-only provider.

## Still open from earlier reviews

- 11-05 #11: size-0 disagreement (0DB51F, 0DB547, 0DB5B7, 0DAA26 run 257 passes), allow-listed under #369 and #690.
- 11-05 #12: hardcoded stock tiles (now about 17 routines plus extended handlers).
- 11-05 #13: silent sub-dispatchers; "object handlers refuse in five ways".
- L2 screen exits #905 (LevelParser.ts:405-418).
- 11-13 D3: hand ports, interpreter draws one handler, 61 of 79 ungated.
- 11-13 D4: three 65816 evaluators.
- 11-13 X13: comment ratio in standardHandlers.ts.

## Not covered

- src/rom/dispatch/DispatchChain.ts, GfxRoutineReader.ts, SpritePointerTables.ts: skimmed for names only (sprite dispatch).
- MarioTileDispatch.ts lines 120-270 not read.
- interpret.ts: some opcode semantics checked, not every opcode and mode pair.
- No tests run; size-0 and 0DBADC counts come from ASM traces. Interpreter speed against the ports not measured.
- The verifier did not check Low items 6-9, performance items, Patterns, Simplification, or the MarioTileDispatch, LevelParser and ungated-count bullets.
