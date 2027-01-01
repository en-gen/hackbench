# Port versus disassembly, slice 3 of 8 (standard object handlers 39-57)

Reviewed 19 of the 145 standard object handlers, in file order, all in `src/rom/objectHandlers/standardHandlers.ts` (about lines 2132-2907). The reviewer read each port against the ASM it ports and counted every operand offset. They also ran two probes on the vanilla ROM, one machine, one run. Probe 1 compared the port with the interpreter for every tileset dispatcher x object 1-63 x size 0-255 that reaches these routines, in 4 grid modes (blank, two fills, pseudo-random). Probe 2 ran every object of every horizontal vanilla level that reaches them. The verifier did not re-run the probes. They re-read the cited code and ASM, so "no new wrong tile on vanilla" is Plausible only. I re-opened the cited lines at e6b19d1d and they match. Not covered: vertical levels, hack ROMs, the emulator. The interpreter is the oracle, so a misreading shared by port and interpreter would not show.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 82-1 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2683 | The 0DCEF2 handler reads its table as `tableAddr + (X & 0x01)`. The ROM indexes by the full high nibble, and the sibling handlers 0DC42E (2137) and 0DC44F (2157) read it unmasked. Example (probe, vanilla, one machine): ts-8, object $36, size $20, x=83 y=2 gives $10C in the port and $1A4 in the interpreter. A hack with a longer relocated table would draw wrong tiles. No vanilla level uses this handler. | Drop the mask like the siblings. Update the allow-list row `0x0dcef2 hi>=2` (672 cases, test/suite/support/l1AllowList.ts:103) in the same change, or the allow-list gate goes stale. | #690 (allow-list umbrella only); none for the mask |
| 82-2 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2535 | staircaseVariantA hardcodes `cur.size & 0x03`. The ROM mask is an immediate (`AND #$03`, bank_0D.asm:4865) that the port does not read. Its twin staircaseVariantB reads it (line 2627). No change on vanilla. | Read the immediate at base + 9 as the twin does. | none |
| 82-3 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2794, 2819, 2706, 2841 | 0DCFB1 and 0DD034 compare `subX` to literals 4 and 5, but the ROM compares to immediates (`CPX #$04` at bank_0D.asm:5707, `CPX #$05` at :5788). Sub-dispatcher bounds (`X >= 6`, `sel >= 2`) and literal target addresses (2514-2515, 2721-2724, 2849-2850) mean a relocated sub-routine silently draws nothing. No change on vanilla. | Read the CPX immediates at +3. Refuse instead of returning silently when a target is unknown. | #518 (silent variant lookups) for the silent part; none for the CPX literals |
| 82-4 | Low | Confirmed | src/rom/objectHandlers/cursor.ts:219-232 | `readLongOperand`, `readImmByte` and the `?? 0` table reads in this slice (lines 2094, 2137, 2157, 2204-2206, 2544-2545, 2631-2632, 2683) zero-fill unreadable bytes. A truncated ROM draws tile $000 instead of refusing. Not reachable on vanilla. | Return a refusal or warning on unreadable bytes. | none (same family as 24-4, 24-8) |
| 82-5 | Low | Plausible | src/rom/objectHandlers/standardHandlers.ts (slice-wide) | 18 of the 19 routines read operands at fixed offsets with no opcode check. Only staircaseVariantB has gates (16). The reviewer recomputed all 41 offsets for vanilla and found them correct. The verifier spot-checked 5 routines and agreed. | Add opcode gates, as the project rule asks (see 02 Patterns, 61 of 79 handlers ungated). | none |
| 82-6 | Low | Confirmed | src/rom/objectHandlers/standardHandlers.ts:2271-2273 | Header comment of 0DC4EF says "0 = caps on both ends, non-zero = caps on top only". The ASM (5112-5113, 5157-5160) draws a top cap only when X != 0 and a bottom cap only when X == 0. The code is right, the comment is wrong. The verifier rated it a nit. The "safety cap 32 vs 64" comment mismatch (02-9) was not re-checked. | Fix the comment. | none |

## Patterns

- Same hardcode, several ways: 6 literals in this slice that the ROM holds as an immediate or table operand (mask at 2535, table length at 2683, CPX values at 2794 and 2819, dispatch bounds at 2706 and 2841). Siblings (staircaseVariantB, 0DC42E, 0DC44F) read them. A small `readOperand(cur, base, off)` helper with a vanilla-value check would replace about 6 sites and remove the silent-wrong-tile risk on relocated code.
- Silent sub-dispatchers: 0DC341, 0DCF53 and 0DD070 return with no output on an unknown target or an out-of-range index. Three sites. One shared "refuse with reason" helper would remove that. Same pattern as 02 "silent sub-dispatchers".
- Zero-fill on unreadable bytes: about 9 sites in this slice go through `?? 0`. Same family as 24-4 and 24-8.
- Opcode gating: 1 of 19 handlers in the slice gates its fixed-offset reads. 18 do not.
- Output on vanilla: 0 of 19 handlers draw a wrong tile that the project does not already know. 4 disagreement groups exist and each has an allow-list row: 0DC478 low nibble 0 (#690), 0DC4C9 drift (existing DRIFT row), 0DC5D8 high nibble 0 (#690), 0DCEF2 high nibble >= 2 (#690).

## Measurements

| What | Number | Scope |
|---|---|---|
| Handlers checked | 19 | one reviewer read, verifier spot-check |
| Handlers with a wrong vanilla tile not already known | 0 | probes 1 and 2, vanilla ROM, one machine, one run each; verifier did not re-run |
| Probe 2 disagreements (all horizontal vanilla levels) | 0 | vanilla only, clean grid |
| Disagreeing cases per mode | 0DC478 240, 0DC4C9 1680, 0DC5D8 240, 0DCEF2 3360 | probe 1, same in all 4 modes; each matches an allow-list row |
| Operand offsets recomputed | 41, all correct for vanilla | reviewer; verifier re-checked offsets for 5 routines |
| Probe time | 63 s and 1 s | one machine |

## Refuted or downgraded

- F4 (0DC4EF comment): reviewer called it Low, the verifier downgraded it to a nit. Kept here as 82-6 at Low-nit level.
- F6 (opcode gates): the verifier did not re-count the 41 offsets or the gate count, so it stays Plausible, not Confirmed.
- "No new wrong tile on vanilla": the verifier could not reproduce it without re-running the probes, so it is Plausible only.
- Nothing was refuted outright.

## Still open from earlier reviews

- 02-9: 0DC5D8 cap 64 is live at H=0 (the ROM draws 255 middles), 0DC4EF cap is dead. Confirmed again by this probe.
- 02 Patterns: hardcoded tables and silent sub-dispatchers (82-3).
- 63-2: blank-only sweep. This slice also ran filled grids and found no new disagreement.
- 24-4, 24-8: zero-fill helpers (82-4).
- #518: silent variant lookups, open (82-3).
- #690: allow-list umbrella (82-1).

## Not covered

- Vertical levels, hack ROMs and the emulator for these 19 handlers.
- The other 126 standard handlers (slices 1, 2 and 4 to 8) and `extendedHandlers.ts`.
- Any shared misreading of the ASM by both port and interpreter beyond the reviewer's own ASM reads.
