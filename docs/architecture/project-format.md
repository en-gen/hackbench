# The project format

A HackBench project is a **hack, not a workspace**. It describes the changes
you are making to a ROM. It does not contain the ROM.

## Why the ROM is referenced, not copied

```mermaid
flowchart LR
    subgraph machine["your machine, not shared"]
        rom[("Super Mario World.sfc")]
        reg["ROM registry<br/>sha256 to local path"]
    end

    subgraph proj["MyHack/ - safe to commit and share"]
        man["MyHack.hbproj<br/>baseRom: {sha256, size, title}"]
        ops["ops/<br/>{address, old, new}"]
    end

    man -.->|identity lookup| reg
    reg --> rom

    style proj fill:#0b3d2e,stroke:#1a7f5a,color:#e8f5ef
    style machine fill:#3d2b0b,stroke:#8a6516,color:#f5efe8
```

The manifest records the base ROM by **identity**: sha256, size
without any copier header, and title. It records no path, because where the
ROM lives is a per-machine fact. That separation is what makes a project
safe to share: two contributors with legally obtained ROMs of the same
revision can work on one project, and the committed bytes are identical for
both regardless of what either of them named their file.

When you open a project whose ROM is not registered on this machine,
HackBench asks you to locate it rather than failing. The registry
re-validates on every resolve, because you can move or replace a file
underneath a stale entry.

You can also move the registration without waiting for a failure: **Project
Properties...** has a **Local workstation** section with the registered ROM
and emulator core paths, each with **Browse...**. A ROM pick is hashed on
the backend and refused if it is not this project's base ROM (both hashes
are shown); retargeting a project to a different ROM is not possible. The
core pick uses the same validation as `Change Emulator Core...`, and the core
registry holds one core per machine, so it applies to every project. Nothing
is written until Save; Cancel discards both picks.

## Layout

One manifest at the root of the data it describes, the way `package.json`
sits at the root of a package. Directory names are **fixed**, never derived
from the project name, so renaming the manifest cannot orphan the data.

```
MyHack/
  MyHack.hbproj      the manifest
  ops/               the layer stack, one file per layer
    0000.json
    0001.json
    redo/            layers that undo took back off the stack
  levels/            created with the project
  snapshots/         created with the project
  export/            .bps output from Export Patch (.ips optional)
  saves/             the emulator's save game (SRAM: the game's own progress
                     data, not ROM content; see SaveStore.ts)
  meta/              user metadata, one JSON file per concern
    aliases.json     user-supplied names (ROM ids to names; see Aliases.ts)
    data-banks.json  where the ROM keeps the code HackBench reads (DataBanksConfig.ts)
    objects/         Object definitions, one <id>.json each (object-definitions.md)
```

`ops/`, `export/`, `saves/` and `meta/` are created on first use. `levels/` and
`snapshots/` are created when the project is created; `levels/` currently
doubles as the sentinel that tells `openProject` the manifest has not been
moved away from its data. Neither holds layer content today: the live stack
is `ops/`.

The manifest holds project identity: the base ROM plus the hack's name,
title, summary, authors and version. `meta/` holds user metadata that never
becomes ROM bytes, one JSON file per concern, through `ProjectMeta.ts`.

`meta/data-banks.json` is detect once, hand edit wins (#755). Opening a
project reads the loader's long jump in the BASE ROM to find the layer 1
object code bank (`DataBanks.ts`) and writes `{ "version": 1, "rom": "<base
sha256>", "banks": { "objectCode": "$0D" } }`, or `{ "notFound": "<reason>" }`
when the jump does not look like the loader's. A value already in the file
wins; a file for a different base ROM is rewritten; an invalid value or file
refuses with a reason naming the file, and layer 1 drawing falls back to its
port. The backend re-reads the file per request, so an edit shows on the next
map request.

## What a layer looks like

One file per layer, named by a zero-padded stack index, so directory order
**is** stack order with no separate manifest to drift from it. Each file
holds `{ id, label, ops }`, hand-formatted so every op sits on its own line,
because that is the reviewable unit and a diff should show exactly the ops
that changed.

An op is `{ address, old, new }`. Carrying `old` is what makes the stack
portable: clone the project on another machine and undo still works, with no
dependency on the machine that made the edit.

Undo does not delete. A layer taken off the stack moves to `ops/redo/`, same
format and same naming, so a redo survives closing the project. Undo and redo
are each ONE rename between the two folders, so a failure leaves the layer in
exactly one of them. The folder nests inside `ops/` so everything op-shaped
lives under one directory, and the applied-stack reader is unaffected because
it filters to `.json` and a directory is not one.

A new edit stages its layer as a flushed `NNNN.json.<pid>.tmp`, renames
`ops/redo/` aside to `ops/redo.gone.<layerId>-<pid>-<time>` (`layerId` is the
new layer's id, a UUID for new layers; skipped when `redo/` holds no layer
files), renames the temp file to `NNNN.json` (retrying the short Windows
locks), then drops the aside best effort: rename to `ops/redo.dead.<...>`
first, then delete, so a delete that dies part-way never leaves something that
looks like live history. A failure before the commit renames the aside back
and removes the temp, so a refused edit leaves the layers and the redo history
as they were. If the rename back fails too, the edit is still refused and the
aside is kept.

Opening a project never restores and never deletes history it cannot prove is
garbage. An aside is deleted only when a layer file on disk proves its edit
committed: a layer whose `id`, read from the file's JSON, equals the aside's
`layerId`, found in an exact `NNNN.json` directly in `ops/` or `ops/redo/` (not
a temp, not inside an aside, not a file name), checked at the moment of the
delete. Every other aside is kept and ignored. After a crash between the aside
and the commit, that redo history is therefore hidden, never deleted: it stays
in its `redo.gone.*` folder, invisible to load and the stamp, and can be moved
back by hand. A `redo.dead.*` folder is the leftover of a delete and is
finished on open. An aside or staged temp whose pid is another live process is
skipped (that process may be mid-edit); a temp of ours or of a dead pid is
removed (a stray `.tmp` is never a layer: the reader keeps an exact `.json`
suffix). Only the exact generated names (directories for asides) are touched;
a folder like `redo.gone-notes` or `redo.gone.x-mine`, and `ops/redo` when it
is a file, are never touched, and neither is an aside in the older
`redo.gone.NNNN-<pid>-<time>` shape, which names no layer id to prove. Names
of the exact generated shape, `redo.gone.*` and `redo.dead.*`, are owned by
HackBench: a `redo.dead.<x>-<n>-<7+ lowercase alphanumerics>` folder is
deleted even if a user made it.

The proof (the set of layer ids committed on disk) is computed once per sweep,
not once per aside. One case looks like lost history and is not: an aside whose
edit committed, but whose only redo copy moved into a LATER aside, is not
proven by a layer on disk that is still there, so it stays hidden forever and
looks like a genuine hidden one. Moving it back by hand would bring back stale
history. To tell: compare its layer ids with those in `ops/` and `ops/redo/`;
if all of them appear there, it is stale and can be deleted.

A redo copy that shares an applied layer's id is deleted only when it is the
same layer: its PARSED content equals the applied file's (the JSON values, so
line endings, a BOM, key order and trailing whitespace do not matter, and `1`
and `1.0` are the same). Otherwise it is never deleted and never offered as a
redo. A comparison that throws (a pathologically nested pair overflowing the
stack) counts as not the same. Ordinary redo layers whose ids are not applied
are untouched. `dropRedoDuplicates` compares parsed JSON and does not validate.
A redo file with no usable string id (not JSON, an array, or an object without
an id) stays in `ops/redo/` and is offered as an unreadable redo (an edit sets
the redo folder aside and drops it). A copy that is not the same is
moved by one rename into its own `ops/redo.kept.<name>-<pid>-<time>` folder
(created exclusively, so an earlier kept copy is never replaced). An empty
`redo.kept.*` folder left by a crash between the mkdir and the rename is
harmless: it is ignored and never deleted. If the move
fails the file stays in `ops/redo/` and is hidden from the redo stack in memory
for that read. Load, the stamp and the open sweep ignore `redo.kept.*` folders,
and nothing deletes them. To recover a kept copy by hand, rename the file inside
the folder to the next free number in `ops/redo/` (or `ops/`), keeping a
different layer id if the project already holds that id.

A slow read (the stamp moved) reads and parses each layer file once. One
`LayerReads` carries the content through the sweep's proof, the replay load and
the duplicate check. A redo copy of an applied layer is deleted only when it
equals that read AND a fresh parse of the applied file now (parsed only for a
copy that already equals the read): an applied layer a pull rewrote after the
read would otherwise leave the copy as the last one of the old content. Any
other copy goes to `redo.kept.*`. A failed read is as final as a good one
within one `LayerReads`. A `get` that finds
the copy differs replays the read it just made instead of reading again.

An edit whose bytes all equal the current ones (after the op's mask, or for a
gfx layer after the re-encode) is `unchanged`: no layer, nothing staged, no
redo aside, redo kept (#1441). A stale `old` is still refused first.

After the app's own edit, undo or redo the stored stamp is re-taken from the
disk (not predicted), and only when the files that moved are exactly the ones
that write moved (for undo and redo, the file that arrives has the size and
mtime of the one that left); anything else (a pull landing in the same moment)
drops the stamp and the next read re-reads. The stamp taken before the write
must itself pass the test `get` applies, or it is dropped. A stamp of ours is
trusted while no file's mtime or ctime is later than it, so the next `get`
costs stats only. The stamp's time comes only from the files the write added or
moved; every other file must be no newer than the pre-write stamp, so an
outside rewrite of a layer we did not write, during our write, drops the stamp.
Residual window: a same-size, mtime-preserving rewrite by another process
within the same coarse ctime tick as the pre-write stamp or the snapshot
(microseconds to a few ms; ctime is coarse on Linux).

Evidence scope: unit tests with injected failures (a mocked `fs` throwing at
chosen calls), temp directories, one machine, Windows. A real power cut, a different
filesystem, or a second process editing at the same instant is not tested.

File names are numeric: the next one is one past the highest on disk (a gap
cannot make a write land on an existing layer), padded to at least four
digits, and layers sort by value so `10000.json` follows `9999.json`. A layer
found in both folders (a pull, a crash in an older build) keeps its applied
copy; opening settles the redo copy (above), but only after the applied folder has
loaded (a damaged applied layer fails the open and keeps every redo copy). A folder that cannot be read, other than
"not found", refuses the edit rather than reading as empty. There is no lock
between two processes on one project (#658 case 1 remains).

A project created before `ops/` existed reads back as an empty stack rather
than an error.

## The working copy

```mermaid
flowchart LR
    base["base bytes"] --> a["apply 000"]
    a --> b["apply 001"]
    b --> c["apply 002"]
    c --> out["working copy<br/>what every view reads"]
```

Layers apply one at a time, in stack order, onto the running result. They
are not flattened to "last write per offset wins"; sequential replay is a
contract of the working copy, not a property of the current op types.

The byte mutation is a pure reducer (`src/rom/PaletteOp.ts` for word ops,
`src/rom/GfxLayer.ts` for GFX layers): no I/O, no project, no ROM on disk.
`WorkingRom` orchestrates them, and views dispatch by appending or popping
layers. They never write bytes any other way.

## Export

**Export Patch** diffs the base ROM against the exportable working
copy and writes a real `.bps` (`.ips` on request) under `export/`.

Two details matter:

- A preview layer, such as the state mid-drag in a color picker, is **not**
  exportable and never ships.
- Offsets are file offsets from the start of the base file, copier header
  included when the ROM has one. The patch therefore applies to the same
  file variant, headered or not, that the project was built against.

Exporting with no edits succeeds and produces an empty patch. Exporting from
a project whose ROM is not on this machine fails, because there is
nothing to diff against.

## The copyright position

A project contains no ROM-derived bytes, so it can go in a public
repository. The only ROM-derived output HackBench produces is the
emulator cache (savestates, heap offsets), and that lives in per-user
application data keyed by ROM hash and core identity, not in the project.

The deliberate exception is the op format: `address`, `old` and `new` are
ROM-derived hex words of two or three bytes each. That is traded in
the owner's favor for portable undo. See [../testing.md](../testing.md)
and the repository's content policy for the rule this bends and why.

## Related reading

- [rom-layout.md](rom-layout.md) - proposed design for size-changing edits (resources, build, relocation)
- [overview.md](overview.md) - how the project layer fits the whole
- [../guide/getting-started.md](../guide/getting-started.md) - creating one
- [../glossary.md](../glossary.md) - "Working copy", "Op", and friends
