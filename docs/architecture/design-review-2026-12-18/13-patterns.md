# Cross-cutting patterns (src/rom, src/project, theia/extension/src)

The reviewer covered the 404 product files (src/rom 254, src/project 18, theia/extension/src 132; src/providers, src/webview and tests excluded) at develop e6b19d1d. Method: grep counts, a TypeScript compiler-API probe over the theia program, madge 8 for import cycles, a name-based export scan, then reading the sites behind each finding. The verifier traced code and searched issues; it ran no probes. I re-opened the cited code for the kept items (WorkingRomRegistry.ts, addressing.ts, SpriteBus.ts, interpret.ts, DataBanks.ts, the node RomFile.fromBytes sites, the two sprite caches, music-explorer-widget.tsx, MusicData.ts) and the lines match. Evidence limits: static reading only, one machine, nothing run in the app, no ROM used. Counts are heuristics (name-based scans, name-based parameter classification). Net result: no High and no new Medium bug; the two real defects are already filed.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 13-1 | Medium | Confirmed | src/project/WorkingRomRegistry.ts:62 | `romFileOf` copies the whole working ROM into a new `RomFile` on every call, so every WeakMap cache keyed on `RomFile` (11 `cachedByVersion` users, 6 hand-rolled ones) misses on the next RPC. Within one request the caches still hit. `YoshiWings.ts:107-131` works around it by hashing the full ROM with SHA-1 per request. Docstring says the copy is deliberate. Static trace, no timing measured. | Hold one `RomFile` per working-copy bytes identity next to `WorkingRom.cached` (WorkingRom.ts:119); the version caches then work unchanged. | #1102 |
| 13-2 | Low | Confirmed | src/rom/addressing.ts:61-66 | `loromToOffset` maps banks $40-$7D below $8000 to file offsets when under `romSize` (effectiveBank above $3F skips the low-half check), so $70:1000 on a ROM over 3.5 MB reads cart bytes. `SpriteBus.ts:39` treats $70-$7D low half as SRAM and returns null; `isLoRomRomAddress` (addressing.ts:31) and `interpret.ts:213` are stricter on purpose for code operands. The defect is `loromToOffset` only; hits expanded hacks only. | Give `loromToOffset` the SpriteBus semantics (SRAM excluded), and let SpriteBus and interpret.ts call it. | #714 |
| 13-3 | Low | Plausible | theia/extension/src/node/map-sprites.ts:1366 | Seven node sites build `RomFile.fromBytes(romPath, Buffer.from(bytes))` with no data banks: map-sprites.ts:1366 and :1547, map-block-contents.ts:289, map-collision.ts:78 and :160, map-screen.ts:602 (map-screen.ts:579 passes banks). `dataBanksOf` then re-detects from bytes. Only `objectHandlers/interpretedDraw.ts:47` reads the banks, and the verifier did not trace whether these paths reach it, so nothing renders wrong today. | Fixed by 13-1 (one `RomFile` with banks attached), or one `romOf(bytes)` on `L1ModelCache`. | none |
| 13-4 | Low | Confirmed | theia/extension/src/browser/music-explorer-widget.tsx:228 | The music explorer awaits three `loadBank` calls in a loop, then `loadSfx`, in series. There is no try/catch in the file and callers use `void this.load(...)`, so a rejection is unhandled. `this.manifestPath = manifestPath` appears twice (:220 and :222). | Run the loads with `Promise.all`, wrap in try/catch, delete the duplicate line. | #248 (partial overlap) |
| 13-5 | Low | Confirmed | src/rom/MusicData.ts:79 | Five private offset-to-SNES copies (MusicData.ts:79, SpecialMaps.ts:104, Mode7Gfx.ts:153, PaletteAnimationDetect.ts:186, plus inline in OverworldAreas.ts:134 and MarioGraphics.ts:191). Only PaletteAnimationDetect maps banks $7E/$7F to $FE/$FF. Needs a file offset of $3F0000 or more (a full 4 MB ROM) and the outputs are citation text or a JSL-target comparison, so no wrong data is read. | Give `loromFromOffset` the $FE/$FF branch and delete the copies. | none |
| 13-6 | Low | Confirmed | theia/extension/src/browser/map-view-model.ts:44 | The same `WeakMap<MapSpriteDto, {rgba, prio}>` is declared in `off-map-extent.ts:266`, so a sprite that reaches the gutter is base64-decoded twice. Cost is one extra decode per such sprite. | Export one `spriteBitmap(s)` from map-view-model and import it. | none |
| 13-7 | Low | Confirmed | theia/extension/src/browser/gfx-explorer-widget.tsx:114 | Four `new Emitter` sites (gfx-explorer-widget.tsx:114 and :128, map-explorer-widget.tsx:257, palette-explorer-widget.tsx:142) are not pushed to `toDispose`, while siblings push theirs. The widgets are singletons, so no leak is observable. | `this.toDispose.push(emitter)` at construction. | none |
| 13-8 | Low | Plausible | theia/extension/src/browser/map-view-widget.tsx:375 | Seven `requestAnimationFrame` sites (:375, :676, :687-690, :940, :1441, :1553) schedule `requestVisible` or `fitStrip` with no `isDisposed` check. The verifier did not check whether `fetchScreen` or `sync` guard a disposed widget; worst case is one wasted fetch. | One `this.frame(fn)` helper that checks `isDisposed` and tracks the handle. | none |
| 13-9 | Low | Plausible | src/rom/MapGroups.ts:38 | `VANILLA_SEED` is returned by reference (:144, :283). The only product caller found (project-server.ts:249-270) does not mutate it, so the hazard is hypothetical today. | Type it `readonly MapGroup[]` and freeze. | none |

## Patterns

- **Result shapes for "could not read".** `ok:` unions in 41 files (230 `ok: false`, 140 `ok: true`), `status` unions in 32 files (291 sites), 16 untagged `reason` unions, `kind` unions, thrown errors (110 `throw new Error`), four twin throwing/nullable APIs. The reason field has nine names. D103 is cited in the repo only at design-review-2026-11-05.md:180 with no scope, so the verifier would not call `ok:` a violation; it is a consistency item. A shared `Unavailable`, `RomNotLocated` and `Read<T>` in `common/` would replace about 31 and 62 hand-written variants; about 600 lines touched, net minus about 120. Rename the two unrelated `Refusal` names (interpret.ts:150 private class, cursor.ts:74 interface).
- **Caches.** Five mechanisms. The six hand-rolled version caches (GfxLoader.ts:182 and :352, Map16.ts:234, Mode7Gfx.ts:104, GfxRoutineReader.ts:203, objectHandlers/dispatch.ts:307) should call `cachedByVersion`. Three reply-cache policies in node (FIFO 8 in map-sprites.ts:1302 and map-block-contents.ts:272, unbounded in map-screen.ts:548-556, none in map-collision.ts `lastByPath`); `REPLIES_PER_BYTES = 8` is defined twice. A `perBytes(bytes, key, limit)` helper would cover four sites (about 80 lines touched, minus 40). `RunCache` (Machine.ts:40) is the best pattern: it validates by the bytes the run read and survives the per-request copy.
- **Little-endian reads.** `le16`/`le24` (bytes.ts) in 7 files, `Buffer.readUInt16LE` in 10, `RomFile.readWord`, and about 200 inline expressions in 50 files, plus 8 private word helpers. 29 sites decode the absolute operand of an instruction. Add `operand16`, `operand24`, `s8`, `s16` to bytes.ts (about 230 lines touched, minus about 40). Sign extension has 5 named helpers and 19 inline forms.
- **Opcode constants.** 95 private constants in 22 files under four naming styles; JSR alone is defined 14 times. One `src/rom/cpu/opcodes.ts` would remove about 90 lines. CPU step limits have 9 names for one idea.
- **Hex formatting.** `hex.ts` has 12 helpers (29 importing files), but `toString(16)` is still inline at 92 sites in 51 files (52 upper, 40 lower, so `$1a` and `$1A` both appear in user text), with 8 private copies of the helpers. Add `slotHex` (6 sites) and `spriteHex` (9 sites).
- **Base64.** Five encoders in node and two decoders in the browser (gfx-view-widget.tsx:104 duplicates map16-pixels.ts:29).
- **Numeric parameters.** 398 functions take two or more plain numbers (219 exported). Argument order for (tileset, tile id) flips between Map16.ts:579, map16-decode.ts:683, map16-server.ts:47, MapCollision.ts:82 and L3CodeGate.ts:74. Branded `SnesAddr`, `FileOffset`, `SlotIndex`, `Map16Id` types starting at addressing.ts and `RomFile` (about 20 signatures) would let the compiler list the rest.
- **Disposal.** `toDispose.push` 60 sites; `Disposable.create` 3; object-literal `{ dispose }` 11 sites. 15 stale-reply counters in 11 files under five names; none in the music or gfx explorers (D7, #1105). A `LatestOnly` helper or `ProjectView` base would cover them plus 13-4, 13-7 and 13-8 (about 250 lines touched, minus about 100).
- **Constants.** Map16 pixel size has 13 definitions; slot count has six spellings (`0x200`, `0x1ff`, `LEVEL_COUNT`, `SLOTS`, `MAX_SLOT`, literals); empty Map16 tile three names. A `smw.ts` constants file would fix these.
- **Naming.** Core files are PascalCase (237) or camelCase (35) with no clear rule; `vertical` (344 uses) beside `isVertical` (112); `levelId` names a slot in 11 parameters; `read*` and `load*` overlap fully. One CLAUDE.md sentence would settle the first and last.
- **Module structure.** 2 real import cycles (13 edges): scrollSim.ts with the 12 scroll files (move `wrap8`, `wrap16`, `ScrollState` to a leaf, about 30 lines) and SmwRom > OverworldEntrances > LevelCatalog. 44 exports used nowhere, 380 used only in their own file; `theia/extension/src/common/index.ts` has no importers; `OverworldLoader.ts:161-166` deprecated re-exports have no callers; five unused functions in `EditStack.ts:37-87`. Dead-export sweep: about 470 lines touched, minus about 150. The counts are name-based, not knip.
- **Comments.** Ratio 0.49 overall; scroll 0.94, objectHandlers 0.67, common 1.33 (`map16-protocol.ts` 321 comment lines over 115 code). 75 of 269 files exceed the 0.60 ceiling in CLAUDE.md.
- **Inert `]!`.** 555 `]!` index assertions assert nothing because `noUncheckedIndexedAccess` is off (tsconfig.json:13, theia/extension/tsconfig.json:18), and bytes.ts:4-8 relies on out-of-range reads giving 0. The verifier called this a type-hygiene note, not a defect. Turning the flag on after the bytes.ts helpers land is the payoff (earlier review measured 804 errors).
- **Siblings that follow the pattern, one that does not:** `map-screen.ts:579` passes data banks, its six siblings do not (13-3); `palette-group-view-widget.tsx:88` checks `isDisposed` before rAF work, `map-view-widget.tsx` does not (13-8).

## Measurements

| What | Number | Evidence scope | Re-run by verifier |
| --- | --- | --- | --- |
| Product files reviewed | 404 | grep and compiler-API probe, one machine, e6b19d1d | no |
| Files with `ok:` result unions | 41 (verifier grep: 43) | grep, same commit | yes, count differs by 2 |
| Inline `toString(16)` sites | 92 in 51 files | grep | no |
| Inline little-endian reads | about 200 in 50 files | grep | no |
| Private opcode constants | 95 in 22 files | grep | no |
| Exports used nowhere | 44 of 2,564 | name-based scan, not knip | no |
| Import cycles (type-only excluded) | 13 edges, 2 groups | madge 8 | no |
| Comment-to-code ratio | 0.49 total | line count script | no |

## Refuted or downgraded

- Reviewer called the four LoROM predicates disagreeing a Medium bug (B1); verifier: overstated. `isLoRomRomAddress` and interpret.ts are stricter by design for code operands; the real defect is `loromToOffset`, already filed as #714. Kept as 13-2, Low.
- Reviewer called "D103 not followed, `ok:` grew" a Medium rule violation (R1); verifier: the ruling text is not in the repo, growth 40 to 41 is noise, so it is a style item, Low. Folded into Patterns.
- Reviewer called inert `]!` a Medium (section 10); verifier: facts right, no reproduced bug, known from the 2026-11-13 review. Folded into Patterns.
- Reviewer called the offset-to-SNES copies a bug (B3); verifier: real but needs a full 4 MB ROM and the outputs are not read as data. Low (13-5).
- Reviewer called B2 (no data banks) a [V] bug; verifier: latent, nothing wrong visible. Plausible, Low (13-3).
- B4, B5 and `VANILLA_SEED`: harmless or hypothetical today; Low.
- Reviewer's "Medium 4" total: verifier counts only P1 and B1 as real Medium candidates, both already filed. I rate B1 Low because only expanded hacks hit it.
- P3 (base64 string as cache key, map16-view-widget.tsx:214) and R3 (ActsLikeLoader.ts:12, SpcBuilder.ts:279 vanilla fallback): verifier did not check them; no concrete bug claimed or traced. Not listed as findings. R3 stays an open question (ActsLikeLoader TODO returns empty in place of the Lunar Magic table; `getAllLevelBgmTracks` looks reference-only).

## Still open from earlier reviews

- 2026-11-05 inline `toString(16)`: 75 sites in 41 files then, 92 in 51 now.
- 2026-11-05 `(err as Error).message`: about 25 then, 55 now.
- Five base64 encoders in node (plus a browser decoder copy).
- `isPlainObject` three copies (Aliases.ts:84, MapGroups.ts:66, DataBanksConfig.ts:21).
- New bug 14 (file offset to address): four sites then, six now (13-5).
- Relative branch target helpers: three then, five plus 19 inline now.
- Four reply caches with different policies; #1102 (13-1).
- D103 result shapes.
- #261 browser imports `Project.ts` (`PROJECT_EXT`).
- D7 and #1105 per-widget stale tokens.
- B8 of 2026-11-13: registry never evicts; `lastByPath`.
- No type-aware lint, so no `no-floating-promises` (2026-11-13 section 6).
- T5 no gate for "core imports no shell" and "browser imports no Node".
- D9 `map-sprites.ts` decode logic in the shell; `map-view-widget.tsx` four jobs.
- X13 comment ratio over the ceiling.

## Not covered

- knip, ts-prune and jscpd were not run.
- The 148 parameter-mutation hits were read as a list, not site by site.
- Whether `RunCache`'s read set covers every input of a run was not traced.
- Runtime behavior: nothing built or launched.
- `src/rom/model` is mostly reference-only; its findings are listed for completeness.
- Section 12 import cycles, dead exports and comment ratios were not re-checked by the verifier.
