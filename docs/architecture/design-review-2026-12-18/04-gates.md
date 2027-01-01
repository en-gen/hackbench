# Detection, gating and stock-code checks (src/rom)

The reviewer read about 17 gate files line by line (`BytePattern`, `Fingerprint`, `LevelTableGate`, `SubmapFlagGate`, `PaletteAnimationDetect`, `ScreenExitFiling`, `LevelStart`, `L3CodeGate`, `LmTranslevelTable`, `L2UploaderTable`, the music and SFX builders, the scroll dispatch) and the gate sections of about 20 more, and graded each gate against the recipe in `.claude/rules/rom-interpretation.md`. An adversarial verifier re-checked every finding and ran one probe (a 4 MB wildcard scan costs about 10 ms on one machine). I re-opened the code for the Medium items at e6b19d1d and the line numbers hold. Nothing was run in the app, no test suite was run, and the "redundant gate" claim in 04-1 was not traced on a Lunar Magic ROM.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 04-1 | Medium | Plausible | `src/rom/LevelStart.ts:140` | `startGate` refuses any ROM whose `$05D8B1` byte is not the stock `BEQ`, which is every Lunar Magic ROM (header says 99 of 99 surveyed hacks). `SubmapFlagGate` already recognizes the Lunar Magic hook at that address, so the Maps view may refuse a start position where the exit graph it needs is readable. Whether `startGate` is redundant is unproven; no trace of `readLevelStart` on a Lunar Magic ROM was done. | Run one corpus probe on a Lunar Magic ROM. If the start arithmetic does not depend on the stock byte, drop `startGate` in favor of `readTranslevelBias`; otherwise record why the start needs stricter terms. | none (#490 is the feature issue) |
| 04-2 | Low | Plausible | `src/rom/SpcBuilder.ts:502` | The SFX engine and samples upload routines are checked for shape at fixed addresses (`$0080E8`, `$0080FD`) but never for being called. A patch that leaves them intact but uncalled would let the stock effects be listed as fact. No observed miss: the corpus AddmusicK ROMs replace `$0080E8`. | Gate both on their call sites in the reset path, as `bankAddrIfReached` does for the music banks. Add red tests that replace `$0080FD` and that yield zero sample blocks. | none |
| 04-3 | Low | Confirmed | `src/rom/PaletteAnimationDetect.ts:748` | The relocated palette walk steps over conditional branches by taking the not-taken path. `.claude/rules/rom-interpretation.md:159` says the walk "refuses conditional branches". The code comment and `docs/spikes/palette-animation-detect.md:167-172` already state the residual, and `PaletteAnimationDetect.synthetic.test.ts:739` pins it on purpose. The defect is the rule text, not a hidden bug. | Fix the rule wording, or refuse a conditional branch whose target is not the next instruction. | none |
| 04-4 | Low | Confirmed | `src/rom/PaletteAnimationDetect.ts:893` | `detectPaletteAnimation` is uncached. `src/rom/model/L1Model.ts:270` calls it per Layer 1 model build, and `theia/extension/src/node/palette-server.ts:101` calls it again. Each failing context runs `relocationNote`, a whole-cart scan. Measured by the verifier: about 20 ms extra per map build on a failing ROM (4 MB scan, about 10 ms each, one machine). | Cache per ROM version, compute `relocationNote` lazily, and let callers ask for one context. | none |
| 04-5 | Low | Confirmed | `src/rom/MusicCatalog.ts:144` | The music catalog scans the whole cart twice (`readLevelMusicUsage` and then `readLevelMusicTableIfReadable`), and `theia/extension/src/node/music-server.ts:177` runs it on every play click. About 20 ms per click (verifier probe, one machine). | Compute the table once and pass it in; in `trackSpc` only locate the bank and read its pointers. | none |
| 04-6 | Low | Confirmed | `src/rom/SubmapFlagGate.ts:465` | `readTranslevelBias` evaluates all seven path checks (`.map` then `.find`), has no cache, and is reached twice per `readLevelStart`. Inputs are 100 to 300 byte hashes, so cost is trivial. | Cache by ROM version and make the checks lazy. | none |
| 04-7 | Low | Confirmed | `src/rom/LevelStart.ts:59` | The same level-start code is fingerprinted under two span sets: `$05D7D4` at 103 bytes here versus 106 in `SubmapFlagGate.ts:225-244`, and `$05D938` at 223 bytes versus `$05D907` at 272. The LevelStart spans nest inside the others, so no wrong answer today, but a new accepted build must be added in both places. | One span set in one module; LevelStart imports `LEVEL_START_Y`. | none |
| 04-8 | Low | Confirmed | `src/rom/SubmapFlagGate.ts:265` | `readSubmapHigh` does `readByte(at)!` then `high <= 1`; `null <= 1` is true, so an unreadable byte returns null typed as a number. Unreachable today because both callers check the `LDA #imm` first. | Return the refusal string on null. | none |
| 04-9 | Low | Confirmed | `src/rom/SmwRom.ts:401` | `levelHasObjects` drops the boss gate's refusal and falls back to `data[5] !== 0xff`, so boss rooms vanish from `classifyLevels` with no note on a ROM where `readBossModes` refuses. Callers are only the reference tree. | Return a reason, or say "unknown" when the gate refused. | none |
| 04-10 | Low | Confirmed | `src/rom/LevelTableGate.ts:200` | `computeVerticalTable` has a dead branch (`vanillaAddr` never returns null) and reports the vanilla miss when a JML hook was found but not recognized, hiding that a hook exists. | Return the JML recognizer's reason. | none |
| 04-11 | Low | Plausible | `src/rom/PaletteAnimationDetect.ts:868` | The "one repeated color" refusal runs only on the relocated path. The stock paths (`:905`, `:934`) draw a flat table as 8 identical phases. Not re-traced by the verifier. | Apply the same check in the callers of `toTarget`. | none |
| 04-12 | Low | Confirmed | `src/rom/SpcBuilder.ts:46` | Ungated vanilla-shaped exports remain (`getLevelMusicBankAddr` `:279`, overworld `:558`, credits `:563`, `readUploadAddress` with `?? 0`, `MusicData.getAllLevelBgmTracks`). Only `src/providers` calls them (reference tree). In `buildEngineImage` the `?? 0` is not reachable because the intact check runs first. | Delete or make private; route the reference tree through the `IfReadable` versions. | none |
| 04-13 | Low | Plausible | `src/rom/YoshiWings.ts:107` | Per-`RomFile` gate caches miss when the Maps server hands every load a fresh `RomFile` (5 gates here use `cachedByVersion`). `ScreenExitFiling` is the costly one: 10 core runs. Not traced through the server; the `YoshiWings` comment is the evidence. | One per-ROM-content cache helper used by every gate. | earlier review L9 (2026-11-13) |

Smaller items folded in below: the vertical-table vanilla anchor is 6 bytes with 3 wild and not tied to `CODE_0584E3` (`LevelTableGate.ts:161`); the sprite-pointer refusal text names a corpus fact as the cause (`:93-100`); `L2UploaderTable.CALLER` is a generic anchor (`:40`); `buildSfxSpc` builds the 64 KB engine image twice (`SfxTables.ts:153`, `:299`); `LmTranslevelTable.ts:95` hashes the stock body even when the decompressor is not stock.

## Patterns

- **Eleven result shapes for "ok, or why not" across about 40 gate functions.** `{ ok }` x10, `{ ok, detail }` x1, `string | null` with null meaning pass x8, `T | string` x5, `T | string | null` x1, `{ status }` x3 (the shape D103 ruled), `{ available, notes }` x1, `{ ok, at, wanted }` x2, `T | null` or `boolean` with the reason dropped x6, `{ bg, obj } | { reason }` x1, refusal as data x2. Proposal: one `Check<T>` type in `src/rom/Check.ts` with `status`, `reason`, optional `detail` and `at`. It would replace about 37 declarations (shapes 1, 2, 4, 5, 6, 8, 9, 10) and the 8 `string | null` gates as `Check<void>`. Shape 3's inverted polarity is what makes `entryPathMismatches` (`SubmapFlagGate.ts:474`) the hardest line to read, and shape 9 forces `MusicCatalog.ts:131` to invent one message for six different failures.
- **Byte-level helpers copied.** Relative branch target: 6 copies (`PaletteAnimationDetect.ts:380`, `SpcBuilder.ts:405`, the BRL arm at `:739`, inline in `LevelTableGate.ts:312`, `BonusEntrances.ts:101`, `LmTranslevelTable.ts:90`). 24-bit operand read: `le24` exists in `bytes.ts` but 6 sites hand-assemble it. Opcode-at-address check: about 7 variants. LoROM offset to SNES: 3 converters that disagree in the last two banks (`addressing.ts:78`, `PaletteAnimationDetect.ts:186`, `MusicData.ts:79`). Proposed set: `expectOp`, `branchTarget`, `readOperand`, one `snesOf`. Reach: about 30 call sites and 12 private helpers.
- **Fingerprints.** Nine implementations of two transforms (zero some bytes, fold bit 7) over one or more spans, with three calling `createHash` directly instead of `Fingerprint.ts` (`LevelTableGate`, `L3CodeGate`, `L3EntranceCamera`). One `fingerprint(rom, spans, { zero, fold, omit })` covers all nine. The cost is repeated reads, not SHA-256; the real saving is caching the gate verdict per ROM content.
- **One owner for `$05D8B1`.** `startGate`, `ENTRY_SITE_OPS`/`LM_ENTRY_SITE_OPS` and the body digest with `lmSiteOmit` all judge it, and they disagree about Lunar Magic (see 04-1).
- **Test seams in production signatures.** `EntryFingerprints` is a string array with an extra `ram?` property threaded through 8 functions; `entryPathMismatches` takes a rest tuple of override lists; `stockCodeMismatch`'s `spanFingerprints` replaces every span's list (`SubmapFlagGate.ts:570`); `plantStockPaletteCol1` is a fixture writer exported from `PaletteStockTables.ts:155`. Only tests pass overrides, so no user-reachable fault. Proposal: one `RecognizedBuilds` object keyed per span, fixture writers moved to `test/suite/support`.
- **Opcode constants.** `SubmapFlagGate`, `PaletteAnimationDetect` and `SpcBuilder` each declare their own list; the `SIZE` table at `SubmapFlagGate.ts:524` duplicates `instructionLength`. A shared `src/rom/cpu/opcodes.ts` would remove three lists.
- **Table-driven vs switch.** `MusicCatalog.ts:50` `LOCATORS` is table-driven; `SpcBuilder.ts:178` picks the same three routines by `switch`. `scrollDispatch.ts:72` has its own `readWord` beside `scrollData.readWord`, both defaulting to 0.
- **Small simplifications.** `MusicCatalog.readTrackUsage` is a pure alias; `SpcBuilder.uploadBlocks` and `uploadBlockSpans` are the same loop and the former `console.log`s on every SPC build (`:97`); `LevelTableGate.ts:232` has a redundant length check; `L3CodeGate` returns a fixed reason without the failing site where `LevelStart` splits `reason` and `detail`.
- **Gate grading.** Every gate in the recipe table has at least one synthetic refusal test. Gates that skip the path check (is the routine reached, not only present): sprite pointer site, vertical table (vanilla), `readL3CodeGate`, entrance camera (known #1127), level music table, SFX uploads. Red tests missing: SFX samples routine, zero sample blocks, palette flat table on the stock path, vertical table anchor against a decoy, `readSubmapHigh` null.
- **Scroll tree (about 2,700 lines) is reference-only** and uses `?? 0` readers and hardcoded immediates, against Pillar 1a. Not shipping; listed so it is not mistaken for a gated reader if revived.

## Measurements

| What | Number | Scope |
| --- | --- | --- |
| Whole-cart wildcard scan, 4 MB | about 10 ms | verifier probe, one machine |
| Extra cost per map build on a ROM whose NMI path fails (04-4) | about 20 ms | derived from the probe, not run end to end |
| Extra cost per music play click (04-5) | about 20 ms | derived from the probe |
| Shape, helper and fingerprint counts in Patterns | as listed | reviewer's grep and reading; the verifier confirmed the 04-7 byte spans, not the other counts |

## Refuted or downgraded

- Reviewer M1 (palette walk passes conditional branches, Medium): verifier says overstated. The code comment and the spike doc already state the residual and a test pins it; the real defect is the rule file wording. Now 04-3, Low.
- Reviewer M2 (LevelStart refuses all Lunar Magic ROMs, Medium): kept as Medium, Plausible. The gate is deliberate per its header and the "redundant" claim is unproven.
- Reviewer M3 (SFX uploads never checked for being called, Medium): downgraded to Low. No observed miss, in principle only.
- Reviewer M4 and M5 (uncached palette detection, double music scan, Medium): downgraded to Low. Probe puts each at about 20 ms, not a hot spot.
- Reviewer M6 (`SubmapFlagGate` recomputes, Medium): downgraded to Low. Hashes are 100 to 300 bytes.
- Reviewer M7 (two fingerprints of the same code, Medium): confirmed as duplication, downgraded to Low. No wrong answer today.
- Reviewer M8 (`$05D8B1` has three judges, Medium): confirmed as duplication; folded into 04-1 as the same consequence.
- Reviewer M9 (test seams in production signatures, Medium): downgraded to Low. Only tests pass overrides, so the "two spans accept one list" case cannot reach a user.
- Reviewer L7 (palette walk assumes 8-bit M and X): overstated. Stock does `SEP #$30` before any handler, so 8-bit is right for a stock-shaped path; a hack that stays 16-bit mostly yields unavailable. Dropped from the table.
- Reviewer L12 (body hash when decompressor not stock): a nit, no measurable cost; folded into the small items.

## Still open from earlier reviews

- 2026-11-05 new bug 10: `buildSpc` reads the fixed upload routines (`SpcBuilder.ts:115`, `:190`), not the routine the catalog gate located.
- 2026-11-05 new bug 14: three LoROM offset-to-SNES converters disagree in the last two banks.
- 2026-11-05 new bug 8 and #1207: two rules choose a map's first entrance; `readLevelStart` loops every screen exit (`LevelStart.ts:214-243`).
- 2026-11-13 L8: start position rebuilds the catalog and exit graph per call; 04-6 adds that `readTranslevelBias` runs twice in the same call.
- 2026-11-13 L9: a fresh `RomFile` per load defeats `WeakMap<RomFile>` caches (04-13 is its gate-side effect).
- `buildSpc` hardcodes `$12A1`, `$1295`, `$0549` (#222 / #461, `docs/sfx-tables.md:127`).
- 2026-11-05 "Result shapes": still true; the Patterns section quantifies it for this area.

## Not covered

- `src/rom/sprites/interp/*` stock checks and `objectHandlers/interpret.ts`: counted for a hash census only (sprite area).
- `Mode7Gfx.ts`, `GfxDecompressor.ts`, `GfxArena.ts`, `GfxLoader.ts`, `MarioGraphics.ts`, `OverworldAreas.ts`: hash helpers only.
- `scroll/*` per-command ports: not read line by line.
- No test was run; no Lunar Magic ROM trace for 04-1; the verifier did not re-trace 04-11 or 04-13.
