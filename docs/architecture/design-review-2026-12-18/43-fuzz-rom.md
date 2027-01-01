# Fuzzing the core with damaged ROMs

The reviewer fed damaged copies of the vanilla ROM to the pure entry points the Theia servers call: level catalog, map tree, map details, screens, sprites, collision, palettes, GFX and Map16 sheets, overworld, music, SPC and SFX builders. They ran 7,200 mutated ROMs (about 435,000 calls) from four seeds, with a child process per shard, a 10 s silence kill and a 1.5 GB heap cap. The oracle was proven able to fail with four planted self-tests (loop, null dereference, exit, unbounded allocation). The verifier re-read the result files and the code, and recomputed totals from the result files; it did not re-run the fuzz. Evidence limits: vanilla ROM only (no hack ROMs), one machine, nothing run in the app, editing paths and patch inputs not fuzzed, and silent wrong output is outside the lens.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 43-1 | Low | Confirmed | `src/project/WorkingRomRegistry.ts` (`smwRomOf`); unguarded callers `theia/extension/src/node/project-server.ts:119`, `:167`, `:242`, `:305` | Four project-server methods (map details, map start, load maps, set map groups) call `smwRomOf` without a try/catch, so a bad map-mode byte (209 constructor throws in the fuzz, vanilla ROM, one machine) becomes a JSON-RPC error instead of the `unreadable` result siblings return. `palette-server.ts:78` already guards it. Reachable only by a patch layer that changes the map-mode byte, since the base ROM is SHA-checked. The reviewer also listed gfx-server and map16-server; the verifier showed those already throw `Error(reason)` by design, so only these four differ. | Add one helper `smwRomOrUnreadable(entry)` next to `smwRomOf` that returns the `unreadable` shape, and use it at the four sites (and in palette-server). | none |
| 43-2 | Low | Confirmed | `src/rom/SmwRom.ts:213-217` | A ROM shorter than 0x7FD6 bytes gives "Unexpected ROM map mode: $undefined", because `readByte` returns null and `null?.toString(16)` is undefined. The text reaches the user as `unreadable.reason`. Seen in 11 of 199 constructor throws (truncation fuzz, vanilla, one machine). | When the byte is null, say the file is too short to hold a ROM header and give its size. | none |
| 43-3 | Low | Confirmed | `src/rom/addressing.ts:21-23` | `hasCopierHeader` looks at size only (`size % 1024 === 512`), so a ROM that is 512 bytes short is read as headered and refused with "map mode $0". It refuses safely and reads no wrong data (136 of 136 strip-512 cases refused), but the reason points the user at the wrong cause. | When a header was assumed and the header-less offset would have passed, say the file looks 512 bytes short or has a damaged copier header. | none |
| 43-4 | Low | Confirmed | `src/rom/SpcBuilder.ts:97-98` | The upload log prints `firstDest=$00-1` for a failed upload because `firstDest` starts at -1 and `(-1).toString(16).padStart(4,'0')` gives `00-1`. Cosmetic: the return value is still correct. The same unconditional `console.log` is already reported elsewhere (see Still open). | Format after the `< 0` check, or drop the log line. | none |

## Patterns

- Throw versus status for the same cause: `decodeGfxSheet` throws (26,917 of 27,126 throws in the run, all deliberate and documented in `gfx-protocol.ts`), while `decodeMap16Sheet`, `decodeOverworld` and `listGfxFileInfos` return a status or empty result. `GfxSheetDto` has no status arm. The one caller (`gfx-view-widget.tsx:361-368`) catches and shows the message, so no user harm. A `status` arm would match the siblings. Also in 07-backend-protocols.md:110. Plausible, not a defect.
- Undocumented throws: only the `SmwRom` constructor (209 throws) is outside a documented "refuses" contract. A single "constructor or unreadable" helper (43-1) removes the guarded-versus-unguarded split (4 unguarded project-server sites, 1 guarded palette-server site).
- Damaged level data usually renders with no note: in 1,600 slot-wide mutations of one level's own Layer 1, Layer 2 or sprite stream, 96 % of screens and 1,479 of 1,600 sprite runs came back ok (vanilla ROM, one machine). This matches the "viewers draw" design; only terminators and loader-emulation checks refuse. A cheap damage hint would be "stream ends beyond the readable window or has trailing non-terminator bytes". Design question, not a bug.
- A ROM repeated to 2 MB or 4 MB refuses every code-site search ("exactly one site"), by design; zero-padded and 0xFF-padded expansions behave like vanilla. The cost of scanning up to 4 MB per finder call was not measured.

## Measurements

| What | Number | Scope | Verifier |
|---|---|---|---|
| Mutated ROMs, calls | 7,200 ROMs, about 435,000 calls | vanilla, 4 seeds, one machine | counts not re-run |
| Hang, crash, out-of-memory | 0 (outside 4 planted self-tests) | same | one timeout, crash and oom row each, matching the plants |
| Throws | 27,126 deliberate `Error`s (26,917 `decodeGfxSheet`, 209 constructor) | same | recomputed 27,127; the extra is the planted null-dereference |
| Refusals | 27,797 | same | recomputed 27,799; gap of 2 is self-test rows |
| Slowest call | `mapCollision` 8.3 s on a damaged ROM with 14 children in parallel | one machine, loaded | 8,307 ms re-read from results |
| Uncontended vanilla `mapCollision`, map $10A | 3.6 s | one machine | not re-run |
| `mapSprites` slowest | 4.2 s (vanilla 0.2 to 0.6 s) | one machine | not re-run |
| Peak child RSS | 327 MB (4 MB duplicated ROM) | one machine | not re-run |
| Refusal text scan for TypeError, RangeError, undefined and similar | 1 hit, the deliberate "Scroll command N: undefined" label (`SpriteMetadata.ts:39`, 75 replies) | 27,797 refusals | not re-run |

## Refuted or downgraded

- Reviewer F4 said six server sites (seven lines) call `smwRomOf` unguarded. Verifier: overstated. The gfx and map16 sites already throw `Error(r.reason)` on `unreadable` by design, so only the four project-server sites differ. Kept as Low with four sites.
- Reviewer headline "27,126 throws". Verifier: 99 % come from one function that throws by documented design, so the number overstates how often the "refusal, never a throw" rule is bent; only the constructor path (209) is undocumented.
- F5 (repeated ROM), F6 (silent damaged data) and F7 (throw versus status) are observations, not defects; the verifier rated them Info. F5's 4 MB scan cost was not measured by anyone.
- `mapBeyond` coverage looks complete in the table but rests on one early run (a wrong screen argument in later rounds). Noted, no finding.

## Still open from earlier reviews

- 03-loaders S2: `_validateOrWarn` throws under a "warn" name.
- 20-measure E-items (20-measure.md:175, :223): `console.log` noise in `buildSpc` and other core code.
- 07-backend-protocols B6: `decodeGfxSheet` accepts NaN (not exercised here).
- 07-backend-protocols.md:110: RPC table of throw versus status.

## Not covered

- Hack ROMs (docs/rom/hack-corpus.md): custom code sites were not fuzzed, so "no throw" is not shown for them.
- Editing paths (`setWord`, `setGfx`, `setQuadrantField`, patch export) and BPS or IPS inputs.
- `mapScreen` past screen 1, `mapCollision` with switch flags set, `mapSpriteFrames` past sprite 3, object-handler paths for objects absent from the six chosen maps.
- Silent wrong output (clean reply, wrong pixels or tables).
- HiROM and ExLoROM header variants beyond repeated and padded copies.
- The 10 s kill was per call batch, not per case, so a case of many 9 s calls would pass (max seen 8.3 s).
