# Type design and public API surface

The reviewer scanned every exported name in `src/rom`, `src/project` and `theia/extension/src/common` with the TypeScript compiler API (1,947 functions and methods, 2,041 exports, 5,328 resolved multi-argument calls), then read the hits by hand. The verifier re-read the cited code, the installed Theia 1.75 message encoder and the issue list. I reopened the code for B1, B2, B3, B5 and P1 at e6b19d1d and the line numbers hold. Evidence limits: static reading only, no tests or builds run, nothing run in the app, one machine. The "no wrong-order call site" result rests on two name heuristics plus manual reads, not on compiling branded types. `src/rom/model/**` interiors and the sprite appearances were counted by script, not read.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 30-1 | Medium | Confirmed | `theia/extension/src/node/map-block-contents.ts:110,175-178,190-197` with `src/rom/BlockContents.ts:415-423` | Block contents are looked up by the raw grid tile id, but `resolveBlockContents` is gated on the acts-like Map16 number ($111-$12D). `TileFactory.ts:347` does the acts-like lookup; this file has none. On a hack ROM, a custom tile that acts like a stock item block shows no indicator, and a stock id repointed elsewhere draws a false one. Vanilla is unaffected (acts-like equals id). Traced in code, not run. | Map each id through the acts-like table (`ActsLikeLoader`) before `place()` and `inRange()`. A branded type for the two numbers would catch it at compile time. | #643 (likely the same family) |
| 30-2 | Low | Confirmed | `theia/extension/src/common/project-protocol.ts:56-67` vs `src/rom/MapTree.ts:85,222,320,347` | `MapNodeDto` lacks `l1Aliases`, so the field is sent on the wire but the frontend type cannot see it, and no browser file mentions it. The "editing this edits N other maps" warning promised at `MapTree.ts:77-84` cannot be written. `MapTreeDto` (`project-protocol.ts:96`) is declared and used nowhere. | Derive the DTO from the core type with `import type` (erased at build, and this file already does it for `EditEvent`), so drift is a compile error. Same for `RomIdentityDto`, `HackMetadataDto`, `EditStackDto`. | none |
| 30-3 | Low | Confirmed | `src/rom/LevelParser.ts:376-396` (`parseL2Objects`) | The doc says Layer 2 data has no header and objects start at byte 0. The code starts at `HEADER_SIZE` (5) and its own inline comment says the opposite. `_screens` is unused; the only caller is `L2Loader.ts:314`. | Fix the doc comment and drop `_screens`. | none |
| 30-4 | Low | Confirmed | `theia/extension/src/common/music-protocol.ts:220-239` | `trackSpc` and `sfxSpc` return `number[] | null` for a 64 KB+ SPC file, with a comment saying it must because it crosses JSON-RPC. Installed `@theia/core` uses msgpackr (`moreTypes: true`), and `emulator-protocol.ts` already ships `Uint8Array`. The comment is stale. The cost is modest: msgpack packs small ints at 1 byte each, and it is per play click, not hot. | Return `Uint8Array` and fix the comment. | none |
| 30-5 | Low | Plausible | `theia/extension/src/common/project-protocol.ts`, `gfx-protocol.ts`, `map16-protocol.ts` (rgba, planes, arts, phases as base64 strings) | Images travel as base64 strings: about 33% more bytes plus an encode on the node side and `atob` plus copy in the browser, per screen and per sprite. Nobody measured the impact. | Measure one map open first; if it matters, send `Uint8Array` (msgpack carries it as bin). | none |
| 30-6 | Low | Confirmed (as a hazard) | `src/rom/RomFile.ts:84-90,173`; `src/rom/GfxArena.ts:15-29` | Three offset frames share the type `number` and the words "file offset": `readAtFileOffset` is header-stripped, `fileOffsetOf` and `Patch.offset` are buffer-absolute. No wrong call was found by the reviewer or the verifier. Live proof of the hazard: `objectHandlers/interpret.ts:216` subtracts the header by hand to convert back. Only `GfxArena` has a planted-defect test. | Brand the frames (`SnesAddr`, `CartOffset`, `BufferOffset`) and add `RomFile.cartOffsetOf` and `headerSize`. | none |
| 30-7 | Low | Confirmed | `src/rom/Mode7Gfx.ts:154`, `MusicData.ts:79-80`, `OverworldAreas.ts:134-145`, `LevelTableGate.ts:324` (verifier opened these four; others cited by reviewer not all opened) | LoROM math is re-done inline instead of calling `loromToOffset`/`loromFromOffset`. At least 14 modules also rebuild `const at = (snes) => loromToOffset(snes, rom.romSize)`. These hard-wire LoROM and ignore `mapMode`. | One `RomFile.cartOffsetOf` replaces them. | none |
| 30-8 | Low | Plausible | `theia/extension/src/common/project-protocol.ts:307-380` (`MapSpriteDto`) and 16 sibling types | A design opinion, not a bug. `MapSpriteDto` has 13 optional fields whose presence depends on `status`, so invalid combinations type-check. Same family: `MapNode`, `CatalogEntry`, `LevelObject`, `Map16CharSheetDto`, `OverworldDto`, `setQuadrantField(field, value)`. | Discriminated unions on `status` and `available`; shared `Located<T>` and `Unavailable` result wrappers (the not-located branch is repeated about 17 times). | none |

## Patterns

- **Frame confusion by name.** `at: number` appears 79 times, `addr` 66, `offset` 35, `romAddr` 21, `snesAddr` 18, in the same code, and `at` means a SNES address in some files and a cart offset in others. A branded-type pass (30-6) would also fix 30-1. Size: type-only change, tens of signatures at the `RomFile` boundary; risk removed is a silent write over other bytes.
- **Inline LoROM arithmetic.** About 9 inline sites plus 14 copies of the same lambda (30-7). One `RomFile.cartOffsetOf` removes them; `RomFile.ts` also repeats the same 3-line hirom/lorom branch 4 times (`:98-103,108-113,173-177,185-190`) that could route through `fileOffsetOf`. Estimated 60 to 100 lines removed.
- **Wide positional signatures.** 80 functions take 3 or more plain `number` parameters (32 exported); 23 have more than 6 parameters. Worst: `buildL2` 12, `makeCursor` 11, `buildL3Verdict` 10, `expandObject` 10, `expandMap`/`expandMapOwned` 9 (their defaults are followed by required parameters, so the defaults never apply). Options objects for `makeCursor`, `expandObject` and `expandMap*` first. `ObjectExpander.ts:152-186` also builds the identical 11-argument cursor twice (one `makeCursor` call would do).
- **Row/column order.** `cursor.ts` uses col-then-row (`makeCursor`, `stepDiag`) but `bufferCell(row, col, ...)`; both call sites are correct today.
- **Same word, different thing.** `levelId`, `levelNum`, `levelIndex`, `mapIndex`, `mapId`, `slot` are six names for a slot index (the glossary says a level is not a slot). `screens` (10 params), `screenCount` (14) and `levelLength` (1) for one idea; orientation as `isVertical` (115), `vertical` (22), `orientation` (49). `PaletteVariantDto` is declared twice with different shapes (`gfx-protocol.ts:53`, `palette-protocol.ts:40`). `GfxColorDto` and `PaletteColorDto` are the same shape.
- **Dead exports (lower bounds).** 43 exports have zero references anywhere, 301 are used only inside their own file, 336 only by tests. Examples: `EditStack.ts` helpers, `getGfxBinDir`, `loadGfxFileBin`, `stepDiag`, `MapTreeDto`. The reference-only edit system (`EditStack.ts`, `PatchLayer.ts`, `LevelEdits.ts`) shares nothing with the shipping `WorkingRom` plus `OpsStore`; only `Patch` is imported by shipping code.
- **Misleading names (fold-in Lows).** `ExportPatchResult.opCount` is a changed-byte count. `loadLevelPalette(rom)` returns the stock default palette. `SmwRom.getLevelName(index)` without `entrances` re-derives the whole overworld entrance index for one name (all real callers pass it; make it required). `expandMapOwned` mutates `sink.unverified`. `FileOffsetRange.end` is exclusive but undocumented.
- **Wire protocol is serializable as declared.** No `Map`, `Set`, `bigint`, `Date` or class instance in `common/`; `undefined` survives the round trip (`encodeUndefinedAsNil: false`).

## Measurements

| What | Number | Scope |
| --- | --- | --- |
| Functions and methods scanned | 1,947 | compiler API scan, one machine, not re-run by verifier |
| Functions with 3+ plain `number` params | 80 (32 exported); 4+: 18; over 6 params: 23 | same |
| Functions over 150 lines / over 100 | 13 / 29 | same; 5 of the 13 longest are reference-only code |
| Cyclomatic complexity over 30 / over 20 | 21 / 47 | same |
| Exports: no outside-file reference / no reference at all / test-only | 301 / 43 / 336 | word-based scan, undercounts dead code |
| Resolved multi-argument calls checked for wrong order | 5,328, zero genuine mixes | two name heuristics plus manual reads |

The verifier re-ran none of these numbers; it settled claims by reading code, the installed encoder and the issue list.

## Refuted or downgraded

- Reviewer summary "Medium 9": the verifier says only 30-1 is a user-visible defect (hack ROMs only) and rates the rest Low.
- B1 severity: verifier said "Medium to Low" because only hack ROMs are affected; kept Medium here since it is a real defect, noted for the lead.
- B4 (`loromFromOffset` vs `snesFromLoromOffset` disagree): overstated. Both document their contract (null past bank $7D versus a deliberate $FE/$FF mapping). Folded into 30-7.
- B5 (`Map16.ts:231` prints a file offset as SNES): code is as described but only reachable above bank $7D, never on real SMW ROMs. Nit; folded into names.
- P1 cost: comment is wrong (kept as Low 30-4), but the cost is modest and per click.
- P2 base64: real overhead, never measured; downgraded to Low, Plausible.
- A1 offset frames: a hazard, not a defect; the reviewer's Medium became Low.
- S1 invalid states: one design opinion, not 20 findings; Low.
- Style items A3 to A6, P3 to P5, S2 to S5, R1 to R3: skipped as findings, folded into Patterns.

## Still open from earlier reviews

- D1: reference-only model code (`SpriteFactory`, `TileFactory`, `MapBuilder`, `editorStore`) is still compiled into `src/rom`.
- D2: the old sprite table engine (`SpriteTileLoader`) is still present.
- D5: `interpRunner` with 11 parameters; not re-measured. `makeCursor` and `expandObject` are the same smell.
- D8: the `preview` layer scope has no producer and is still declared (`PatchLayer.ts:38-46`).
- Section 10 of the 2026-11-13 review: `ExportPatch.ts:21-28` `diffPatches` still runs for BPS too, only to count bytes.

## Not covered

- Interiors of `src/rom/model/**` and `sprites/appearances/**` (script counts only).
- Theia browser-side DTO consumers (only grepped for `l1Aliases`, `MapNodeDto` and `' in '` checks).
- No test, build or branded-type compile pass was run.
- Whether msgpackr decodes `bin` into a shared pooled `Buffer` (aliasing across messages) was not checked for the save-file calls.
