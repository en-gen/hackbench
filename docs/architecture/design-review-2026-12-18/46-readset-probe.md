# Read-set cache design probe (is a ROM read-set cache practical?)

This was a measured design probe, not a bug hunt. The reviewer bundled the core with esbuild and recorded every ROM read for 21 workloads (map model, sprites, block contents, palette, GFX, Map16, overworld, music) plus 20 per-screen results of map 0x105, then applied 9 edits and compared cached-and-kept results against a full recompute (369 entry and edit pairs). The verifier re-ran the recordings, the bus-only sweep, the warm-versus-cold memo runs and the recorder overhead, and opened every cited line. Evidence limits: one vanilla LoROM ROM without a copier header, one map (0x105) for the stage analysis, 9 edits, one machine at about 87 % CPU from other agents (treat timing differences under 10 % as noise), nothing run in the app. No read-set cache exists today, so none of the findings is a defect in shipped behavior: they are blockers for the proposed design.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 46-1 | High (blocker for any read-set cache; no effect today) | Confirmed | `src/rom/sprites/interp/SpriteBus.ts:68`, `src/rom/sprites/interp/Guards.ts:27`, `src/rom/sprites/interp/Guards.ts:35`, `src/rom/objectHandlers/interpret.ts:210` | The 65816 bus, the guards and the object-handler interpreter read `rom.buffer[...]` directly, not through RomFile. In mapSprites 4,705 distinct bytes are read only this way. A read-set recorded at the RomFile API alone wrongly kept 2 of 41 entries for an edit to one bus-only byte, and flipping 24 bus-only bytes one at a time changed mapSprites output for 11 (verifier re-ran the sweep; vanilla ROM, one machine). The `interpret.ts` site is static only (no workload reached it). `RunCache` already tracks bus reads for its own use (`src/rom/sprites/interp/Machine.ts:46`), so that one cache is sound today. | Add one tracked byte read on RomFile (for example `byteAt(fileOffset)`) and route these sites through it; keep the inlined bitmap fast path in the bus (`SpriteBus.romSeen`: 9.9M byte writes cost 7.3 ms in a micro-loop). Then make `buffer` private. | none |
| 46-2 | Medium | Confirmed | `src/rom/SmwRom.ts:328`, `src/rom/SmwRom.ts:359` | Level streams are read through 0x2000-byte windows (and a wider window in `isLevelStreamTerminated`), 512 times per exit-graph walk. One map model copies 31.7 MB and records 340,919 distinct bytes (65 % of the ROM, 1,398 ranges) for 96K to 264K bytes the parsers touch (recording reproduced by the verifier; vanilla ROM). Any single-byte edit to a level stream invalidates 35 of 41 entries while 22 really change. | Parse from a cursor that reports the bytes consumed, so the recorded set matches the bytes used. Same for GFX stream reads (13K reads for 38.7K recorded versus 10.5K to 14.6K touched). | none (nearest design issue: #1102) |
| 46-3 | Medium | Confirmed (mechanism); count overstated | `src/rom/YoshiWings.ts:123`, `src/rom/Map16.ts:235` and the `cachedByVersion` memos across `src/rom` | Per-RomFile memos hide reads from any recorder. A second (warm) recording of `decodeGfxSheet` $05 sees 9,090 distinct bytes instead of 38,673, so an edit to the other 29,583 would be wrongly kept; buildMapTree drops from 264,652 reads to 15,910 and `decodeMap16Sheet` from 1,316 to 900 (verifier re-ran; one machine). The reviewer's "17 `cachedByVersion` WeakMaps" does not reproduce: there are 13 `cachedByVersion` lines and 18 `new WeakMap` in `src/rom`. | One fact store owns every memo and merges the read-sets of what each memo depends on. Until then, record only cold. | none |
| 46-4 | Medium | Confirmed | `src/rom/BytePattern.ts:53` | `findPattern` scans the whole cart through `rom.buffer`. 377 `findInBytes` calls across the 21 workloads collapse to 39 distinct (pattern, window, limit); 17 are unbounded. Treating a scan as a read of its whole window invalidates 249 of 369 pairs; the windowed rule (re-test the pattern only around each changed range, on old and new bytes) kept 0 of 369 wrongly (reviewer's measurement; vanilla ROM). | One scan primitive that logs (pattern, window, limit, hits) and uses the windowed rule; share scan facts across entries (39 distinct, worst case about 10 ms once per edit). | none |
| 46-5 | Medium | Plausible | no single line (GFX fold and every GFX consumer) | A GFX edit that moves compressed data (90,527 bytes differ in 4,214 ranges) invalidates 39 of 41 entries under any byte rule while only 2 results change. The numbers are from the reviewer's matrix; the verifier did not rebuild the GFX fold. | Key GFX facts by decompressed content (file index plus content hash), not by compressed byte ranges. | none |
| 46-6 | Low | Confirmed | `src/rom/YoshiWings.ts:123` | `createHash('sha1').update(rom.buffer)` makes buildMapTree depend on all 524,288 bytes: a one-byte edit in free space (file 0x7FF00) invalidates it (verifier traced the whole-ROM site; vanilla ROM). | Drop the whole-ROM content key; key the memo by RomFile version or a scan fact. | none |
| 46-7 | Low | Confirmed | `src/rom/SpriteTileLoader.ts:116` | Sprite tile tables are read whole (252-byte and 84-byte blocks). A sprite tile table byte edit invalidates 32 of 41 entries with 0 changed; 1 of 21 sampled table bytes changes mapSprites (verifier re-ran the sweep). This is table grain, not a bug. | Per-id reads (`readAt(base + id * n, n)`) if the cache ever needs finer facts; otherwise accept table grain. | none |
| 46-8 | Low | Plausible | `theia/extension/src/node/map-screen.ts` (`mapScreen`) | `mapScreen` reads 0 ROM bytes beyond its model, so a palette edit that changes the model but none of the 20 screens (about 173 ms) cannot be caught by a read-set. The verifier saw the 0-read rows but did not check the 173 ms avoidable claim. | Key screens on the model's value (or the parts a screen uses). | none |

## Patterns

- **One read path is missing.** Data reads reach ROM bytes through RomFile (`readAt`, `readUpTo`, `readAtFileOffset`, all via `_copy`, which always detaches, so nothing escapes) and through direct `rom.buffer` access. Seven data-reading `.buffer` sites: SpriteBus, Guards, interpret.ts, Machine (RunCache), BytePattern, PaletteAnimationDetect, YoshiWings. Four more only read `.length` (SpriteBus.ts:184 to 186, Machine.ts:46, TileProbe.ts:158, SpcBuilder.ts:655). A single `byteAt` plus a scan primitive would replace all seven. The stale comment at `src/rom/RomFile.ts:17` ("three callers want the whole ROM") should go with them.
- **Two precedents already exist, and they differ.** `ProbeCache` (`src/rom/collision/MapCollision.ts:71`) uses range overlap and is the safe carry. `RunCache` plus `romSeen` (`Machine.ts:40`) re-reads content: 7 to 400 us per entry against 0.1 to 6 us for range overlap, and 5 bytes stored per read byte (1.7 MB for a 340K entry) against 8 bytes per range (about 11 KB). Use ranges for large entries.
- **Right granularity is exact merged byte ranges** (369 pairs, vanilla ROM): false invalidations 142 at byte ranges, 181 at 256-byte pages (+28 %), 195 at 4 KB pages (+37 %), 241 at 32 KB banks (+70 %), 249 with naive whole-window scans (+75 %). Pages are not smaller on disk (1,753 pages versus 1,398 ranges).
- **The map model is two facts glued together:** the exit graph (325K bytes, 49 ms, walks all 512 streams) and the rest (97K bytes, about 20 ms). Splitting them, plus splitting sprites and block contents from palette and from the whole-graph model, is what makes a cache pay. This is the same direction as the fact store idea in the earlier architecture review.
- **Order of work the reviewer proposes, and the verifier did not dispute:** one tracked read path, memos carry read-sets, stop over-reading, split facts, then the cache. Edit ranges: `WorkingRom.wordOffsets` for word edits, `changedRanges` (`MapCollision.ts:54`) for the GFX fold.
- **Over-reading cost:** about 31.7 MB copied per model for 96K to 264K bytes touched; fixing it (cursor parsing) removes both cache size and the copy cost, independent of any cache.
- **Low items folded here:** buildMapTree records 264,653 reads and 35.8 MB for 329K distinct bytes (reads reproduced; whether the tight-set proxy is transparent for it was not re-run); re-measure after the over-read fix.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Recorder overhead (push start,len per `_copy`) | 0 to 4 % (L1 model 0x105: 69.5 ms plain, 70.4 recorded; verifier 69.6 versus 66.7) | vanilla ROM, one machine at about 87 % CPU, noise about 10 %; verifier re-ran two workloads |
| Merge 19K reads into 1,398 ranges | 2.9 ms sort, 2.3 ms bitmap | reviewer only |
| Validate one entry against one edit | range overlap 0.1 to 6 us; page bitmap 0.1 to 3 us; content re-read 7 to 400 us | reviewer only |
| Diff two 512 KB images to find edit ranges | 0.59 ms | reviewer only |
| L1 model 0x105 read-set | 19,256 reads, 340,919 distinct bytes, 1,398 ranges, 32 scans | verifier re-ran: identical |
| mapBlockContents 0x105 read-set | 20,442 reads, 341,175 distinct, 1,403 ranges | verifier re-ran: identical |
| Warm versus cold memo | gfx $05 13,363 reads then 81; buildMapTree 264,652 then 15,910; map16 1,316 then 900 | verifier re-ran: identical |
| Bus-only sweep | 11 of 24 bytes change mapSprites; 1 of 21 sprite tile table bytes | verifier re-ran: identical |
| Wrongly kept, 369 pairs | 2 (API reads only); 0 (byte ranges plus bus plus windowed scans) | reviewer only; E7 chosen from the reviewer's own sweep, so 2 of 41 is a demonstration, not a rate |
| Edit-then-reopen of map 0x105 (backend) | 1,094 ms today; read-set at today's boundaries 1.00x to 1.04x for palette, Map16, GFX, level and sprite-table edits; 1.36x for a bus-only byte; free-space byte instant | verifier: plausible (derived from the same recordings); nothing run in the app |
| Oracle ceiling after decomposition | about 4.5x for palette, Map16 and level edits; nothing to redo for GFX relocation and sprite-table edits | assumes a decomposition nobody built |

## Refuted or downgraded

- Reviewer: `findFlashKernels` (`src/rom/PaletteAnimationDetect.ts:357`) "runs on every palette open". Verifier: wrong. Its only caller is `relocationNote`, reached only after a probe failed, so it is a rare error-path whole-ROM read (Low at most; dropped from the table).
- Reviewer: finding 1 (over-read) is High. Verifier: Medium, a design obstacle, not a defect in shipped behavior.
- Reviewer: bus bypass "critical". Verifier: High only for a future read-set; today `RunCache` already tracks bus reads for its own consumer.
- Reviewer: "17 `cachedByVersion` WeakMaps". Verifier could not reproduce: 13 `cachedByVersion` lines, 18 `new WeakMap`. The mechanism stands.
- Reviewer: "at least 8" data-reading `.buffer` sites. Verifier: 7 once the length-only sites are excluded.
- Reviewer: the sha1 whole-ROM key (46-6) is Medium. Verifier: Low to Medium; kept as Low because it is a rare edit (free space) and one entry.
- Reviewer: `RomFile.ts:17` stale comment and the buildMapTree proxy transparency are findings. Verifier: doc nit and not re-run; folded into Patterns.
- `interpret.ts:210` bypass: verifier confirmed the lines but only as static (no workload reached it).
- The edit-then-reopen speedup table is plausible, not confirmed: the oracle ceilings assume a decomposition that was not built.

## Still open from earlier reviews

- design-review-2026-11-13 section 2 "Read-set invalidation" (change 1): not built. Only `ProbeCache` and `RunCache` exist. Its claim that RomFile is the one place every read goes through is false (see 46-1).
- 29-architecture P3 (fact store, scan rule): the 0 wrongly kept over 369 pairs and 39 distinct scans support the scan rule; the read-set sizes, not recorder cost, are the obstacle.
- 20-measure "uncached per-bytes model get, re-open about 0.9 s": confirmed (1,094 ms here); the cheapest next experiment is cursor parsing plus splitting facts, not a generic cache.

## Not covered

- Hacks (larger read-sets, other code paths), HiROM and headered ROMs.
- Theia RPC and WorkingRomRegistry overhead (about 1.6 ms per call from 20-measure), the browser side, and the identity-keyed Theia caches (`map-screen.ts`, `map-sprites.ts`, `map-block-contents.ts`, `map-collision.ts`) that actually decide reopen speed today.
- Emulator and collision caches beyond the two precedents; the real cost of building a fact store; memory of 41 entries (about 0.4 MB by arithmetic only).
- Fields the UI ignores count as changed in the digest truth, which can mark a result changed that renders identically.
