# Dead and redundant code (cross-directory lens)

The reviewer ran knip (three views of src/rom, src/project and theia/extension/src: everything counted, production only, Theia only), jscpd (8 lines, 70 tokens), madge (import cycles) and a TypeScript language-service scan for unread fields and unvaried parameters. The verifier re-checked the findings by grep and code reading and did not re-run knip or jscpd. I spot-checked the cited lines at e6b19d1d (cmd02.ts, SmwRomData.ts, EditStack.ts, cursor.ts, OverworldLoader.ts, serialize.ts, the five `bigTileParts` copies, SaveStore.ts) and they match. Evidence limits: one machine, static analysis only, nothing run in the app. knip cannot see a symbol that only a Playwright `.cjs` file loads by path (the reviewer grepped those). No High or Medium finding survived: nothing here changes runtime behavior.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 23-1 | Low | Confirmed | src/rom/GfxLoader.ts, Map16.ts:576, MarioTileDispatch.ts:211, BlockBehaviorLoader.ts:46, OverworldLoader.ts:161-166, PaletteLoader.ts:105-115, objectHandlers/cursor.ts:420 | About 45 exports have no caller in src, test, theia, tools or the Playwright specs (about 250 lines by the reviewer's AST count): `loadMap16Tile`, `marioStopsOnTile`, `getGfxBinDir`, `loadGfxFileBin`, `readBlockBehaviorTable`, `stepDiag`, the legacy aliases and others. The verifier confirmed each name appears only in its own file. | Delete them together. Dedupe against the open list before filing. | #1346 |
| 23-2 | Low | Confirmed | src/rom/EditStack.ts:37-101 | `emptyDocument`, `parseDocument`, `serializeDocument`, `opsForLevel`, `toLayers` (53 lines) have no caller. Only the `EditOp` type is used, by the reference extension. | Delete the five functions; keep the type until the reference tree goes. | #1346 |
| 23-3 | Low | Confirmed | src/rom/model/SmwRomData.ts:5 | The whole 11-line file is unused. It was already named in `docs/architecture/design-review-2026-10-17.md:178` and is still here. | Delete the file. | none |
| 23-4 | Low | Confirmed | src/rom/model/sprites/MovementBehavior.ts:18,48 | The `MovementBehavior` class and `BehaviorSimContext` (54 lines) are dead; the file's own doc says #418 deletes them. Only types from the file are imported. | Do #418. | #418 |
| 23-5 | Low | Confirmed | src/rom/scroll/cmd02.ts:60,173-175 | `negI16` is never called; `void negI16` only silences the unused warning. | Delete both (about 5 lines). | none |
| 23-6 | Low | Confirmed | src/rom/scroll/*.ts imports of `wrap16`/`wrap8` from src/rom/scrollSim.ts | Real import cycle: 10 scroll files (cameraMarioX, cmd01, cmd02, cmd03, cmd08, cmd09, cmd0b, cmd0c, cmd0e, parallaxCore) import wrap functions back from scrollSim, which imports them. It works because function declarations hoist. No failure shown. | Move `wrap8`, `wrap16`, `asI16`, `negI16` to a leaf `src/rom/scroll/wrap.ts`; removes the cycle and the copies in 23-7. | none |
| 23-7 | Low | Confirmed | src/rom/scroll/cmd03.ts:60,63; cmd08.ts:78,81; parallaxCore.ts:114,117 | `asI16` and `negI16` are re-declared with identical one-line bodies in each file. | Same leaf module as 23-6. | none |
| 23-8 | Low | Confirmed | src/rom/model/sprites/appearances/MontyMoleAppearance.ts:34, RipVanFishAppearance.ts:77 | `bigTileParts` is identical for its first 18 lines in these two (jscpd: 30 lines). Thwomp, Chainsaw and Rope have the same name with different signatures, so one helper is not a pure move. | Extract one parameterized helper next to `CORNER_OFFSET`/`SUB_DX`/`SUB_DY` (also copied); about 60 lines removed if all five fit. | none |
| 23-9 | Low | Confirmed | src/rom/LevelParser.ts:316-330 vs 395-415 | The Layer 1 and Layer 2 object-stream loops are the same apart from the extended-object branch. (The reviewer's claim that their start position differs was wrong: both start at `HEADER_SIZE`.) | A shared `iterObjectTriples` iterator; about 15 lines. | none |
| 23-10 | Low | Confirmed | src/rom/model/sprites/SpriteCollision.ts, src/rom/render/BufferRenderTarget.ts | Only tests import these two files (87 and 79 lines). `SpriteCollision` is kept on purpose (documented in `src/rom/model/sprites/CLAUDE.md:128-134`); `BufferRenderTarget` is already on the #1346 list. | Move both to `test/suite/support/` if they are oracles, as the repo convention says. | #1346 |
| 23-11 | Low | Confirmed | src/rom/objectHandlers/cursor.ts:132,202,616 | `Cursor.bookmarkRow` is written and never read. The verifier found no bug: the ROM routines (bank_0D.asm:1635-1650) save and restore a pointer, and every TS caller only moves the row after the restore. Not traced: whether `advanceCol` wraps rows. | Delete the field, or trace the wrap case first. | none |
| 23-12 | Low | Confirmed | src/project/SaveStore.ts:95,132,218,263 | `migrateLegacy` does one `existsSync` on every save-slot call for a one-time `game.srm` migration. The cost is trivial. | Remove with the migration once a date is set. | none |

## Patterns

- Dead export tiers (reviewer's knip counts, one machine): dead everywhere about 45 symbols and 250 lines; production code only tests call 74 symbols and about 1,010 lines; only the reference VS Code extension calls 22 symbols and about 410 lines (goes with #1100). 164 exports (93 values, 71 types) are never used outside their own file, including about 45 Theia `*Command` objects; dropping `export` removes no lines. Test-only inverse functions (`applyBps`, `decodeIps`, `compareCgram`) are deliberate oracles but ship in the production bundle: moving them to `test/suite/support/` is the pattern. The verifier did not re-run these counts.
- Helper copies: `asI16` x3 and `negI16` x4 (23-7); `bigTileParts` x5 (23-8); `sameBytes` x3 (GfxArena.ts:597, emulator-driver.ts:113, emulator-widget.tsx:40); `readWord` x3 with different signatures; `hex` re-declared in LineGuided.ts:129, SubmapFlagGate.ts:520 and LevelLoader.ts:82 while `src/rom/hex.ts` has 29 users; 33 inline `.toString(16).toUpperCase().padStart(...)` calls that `hex`, `hex2` and `hex4` already cover. A shared `hex` use and one leaf `wrap.ts` would be the cheapest wins.
- Smaller clones: `SmwRom.getLevelL1Pointer`/`getLevelL2Pointer` (about 10 lines, one `readPtr3`); the two result tails in `theia/extension/src/node/map-sprites.ts:788-801` and `841-854`; platform part builders in several appearance files; paired handlers in `extendedHandlers.ts` and `standardHandlers.ts`. About 4 to 6 clones of 10 to 14 lines each.
- Parameters no caller varies (reviewer's call-graph scan): `resolveDispatch(bank)` 22 calls, `encodeBps(metadata)` 13 calls (so metadata encoding is never exercised with data), `loadLevelState(rng)` 65 calls, `levelSeed(over)` 41 calls, `checkWritableCompression(fast)` 5 calls, `renameWithRetry(attempts)` 4 calls. Verifier skipped these as style. Test seams that production never varies are deliberate; keep them.
- Fields written, never read: `Cursor.bookmarkRow`, `LevelObject.highCoord`, `ActiveLevelPalette.fgVariantIndex` and `spritePaletteIndex`, `SpriteModel.oamBase`, `PassResult.uploads`, `TileCollision.slopeTable` (read only by tests; the ROM read per tileset build is small, so cost is negligible per the verifier), `CreditsGfxFile.byteLength`. The `snapshots/` folder created in every new project is documented (`docs/architecture/project-format.md:62,72`), so it is intentional.
- Leftover scaffolding comments: two stale `TODO: migrate to src/rom/model/tiles/` in `ObjectExpander.ts:52,100` (the module exists); the `OW_BG_TILE_WIDTH` deprecation text at `OverworldLoader.ts:165` names the wrong replacement; `serializeTileBehavior` (`serialize.ts:404`) is kept only for one test; `@theia/workspace` in `theia/extension/package.json:11` has no import (Plausible: Theia may need it loaded).
- Duplication totals (jscpd, one machine): production 90,345 lines scanned, 18 clones, 235 duplicated lines (0.26 percent), TSX files zero; tests 141,719 lines, 143 clones, 2,030 duplicated lines (1.43 percent), of which 1,910 are in `test/suite/unit`. Biggest test clones: `drawL2Range`/`drawL3Range` (51 lines) and the four Chuck appearance tests (34). Fixture helpers in `test/suite/unit/fixtures/` would take them.

## Measurements

| What | Number | Evidence scope | Verifier re-ran? |
|---|---|---|---|
| Dead-everywhere lines | about 250 | knip, one machine | No (names grepped, all confirmed) |
| Test-only production API | 74 symbols, about 1,010 lines | knip, one machine | No (spot checks agree) |
| Reference-extension-only API | 22 symbols, about 410 lines | knip, one machine | No |
| Production duplication | 0.26 percent (235 lines) | jscpd 8 lines/70 tokens | No |
| Test duplication | 1.43 percent (2,030 lines) | jscpd | No |
| Real import cycles | 13 of 32 (type-only ones skipped) | madge, one machine | Scroll cycle confirmed by reading imports |

## Refuted or downgraded

- SmwRomData, MovementBehavior, EditStack dead code rated Medium: facts confirmed, but 11 to 54 lines with no cost, and #418 and #1346 already track them. Low.
- SpriteCollision.ts and BufferRenderTarget.ts "scaffolding" (Medium): SpriteCollision is documented as deliberately kept; BufferRenderTarget is already in #1346. Low.
- `Cursor.bookmarkRow` possible missing restore (Medium): no bug shown; the field is simply dead. Low.
- scrollSim cycle (Medium): real but works by function hoisting; tidy-up only. Low.
- `asI16`/`negI16` and `bigTileParts` duplication (Medium): duplication, not defects; `bigTileParts` is only identical in two of five. Low.
- Object-stream loops (Medium): the claim that they start differently is wrong; both start at `HEADER_SIZE`. Low.
- `snapshots/` "promise of a missing feature": documented as intentional in project-format.md. Dropped to a note.
- `TileCollision.slopeTable` "wasted work per level load": the field is test-read and the table read is small once per tileset build. Negligible.

## Still open from earlier reviews

- SmwRomData "reachable from nothing": `docs/architecture/design-review-2026-10-17.md:178`, still present.
- #418: delete `MovementBehavior`, still open.
- #1346: dead core exports and `BufferRenderTarget`, open; this report mostly repeats it.
- #1100: remove the reference tree; clears the 22 reference-only symbols.

## Not covered

- Unreachable switch cases and `default:` branches (needs per-union analysis).
- Per-field checks of the 502 other never-read property hits (mostly dynamic access and JSON noise), and the DTO fields on the Theia wire.
- Playwright `.cjs` specs and `tools/` were used as consumers, not read.
- `src/providers` and `src/webview` were treated only as consumers.
- Short repeated patterns under 8 lines in the Theia TSX files.
