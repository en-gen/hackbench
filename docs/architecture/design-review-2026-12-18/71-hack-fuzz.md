# Hack ROM fuzz and unmutated hack sweep

Reviewed whether the ROM readers refuse or answer correctly on non-vanilla ROMs. Method: 1,500 byte mutants of each of six corpus ROMs, 1,500 of each of 8 probe-patched copies (hypothetical ROMs with the boss gate cleared), 1,000 of each of 6 store hacks whose map gate passes (about 2.7 million calls in all), plus an unmutated sweep of every entry point on the corpus ROMs and a light sweep (9 maps each) of 146 store hacks. Replies were hashed against the vanilla reply for the same call. The verifier re-read the cited lines and checked the saved result files and self-test records; it did not re-run the fuzz. Evidence limits: one machine under heavy load (30 to 40 parallel processes), file-byte mutations only (no patch layers, export or edit paths), no pixel or emulator comparison, nothing run in the app, and the frontend was not checked.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 71-1 | Low | Confirmed | src/rom/SmwRom.ts:213-217 | The refusal for SA-1 hacks reads "Unexpected ROM map mode: $23 (expected $20 or $30 for LoROM)". 13 of 146 store ROMs have mode $23. A truncated ROM prints "$undefined" (12 of 1,212 constructor throws in the fuzz, same cause as 43-2). | Add one branch on $23 saying SA-1 hacks are not supported, and one for a missing byte saying the file is too short. | none (#625 covers one SA-1 ROM refusing) |
| 71-2 | Low | Confirmed | src/rom/LevelStart.ts:140-143 | The level start gate is one byte compare at $05D8B1. Level start is refused on 131 of 131 readable store hacks and on all 8 patched copies, so the feature has no population on real hacks. No wrong answer, only absence. The count comes from the saved results, not a re-run. | No code fix; record it as a known gap, or detect the Lunar Magic hook (docs/rom/hack-corpus.md says 145 of 146 hack it). | none |
| 71-3 | Low | Plausible | theia/extension/src/node/map16-decode.ts:635 | On the 11 of 131 readable store hacks where the map gate passes, map screens carry a handler note but no GFX-assignment note (45-2). Whether any pixel is wrong was not compared. | Add the GFX note to map screens as 45-2 proposed. | none |

## Patterns

- Throw versus status: 81,804 of 83,016 fuzz throws are `decodeGfxSheet` (same as 43's 26,917 of 27,126). On 28 of 131 store hacks every GFX sheet request throws, because the decompressor or the GFX loader is replaced. A `status` arm on `GfxSheetDto` would remove the throws (noted in 43 and 07; no new site).
- Refusal text is good: no empty reason and no "undefined" in any store-sweep refusal. All 15 constructor refusals were plain `Error`. The 99 "suspect text" hits are the deliberate label at `src/rom/model/sprites/SpriteMetadata.ts:39` ("Scroll command N: undefined, past the end of the table").
- Map-level refusals show a generic line in `reason` with the real cause in `detail`. Whether the shell shows `detail` was not checked.

## Measurements

| What | Number | Scope |
|---|---|---|
| Fuzz mutants, 15 base sets | 21,000 | one machine; saved results consistent for the one base the verifier opened (magic: 195,128 calls, 805 throws) |
| Calls | 2,732,048 | same |
| Hang, crash, out of memory, non-Error throw | 0 | same; not re-run by the verifier |
| Throws | 83,016 (81,804 `decodeGfxSheet`, 1,212 constructor) | same |
| Unmutated sweep, vanilla and magic | 488 of 512 maps build, 0 throws | one machine |
| Unmutated sweep, five hack ROMs | 0 of 512 maps build (boss gate, 45-1) | one machine |
| Store hacks the gate passes | 11 of 131 readable | hackbench-tools/hacks/roms |
| Slow calls (over 5 s) | `mapCollision` 78 rows, `mapSprites` 4 rows, under load; isolated re-runs 49 to 415 ms | load artifacts; the verifier did not re-run them |
| Vanilla `mapCollision`, map $10A | about 3.6 s | baseline from 20 and 43 |

## Refuted or downgraded

- "Suspect text" hits (99): the verifier confirmed they are the deliberate label, not a leaked undefined. No finding.
- Slow calls as hangs: reviewer already called them load artifacts; the verifier rates this Plausible, not re-run. Folded into Measurements.
- "No confident wrong answer on hacks": the verifier says this is only a vanilla-hash comparison, so it cannot catch an answer that differs from vanilla and is still wrong. Kept as 71-3 (Plausible), not a clean bill.
- Nothing was refuted outright; the review had no High or Medium findings.

## Still open from earlier reviews

- 43-2: "$undefined" map mode text, still present on truncated hacks.
- 45-1: boss-mode gate refuses every map on all five hack ROMs.
- 45-2: map screens lack the GFX note.
- 45-4 and #1102: a fresh `RomFile` per model get makes cold calls on big ROMs cost seconds (store hack 9963, 4 MB: 6.4 s for a 9-map light sweep).
- 07 and 43: throw versus status for `decodeGfxSheet`.

## Not covered

- Pixel and table correctness (no emulator or capture comparison).
- All 512 maps on store hacks (9 per hack only); 135 of 146 store hacks were not fuzzed.
- 5 of the 11 gate-passing hacks got no mutants.
- Project patch layers, export, BPS and IPS inputs, and edit paths (see 44, 61, 62).
- `mapBeyond` in the first 10 base sets used a wrong screen argument, so coverage there was thin.
- Frontend handling of refusals and `detail` text, and the music fallback panel.
