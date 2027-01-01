# Map model and overworld

Reviewed `src/rom/model/**`, `src/rom/MapTree.ts`, `src/rom/OverworldLoader.ts`, `src/rom/OverworldEntrances.ts` and the node files `map-screen`, `map-details`, `map-block-contents`, `map-collision` and `overworld-decode` in `theia/extension/src/node/`, at develop e6b19d1d. Method: line-by-line reads, importer greps, and esbuild-bundled Node probes that timed `buildMapTree` and the screen draw. An adversarial verifier re-ran the `buildMapTree` probe and traced the code for the rest. Evidence limits: vanilla ROM only, one machine, steady-state timings after JIT, no hack ROM timed, nothing run in the app, color math checked against PPU knowledge and not against a capture. Reference-only code (the VS Code extension's class model, `serialize`, `rehydrate`, `SpriteFactory`) was skimmed.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 05-1 | Medium | Confirmed | `theia/extension/src/node/project-server.ts:243`, `:305`; `src/rom/MapTree.ts` | `buildMapTree` is never cached and runs on every explorer load and again on every map-group save. Probe, vanilla, one machine: first call 241 ms, then 62 to 81 ms with a fresh `SmwRom` each call, 41 to 46 ms when one `SmwRom` is reused. The cost is per-ROM facts recomputed each time: the 65816 filing check (17 ms), the overworld area fingerprints (16 ms), the byte scans (12 ms). It is not per frame, so the verifier cut it from High. | Cache the tree per working-copy bytes in `project-server` (a `WeakMap`, like `L1ModelCache`); then a second open of the explorer is free. Also stop the per-call `RomFile` (05-2). | #1134 (covers the area fingerprint part) |
| 05-2 | Low | Confirmed | `theia/extension/src/node/map-screen.ts:579`, `:602`; `map-block-contents.ts:289`; `map-collision.ts:78`, `:160`; `map-sprites.ts:1366`, `:1547`; `src/project/WorkingRomRegistry.ts:61-68` | Seven sites plus `smwRomOf` copy the whole working ROM per request. Every copy is a new `RomFile`, so every `cachedByVersion` cache in the core misses (the filing check in 05-1, the same root as earlier L9). Only `map-screen.ts:579` passes the project's data banks. The copy is on purpose (the `romFileOf` comment: `WorkingRom.bytes()` returns the live cached array), so dropping it needs care. | Add one `romFor(bytes, banks)` helper cached per bytes. The lower-risk route, from `src/rom/sprites/interp/Machine.ts:36-38`, is a content-keyed cache instead of identity. Test it before removing any copy. | none (L9 in the 11-13 review) |
| 05-3 | Low | Plausible | `theia/extension/src/node/map-screen.ts:127`, `:302`, `:351-352` | Each screen allocates six full RGBA planes up front (2.65 MB for a horizontal screen) and returns most as null; on screen $105 only 0 to 2 of 6 draw. Reviewer measured 8 to 14 ms and 1.18 MB of JSON per screen on $105, and 61 to 79 ms on $0F7 (vanilla, one machine, not re-run by the verifier). The allocation lines match the code. | Allocate a plane on its first opaque write; precompute the four quadrant routes per Map16 tile once per model. The indexed format in #1069 removes the RGBA planes. | #1069 |
| 05-4 | Low | Plausible | `src/rom/LevelCatalog.ts:133-134`; `src/rom/SmwRom.ts:158`, `:359`; `src/rom/RomFile.ts:108-131` | `isLevelStreamTerminated` reads a 0x20000-byte window through a detached copy for each distinct pointer, then `buildLevelExitGraph` copies and parses the same streams again. Reviewer figures: about 236 pointers, about 30 MB of memcpy per tree, 20% of profiled time. The code matches; the verifier did not re-measure. | Add a read-only `RomFile.view(offset, max)` for parsers that never write, and parse each distinct pointer once for both users. | none |
| 05-5 | Low | Confirmed | `src/rom/model/ColorMath.ts:3-4` | Color math assumes CGWSEL is $02 and never reads it. CGADSUB and the screen designations are read and gated per ROM; a hack that sets CGWSEL differently draws stock math as fact with no note. A documented design limit, not a regression. | Read CGWSEL at its store with the same opcode gate; pass `math: null` and an unverified note when it is not $02. | none |
| 05-6 | Low | Confirmed | `src/rom/sprites/appearances/LineBrownPlatAppearance.ts:88`; `src/rom/model/serialize.ts:111-116` | Reference-only. `serialize` copies five behavior fields and drops `lineGuide`, so after a round trip the render path falls back to `'reverse'` while the hit box uses the serialized direction. No test serializes a line platform. | Render from `this.direction`, or serialize `lineGuide`. Moot if the reference tree is deleted (#1100). | #1100 |
| 05-7 | Low | Confirmed | `theia/extension/src/node/map-collision.ts:120-127` | A probe can run twice for one map and state: request A (state 1), B (state 2), A again deletes A's in-flight entry and the old probe's cancel test is true again. Verifier traced it. Wasted work only; results agree. | Give each compute a generation number and cancel on a generation mismatch, not on key equality. | none |
| 05-8 | Low | Confirmed | `theia/extension/src/node/overworld-decode.ts:44`; `src/rom/SpecialMaps.ts:125`, `:133` | The Overworld view picks its refusal with `notes.find(n => n.startsWith('Title'))`. The matched note ends "It is still listed among the unassigned maps", which is explorer text shown as the reason the overworld cannot be drawn. Cosmetic. | Return a per-role reason field from `findSpecialMaps` and word the overworld refusal in `overworld-decode.ts`. | none |
| 05-9 | Low | Plausible | `theia/extension/src/node/map-block-contents.ts:132-143`, `:263-266` | Block item art is cached per item kind (no position in the key) but drawn with the first block's position as touch input. Whether any vanilla spawn output depends on position is untraced. | A synthetic test that draws one kind at two positions; key by the inputs the run read if it differs. | none |
| 05-10 | Low | Confirmed | `src/rom/OverworldLoader.ts:117`, `:398-410`, `:454-495` | Vanilla fallbacks (`?? 0xeb`, `?? i`, `?? paletteIndex * 56`) against the rule "never fall back to the vanilla value". Mostly reference-only; in the shipping path `loadAreaPalette` leaves black cells when a block read fails, behind a stock-code gate. The verifier did not trace the `loadAreaPalette` claim. | Return a refusal from `loadAreaPalette` on a null read. | none |
| 05-11 | Low | Confirmed | `theia/extension/src/node/map-screen.ts:564-568` | `useBanks` drops the models but keeps `arts`, `modes` and `entrances`. Latent: the only reader of data banks today is `interpretedDraw.ts:47`, so nothing is stale now. | Key all five maps by one per-(bytes, banks) record, or document the invariant beside `useBanks`. | #766 (related) |

## Patterns

- **Whole-ROM copy per request.** Seven read sites plus `smwRomOf` copy the ROM (0.5 MB vanilla, up to 4 MB hacks per the reviewer) and rebuild a `RomFile`, defeating the core's `cachedByVersion` caches. One `romFor(bytes, banks)` helper would replace eight sites and make 05-1 and 05-2 one fix. The verifier warns the copy is deliberate (live cached array), so the helper needs a test first.
- **Three per-bytes reply caches with three policies** (FIFO caching failures, FIFO caching `unavailable`, LRU caching ok only). One shared cache class would remove the disagreement. Not sized by the reviewer.
- **Refusal text parsed back into meaning.** `RefusedCells.ts:39-58` and `:89` recover address, byte and opcode from English sentences. A structured refusal alongside the sentence removes the silent fallback to the generic tooltip on a rewording. Style item, not verified.
- **Two hand-kept ladders** in `serialize.ts:131-253` (17 `instanceof` arms) and `rehydrate.ts:233-319`; 05-6 is the drift. A `{ kind, is, toDesc, fromDesc }` registry would make them one table. Moot if the reference tree goes (#1100).
- **`SpriteFactory` has 49 sprite-id comparisons** against its folder's own rule in `src/rom/model/CLAUDE.md`. A table keyed by sprite id would replace the ladder. Reference only.
- **Id-list formatting written three times** in `MapTree.ts` (`:266`, `:371-374`, `:381-386`). One `listIds` helper.
- **Layer 2 image stored twice** (`L2Model.ts:248`: `grid` and `plane`); `drawL2Planes` walks the 13x overdrawing `grid` (earlier L7). Drawing from `plane` and dropping `grid` for images removes both.
- **Two rendering architectures in `src/rom/model`.** The shipped app uses `L1Model`, `L2Model`, `L3Model`, `ScreenPlanes`, `RenderPass`, `ColorMath`, `MapGutter`, `RefusedCells`, `UnverifiedModes`; `MapBuilder`, `SpriteFactory`, `serialize`, `rehydrate`, `MapPayload`, `SmwMap`, the L2/L3 factories and layers, and the `chars/ palette/ sprites/ stores/ tiles/` trees are imported only by the reference extension and tests (reviewer's importer grep). Freeze or delete with #1100; do not version the payload.
- **Dead or reference-only exports.** `SmwRomData.ts` has no importer; `OW_SUBMAP_COUNT`, `OW_BG_TILE_WIDTH`, `isL3MaskedCol` have no users; the reference half of `OverworldLoader.ts` is used only by `OverworldViewerProvider.ts` and tests. Splitting it out makes the shipping half readable. Small cleanups: a stale "wait that's not right" comment at `OverworldLoader.ts:97-99`, "48 bytes" against `OW_PALETTE_BLOCK_BYTES = 56`, a duplicate `anim` computation at `L1Model.ts:189` and `:197`, identity `row.map` copies in `serialize`/`rehydrate`.
- **Small per-call costs** (reviewer, unverified): `drawL3Planes` rebuilds per-model facts per screen (`map-screen.ts:288-301`); `withPaletteOr` copies the 512-entry table when the mask is 0 (`L2Model.ts:67`); `mapDetails` copies the whole ROM to read one header byte (`project-server.ts:119`); the Overworld view recomputes the decode per request (`overworld-decode.ts:66-100`).
- **Glossary misuse** (`docs/glossary.md`): "entrance" used for launch tiles in `OverworldEntrances.ts` and `MapTreeCounts.entrances`; "area" for submap in `OverworldLoader.ts` and `overworld-decode.ts`; "level" for slot in `MapBuilder`, `MapPayload` and `SmwRom.ts:536-583`; "filler" against D69 at `OverworldEntrances.ts:370-371`, `:611-612`; "sub-areas" in `MapTree.ts:61`, `:137`.

## Measurements

| What | Number | Evidence scope | Re-run by verifier |
| --- | --- | --- | --- |
| `buildMapTree` first call | 206 ms (reviewer), 241 ms (verifier) | vanilla, one machine, cold JIT | yes |
| `buildMapTree` later calls, fresh `SmwRom` | 60 to 64 ms (reviewer), 62 to 81 ms (verifier) | vanilla, one machine | yes |
| `buildMapTree` with one shared `SmwRom` | about 46 ms (reviewer), 41 to 46 ms (verifier) | vanilla, one machine | yes |
| Share of tree time: filing check 25%, SHA-256 fingerprints 25%, memcpy 20%, byte scans 17% | 20-call profile, 1,362 ms total | vanilla, one machine | no |
| Screen draw on $105 | 8 to 14 ms, 1.18 MB JSON | vanilla, one machine | no |
| Screen draw on $0F7 | 61 to 79 ms | vanilla, one machine | no |
| Plane allocation per horizontal screen | 2.65 MB | arithmetic from `map-screen.ts:127` | no (allocation lines checked) |

## Refuted or downgraded

- P1 "High": downgraded to Medium. The cost is real and reproduced, but it runs on explorer load and group save, not per frame.
- P3 (filing check repeated per `RomFile`): folded into 05-1 and 05-2. Same root as earlier L9, not a separate finding.
- PT1 framing ("nothing on the read path writes, so drop the copy"): shrunk to Low. The copy is documented on purpose in `romFileOf`, and the frozen-`RomFile` fix is untested. The reviewer also cited the wrong path for `WorkingRomRegistry.ts` (it is in `src/project/`).
- P2 and P4 figures: kept as Plausible. The code matches; the 30 MB, 20% and 1.18 MB numbers were not re-measured.
- B5 (`useBanks`): downgraded to a nit. Latent only, nothing stale today.
- B1 path: corrected to `src/rom/sprites/appearances/LineBrownPlatAppearance.ts`.
- P5 to P9, PT2 to PT5, S1 to S6, R2, R4: skipped by the verifier as style or duplication; folded into Patterns above, not rated.

## Still open from earlier reviews

- L6: per-pixel allocation in `composeScreen`/`top`, `ColorMath.ts:81-125`, `:192-226`.
- L7: vertical image Layer 2 drawn 13 times per screen, `map-screen.ts:129-136`, `:216` (root is the doubled storage above).
- L9: new `RomFile` per map and flags and per request, `map-screen.ts:578-580` (05-1, 05-2).
- L10: switch-palace flags in the whole model key, FIFO 8, `map-screen.ts:573`, `:592`.
- L11: Layer 1 renders each cell from scratch, `map-screen.ts:185-194`.
- D1: two rendering architectures in `src/rom/model` (#1100).
- 11-05: a data-banks edit does not drop block-contents or collision replies (#766), `map-block-contents.ts:281-302`, `map-collision.ts:102-111`.
- 11-05: three per-bytes reply caches with three policies.
- 11-13 B8: `lastByPath` never evicts, `map-collision.ts:56`.
- 11-05: "entrance" has four shapes, and "level" is used for slots in `SmwRom`.

## Not covered

- Skimmed only: `SpriteFactory.ts` (first 260 lines), `L2Factory`, `L2Layer`, `L3Factory`, `L3Layer`, `SmwMap`, `OverlayContext`, `SurfacePath`, `RenderTarget`, and the `chars/ palette/ sprites/ stores/ tiles/` subtrees (all reference-only).
- Not read: `OverworldAreas.ts`, `OverworldL1.ts`, `OverworldL2.ts`, `ScreenExitFiling.ts` beyond its cache line, `LevelCatalog.ts` beyond `:109-146`, `YoshiWings.ts`; they appear only as measured costs.
- No hack ROM timed; no capture comparison for color math; nothing run in the app.
