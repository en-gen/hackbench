# What HackBench does on real ROM hacks

Reviewed at origin/develop e6b19d1d: the backend ROM functions (map tree, Layer 1 model, sprites, palettes, GFX, Map16, overworld, music) were called the way the servers call them, on vanilla, a Lunar Magic resave of vanilla, and four real hacks (Grand Poo World 2 1.1, GrandPooWorld_V1.2, Invictus 1.0, Seven_Vanilla_Levels). The reviewer wrote byte-dump and timing probes; the verifier re-ran a byte scan and the 64-map timing probe. One machine, Node v26, one run each, so timings are indicative. Nothing was run in the app, nothing was compared against an emulator, and the "next gate" numbers come from probe-only patched copies of the hacks (hypothetical ROMs, kept outside the repo). One personal hack was excluded by the corpus list and not touched.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 45-1 | Medium | Confirmed | `src/rom/model/L1Model.ts:52` (`NO_L1_CHECK`, used at :64); `src/rom/LevelTableGate.ts:266` (`BOSS_CHECK`, used at :304) | The 15-byte boss-mode check pattern matches vanilla once (file offset 0x283B8) and matches 0 times on all four hacks, so 0 of 512 maps build on every hack (vanilla: 488 of 512, 24 boss arenas refused by design). All four hacks carry the same Lunar Magic hook (`JSL $0FF7F0 / NOP`) at that site. Verifier byte scan, one run, 5 ROMs. | Accept the JSL form when the target's tail is the stolen instruction and the target never writes $1925. The second hook at $0583AD (361-byte body) needs a write-set proof first; the repo's CPU interpreter could list the writes. Normalize the FastROM bank bit in the same change. Unproven, not built. | #327, #776, #620 |
| 45-2 | Low | Plausible | `theia/extension/src/node/map16-decode.ts:635` vs the map screen path | The Map16 sheet shows the "level GFX list is Lunar Magic's, stock ones unverified" note (30 of 30 sheets on each hack) but map screens never call `levelGfxAssignmentNote` (`src/rom/GfxLoader.ts:370`). On probe-patched hacks 0 of 488 screens carry it. Latent: gate 45-1 refuses first. | Ship the note with the fix for 45-1, so clearing the gate does not give an unqualified vanilla-looking map. | none |
| 45-3 | Low | Confirmed | `theia/extension/src/node/map-sprites.ts:1369`; `src/rom/SmwRom.ts:286` | When the sprite pointer site gate refuses, `getLevelSpritePointer` returns null and drops the gate's reason, so the user sees "No sprite data at the pointer for slot N" instead of the real cause. Traced, not reproduced; unreachable until 45-1 is fixed. | Have the caller read `readSpritePointerSite` and pass its reason as the detail. | none |
| 45-4 | Low | Confirmed | `theia/extension/src/node/map-screen.ts:579` | A fresh `RomFile` per model get defeats the per-RomFile scan caches, so cost scales with ROM size: 64 cold maps took 1299 ms on vanilla, 8058 ms on patched GPW2 (4 MB, 6.2x), 3611 ms on patched GPW12 (2 MB, 2.8x). Verifier re-run, one machine, one run each, patched copies only. About 92 percent of the reviewer's profile was `findInBytes`, about 17 whole-ROM scans per map. Latent now, Medium once 45-1 is fixed (full 512-map sweep 82 to 89 s on 4 MB hacks vs 12 s vanilla, reviewer figure, not re-run). | One `RomFile` per bytes identity, as already proposed. | #1102 |

## Patterns

- FastROM bank-bit handling is per site (`mirror()` in `src/rom/LevelTableGate.ts`) instead of in `BytePattern` or `RomFile`. Three of four hacks (GPW2, Invictus, SVL) are FastROM ($30 map mode, `$8086FA` calls, bank bytes $85). One normalization layer would remove a class of gate failures; size not estimated.
- A shared "stolen-instruction hook" matcher (JSL to a target whose tail is the stolen bytes and which never stores to the protected addresses) would serve the boss check, the overworld camera hook and the existing Lunar Magic index routines (`INDEX_ROUTINE_A/B`, `BANK_ROUTINE`) as one pattern instead of one byte table each. The reviewer found the same hook on all four hacks, so one recognizer unlocks all four. Lines saved not estimated.
- Wall order behind gate 1 (probe-patched copies, not the real hacks): Layer 2 uploader dispatch (`src/rom/L2UploaderTable.ts:32`, 4 of 4 hacks; the three stock routines are relocated to bank $1F), then overworld camera read (4 of 4; `OverworldAreas.ts:70`), music upload call (3 of 4, AddmusicK; refusal text is accurate and should stay), sprite pointer site (GPW2 and Invictus, custom third-party code), level start, tree byte at $05D7CB, Layer 3 hooked code (58 of 488 maps GPW2). Plan these with 45-1 so clearing it does not become a silent-wrong risk.

## Measurements

| What | Number | Scope | Re-run by verifier |
|---|---|---|---|
| Maps that build, unpatched | vanilla 488 of 512; each of 4 hacks 0 of 512 | one run, one machine | Yes (byte scan of the gate pattern: 1 hit vanilla, 0 on hacks) |
| 64 cold model builds | vanilla 1299 ms, GPW2 patched 8058 ms, GPW12 patched 3611 ms | probe-patched copies, one run | Yes |
| Per-map cold build | 168 to 181 ms (4 MB), 86 ms (2 MB), 39 ms (1 MB), 24 ms (vanilla) | patched copies, one run | No |
| GFX list | 131 and 133 ms on 4 MB GPW2 and Invictus; 19 ms vanilla | unpatched, one run | No |
| Tree, palettes, first Map16 sheet | tree 54 to 214 ms, palettes 2 to 10 ms, Map16 38 to 134 ms | unpatched, one run | No |

## Refuted or downgraded

- Reviewer called gate 45-1 new: it is already filed as #327 and #776 (and #620 for the SA-1 variant). The per-gate counts and the shared-hook observation are the new part.
- "8x" cold-build cost on 4 MB hacks: 8x is the ROM size ratio; measured is about 6.2x (8058 vs 1299 ms). Real only after the gate clears.
- "Duplicate byte dump in two tree notes" (`src/rom/MapTree.ts:308`, `:355`): overstated, they are two notes with different opening and closing text sharing one quoted dump. Cosmetic, folded here.
- Palette animation view has no hack caveat: reviewer's own inference, verifier did not check; left as not covered.
- B10, B11, B12: not reproduced on the corpus (no differing sprite handler pointers for descriptor sprites; the one differing table byte is a code byte; L3 range stays 40 to 43). B13: half fixed (animation note present), half latent (45-2). Evidence: four hacks only.
- Reviewer's claim of no confident vanilla-shaped wrong answer: holds only because gate 45-1 refuses everything first; the protection is accidental, not designed.

## Still open from earlier reviews

- P1 (13-patterns.md) and E4 (20-measure.md): per-call `RomFile` defeats the scan caches, now shown to scale with ROM size (see 45-4).
- Reviewer item E-item 8 in 20-measure.md: `listGfxFileInfos` 130 ms on 4 MB hacks.
- B13 half open (45-2); B10 latent.
- Missing test: no corpus-gated test pins "0 of 512 build on each hack", so a relaxed gate that turns refusals into wrong answers would pass unseen. Needs a synthetic fixture too (CI has no ROM). Doc gap: `docs/rom/hack-corpus.md` has no per-gate failure counts; the table above could go there.

## Not covered

- The personal hack excluded from the corpus, and the 146-hack store under hackbench-tools/hacks.
- No emulator comparison, so "confident wrong" means "differs from the bytes", not "differs from the game".
- Frontend widget behavior on refusals was not exercised.
- Palette tables on hacks (read at stock addresses, nothing checks it) and the palette animation caveat.
- Track usage labels on AddmusicK hacks: header music bytes there mean different songs; whether the UI labels the fallback was not checked.
- Inv_B and SVL_A/B variants.
