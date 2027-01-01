# Completeness critic (files no earlier pass mentioned)

The reviewer listed every tracked file under src/rom, src/project, theia/extension/src, tools and .github (492 non-binary files) and counted, by basename, how many earlier findings files mention each. 115 files (13,207 lines) had zero mentions. The reviewer read about 1,300 lines of those line by line (SwitchArt, SwitchAlternates, MarioStartPos, PaletteAnimationView, timing, CgramOracle, ThreePlatforms, SpriteSeed, Neighbours, scroll/setup.ts, controller-settings, pixel-image-button-model). The verifier re-read the cited lines; no probes or measurements were run by either. Evidence limits: static reading only, nothing built or run; the basename match can miss files covered by a directory glob and can false-match common names; about 100 of the 115 zero-mention files are still unread. No High or Medium finding survived; nothing here reaches users.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 50-1 | Low | Confirmed | src/rom/SwitchAlternates.ts:96 | Compares two 1 KB pixel arrays by copying both into Buffers for every single-switch subset of every switch-following tile. It is also the only Node `Buffer` use in an otherwise Node-free core file. Cost is a few hundred small allocations per Map16 decode (reviewer's estimate, not measured). | Compare the views with a plain loop or `Buffer.compare` on views. | none |
| 50-2 | Low | Confirmed | src/rom/SwitchArt.ts:48 | Builds a base64 string of every tile image per vote just to key a tally. Runs once per working-copy version, so the cost is small (not measured). | Hash once or compare bytes. | none |
| 50-3 | Low | Plausible | src/rom/scroll/setup.ts:116-227 | The four bodies for cmd $08 and cmd $03 (Layer 1 and Layer 2) repeat the same eight lines and differ only in table addresses and the target field. A copy-paste address slip is possible. The verifier did not re-read this in depth. | One `stepSum(rom, typeTable, stepTable, bits, next)` helper, about 40 lines removed. | none |
| 50-4 | Low | Confirmed | src/rom/scroll/setup.ts:253 | The doc comment says the function handles cmds $00, $01, $03, $08, but it also handles $02 and $0E. | Update the comment. | none |
| 50-5 | Low | Confirmed | src/rom/scroll/setup.ts:290 | `case 0x09: break` and `default: break` are identical empty branches. | Delete the case or comment why $09 is a deliberate no-op. | none |
| 50-6 | Low | Confirmed | theia/extension/src/browser/controller-settings.ts:176-180 | One malformed stored player drops both players, and `selectedPlayer` is hard-coded to 0 or 1 while `PLAYER_COUNT` is a constant. Harmless at 2 players. | Keep the valid player; derive the selected index from `PLAYER_COUNT`. | none |
| 50-7 | Low | Confirmed | src/rom/sprites/interp/SpriteSeed.ts:83 | `SPRITE_SEED` is an exported mutable object. The only importers (SpriteRunner.ts:1188, YoshiWings.ts:95) pass it to `withSeed`, and no mutation site exists. Hardening only. | Deep freeze or `as const`. | none |

## Patterns

- Copy-paste bodies in src/rom/scroll/setup.ts: 4 bodies share one 8-line shape (50-3). A helper removes about 40 lines and the address-slip risk.
- Small cleanups folded here: stale comment and duplicate empty branch in setup.ts (50-4, 50-5).
- CgramOracle.ts has no product caller (only tools/scripts/check_cgram.ts and its own test). The reviewer did not run its test; the "oracles must be able to fail" rule is met on paper only.
- Reviewer's checks that came out clean: ThreePlatforms `loaderRouteIntact` branch offsets, MarioStartPos table bounds, and the scroll cmd $08 Layer 1 body against SMWDisX bank_05.asm:4814-4844.

## Measurements

None. The Low cost claims in 50-1 and 50-2 are estimates from reading.

## Refuted or downgraded

- Reviewer cited SpriteSeed.ts:279 for `SPRITE_SEED`: the file is 126 lines and the symbol is at :83. Finding kept as a hardening nit only (no mutation site).
- Reviewer's "floor of negative slack rounds the wrong way" at pixel-image-button-model.ts:224: the real code is at :42, and it is the documented caller-bug path (the file's own comment says the math only has to avoid NaN). A 1 px asymmetry in a case the code already calls a bug. Dropped.
- The reviewer's CgramOracle note was informational, not a defect. Not listed as a finding.
- The "no new bug survived" claim says nothing about the ~100 unread files; it is not evidence they are clean.

## Still open from earlier reviews

Not re-checked by this lens.

## Not covered

- src/rom/model/sprites/appearances/* (about 25 files, ~2,500 lines), sprites/behaviors/*, CompositeSprite.ts; src/rom/model/tiles/behaviors/*, Tile.ts, palette/DynSpritePalette, PaletteFactory, Palette.
- src/rom/scroll cmd01, cmd02, cmd0b, cmd0c, cmd0e; render/OverworldComposite.
- tools/mesen/*.lua (about 1,700 lines), tools/scripts/capture_*.ts, spriteReport, hackSweep*, hackSurvey, rom-window-probe, gen-app-icon, run-lock.mjs, tools/perf/*.mjs, statusBarMask, fgGateMaps.
- About 15 other zero-mention files under theia/extension/src (about 360 lines) and .github/ISSUE_TEMPLATE/*.yml.
- Files with exactly one mention were not audited for depth. The earlier waves' own "Not covered" lists (sprite engine handlers, loaders, project read-modify-write, widget bodies, most tests and docs, reference tree) also stand; nothing was built or run.
