# Second bug hunt: Theia node servers and decoders

Reviewed the node side of the Theia extension (`theia/extension/src/node/`): project, palette, gfx, map16, music and emulator servers, their decoders, overworld decode, map block contents, map collision, map details, SPC assets and the change notifiers. The reviewer read every file line by line and ran 12 oracle probes (collision carry vs fresh probe, Map16 write round trips, palette vs Map16 cgram, GFX list vs sheet, music listing paths, all 512 slots through two entry points). Evidence scope: vanilla ROM plus 6 other corpus ROMs, one Windows machine, node only, nothing run in the app. The verifier did not re-run any probe: it read the one new finding's code and searched issues. The probe results in "Disproved" are therefore unverified, and none was shown to go red on a planted defect.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 74-1 | Low | Confirmed | theia/extension/src/node/overworld-decode.ts:156-168 | `decodeAreaView` accepts area 0 because `deriveOverworldAreas` includes it. `decodeOverworldArea` then draws half 1 in area 0's tileset (a 256x224 window), while area 0 is the hub drawn on half 0. The reviewer's probe on the vanilla ROM returned `status: 'ok'`. Only a hand-made RPC call reaches it; the one in-app caller takes areas from the filtered list. | Refuse area 0 in `decodeAreaView` ("area 0 is the Overworld row"), or filter once in a shared area-set helper (41 already proposes one). | none |

No High or Medium finding survived.

## Patterns

- The area-0 filter is done in one place (`decodeOverworldAreas`, `:150`) and missing in its sibling (`decodeAreaView`). One shared `areaSet` helper would remove the mismatch (about 5 lines changed).
- Nine other bugs were rediscovered and are already filed or listed (see "Still open"). They cluster around argument validation at the RPC edge (NaN, negative, fractional, unknown bank, out-of-range variant), which suggests one shared index and enum validator for the servers. The reviewer did not size it.
- Reply caches in `map-block-contents.ts` and `map-collision.ts` key on the working-copy array identity; the reviewer checked that undo and apply give a fresh array, so the key is sound.

## Measurements

| What | Number | Scope |
|---|---|---|
| `listGfxFileInfos` | 13 to 163 ms per ROM | 7 corpus ROMs, one machine |
| `decodeMap16Sheet` | about 56 ms each, none over 1.5 s | all 15 tilesets, both layers, 7 ROMs |
| Collision first probe, cold map | 2.7 to 9.4 s | corpus ROMs, one machine |

Reviewer's numbers; the verifier did not re-run them.

## Refuted or downgraded

- Nothing was refuted. The verifier confirmed 74-1 at the reviewer's Low rating. The nine "rediscovered" items were not re-verified by the verifier; they rest on the earlier reports.
- Thirteen hypotheses the reviewer disproved by probe (collision carry, Map16 write path, frame-0 VRAM aliasing, palette agreement, GFX list vs sheet, Map16 invariants, music listing, no throw on any slot, stale cache after undo, deleted core, L2 wrap loops, indicator arithmetic, notifier leaks) are the reviewer's own and unverified.

## Still open from earlier reviews

- 05-B5 / 21-B-11: reply caches ignore a hand edit of `meta/data-banks.json`.
- 05 (cache table, 21): collision probe resurrected on an S1, S2, S1 toggle; two probes share one `ProbeCache`.
- 21: module-level `latest` lets one window's request cancel another window's probe.
- 07-B1: `decodeMap16Sheet` echoes an out-of-range `paletteVariant`.
- 41-2: `gateQuadrantWrite` ignores `layer` and `which`.
- 07-B2: unknown `bank` throws a TypeError in `loadBank` and `trackSpc`.
- 07-B4 / #241: `romForEmulator` reports an unreadable project as "not located".
- 22-7: `setColor` accepts any ROM address.
- 43-1 / 07: NaN, negative and fractional indexes reach the decoders.
- 07 P1 (Map16 edit returns a 3.5 MB sheet), 07 D4 and 13 B2 (RomFile built without data banks), 05 L10 (FIFO evicts the open map), 22-2 (no-op Map16 edit writes a layer), 21-5 (throwing client aborts fan-out, unproven).

## Not covered

- `map-sprites.ts` and `map-screen.ts`.
- Hack-ROM Map16 edit round trips beyond two ROMs; two corpus ROMs not run.
- WRAM-seed soundness of the collision cache across different maps of one tileset.
- A live Theia connection (per-connection DI scoping, real RPC encoding of `Uint8Array`): read only.
- Whether area 0 has a camera position was not run by the verifier.
