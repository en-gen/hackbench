# Second bug hunt: loaders (src/rom)

The reviewer read in full addressing.ts, RomFile.ts, SmwRom.ts, L2Loader.ts, L3Loader.ts, GfxLoader.ts, GfxArena.ts, GfxTable.ts, Map16.ts, PaletteLoader.ts, AnimationLoader.ts and LevelParser.ts (about 6,600 lines), plus callers in LcRle1.ts, BytePattern.ts, bytes.ts and GfxLayer.ts. Node probes ran 21 loader entry points headerless and with a 512-byte copier header on the vanilla ROM and three hacks, and swept 512 level slots on all 7 corpus ROMs. The verifier checked every claimed bug by reading the code and did not re-run the probes. Evidence limits: one machine, 7 corpus ROMs, node probes only, nothing run in the app. I opened the cited code at e6b19d1d and the lines match. No High or Medium finding survived; there were none to begin with.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 68-1 | Low | Confirmed | src/rom/AnimationLoader.ts:685 | `getAnimatedChars` adds four chars per slot, but the berry split slot holds two tiles at char $80 and two at $90, so $82, $83, $92, $93 are reported animated. Probe on 7 ROMs x 15 tilesets: the extra set is exactly those four chars. Visible only in the reference tree (`TilesetCompareProvider.ts:157`); the shipping UI is unchanged. | Loop over `slot.tiles.length`, as `switchesForChars` and `getSwitchedChars` already do. | none |
| 68-2 | Low | Confirmed | src/rom/RomFile.ts:93 | `readAtFileOffset` with offset -4 on a headered ROM gives `actualOffset` 508, passes the `< 0` test and returns copier-header bytes; a NaN offset returns an empty buffer, not null. No corpus caller triggers it (traced by arithmetic, not run). Latent: scans that step back from a hit (`Map16.ts:485`) could hit it near the cart start. | Bounds-test the cart-relative offset before adding the header, and reject NaN. | none |
| 68-3 | Low | Plausible | src/rom/SmwRom.ts:552 | `buildLevelExitGraph` skips a real map silently when its raw data is under 6 bytes, or when parsing throws (:554-560), so `unreadableMaps` does not name it. Verifier: narrower than reported, since the skip needs a map with exactly 5 bytes left, and the catch branch was not shown reachable. | Push to `unreadableMaps` in both branches when `realMapSet.has(levelIdx)`. | none |
| 68-4 | Low | Plausible | src/rom/GfxArena.ts:454 | `planRegions` and `layoutArena` (:513) assume streams abut or are disjoint. A hack pointing one file inside another's stream makes overlapping regions, and the later write overwrites the earlier stream. No corpus ROM does this; verifier did not trace `layoutArena`. | Refuse when sorted regions overlap (`prev.start + prev.capacity <= next.start`). | none |

## Patterns

- Sibling disagreement: in AnimationLoader.ts, `getAnimatedChars` uses the fixed `TILES_PER_TRANSFER` while `switchesForChars` and `getSwitchedChars` use `slot.tiles.length` (68-1). One helper for "chars covered by a slot" would remove the third copy.
- Bounds checks differ by entry point: `checkTile` (GfxTable.ts:137) tests `Number.isInteger(index)`, but `tile()` (GfxTable.ts:116-125) does not, so `tile(file, 1.5)` returns a shifted garbage tile instead of null (nit, two lines to fix).
- Fixed read windows: `readAt(addr, 0x2000)` in L2Loader.ts:210 and :307, L3Loader.ts:820, GfxLoader.ts:403, and 0x2000/0x4000 in AnimationLoader.ts:437 and :456 refuse a stream in the last bytes of the ROM. Six sites; a read-up-to-end helper would remove the class (earlier finding 03-2).
- Minor hazards, no corpus ROM fires them: only the first JSL of `UPLOAD_GFX_DISPATCH` is checked to reach the stock routine (GfxLoader.ts:540-547, :585-589); `getCharPixels` (GfxLoader.ts:720) does not clamp sheets to 128 tiles, though every corpus file already decodes to 128 except files 47 to 49 (64 tiles, not VRAM slots).
- Doc nit: L2Loader.ts:16 says the threshold is `$CE8FE`; the constant at :41 and SMWDisX bank_05.asm:44 agree on a 16-bit `$E8FE`, so the comment has an extra digit.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| `getAnimatedChars` minus chars covered by `slot.tiles` | exactly {82, 83, 92, 93} | 7 ROMs x 15 tilesets, node probe; not re-run by verifier |
| Header frame: 21 loader entry points, headerless vs 512-byte header | SHA-1 identical on all 4 ROMs | vanilla plus 3 hacks, node probe; not re-run |
| Whole-stack sweep, 512 slots | 0 exceptions | 7 corpus ROMs, node probe; not re-run |

## Refuted or downgraded

- Reviewer N3 (silent skip of a real map in the last 5 bytes): verifier downgraded to Low/nit; it fires only for a map with exactly 5 bytes left, and the throwing branch is unproven.
- Reviewer H1 (overlapping regions): verifier kept it as an unproven hazard, Low.
- Reviewer N4 (`tile()` non-integer index) was a nit and is folded into Patterns, not listed.
- Reviewer found no High or Medium. Verifier refuted nothing outright.

## Still open from earlier reviews

- 02-4: `parseLevelScreenExits` steps 3 bytes per object (LevelParser.ts:524); only tests call it.
- 02-3: `getSpriteStreamLength` can return past the end (LevelParser.ts:578).
- 03 B7: `$81` on tilesets 1 and 3 gives $D0 in the old path and $C0 in `l3LoadTimeY` (L3Loader.ts:335 vs :353).
- 03-5 / B3: `encodeChecked` (GfxTable.ts:220) uses the default back-reference order; safe only because the write gate refuses little-endian ROMs.
- 03-2 / B1: fixed `readAt` windows refuse a stream in the last bytes of the ROM (see Patterns).
- 03 P: GfxArena.ts:418 copies the ROM tail per file, 50 times.
- 23: `GfxTable.planGfxSave` is dead code; the live path (`foldGfxRun`, `checkTile`) is safe.

## Not covered

GfxDecompressor.ts, LcLz2.ts internals, ObjectExpander and the object handlers. No run against a ROM mutated through `rom.buffer`. SMWDisX citations were checked only for bank_05.asm:20-74, :4383-4447 and :7096-7175. The verifier did not widen beyond the cited lines and did not re-run the probes.
