# Node decode modules (map-sprites, map16-decode, overworld-decode, gfx-decode, map-details, spc-assets)

The reviewer read all six files in `theia/extension/src/node/` line by line (2,872 lines) at e6b19d1d, ran probes and profiles against the vanilla ROM, and timed every entry point (5 runs each, fresh RomFile per run). The verifier re-ran three probes (frames cost, gate inputs, bench) and searched existing issues. Evidence limits: vanilla ROM only, one machine, node only (nothing run in the app), no hack ROMs; `spc-assets` was read but not timed. The verifier's re-runs were 1.3 to 1.6x slower than the reviewer's under load, with the same shape.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 41-1 | Medium | Confirmed | `theia/extension/src/node/map-sprites.ts:1564` | Asking for the frames of a sprite its parent drew (the `$9B` a `$9C` carries) re-runs the interpreter over every sprite of the map via `drawnByParent`. Map $006, vanilla, one machine: child 880 / 823 / 890 ms (verifier) or 1169 to 1540 ms (reviewer) versus parent 52 to 93 ms, about 17x. Each such click blocks the backend event loop for about 0.9 s. | Look the DTO up in the cached `mapSprites(...)` reply (`sprites.find(d => d.index === spriteIndex)`) and drop `drawnByParent` plus its second `interpDrawer`. Verify the `bytes` identity is the same across the two RPCs (`project-server.ts:160`), or the cache will miss. | none |
| 41-2 | Low | Confirmed | `theia/extension/src/node/map16-decode.ts:683` | `gateQuadrantWrite` checks `tileset`, `tileId`, `field` and `value` but not `layer` or `which`. `layer='zz'` returns ok with a write into the FG table (romAddr 884776); `which='zz'` refuses with "points at $NAN". Reachable only by a caller that breaks the TS union, so exposure is the RPC surface. | Add two `includes` checks at the top, in the style of `isValidTileset`. | none (umbrella #239) |
| 41-3 | Low | Confirmed | `theia/extension/src/node/spc-assets.ts:39` | `SERVED[req.params.file]` is a prototype lookup on a plain object, so `constructor` passes the truthiness check and is stopped only by the later `existsSync`. Harmless today. `NUMERIC_FIELD_LIMITS[field]` in `map16-decode.ts` has the same shape (harmless: the refusal arm catches it). | Use `Object.hasOwn(SERVED, file)` or a `Map`. | none |
| 41-4 | Low | Confirmed | `theia/extension/src/node/spc-assets.ts:50` | Comment says the bytes are immutable, the header says `max-age=3600`, and the stream pipe sends no ETag or length. After a package bump the frontend can run old `spc.js` against new `spc.wasm` for up to an hour (dev annoyance). | `res.type(...)` plus `res.sendFile(file, { maxAge: '1h' })`, which also gives ETag and conditional GET. | none |
| 41-5 | Low | Plausible | `theia/extension/src/node/map-sprites.ts:460` | A child that a parent drew gets `{ ...c.res }`, the parent's whole result, so the parent's note, undrawn count, unverified text and reveal land on the child's DTO. Latent: on the three vanilla maps with a `$9C` ($006, $11E, $126) the children carry none of those fields. Trigger needs a ROM with a noted or unverified parent (not run). | Build the child result from an explicit pick of fields, not a spread. | none |
| 41-6 | Low | Plausible | `theia/extension/src/node/map-sprites.ts:927` | `reveal` defaults from function identity (`run === runWithUploads`). A wrapper, spy or bound copy silently flips the 39 % cost reveal search. `interpRunner` takes 11 positional parameters, and callers pass `undefined, undefined, undefined`. | One options object `{ list, reveal, seams }`. | none |
| 41-7 | Low | Plausible | `theia/extension/src/node/overworld-decode.ts:94` | Area view draws the whole 512x512 half, crops 256x224 (22 %), and derives the areas a second time (12 ms). `cropWindow` allocates per pixel (about 7 ms of 32). Vanilla, one machine: `decodeAreaView` 32 to 35 ms (verifier reproduced the total; the 22 % crop share was not re-measured). | Copy per row with `set(subarray)` in `cropWindow`; derive the area set once per bytes version. | none |
| 41-8 | Low | Plausible | `theia/extension/src/rom/RomFile.ts` (`findInBytes`), called from the light decoders | Every RPC builds a fresh `RomFile`, so the pattern-scan caches start cold. Reviewer's profile: `findInBytes` is 25 % of `decodeAreaView` self time, 22 % of `decodeMap16Sheet`, 19 % of `mapSpriteFrames`. Verifier: the saving is only 4 to 8 ms per 20 to 45 ms call, so it is small in absolute terms. Same root as 05 PT1 and 20 item 3. | Key the facts cache on the working-copy `Uint8Array` (a `WeakMap`), or have the registry hand out one cached `RomFile` per working-copy version; a first-byte `indexOf` before the wildcard compare would also help. | none (see 05 PT1) |
| 41-9 | Low | Confirmed | `theia/extension/src/node/map-sprites.ts:664` | `modelResult` has two identical `return` blocks (`:664-670` and `:672-678`) and a dead `m.chosen === undefined` guard. Hygiene, not a bug. | Merge into `if (!pass \|\| !m.anchor)`. | none |

Low items folded into Patterns and Simplification: orphaned JSDoc at `map-sprites.ts:1295-1299` (its "nothing here needs invalidating" is stale), local `tileAlternates` at `map16-decode.ts:597` shadowing the import at `:69`, the small costs P3 to P7 (title palette recomputed per call, palette-row change re-decodes, per-phase atlas, repeated parses, castle flames), "centred" spelling (3 comments).

## Patterns

- Two hand-rolled per-bytes reply caches: `map-sprites.ts:1302` (LRU by delete+set) and `L1ModelCache` in `map-screen.ts:547` (FIFO). One `perBytes(bytes, key, limit)` helper (see 13 rec. 7).
- If-chain dispatch for special spawners in `interpRunner` (`map-sprites.ts:952-959`), while `castleFlameSprites` handles `$E6` outside the runner; `eeriesResult` and `platformsResult` are the same about 40 lines twice. A `Record<spriteId, (ctx) => SpriteDrawResult>` table with one shared `spawnerResult` would remove about 60 lines.
- `...(x ? { k: x } : {})` conditional spreads appear 30+ times in `map-sprites.ts`; this is why `modelResult` is 55 lines and 41-9 hid. Build the DTO, then assign.
- Three places build a "reason or ok" DTO separately (`quiet`, `placeholder`, in-line `render` marker); one `markerDto` would replace them.
- Base64 encoder defined three times in these files (`map-sprites.ts:305`, `map16-decode.ts:206`, `overworld-decode.ts:33`) plus an inline copy in `gfx-decode.ts`; five node-wide (13 lists them). One shared `toBase64`.
- Palette build (`loadRomPalettes` + `readLevelCol1` + `buildLevelCgram`) repeated in `gfx-decode.ts:195-204`, `map16-decode.ts:551-559`, `overworld-decode.ts:42-45`, each with its own refusal sentence. One `levelCgramFor(rom, variant)` returning `{cgram} | {reason}`.
- Two union conventions in one file: `Map16Extent = { count } | { reason }` with `'reason' in` checks versus `status`-tagged `DecodeMap16Result`.
- Parameter drift: `decodeMap16Sheet` and `gfx-decode` take `SmwRom` but use only `.rom`; `gateQuadrantWrite` takes `RomFile`. Use `RomFile` where the wrapper is not needed.
- Zero Theia imports in five of six files (grep `@theia` hits only `spc-assets.ts`, a shell file by nature). Reviewer's split suggestion: move `interpParts`, `cameraFor`, `runtimeColors` family, `extraBitsBlock`, `fixOffsets`, `blit` out of `map-sprites.ts` beside `src/rom/sprites/interp` (about 1,569 lines to 700 shell + 800 core); move `gateQuadrantWrite`/`nextQuadrantWord`/`checkValue` to `src/rom/Map16Edit.ts`; fold `buildMapDetails` (3 lines) into `map-screen.ts`. These are the reviewer's proposals, not checked by the verifier. `map16-decode.ts:20` imports a type from `src/project`, and it reaches the Vue store through `CharFactory` (28 section 3.1).
- Simplification: hoist `render` out of `drawSprites`; pass `stream` into `spriteLayer` instead of re-parsing; have `parseLevelSprites` return `{sprites, terminated}`.

## Measurements

Vanilla ROM, one machine, node, fresh RomFile per run, 5 runs, reviewer's median.

| Entry | Reviewer median (ms) | Verifier re-run (ms) |
|---|---|---|
| `mapSprites` map $105 cold | 633 | 688 |
| `mapSprites` map $001 cold | 1029 | 974 |
| `mapSprites` map $10A cold | 961 | 1357 (noisy) |
| `mapSprites` map $11C cold | 659 | not re-run |
| `mapSpriteFrames` $105 sprite 0 | 98 | not re-run |
| `mapSpriteFrames` child vs parent, map $006 | 1540 vs 93 | 880 vs 52 |
| `decodeMap16Sheet` tileset 0 fg | 27.6 (3.78 MB reply) | 45 |
| `decodeAreaView` area 1 | 31.8 | 35 |
| `decodeOverworld` hub | 12.4 (2.81 MB reply) | not re-run |
| `decodeOverworldAreas` | 12.0 | 14 |
| `listGfxFileInfos` (50 files) | 13.9 | 12.5 |
| `decodeGfxSheet` | 9 to 11 | not re-run |
| `buildMapDetails` | 0.1 | not re-run |

Profile (reviewer only, not re-run): of 4,290 ms over 5 cold `mapSprites` runs of map $105, `drawSprites` is 3,475 ms inclusive, nearly all in the interpreter; the file's own `blit`, `render` and `runtimeColors` total about 32 ms. So the cost is in `src/rom/sprites/interp` (files 01 and 20), not here.

## Refuted or downgraded

- P1 (per-RPC ROM rescans) was rated Medium-Low by the reviewer: the verifier called it overstated, since the real saving is 4 to 8 ms per call; kept as Low (41-8).
- P2 to P7 (area view crop, title palette, palette-row recompute, atlas per phase, repeated parses, castle flames): verifier marked plausible and small, not re-measured; P5 and P7 were never measured by the reviewer. Folded into Low.
- B5 and B8: verifier could not show a failing caller or a vanilla trigger; kept as Plausible, latent.
- Reviewer's own disproofs: "`listGfxFileInfos` repeats `findMode7GfxFiles` per file" (memoized within the call; 13.9 ms for 50 files); per-pixel `row()` closure and quadratic `runtimeColors` as costs (1 ms and 6 ms of 4,290).
- The verifier's only caution on the headline fix: 41-1 depends on the same `bytes` identity reaching the cached reply; not verified.
- Line numbers corrected at this commit: `SERVED` lookup is `spc-assets.ts:39` (not 34) and the cache header is `:50-51` (not 46-48). Other cited lines checked and correct.

## Still open from earlier reviews

- 05 PT1 / 13 B2: `RomFile.fromBytes(romPath, Buffer.from(bytes))` per call, no data banks (`map-sprites.ts:1366, 1547`).
- 13 / 21 / 20 item 3: reply cache keyed on bytes identity only (`map-sprites.ts:1302`); a palette edit costs a full re-run.
- 20 E1/E2, 01 items 9, 13: `findReveal` rerun (39 % on map $105), `resolveTables` (21 %), `SpriteBus` constructor per run.
- 01 items 2, 3, 16: camera probe seed without `opening`, on/off precedence, full run for one flag.
- 07 P2 (Map16 phases[0] sent twice), P5 (hub 2.7 MB reply), P8 (Map16 table read twice), S4, B1 (raw `paletteVariant` echoed), B6, B7.
- 05 B3: Overworld refusal can be a Maps-explorer sentence (`overworld-decode.ts:44`).
- 23 item 4: eeries/platforms result blocks duplicate.
- 28 section 3.1: `map16-decode.ts:68` reaches the Vue store via `CharFactory`.

## Not covered

- `spc-assets` timing (static stream).
- Castle-flame copy cost, `buildCharAnimation` split, `decodeMap16Sheet` sub-stage times.
- Frontend consumers of `drawnBy` (the widget may also skip the RPC when the DTO already says `drawnBy`), and whether `map16-server.ts` is reached by anything but the widget.
- Hack ROMs: all timings and probes are vanilla only; 41-5 needs a ROM with a refused loader or an edited spawner.
- Whether `engineDrawer` and `partKey` (`map-sprites.ts:469, 489`) are test-only scaffolding and the header at `:25-26` is stale (not re-verified).
