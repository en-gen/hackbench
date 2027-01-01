# Data loaders and decoders (src/rom)

Reviewed: addressing, RomFile, bytes, SmwRom, LcLz2, LcRle1, GfxDecompressor, GfxLoader, GfxArena, GfxTable, GraphicsDecoder, TileRenderer, PaletteLoader, PaletteStockTables, Map16, L2Loader, L3Loader, AnimationLoader, ExAnimationLoader, Mode7Gfx, BlockContents, SfxTables, SpcBuilder (SpriteTileLoader only skimmed). The reviewer read the code and ran timing probes bundled with the repo's esbuild against the vanilla ROM and one 4 MB hack. A second pass re-ran probes on the vanilla ROM and checked each claim. Evidence limits: develop e6b19d1d, one machine, one run per timing (orders of magnitude only), nothing run in the app, no unit tests run, no citation checked against SMWDisX or smw-mcp. After verification there is no High and one Medium; everything else is Low.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 03-1 | Medium | Confirmed | src/rom/PaletteStockTables.ts:91 | `col1Cell` reads the column 1 LDA operand with only an opcode check. `readLevelCol1` (line 143) also checks `PALETTE_COL1_PATH`, and the palette view (theia/extension/src/node/palette-server.ts:86) uses `buildStockTables` without that check. On a ROM that diverts control before the write, the view shows column 1 as "written by LoadPalette" and editable with a value the game never loads. | Have `col1Cell` use the same path check (or `readLevelCol1`) once per build and return `written: false` with the reason when it fails. | #233 (closed; gated the reader, not the path) |
| 03-2 | Low | Confirmed | src/rom/L2Loader.ts:210, :307; src/rom/L3Loader.ts:820 | Layer 2 preset, Layer 2 object and Layer 3 tilemap streams are read with a fixed `readAt(addr, 0x2000)`, which returns null when under 8 KB remain before the ROM end. A stream starting in the last 8 KB is refused though readable (probe: `readAt` null, `readUpTo` 4096 bytes at the vanilla ROM tail; one machine). Needs an expanded hack with such a stream, so rare. SmwRom.ts:333 already uses `readUpTo`. | Use `rom.readUpTo(addr, 0x2000)` and let the parser's terminator check report truncation. | none (same family as design-review-2026-11-05 bug 9) |
| 03-3 | Low | Confirmed | src/rom/L2Loader.ts:395, 397, 398, 404, 510, 512 | A failed read becomes `?? 0` and is used as a real value. Other sites listed by the reviewer (L3Loader 218-303 and 823, GfxLoader 494-501, SpcBuilder 47-49, BlockBehaviorLoader, SpritePriorityLoader, OverworldLoader 408-409) were not individually checked by the verifier. Needs a short or unreadable ROM. | Return the unavailable arm (see Patterns) instead of a default. | none |
| 03-4 | Low | Confirmed | src/rom/PaletteLoader.ts:172; src/rom/Map16.ts:206-210 | `readEntry` returns a black row and `readTileAt` returns an empty tile when a read fails. Both are drawn as fact, not marked unverified. | Return the unavailable arm, or mark the result unverified. | none |
| 03-5 | Low | Confirmed (latent) | src/rom/LcLz2.ts:374-397; src/rom/GfxTable.ts:205-220 | `reproduces()` reads back-reference addresses big-endian only and `encodeChecked` round-trips with the default order. Nothing ships wrong today because `checkWritableCompression` (GfxArena.ts:361-373) refuses non-big-endian ROMs before any encode. A trap for the next caller. | Give `encode` and `encodeChecked` an explicit `order` argument with no default. | none |
| 03-6 | Low | Confirmed | src/rom/LcRle1.ts:17-48 | No output cap, and an unterminated stream decodes silently to a short buffer (LcLz2 throws on both). A truncated Layer 2 preset would draw as if complete. | Report `terminated: false` and cap output at the size the caller expects. | none |
| 03-7 | Low | Confirmed | src/rom/AnimationLoader.ts:416-476 | `loadAnimatedTileBuffer` decompresses GFX33 and GFX32 on every call, with no cache. Probe: 7.5, 3.0, 1.9 ms on three calls (vanilla, one machine). Real, ms-scale. Callers include L1Model.ts:256 and RomSession. | Wrap in `cachedByVersion(rom, ...)`. | none |
| 03-8 | Low | Confirmed | src/rom/SmwRom.ts:550-584 | `buildLevelExitGraph` loops over all 512 slots, about 277 sharing one filler pointer. Probe: 512 `getLevelRawData` calls cost 3.1 ms, so the copy is not the cost. Larger target: the whole `buildMapTree` is 55 ms warm and 304 ms cold (vanilla, one machine). | Dedupe by pointer; profile `buildMapTree` as a whole. | none |
| 03-9 | Low | Plausible | src/rom/L2Loader.ts:119, 176, 202 | `loadL2Preset` does not call `l2ObjectGate`, so the per-level background hijack (CMP site) is not checked for the preset path. | Gate the preset path like the object path. | #876 |
| 03-10 | Low | Plausible | src/rom/L3Loader.ts (`classifyL3Routine`) | Reports $D0 for setting $81 on Castle1/Underground1 while its comment says $C0. Not traced. Reference-only path; L3Model.ts:161-163 uses `l3LoadTimeY`. | Delete the reference-only derivation when the Layer 3 height duplication is resolved. | none |
| 03-11 | Low | Plausible | src/rom/PaletteLoader.ts:118 | `loadCustomLevelPalette` reads the fixed $0EF600 table with no check that the hook reading it exists. Not traced beyond the constant. | Verify the reader before trusting the table. | none |
| 03-12 | Low | Confirmed | src/rom/Map16.ts:127 | `readMap16TileCount` runs an uncached full pattern scan on every call (8.6 ms on the 4 MB hack, reviewer, one run), while `scanOnce` sits at line 235 of the same file. | Route it through `scanOnce`. | none |
| 03-13 | Low | Confirmed | src/rom/GfxArena.ts:352, 391, 541; src/rom/GfxTable.ts:182 | Four full-ROM PrepareGFX pattern scans per save; `gate.sites` is already in hand. About 60 ms on the 4 MB hack, once per user save (one machine). | Pass the gate's sites down. | none |
| 03-14 | Low | Confirmed | src/rom/RomFile.ts:179-192 | `writeAt` clips silently at the buffer end (returns void). No caller outside tests and fixtures overruns; writers compute offsets from in-range reads. | Throw or return false when the write would overrun, matching `readAt`. | none |
| 03-15 | Low | Plausible | src/rom/AnimationLoader.ts:112-117 | `LEGACY_TABLES` vanilla addresses are used when CODE_05BB39 is unreadable; sanctioned under #576 but conflicts with the refuse-rather-than-guess rule on its face. | Make sure the view marks the result unverified. | #576 |

Folded Low items (comments, nits, dead code) are in Patterns.

## Patterns

- **Result shapes.** About 19 files use 5 or more shapes (null, throw, `{ok}`, `{status:'refused'}`, `{reason}`, silent defaults). D103 already ruled `{status:'ok'} | {status:'unavailable', reason}` and SfxTables follows it. Adopting it in the loaders and making every silent default return the unavailable arm removes the risk behind 03-3 and 03-4. Keep throw for programmer errors and wrap at the module edge as `tryDecompress` does.
- **Cache idioms.** Four exist: `cachedByVersion` (RomFile.ts:208-218), hand-rolled WeakMaps in GfxLoader (_creditsCache, _sourceCache), Map16 `scanOnce`, and Mode7Gfx's own WeakMap. One idiom (`cachedByVersion` with a sub-key) would cover the keys that lack one: animated tile buffer, engine image, stock palette tables, pattern scan results. Earlier review L9 (a new RomFile per map build) blunts all of them until fixed.
- **Little-endian reads.** `bytes.ts` has `le16` and `le24`, yet about 28 manual `a | (b << 8)` compositions remain across GfxLoader, GfxArena, PaletteLoader, Map16, AnimationLoader, ExAnimationLoader, SpriteTileLoader, BlockContents, SpcBuilder and GfxDecompressor, plus Buffer-only `readUInt16LE` in RomFile, GraphicsDecoder, PaletteLoader and PaletteStockTables. Use `le16`/`le24` with a bounds check.
- **Sign extension** `<<24>>24` is written by hand in 7 files; SpcBuilder does it a third way. One `s8`/`s16` in bytes.ts.
- **Local `refuse` helper** in 5 files (BonusEntrances, GfxArena, GfxLoader, Map16, OverworldL1).
- **Other duplicates:** BGR555 to RGBA in three places (GraphicsDecoder, model/ColorMath.ts:69, render/TileResolver.ts:49); `loromAddress` in Mode7Gfx.ts:153 duplicates `loromFromOffset`; `getLevelL1Pointer` and `getLevelL2Pointer` differ only by base (one `readLongPointer(table, index)`); `decodeTilesAt` in AnimationLoader and ExAnimationLoader; SpcBuilder `uploadBlocks` and `uploadBlockSpans` are the same walk with all callers inside `buildAram`; `buildSpc` and `buildSfxSpc` duplicate snapshot assembly.
- **Fixed code immediates restated as constants** instead of read and gated: L2 page threshold and background bank, Layer 3 tileset compare immediates, GFX table addresses, `buildSpc` DSP addresses and tempo (#461). SfxTables is the model (read the operand, gate the opcode). SmwRom reads the Layer 1 and Layer 2 pointer tables at fixed $05E000 and $05E600 while the sprite table is read from operands. BlockContents.ts:160-169 reads seven fixed tables while its gate table is found through its reader.
- **Dead code (grep found no callers):** GfxLoader.ts:324-344 bin helpers (test-only, pull `fs`/`path` into a core module); `getGfxTilesetId` (SmwRom.ts:374-382) plus unused ADDR fields; `loadLevelPalette` and legacy aliases; `decodeTileSheet`, `decodePalette`; about 230 lines in ExAnimationLoader behind `isLmExAnimInstalled` (always false, pending #528); ungated SpcBuilder twins. Estimated several hundred lines removable.
- **Comment fixes:** L3Loader.ts:6 and :30 say $009F8D, code uses $009F88 (verifier: symbol file agrees with the code, comment-only); AnimationLoader.ts:426-429 says only the first $2400 is expanded but the code expands all; GfxArena.ts:54-58 stale file-count comment; `_validateOrWarn` throws (rename `_validateOrThrow`); SpcBuilder.ts:97 and :126 log from a core module.
- **Smaller perf items (Low):** SfxTables builds the 64 KB engine image on every call (two per music load); `RomFile.readByte`/`readWord` allocate a copy per call; Map16 `loadMap16Tile` rebuilds the 512-entry pointer table per tile; `loadVram` has no decoded-sheet cache (decode is 0.5 to 1.2 ms warm); `countCustomPaletteLevels` decodes 424 blocks to count them (3.2 ms on the 4 MB hack); Mode7Gfx cold scans (17 ms vanilla, 60 ms hack, then cached).

## Measurements

Reviewer's timings, vanilla 512 KB and a 4 MB hack, one machine, one run each. The verifier re-ran only the ones marked.

| Operation | Vanilla | 4 MB hack | Verifier re-ran |
| --- | --- | --- | --- |
| findMode7GfxFiles, cold | 17 ms | 60 ms | no |
| loadVram(0,0), first / second call | 11.5 / 1.2 ms | 44.6 / 0.5 ms | no |
| loadAnimatedTileBuffer, three calls | 7.5 / 3.0 / 1.9 ms | n/a | yes (vanilla) |
| readMap16TileCount, per call | 1.4 ms | 8.6 ms | no |
| GfxTable.load | 15 ms | 78 ms | no |
| planGfxSave | 16 ms | 62 ms | no |
| countCustomPaletteLevels | 0.2 ms | 3.2 ms | no |
| 512 getLevelRawData calls | 3.1 ms | n/a | yes (vanilla) |
| buildMapTree, warm / cold | 55 / 304 ms | n/a | yes (vanilla) |
| readAt vs readUpTo at ROM tail | null vs 4096 bytes | n/a | yes (vanilla) |

The reviewer also timed LcLz2 `number[]` against a typed-array rewrite (1.3 vs 1.9 ms per 50 synthetic files) and withdrew it.

## Refuted or downgraded

- B1 (fixed 0x2000 window, Medium): confirmed, but downgraded to Low; needs an expanded hack with a stream in the last 8 KB.
- R1 and R2 (silent defaults, Medium): downgraded to Low; need a short or unreadable ROM.
- B3 (big-endian only encoder): Low, latent; the gate prevents any wrong output today.
- B4 (writeAt truncates): overstated; it returns void rather than "reporting success", and no non-test caller overruns.
- B6 (Layer 3 settings address): comment-only; the code is right, the header comments are wrong. Nit.
- B7 ($D0 vs $C0): not traced; stays Plausible and reference-only.
- P1 (four PrepareGFX scans, Medium): count right, cost about 60 ms once per save on a 4 MB ROM; Low.
- P2 (exit graph copies about 4 MB, Medium): overstated; 512 reads cost 3.1 ms. The real larger cost is `buildMapTree` at 55 ms warm.
- P3 (animated buffer uncached, Medium): confirmed but 2 to 8 ms per call; Low.
- P4 (Mode7Gfx scans, Medium): overstated; `findUnique` runs only for a handful of branch-over-JSR targets, not per hit, and the cost is cached after the first call; Low.
- S4: confirmed, nit.
- Dropped for lack of ground to check: B8 (dead `getGfxTilesetId`) and the other S1 dead-code claims were not re-verified; they appear above as grep-based Patterns only.

## Still open from earlier reviews

- Bug 9: fixed 0x2000 windows at GfxLoader:403, AnimationLoader:437 and 456, MarioGraphics:185 and 193, ExAnimationLoader:239 (new sites in 03-2).
- Bug 10: SpcBuilder `buildAram` 115-116 and `buildSpc` 187-190 read fixed upload routine addresses ungated.
- Bug 14: four offset-to-address converters (Mode7Gfx:153 still local).
- Latent `buildLevelCgram` aliasing mutation, PaletteLoader:395-464.
- B11: BlockContents:160-169 fixed tables.
- B12: GfxLoader:427-445 `inferGfxBpp` returns null for every file divisible by 16 when the Layer 3 range is unreadable.
- L9: `findInBytes` byte loop and a new RomFile per map.
- GfxArena:418 tail copy.
- D2: SpriteTileLoader test-only weight; it now has shipping importers, so recheck the premise.
- Layer 3 start height duplication (L3Loader:329-469 vs 347-354).
- Player graphics unpack duplication (AnimationLoader:416-476 vs MarioGraphics:148-203).
- D103 result shape: most of this area does not follow it.

## Not covered

- SpriteTileLoader.ts (1084 lines) only skimmed; many `?? 0` reads and hardcoded per-sprite tables not traced against SMWDisX.
- MarioGraphics, OverworldLoader, LmTranslevelTable, BlockBehaviorLoader, SpritePriorityLoader, PaletteAnimationLoader, ActsLikeLoader: only failure shapes and `?? 0` sites counted.
- No citations checked against SMWDisX or smw-mcp (other than the L3 settings symbol); no unit tests run; timings are single runs on one machine.
