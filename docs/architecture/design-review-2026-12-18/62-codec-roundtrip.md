# Round-trip fuzzing of every encoder and decoder (src/rom, src/project)

The reviewer fuzzed the codec pairs in `src/rom` and `src/project` with seeded random inputs and hand-built edge cases. The pairs were LC_LZ2, BPS, IPS, tile bitplanes, BGR555, LoROM addressing, Map16 words, the GFX save planner, OpsStore, EditStack and aliases. The reviewer also read the LC_LZ2 decoder against its format comment. A verifier then re-ran three of the probes and read the code for the rest. Evidence limits: develop e6b19d1d, one machine (Windows, Node 26), no full test suite run, nothing run in the app. The ROM corpus was absent, so every ROM-backed claim rests on synthetic carts and buffers. Case counts show what ran, not coverage. Nothing failed a core round trip. All nine surviving findings are Low, and none is High or Medium, so none needed the High/Medium code check; I still re-checked the cited lines and corrected several.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 62-1 | Low | Confirmed | `src/rom/GraphicsDecoder.ts:111` | `setTilePixel` writes the planes before the short one, then throws when the buffer ends inside the tile (15-byte 2bpp buffer: byte 14 changes, then it throws; verifier reproduced). The only caller, `GfxTable.setPixel`, bounds tiles by `floor(length / bytesPerTile)` first, so it is unreachable today. | Compute all plane offsets first and check the largest is in range, then write. | none |
| 62-2 | Low | Plausible | `src/rom/RomFile.ts:94`, `:104` | `readAtFileOffset` and `readAt` guard only `offset + length > buffer.length`. A negative length reaches `slice(offset, offset + length)`, where a negative end counts from the end; the reviewer saw `readAt(0x8000, -1)` return 524,287 bytes (synthetic 512 KB ROM; the verifier did not run it). No known caller passes a negative length. | Return null unless `length >= 0` (also rejects NaN). | none |
| 62-3 | Low | Plausible | `src/rom/RomFile.ts:179-190`, `src/rom/PaletteOp.ts:81-87` | `writeAt` checks only the first byte's address, `Buffer.copy` clips the rest, and `version` still bumps (3 bytes at the last ROM byte: 1 written, no error). `applyOp` drops the high byte of a word op on the last byte. No real palette sits there. | Check `offset + bytes.length <= buffer.length` in `writeAt`, and `offset + 1 < out.length` for word ops. | #1102 (related) |
| 62-4 | Low | Confirmed | `src/rom/addressing.ts:81` | `loromFromOffset` returns null for banks above $7D, so file offsets 0x3F0000 and up on a 4 MB ROM have no inverse, while `loromToOffset(0xFE8000, 0x400000)` reaches 0x3F0000 (verifier probe). The doc line "null past the 4MB ceiling" is 64 KB off. The only crash path is the `!` at `src/rom/GfxArena.ts:625`, hit only if an arena sat in that range. | Map file banks $7E/$7F to $FE/$FF (WRAM banks $7E/$7F must stay refused), or fix the comment and refuse earlier where `placed` is built. | none |
| 62-5 | Low | Confirmed | `src/rom/addressing.ts:56-62`, `src/rom/PaletteOp.ts:50` | `loromToOffset` masks addresses wider than 24 bits instead of refusing: `$1018000` aliases `$018000` (32,768), 2^32 + 0x8000 gives 0, 0x8000 + 1.5 gives 1 (verifier probe, 512 KB). `parseHexAddr` accepts any digit count. Only a hand-edited op file reaches it. | Return null unless the address is an integer in 0..0xFFFFFF; cap `parseHexAddr` at 6 digits. | none |
| 62-6 | Low | Confirmed | `src/rom/Bps.ts:60`, `:149-150` | A varint that overflows to Infinity makes `number()` return NaN; `cursor.i += NaN` skips the truncation check, so a crafted patch with target size 0 and valid CRCs returns `ok: true` with an empty target (verifier probe). Needs a crafted file; honest patches are unaffected. Also `header >> 2` wraps over 2^31. | Throw `BpsRefusal` when a varint passes `MAX_SAFE_INTEGER`; use `Math.floor(header / 4)` and `header % 4`. | none |
| 62-7 | Low | Plausible | `src/project/OpsStore.ts:46-51`, `:162`, `:242` | Layer files are named with `padStart(4)` and ordered by the default string `.sort()`, so `10000.json` sorts before `1001.json`. After 10,002 appends the reviewer saw layers out of order (synthetic, one machine). The verifier read the logic but did not run it, and calls 10,000 layers unrealistic. | `padStart(8, '0')`, or sort on the parsed number; refuse to append past the width. | #225 (sibling defect) |
| 62-8 | Low | Confirmed | `src/project/OpsStore.ts:108-113` | Word-op layers load with only an `Array.isArray` check; `id` and `label` are cast, and elements are not checked. `{"ops":[1,null,"x"]}` loads, then fails later with a `TypeError` from `parseHexAddr` instead of a refusal (downstream failure not re-run by the verifier). A leading UTF-8 BOM also fails as "not valid JSON". The gfx path has `isGfxCharEdit`; the word path has no twin. | Add `isOp` (string `address`, `old`, `new`, optional integer `mask`), check `id` and `label` are strings, strip a leading BOM. | none |
| 62-9 | Low | Plausible | `src/rom/Ips.ts:31`, `:85` | `decodeIps` can expand a 16 MiB RLE-record patch into up to 16,777,216 `Patch` objects (estimated 0.5 to 1 GB; not run by reviewer or verifier). Reachable only by importing a huge or hostile patch. | Return run records (`offset`, bytes or fill) or apply into a buffer in pass 2. | none |

## Patterns

- Bounds checks cover the first byte only: `RomFile.writeAt` (62-3), `PaletteOp.applyOp` (62-3) and the `readAt` pair (62-2) all test the start address, not the whole span. One shared `checkSpan(offset, length, size)` helper would cover all four sites, about 10 lines removed.
- Check-then-write order: `setTilePixel` (62-1) writes inside the loop that checks. Compute then write is the safe shape, and `planGfxSave` already does it.
- Address handling has several grammars: `parseHexAddr` (`$` or bare, no `0x`) and `parseHexId` (`$`, `0x` or bare); `hex`, `formatAddr` and `aliasKey` print negatives and NaN as `0000-1` and `NAN` (`formatAddr(-1)` is `$0000-1`). None is reachable from current callers. One shared `parseHex` with a safe-integer and width check would remove the drift (62-5).
- Load-side validation is uneven in `OpsStore`: the gfx path validates elements, the word path does not (62-8).
- Doc note 62-D1: the `src/rom/LcLz2.ts:14` comment says `111CC LLL`; the code is `111 CCC LL` (three command bits, two length bits, per `(H & 3) << 8` and `(H >> 2) & 7`). The verifier did not re-check this one.
- Doc note: `decodePalette` ignores an odd trailing byte and throws a bare `RangeError` when `count` exceeds the data.

## Measurements

Counts are cases run by the reviewer (seeded LCG, one machine, synthetic data) unless marked. The verifier did not re-run the fuzz probes; the "0 failures" numbers are the reviewer's.

| What | Number | Re-run by verifier |
| --- | --- | --- |
| LC_LZ2 `encode` then `decompress`, random plus size edges | 20,000 cases, 0 failures | no |
| LC_LZ2 template identity and edit | 20,000 identity, 5,000 edits, 0 failures | no |
| LC_LZ2 `decompress` on garbage | 10,000 inputs times 2 byte orders: 12,951 deliberate refusals, 0 other throws, 0 hangs (140 ms) | no |
| BPS encode/apply round trip | 20,000 cases plus size and run edges, 0 failures | no |
| BPS `applyBps` garbage | 20,000 patches, 0 wrongly accepted, 0 throws | no |
| IPS encode/decode | 20,000 sets, 0 mismatches | no |
| Tile bitplanes (2, 3, 4 bpp) | 20,000 tiles per depth, 0 failures | no |
| BGR555 to RGBA, Map16 subtile word | all 32,768 and all 65,536 words, 0 bad | no |
| LoROM round trip | about 1.5 M offsets, 0 mismatches inside the served range | partly (62-4 asymmetry) |
| GFX save planner | 400 synthetic carts: 268 saved, 132 correct overflow refusals, 0 failures | no |
| OpsStore, EditStack, aliases | 300, 5,000, 2,000 cases, 0 failures | no |
| 4 MB ROM offsets with no inverse | 9,362 of 702,172 sampled | no |
| `setTilePixel` on 15-byte buffer | throws, byte 14 = 128 | yes |
| BPS NaN-metadata patch | `ok: true`, empty target | yes |
| Addressing aliases | 0x3F0000 null forward, 4,128,768 backward; 32,768, 0, 1 | yes |

## Refuted or downgraded

- 62-1 caller impact: the reviewer said a refused edit could still be saved because `f.dirty` stays false while `f.bytes` changed. The verifier showed `GfxTable.checkTile` bounds tiles by `floor(length / bytesPerTile)`, so the throw is unreachable from `GfxTable`. Downgraded to a latent defect (the verifier called it a nit); I kept it as Low because the partial write is real.
- 62-7 realism: the verifier read the code and agrees on the logic but judges 10,000 layers unrealistic (not measured), and notes #225 covers a sibling defect.
- 62-3: the verifier found no caller that reaches the last ROM byte, so it stays a contract gap, not a live bug.

## Still open from earlier reviews

- 03-5: back-reference byte order assumed big-endian in `reproduces` and the encoder; harmless until a little-endian ROM is writable (rediscovered).
- 13-2: SRAM banks $70-$7D map to ROM offsets on ROMs over 3.5 MB (`loromToOffset(0x700000, 0x400000)` is 0x380000, rediscovered).
- 43-3: a size ending in 512 counts as headered, including a bare 512-byte file (rediscovered).

## Not covered

- ROM-backed round trips (vanilla and hack GFX files re-encoded against real streams and pointer tables): the corpus was absent.
- ROMs over 4 MB (ExLoROM) for addressing, and the HiROM path beyond reading code.
- `SpcBuilder`, `MusicData`, `AnimationLoader.serializeAnimationData`, `PaletteAnimationLoader.serializePaletteAnimData`, `SaveStore`, the `Project.ts` manifest round trip (lens 44), `RecentProjects`, `DataBanksConfig`.
- Theia-side codecs such as `palette-color-format.ts`; none exists in `src/rom` or `src/project`.
- IPS at full 16 MiB expansion (memory), and BPS at 16 MiB source with 16 MiB target beyond one run-length case.
- The verifier's issue search hit TLS timeouts on some queries, so "none" in the Issue column means none found.
