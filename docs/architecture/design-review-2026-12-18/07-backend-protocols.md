# Backend servers and RPC contracts

Reviewed: `theia/extension/src/node/**` (except `map-sprites.ts` and `map-screen.ts`), every file in `theia/extension/src/common/**`, `theia/extension/package.json` and `docs/architecture/theia-shell.md`. The reviewer read the code and the Theia 1.75 RPC internals, and ran one probe on the vanilla ROM (one machine, Node 22, backend functions called directly, wire size measured with Theia's own msgpackr settings). A second pass by the adversarial verifier re-ran a probe and re-read the cited code. I re-opened the cited files at e6b19d1d: many reviewer line numbers for `map16-server.ts`, `music-server.ts` and `spc-assets.ts` were past the end of those files, and are corrected below. Nothing was run in the app, and every size or time is vanilla ROM only. Wire sizes on hack ROMs were not measured.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 07-1 | Medium | Confirmed | `theia/extension/src/node/map16-server.ts:71`; `theia/extension/src/browser/map16-view-widget.tsx:498-508` | Every Map16 edit returns the full sheet (about 3.5 MB on the wire, vanilla ROM, one machine) and the view throws it away: the edit push calls `refresh()`, which bumps `reloadToken`, so the reply carries a stale token and is dropped, and `refresh` fetches the same sheet again. The reviewer measured about 7 MB per click and two 25 to 50 ms decodes. Verifier downgraded from High: wasted work, no wrong output, and the 2026-11-13 review already described it. | Return `{status:'ok'}` plus a layer count or version from `setQuadrantField` and let the push drive the refetch. Drop the `paletteVariant` parameter. GFX already does this (`saveGfx`). | none |
| 07-2 | Medium | Confirmed | `theia/extension/src/node/map16-decode.ts:578` | The sheet sends the same 683 KB base64 string twice (`rgbaBase64` equals `charAnimation.phases[0]`; verifier probe confirmed identity), and phases 1 to 3 are full atlases although only 36 of 512 tiles differ on tileset 0. Total 3,507 KB for fg tileset 0, vanilla ROM. | Omit `rgbaBase64` when `charAnimation` is present, and send per-phase only the animated tiles' cells. Reviewer estimate: 3.5 MB to under 1 MB (not measured). | none |
| 07-3 | Low | Confirmed | `theia/extension/src/common/music-protocol.ts:73`; `theia/extension/src/common/map16-protocol.ts:371-378`; `theia/extension/src/common/project-protocol.ts:84-85` | Three "say why" reasons are computed and sent but no view reads them: `attributionUnavailable`, `pipeVariantsIgnored`, `foundAt` (verifier: no match anywhere under `browser/`). Breaks the "viewers draw, they do not blank, and say why" rule. | Show each reason in its view, or stop computing it. | none |
| 07-4 | Low | Plausible | `theia/extension/src/node/project-server.ts:305`; `theia/extension/src/common/project-protocol.ts:693` | `setMapGroups` builds the whole map tree to validate, then the explorer reloads and builds it again. 55 to 174 ms per build on a fresh `RomFile` (reviewer, vanilla ROM). The protocol comment says it "returns the regrouped tree" but the result type is `{status:'ok'}`. Verifier did not re-time it. | Return the `LoadMapsResult` from `setMapGroups` and skip the reload, or cache the tree per working-copy bytes. | none |
| 07-5 | Low | Confirmed | `theia/extension/src/node/map16-decode.ts:559`, `:623` | `loadMap16` returns the raw `paletteVariant` while `buildLevelCgram` clamps it. Verifier probe: `{bg:9}` and `{bg:-1}` come back unchanged. Contradicts the DTO rule at `map16-protocol.ts:324`. The "CGRAM rows blank for -1" part was not probed. Not reachable from the picker (0 to 7). | Validate like `resolvePaletteRow` and report the value used. | none |
| 07-6 | Low | Confirmed | `theia/extension/src/node/music-server.ts:241`, `:123` | `setTrackAlias` and `loadBank` do not check `bank`; `ALIAS_NS[bank]` is `undefined` and the alias file gets an `undefined` namespace (traced by the verifier). Only an RPC caller can send it. | Refuse unknown banks at the RPC edge with `Object.hasOwn`. | #239 |
| 07-7 | Low | Confirmed | `theia/extension/src/node/emulator-server.ts:83-85` | `romForEmulator` reports an unreadable project as "not located". | As filed. | #241 |
| 07-8 | Low | Plausible | `theia/extension/src/node/music-server.ts:187`, `:232` | `trackSpc` and `sfxSpc` answer `null` for five different causes (ROM not located, project unreadable, bank refused, track absent, build failed), so the panel cannot say why playback is off. Verifier only re-read the `null` return. | Return the listing's status union. | none |
| 07-9 | Low | Confirmed | `theia/extension/src/node/project-server.ts:80`; `theia/extension/src/node/map-collision.ts:54` | Cache scope is split: `ProjectServiceImpl` is per connection, so `L1ModelCache` is rebuilt per window, while collision and block-content caches are process-wide. A second window reuses collision replies but rebuilds every Layer 1 model (38 to 169 ms per map, earlier review). | Bind one `L1ModelCache` in the parent container beside `WorkingRomRegistry` and document cache scope. | none |
| 07-10 | Low | Confirmed | `theia/extension/src/node/music-server.ts:71`, `:93`; `theia/extension/src/common/music-protocol.ts:191`, `:200` | `loadMusic` and `trackDetails` have no frontend caller; only `MusicServer.synthetic.test.ts` uses `loadMusic`. Removing them also drops `LoadMusicResult`, `MusicListDto`, `MusicTrackDetailsDto` and `romFor`, about 90 lines (reviewer count). | Delete both methods and their types, and move the test. | none |
| 07-11 | Low | Plausible | `theia/extension/src/node/music-server.ts:187`, `:232`; `theia/extension/src/common/music-protocol.ts:220` | SPC snapshots go as `number[]`: 96,102 bytes on the wire for a 65,920-byte snapshot (+46%, reviewer, vanilla ROM, not re-measured). The comment says "JSON-RPC" but the transport is msgpack, and the emulator service already returns `Uint8Array`. | Return `Uint8Array`. | none |
| 07-12 | Low | Plausible | `theia/extension/src/node/emulator-server.ts:89`, `:67` | `romForEmulator` copies the ROM with `Uint8Array.from` (512 KB to 4 MB) and `coreFiles` re-wraps the multi-MB WASM buffer. Both copies exist; verifier did not confirm the working copy is never mutated. | Drop both copies after confirming `WorkingRom` never mutates its cached array. | none |
| 07-13 | Low | Unverified | `theia/extension/src/node/overworld-decode.ts:92`, `:137` | The overworld hub reply is 2.7 MB and is resent in full on every edit push. An area view redraws the whole 512x512 half and then crops: 38 to 53 ms per area open (reviewer, vanilla ROM). | Draw only the window rows and columns. | none |

## Patterns

- **Result shapes differ across the six servers.** The reviewer counted five ways to report an unreadable project (status, throw, `null`, `undefined`, misreported as not located) and five names for "could not" (`unreadable`, `unavailable`, `bank-unreadable`, `invalid`, `refused`). Verifier confirmed it inside `project-server.ts` only (`located` throws at `:320`, `exportPatch` returns a status at `:336-341`); the full table was not re-checked. Frontend callers wrap every call in both `try` and a status switch.
- **Proposal: one shared result type and a `read`/`edit` helper** in `node/working-copy-service.ts` plus `common/result.ts`. It would own the `manifestPath` check (only the emulator does it today), one registry `get` per call, one `RomFile` per working-copy version with data banks attached (so per-`RomFile` caches in the core finally hit across calls), a `try/catch` around constructors, and edits that return a version, not a redraw. Replaces the per-server handling in 6 servers; size not estimated by the reviewer.
- **Four ways to build a `RomFile` from working bytes, one without the project's data banks** (`map-collision.ts:78`, `:160`, `map-block-contents.ts:289`, `map-screen.ts:602` use `RomFile.fromBytes` with none). Latent today: no reader on those paths uses `dataBanks`. Same family as #766. Fix: one `romOf(bytes)` that always attaches banks.
- **Reply caches disagree on policy:** collision is LRU and caches only `ok`; block contents is FIFO and caches refusals; `L1ModelCache` is FIFO 8. One `ReplyCache<K, V>` would replace three.
- **Five identical backend module files** (`palette-`, `gfx-`, `map16-`, `music-`, `emulator-backend-module.ts`, 8 lines each). A `bindRpcService(bind, PATH, Symbol, Impl)` would remove about 30 lines (reviewer estimate).
- **Error text two ways:** `(err as Error).message` against `err instanceof Error ? err.message : String(err)`. One `messageOf(err)`.
- **Colors on the wire four ways:** `{r,g,b,a}`, `'#rrggbb'`, `number[]` RGBA, RGB tuple.
- **Optional-field soup:** `MapSpriteDto` (`project-protocol.ts:304-372`) has `status` plus about 18 optional fields; `MapDetailsDto` has no `status: 'ok'` arm. Discriminated unions would let the compiler check what comments promise. Verifier: design opinion, not a defect.
- **Wire fields with no reader** (reviewer's grep of `browser/`): `fileIndex`, `aramPointerHex` (two), `tableAramHex`, `realMapCount`, `LoadMapsResult.romPath` (absolute machine path sent on every tree load), `MapTreeDto`, `followsCamera`. Backend also formats hex for display (`bgmHex`, `romAddrHex`, `idHex`), which is presentation in the contract.
- **Smaller wire waste:** `Map16TileDto` repeats its address five times (224 KB tile JSON per sheet); `refusedCells` is the whole map's list on every screen reply.
- **Input validation is uneven, mostly filed under #239:** map index never range-checked (`SmwRom.ts:253-259`), `decodeGfxSheet` index message, `bank` unchecked (07-6). Only a hand-made RPC call reaches these; the tree sends real values.
- **Stale comments:** `working-copy-notifier.ts:5-14`, `map16-server.ts:258-262` and `:326-330`, `emulator-server.ts:73` describe wiring or methods that do not exist. `perf-marks.ts` is in `common/` but uses `requestAnimationFrame`. `extension/package.json` omits runtime dependencies resolved from the root, and the extension pins TypeScript `~5.4.0` while the root is 6.0.3 (deliberate per `typecheck-theia.cjs`, but unlisted as a tracked item). `theia-shell.md` omits `mapDetails`, `mapStart`, `mapPalaceIcons` from the map call table and does not state that the edit push always precedes the edit reply.
- **Checked and found sound (reviewer):** no argument path reaches outside a project (writes go through `openProject`, save imports are whitelisted); handlers are synchronous except `mapCollision`, so RPCs cannot interleave; Theia 1.75 reconnect reuses the channel, so no stale `setClient(undefined)` race.

## Measurements

| What | Number | Evidence scope |
| --- | --- | --- |
| Map16 sheet reply, fg tileset 0 | 3,507 KB (4 phases x 683 KB plus 683 KB rgba, 224 KB tile JSON, 43 KB char sheets) | vanilla ROM, one machine; verifier re-ran the string sizes and the identity check |
| Map16 edit, per click | about 7 MB on the wire, two 25 to 50 ms decodes | vanilla ROM, one machine; reviewer only |
| Palette edit reply | 24 KB, 1 to 2 ms | vanilla ROM; reviewer only |
| Map tree build | 55 to 174 ms per call | vanilla ROM, fresh `RomFile`; reviewer only |
| SPC snapshot | 96,102 bytes for 65,920 (+46%) | vanilla ROM; reviewer only |
| Overworld hub reply, area open | 2.7 MB; 38 to 53 ms | vanilla ROM; reviewer only |

## Refuted or downgraded

- P1 (reviewer High): downgraded to Medium. Mechanism and size confirmed, but it is wasted work with no wrong output, and the 2026-11-13 review already stated the discarded reply and the token race. Only the measurement is new.
- B6 (gfx index accepts `NaN` and 1.5): overstated. Verifier probe: both throw later with "GFX file $NAN is unavailable"; only the message is poor. Already in #239. Not listed.
- B7 (unhandled stream error crashes the backend, `spc-assets.ts:52`): overstated. Theia's `BackendApplication` installs an `uncaughtException` handler that only logs (`backend-application.js:107`), so no crash. The missing `error` handler is real but a nit; the `__proto__` lookup is saved by `existsSync`. Not listed.
- S1 (reviewer Medium): kept, but Low. Dead code, no defect.
- D1 (reviewer Medium): Low, and confirmed only inside `project-server.ts`.
- D2 (reviewer Medium): Low.
- D9 (reviewer Medium): Low, design opinion.
- P3 (reviewer Medium): Low; timing not re-measured, only on group edits.
- R1 (reviewer Medium): Low to Medium by the verifier; kept as Low.
- B5 (map index range): Low and already covered by #239; folded into Patterns.
- Reviewer line numbers for `map16-server.ts` (cited :308, :316, :322), `music-server.ts` (:350 to :487) and `spc-assets.ts` (:539) were wrong; those files are 95, 307 and 55 lines. Corrected above.

## Still open from earlier reviews

- Edit replies discarded (2026-11-13, section 2 step 7): now measured, 07-1.
- Versions on events and replies (2026-11-13, section 2.3): the edit event still carries no version (`EditEvent.ts:77-86`).
- Base64 over a binary channel (2026-11-13, section 6): about 3.4 MB of the 3.5 MB Map16 reply is base64.
- Per-call ROM copies and per-`RomFile` caches that never hit (2026-10-17 #3, 2026-11-13 L9, #1102).
- Emulator reports unreadable as not located: #241 (07-7).
- GFX service throws where siblings return a status (2026-11-13 B5).
- Collision probe not abandoned on a registry rebuild (2026-11-13 B7): `project-server.ts:188` unchanged.
- Four reply caches with different policies (2026-11-05).
- Root-only runtime dependencies (2026-11-13, section 6).
- Backend is one synchronous event loop (2026-11-13 L1).
- `meta/data-banks.json` edits not dropping reply caches: #766.
- Uneven input validation: #239.

## Not covered

- `map-sprites.ts` and `map-screen.ts` (other reviewers).
- Frontend widgets beyond the edit call sites traced for 07-1 and 07-4.
- `src/project/WorkingRomRegistry.ts` beyond what the servers call.
- The Electron main side (`electron-main/`).
- Wire sizes and timings on hack ROMs.
- Whether Theia's websocket validates the request origin in the browser build.
