# Core ROM files earlier waves only skimmed (src/rom)

The reviewer read the least-mentioned files under src/rom line by line (SpriteTileLoader, OverworldLoader and its siblings, BlockBehaviorLoader, PaletteAnimationLoader, MusicData, MusicCatalog, LevelCatalog, SpecialMaps and others) and checked them against the disassembly. They ran timing probes on the corpus. The verifier re-opened every cited line, re-ran the catalog-parse, Layer-1 tilemap and Mario graphics probes, and searched existing issues. Evidence limits: vanilla plus the corpus ROMs, one machine, nothing run in the app. No finding was shown to fire on a real corpus frame. Most hits are in reference-only code that does not ship. I opened the cited code at e6b19d1d for the main items; line numbers below are as found there.

## Findings

No High or Medium finding survived verification. All rows are Low.

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 40-1 | Low | Confirmed (latent) | src/rom/model/sprites/generic/SpriteDrawEngine.ts:811-813 vs theia/extension/src/node/map-sprites.ts:498 | The shipped table engine expands a large OBJ as `(base + {0,1,$10,$11}) & 0x1ff`. The hardware rule in `neighbour()` keeps the column in the low nibble and the row inside the page. Base $F8 gives bottom row $108 in the engine and $08 on hardware. No vanilla or corpus frame-0 draw hits it (verifier re-ran the tilemap probe, vanilla and Grand Poo World 2); a hack or later frame could. | Share one `largeObjChar` helper from the core. Better: delete `largeObj` with the engine if #586 retires it. | none (#586 adjacent) |
| 40-2 | Low | Confirmed | src/rom/OverworldLoader.ts:115-118 | `readOwBaselineLevelIndex` reads the title-screen level from the vanilla address with a $EB fallback and no opcode check. SpecialMaps.ts:29-33 documents that this read gives a wrong answer on Invictus. Only caller is the reference provider (OverworldViewerProvider.ts:145). A unit test (OverworldLoader.areas.test.ts:62-67) pins the fallback. Doc comment at :97-100 has a half-erased sentence. | Delete it, or return the `findSpecialMaps` title entry and null when absent. Change the test with it. | none |
| 40-3 | Low | Confirmed (trace) | src/rom/OverworldLoader.ts:398-400 | `palOffBuf` is 14 bytes and `readUInt16LE(paletteIndex * 2)` throws for a palette index of 7 or more, which any hacked byte can hold. Not run on a planted ROM. Reference-only. | Retire with the reference tree, or reuse the lookup in `overworldCgram`. | none |
| 40-4 | Low | Confirmed (trace) | src/rom/OverworldLoader.ts:454-462, 549-551 | When an area palette block is unreadable, `overworldCgram` copies black rows over the base CGRAM instead of refusing. Needs a palette offset past the ROM end. | Return null from `loadAreaPalette` on any failed read and refuse in `overworldCgram`. | none |
| 40-5 | Low | Plausible | src/rom/PaletteAnimationLoader.ts:56-68 | Every target is replayed at the fastest target's stride, against the doc comment. Invisible on stock (two targets, equal stride). Reference-only; the shipping PaletteAnimationView keeps per-target strides. | Use the LCM of `periodTicks` and patch per tick. | none |
| 40-6 | Low | Plausible | src/rom/SpritePriorityLoader.ts:122-125 | No upper bound on sprite id. The pointer table has 201 entries ($00-$C8); SpriteFactory.ts:892 calls it for anchor markers up to $FF. Reviewer ran $C9-$FF on three ROMs: all came back `level`. Verifier did not re-run it. | Early return `level` for ids above $C8, with the limit named once. | none |
| 40-7 | Low | Confirmed | src/rom/LevelCatalog.ts:104-107, 203-208 | The note says unparseable slots are an expanded-ROM addressing gap. Verifier re-ran the probe: Grand Poo World 2 291/291, Invictus 354/354, Kaizo 472/472 parse (vanilla-family corpus, one machine). The gap is closed, so the note would send a user to a wrong cause. | Reword to "level data unreadable at its pointer" and drop the doc claim. | none |
| 40-8 | Low | Confirmed | src/rom/ReadMapEntrances.ts:12-18 | A bare `catch` returns undefined for any throw, including a programmer error. The caller then reports the primary entrance as if the hack were hooked. | Catch only the documented refusal type, or log the error class once. | none |
| 40-9 | Low | Confirmed | src/rom/SpriteTileLoader.ts:1004 and 1062 | Para-Goomba and Para-Bomb body flips are a literal `[false, true, false, true]` while the same function reads `gfxProp` for sub0. Also the `$4E` tilemap offset is a known wrong entry kept in place (:430-442). | Read flips from `gfxProp[4 + corner]`. | none |
| 40-10 | Low | Confirmed (latent) | src/rom/SpriteTileLoader.ts (`tilemap[tilemapBase + n] ?? 0`, e.g. :966, 1006, 1061) | An out-of-table tilemap read becomes tile 0 with no signal. `SPR_TILEMAP_LEN` is 0xFC and sprite $51 has offset $FA, so frames 2 and up would read past the end (verifier re-ran the probe). Frames 0 and 1, which the loader uses, are in range. | Read 0x100 bytes, or return null when the index passes the table. | none |
| 40-11 | Low | Plausible | src/rom/SpriteTileLoader.ts:145-146 | `GeneralSprDispX/Y` are read unsigned. A hack that sets a corner offset to $F8 draws at +248 instead of -8. Whether hardware treats it as signed was not traced. Vanilla is non-negative. | Sign-extend at read, after tracing the OAM add. | none |
| 40-12 | Low | Confirmed | src/rom/LevelStart.ts:176,183; OverworldEntrances.ts:573 | `readLevelStart` builds a level catalog, then `deriveOverworldEntrances(rom, undefined, ...)` builds a second one. About 15 ms each on vanilla (reviewer's number; not re-measured). | Pass the first catalog as the second argument. | none |
| 40-13 | Low | Plausible | src/rom/MusicCatalog.ts:144-145 | `readMusicCatalog('level')` decodes the level music table twice. About 6 ms each on Invictus (reviewer, not re-run). | Let `LevelMusicUsage` carry the table result it used. | none |

## Patterns

- **SpriteTileLoader repeats one block.** The palette, char-high, `OBJ_CHAR_BASE = 0x400` and corner-offset setup repeats at :822-825, :889-893 and :927-937, and `bigTileCorners` is defined twice (:895, :939). The verifier counted 12 `0x1ff` sites in this file, not the 31 the reviewer wrote. About 10 are large-OBJ expansions. One `objSubtiles` helper plus 40-1's helper would remove roughly 100 lines. Maintainability only, no behavior risk.
- **BlockBehaviorLoader has eight copies of one function** (:50-205): `new Uint8Array(n)` plus a per-byte `readByte(...) ?? 0` loop. One `readTable(rom, addr, len)` over `rom.readAt` replaces them and returns null instead of silent zeros. Reference tree only.
- **Dead defensiveness.** `?? 0` on 4-entry and 256-entry tables (about 12 sites in SpriteTileLoader, SpriteDrawEngine.ts:788,817) cannot fire and reads like failure handling. Replace with one assert at table-read time.
- **Per-sprite hardcodes are all frozen and labeled** (`resolveShellAlias`, `STUNNED_ANIM_OFFSET`, override sets of 17, 13 and 98 ids). The reviewer checked the shell alias against bank_02.asm:5335-5465 and it is right. They are listed so a later pass can count them.
- **Pattern-match without reaching the path.** `findSpecialMaps` and `readLevelMusicTableIfReadable` accept a single pattern match. Both comments say so. BgMode and OverworldAreas check the call shape and are the model to copy.
- **Inert stubs.** `ActsLikeLoader.ts:16-17` returns an empty Map, so `actsLike.get` is always undefined (called once, in the reference tree). Delete it or implement it.
- **Small copies.** `SpriteTileLoader.ts:689` allocates a 12-element array per call (make it a module Set). `SwitchAlternates.ts:97` copies two 1 KB arrays per tile; cost is small and it is not a bug.

## Measurements

| What | Number | Scope | Verifier |
|---|---|---|---|
| Level catalog parse, Grand Poo World 2 / Invictus / Kaizo | 291/291, 354/354, 472/472 | corpus ROMs, one machine | re-ran, exact match |
| `buildMarioGraphics` cold | about 5 ms steady state (verifier: 14.2, 6.0, 5.3, 4.7 ms over four fresh RomFiles; 0.01 ms warm) | vanilla, one machine | re-ran |
| SprTilemap wrap-risk bytes, sprite $51 offset $FA | reproduced | vanilla and Grand Poo World 2 | re-ran |
| `deriveOverworldAreas` | 22-31 ms | vanilla, reviewer only | no |
| `readLevelMusicUsage` | 17-40 ms | reviewer only | no |
| `readMusicCatalog('level')` | 13-16 ms | reviewer only | no |
| `cropWindow` | 2.4 ms | reviewer only | no |
| Level catalog built twice | about 15 ms each | vanilla, reviewer only | no |

## Refuted or downgraded

- Large-OBJ disagreement (reviewer Medium) is Low: the code matches the claim, but no vanilla or corpus frame-0 draw reaches it, so it is latent and hack-only. The engine ships, and #586 plans to retire it, so the right fix may be deletion.
- SpriteTileLoader duplication (reviewer Medium) is Low: it is maintainability only, and the "31 `& 0x1ff` sites" count is 12.
- The reviewer's summary says "3 Medium" but lists two; the verifier found no Medium.
- 40-3's claim that the palette row is chosen by area number rather than by `ObjectTileset` stayed Plausible; the verifier did not re-derive it from bank_00.
- The `Buffer.from` "wrong copy semantics" wording is a stretch; at most a nit, folded into Patterns.

## Still open from earlier reviews

- 13-patterns R3 / 12-rom-claims: `readActsLikeTable` still returns an empty map.
- 03-loaders D2 / design-review-2026-11-13 D2: SpriteTileLoader and the table engine now have a shipping importer (`map-sprites.ts:119,470`).
- 13-patterns :179: the `0x1ff` literal count needs rechecking (12 in SpriteTileLoader, 41 across src/rom per the verifier).
- 04-gates / 13-patterns P1: per-request `RomFile` copies defeat `cachedByVersion` (`MarioGraphics.ts:140`, `YoshiWings.ts:117`).
- 05-model-overworld:153: `deriveOverworldAreas` runs three times per overworld load.

## Not covered

PaletteAnimationDetect (947 lines), OverworldEntrances, SubmapFlagGate, SmwLevelNames body, L3Smash, CgramOracle, LevelScreenTables, PSwitchButtonArt, SwitchArt, SwitchBlockTiles, PSwitchRules, LevelTree, OverworldEvents, OverworldAnimation. Overworld palette claims were not checked against a Mesen capture. The engine path in 40-1 was read, not run. YoshiWings seed behavior was read only.
