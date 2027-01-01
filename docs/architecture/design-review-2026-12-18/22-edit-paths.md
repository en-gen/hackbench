# End-to-end edit paths (mouse event to bytes on disk and back to every view)

The reviewer traced every editable domain (palette colors, Map16 quadrant fields, GFX pixels, undo and redo, project metadata, map groups, track aliases) from the widget gesture through the RPC, `WorkingRomRegistry`, `WorkingRom`, `OpsStore`, the edit event and each subscribing view. Map, Overworld, Music and SFX have no edit path; they are readers. Method: code read plus four timing probes (esbuild bundles run with node) on the vanilla ROM and one 4 MB hack. The verifier re-read the cited code, re-ran the 500-edit probe and the no-op probe, grepped callers and searched issues. Evidence limits: one machine, Node on Windows, warm JIT, single runs; JSON length stands in for wire size; nothing was run in the app; no Playwright. Line numbers were rechecked at e6b19d1d for the findings below.

## Findings

No High finding survived: the verifier downgraded the one High to Medium.

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 22-1 | Medium | Confirmed | `src/project/WorkingRomRegistry.ts:394-406`, `:473-497` | After the registry's own write the layer stamp is never refreshed, so for 2 s every `get()` re-reads and re-parses every layer file; cost grows with stack size. Verifier rerun (4 MB hack, 500 palette edits in a row, one machine): edit 500 = 302 ms, `get()` in the window = 136 ms, after the window 14 ms. At 50 layers the cost is small. | After `commitLayer`, undo and redo succeed, restamp with the new key (memory is what was just written). Cache the per-entry layer list so `sameLayers` is not recomputed. | none (design review 11-13 item 2.6 has the 2 s part) |
| 22-2 | Medium | Confirmed | `theia/extension/src/node/map16-decode.ts:741-755`, `src/project/WorkingRomRegistry.ts:433-461` | A Map16 edit to the value already there returns `ok`, writes a layer, adds an Undo step that changes nothing, and `clearRedo` destroys a real redo history. Probe: `$2CFC -> $2CFC` ok, stack length 1 (verifier reran). The GFX half (strokes equal to the ROM pixel) is code-read only. | Registry-level `unchanged` status: compare masked new to current for every op and skip append, persist and `clearRedo`. For GFX, drop pixels equal to the sheet pixel before sending. | none |
| 22-3 | Medium | Confirmed | `theia/extension/src/node/map16-server.ts:71`, `theia/extension/src/node/palette-server.ts:52` | Edit replies build a full view payload (Map16 sheet 3.7 MB JSON, palette about 1000 cells) that the widget always drops because the event refetch wins the token. About 4 animation phases of 683 KB each are most of the Map16 payload (probe, vanilla, tileset 0). | Edit RPCs return status plus undo state only; views fetch on the event. Send animation phases lazily. | none (design review 11-13 item 2.7) |
| 22-4 | Medium | Confirmed | `theia/extension/src/browser/edit-stack-contribution.ts:52`, `palette-group-view-widget.tsx:61`, `palette-explorer-widget.tsx:187`, `gfx-view-widget.tsx:190`, `map16-view-widget.tsx:225`, `map-view-widget.tsx:383`, `overworld-view-widget.tsx:88` | Every `onEdit` subscriber refetches on every edit. Nothing in `browser/` reads `event.data.domain` or `.ranges`, so a Map16 click triggers a GFX sheet decode and a palette tree rebuild. | Relevance table domain to views (palette: palette, gfx, map16, map, overworld; map16: map16, map; gfx: gfx, map16, map, overworld) as a cheap first step. | none (design review 11-13 item 2.3) |
| 22-5 | Medium | Confirmed | `theia/extension/src/browser/music-explorer-widget.tsx:601`, `music-explorer-contribution.ts:69` | Alias rename has no try/catch and callers use `void`. `cleanAlias` throws over 64 characters (`src/project/Aliases.ts:74-75`), so a long name gives an unhandled rejection, no message, and the tree is not reloaded. | Add `validateInput` for length and a try/catch with an error message, as the map groups rename does. | none |
| 22-6 | Medium | Confirmed | `src/project/Project.ts:378-384` | Metadata save rewrites the manifest with plain `fs.writeFileSync`. A kill mid-write can leave a truncated manifest, and every `get()` opens it, so the project would not open. Mechanism only; not reproduced. `atomicWrite.ts` already exists. | Use `writeFileAtomic` for the manifest. | #243 |
| 22-7 | Low | Plausible | `theia/extension/src/node/palette-server.ts:44-53` | `setColor` passes the address straight to `setWord`; no check that it belongs to a palette table, unlike Map16, which derives it server-side. Bad addresses report as `stale`. The only caller passes DTO addresses, so no reachable bad input today. | Gate in the server: accept only addresses the stock tables own; return `refused` for bad ones. | none |
| 22-8 | Low | Confirmed | `src/project/WorkingRomRegistry.ts:592`, `:629` | The rollback after a failed undo or redo write calls public `working.redo()` or `working.undo()`, which can re-fold for GFX and fire an extra event. A throw is theoretical because it re-applies a layer just removed from a valid state. | Snapshot the pre-state and restore it with one event. | none |
| 22-9 | Low | Confirmed | `theia/extension/src/browser/map-explorer-widget.tsx:779` | `performWrite` awaits `setMapGroups` outside try/catch, so a transport error rejects to the callers. Backend returns `invalid` for expected failures, so it needs a transport error. | try/catch with an error message in `performWrite`. | none |
| 22-10 | Low | Confirmed | `theia/extension/src/browser/gfx-view-widget.tsx:190-191`, `:328-335` | GFX Save fetches the sheet twice (event reload plus explicit `reload`): one extra 21 ms decode and 43 KB per Save (vanilla, one machine). | Keep only the event reload, or skip it while `saving`. | none |
| 22-11 | Low | Confirmed (latent) | `src/rom/PaletteOp.ts:85` | A partial mask write puts `new & mask` over both bytes, so bit 15 is zeroed while the stale check ignores it. Needs a ROM palette word with bit 15 set; normal tables do not. | `out = (cur & ~mask) | (word & mask)`. | none |
| 22-12 | Low | Plausible | `src/project/OpsStore.ts:159-164`, `:239-243` | Redo push is an unstaged write, and the next layer index is the file count, so a gap can make a rename overwrite a layer. | Next index = max existing + 1, assert free, reuse atomic write. | #243, #666 |

## Patterns

- Validation sits in three places: palette client only (address) plus backend compare, Map16 a server gate that derives the address, GFX the server fold. A shared gate signature `(rom, request) -> ok | refused` would remove the palette gap (22-7).
- Setword and setgfx share a copy-pasted tail (id scheme, redo save, append, persist). One `WorkingRomRegistry.commit(manifest, build)` would replace two tails (about 30 lines) and give one place for the `unchanged` check (22-2) and the restamp (22-1).
- Frontend: six widgets each hand-roll stale-reply token, subscription, hidden pause and restart guard. A `ProjectView` base or mixin (#1105) is the named pattern. Variants seen: `requestToken` (palette), `reloadToken` (GFX, Map16, Overworld), `generation` plus seq (Map view). Restart guard exists in the palette tab only.
- Error policy for non-byte edits differs three ways: toast listing what applied (properties), unhandled (aliases), toast (groups). Reload policy also differs three ways.
- Folded Low items: the edit-stack refresh has no stale token (two overlapping refreshes could leave `canUndo` wrong, unlikely in an in-order backend); Map16 optimistic value is deleted by key only, so two quick edits of one field flicker for about one round trip; `registry.get()` costs about 3 ms warm and runs 2 to 4 times per edit RPC (unmeasured by the verifier); no resync after a backend restart (earlier B3).
- Event timing: the event fires inside `append`, before the layer is on disk; safe today because the server is single threaded, so a refetch runs after persist or rollback.

## Measurements

| What | Number | Evidence scope |
| --- | --- | --- |
| 500 palette edits, 4 MB hack: edit 500 | 246 ms (reviewer), 302 ms (verifier rerun) | one machine, single run each; trend is linear, not a benchmark |
| `get()` with 500 layers, inside 2 s window / after | 122 ms / 10 ms (reviewer); 136 ms / 14 ms (verifier) | same |
| First palette edit | 19 ms warm, 81 ms cold (reviewer); 56 ms (verifier) | trend holds, numbers vary |
| Map16 sheet decode and JSON | 63 ms, 3.7 MB | reviewer only, vanilla |
| GFX sheet decode | 21 ms, 43 KB | reviewer only, vanilla |
| `setGfx` one pixel / undo / redo | 35 / 6.6 / 33 ms | reviewer only, vanilla |
| `gateQuadrantWrite` | 5.9 ms | reviewer only |
| `registry.get()` warm | 3 ms | reviewer only; verifier did not remeasure |

## Refuted or downgraded

- E1 (22-1) rated High: verifier says Medium. The scaling is real, but 500 layers is an extreme stack and the 2 s window is already in design review 11-13.
- E3 (22-7) rated Medium: Low. No reachable bad input; only the palette widget calls it.
- E6 (22-8) rated Medium: Low. The rollback re-applies a layer from a valid state, so a throw is theoretical; the extra event and refold cost occur only on a disk failure.
- E8 (22-9) rated Medium: Low. Expected failures come back as `invalid`; only transport errors reject.
- E10 to E16 and E13: verifier rated all Low (E10 nit); E11, E12, E15, E16 were not traced or re-measured and are folded above.
- E5 and E4 are duplicates of earlier review items 2.3 and 2.7; only the measured detail is new.

## Still open from earlier reviews

- 2.1: whole-ROM copy on every edit, undo and `romFileOf` (3 copies per Map16 click).
- 2.2 / #1102: caches key on the new array identity and all miss after each edit.
- 2.3: edit event `domain` and `ranges` read by no view (22-4).
- 2.4: Map view `refresh()` drops all screens on every edit.
- 2.6: stamp re-parse window (22-1).
- 2.7: edit reply discarded (22-3).
- D6: `ProjectContext.onChanged` means three things.
- D7 / #1105: each widget hand-rolls token, subscription, pause, restart guard.
- D8: the `preview` layer scope is dead.
- B1: a throwing listener leaves the layer live but unpersisted.
- B2 / #225 / #243: non-atomic writes (22-6, 22-12).
- B3: no restart resync.
- B7: collision probe abandon check compares the old `WorkingRom`.
- GFX fold copies the ROM tail about 50 times; export counts changed bytes per byte.

## Not covered

- Map, Overworld and level editing: no edit path exists; only reader repaint was checked.
- Playwright behavior, a real Theia run, true wire size over msgpack.
- Internals of the GFX, Map and Music explorers beyond their edit subscriptions; `GfxArena` and `GfxTable` internals.
- The verifier did not trace the edit-stack stale-reply case, the Map16 optimistic flicker or the restart resync.
