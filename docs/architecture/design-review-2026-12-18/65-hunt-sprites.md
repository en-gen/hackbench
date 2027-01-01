# Sprite interpreter second pass (hunt)

A second independent read of the sprite interpreter and its Theia caller: `theia/extension/src/node/map-sprites.ts` (1569 lines), `SpriteRunner.ts`, `RevealSearch.ts`, `SpriteDispatch.ts`, `SpriteBus.ts`, `src/rom/cpu/call.ts`, the RunCache code in `Machine.ts`, and its callers. The reviewer wrote probe scripts, and the verifier re-ran one of them (the N1 patch probe). Evidence limits: vanilla USA ROM only, one machine, nothing run in the app, no hack ROM probed except by byte-patching vanilla. The verifier did not re-run the step-count probes. I re-opened the cited code for every kept finding at e6b19d1d and the line numbers hold. No High or Medium finding survived.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 65-1 | Low | Confirmed | `src/rom/sprites/interp/SpriteDispatch.ts:118` | `resolveBlockSpawn` compares the FindFreeSprSlot call to `$02A9E4` exactly, while `checkGetRand` and `checkExecutePtr` accept the FastROM mirror. Patching the JSL bank byte to `$82` in vanilla gives `ok:false`; the verifier reproduced it (vanilla ROM, one machine). It fails closed, so item-block sprites are boxed on such hacks, not drawn wrong. | Compare `mirror(call) !== mirror(ENTRY.findFreeSprSlot)`; the opening-bytes check on the next line already reads the real target. | none |
| 65-2 | Low | Plausible | `src/rom/sprites/interp/SpriteRunner.ts:1147` (with `LineAppearance.ts:29`) | `spawn()` returns a null extent when no pass drew and never looks at `m.refusal`. A rerun that refuses at the moved camera is then counted as "does not appear", so `neverAppears` can be set and the model reset to `first`. No vanilla instance found; needs both edge-camera reruns to refuse. | In `spawn()`, a refusal should make `startsBehind` return `undefined` (the existing "not checked" outcome, which sets `spawnUnchecked`). | none |
| 65-3 | Low | Plausible | `src/rom/sprites/interp/RevealSearch.ts:142`, `theia/extension/src/node/map-sprites.ts:1016` | A spawner that draws only through children counts as hidden. If a reveal rerun refuses, `findReveal` returns `refused` and map-sprites handles it (line 1016) before the companion-draw branch (line 1022), which would have kept the at-rest picture. Latent: no vanilla id from `$00` to `$C8` reaches it (reviewer's probe, level `$105` seed). The 256-pass rerun for `$7A` took 960,195 steps against the 1,000,000 cap, 4 % headroom (reviewer's probe, not re-run). | Test the companion-draw case before the `refused` case, or have `findReveal` return `unrevealed` when `first.chosen` drew through companions. | none |
| 65-4 | Low | Plausible | `src/rom/sprites/interp/SpriteRunner.ts:736` | `readParts` keeps `dy` as 8-bit signed (`s8(... & 0xff)`) while `dx` keeps 9 bits. A part more than 127 px below the anchor, near the level top, wraps to a negative `dy` and is drawn above the sprite. No vanilla sprite found that spans that far. | Refuse or re-center the camera when a part could fall outside -128..127, instead of drawing it on the wrong side. | none |

## Patterns

- Sibling readers disagree on FastROM mirroring: `checkGetRand` and `checkExecutePtr` go through `mirror()`, `resolveBlockSpawn` does not (65-1). One shared "same target after mirroring" helper would remove the risk; a few lines.
- `RunCache` keys are sound in `loadClasses` and `pathMismatches`, which guard the mapper before the cache lookup. `initTableOf` and `grinderDrawsBeforeSnap` skip that guard (see 01-9). The sibling shows the fix.
- Every rerun builds a new `Machine`, so the step cap is per run, not per sprite (see Refuted).

## Measurements

| What | Number | Scope |
|---|---|---|
| 256-pass `more-frames` rerun steps, id `$7A` | 960,195 (cap 1,000,000) | reviewer probe, vanilla, level `$105` seed, one machine; not re-run by verifier |
| Same rerun, ids `$C5`, `$28`, `$61` | 710,328, 679,629, 602,827 | same; not re-run |
| N1 patch probe (vanilla ok, `$82` bank refused, GetRand `$81` still ok) | 3 outputs | re-run by verifier, vanilla, one machine |

## Refuted or downgraded

- N4 (step cap multiplied across reruns, "about 17 times", Low new): verifier says it is the already-filed #1264, and the 17x figure was never measured. Treated as a duplicate, not listed as a new finding.
- N2, N3, N5 stay Low and latent: verifier read the code and agreed with the logic, but no instance reproduces on vanilla.

## Still open from earlier reviews

- 01-1: `notWordTableJump` runs 256 probe calls on every `resolveTables`, uncached (`SpriteDispatch.ts:192-228`).
- 01-8: `onOff` precedence differs between `RevealSearch.ts:124` and `SpriteRunner.ts:563`.
- 01-9: `initTableOf` consults `initCache` before any mapper guard (`SpriteDispatch.ts:268`); `grinderDrawsBeforeSnap` (`LineGuided.ts:216`) has the same gap.
- 41-1: `drawnByParent` (`map-sprites.ts:1532`) draws the whole stream to find one sprite.

## Not covered

`Neighbours.ts`, `InitLatches.ts`, `LevelLoader.ts` and the per-sprite special routines (Rope, Eeries, Ring, Platforms) were read only where these files call into them. No test suite was run. No real hack ROM was probed. The verifier did not audit the same three files.
