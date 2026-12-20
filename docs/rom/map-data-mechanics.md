# Map data mechanics: growth, relocation, sharing, sprites, acts-like

What the ROM allows when a map is edited: how its streams end, whether they
can grow, where they can move, who else points at them, and what "acts like"
is. Part 1 of the 2026-09-17 map editor proposal; its UI parts targeted the
retired VS Code editor and were dropped. Constrains #182, #57 and #178.
Terms are the [glossary](../glossary.md)'s.

**Evidence scope.** The six-ROM corpus in `hackbench-tools/roms`
([testing.md](../testing.md)): vanilla, `magic` (a Lunar Magic resave of
vanilla), Seven_Vanilla_Levels, GrandPooWorld_V1.2, Grand Poo World 2 1.1
and Invictus 1.0. Measured 2026-09-17, re-measured 2026-09-28, one machine,
with HackBench's stream walkers (`getObjectStreamLength` skipping the
5-byte header for L1 and L2, `getSpriteStreamLength`). No emulator run.
The four edited hacks carry Lunar Magic's `$05D8B1` hook, as do 99 of 99
hacks in the #275 store at that time (#311; the store held 101 as of 2026-10-10, see `docs/rom/hack-corpus.md`); attributing a byte pattern to Lunar Magic
here is inferred from that hook, not from its documentation.

## 1. What happens when a map grows

**It does not fit. Growing a map by one byte overwrites whatever follows it,
so any growth is a relocate-and-repoint, not a local edit.**

### The engine has no length field

The object stream is terminated, not counted. `LoadLevelData` reads three
bytes at a time and, after each object, tests the next byte for `$FF`
(`bank_05.asm:792-798`). The 5-bit value in header byte 0 that
`LevelParser.parseLevelHeader` calls `levelLength` is a _screen_ count, not a
byte count: `AND #$1F : INC A : STA LevelScrLength` (`bank_05.asm:527-529`).
Nothing stops one map's stream running into the next; whether an edit fits
depends only on how the bytes happen to be laid out.

### They are laid out with no room at all

Vanilla, all 512 slots, every distinct data block in the L1, L2 and sprite
tables, each block compared with the next block of any stream:

| stream    | distinct blocks | blocks with **zero** bytes before the next block | free bytes after the rest |
| --------- | --------------- | ------------------------------------------------ | ------------------------- |
| L1 object | 194             | 182 (94%)                                        | 6788                      |
| L2 object | 17              | 16 (94%)                                         | 1159                      |
| sprite    | 177             | 171 (97%)                                        | 281                       |

Adding one object to any of the 182 tightly packed L1 maps corrupts the map
stored after it. L2 object streams start with a 5-byte header the loader
skips (`bank_05.asm:462-470`); a walker that does not skip it reads 16 of
the 17 L2 blocks as overlapping the block after them.

### There is barely any free space to relocate into

On vanilla, all map data sits in banks `$06` and `$07`:

| bank                      | referenced by a pointer | not referenced | largest free run                    |
| ------------------------- | ----------------------- | -------------- | ----------------------------------- |
| `$06` (`$068000-$06FFFF`) | 26443 B                 | 6325 B         | 2759 B at file `$37539`             |
| `$07` (`$078000-$07FFFF`) | 24576 B                 | 8192 B         | 2193 B at `$07E76F` (file `$3E76F`) |

14517 unreferenced bytes in total, in 20 runs (9 in bank `$06`, 11 in
`$07`), 8 of them 256 bytes or larger. **Unverified:** this checks only that no L1, L2 or sprite pointer
reaches these runs. It does not establish that nothing else in the ROM uses
them. The 6289-byte tail `$07E76F-$07FFFF` is not all free: `$07F000-$07FC8F`
(3216 bytes) is code and data per `SMW_U.sym` (`DATA_07F000`, `CODE_07F1CA`,
`InitSpriteTables` at `$07F7D2`, `CircleCoords`, `LineGuideData00`). Only
`freespace.txt`'s U-column runs `$07E76F-$07EFFF` and `$07FC90-$07FFFF` are
listed free; the rest of the 14517 is unattributed.

### A relocated block cannot cross a bank boundary

`LoadLevelData` advances the data pointer 16 bits at a time: it adds to
`Layer1DataPtr` and `Layer1DataPtr+1` with carry and never touches
`Layer1DataPtr+2` (`bank_05.asm:689-695`). A stream that ran off the end of
its bank would wrap to the bottom of the same bank, not continue into the
next. On vanilla, 0 of the 211 L1 and L2 blocks cross the 32 KB LoROM window
boundary at file `$38000`. A relocation target must be a contiguous run
inside one bank.

### What the corpus hacks do

The L1 and L2 pointers are 3 bytes and the game dereferences them long
(`bank_05.asm:7235-7246`), so they may target any bank. Counting slots whose
L1 pointer leaves the vanilla `$06`/`$07` region (mirror bit ignored):

| ROM                   | size   | L1 slots outside `$06-$07` | highest bank byte, raw               |
| --------------------- | ------ | -------------------------- | ------------------------------------ |
| vanilla               | 512 KB | 0 / 512                    | `$07`                                |
| Seven_Vanilla_Levels  | 1 MB   | 52 / 512                   | `$93` (the `$80`-up mirror of `$13`) |
| GrandPooWorld_V1.2    | 2 MB   | 68 / 512                   | `$1E`                                |
| Grand Poo World 2 1.1 | 4 MB   | 168 / 512                  | `$FC`                                |
| Invictus 1.0          | 4 MB   | 199 / 512                  | `$FE`                                |

Every edited ROM has moved map data into expanded space, the bigger the
hack the more. Three of the four (all but Seven_Vanilla_Levels) show a
median L1 slack of 8 bytes where vanilla shows 0, so the relocating tool
also pads. Why 8 is not established; this measures output, not design.

The walker reads the stock record format, which is what section 2
describes; the hacks may use records it does not know. L1 blocks whose
walked length runs past the start of the next block of any stream (sprite
banks read from `$0EF100`): 0 of 194 on vanilla, 11 of 214 on
Seven_Vanilla_Levels, 3 of 199 on GrandPooWorld_V1.2, 35 of 264 on Grand
Poo World 2 (an independent review counted 36) and 62 of 320 on Invictus.
So hack block lengths, and the slack derived from them, are approximate.

**So extending a map is a ROM space-allocation problem, and an editor needs
a free-space allocator (#57) before it needs object placement.**

### Screens are free

Adding or removing _screens_ is not the same operation as adding objects.
`LevelScrLength` feeds runtime bound checks: off-screen culling
(`bank_02.asm:2391, 2442, 2764, 2825, 5008, 5073, 7688, 7735, 10695, 10757`),
camera limits (`bank_01.asm:2866, 2934`) and block-touch bounds
(`bank_00.asm:13299, 13326`). It is also copied into `LastScreenHoriz` and
`LastScreenVert` at load (`bank_05.asm:555-561`), and a boss overwrites it
with `$FF` (`bank_03.asm:9937`). No table in ROM or RAM is sized by it.
Changing the screen count is an in-place edit of one header field, costs
zero bytes and moves no data. The ceiling is 32 screens, because the field
is 5 bits (`bank_05.asm:527-528`).

## 2. Adding, removing and moving an object

### Encoding

Records are 3 bytes, except in one case. `LoadLevelData` reads exactly three
bytes and advances by three (`bank_05.asm:679-695`). The object number is
`$5A = ($0B >> 4) | (($0A & $60) >> 1)` (`bank_05.asm:696-706`). When it is
zero the record is an extended object, and extended object `$00` (a screen
exit) consumes one further byte in its handler, `CODE_0DA512`
(`bank_0D.asm:1416-1427`). So in the stock format records are 3 or 4 bytes,
and the width is only known after decoding all three: the first two give
object number 0, and the third is the extended-object number that selects
the handler (`bank_0D.asm:1058-1063`). The stream ends at `$FF`
(`bank_05.asm:794`).

An editor therefore cannot index the stream; it must re-walk it.
`getObjectStreamLength` in `src/rom/LevelParser.ts` does.

### Order is draw order

`LoadLevelData` handles one object at a time, each writing through
`Map16LowPtr` into the same map buffer (`bank_05.asm:764-788`), so a later
object paints over an earlier one. `src/rom/ObjectExpander.ts` mirrors this
by expanding the parsed objects in stream order.

**Moving an object in space and moving it in draw order are different
operations.** A spatial move rewrites two coordinate nibbles in place, costs
nothing, and is safe. A reorder moves a 3-or-4-byte record to a different
offset in the stream, which is where the screen counter bites.

### Screens are a running counter, not an index

There is no per-screen table and no per-screen offset. Bit 7 of byte 0 is a
"new screen" flag, and the game accumulates it: the parser shifts that bit
into carry and adds it to the running screen counter (`bank_05.asm:754-758`). An
object's screen is whatever the running total is when the parser reaches
it. Extended object `$01` sets the counter to an arbitrary value instead
(`CODE_0DA53D`, `bank_0D.asm:1441-1446`).

Consequences for any drag interaction:

1. An object's screen is a function of its _position in the stream_, not of
   a field it owns. Dragging an object across a screen boundary means moving
   its record into a different run of the stream.
2. Moving a record that carries the new-screen bit shifts every later object
   by one screen. Insert and delete have the same hazard.
3. Between extended `$01` records the counter only increments, so each
   segment of the stream is sorted by screen. A `$01` can set the counter
   lower, starting a new segment. An editor must keep each segment sorted,
   keep every `$01` reset where it is relative to the objects around it, and
   recompute the new-screen bits after any structural edit.
4. Reordering _within_ a screen is safe and is the draw-order operation.
   Reordering _across_ screens is a move plus a re-flag.

So treat the stream as a projection: parse to a list, edit the list,
serialize from scratch, recomputing new-screen bits from each object's
screen. Every edit then rewrites the whole stream, which returns to
section 1: the new stream is rarely the same length as the old one.

## 3. What "acts like" is

### In vanilla, acts-like is the Map16 tile number itself

Map16 definitions carry no behavior byte. When a map loads, `Map16Pointers` is
filled from `TilesetMAP16Loc` by advancing each source pointer 8 bytes per
tile (`bank_05.asm:269-303`), four 8x8 subtiles of two bytes each. There is
no ninth byte and no parallel behavior array in the load path.

The player's block check reads the tile number out of the map's Map16
buffer (`LDA [_0] : STA Map16TileNumber`, `bank_00.asm:13346-13347`), then
translates it through `JSL CODE_00F545` (`bank_00.asm:13351`, routine at
`13410-13461`). That routine rewrites `Map16TileNumber` from game state: the
invisible P-switch block and coins under the blue P-switch timer, the
switch palace blocks, and the silver P-switch. The translation is code, not
a table. The player's page-1 dispatch, `CODE_00F127` (`bank_00.asm:12789`),
is reached only for page-1 tiles: the page byte's `BNE`
(`bank_00.asm:12154-12155`) and `CPY #$11` / `CPY #$6E`
(`bank_00.asm:12161-12164`) gate it, and its callers are the player's
(`bank_00.asm:12193`, `12263`, and `12479` through `CODE_00F120`, which
falls into it). It decides behavior with hardcoded comparisons (`CMP #$2F`, `#$59`, `#$5C`,
`#$5D`, `#$66`, `#$6A`, `bank_00.asm:12790-12810`), followed by
`SEC : SBC #$11 : CMP #$1D` (`bank_00.asm:12828-12831`) to index four
parallel 36-byte tables at `$00F05C`, `$00F080`, `$00F0A4` and `$00F0C8`
(`bank_00.asm:12744-12774`, read at `bank_00.asm:12846-12859`).

So vanilla behavior is range comparisons whose boundaries are immediate
operands, plus data tables indexed by `low byte - $11`. **There is no ROM
location to write that makes Map16 tile `$1A5` behave like tile `$11A`.**
Editing one of the four tables changes only page-1 tiles, and only for the
player. On a stock ROM, "reassign this block's acts-like" has nowhere to
write.

### On the corpus hacks, the table is real and locatable

Found by comparing bytes across the corpus, not from the disassembly, which
is stock and contains no hook.

Stock code calls `CODE_00F545` by `JSL` from exactly four places, each just
after a `STA Map16TileNumber`: `bank_00.asm:13351` (the player),
`bank_01.asm:2965`, `bank_02.asm:2857` and `bank_02.asm:5106`. On all four
edited hacks, all four calls are redirected; `magic` and vanilla keep them:

| call after the `STA` at | stock `JSL` | hacks' `JSL` |
| ----------------------- | ----------- | ------------ |
| `$00F4D5`               | `$00F545`   | `$86F660`    |
| `$01952C`               | `$00F545`   | `$86F700`    |
| `$029613`               | `$00F545`   | `$86F760`    |
| `$02A6E4`               | `$00F545`   | `$86F7A0`    |

GrandPooWorld_V1.2 names the same targets through bank `$06` rather than
its `$86` mirror. All four stubs open with `JSR $F608`. The shared routine,
read from Seven_Vanilla_Levels at `$86F608` (file `$37608`), does this,
simplified (it also guards on `$0D9B` to fall back to the stock routine, and
branches to a second table when the doubled index is negative): it takes
the 16-bit Map16 tile number from `$1693`, doubles it to index a table of
16-bit entries, and looks the result up again while it is `$200` or more.
The final value is written back to `$1693` as the translated tile number.
`$1693` is `Map16TileNumber`, which the stock caller fills just before the
hooked call (`bank_00.asm:13346-13347`). The routine itself is hack code
with no SMWDisX counterpart; this description comes from its ROM bytes.

Acts-like on these ROMs is **a 16-bit value per Map16 tile, in a flat table
indexed by tile number times two, 16384 entries in one 32 KB bank**. The
entries form a redirection chain whose fixed point is below `$200`: a tile
number the stock dispatch above understands.

The table base is the long operand of the `LDA.l` at `$86F623`, so it is
read, not hardcoded. Observed bases: `$118000` (Seven_Vanilla_Levels),
`$138000` (GrandPooWorld_V1.2), `$DB8000` (Grand Poo World 2), `$DC8000`
(Invictus). All four decode as tables: tiles `$000-$1FF` map to themselves
except for a handful of author edits (0 on Seven_Vanilla_Levels, 2 on
GrandPooWorld_V1.2, 5 on Grand Poo World 2, 2 on Invictus), and on
Seven_Vanilla_Levels every entry from `$200` up reads `$0130`. The feature
is in real use. Scope: four hacks, byte comparison only, no Lunar Magic
version metadata; neither format stability across versions nor that these
four hooks are every reader of a Map16 tile number is shown.

**Verdict.** On a ROM that already carries these hooks, "reassign acts-like"
is a two-byte edit at `base + tile * 2`, and it is _not_ a per-map property:
it is per Map16 tile, so it changes that block everywhere in the ROM. On a
stock ROM the feature does not exist, and offering it would mean HackBench
installing the hooks itself, which is patching, not editing.

**HackBench today.** `readActsLikeTable` in `src/rom/ActsLikeLoader.ts` takes a `RomFile` and
returns an empty map without reading it; its comment says reading the hooked
table is a TODO. `TileFactory` falls back to the tile id for every lookup,
so `Tile.actsLike === Tile.id` for every tile of every ROM: correct on
vanilla, wrong wherever a hack's table redirects a tile.

## 4. Cloning a map into another slot

### A slot is three pointers, and one is only two bytes

| table  | address   | entry                 | evidence                        |
| ------ | --------- | --------------------- | ------------------------------- |
| L1     | `$05E000` | 3 bytes (`dl`)        | `bank_05.asm:7680`              |
| L2     | `$05E600` | 3 bytes (`dw` + `db`) | `bank_05.asm:8194`, `8700-8706` |
| sprite | `$05EC00` | **2 bytes** (`dw`)    | `bank_05.asm:8708-8720`         |

The loader indexes L1 and L2 by slot times 3 and sprites by slot times 2
(`bank_05.asm:7228-7250`). The sprite bank is not stored. Stock code writes
it as a literal: `LDA.B #$07 : STA.B SpriteDataPtr+2`, commented "All
sprite data is stored in bank 07" (`bank_05.asm:7257-7258`).

**On a stock ROM, L1 and L2 data can be relocated anywhere; sprite data
cannot leave bank `$07` without an ASM patch.** Bank `$07` is 32 KB, already
holds 24576 referenced bytes on vanilla, and its largest free run is
2193 bytes (`$07E76F`); the 6289-byte tail around it is not all free.

All four corpus hacks carry exactly such a patch. `$05D8F5` becomes a `JSL`
to a routine that loads the bank from a 512-byte per-slot table at
`$0EF100`, where vanilla and `magic` hold `$FF` throughout
([level-table-gate.md](level-table-gate.md) has the byte trace). So on these
ROMs sprite data does leave bank `$07`: 52 to 199 slots per hack name
another bank. On Grand Poo World 2 and Invictus a further detour at
`$05D8E6` branches on live RAM, and `LevelTableGate` refuses the sprite read
there.

### Pointer sharing is the normal case

On vanilla, over all 512 slots:

| table  | distinct values | values shared by more than one slot | slots involved |
| ------ | --------------- | ----------------------------------- | -------------- |
| L1     | 194             | 22                                  | 340            |
| L2     | 34              | 16                                  | 494            |
| sprite | 177             | 29                                  | 364            |

Restricting to the 235 slots that are not on the common pointer (L1 not the filler `$068000`; the 277 on it are maps too, #949): 63 share an L1
pointer with another map, in 21 groups. Reading sprite pointers 2 bytes
wide, 56 of the 63 share all three pointers with another map (`$015` and
`$016` do; their sprite entries are both `DP1Sprites015`,
`bank_05.asm:8730-8732`), 30 have a partner that differs in L2 or sprite,
and 7 have an (L2, sprite) pair no other map in their group has. The 63
hold 32 distinct pointer triples.

### So what does "clone" mean

Two operations, not variants of one:

**Link (repoint).** Write slot B's pointers to equal slot A's: 8 bytes on
a stock ROM, plus the bank byte at `$0EF100` on a hooked one. Needs no free
space and cannot fail. The result is _not a copy_: editing either slot edits
both. On vanilla, 56 maps already share all three pointers with another
map, and 63 share at least L1, so an editor that does not model sharing
will change maps the user did not open.

**Duplicate (copy bytes).** Allocate a free run for the L1 stream, one for
the L2 stream if its bank byte is not `$FF` (`$FF` means a background, not
objects, `bank_05.asm:32-34`), and one for the sprite stream
(in bank `$07` on a stock ROM), copy each, then write slot B's pointers.
Costs `len(L1) + len(L2) + len(sprite)` bytes and can fail for lack of
space. On vanilla the median L1 stream is 135 bytes and the largest 1204, so
the 2759-byte free run in bank `$06` holds a handful of duplicates and then
the ROM is full.

**The dangerous middle case.** Map `$016` shares L1 `$0691E5` with `$015`
and `$017`. Edit its terrain and save: repointing only `$016` silently
duplicates, and writing in place silently changes three maps. Either is
defensible, and both must be stated at the moment of the edit. That is a UI
requirement derived from a ROM fact (#178 is the sprite-pointer half of it).

## 5. Adding, removing and moving a sprite

### Format and termination

One header byte carrying sprite memory (`AND #$3F`) and buoyancy
(`AND #$C0`) settings (`bank_05.asm:7259-7264`), then 3-byte records,
terminated by `$FF` (`bank_02.asm:5253-5255`). Fixed width, no
variable-length case. Records are `YYYYEEsy / XXXXSSSS / sprite id`,
confirmed by the masks the loader applies: `AND #$0F` for the screen
(`bank_02.asm:5263`) and `AND #$F0` for the X position
(`bank_02.asm:5279`). Unlike objects, the screen is a _field_ (`SSSS` plus
the `s` bit), not a running counter, and there is no draw order.

### The stream is still sorted, and there is a hard ceiling

The loader skips sprites whose screen is below the boundary it is loading
(`CMP _1 : BCS`, `bank_02.asm:5265-5266`) and returns at the first one
beyond it (`BNE Return02A84B`, `bank_02.asm:5277`). So the stream must be
sorted ascending by screen, or later sprites never spawn. Sorting is an
invariant an editor must keep, as with objects, but here it is derivable
from each record.

The ceiling: `X` counts stream entries (`INX`, `bank_02.asm:5270`) and
indexes `SpriteLoadStatus` (`bank_02.asm:5282, 5285`), declared `skip 128`
(`rammap.asm:1968`). **A map holds at most 128 sprites**; the 129th writes
past the table into `ExitTableLow` (`rammap.asm:1969`), the per-screen
screen-exit table. That would be 386 bytes of stream, but the loop's index
`Y` is loaded with `LDY.B #$01` (`bank_02.asm:5251`) and steps 3 per sprite
(`:5261, 5268-5269`), so an 8-bit index limits a list to under 256 bytes, 84
sprites exactly (1 + 3x84 + 1 = 254), before the 128-sprite ceiling. `Y` is
8-bit: `SEP #$30` at `bank_00.asm:35`, no `REP` in `GameLoop` (`:49-58`) or
`GM14Level` (`:4405`) before `CODE_028AB1` (`:4535`) reaches `LoadSprFromLevel`
(`bank_02.asm:1410`); callees before it are not each traced, but the 8-bit
immediates (`LDX.B #$00`, `:5250`) need it. An engine limit.
Vanilla's longest is 197 bytes, 65 sprites.

The level-start clear CODE_02ABF2 (`bank_02.asm:5786-5789`) zeroes only
`SpriteLoadStatus` entries `$00-$3F` of the 128; the loader image starts from
zeroed RAM, so entries 64-127 may differ from hardware (vanilla unaffected: no
sprite at index 64 or above is loaded).

Hack sprite streams are only partly measured. Walked from bank `$07`, as the
2026-09-17 measurement did, they reach 2189 bytes; that was the wrong bank.
Walked from the `$0EF100` bank byte, Seven_Vanilla_Levels peaks at 236
bytes and GrandPooWorld_V1.2 at 197, both under the ceiling. Grand Poo World
2 and Invictus still read streams of several thousand bytes, consistent with
their `$05D8E6` detour loading sprite data some other way. **Unverified**
for those two; treat their sprite-stream lengths as unmeasured.

### Growth

171 of 177 vanilla sprite blocks have zero slack, so adding a sprite means
relocating the stream, on a stock ROM only inside bank `$07`. **Removing**
and **moving** a sprite are free: a delete shrinks the stream, and a move
rewrites two bytes in place as long as the screen sort holds.

## 6. Assigning a map to a launch tile

### On a stock ROM there is no launch-tile-to-slot table

Stock SMW stores no translevel numbers. It assigns them at overworld load by
walking the overworld tile array and counting. `CODE_04D7F2`
(`bank_04.asm:5263-5316`):

- zeroes `$800` bytes of `OWLayer1Translevel` and of `OWLayer2Directions`
  (`bank_04.asm:5287-5292`);
- sets a counter to 1 (`bank_04.asm:5285-5286`);
- walks all `$800` tile positions, and for each tile whose number is in
  `$56 <= t < $81` (`bank_04.asm:5297-5300`) stores the counter into
  `OWLayer1Translevel` at that position and increments it
  (`bank_04.asm:5301-5306`).

`OWLayer1Translevel` is a 2048-byte WRAM array at `$7ED000`
(`rammap.asm:2115`). The same counter indexes `DATA_04D678` to set the
tile's `OWLayer2Directions` entry (`bank_04.asm:5304-5305`), so it drives
path data too.

Three consequences on a stock ROM:

1. **A launch tile's translevel cannot be set.** There is no field to
   write. It is the tile's position among launch tiles, in tile-index order.
2. **Adding or removing a launch tile renumbers every launch tile after
   it.** Every later level changes which map it enters, and their path
   directions shift with them. A global edit disguised as a local one.
3. **The only way to point a launch tile at a different map is to move the
   map's data into the slot that tile's translevel already resolves to.**
   That is section 4's duplicate, with a fixed destination slot.

### On the corpus hacks the table is stored

All four edited hacks replace `CODE_04D7F2` with a routine that decompresses
a stored translevel table over `OWLayer1Translevel` instead of counting.
`src/rom/LmTranslevelTable.ts` reads it, and decodes a 4096-byte table on
all four. There a launch tile's translevel _is_ a writable byte, inside a
compressed block, so changing it means re-encoding and possibly relocating
that block. Renumbering is no longer forced on the rest.

### The translevel-to-slot arithmetic

Two independent gates in stock code (`bank_05.asm:7216-7226`):

```
low  byte = translevel >= $25 ? translevel - $24 : translevel
high byte = on a submap ? $01 : $00
```

The low byte is gated on the translevel and the high byte on the submap,
and neither knows about the other. So on a stock ROM the slots reachable
from the overworld are:

- main overworld: `$001` to `$0DB`
- submap: `$101` to `$1DB`

438 slots. `$000` and `$100` need translevel `$00`, which the walk produces
only if its 8-bit counter (`INC.B _0`, `bank_04.asm:5306`) wraps past `$FF`.
Slots `$0DC-$0FF` and `$1DC-$1FF` are unreachable from the overworld at any
translevel value. **Unverified:** the 438 is derived from the two gates; no ROM with a main-overworld translevel above `$24` was
tested. Vanilla reaches far fewer only because of how its own translevels
happen to be numbered and placed
([smw-overworld-levels.md](smw-overworld-levels.md)); that is data, not an
engine rule.

The `$05D8B1` hook changes the high-byte gate: its routine takes the high
byte from the translevel instead of the submap
(`LM_ENTRY_HOOK` in `src/rom/SubmapFlagGate.ts`). The reachable set on a
hooked ROM is therefore not the one above.
[smw-translevel-formula.md](smw-translevel-formula.md) reads both gates'
operands from the ROM, and `isOverworldLevel` now takes the slots the walk
actually produces rather than a fixed range.

### So what is the feature

On a stock ROM, "make an orphaned map into an entry map" means copying the
map's L1, L2 and sprite data into the slot an existing launch tile already
resolves to, overwriting that slot. Not a link: a destructive copy whose
destination the user does not choose. On a ROM with the stored table a real
assignment exists, at the cost of rewriting a compressed block.

## Open questions

| question                                                                   | what it would take                                                                                                                                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whether the unreferenced bytes outside `freespace.txt` runs are free       | A full ROM coverage map, not just the three map pointer tables (#57).                                                                                                           |
| Why relocated L1 blocks carry a median 8 bytes of slack                    | The padding distribution across more edited ROMs; the corpus has four.                                                                                                          |
| How Grand Poo World 2 and Invictus load sprite data                        | Decode the `$05D8E6` detour ([level-table-gate.md](level-table-gate.md)).                                                                                                       |
| What HackBench must write to expand a ROM file                             | The internal header's size byte and the mapper's expectations. Not investigated.                                                                                                |
| Whether a main-overworld translevel above `$24` works on a stock ROM       | Run one. The derivation from `bank_05.asm:7216-7226` says yes; nothing tested it.                                                                                               |
| Whether the four acts-like hooks are every path that reads a Map16 tile    | Enumerate every read of the map's Map16 buffer, not just those routed through `STA Map16TileNumber`.                                                                            |
| What the compare ladder at `$86F663-$86F67C` dispatches to                 | Decode the handlers at `$86F690-$86F6E0`. The bytes show each stub comparing the value `JSR $F608` returns against immediates and branching; what each branch does is not read. |
| Whether the second acts-like table (the `LDA.l` at `$86F639`) is populated | Seven_Vanilla_Levels, Grand Poo World 2 and Invictus hold an operand there; contents not read on any ROM.                                                                       |
| Whether the acts-like table format is stable across Lunar Magic versions   | ROMs with known, differing versions; none in the corpus carries version metadata.                                                                                               |

## Layer 2 stride and wrap

Corrected 2026-10-04 (#459 PR 2 adversarial review): was "L2 uses a different per-screen stride than L1 ($1B0 vs $200)", because that overgeneralised.

- L2's per-screen stride equals L1's in every level mode except 3/4 and 5/6, where the L1 and L2 orientations differ. Write tables `Ptrs00BDA8` vs `Ptrs00BDE8`. SMWDisX `bank_00.asm:6999-7060`. `[EST]`
- `loadL2Objects` builds the grid in L1's layout, so the map view does not depend on the stride. `[EST]`
- `Layer2YPos` shifts image L2 and object-stream L2 alike. SMWDisX `bank_05.asm:7323-7328`. `[EST]`
- BG2 is 64x64 8x8 tiles, so L2 wraps every 512 px vertically. SMWDisX `bank_00.asm:1270-1271`. `[EST]`
- Treat the L2 grid as L1-shaped unless the level mode is 3 to 6. `[INF]`
- The game loads no L2 object stream in level modes $00, $09, $0A, $0B, $0C, $0D, $0E, $10, $11 and $1E: the boss modes $09/$0B/$10 leave `LoadLevel` before Layer 1 (SMWDisX `bank_05.asm:431-437`), the rest end it after Layer 1 (`bank_05.asm:444-457`, mode $00 via the BEQ at 444-445). The map view builds no L2 there and says so in plain words (#637, owner ruling D51). The rule applies only while the opcode at $05803B (`CMP #$FF` on the L2 pointer bank, `bank_05.asm:33`) is $C9. Lunar Magic JMLs over it and reroutes the L2 pointer (its non-$FF pointers in these modes are most likely its own background data, follow-up #876), so any other byte there turns the rule off and hack maps keep today's behaviour; the skip chain at `bank_05.asm:444-457` is byte-identical to vanilla in all four LM hacks, so this is not a claim that the game loads an object stream there. The rule matters only for a stock ROM given an object-stream pointer in one of these modes (an edit): on the corpus vanilla ROM, 0 of 512 slots in these modes have one (all are $FF presets; one machine, one probe). With a stock $C9 the two LoadLevel compare chains (`bank_05.asm:431-437`, `444-457`) are checked by structure (LDA.W of the mode setting, then CMP/BEQ pairs for exactly the ten modes, every BEQ reaching one target); a non-stock chain refuses with "skip chain not recognized" and no stream is read. The four Lunar Magic hacks in the corpus put a JSL at chain A ($0583B8) but carry $5C at $05803B, so they take the hijack path and are unaffected; chain B is identical to vanilla in them. With a stock $C9 and a non-stock chain, the refusal applies to every level mode, not just the ten, because a hack may have added a mode to the chain and the chain is not parsed per mode (owner ruling D57 B; hack support is not a priority). An unreadable $05803B refuses in every mode too (it cannot be read on LoROM in practice). Evidence: synthetic fixtures (all 32 modes on both sides of the gate, one planted change per chain element) plus a corpus-gated vanilla check. `[EST]`

## Layer 1 writes past a screen's edge (#1034)

The level buffer is linear RAM, not a grid, and the handlers walk it with a pointer and an 8-bit Y. Evidence scope for this section: static read of SMWDisX, plus the `layers_v5` Mesen captures of maps $021 and $108 (one machine); no other emulator run.

- Horizontal: a screen is $1B0 bytes (27 rows of 16), screen n at `Map16TilesLow + n * $1B0` (`bank_00.asm:6727-6745`, `rammap.asm:2114`). The row step adds $10 to `LevelLoadPos` and carries into the pointer's high byte, with no row limit (`bank_0D.asm:2018-2031`). So row 27 is row 0 of the NEXT screen at the same column, and a column past 15 is column 0 of the next screen (`bank_0D.asm:1998-2016`). Nothing is dropped.
- Past the last screen the write lands in the buffer's screens beyond `levelLength`, inside the 32 screens ($3600 of the $3800 bytes). Past the buffer's end the pointer's high byte wraps without a bank carry, into `$7E:00xx` work RAM; before its start it falls into `$7EC6xx` or `$7EC7xx`. HackBench marks the object ("Some of its tiles land outside the map's tile space") for those, and for any write past 32 screens.
- Whether the game ever shows a cell past the last screen was not traced (the camera clamp). HackBench draws it in the off-map band at the cell the buffer gives (owner rulings D76 call 2, D52), and says nothing either way.
- A step left off column 0 (`CODE_0DA992`, `bank_0D.asm:2033-2053`) tests the screen and subtracts $1B0, so at screen 0 it is before the buffer. HackBench marks the object; it does not draw on the row above. The midway tape (section below) steps with its own DEY and is not this rule. Evidence: a 6,423-case port-against-interpreter probe of standard objects at screen 0 (static read plus interpreter, one machine). Both rules disagree with the interpreter in many cases (307 under the row-above rule, 268 under the plain one); those are known port divergences in allow-listed routines that predate this branch, not an effect of the rule. The plain rule has 39 fewer.
- Vertical: screens step by $200 (`bank_00.asm:6763-6777`, `6831-6845`), so rows continue screen after screen, for 28 screens ($3800 / $200); HackBench marks a write past row 447 or column 31. The column wrap above adds $1B0 on a vertical map too (the routine has no vertical variant), landing 11 rows down in the other half; that is NOT modelled, columns stay as the object states them.
- Vanilla (488 of 512 slots; 24 boss arenas have no Layer 1; one machine): row spills on $000, $100 and $108 land past the map; on $021 seven cells land on screen 9, rows 0-6, column 15, which its Mesen capture had and the old code lacked. Ten maps write past a one-screen map's column 15 (column 16, and column 17 on $0C5); the grid already held those. Map $111's Layer 2 also changes and now matches the loader's RAM, 6483 of 6483 cells where develop matched 6479 of 6480 (same machine, same `layers_v5` capture set).

## Midway tape at column 0

Extended object $46 (`CODE_0DA68E`, SMWDisX `bank_0D.asm:1618-1633`). Added for #368.

- DEY on the 8-bit Y moves the tape to the row above, column 15, inside the same $100-byte block; at local row 0 Y wraps to $FF. `[EST]`
- The INY after it reads as a screen edge (`bank_0D.asm:1999-2015`), so the pointer gains a fixed $1B0 and Y reloads from `LevelLoadPos` AND $F0. The base lands at `block + $1B0 + local row * 16`. `[EST]`
- Horizontal: a screen is $1B0 bytes, so the base is column 0 of the next screen on the object's row. Vertical: a screen is $200 bytes, so the base lands in another block, not on the object's row. `[EST]`
- Columns other than a block's first keep the plain col-1 / col draw. `[EST]`
- Not modelled: vertical modes 3/4 at screen 14+ jump to $1B00 (`DATA_00BB62`, `bank_00.asm:6779`).
- Evidence: horizontal, the committed L1 differential compares row 18 at column 0 only. Vertical, the production interpreter refuses vertical levels, so the check was an ad hoc run, not committed. No capture. `[EST]`
- Gates (#635): the game draws nothing when `OWLevelTileSettings[TranslevelNo]` ($1EA2+X, X = $13BF) has bit 6, or `MidwayFlag` ($13CE) is nonzero (`bank_0D.asm:1619-1624`). The port reads both from `Cursor.ram` (same address space as the interpreter's `InterpretEnv.ram`), default 0, so every editor view draws the post the author placed, as for a fresh save; a view that hid it would hide authored content. Evidence: SMWDisX read plus synthetic fixtures; no emulator run. `[EST]`
- Seeding `Cursor.ram` (#635): whoever seeds it must source `TranslevelNo` ($13BF) from the overworld tile entered (`bank_05.asm:7214-7215`), so a sub area uses its entry map's translevel, not one derived from the level number.

## Layer 2 vertical position by entrance

Added for #505. The map view draws L2 at `Layer1YPos - Layer2YPos` as the level load leaves them, and which table row the load reads depends on how the map is entered.

- Low bytes. A primary entry (from the overworld, or a screen exit without the secondary flag) indexes `DATA_05D708` / `DATA_05D70C` with `DATA_05F400[map]` bits 3-2 / 1-0. A secondary entry indexes them with `DATA_05FA00[entrance]` bits 5-4 / 7-6. SMWDisX `bank_05.asm:7120-7146, 7323-7335`. `[EST]`
- High bytes. Written only when `DATA_05F600[map]` bit 5 makes the ScreenMode vertical, from `_1 & $1F`, where `_1` is `DATA_05F600[map]` on a primary entry and `DATA_05FC00[entrance]` on a secondary one; L2's only when VertLayer2Setting is not 3. SMWDisX `bank_05.asm:7147-7148, 7336-7337, 7376-7393`. `[EST]`
- The secondary entrance id is the 16-bit index `(flag << 8) | exit byte` the exit path builds before `LDY.B _E`, the same index `DATA_05F800` takes; the exit graph already resolves it. SMWDisX `bank_05.asm:7103-7119`. `[EST]`
- Midway restart. On an overworld entry with `OWLevelTileSettings` bit 6 set, the load jumps past both high-byte writes, which stay 0. The tape sets `MidwayFlag` (which sets that bit) only while `DisableMidway`, `DATA_05F400[map] >> 4`, is nonzero. SMWDisX `bank_05.asm:7349-7373`, `bank_00.asm:13042-13050`, `bank_04.asm:1437-1449`. `[EST]`
- The #637 object gate (no L2 objects in ten level modes, or an unrecognized skip chain) runs first (D51 B): the position and the details note below apply only to maps it lets through, and a refusal is never changed or annotated by the entrances.
- The view takes every way in from the exit graph (`SmwRom.buildLevelExitGraph`'s `entrances`, which also keeps exits into a root or into the same map). When they agree it draws that height; when they disagree it draws the first (overworld, screen exit, midway, then secondary entrances by id) and adds a details note naming the ways in that start elsewhere. With no known way in (an orphaned map or a bonus map the walk never entered) it reads the primary entrance, `DATA_05F400`/`DATA_05F600`, and the separate details note says no route from the overworld was found; an exit graph the ROM refuses has no entrances at all and reads the primary entrance, and the background height says so ("Background height unverified", #1039; Layer 3's position says the same since #910). `[EST]`
- Which entrance the camera heights (Layer 1 and Layer 2, `readInitialLayer1YPos`, `readInitialLayer2YPos`) are read from is `chooseEntrance` in `src/rom/L3Loader.ts`: the primary entrance when the overworld or a screen exit without the secondary flag enters the map, since the game runs the primary path for those (`bank_05.asm:7300-7337`); for any map that is not an entry map the route decides, and a primary exit that also enters it later no longer forces the primary entrance (D66 call 1, #945). The route is `MapEntrances.route`, recorded by the exit graph's one global breadth-first walk (not per level): the entrance on the path with the fewest screen exits from any overworld root; ties go to the lower root slot, then to the object-stream order of a map's exits. It is null when a primary exit got there first, else that secondary id (`:7111-7162`); #909 and #916 chose the lowest id instead. A graph that exists but never reached the map gives an empty record with no route: the primary entrance and a "No route from the overworld reaches this map, so it opens at the first screen." details note of its own (D78 call 2: an unreached map opens scrolled to screen 0, since `readLevelStart` refuses it, and no entrance is called a guess), never joined onto the background height note. Only the scroll stays at screen 0: the layer 2 height and layer 3 camera still read the map's own primary entrance row (`DATA_05D70C` / `DATA_05D708` via `F400`, `L2Loader.ts`, `L3Loader.ts`). A hand-built record with no route keeps the lowest-id rule (only tests build one); an unavailable graph (a hooked hack) reads the primary entrance with no route note; both layers say so as an unverified reason (#910 for Layer 3, #1039 for Layer 2), the same sentence (`EXIT_GRAPH_UNAVAILABLE`) separate from the gate reason, which the #926 merge below joins like any reason both layers share. A secondary entrance's vertical high byte is `DATA_05FC00[entrance] & $1F`, not `DATA_05F600` (`:7147-7148`). Evidence scope: the choice is tested on synthetic ROMs; vanilla, one machine, 11 maps change chosen entrance against the earlier reading and one ($110) changes the camera. Route rule (#945): synthetic cases plus a 512-slot vanilla sweep (`test/suite/integration/entranceRoute.vanilla.test.ts`), one machine: 0 slots change against the lowest-id rule, because the 28 vanilla slots with secondary entrances are all entry maps; 301 of the 512 slots are unreached and get the no-route note, 24 of them non-filler maps ($000, $100, $093-$09B, $193-$19B, $0C5, $0C7, $0C8, $1C8). `[EST]`
- The tables are the game's only while the code that reads them is. `LEVEL_START_Y` (`src/rom/SubmapFlagGate.ts`) checks the loader is reached (`bank_00.asm:2644`) and hashes two spans against vanilla: the secondary-exit branch through the secondary entrance block (`bank_05.asm:7111-7162`, 106 bytes) and `CODE_05D8B7` from its opening `REP #$10` to `CODE_05DA17` (`bank_05.asm:7265-7395`, 272 bytes). Each is one digest over at least 84 and 263 unknown bytes (stated runs and named opcodes subtracted). The first merges the secondary-exit branch and its `_E` index (`:7111-7119`, 22 bytes) with the FA00/FC00 position reads (`:7120-7162`, 84 bytes), none masked; known inside it are 19 stated bytes (`BONUS_PRIMARY` 13, `SCREEN_EXIT`'s `DATA_05F800` load 3, `BONUS_LOAD_JMP` 3) and 3 opcodes the position-read test names. The second merges the index every F000..F600 read goes through (`:7265-7267`, 6 bytes) with the level start positions (`:7268-7395`, 266 bytes), none masked; known inside it are 9 bytes (the 5 position-read opcodes and the 4 further bytes of the two reads the synthetic ROM plants); the literals that used to precede them are inside the spans (#1061). When either differs, the best reading still draws and the details note says the height is unverified and why. Measured 2026-10-11, one machine, on the earlier literal checks of these ranges only: both spans match on the vanilla and magic ROMs and differ on all four corpus hacks. The merged spans were not measured that way: the adversarial reviewer's sweep of 131,325 single-byte alternatives on vanilla covered the whole entry path (D185), not these two spans, and found 0 differences from develop (one machine, one sweep). Whether a hack map shows the note ("Background height unverified") was not observed: the corpus hack maps (Invictus, GrandPooWorld) return "unavailable" before layer notes are assembled. When Layer 3 is drawn and shares the reason, the note reads "Background height and Layer 3 position unverified" (#926). `[EST]`
- One screen exit per screen. `CODE_0DA512` files each screen exit object under `X = byte 0 & $1F`, the screen exit's own screen field and not the screen the stream is on, with a plain `STA ExitTableLow,X` / `STA ExitTableHigh,X` and no check, so a later screen exit object for the same screen overwrites the earlier one. `buildLevelExitGraph` keeps the last per `screenExitScreen`, in stream order, and builds edges from those, but only after `screenExitFilingMismatch` (`src/rom/ScreenExitFiling.ts`) has run the game's own load path for an extended object on the 65816 core (entry LevLoadExtObj, `bank_05.asm:800-803`, then the dispatcher, `ExecutePtrLong` and the handler, with a step budget) and read back that it files per screen as above; no byte pattern, hash or instruction is stated, so a diversion anywhere on the path or a different handler makes the graph unavailable, naming what it left in WRAM; the secondary flag (next entry) is still read from the whole stream. `LevelStart` has the same pattern and is not changed yet (code inspection of `src/rom/LevelStart.ts` `readableScreenExits` loop, no test; it keeps every exit object for a screen). Not modelled: the Layer 2 object stream also reaches `CODE_0DA512` (`bank_05.asm:458-472`, `bank_0D.asm:1062`), so a Layer 2 screen exit can overwrite a Layer 1 one; boss modes $09/$0B/$10 load no objects (`bank_05.asm:431-437`), a pre-existing gap; and `CODE_05DBAC` (`bank_05.asm:7607-7620`) writes `ExitTableLow` at runtime, so "last write" holds at load only. Evidence scope: SMWDisX `bank_0D.asm:1428-1435` for the store; the load path is run with 8 (`_A`, `_B`, byte) cases plus a double write to one screen on synthetic carts that hold their own dispatcher, pointer jump and handler (no run of the game's code shared with the six corpus ROMs beyond 6 bytes), and the stock vanilla and magic ROMs pass while the four corpus hacks do not (one machine); a sweep of all 512 vanilla slots finds 227 screen exit objects and 0 slots with two for one screen (one ROM revision, one machine), so no vanilla edge changes. `[EST]`
- One secondary flag per map. `UseSecondaryExit` is a single byte that every screen-exit object rewrites as the load parses it, and the exit path reads it once, so the last exit object's flag holds for all of a map's exits. `LevelStart` and the exit graph share that rule (`mapUsesSecondaryExits`). Vanilla has no map whose exit objects mix the two flags; the hacks do, but they refuse the exit graph. Not modelled: the game also runs screen exits from the Layer 2 object stream in some level modes (`bank_05.asm:430-472`, extended object 0 reaching `CODE_0DA512` at `bank_0D.asm:1062`), which can overwrite the flag after Layer 1; both readers parse Layer 1 only. Evidence scope: Layer 2 screen exits in 0 vanilla maps, from a parse-level probe, not an emulator run. SMWDisX `bank_0D.asm:1436-1438`, `bank_05.asm:7111-7112, 7300`. `[EST]`
- Vanilla, one machine, 2026-10-10: no map is reached only by secondary entrances; the 28 maps with secondary entrances are all entry maps. Across the 143-map roster no L2 position changes, and one map ($118) gains the height-difference note: it is not vertical, so its midway restart matches its overworld entry, and its secondary entrance $1C3 starts L2 at a different height. Since #945 the unreached slots listed above also carry the no-route note. The four corpus hacks refuse the exit graph, so the Layer 2 position is unchanged on them. `[EST]`
- Not modelled: the castle and ghost house intro scene (`bank_05.asm:7436-7447`), a separate scene that sets both positions to $C0.

## Layer 3 under a smash sprite (#997)

Settings byte $80 with a loaded Layer 3 Smash sprite ($89) is the one case where the game moves
Layer 3 by a sprite, and it does so every frame. Evidence scope: SMWDisX read plus a scan of the
vanilla map data (two tracing passes, no emulator run); vanilla maps with the sprite: $01F, $1D4
and $1FC, all horizontal and all starting Mario at X 16, so the load camera X is 0
(bank_05.asm:7170, UpdateScreenPosition bank_00.asm:13631-13690).

- **Who writes it.** The sprite's main routine calls CODE_00FF61 first, before its lock check
  (bank_02.asm:11123-11124), which writes Layer3XPos and Layer3YPos (bank_00.asm:14778-14803). The
  load-time setup leaves the layer's own scroll code switched off (bank_00.asm:4190-4191,
  bank_05.asm:4481-4484), so nothing else moves it.
- **X.** Layer3XPos is the sprite's X (kept in -256..255, else pinned at $100). The sprite adds the
  camera's per-frame movement to its X (bank_02.asm:11127-11137; the movement is new minus old,
  positive to the right, bank_00.asm:13643, 13752-13755), so Layer 3 scrolls with the camera, at
  Layer 1's speed. State 0 sets the sprite X to $FF80 plus a random 0-63 at the start of every smash
  cycle (bank_02.asm:11147-11166; state 4 returns to it), so each cycle the panel restarts 65-128 px
  right of the screen's left edge, and it pins at $100 only if the camera moves about 321-384 px
  within one cycle. Over time it follows the camera. The very first frame shows the map's placed
  sprite X instead, pinned by CODE_00FF61: $100 on $01F (placed $120, screen 1 column 18, pinned by
  bank_00.asm:14783-14788; a blank screen: BG3 columns 32-63 are empty) and $70 on $1D4 (capture frame 0,
  layers_v5, vanilla, one machine; BG3HOFS reads 920, which is -104 as a 10-bit signed value, on both by
  frame 8). $1FC has no capture; it has the same sprite bytes as $01F, so the same pin, from the map
  data only.
- **Y.** $A0 minus the sprite's Y, plus the shake offset. The camera is not in it, so on screen the
  layer keeps its place vertically (the sprite's Y animates between 0 and $A0 as the smasher falls
  and rises). Before the sprite is loaded, Y is $D0 (bank_00.asm:4192-4195). By capture
  frame 0 the write has already happened: $24 is $A0 on $01F and $1D4 (#1065, layers_v5, vanilla, one
  machine). `loadLevelState` ends prep at $D0 on these maps by design; the map view takes the landing Y,
  which equals frame 0's $24 because the placed and the landing Y are both 0 on these maps (the test
  asserts that from the capture and the sprite list), and the landing X
  (`test/suite/unit/L3SmashCapture.corpus.test.ts` binds X to the smasher slot's X and frame 8
  BG3HOFS, Y to frame 0 $24, and the BG3 tilemap to frame 0). The two captures share landing -104, Y $A0 and
  the same tilemap (one RNG path), so they are one data point.
- **No despawn.** The routine has no off-screen check; only SpriteWillAppear erases it
  (bank_02.asm:11148-11150).
- **Not #563.** The $81 camera-locked case runs CODE_05C40C: Y = Layer1YPos, X adds the camera
  movement plus a drift (bank_05.asm:5504-5571). Different code, different rule.

The map view has no camera, so a smash-driven Layer 3 is drawn once: a single copy of the 512 px
tilemap at world x = column * 8 - Layer3XPos, at the Layer3YPos the code writes, and never repeated
every 512 px. The position is the smasher's FIRST landing, worked out by running the ROM's own code
(`src/rom/sprites/interp/SmashLanding.ts`), with no stored position: the sprite's X comes from GetRand,
and GetRand's state at that point is a function of how many calls ran since power-on.

Call chain, in the order `FIRST_LANDING_SCHEDULE` runs it (a hack-fragility point: one model of the
game's order):

1. Title map load. GM03 loads the map named by the immediate of the LDA at bank_00.asm:2626 (decoded
   as CODE_05D8A2 does, bank_05.asm:7216-7222) and falls into GM11LoadLevel (bank_00.asm:2631); the
   loader calls GetRand once (InitStandardSprite, bank_01.asm:844-845, for the title map's sprite).
2. Target map load, GM11LoadLevel (bank_00.asm:2644-2657), with the RNG the title load left; its
   level-data loader calls GetRand four times (the castle flames' cluster code, CODE_02FA16,
   bank_02.asm:16230-16233).
3. Start-up sprite sweep CODE_02ACA1 (bank_02.asm:5876-5910) fills the sprite slots.
4. Sprite pass 1: the sprite loop (CODE_01808C) runs the smasher's state 0, which takes GetRand's
   low six bits plus $80 as its X (bank_02.asm:11158-11163).
5. Sprite pass 2: the smasher's main calls CODE_00FF61 first, which writes $22/$24.

RNGCalc is zero at power-on (ClearMemory, bank_00.asm:38-42) and only CODE_01AD07 writes it
(bank_01.asm:6101-6119), so five calls arrive at state 0. On $01F, $1D4 and $1FC that gives sprite X
$FF98, so Layer3XPos -104 and Layer3YPos $A0 (corpus tests). Scope: the schedule was checked against
Mesen GetRand hooks on $01F and $1D4 only (force-loaded from the title screen, vanilla USA ROM, one
machine); an overworld entry is expected to match because the title frames and the idle overworld do not
advance the RNG, but that was not run. Later smash cycles re-roll X (-128..-65) from the RNG as it
then stands, so they follow a longer, input-dependent history and are not modelled. When any step
cannot run (a loader shape that is not stock, the sweep or a pass does not return, several smashers,
or the smasher is gone after a pass), the whole result refuses with that step named. The map view then
keeps Layer 3 at its load-time position (as before this chain) and adds an unverified-position note with the
reason; it does not blank the layer or guess. A map whose sprite list has no smasher never runs the chain.

Known blind spot: a hack can keep the loader's stock shapes and still call GetRand outside this schedule (UberASM
level init code, overworld sprites, extra title-demo frames, a patched title sprite or a custom sprite that
runs before the smasher). The chain then gives a confident but wrong X; nothing here can see it.

## How the level load routes a sprite-list entry (#1011)

The loader that places each list entry (SMWDisX `bank_02.asm:5276-5368`) does not run every id as a sprite. In its own order: an id at or above a bound is a scroll command (`bank_02.asm:5290-5309`: the command is id minus that bound, stored with the entry's extra bits as scroll data); the Eeries and the chain platforms have their own loaders (`:5312-5334`); a band from the generator's lower bound up to its upper bound sets `CurrentGenerator` and frees the slot (`:5337-5346`), and the band just below it, from the shooter bound, goes to `LoadShooter` (`:5364-5368`); the ids between the generators and the scroll commands load as a carried shell or a cluster spawner (`:5349-5358`); the rest fill a sprite slot (`LoadNormalSprite`, `:5370`). Shooters then run from the shooter dispatch (`:6827-6832`), not the sprite tables. [EST: SMWDisX read]
`src/rom/sprites/interp/LoadClass.ts` classifies by effect, not by shape: it runs the ROM's own routine (`bank_02.asm:5223`) on the 65816 core once per id, 0-255, with a one-entry sprite list in WRAM on the screen boundary, and the class is the first of three RAM cells the run writes (`Layer1ScrollCmd` $143E, `CurrentGenerator` $18B9, the 8 `ShooterNumber` slots from $1783; `rammap.asm`). A run that returns with none is a normal sprite. The routine is found from the one JSR in the sprite main loop (`bank_02.asm:1410`, address $02:8B1D): that single opcode is checked. The routine that makes the call (CODE_028AB1, `bank_02.asm:1355`, reached by JSL at `bank_00.asm:4535`; it ends in RTL, but the run stops at the call, before that) is run from its own fixed start on the core with DB = 2 and zeroed WRAM, nothing of it restated, except for five seeded runs (cells in `rammap.asm`), each held to the arrival check below, so that every branch of `bank_02.asm:1355-1409` is taken by a run that must arrive; the restore before the sweeps clears them. Run 1: `PlayerSparkleTimer` ($18D3, `:1890`) = 2, so the branch at `:1389-1401` takes the JSL at `:1401` (`CODE_02858F`), which zero state skips. Run 2: `GivePlayerLives` ($18E4, `:1908`) = 2 with `GiveLivesTimer` ($18E5, `:1909`) = 0 and `InvinsibilityTimer` ($1490, `:1635`) = $FF, the lives branch (`:1361-1373`) and the star branch (`:1377-1387`) it falls into, then the JSL. Run 3: lives = 1 with the timer = 1, the countdown (`:1363-1364`). Run 4: lives = 1, timer 0, star = 3, sparkle = 2 and the player's X screen-relative high byte ($7F, `PlayerXPosScrRel+1`, `:689`) = 1, which takes `:1368`, `:1378` and `:1397` round the JSL. Run 5: sparkle = 2 and the player's screen-relative Y ($80, `:694`) = $D0, which takes `:1400` round the JSL. The calls at `:1402-1409` run in each. Branches taken per run, recorded from the core on vanilla (2026-11-07; T taken, u not taken, in the order the run reaches them; `:1387`, `:1364` are BRA): run 1 `:1360` T, `:1376` T, `:1391` u, `:1397` u, `:1400` u; run 2 `:1360` u, `:1362` T, `:1368` u, `:1376` u, `:1378` u, `:1387` T, `:1397` u, `:1400` u; run 3 `:1360` u, `:1362` u, `:1364` T, `:1376` T, `:1391` T; run 4 `:1360` u, `:1362` T, `:1368` T, `:1376` u, `:1378` T, `:1391` u, `:1397` T; run 5 `:1360` T, `:1376` T, `:1391` u, `:1397` u, `:1400` T. Each of the eight conditional branches has both edges run (taken by at least one run, not taken by another), and the two BRA are always taken. A hook planted in the lives, star or countdown code, or a branch there redirected past the loader's call, that fails the arrival check is therefore refused (D196, which accepted that gap, is closed by this; one that returns normally still passes). Instructions of `:1390-1401` executed per run: run 1 all of them, the JSL included; run 2 `:1395-1401`, with the JSL taken; run 3 `:1390-1391` only (the BEQ at `:1391` goes straight to `:1402`); run 4 `:1390-1397` (the BNE at `:1397` goes to `:1402`); run 5 `:1390-1393` and `:1395-1400`, the BCS at `:1400` going to `:1402`; `:1392-1393` is run in runs 1, 4 and 5 and `:1401` in runs 1 and 2. Registers A, X and Y are zeroed at the start of each run. A sweep planting a loop (`80 FE`) at each of the 48 instruction starts from `$02:8AB1` to `$02:8B1A` of vanilla, decoded from the ROM, reads `unavailable` on all 48, and so does setting the offset of each of the ten branches in that range to $FE (a branch to itself, seen only by a run that takes it) (corpus test, 2026-11-07); a NOP'd JSL at `:1401` reads ok. Evidence scope: the 7 ROMs, of which the 6 that pass the call-site check run the stretch, one run each, 2026-11-07; three repoint that JSL and still arrive. It must arrive at the loader's entry with the stack where the site's own JSR leaves it under the routine's own PHB, within 10,000 steps, with the site's own return address on the stack, or the table is `unavailable` ("the sprite main loop does not reach the level loader's call"); the five runs take 427, 443, 315, 325 and 319 steps on vanilla, Magic and Seven_Vanilla_Levels and 434, 450, 322, 332 and 326 on Grand Poo World 2 1.1, Grand Poo World 1.2 and Invictus 1.0 (one run each, 2026-11-07; all arrive, and the classification of vanilla and the table pinned by the nightly sweep are unchanged). A callee that pops its return and leaves, loops, returns out of the stretch, plainly jumps or calls to the entry from a callee, or calls it from the stretch itself is refused, on that seeded path (a callee that forges the site's whole frame is not); three limits stay: nothing above the routine's entry is proved (that entry is the routine's own fixed start, so the stretch begins there; that the routine is called in play is not shown), a hook that returns normally, or comes straight back, still passes, and the callees' own paths are run only as far as the seeded runs take them (their branches are not enumerated). The target is read from the operand and must open with a direct-page load. Seeded: the list pointer ($CE-$D0), `Layer1ScrollDir` $55 = 1 (a zero boundary offset, so the entry is on the boundary) and DB = 2; no level load runs. Every run starts from a restored machine (WRAM, SRAM, the multiply units) with A, X and Y zero. A run must read the entry's id before it writes or returns; a refused run (BRK, leaving ROM), the step cap (50,000 per id), or a return with the stack wrong makes the whole table `status: 'unavailable'` with the id; a stack-balanced arrival at the return address in another bank's mirror of bank 2 counts as a return (three hacks return that way). The table is also unavailable unless it holds routed and normal ids, each class is one run of at least two ids in the order shooter, generator, scroll, and its written value steps with the id (a hack that stores to a cell for every id otherwise reads as a class; one id has nothing to step against). The sweep then runs again once per extra-bit combination of the entry's flags byte ($04, $08, $0C), because on Grand Poo World 2 1.1, Grand Poo World 1.2 and Invictus 1.0 bit 3 moves the shooters to ids 192-207 and the generators to 208-223 (one run each, 2026-11-05). Under $08 and $0C each sweep runs the ids that are routed (shooter, generator, scroll) with the bits clear; under $04 it runs all 256 ids, so a plain normal id that bit 2 moves into a routed class, or whose run proves nothing, is seen. A class keeps its ids under a combination only if every id of it lands in the same class storing the same value in the same cell (for a shooter, the same `ShooterNumber` slot); one id that differs takes that class's ids back to normal for that combination, and a run that proves nothing (a refusal) fails only the class it belongs to, the other classes being judged on their own. A normal id that $04 moved answers as the class it moved to, which is a change and boxes it; one whose $04 run proved nothing (a refusal, a run that never read the entry) answers 'generator', a stand-in that forces boxing (any routed class but scroll, the one that unboxes). `of(id, bits)` answers from this, so an entry with extra bits is a quiet scroll command only if its combination kept scroll, and any other id with extra bits keeps its box: bit 3 boxes everything but a kept scroll command, and bit 2 alone boxes a routed id whose class the combination changed. When the table is `unavailable`, no combination can be judged, so every sprite with extra bit 2 or 3 is boxed with the reason `loaderUnreadable` (the words: the app could not read how this ROM's sprite loader treats the extra-bits marker), the goal tape's bit 2 included: never drawn with vanilla art and never hidden (the Properties frames text and the box hover carry the same reason; [decision](../decisions/2026-11-11-unreadable-loader-boxes-extra-bits.md), proposed). A caller that supplies no routing at all (the castle flames, whose entries carry no extra bits) is not an unreadable loader and is unchanged. The frames answer for a child a parent drew takes `drawnBy` from the map's own reply for the same working-copy bytes (#1443), so it routes as the map does; only when the model builds and that reply's compute then throws does it draw the map's sprites again, through `drawnByParent`, which routes the same way (a map whose model does not build, as on the 24 vanilla maps that answer unavailable, stops earlier and answers unavailable). On the corpus, Kaizo Kindergarten and Seven_Vanilla_Levels are the two refused loaders, so every extra-bit sprite on them is boxed. Not seen: anything after the first write to a cell (the scroll command's setup call, run to its end on the ten ids $F6-$FF, refuses on eight of them and unbalances the stack on $F7 and $FE in the reviewer's run, which is why the run stops at the write), a vertical map (it moved no band in the measured ROMs; extra bit 2 moved none either: a 256-id sweep under $04 changed 0 ids on vanilla, Magic, Grand Poo World 2 1.1, Grand Poo World 1.2 and Invictus 1.0, one run each, one machine, 2026-11-08; under $08 and $0C the three hacks change 17 shooters and generators to normal), whether a given frame reaches the routine, and what a hook does after the store. The verdict is cached by the ROM bytes the runs read (`RunCache`), plus the entry from the call site and the mapper byte, which are checked on every call; an edit to a byte a run read recomputes it and an edit elsewhere does not. The first call on a ROM version costs about 26 ms on vanilla: 5 stretch runs, the 256-id sweep, the 256-id sweep under $04 and the 42 routed ids under each of $08 and $0C, which is 601 runs, or 0.043 ms a run on average, JIT warm-up included (5 cold single-call processes, one call each: 26.2, 27.0, 25.9, 26.4 and 26.3 ms; one machine, AMD Ryzen 9 5950X, Node 26.3.1, vitest, 2026-11-08; the previous sweep, 387 runs, measured 20.1, 20.0, 20.3, 19.7 and 31.1 ms in the same way). It is paid once per ROM version, then cached; a later call costs 0.022 ms (mean of 200 calls in each of those 5 processes, same machine). The worst case on a crafted ROM is bounded by steps, not measured in time: at most 5 x 10,000 stretch steps (`STRETCH_CAP`) and 256 + 256 + 2 x 255 = 1,022 sweep runs of at most 50,000 steps each (`STEP_CAP`), 51.15 million steps in all (5 x 10,000 + 1,022 x 50,000), once per ROM version; no time per capped run has been measured on this build, so no wall-clock worst case is claimed. Measured with the extra bits clear: the vanilla and Magic ROMs give ids 0-200 normal, 201-202 shooter, 203-217 generator, 218-230 normal, 231-255 scroll; Grand Poo World 2 1.1, Grand Poo World 1.2 and Invictus read the same table; Kaizo Kindergarten is refused (its call goes elsewhere) and Seven_Vanilla_Levels is refused (its run for id $00 never reads the list entry; one machine, 2026-11-05). [EST]
A shooter, generator or scroll command therefore has no sprite code to run and no picture; the map shows the quiet marker for them, and for any sprite whose run completed with every pass empty or removed itself.
