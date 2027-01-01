# Measurement: what things actually cost

The reviewer timed the backend functions behind the map, palette, gfx, map16, overworld and music servers, plus the browser-side `composeScreen`. They used esbuild bundles run in plain Node (v26), CPU profiles at 200 us sampling, and patched-bundle experiments (E1 to E5) that left the repo untouched. Each number is a median of 5 fresh runs. The evidence is limited to one machine (shared with other review agents, so noise up to 2x), the vanilla ROM only, Node halves only (no RPC, no Theia, no browser paint or decode), and nothing run in the app. The verifier read the cited code and did not re-run any timing. I re-opened the cited code for every High and Medium item at e6b19d1d and the lines below are correct there.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 20-1 | High | Confirmed (code path); Plausible (percentages) | src/rom/sprites/interp/SpriteDispatch.ts:192, :318; src/rom/sprites/interp/SpriteRunner.ts:838 | `mapSprites` costs 0.4 to 0.9 s of synchronous backend time per map open (vanilla, one machine). About 21% of it is `resolveTables` calling `notWordTableJump`, 256 emulated runs recomputed for every sprite (363 times on map 0x105). `initTableOf` (:260) is cached in a `RunCache`; this one is not. Already noted as L3 in design-review-2026-11-13.md, so not new. | Wrap `notWordTableJump` in the existing `RunCache` (E1: sprite stage 26 to 50% faster on 5 maps). Better: compute the dispatch verdict once per ROM per `compute()`. | none |
| 20-2 | High | Confirmed (code); Plausible (cost figure) | theia/extension/src/node/map-screen.ts:547, theia/extension/src/node/map-sprites.ts:1302, theia/extension/src/node/map-block-contents.ts:272 | The model, sprite and block-contents caches are WeakMaps keyed on the bytes array, and `WorkingRom` hands out a new array per change. One 2-byte palette edit costs 5 ms to apply but about 0.9 s to re-open one map (map 0x105, vanilla, one machine), and again for every other open map. Verifier rated this High as design debt, not new (design-review-2026-11-13.md verdict 1). | Key the expensive read-only derivations (exit graph, level catalog, dispatch verdict, sprite run results) on the bytes they actually read, as `RunCache` does, or on a coarse level-data fingerprint. | none |
| 20-3 | Medium | Confirmed (code); Plausible (that E2 is safe) | theia/extension/src/node/map-screen.ts:109 to 150 (`drawPlanes`) | On vertical maps with an image Layer 2 (map 0xF7), `drawPlanes` draws 13 wrapped copies of the same pixel rows and overwrites 12 of them: 75 ms per screen, about 2 s for the 26 screens (vanilla, one machine). Verifier lowered this from High to Medium: one map type, stays on the backend. Already noted as L7 in the 2026-11-13 design review. | Start the row loop at `rows - ceil(period / 16)` (E2: 1637 to 247 ms on 0xF7, reply hashes identical on all 488 vanilla maps). Add a synthetic test first: an undefined cell in a later row keeps the earlier row's pixels (`if (!cell) continue`), so the output could change on a hack. | none |
| 20-4 | Medium | Plausible | src/rom/model/ColorMath.ts:192 (`composeScreen`) | Runs on the UI thread at 24 to 31 ms per 256x432 screen on each toggle or hover change (13 to 16 ms with color math off); a 20-screen map repainted in full is about 0.5 s (Node numbers, no layout or paint). Per-pixel array allocations are the avoidable part. | Use scalar accumulators and direct stores (E3: about 30% less, 80 of 80 outputs byte-identical on 8 vanilla maps); move compositing off the UI thread. | #1068, #1069, #1070 |
| 20-5 | Medium | Plausible | theia/extension/src/node/map-screen.ts (screen reply); theia/extension/src/node/map16-server.ts:44, :71 (`currentSheet`) | A map open sends 17 to 51 MB of base64 RGBA JSON (map 0x10A 50.7 MB; only 17 to 49% of pixels are opaque). The map16 reply is 3.7 MB and is re-sent whole on every `setQuadrantField`. JSON and base64 CPU is under 1 ms per screen, so the cost is transport and browser decode. The verifier did not check the per-edit resend by line. | Send planes sparse or run-length encoded; send a delta for map16 edits. | none |
| 20-6 | Low | Confirmed (code); Plausible (timing) | src/rom/LevelStart.ts:157; src/rom/MapTree.ts:169; theia/extension/src/node/project-server.ts:167, :243, :305 | `mapStart` costs 36 to 66 ms per call and `buildMapTree` 48 to 86 ms (run by `loadMaps` and again by `setMapGroups`), none cached. Each call gets a fresh `RomFile` from `smwRomOf`, so `cachedByVersion` never hits, and each rebuilds the level catalog 2 to 3 times (512 Buffer copies, 17 ms). Verifier: Medium overstated; it is per call, not per screen. | Share one `SmwRom` per bytes and memoize the catalog and `deriveOverworldAreas` (E4b: an open sequence 494 to 154 ms, -69%, vanilla only). Prove the memoized catalog is never mutated first. | none (#1207 is a correctness item on `readLevelStart`) |
| 20-7 | Low | Confirmed (code); Plausible (1.6 ms) | src/project/WorkingRomRegistry.ts:277 to 301 (`get`) | Every RPC pays 1.55 to 1.72 ms of synchronous fs (manifest read, data-banks.json read, readdir and stat), plus a `RomFile.fromBytes` at :301 just to resolve data banks. The re-check on every call is deliberate (a `git pull` can repoint the manifest). The "25 to 65 ms per map open" rests on the reviewer's own RPC-count estimate. Verifier: Medium overstated. | A `statSync`-based staleness check or `fs.watch` keeps the guarantee. A 250 ms TTL (E5) weakens it. | none |
| 20-8 | Low | Plausible | src/rom/GfxLoader.ts:389 (`readGfxFile`), :356 (`gfxSource`) | On a fresh `RomFile` (every server call) `readGfxFile` costs 0.88 ms per file because `gfxSource` rescans the ROM for the decompressor; the decode itself is 0.025 ms. Same root cause as 20-6. Verifier: Medium overstated, a gfx sheet is 7.6 ms in total. | One `RomFile` per working-copy bytes, fixing 20-6 and this together. | none |
| 20-9 | Low | Plausible | src/rom/sprites/interp/SpriteBus.ts:95 | The constructor allocates about 290 KB zeroed per sprite run (363 to 558 runs per map): 7.7% self time in the profile, 4 to 12% of the sprite stage. | Reuse one machine and call `restore(snapshot)`; the API exists. | none |
| 20-10 | Low | Confirmed | src/rom/SpcBuilder.ts:97 | `buildSpc` calls `console.log("[SPC] Uploaded ...")` on every call, in a core module that is meant to have no shell side effects. It is the only `console.log` in `src/rom/*.ts`. The reviewer said three lines per click; the source has one call per `buildSpc`. | Remove it or route it through a logger. | none |
| 20-11 | Low | Confirmed | theia/extension/src/node/music-server.ts:187, :232 | `trackSpc` and `sfxSpc` return `Array.from(spc)`: a 65920-element number array, about 200 KB of JSON and 1.6 ms, where base64 would be about 88 KB. | Return a base64 string. | none |

## Patterns

- **Per-call `RomFile` defeats `cachedByVersion`.** `smwRomOf` and `romFileOf` build a new `RomFile` on every RPC, so every per-RomFile cache dies with the call. Sites hit: `readLevelStart`, `buildMapTree` (twice per project load), `L1ModelCache.get` (12 ms of cold caches per new RomFile), `readGfxFile`. One `RomFile` per working-copy bytes would fix all four. Estimated gain: E4a alone took an open sequence from 515 to 404 ms; E4b to 154 ms (vanilla, one machine).
- **`RunCache` is used for `initTableOf` but not for `notWordTableJump`.** Same file, same comment about "once per sprite", one guard cached and its sibling not. Applying it removes about 1 in 5 sprite-stage milliseconds. This is the smallest change with the largest payoff in the review (a wrapper of roughly 10 lines).
- **Identity-keyed caches versus read-set-keyed caches.** Three WeakMap caches in `theia/extension/src/node` (`map-screen.ts`, `map-sprites.ts`, `map-block-contents.ts`) key on the array; `RunCache` keys on the bytes read. A shared "keyed on what was read" helper would replace the three and stop a palette edit from invalidating level and sprite work.
- **Wasted work inside one pass.** `drawPlanes` redraws 12 of 13 wrapped rows on image-Layer-2 vertical maps; `buildLevelCatalog` runs 2 to 3 times per `readLevelStart`; `isLevelStreamTerminated` copies a Buffer per level (512 per call) only to find a terminator.
- Reply-size pattern: raw RGBA as base64 JSON for screens, map16 and overworld (3.7 MB and 2.7 MB); the full sheet is re-sent per edit.

## Measurements

All: Node v26, 32-thread desktop, vanilla ROM, shared machine (noise up to 2x), 5 fresh runs, median [min-max]. The verifier re-ran none of them; they are reviewer numbers.

| What | Number | Scope |
|---|---|---|
| `mapSprites`, cold, per map | 0x105 749 ms, 0x10A 823, 0xF7 922, 0x1D4 427, 0x0C7 163 | backend only |
| `mapScreen` all screens | 0x105 206 ms, 0x10A 102, 0xF7 1951 (75 ms per screen) | backend only |
| `L1ModelCache.get` cold / hit | 65 to 105 ms / 0.01 to 0.03 ms | backend only |
| `readLevelStart` per call (warm SmwRom, 40 calls) | 40 ms | nothing cached |
| `buildMapTree` | 48 to 86 ms | cold |
| Edit apply (`setWord` via registry) | 4.9 ms; byte work 0.15 ms | disk write dominates |
| Re-open map 0x105 after a palette edit | about 877 ms | vs 964 ms cold |
| `WorkingRomRegistry.get` | 1.55 to 1.72 ms | synchronous fs |
| `composeScreen` per screen | 24 to 31 ms (math on), 13 to 16 ms (off) | Node, no paint |
| Screen reply bytes per map open | 6.3 to 50.7 MB | JSON size |
| E1 sprite stage after `RunCache` | -26 to -50% | 5 maps; the -53% on 0x10A is noise |
| E2 map 0xF7 all screens | 1637 to 247 ms | reply hash identical on 488 of 488 vanilla maps |
| E3 `composeScreen` | about -30% | 80 of 80 outputs identical |
| E4b open sequence | 494 to 154 ms | catalog memoized; correctness on edited ROMs not shown |
| Other servers (palette, gfx list, map16, overworld, music) | all under 35 ms per call | not a cost; sizes are |
| LcLz2 decode, all 50 files, warm | 1.5 ms | not a cost |

## Refuted or downgraded

- Reviewer said High for the `drawPlanes` redraw; the verifier lowered it to Medium (one map type, backend only).
- Reviewer said Medium for uncached `readLevelStart` and `buildMapTree`; the verifier lowered it to Low (40 to 90 ms per call, not per screen).
- Reviewer said Medium for `WorkingRomRegistry.get`; the verifier lowered it to Low (1.6 ms, deliberate trade-off, and the "25 to 65 ms per open" is an estimate).
- Reviewer said Medium for the `readGfxFile` rescan; the verifier lowered it to Low (0.9 ms per file).
- Reviewer said `buildSpc` logs three lines per click; the source has one `console.log` per `buildSpc` call.
- Reviewer said E1 gives -53% on map 0x10A; the verifier said that comes from noise, use -26 to -50%.
- Findings 20-1, 20-2, 20-3, 20-4 and 20-5 were presented as new; the verifier found them already in docs/architecture/design-review-2026-11-13.md. No issue tracks 20-1 or 20-3.
- Reviewer's item 12 (`findReveal`/`rerun` as the next target) is not a bug claim and is dropped.
- Nothing was refuted outright.

## Still open from earlier reviews

- L3 (design-review-2026-11-13.md): `notWordTableJump` uncached per sprite, same as 20-1.
- L7 (design-review-2026-11-13.md): `drawPlanes` redundant rows, same as 20-3.
- Verdict 1 (design-review-2026-11-13.md): identity-keyed caches, same as 20-2.
- Section 1 (design-review-2026-11-13.md): 17 to 50 MB map payloads, same as 20-5.
- #1068, #1069, #1070: off-thread compositing, related to 20-4.

## Not covered

- Browser-side cost: decode of 25 to 50 MB of JSON, `atob`, canvas and `putImageData`, and real JSON-RPC transport.
- Event-loop contention: the 0.4 to 0.9 s sprite stage blocks the backend thread, not measured from the UI side.
- Non-vanilla ROMs (hacks): gate, catalog and sprite counts differ.
- Edits other than a palette word; a GFX layer edit re-encodes the arena (`foldGfxRun`), not timed.
- `findReveal` internals (26 to 40% of the sprite time left after E1); `mapCollision`, `mapSpriteFrames`, `mapPalaceIcons`, `mapDetails` not timed.
- E1, E3 and E4b were not run against the unit suite; E1 and E4b correctness on edited or hacked ROMs is not shown.
