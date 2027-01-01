# Architecture (cross-directory lens)

The reviewer read import headers across 450 `.ts/.tsx` files under `src/` and `theia/extension/src/` (relative imports only, 1,856 edges), built dependency, cycle and reachability maps with scripts, and read the shell, project and core files behind each claim. One timing was taken: a single 5M-read run of `RomFile.readByte` on a synthetic 1 MB ROM, Node 26. The verifier re-read the cited code at e6b19d1d and searched issues, but re-ran no counts and no timing. I re-opened the code for every Medium item and fixed line numbers. Evidence limits: static scan, one machine, one commit; nothing run in the app; no Theia build, Playwright run or heap snapshot; vanilla ROM only for the timing; objectHandlers, sprite interpreter and collision internals were not read.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 29-1 | Medium | Confirmed | `theia/extension/src/node/palette-server.ts:72-82` vs `gfx-server.ts:43`, `map16-server.ts:59,69,88` | For the same unreadable working copy, the palette service returns `{status:'unreadable'}` while the GFX and Map16 services throw. The Map16 comment at `map16-server.ts:75-78` says it is the "same split" as palette, which is false. A caller of two services must handle both. | Pick one policy and put it in one shared helper that every server calls. | none (#241 is adjacent, not this) |
| 29-2 | Medium | Confirmed | `src/project/WorkingRomRegistry.ts:56-63` | `romFileOf` copies the whole working ROM (1 to 4 MB) on every call, 17 call sites in `node/`, so every per-RomFile cache starts empty on each RPC. The verifier notes the code comment gives a reason (`bytes()` returns the live cached array) and the review should have argued against it: `WorkingRom` never mutates the array, but `RomFile.writeAt` could mutate an uncopied buffer, so the fix needs a read-only RomFile, not just removing the copy. | Hand out a read-only RomFile over the working bytes, one computed state per version (the #1102 design). | #1102 |
| 29-3 | Medium | Confirmed (code); 150x figure Plausible | `src/rom/RomFile.ts:132-146`, `_copy` at `:128` | `readByte` and `readWord` go through `readAt`, which allocates a copy per read. Reviewer measured 112 ns per `readByte` vs 0.7 ns for a direct index (one run, synthetic 1 MB ROM, Node 26); about 304 `readByte` and 19 `readWord` call sites pay it. Medium for scan-heavy code, Low elsewhere. | Add a no-copy fast path inside `readByte`/`readWord` (about 10 lines) before any wider typed-reader work. | none |
| 29-4 | Medium | Confirmed as a class | `src/rom/` (about 200 sites; `palette-server.ts:57-70` documents the effect) | `readByte(...) ?? 0` turns "address not in the ROM" into "byte is zero", which `.claude/rules/rom-interpretation.md` calls a fabricated fact. Reviewer counted 197 sites; my single-line grep found 199 of that exact shape. The verifier did not re-count. | Make the typed read return a real "absent" or throw a typed range error handled in one place; migrate site by site, since some zeros are deliberate. | #241 (related) |
| 29-5 | Medium | Plausible | `theia/extension/src/browser/` (7 view widgets: gfx, map, map16, overworld, palette-group, emulator, palette-explorer) | Every widget reloads on any edit for its project; nobody reads the edit event's domain or ranges, so a Map16 sheet reloads on a palette edit. The verifier did not re-grep all seven widgets; my grep for domain or ranges reads in `browser/` found none. | Filter reloads by edit domain through one shared project-view controller (P6 below). | #1105 (stale-reply guard, related) |
| 29-6 | Low | Confirmed | `theia/extension/src/browser/hackbench-contribution.ts:37`, `new-project-dialog.ts:21` | The renderer takes a value, `PROJECT_EXT`, from `src/project/Project.ts`, which imports `fs`, `path`, `crypto`. A bundler may tree-shake it; the verifier rated it Low. | Move `PROJECT_EXT` to `common/` or a pure leaf file; add a `no-restricted-imports` rule for `browser/**` (the repo already has one of this kind in `eslint.config.mjs`). | #261 (class, not exact) |
| 29-7 | Low | Confirmed | `src/project/EditEvent.ts:61-67` | `domainOf` infers the domain from the mask: every op full-word means `map16`, else `palette`. A third word-edit kind (overworld, pointer) would be misreported. Low today; Medium only against a plugin goal. | Persist an explicit `domain` on the layer. | none |
| 29-8 | Low | Confirmed | `src/rom/RomFile.ts:103` (`readAt`), `readAtFileOffset` just above it | Only `offset + length > length` is checked, so a negative `length` returns an empty Buffer, not null. `readAtFileOffset` checks the offset but not the length. Latent: callers pass computed lengths. | Check `length >= 0` and integer in both. | none |
| 29-9 | Low | Confirmed | `src/rom/RomFile.ts:179` (`writeAt`) | No upper-bound check; `Buffer.copy` truncates silently while the version still bumps. Latent: callers write inside the ROM. | Throw when `offset + data.length` passes the buffer. | none |
| 29-10 | Low | Confirmed | `src/rom/PaletteOp.ts:67` | `opFileOffset` always uses `loromToOffset`; `RomFile` honors `mapMode`. Latent: SMW is LoROM. | Pass the map mode through. | none |
| 29-11 | Low | Confirmed | `src/project/ExportPatch.ts:23` | `diffPatches` compares to `min(len)`, so a longer edited ROM loses its tail on the IPS path. Not reachable today (fixed size). | Plant a longer target in a test and make IPS refuse it. | none |
| 29-12 | Low | Confirmed | `src/rom/DataBanks.ts:16` | Value import of `ENTRY_STANDARD` from `objectHandlers/interpret` gives `RomFile` (128 importers) a path into the 5,114-line handler tree. No runtime cycle. | Move the constant into `DataBanks.ts` or a leaf. | none |
| 29-13 | Low | Plausible | `src/project/WorkingRomRegistry.ts:277-300` | `get()` does sync disk work on each call (exists check, directory read, bounded read, JSON parse) on the single backend loop. Not timed. | Time it, then watch `ops/` with `fs.watch` and keep the stamp as fallback. | none |
| 29-14 | Low | Confirmed (code) | `src/project/WorkingRom.ts:351,366,378` | Each edit and each `bytesChangedBy` copies the whole ROM. About 0.33 ms per 1 MB copy (reviewer, one run). Fine for color picks, worth watching for a painting editor. | None now; revisit with a level editor. | none |
| 29-15 | Low | Plausible | `theia/extension/src/browser/palette-inspector.tsx:22-23` | The shipping app imports `src/webview/shared/frameClock.ts` and `hex.ts`, so deleting `src/webview` breaks the Theia build. Verifier did not open it; I did and the imports are there. | Move both files to core or `browser/`. | #261, #1100 |
| 29-16 | Low | Plausible | `src/rom/SmwRom.ts`, `OverworldEntrances.ts`, `LevelCatalog.ts` | A 3-file runtime import cycle; works because every use is inside a function. Not re-run by the verifier. | Move `LEVEL_COUNT` and `findCommonPointer` to a leaf. | none |

## Patterns

- **Missing shared mechanisms, half-built in several places** (the reviewer's main finding; counts are static scans at this commit, not re-run by the verifier):
  - Fact cache: 17 `WeakMap<RomFile>` declarations with 22 `cachedByVersion` calls, plus `ProbeCache`, `SpriteBus` read tracking, and 4 shell reply caches with different keys. One fact store keyed by working-copy version with read-set invalidation would replace them: about 350 lines removed, and edits would recompute only facts that read changed bytes. Depends on #1102 first. Effort L.
  - Project-view controller (P6): all 7 view widgets hand-write the same subscribe and filter code; 18 `++this.x` stale-reply tokens in 8 files. A composition helper would remove about 150 to 200 lines and enable domain-filtered reload (29-5). Effort M.
  - JSON store (P9): 10 JSON-backed stores in `src/project/` each do read, parse, default, write their own way. A shared store would remove 250 to 350 lines and close the registry torn-write cases (#225, #243). Effort M.
  - Typed reader (P1): `readByte` 304 sites, `readAt` 172, `readAtFileOffset` 50, `readWord` 19, direct `.buffer` access 17. A reader with no per-read allocation and no silent absent-to-zero would remove 250 to 400 lines (reviewer estimate). Effort M.
  - Result type (P2): `ok:false,reason` about 126 sites, `status:` 104, class refusals in 3 places. Apply to new code only; plain-words rule becomes a type.
  - Command kinds (P7): the layer union is closed (`'ops'`, `'gfx'`, `'unreadable'`); six `kind` switches. Add an explicit persisted domain and a byte-range kind before any plugin API.
- **Sibling drift:** palette returns where gfx and map16 throw (29-1). `Project.ts` and `OpsStore.ts` bypass `atomicWrite.ts` (#225, #243).
- **Same thing several ways:** `toString(16)` inline 93 times (75 at the 11-05 review); `(err as Error).message` 55 times (about 25 then). An `errorMessage()` helper and a lint rule would stop the growth.
- **Layering holds:** `rom` never imports `project`, and neither imports the shell (0 edges, static scan). The leaks are 29-6 and 29-15.
- **Reachability:** 115 of 272 `src/rom` files (16,031 of 62,021 lines) are reachable from nothing under `theia/` (reference tree, #1100). Any package restructure of `src/rom` (about 104 shipping files and about 1,870 import lines, mechanical) should wait for #1100. Reviewer estimate, not re-run.
- **Over-abstraction in the shipping tree is small:** three notifier files for two events (about 50 lines), `LayerScope 'preview'` declared twice (`WorkingRom.ts:48`, `PatchLayer.ts:36`; the verifier found the reference tree does create it, so only the shipping tree never does), `interpRunner` with 11 positional parameters, `common/index.ts` re-exporting one file.
- **Shell decode modules:** 7 files, 3,980 lines, zero Theia imports, still in `theia/` (D101 ruled core); growing (3,426 at 11-05).
- **Not-yet-ready goals:** a level writer needs a size-changing store and an encoder; a plugin API needs a read-only tracked reader and the `rootDir ../..` debt (#391) fixed; the backend is one thread with no worker.

## Measurements

| What | Number | Evidence scope | Verifier re-ran? |
| --- | --- | --- | --- |
| `readByte` / `readWord` / direct index | 112 ns / 106 ns / 0.7 ns | 5M reads, one run, Node 26, synthetic 1 MB ROM | No (allocation per read confirmed by reading the code) |
| 1 MB ROM copy | 0.33 ms | one run | No |
| Core files reachable from `theia/` | 157 files, 45,990 lines shipping core | static import scan, one commit | No |
| Unreachable core | 115 of 272 files, 16,031 of 62,021 lines | same | No |
| Import edges | 1,856 (1,387 without `import type`); 2 value cycles | same | No |
| `readByte(..) ?? 0` sites | 197 (reviewer), 199 (my grep) | `src/rom`, single-line pattern | No |

## Refuted or downgraded

- "Per-call `romFileOf` copy protects against a hazard the store excludes": overstated. The code comment gives a reason, and `RomFile.writeAt` can still mutate an uncopied buffer. The cost is real; the fix needs a read-only RomFile (29-2).
- "`LayerScope 'preview'` is created by nothing": overstated. The reference tree creates it (`EmulatorPreviewProvider.ts:303,311,318`); true only for the shipping tree. Dropped from the list.
- L-1 (browser imports `PROJECT_EXT`): reviewer Medium, verifier Low (one constant, may tree-shake). Kept Low.
- `DataBanks` to `interpret` was called a type-level import; it is a value import, still no cycle. Kept Low.
- `RomFile` doing disk I/O (`save`/`saveAs`, `RomFile.ts:194-198`): a design note, not a defect; folded here, not listed.
- `domainOf` (29-7): reviewer Medium, verifier Low until a plugin goal exists.
- B-6 (`restoreRedo` order): the reviewer found no bug; not listed.

## Still open from earlier reviews

- 11-13 L9 / #1102: per-call `romFileOf` copy, per-map `RomFile`, caches reset.
- 11-13 D1 / #1100: 87 reference model files and the VS Code tree still counted as core.
- 11-13 D5: `interpRunner` 11 positional parameters (`map-sprites.ts:915-927`).
- 11-13 D7 / #1105: no shared stale-reply helper.
- 11-13 D8: `'preview'` scope never created in the shipping tree.
- 11-13 D9 / 10-17 #2: shell decode modules keep growing in `theia/`.
- 11-13 section 9: 159 relative `../../../../src/` imports and `rootDir ../..` (#391).
- 11-13 section 10: `Project.ts` and `OpsStore.ts` bypass `atomicWrite` (#225, #243).
- 11-13 B2 / B8: registries written non-atomically; the working-copy cache never evicts.
- 11-05: browser imports `PROJECT_EXT` (29-6); three result conventions; four reply caches; `toString(16)` and `(err as Error).message` still growing.

## Not covered

- Internals of `objectHandlers/*`, `sprites/interp/*`, `collision/*` and the 65816 core (only import headers read).
- Widget bodies beyond the subscription and token sites; no Theia build, Playwright or Electron run.
- Whether the read-set proposal is sound for pattern scans (needs a design spike with a mutation test).
- Heap behavior (WeakMap values holding their keys, never-evicting cache): no snapshot taken.
- `src/providers`, `src/webview`, `tools/`, `test/`: counted as importers only.
- The verifier also noted unchecked `length` on `readUpTo` (`RomFile.ts`, near `readAt`), same class as 29-8.
