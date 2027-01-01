# Concurrency and order across src/project, theia node, browser, common

The reviewer read the code at origin/develop e6b19d1d with one lens: where two things can interleave (node handlers, edit events versus replies, project switches, two windows, emulator boot, collision probe). The adversarial verifier then ran one synthetic probe (throwing listener plus two `stageLayer` calls on a synthetic project, no ROM) and traced the rest by reading. I opened the cited code for every kept Medium finding and the line numbers hold at this commit (music explorer lines are within one or two of the reviewer's). Nothing was run in the app, no timings were taken, and whether a real RPC notifier throws on a dead socket is unproven. The node side is almost entirely synchronous, so most races are frontend ordering or cross-process.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 21-1 | Medium | Confirmed | `src/project/OpsStore.ts:242` (also `:159-164`) | A layer file is named by file count and staged under a fixed `NNNN.json.tmp`. Probe: two stages at one index share the tmp path and the second overwrites the first. With two app instances (no single-instance lock) one edit is lost after reporting `ok`. A gap in numbering makes `commitLayer` overwrite an existing layer. `appendTo` (redo area) has the same naming. | Index = highest existing prefix + 1; stage with a pid suffix and `wx`; reuse `writeFileAtomic` for the temp half. | #658 |
| 21-2 | Medium | Confirmed | `theia/extension/src/browser/music-explorer-widget.tsx:219-270` (`void this.load` at `:188`) | `load` has no staleness token and no catch. `reset()` clears side maps but not the tree, so for four RPCs the old project's rows stay clickable and play against the new manifest. A throw is an unhandled rejection with the tree never replaced. Two overlapping loads mix `refusals` and `provenance`. | Generation counter as in `MapExplorerWidget.load`; show a "Loading" row in `reset`; try/catch to a message row; build side maps as locals and assign at the end. | #248 |
| 21-3 | Medium | Confirmed | `src/project/WorkingRomRegistry.ts:394-406`, `:45` | After the project's own write, `stamps` still holds the old key, so each `get()` takes the slow path (read and parse every file in `ops/` and `ops/redo/`) until 2 s after the last write. Own writes never call `stamps.set` (only `:347` and `:404` do). Cost scales with layer count and the fan-out of follow-up RPCs; no timing run. | After a successful own `persist`, `undo` or `redo`, record the new stamp directly. Keep the racy window for foreign writes only. | none |
| 21-4 | Medium | Confirmed | `theia/extension/src/browser/map-view-widget.tsx:383-386` (also Map16 `:225`, GFX `:190`, overworld `:88`, palette views) | Every `onEdit` event makes each open widget refetch in full (the map view sends six or more RPCs). Only the emulator debounces. A held Ctrl+Z multiplies this by key-repeat rate and widgets open. Tokens drop stale replies on the client, but the node has already computed them. No measurement. | One trailing coalescer (microtask or 16 ms) in `ProjectContext.onEdit`, and use the event's `domain` to skip unaffected widgets (no subscriber reads it today). | none |
| 21-5 | Low | Confirmed (logic), trigger Plausible | `src/project/WorkingRom.ts:206-214`, `:320-323`; `src/project/WorkingRomRegistry.ts:453-456`, `:394-406` | `invalidate` fans out with no try. A throwing listener (for example a dead connection not yet released) leaves the layer in memory, not on disk. Probe: `setWord` returns `stale`, then `get()` returns ok with 1 memory layer and 0 disk layers, because the stamp fast path hides it. Undo then fails with `io-error`. Also applies to `undo`, `redo`, and to the rollback `pop` in `persist` (`:~490`), which can skip `restoreRedo` and `stamps.delete`. | Isolate each listener (try/catch, log) in `invalidate`, or fire after `persist` succeeds; `stamps.delete` in the catch paths. | none (earlier B1 holds the first half) |
| 21-6 | Low | Confirmed | `theia/extension/src/browser/music-explorer-widget.tsx:458-481`, `:490-509`, `:525-530` | `playTrack` and `playSfx` have no ticket. A track whose RPC resolves after Stop still plays, and a project switch does not stop playback. The comment at `:451-455` (play must run inside the click) is contradicted by the await before `play`. | `playTicket` bumped before the RPC, in `stopPlayback` and on project change; compare before `play`. Fix the comment. | #1260 (related) |
| 21-7 | Low | Confirmed | `src/project/WorkingRomRegistry.ts` `get` area; `map-sprites.ts:1302`, `map-block-contents.ts:272`, `map-collision.ts:54`, `map-collision.ts:78` | Reply caches are keyed by working-copy bytes only, but `data-banks.json` is re-read on every `get()` and `useBanks` clears only the screen model cache. After a hand edit of banks, sprites, block contents and collision replies stay stale until the next edit. `collisionRefusal` builds its `RomFile` with no banks. | Fold the banks into the cache keys, or have `useBanks` clear all four caches. | #766 |
| 21-8 | Low | Confirmed (trace) | `src/project/map-collision.ts:120-123`; `theia/extension/src/browser/map-view-widget.tsx:579-581` | Collision probe state (`latest`, `inflight`) is module-level, so another window asking for a different state of the same map supersedes the probe. The client drops `stale` on the comment "its push is on the way", which is false for foreign supersession. The overlay stays blank. Needs two windows, same map, different state. | Key supersession by client, or retry once on `stale` when `generation` is unchanged. Fix the comment. | none |
| 21-9 | Low | Confirmed (trace) | `theia/extension/src/browser/hackbench-contribution.ts:317-359` | Open Recent refreshes can overlap and register the same `recent-N` ids. Theia ignores the second registration, so mostly duplicates, with a label/handler mismatch only if the list changed between reads. The Clear action is never unregistered. | Serialize through one promise chain or a generation check; track the Clear action's id. | #204 (related), earlier B4 |
| 21-10 | Low | Confirmed | `theia/extension/src/browser/emulator-driver.ts:217,222,338,360-380` | `dispose()` during an in-flight `boot()` leaves `booting = true` until the old boot's `finally`, so a `boot()` in that window throws "already booted or booting". The widget's `busy` hides it. | `booting` holds the id of the live boot, cleared only when it matches `bootGeneration`. | none |
| 21-11 | Low | Confirmed, overstated | `theia/extension/src/browser/spc-playback.ts:114-158` | A failed SPC engine load is cached forever (`loading` never cleared on null). The assets come from the local backend, so a "network blip" is unlikely; a backend restart or missing asset is the realistic trigger. | `this.loading = null` when resolving null. | none |
| 21-12 | Low | Plausible | `theia/extension/src/browser/map-explorer-widget.tsx:790` | A superseded `load` inside `performWrite` returns early; the next queued group edit then mutates a stale `this.groups` and `setMapGroups` overwrites the first edit. Needs edit, reload, edit inside a few hundred ms. | `load` returns whether it applied; `performWrite` awaits the newest load, or applies the written list first. | none |
| 21-13 | Low | Plausible | `theia/extension/src/browser/hackbench-contribution.ts:477` | `editProperties` assigns `context.current` after up to five awaits without checking the open project; a project opened meanwhile is flipped back. Narrow (modal dialog). | Compare `manifestPath` before assigning. | none |
| 21-14 | Low | Plausible | `src/project/WorkingRomRegistry.ts:186-192`, `:350` | Hand-rolled registry fan-outs are bare loops; one throwing listener can fail a stranger's `get()` and leave later connections unsubscribed from the new copy. No proof any listener throws. | One `safeEach` helper, shared with 21-5. | none |
| 21-15 | Low | Plausible | `theia/extension/src/browser/map16-view-widget.tsx:695-716` | `editField` drops its optimistic value on the edit reply, but the edit event (which arrives first) already started a newer reload, so the old sheet may paint for one round trip. Whether a frame paints is unproven. | Delete the pending key when a sheet containing the value is applied. | none |
| 21-16 | Low | Plausible | `theia/extension/src/browser/edit-stack-contribution.ts:127-141`; `zoom-controller.ts:66,312`; `gfx-view-widget.tsx:101,182` | Two small stale-state holes: edit-stack `refresh` assigns state after an await with no project check and nothing refreshes after a reconnect (menu state only); the shared GFX `ZoomController` keeps one `anchorCentre`, so with two GFX tabs the clicked tab may not arm. | Compare `manifestPath` after the await and refresh on reconnect; pass the anchor per call. | none |
| 21-17 | Low | Plausible | `src/project/WorkingRomRegistry.ts:277-309`, `:61-67`; `src/project/emulator-server.ts:78-90` | Unprofiled costs: every RPC re-reads the manifest, stats every layer and re-reads `data-banks.json`; `romFileOf`/`smwRomOf` copy 4 MB per call; the emulator copies and hashes the ROM on every refresh. | Cache by manifest mtime; a version counter in `WorkingRom` instead of a digest. | earlier D6 |

## Patterns

- Five or six spellings of "latest wins": `reloadToken` (GFX view, Map16, overworld), `requestToken` (palette view and explorer), `loadGeneration` (map explorer), `generation`, `startSeq`, `collisionSeq` (map view), `refreshGeneration` (emulator), `outcomeGen` (search). Sites with none: music explorer `load` and `playTrack`, GFX explorer `load`, edit-stack `refresh`, `refreshRecentMenu`, `show`. One small `Latest` ticket helper would make a missing check visible. Closes 21-2, 21-6 and 21-16 by construction. Earlier D7.
- Two fan-out styles: Theia `Emitter` (isolates a throwing listener) versus bare `Set` loops in `WorkingRom`, `WorkingRomRegistry` (3 sites), `PropertiesModel`, `FramePlayer`, `ZoomController`. A three-line `safeFire` in `src/project` (which cannot import Theia) fixes 21-5 and 21-14 at the source.
- The edit event carries `domain` and coalesced `ranges` (`EditEvent.ts:39-42`) but no subscriber reads it. Using `domain` to skip unaffected widgets is a cheap cut to 21-4.
- Rollback by compensating call: `setWord` and `setGfx` run `append` then `persist`, and `pop` on failure, so clients see two events for an edit that never existed. Validating before applying, or firing after `persist`, removes the extra events and 21-5.
- `persist` and the `undo`/`redo` compensation are three variants of stage, clear, commit with different rollbacks; a small ordered-undo `transaction` helper could drop about 60 lines (reviewer estimate, not measured).
- Floating promises: ESLint has no `no-floating-promises` (no type information), so every `void this.load(...)` rejection is unhandled. Turning the rule on with `void` as the opt-in would find them.
- Missing tests that need only synthetic fixtures: a listener that throws, the stage-name collision in `OpsStore`, `loadCollision` receiving a foreign `stale`, overlapping music `load`.
- Comments that state a rule the code breaks: `music-explorer-widget.tsx:451-455`, `map-view-widget.tsx:579-580`, `map-sprites.ts:1295-1299` ("nothing here needs invalidating").
- Order guarantee verified by trace: `WorkingRom.invalidate` fires synchronously, the notifier sends the event on the same channel before the edit's reply, so clients always see the event first. Widgets with tokens (palette group view, GFX view, Map16 reload, overworld, map view loaders) are safe; the reviewer found these and the emulator boot, pump, frame player, search debounce and preview sequence guards sound.

## Measurements

| What | Number | Evidence scope |
|---|---|---|
| Probe: throwing listener, then `get()` | `stale`, then ok with 1 memory layer and 0 disk layers | Verifier re-ran; synthetic project, one machine, no ROM |
| Probe: two `stageLayer` at one index | same tmp path, second write replaced the first | Verifier re-ran; synthetic project, one process |

No timing or counts were measured for 21-3 or 21-4; the costs are traced, not timed.

## Refuted or downgraded

- B-1 (phantom layer): reviewer Medium, verifier Low-Medium. The logic is confirmed but the trigger (a notifier that throws on a dead socket) is unproven. Kept as Low.
- B-3 (Map16 optimistic value): reviewer Medium-Low, verifier Plausible Low. Whether a frame paints the old sheet is unproven.
- B-5 (play after Stop): reviewer Low-Medium, verifier Low.
- B-6 (collision stale): reviewer Low-Medium, verifier Low (needs two windows).
- B-7 (`editProperties`): verifier called it overstated; the dialog is modal and the window is a few RPCs. Kept as Low, Plausible.
- B-10 (New slot `startSeq`): downgraded to a nit; only `data-start` is wrong, read by tests.
- B-15 (SPC load cached): confirmed but overstated; "network blip" is unlikely because the assets are served locally.
- B-17 (frame meter unbounded): downgraded to a nit; over a day it is about 345k samples and a few ms twice a second.
- B-18 (closed tabs issue RPCs), B-20 (GFX save versus "Don't Save"), P-6 (idle rAF loop), P-7 (Map16 timer when hidden): nits (one frame of waste, cosmetic message, cheap loop, a user-started Play timer). Folded here, not listed.
- B-19 (`onFrame` can kill the pump): verifier skipped it; the reviewer agrees `onFrame` cannot throw today. Dropped as a bug, only a hardening note (re-arm `requestAnimationFrame` before calling `onFrame`, as `controller-session.ts` does).
- P-1 reviewer Medium: verifier agrees but says Low-Medium unless layer counts reach the hundreds. Kept Medium (21-3) because a palette drag makes one layer per gesture.

## Still open from earlier reviews

- B1: a listener that throws makes an edit report stale. Present at `WorkingRom.ts:320-323`; 21-5 adds the stamp consequence.
- B2: no single-instance lock, registries written non-atomically (`RomRegistry.ts:136-141`, `RecentProjects.ts:111-114`). 21-1 is a second surface.
- B4: Clear Recently Opened accumulates (`hackbench-contribution.ts:352-357`). See 21-9.
- B5: GFX explorer `load` has no error handling or token (`gfx-explorer-widget.tsx:193-195`).
- B6: music play race. Mostly mitigated by in-order replies; the hole is 21-6.
- B7: collision probe not abandoned after a registry rebuild (`project-server.ts:188`).
- B8: registry never evicts; `lastByPath` keeps last bytes per path (`map-collision.ts:56`).
- D6: `onChanged` means three things; widens 21-17.
- D7: every widget hand-rolls tokens; see Patterns.

## Not covered

- Line-by-line of `map-sprites.ts`, `map16-decode.ts`, `overworld-decode.ts` (checked only for module-level state and awaits).
- Whether Theia's browser transport throws on a notification to a closed socket (the trigger for 21-5 and 21-14).
- `ProbeCache.validate` seed-dependency correctness (earlier B14).
- Playwright specs, and whether any asserts the Map16 flicker.
- `Project.ts` `updateProject` and `ProjectMeta`/`MapGroups` read-modify-write across processes.
- `hackbench-frontend-module.ts`, dialogs and the other contribution files beyond their await sites.
