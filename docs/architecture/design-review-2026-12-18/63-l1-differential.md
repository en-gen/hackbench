# Layer 1 differential on non-blank grids and vertical levels

The reviewer ran the existing Layer 1 interpreter-vs-port differential on pre-filled grids (8 fill modes, 485,376 runs per mode) and on vertical levels (808,960 runs per mode), using their own probe scripts. They also ran `levelStateVsExpander.test.ts` (12 passed, 0 skipped). The verifier re-read the ASM for the four leaf routines and re-ran a filtered subset (38,406 runs for 63-1, a smaller subset for vertical); they did not re-run the real-levels test. Evidence limits: vanilla ROM only, one machine, one run per mode, no emulator, nothing run in the app. The vertical placement is the reviewer's own construction from bank_05.asm. Code lines were re-checked at e6b19d1d.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 63-1 | Medium | Confirmed | `src/rom/objectHandlers/standardHandlers.ts:3879` (`handle_0DB9C0`, `setPage0` near 3905), `standardHandlers.ts:1808` (0DB7AA), `standardHandlers.ts:4245` (0DB863), `src/rom/objectHandlers/extendedHandlers.ts:562` (0DA7C1), `src/rom/objectHandlers/cursor.ts:329` (`writeTile`) | Four handlers overwrite the cell's page byte with 0 where the ROM leaves it alone (ROM traced at SMWDisX bank_0D.asm:4304-4344, 4108-4129, 4013-4034, 1762-1778; the `StzTo6ePointer` on 4123 and 4031 is a load, not a call, macros.asm:50-55). On a blank grid there are 0 disagreements; on pre-filled grids the verifier's filtered re-run found 4,524 new disagreements (pageone) and 2,713 (rand1), versus 0 blank. Sample: base $1C7, port $0B9, interpreter $1B9. Vanilla is not affected: all 512 maps agree. Only objects drawn over a page-1 cell (hacks, overlaps) hit it. | Add a page-keeping low-byte write (read the cell's page, as `peekExistingLow` reads the low byte) and use it at the cells the ASM gives no page write. Dropping `setPage0` alone is not enough, since `writeTile` always stores `cur.page` (this sub-claim is Plausible, no fix built). Use the closed #458 fix for 0DBA4C as the template and check every `writeTile` that follows a handler line with no Sta1/Stz. Pin with a differential row that runs a filled grid. | none (#458 closed covers 0DBA4C only; #1347 does not cover it) |
| 63-2 | Low | Confirmed | `test/suite/support/l1Differential.ts:245` (`sweep`) | The sweep only runs a blank grid, so it cannot see 63-1. A filled-grid run is cheap: the verifier's filtered pageone sweep took 15.6 s against 10.2 s blank; the reviewer's full pageone run took 160 s for 485,376 runs (one machine). | Add a `fill` argument to `sweep`: pageone plus one seeded random fill with page 0 or 1. Count a disagreement as new when its cell is not in the blank run's diff set, so allow-list rows stay valid. Keep it behind `describe.skipIf(!hasRom(VANILLA))`. | none |
| 63-3 | Low | Confirmed (measurement), severity lowered | `src/rom/objectHandlers/cursor.ts:270-285`, `src/rom/objectHandlers/interpret.ts:522-580`, `interpretedDraw.ts:44` | 447,752 of 808,960 vertical runs write outside the start 16x16 block, and the port differs from the interpreter on 99.96% of those (verifier subset: 99.94%). The port documents the missing column wrap in its own comment. The 55% figure comes from sweeping every size byte at 10 placements, so it describes the sweep, not real levels. All 11 real vertical levels agree. In-block vertical disagreement (8,408 of 356,163) is only known families plus 63-1. | Add `verticalPlacement` and a vertical cell mapping (about 20 lines in the reviewer's probe) to run the vertical differential. Model the column wrap ($1B0) and row carry ($100) in the port only if a hack needs it. | #654 (open, in part) |
| 63-4 | Low | Confirmed in code | `src/rom/objectHandlers/cursor.ts:331` | `writeTile` masks the page with `& 0x01`, so a cell holding hi $32 loses it when 0DBA4C or 0DDF3A writes over it. Seen only in the reviewer's wide-hi mode (about 1,200 and 1,440 cases per mode); the verifier did not re-run it. No vanilla map shows it. | Fixed by the 63-1 page-keeping write. | #458 (closed, other variant) |
| 63-5 | Low | Confirmed | `test/suite/support/l1AllowList.ts:118` (`r.col === 15`, rows 0deb6a and 0dc2e9 at 113-114) | Two extended objects (object $80, leaf 0DEB6A, 260 cells; and $84, leaf 0DC2E9, 220 cells) differ on a blank grid at col 8, row 13 and no allow-list row matches. The cause is the row-crossing drift the rows already name, but col 8 is not swept, so nothing is red today. The reviewer's text calls the first one "$6A"; that is the leaf address, the object is $80. | Sweep col 8 or widen the predicate wording. | none |

## Patterns

- Page-byte handling: `writeTile` always stores `cur.page`, and `clearPageKeepLow` keeps the low byte and zeroes the page, the opposite need. The ASM has three behaviors (call `Sta1To6ePointer`, call `StzTo6ePointer`, store low only). A low-only write primitive would cover 0DB9C0, 0DB863, 0DB7AA, 0DA7C1 and the hi $32 cases of 0DBA4C and 0DDF3A; it also removes the `& 0x01` truncation. Sites: 4 handlers plus 2 hi-$32 leaves. The saving is risk, not lines.
- 02-3 (0DBADC) is the same mechanism as 63-1; the fix should be one shared primitive, not per-handler edits.
- The existing allow-list predicates absorb about half of the filled-grid disagreements (for example `db224`, `dbadc`, `dc2e9`, `dec33` rows); the other half has no row because no blank-grid case exposes it. A filled-grid mode (63-2) is the cheap way to make the list complete.
- The blank-only sweep and the vanilla-only real-level oracle share one blind spot: neither draws over a filled cell.

## Measurements

| What | Number | Scope | Verifier re-ran |
|---|---|---|---|
| Horizontal blank agreement | 466,655 of 485,376 (96.14%), 3,088 refused | vanilla, one machine | no |
| New disagreements on filled grids, per mode | 4,035 to 7,481 (about half not absorbed by an allow-list row) | vanilla, 8 fill modes | no (filtered subset only) |
| 63-1 leaves, filtered re-run | blank 0, pageone 4,524, rand1 2,713 (38,406 runs) | vanilla, objects $36 $3A $3B $34 $37, ext $4A | yes |
| Vertical crossing runs | 447,752 of 808,960 write outside the start block; port differs on 99.96% | vanilla, reviewer's placement | subset: 40,507 runs, 99.94% |
| Vertical in-block disagreement | 8,408 of 356,163 (2.4%), known families | vanilla | no |
| Real levels (loader vs expander) | 512 maps; only the 21 pinned boss arenas (576 cells) differ; 11 vertical maps 0 cells | vanilla, 12 passed 0 skipped, 5.4 s | no |
| Sweep time | pageone 160 s full; 15.6 s vs 10.2 s filtered | one machine | filtered yes |

## Refuted or downgraded

- 63-3 "vertical crossing is a major port defect" (Medium): verifier lowered it to Low. The missing column wrap is documented in the port, #654 already owns the vertical differential, and the 55% reflects the sweep design. No real level crosses.
- 63-1 sub-claim "dropping `setPage0` is not enough": only Plausible. The verifier did not build the fix.
- 63-5 object label: corrected from "$6A" to $80 (leaf versus object number).
- The reviewer's "absorbed" counts are approximate (own re-implementation of `translates`); the NEW count is a lower bound.

## Still open from earlier reviews

- 02-3: 0DBADC page write (same mechanism as 63-1; 63-1 widens it).
- 02-1: pipe slope disagreement (#440), seen again in vertical in-block runs.
- #369: data-table overrun rows, seen again in vertical in-block runs.

## Not covered

- Hack ROMs and edited levels (the loader oracle runs vanilla only).
- Mode-$10 Bowser maps 09b, 19b, 1c7 (documented, not pinned).
- Any `writeTile` call that follows a handler line with no Sta1/Stz beyond the four traced handlers.
- Emulator confirmation of the interpreter side; the real-levels test was not re-run by the verifier.
