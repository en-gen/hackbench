# Sprites outside src/rom/sprites/interp (engine, descriptors, metadata, reference model)

The reviewer covered 57 files, about 9,150 lines: the four sprite files the shipping app loads (`src/rom/sprites/ShellSprites.ts`, `src/rom/model/sprites/SpriteMetadata.ts`, `src/rom/model/sprites/generic/SpriteDrawDescriptor.ts`, `src/rom/model/sprites/generic/SpriteDrawEngine.ts`) and 53 files only the reference extension and tests load. The reviewer found the loaded set with an import-closure script, then read and grepped. The verifier re-read every cited line, re-ran `wc -l`, and grepped call sites and issues. I re-opened the cited code at e6b19d1d; this area has no High or Medium item left, so line numbers below are checked for the kept rows. Evidence limits: read and grep only, nothing was run in the app, no test was run, the 41 appearance files and `SpriteFactory.ts` were not read line by line, and the 256 display names were not checked against the disassembly. Paths in the reviewer's file omit `model/`; the real paths are `src/rom/model/sprites/...`.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 42-1 | Low | Confirmed | `theia/extension/src/node/map-sprites.ts:469` | About 2,260 shipping lines (engine 1,409 plus descriptors 854, line counts +1 per file) run only under test. `engineDrawer` is called only from `test/suite/unit/MapSpritesInterp.test.ts:732,902`. The one live production use is the `EnginePart` type. Evidence: grep, one checkout. | Retire the engine and descriptors as planned, and move `EnginePart` to a small file. | #586 |
| 42-2 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawEngine.ts:353,378` | Operand reads skip the opcode gate the ROM rules require (recipe step 2). `readRefByte` (one byte) and `resolveOperand` (2 or 3 bytes) never check the opcode in front. Only `immediate`, `readTileOverrides`, `resolveRestingEntry`, the nudge instruction and the JSR/JMP hops are gated, so the descriptor header claim "a rewritten handler is refused" holds for about 5 of about 20 operand reads. No user impact: the path is test-only. Becomes Medium if `engineDrawer` is revived. | Fix only if the engine is kept: give `CodeRef` operand variants an `opcode` field and refuse on mismatch. Otherwise #586 makes it moot. | #586 |
| 42-3 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawEngine.ts:330` | `resolveHandlerBase` falls back to `d.vanillaMainHandler` when the pointer table cannot be read. The ROM rules say never fall back to the vanilla value. A truncated ROM reaches it. Test-only. | Return null and fail with `romReadFailed`; give fixtures an explicit base. | none |
| 42-4 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawEngine.ts:1369` | `renderSpriteFrame` uses `resolveAnim(...) ?? d.anim` (vanilla shift and mask), while `drawSpriteParts` at `:1191` fails on the same null. The only visible effect is a wrong attribute frame for `$4E`. Test-only. | Fail the same way in both paths. | none |
| 42-5 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawEngine.ts:367` | `readShiftCount` returns 0 for a zero-length `LSR A` run, used as `frame >> 0`. A handler whose `LSR A` run became `NOP`s reads as "no shift". Documented for `TileNudge.bitSelect`, not for `shiftedTable.shift` or `spriteCounter.shiftAt` (`:416`, `:489`), where 0 is a silently wrong index. Test-only. | Refuse a zero-length run where 0 is not a valid shift. | none |
| 42-6 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawEngine.ts:1290` | `drawSpriteParts` stamps `identity.status: 'vanilla'` and the vanilla pointers without reading the cart. The only real caller (`engineDrawer`) runs `resolveIdentity` first and returns on `custom`, so this is a latent API trap, not a live bug. The reviewer's `map-block-contents.ts:253` example is a different path (coin parts to a hand-made drawer) and does not count. | Return `identity: undefined` unless the caller passes one. | none |
| 42-7 | Low | Confirmed | `src/rom/sprites/interp/Neighbours.ts:19` | `isSlotSprite` hardcodes the shell id ranges that `ShellSprites.ts` reads from the loader. `placeNeighbours` (`SpriteRunner.ts:590-596`) already calls `shellLoad` for each neighbour and skips refusals, so the two only differ in which ids are included, and only on a hacked ROM whose compare operands moved. No vanilla effect. `$DE` and `$E0` are excluded on purpose (scope choice). | Derive the lower bound from `shellLoad`, or note the scope in the comment. | none |
| 42-8 | Low | Confirmed | `src/rom/model/sprites/generic/SpriteDrawDescriptor.ts:504` | The main sprite pointer table address `0x0185cc` is defined three times: here, `src/rom/dispatch/SpritePointerTables.ts:19` (header says "lifted unchanged"), and `src/rom/SpritePriorityLoader.ts:16`. The INIT base `0x01817d` (`:491`) exists only in the descriptor file. No drift today. | Keep `SpritePointerTables.ts`, add INIT there, import everywhere. | none |
| 42-9 | Low | Confirmed | `src/rom/sprites/ShellSprites.ts:51` | `shellLoad` reads all nine loader sites and copies the bytes on every call, then discards them. Called per sprite run (`SpriteRunner.ts:841`) and per neighbour (`:590`). Evidence: read only, no timing. | Read once per ROM in a per-ROM context. Same as 01-cpu-sprites finding 25. | none |
| 42-10 | Low | Confirmed | `src/rom/model/sprites/SpriteMetadata.ts:13` | `SCROLL_COMMANDS` is an exported mutable array. The loop covers ids `$E7` to `$FF` (25) over 15 names; I confirmed ids past the array get an explicit "undefined, past the end of the table" name (`:36` onward), so the verifier's worry is settled. The citation line `4583 + cmd` is computed, not read. The header comment (`:9-12`) says every name has a "(vanilla)" suffix, which is true only of the scroll commands. | Make it `as const`; fix the comment. | none |

## Patterns

- Same ROM facts defined more than once: main pointer table address 3 times (42-8); `ROM_FRAMES_PER_TICK` 5 ways (`SpriteDrawEngine.ts:120`, `RipVanFishAppearance.ts:155`, `MagikoopaAppearance.ts:11`, `MontyMoleAppearance.ts:102`, `webview/mapEditor/main.ts:2040`), all aliases of `SPRITE_ANIM_FRAME_STRIDE`; opcode constants (`OPCODE_*` at `SpriteDrawEngine.ts:73-87`, `OP_CMP_IMM` in `FiveEeries.ts:49` and `ThreePlatforms.ts:33`, raw `0xc9`, `0xa9`, `0x20` in `ShellSprites.ts:25-33`). One import of `timing.ts` and one shared opcodes file would end these; cosmetic, all reference or test code.
- Helper copies already tracked elsewhere: private `readWord` (`SpriteDrawEngine.ts:253`, third copy, 23-dead-code) and `toSigned8` (`:431`, fifth sign-extend helper, 13-patterns).
- A named `readInsn(rom, ref, base, expectedOpcodes)` helper returning `{at, bytes} | EngineFailure` would replace the hand-repeated "resolve ref, read N bytes, check opcode, build failure" in `readTileOverrides`, `routineAtJsr`, `applyTileNudges`, `readTailCall`, `resolveRestingEntry`. The reviewer estimates about 60 lines removed and 42-2 fixed in one place. Worth doing only if the engine survives #586.
- Dead engine surface, test-only: `renderRepresentativeFrame`, `renderSpriteFrame`, `animPeriodFrames`, `unionExtents`, the `readDrawRoutine` export, and descriptor kinds no production descriptor uses (`ByteSource.table`, `Misc157CSource.const`, `AttrOverride.const`, `ExtraByteSource.const`). `routine` is documentation only for 11 of 12 descriptors. `SpriteMetadata` fields `spawns` and `isGenerator` are read only by reference-tree code and tests; keep `source` (citation gate for #985).
- Hardcoded ROM facts that are deliberate and documented (not defects): `SHARED_DRAW_ROUTINES` `$9CF3/$9D67/$9F0D`, `SPRITE_OAM_FIRST_Y`, `NUDGE_DISPLACEMENT`, per-descriptor vanilla handlers and `mainOff` offsets. One exception worth a look: the absolute `0x018343` `YoshiPal` operand in `SpriteDrawDescriptor.ts` is not anchored to the resolved handler and has no opcode check.
- `ShellSprites.ts` conforms to the ROM rules: gates opcode and displacement for every site and refuses above `$C9`. The `FIRST_SPECIAL = 0xc9` hardcode is a labeled assumption, not a defect (reviewer's own conclusion). The special-world remap is not read, and the header says so.
- Not-shipping files (53 files, 6,405 lines): `SpriteFactory.ts` 939, 41 `appearances/*` 4,385, `generic/EngineSpriteAppearance.ts` 335, `generic/SpriteHandlerProvenance.ts` 112, object-model plumbing about 430, `MovementBehavior` plus `SpriteCollision` 193. Sole copies if all went (reviewer's grep, not verified): `thwompReactRangeDy` (`SpriteFactory.ts:907`), the Hammer Bro platform pairing (`:131`), the Thwomp proximity face swap, the Rip Van Fish idle/awake swap, the Monty Mole `renderAboveL1` ghost, and `SuperKoopaBehavior.dropsFeather`. These are product ideas, not ROM facts. About 45 tests pin the hand-ported tables.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Area size | 57 files, about 9,150 lines | Reviewer's closure script; verifier re-ran `wc -l` and matched (reviewer adds 1 per file) |
| Shipping-loaded files | 4 files, 2,745 lines | Import closure, one checkout |
| Loaded but test-only (engine plus descriptors) | about 2,260 lines | Grep for call sites, `engineDrawer` has only test callers |
| Not loaded | 53 files, 6,405 lines | Import closure; 41 appearance file count re-run by verifier |
| `shellLoad` site reads per call | 9 | Read only, no timing |

## Refuted or downgraded

- Reviewer Medium, `drawSpriteParts` stamps `'vanilla'` (42-6): the only caller pre-checks identity; the cited `map-block-contents.ts:253` is a different path. Downgraded to Low.
- Reviewer Medium, `isSlotSprite` re-hardcodes shell ranges (42-7): `placeNeighbours` already filters by `shellLoad` refusals; only the inclusion set can differ, only on a hacked ROM. Downgraded to Low.
- Reviewer Medium, three pointer table definitions (42-8): confirmed but no drift and one copy is test-only code. Downgraded to Low.
- Reviewer Medium R1, missing opcode gates (42-2): confirmed, but unreachable from the app. Downgraded to Low (Medium if the engine is revived).
- Reviewer Low 4, `FIRST_SPECIAL` hardcode: not a defect; the reviewer says "leave as is". Dropped.
- Reviewer R3, `resolveIdentity` vouches by pointer equality only: plausible, not re-traced by the verifier. Folded here, not listed as a finding.
- Reviewer Low items on opcode constants, `readWord`, `toSigned8`, `readInsn`: Plausible, cosmetic, folded into Patterns.

## Still open from earlier reviews

- D2 (2026-11-13): the old table engine is plumbed through the shipping path but only a test calls it. Still true; in this area the engine and descriptors are 2,263 lines (#586 tracks retirement).
- D1: the reference model path (53 files) is still present.
- D5: the 11-parameter drawer is still present.
- 01-cpu-sprites finding 25: `shellLoad` re-reads nine sites per call (42-9).
- 13-patterns line 112 (five sign-extend helpers), 23-dead-code line 61 (`readWord` three times), 23-dead-code `bigTileParts` five times and appearance copy-paste P-1: all still present.

## Not covered

- The 41 appearance files and `SpriteFactory.ts` were not read line by line; the "sole copy" claims rest on grep.
- The 256 display names in `SpriteMetadata.ts` were not verified against the disassembly (only citation form is test-enforced).
- The verifier did not diff `ShellSprites.ts` against `bank_02.asm`; the reviewer reports the logic matches `bank_02.asm:5285-5365` and `5440-5475`.
- The closure script ignores type-only imports and runtime-built `import()` strings (none seen).
- No test or app run; call sites were found by grep, not coverage.
