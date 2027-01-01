# Fuzzing project files (src/project: open, edit, undo, redo, export)

The reviewer built two real projects (a word-edit one and a word plus graphics one, both with undone layers) and ran 2,700 mutated copies (runs of 1,200 and 1,500 iterations, 24 mutation kinds) through get, setWord, undo, redo and BPS and IPS export. Every step was compared with a cold re-read of the disk and with independent oracles. The oracle was proven able to fail with a planted-defect run. Three targeted cases (A, B, C) came from reading the code; the verifier re-ran those three, not the 1,500-iteration fuzz. Evidence limits: one Windows machine on NTFS, synthetic ROMs only, no real process kill, nothing run in the app or over the Theia RPC layer.

## Findings

| ID | Sev | Status | Where | Finding | Suggested fix | Issue |
|---|---|---|---|---|---|---|
| 44-1 | Medium | Confirmed | `src/project/WorkingRomRegistry.ts:643` (with `src/project/OpsStore.ts:177`) | After a half-done undo (a layer in both `ops/` and `ops/redo/`), `persistedOps` drops the redo copy from memory only. Redo of the layer below then fails `io-error` ("top of ...redo is E2, not E3") every time, and the next undo writes the same layer into the redo area twice (redo=[E3,E2,E2]). Only a new edit unsticks it, and that wipes the redo history. Verifier re-ran case C; the crash state was built by copying a file, not by a real kill. | When `persistedOps` drops a redo layer, delete that redo file on open, or make `popFrom` skip files whose id is also in the applied stack. | none |
| 44-2 | Low | Plausible | `src/project/OpsStore.ts:95` | A single bad layer file makes the whole project unreadable, and the non-lenient path rethrows the raw parse error with no file name (the redo path at `:98` names it). Reviewer counted 247 of 761 unreadable results with no file name (run B, one machine); the count was not re-measured. A BOM from a Windows hand edit is one trigger (traced, not run). The verifier rated this Low to Medium. | Wrap the parse so the error carries file name and layer index; strip a leading BOM. | none |
| 44-3 | Low | Confirmed | `src/project/OpsStore.ts:108` | A layer file without `id` loads with `id: undefined`; undo writes the text `"id": undefined` into `ops/redo/0000.json`, returns ok, and a cold open then cannot read that redo layer, so the edit is lost. Needs a hand-edited file (the app never writes one), so the verifier sized it down from Medium. Verifier re-ran case A. | One shared `parseLayer` that requires non-empty string `id` and `label`; make `formatLayerFile` (`:59`) throw on a non-string id before the delete. | none |
| 44-4 | Low | Confirmed | `src/project/OpsStore.ts:108` | `id` and `label` are cast, not checked. An array `id` cannot be undone (refusal reads "top of ops is 1, not 1", layer stuck); an object `label` reaches the UI as `undoLabel {"a":1}`. Numeric `id: 7` undoes fine. Verifier re-ran case B; the array-id case is traced, not run. | Same `parseLayer` check as 44-3. | none |
| 44-5 | Low | Plausible | `src/project/OpsStore.ts:95` | Layer files are read with an unbounded `readFileSync`, while the manifest is bounded to 1 MiB. Reviewer measured 35 of 1,500 iterations over 4 s and three 52 MB error strings (50 MB values quoted whole by the hex parser); not re-measured. | Read layer files through the bounded reader (1 MiB); cut quoted values in error text to 80 characters. | none |
| 44-6 | Low | Plausible | `src/project/OpsStore.ts:160` (also `:241`, `:280`) | `ops/` or `ops/redo/` as a junction or symlink sends layer writes outside the project; `clearRedo` does a recursive `rmSync` on the linked redo path. Reviewer counted 68 of 68 outside writes with such a link (Windows junctions, one machine); what `clearRedo` deletes in the target was not tested. Export already guards this with `realpath` (`src/project/ExportPatch.ts:53`). Reach is the user's own project folder, so Low. | One shared `assertInsideProject(dir)` (realpath compare) called from the ops and redo directory helpers; move the ExportPatch check into it. | none |
| 44-7 | Low | Confirmed | `src/project/OpsStore.ts:49` | The layer filter is case-sensitive: `0001.JSON` is silently ignored (code-read only, the fuzz oracle shared the rule), while `0001 copy.json` (OneDrive or Explorer conflict names) loads as an extra layer. `2.json` sorts after `0001.json` (text sort). | Warn on open about files in `ops/` that look like layers but do not match `^\d{4}\.json$`. | #225 and #658 (sort part only) |
| 44-8 | Low | Plausible | `src/project/WorkingRomRegistry.ts:390` | `rom-not-located` carries no reason, so a hand-edited `sha256` gives a "locate the ROM" dead end. Size and title in `baseRom` are never compared with the located ROM (only sha256, `:294`), so the manifest can lie about them. 37 hits in run B, not re-run. | Add a reason string to the result; compare size when the ROM is found. | none |
| 44-9 | Low | Confirmed | `src/project/OpsStore.ts:46` | `ops/` or `ops/redo/` replaced by a file passes `existsSync` and then fails `readdirSync` with a raw `ENOTDIR` message and no remedy (111 hits across both runs, one machine). Message quality only. | Check `statSync(...).isDirectory()` and name the problem in the reason. | none |

## Patterns

- Layer parsing is done twice with different rules: a strict word path at load and a cast-only `id`/`label` path (`OpsStore.ts:108-109`), plus a separate re-parse in `popFrom` (`:175`). One `parseLayer(unknown)` shared by load, write and pop would remove the cause of 44-3 and 44-4 and give 44-2 a single place to add the file name. Estimated change: net zero to minus 20 lines, one class of silent loss removed.
- Path containment is checked in `ExportPatch.ts:53` and nowhere in `OpsStore.ts`. One `assertInsideProject` helper used by both closes 44-6. Small (about 10 lines moved).
- Strict versus lenient load disagree on error text (`OpsStore.ts:95-98`): the lenient path names the file, the strict path does not. A single wrapper fixes both.
- The documented half-done-move state (`WorkingRomRegistry.ts:638`) is repaired in memory only; an intent journal (earlier review 06 Patterns 9) would cover 44-1 and the crash window in general.

## Measurements

| What | Number | Scope |
|---|---|---|
| Mutated projects run | 2,700 (1,200 + 1,500) | one Windows machine, synthetic ROMs; not re-run by the verifier |
| Exceptions escaping the registry | 0 | same; not re-run |
| Silent byte corruption (working bytes vs surviving layers, BPS re-apply) | 0 | same; not re-run |
| Unreadable results, run B | 761 (247 with no file name) | not re-run |
| Writes outside the project, run B | 68, all with a linked `ops/` or `ops/redo/` | not re-run |
| Iterations over 4 s, run B | 35, all 50 MB layer values | not re-run |
| Planted-defect run: oracle went red | 12 + 8 + 1 + 1 across classes (30 iterations) | reviewer only |
| Cases A, B, C (44-3, 44-4, 44-1) | reproduced | verifier re-ran these |

## Refuted or downgraded

- Reviewer rated the missing-`id` undo loss (44-3, was F1) Medium: verifier sized it to Low, since it needs a hand-made file the app never writes.
- Reviewer rated the unreadable-project reason (44-2, was F2) Medium: verifier called it a poor message, not data loss, Low to Medium; kept Low.
- F7 (cache kept when manifest vanishes) was a self-declared non-finding; dropped.
- F4 was already Low and F10 had a code-read-only `.JSON` claim; both kept with that caveat.
- Nothing was refuted outright; the reviewer's "random search found 0 silent loss" is read as "not found", not "absent".

## Still open from earlier reviews

- 06 Bugs 7: word layers unvalidated (mask 0, negative, array, string accepted; 3 hits).
- 06 Bugs 5: an unreadable redo layer blocks deeper redo.
- #225 and #658: text-sorted, count-numbered layer files.
- 06 Performance 1: per-call stat.
- 06 Patterns 9: intent journal.
- 06 Bugs 12: manifest-supplied key (neighbor of 44-8).

## Not covered

- Linux and macOS (symlink behavior of `rmSync` and `renameSync` untested).
- Two processes at once (06 Bugs 1) and real crash injection mid-write.
- The Theia RPC layer (`project-server.ts`) and how the frontend renders an object-valued label.
- `updateProject` and manifest writes (06 Bugs 8), `SaveStore`, `RomRegistry` file mutation, `meta/*.json` shapes beyond what `get` touches.
- Bounds checks inside the graphics layer fold under huge `file`, `tile`, `x`, `y`, `value` (40+ mutations gave clean refusals but were not traced).
