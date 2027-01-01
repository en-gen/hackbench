# src/rom/model: unread files (sprite appearances, tile behaviors, palette, chars)

The reviewer read line by line the 52 files (3,403 lines) of src/rom/model that earlier waves had not covered, and traced which model files the shipping app loads using an esbuild import closure over theia/extension/src. The verifier then reopened the cited lines, grepped callers and searched issues. Evidence scope: one checkout (e6b19d1d), vanilla ROM, one machine, nothing run in the app. ROM-semantic claims in comments were not checked against SMWDisX. Result: no High or Medium finding survived; the one Medium was downgraded to Low. Only 18 of 107 model .ts files are loaded by the shipping app; nearly all real defects found are in the unshipped reference tree.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 72-1 | Low | Confirmed | src/rom/model/chars/behaviors/PSwitchAlternateBehavior.ts:25 | `getPixels()` reads `editorStore.pSwitchActive`, but nothing in the backend ever sets it, so the alt branch is dead. The cost is dead alt-frame arrays and the only reason the backend loads `stores/editorStore.ts` (292 lines) and `@vue/reactivity`. No wrong output today (grep of theia/extension/src and src/rom, one checkout). | Inject an `isActive: () => boolean` into `PSwitchAlternateBehavior` (backend passes `() => false`) so editorStore leaves the backend import closure. | #261 |
| 72-2 | Low | Confirmed | src/rom/model/sprites/appearances/SpikeTopAppearance.ts:16 | `ANIM_TICKS = 8` toggles the frame every 8 sprite ticks, but one tick is already 8 game frames (src/rom/timing.ts:29), so Spike Top animates 8 times too slowly (64 frames). The unit test pins the wrong value. Reference tree only. | Toggle `frame ^= 1` every tick and update `test/suite/unit/model/SpikeTopAppearance.test.ts`. | none |
| 72-3 | Low | Confirmed (latent) | src/rom/model/palette/PaletteFactory.ts:60-77 | `collectPaletteAnimFrames` fills a holey `new Array(frameCount)` and filters with `frames.some(f => !f)`, which skips holes. A cell missing a middle frame survives and yields `undefined` colors. Vanilla has full coverage (one cell, 8 of 8 frames), so latent for hacks. It feeds the live tool tools/scripts/capture_gate.ts. | Use a dense fill or check the filled count with a loop. | none |
| 72-4 | Low | Confirmed (nit) | src/rom/model/tiles/behaviors/KeyCoinBalloonKoopaBlockBehavior.ts:44 | `cycleColumn(...)!` is a non-null assertion. The ids are literals that `cycleColumn` accepts, so it cannot fail as written; the real point is hardcoded vanilla ids and cycle. Same in StarOneUpVineBlockBehavior.ts:40. Reference tree. | Note only; goes with the tree. | #567 |
| 72-5 | Low | Plausible (not a bug) | src/rom/model/sprites/appearances/MagikoopaAppearance.ts:202-206 | `render` throws RangeError on a missing frame, and `misc1602ForTimer` throws on an out-of-range timer. Intentional per its comment; only a malformed rehydrate payload reaches it. | Note only. | none |

## Patterns

- Shipping reach: only 18 of 107 model .ts files load in the shipping app. 89 files (about 11,650 of 14,900 model lines) plus 3 docs files (tiles/COLLISION.md 407, model/CLAUDE.md 201, sprites/CLAUDE.md 200) go with the reference tree (#1100). Two things block a clean delete: tools/scripts/capture_gate.ts imports `collectPaletteAnimFrames` (keep that function in a tool-side file), and 89 test files (about 19,800 lines, counted by import edge) import non-shipping model files, some of which also guard shipping code.
- The large-OBJ corner ladder `[0x01,0x00,0x11,0x10]` is written out in 9 appearance files (BallAndChain, Chuck, DryBones, HammerBroPlatform, Magikoopa, SpikeTop, SuperKoopa, Thwomp, VolcanoLotus) while src/rom/SpriteTileLoader.ts:743-756 already has `CORNER_OFFSETS` / `cornerOffsetsFor` unexported. 22 files redeclare `OBJ_BASE = 0x400` (28 sites repo-wide). Only worth fixing if the tree stays: export and import the loader helpers.
- Seven appearance classes are empty subclasses of `StaticSpriteAppearance` (Koopa, Blurp, JumpingFish, JumpingPiranha, HopFlame, SwimJumpFish, plus CheepCheep and CarrotTopLift with one unread field), about 140 lines. `AppearanceFactory.buildSpriteAppearance` is a 16-way `if` ladder (AppearanceFactory.ts:51-70); a `Set<number>` of static ids would replace 8 files. Same ladder shape in serialize.ts and rehydrate.ts.
- The "peek from behind" overlay is copied four times (InvisibleBlockReveal, KeyCoinBalloonKoopa, StarOneUpVine, VineSource): `OVERLAY_OFFSETS` and the cursor-hover test. One `hoverAlpha(cell)` / `drawQuadOverlay` module covers all four.
- `HammerBroAppearance.tickAnimation` tracks `prevBit5` and toggles on each edge, which equals `flipped = bit5 === 1`; the state and branch are redundant.
- Test-only or scaffolding: `MovementBehavior` (abstract, zero subclasses), `SpriteCollision`, `solidityFromL1` (no production caller), `Sprite.engineAppearance` (labeled SCAFFOLDING, deletes with the toolbar toggle, still used in tests, #586). All are tied to #418.
- Possible redesign (only with 72-1): the chars phase machinery (`tickAnimation`, `AnimatedPixelsBehavior`) could become a `frames[phase]` lookup, collapsing `chars/` (7 files, about 170 lines) into CharFactory. `Color`/`ColorBehavior`/Static/Cycling (5 files, 79 lines) reduce to the one tool function. `DynSpritePalette.ts` (124 lines, 7 helpers) is used only by MagikoopaAppearance and tests.
- Per-call allocations in the reference viewer: `Tile.render` builds a 4-tuple array per call (tiles/Tile.ts:43-48); `VineSourceBehavior.renderOverlay` builds 4 objects per call; `PaletteOrBehavior.selectQuad` allocates even when unchanged and installs per-instance closures. Hoist or return early. Not measured.
- Rule non-conformance (reference tree only, no user-visible effect): hardcoded tile ids, palettes and hit rects with ASM cites instead of ROM reads in Sumo Brother, Keyhole, Pitchin and Charging Chuck, Volcano Lotus, Ball and Chain, WoodSpike, DryBones and the Chuck variants. Thwimp, SpikeTop and Magikoopa read `SpriteTileTables` and show the pattern. `MAGIKOOPA_PALS` hardcodes `addr 0x03b902`, `entryCount`, `cgramStart` (DynSpritePalette.ts:43-50). KeyCoin/StarOneUpVine hardcode OBJ char numbers where the shipped map view derives them from the ROM.
- Stale comments after the 7.5 to 8 frame fix: HammerBroAppearance.ts:15-18, WoodSpikeAppearance.ts:30, RopeMechanismAppearance.ts:49,165, chars/CharBehavior.ts:6. KoopaAppearance.ts lists $11 and $13 though the factory routes only `<= $07` and `$0F` there.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Model .ts files loaded by shipping app | 18 of 107 | esbuild closure, `--packages=external`, one checkout |
| Uncovered files the shipping app loads | 4 of 52 (83 lines) | same |
| Model lines deletable with the tree | about 11,650 of 14,900 | import closure; verifier did not re-run |
| Tests importing non-shipping model files | 89 files, about 19,800 lines | import edge only |

The verifier did not re-run the closure; it confirmed the code and callers by reading.

## Refuted or downgraded

- 72-1 was Medium: downgraded to Low. The dead branch is confirmed, but there is no wrong output today and the "any caller flips it for every client" case is hypothetical. It folds into #261.
- 72-4 was a failure scenario ("any change to hardcoded ids would throw"): the ids are literals `cycleColumn` accepts, so it needs a source edit, not a data change; reduced to a hardcoding nit.
- 72-5: author states the throw is intentional; not a bug, not re-traced.
- Path corrections: the report cited model/timing.ts and model/tiles/behaviors/BlockContents.ts; the real files are src/rom/timing.ts and src/rom/BlockContents.ts.

## Still open from earlier reviews

- 28-2 (map16-decode reaches @vue/reactivity via CharFactory and PSwitchAlternateBehavior): refined by 72-1.
- 23-3 (SmwRomData.ts unused, 12 lines).
- 23-5 (appearance duplication): real count is 9 files plus one existing definition.
- model/CLAUDE.md and sprites/CLAUDE.md still describe SmwMap and SpriteFactory as live (401 lines of context cost); not in earlier reviews as far as found.

## Not covered

- Files earlier waves covered (SpriteFactory, serialize, rehydrate, SmwMap, engine, descriptors) were not re-read; their counts come from the import closure only.
- Which of the 89 test files also guard shipping code was not decided; the real delete list needs a per-file pass.
- ROM-semantic claims in comments (ASM cites, DATA tables) were not checked against SMWDisX.
