# SMW Level Rendering Pipeline

Pipeline from ROM bytes to canvas pixels. `src/rom/` is shared by the Theia app and the reference VS Code extension; the last two files in the table and the Render Order and Message Protocol sections describe the reference extension only (`src/providers/`, `src/webview/`: not shipped, no new features).
Keep this document in sync whenever the corresponding source files change.

---

## Source Files

| File | Role |
|---|---|
| `src/rom/SmwRom.ts` | ROM access - pointer resolution, level data reads |
| `src/rom/LevelParser.ts` | L1/L2 header + object stream parsing |
| `src/rom/ObjectExpander.ts` | Object → 2D Map16 tile grid |
| `src/rom/Map16.ts` | Map16 tile definitions (4 subtiles per 16×16 tile) |
| `src/rom/GfxLoader.ts` | GFX file loading, VRAM slot assignment |
| `src/rom/PaletteLoader.ts` | CGRAM assembly from ROM palette tables |
| `src/rom/TileRenderer.ts` | Atlas build: Map16 + VRAM + CGRAM → RGBA tiles |
| `src/providers/MapEditorProvider.ts` | Reference extension only: orchestrates the pipeline; sends data to webview |
| `src/webview/mapEditor/main.ts` | Reference extension only: canvas renderer in the webview |

---

## Pipeline Overview

```
ROM
├─ L1 data ──($05E000 interleaved ptr table, stride 3)──► parseLevelObjects()
│                                  │              │
│                               header          objects
│                                  │              │
│                           spriteSet          expandLevel()
│                           bgColor                │
│                           bgPalette          L1 tileGrid
│                           levelLength     (Map16 IDs per cell)
│
├─ L2 data ──($05E600 interleaved ptr table, stride 3)──► kind: level-mode dispatch
│                                  │            (bank_05.asm:1099-1135, read by
│                                  │             L2UploaderTable.ts); bank byte
│                         ┌────────┴──────┐      is cross-checked against it
│                    objects mode        image mode (bank = $FF)
│                  parseL2Objects()      LC_RLE1 tilemap (L2Loader.ts)
│                         │
│                    expandLevel()
│                         │
│                    bgTileGrid
│
├─ Sprite data ──($05EC00 ptr)──► parseLevelSprites()
│                                        │
│                                   sprite list {x, y, spriteId}
│
├─ Tileset ID lookup ($05D760)
│     spriteSet → ROM[$05D760 + spriteSet] = tilesetId
│
├─ GFX assignment tables
│     $00A92B[tilesetId × 4] → {fg1, fg2, fg3, an1} GFX file indices
│     $00A8C3[spriteSet × 4] → {sp1, sp2, sp3, sp4} GFX file indices
│
├─ GFX pointer tables ($00B992 / $00B9C4 / $00B9F6)
│     index → SNES address → LC_LZ2 decompress → detect bpp → decode
│     → GfxSheet (array of 128 tiles × 64 palette indices)
│
│   Corrected 2026-11-07: was "always: decimal 32 → an2, 33 → bg1" with BG slots an2 ($200) and bg1 ($280), because `VRAM_SLOT_NAMES` in GfxLoader.ts has only sp1-sp4, fg1-fg3 and an1; GFX32/33 are DMA'd to OBJ space at runtime (MarioGFXDMA, bank_00.asm:4580) and GfxLoader does not load them.
│   VRAM slot layout (each slot = 128 tiles of 8×8, chars = VRAM char base):
│     fg1: chars $000–$07F    ← FG/BG tileset slot 1
│     fg2: chars $080–$0FF    ← FG/BG tileset slot 2
│     fg3: chars $100–$17F    ← FG/BG tileset slot 3
│     an1: chars $180–$1FF    ← Animated FG (4th byte of FGBG table)
│     sp1–sp4: OBJ char space ← Sprite GFX (not used in BG tile atlas)
│
├─ Map16 tables ($0D8000 page 0, $0DC000 page 1)
│     tile ID → Map16Tile { tl, bl, tr, br }   (subtile order: TL, BL, TR, BR - column-major)
│     each SubTile: { charNum: 10 bits, palette: 3 bits, priority, flipX, flipY }
│     SubTile word format (2 bytes LE): YXPCCCTT TTTTTTTT
│       Y=flipY, X=flipX, P=priority, CCC=palette(0–7), TT TTTTTTTT=charNum
│
├─ Palette tables → CGRAM (256 colors = 16 rows × 16 cols)
│     Row  0: BG tile colors variant 0 ←── $B0B0 (+24×bgVariant from $B0E0 region ⚠)
│     Row  1: BG tile colors variant 0 ←── $B0C8 (+24×bgVariant ⚠)
│     Row  2: FG tile colors           ←── $B190 (variant 0; variants 1–n from $B1C0 ⚠)
│     Row  3: FG tile colors           ←── $B1A8
│     Rows 4–8: Sprite palettes        ←── $B348 + spriteSet × 120
│     Rows 9–13: standard colors, player variant overlaid on row 8 (see PaletteLoader.ts header)
│     Rows 14–15: level sprite colors ←── $B318 (variant-selected)
│
│   Back area color: $B0A0 + backAreaVariant × 2 (single BGR555 word)
│   Custom per-level palette: $0EF600 + levelIndex × 3 → 514-byte block
│     ($000000 = vanilla, $FFFFFF = LM not installed)
│
└─ Atlas build (TileRenderer.ts)
      For each unique Map16 tile ID in L1 + L2 grids:
        tile ID → Map16Tile → 4 SubTiles
        each SubTile:
          charNum → VRAM lookup (getCharPixels) → 64 palette indices (8×8)
          palette (0–7) + pixel index → CGRAM[palette][pixel] → RGBA
          apply flipX / flipY
        assemble 4 × (8×8) → 16×16 RGBA tile
        pack tiles into flat atlas (row of TILE_PX-wide cells)
      Output: atlasData (RGBA bytes), atlasWidth, atlasHeight, tileUvMap (tileId → {col, row})
```

---

## Render Order

Corrected 2026-11-07: was a fixed four-step list (back area, L2, L1, sprite markers), because `SmwMap.render` walks a priority pass table (`src/rom/model/RenderPass.ts`) that interleaves BG and OBJ priorities and includes Layer 3; the rule and its citations are in [obj-priority.md](obj-priority.md). The Theia map view stacks, bottom to top, a checkerboard, the back area, then per-screen canvases (`map-view-widget.tsx`). [EST: read both]

---

## SNES BG Mode

SMW uses **Mode 1**:
- BG1 (Layer 1): 4bpp, 16 colors per tile, CGRAM sub-palettes 0–7
- BG2 (Layer 2): 4bpp, 16 colors per tile, CGRAM sub-palettes 0–7
- BG3 (Layer 3): 2bpp - the status bar, and the per-level image the map editor draws (see "Layer 3 (BG3)" below)
- All sprites: 4bpp, CGRAM sub-palettes 8–15 (OBJ space, separate from BG VRAM)

The 3-bit palette field in each Map16 SubTile (CCC = 0–7) selects one of CGRAM rows 0–7.
SMW assigns these rows per layer type:
- Rows 0–1: Layer 2 BG tiles (BG palette variants)
- Rows 2–3: Layer 1 FG tiles (FG palette variants, derived from spriteSet & 0x07)
- Rows 4–8: Sprite palettes (selected by spritePalette field)

---

## Layer 3 (BG3) in the map editor (#561, #562)

BG3 is not only the status bar: `Layer3Setting` (`$05F200` bits 7:6) picks a
per-tileset image (a tide, cage bars, windows). The map editor draws it at its
load-time state, on every level mode except the Mode 7 boss rooms, with no
animation (#115). Design: `docs/superpowers/specs/2026-10-05-layer3-compositor-modes-design.md`.
Code: `src/rom/model/L3Model.ts`, `src/rom/LevelScreenTables.ts`,
`src/rom/model/ScreenPlanes.ts`, `src/rom/model/ColorMath.ts`, `drawL3Planes` in
`theia/extension/src/node/map-screen.ts`.

**The mode tables.** The level mode (header byte 1, bits 4:0) indexes five
tables loaded at `bank_05.asm:542-553`: main screen (`LevMainScrnTbl`, $212C),
sub screen ($212D), CGADSUB (`LevCGADSUBtable`, `bank_05.asm:495-499`), the
special-level setting and `VerticalTable` (`bank_05.asm:480-504`). Bit 7 of
`VerticalTable` is layer 2 interactive (`bank_00.asm:11736-11738`); the toolbar
calls layer 2 Foreground then, Background otherwise. The core reads the tables
through the operands of the loader's `LDA.L` loads, one 27-byte site that must
match exactly once, and falls back to the pre-#561 stacking with no color math
when the loader is hooked. A nonzero special setting is a boss room (Iggy/Larry
`$80`, Reznor/Morton/Roy `$C0`, Bowser `$C1`; `rammap.asm:1331-1338`); bit 7
sends NMI to `Mode7NMI` (`bank_00.asm:233-235`), so layer 3 is refused there.
The core also requires BG mode 1 (`BgMode.ts`), because the designations only
mean BG1/BG2/BG3 there.

**Per-screen planes and color math.** The SNES composites the main and the sub
screen separately and then does color math between them (CGWSEL is `$02`: add
the sub screen, `bank_00.asm:1285`; windows are not modeled). `screenPlanes`
turns the two designations and the BG3 priority bit into two bottom-to-top plane
lists, each `ppuDrawOrder` filtered to the layers on that screen (OBJ and BG4
dropped). `composeScreen` takes the topmost opaque plane of each list (the
black backdrop when none: CGRAM color 0 is cleared before every palette upload,
`CODE_00922F`, `bank_00.asm:2046-2049`); if that main pixel's layer, or the
backdrop, has its bit in CGADSUB it adds or subtracts (bit 7) the sub pixel, or the fixed color where the
sub screen drew nothing, in 5-bit space, halving (bit 6) only against a real sub
pixel and clamping to 31. CGADSUB is the table value minus BG3 where
`CODE_009FB8` clears it (`TRB.B ColorSettings`, `bank_00.asm:4196-4198`), kept
only for a camera-locked `$81`-`$BF` byte (`$00` is cleared too); the fixed
color is the back area (`BackAreaColors`, `bank_00.asm:5623-5628`, sent to the
PPU as COLDATA via `CODE_00AE47`, `bank_00.asm:5867-5885`). The back area color
is not the main backdrop: it shows only where main and sub both draw nothing
(there `composeScreen` stays transparent and the view's back area layer shows
it), and layer 2 is never tinted by it. The half skip against the fixed
color is read from snes9x `tileimpl.h:176-181` and bsnes `ppu-fast/line.cpp:111`
(GitHub master, 2026-10-05, not run on hardware); it is pinned in
`ColorMath.test.ts`. The standard layout (main `$15`, sub `$02`, CGADSUB `$24`
minus BG3, whatever the back color) is the identity case: layer 2 alone on the sub
screen sits under every main-screen layer, as in #561. Mode 0C (CGADSUB `$70`)
is not: where layers 1 and 3 are empty, layer 2 shows halved.

**Priority bit and stacking.** Header byte 2 bit 7 becomes `MainBGMode` bit 3
(`bank_05.asm:590-597`): BG3's priority-1 tiles go in front of BG1 (set) or
just behind BG1's low plane (clear). Hardware order is only between layers on
the SAME screen (`docs/rom/obj-priority.md` section 1). Back to front on the
standard layout:

```
layer 2 low, layer 2 high            (sub screen: under everything)
layer 3 low
layer 3 high                         (bit clear)
layer 1 low, layer 1 high
layer 3 high                         (bit set)
```

Other modes differ only in which layers sit on which screen: modes 02 and 08
(main `$17`, sub `$00`) put all three BG layers on the main screen, so layer 3
is behind layers 1 and 2; mode 0E (main `$04`, sub `$13`) puts layer 3 alone on
the main screen and adds it onto the sub screen's layers.

**Where layer 3 sits.** `CODE_009FB8` (`bank_00.asm:4139-4199`), by settings
byte: bit 7 clear is a tide (`$00`/`$01` start at Y `$70`, `$02`-`$7F` at
`$40`); `$80` and `$C0`-`$FF` are Y `$D0` (`CODE_00A012`); `$81`-`$BF` are Y
`$C0` on Castle1 and Underground1 (`CODE_009FFA`) and **camera-locked** on every
other tileset, which branches to `CODE_00A01F` without writing a Y
(`bank_00.asm:4174`). The gate is that ASM condition (`l3LoadTimeY`), not the
loader's older `=== 0x81`; on vanilla every camera-locked map is drawn
world-locked: `$011`, `$130` and `$1C1` (#563, #1089) and `$018` (mode 0E, #805;
docs/rom/layer3-world-locked.md). A tile row R is at level Y `R*8 - Layer3YPos +
Layer1YPos`; a tide repeats every 256 px over columns 0-31 and its second copy
of the tilemap is not drawn; the status-bar rows 0-7 are not drawn.
`L3Loader.l3InitialYPx` disagrees with the ASM for `$C0`-`$FF` (0, the ASM says
`$D0`) and for Castle1/Underground1 `$81` (`$D0`, the ASM says `$C0`); the
renderer does not use it.

**Tide X (#808).** A tide is any settings byte `$01`-`$7F`: `CODE_009FB8` stores the raw byte as Layer3TideSetting (`bank_00.asm:4153`). While Layer3ScrollType is 0 and the game is not paused, each GM14 frame `CODE_05C40C` (`bank_05.asm:5505-5509`) sends a nonzero tide setting to `CODE_05C494`, which reaches `CODE_05C4EC` at once for every byte but `$01` and after its Y step for `$01` (`bank_05.asm:5575-5629`). In 8-bit mode that does `$22 = $22 + 1 + Layer1DXPos` and then writes 1 to `$23`. So BG3 X is `$100 | ((x0 + frames + sum of Layer1DXPos) & $FF)`: world-locked 1:1 with the camera plus a 1 px per frame drift, mod 256 (the rule is documented here and not expressed in code, by ruling). The scope is the condition above: a message box sets Layer3ScrollType and zeroes `$22`/`$23` (`bank_05.asm:3429-3434`), so does the end bonus (`bank_05.asm:6413-6418`), pause stops the ticks (`bank_00.asm:4455-4456`) and message frames return early (`bank_00.asm:4406-4409`). Bytes `$02`-`$7F` share this X path and keep Y static (`$40`); only `$01` sweeps Y. No load step writes `$22` on a tide (`bank_00.asm:4139-4164`, `bank_05.asm:4784-4798`), and `ClearMemory` runs only at reset and GM03 (`bank_00.asm:42, 2615`), so X 0 at the first tide frame is a post-clear default: re-entering a level keeps the old value (ASM only, not run). HackBench draws a tide at X 0. The picture is safe because a tide draws 32 columns on a 256 px repeat, so X 0 and `$100` draw the same.

*Why the captures read 271 on `$0BE` and `$0C1`.* On every load the first strip build falls one frame after the first GM14 frame (`$002` GM14 at 497, strip 498; `$102` 498/499; `$127` 492/493; the entrance room of `$0BE` and `$0C1` 493/494). `$0BE` and `$0C1` build that strip at frame 981 after the reload, so the real level's first GM14 frame is 980, and the capture anchor at 995 is 15 frames later (995 - 980 = 15 on both). The anchor lags because PlayerAnimation stays `$0A`. The entrance room runs no tide code: it stores Layer3Setting from DATA_05D78A (`bank_05.asm:7465-7466`), `CODE_009FB8` goes to `CODE_00A012`, which does `INC Layer3ScrollType` (`bank_00.asm:4145-4146, 4191`), ProcScreenScrollCmds skips `CODE_05C40C` while that is nonzero (`bank_05.asm:4482-4484`) and GM11 clears it (`bank_00.asm:2640`). So `$0BE`/`$0C1` read `$100` + 15 because 15 ticks ran before frame 0, and `$002` reads X 0 because none had. Cross-check: `CODE_00A5F9` leaves EffFrame at 8, 16, 24 or 32 (`bank_00.asm:4891-4899`); `$002` reads 16 at X 0 and `$0BE`/`$0C1` read 47 = 32 + 15. Evidence scope: 5 `layers_v5` captures (`$002`, `$102`, `$127`, `$0BE`, `$0C1`), read once, one machine; 980 is inferred from the strip offset, not logged; `$0BE`'s room index in DATA_05D78A was not traced. Later windows read `$100` + (15 on `$0BE`/`$0C1`) + frames since the anchor (`$002` window 11 reads 502 = `$1F6`; `$0BE` window 3 reads 430 = `$1AE`); no capture exercises a nonzero Layer1DXPos term (ASM only). `$0C1` enters at camera X 652, so its world phase differs from X 0 (`drawL3Planes` uses xOff 0, `theia/extension/src/node/map-screen.ts:264`); ruled not a bug: #1213 closed by 130A (a still map view has no single right tide offset, so the default stays).

**Hooked code, vertical maps, crusher colors.** The Y values above and the
tide path are the stock code's (`CODE_009FB8..CODE_00A044`,
`CODE_05C40C..CODE_05C493`), so `L3CodeGate.ts` fingerprints both with SHA-256
and a mismatch skips layer 3 ("hooked layer 3 code"). `JSL CODE_05BC72` may
name its FastROM bank `$85` (ten hacks and Seven Vanilla Levels differ from stock
only there); that one byte is read as `$05`. Measured on `hackbench-tools`
(107 carts: the 6 corpus carts and 101 hacks, one machine): 40 pass the gate and
37 also have a readable layer 3 GFX range. Of the 6 corpus carts, vanilla,
Lunar Magic and Seven Vanilla Levels pass; Grand Poo World 2 1.1, GrandPooWorld
1.2 and Invictus do not. A cart whose GFX loader (`CODE_00A993`) is hooked has no
readable range and skips layer 3 as well. Vertical maps draw layer 3 only on the traced
screen-locked path (#806): a settings byte `$81`-`$BF` on Castle1 or Underground1 (tileset 1 or 3)
reaches `CODE_009FFA` (`bank_00.asm:4175-4182`), which sets Layer3XPos = Layer1XPos / 2 and
Layer3YPos = `$C0` once; per frame `CODE_05C421` (`bank_05.asm:5515-5519`) follows camera X and
never copies Y (`CODE_05C48D` is skipped, `:5569-5572`). Nothing there depends on the map being vertical, so the band is screen-locked: Layer3YPos stays `$C0`
whatever the camera Y, and every vertical screen shows the same band (tilemap rows 32-55 at
y 64..255 on vanilla $1CE), so the camera Y at load does not place it. The editor draws the full
256 px screen while the game's display ends at line 224, the same as the horizontal path; nothing is
clipped. X parallax (Layer3XPos = Layer1XPos / 2, `bank_05.asm:5516-5518`) is not modelled, same as
horizontal; the capture's windows are all at camera X 0. Evidence scope: capture `layers_v5` `1ce`, 5 windows (camera
Layer1Y 0, 256, 512, 768, 1024), Layer3Y = BG3VOFS = 192 in all five and the visible BG3 band identical;
one machine, vanilla. Every other vertical case stays refused: `$00` off tilesets 1 and 3 gets the same
"camera-locked layer 3" reason as a horizontal map; `$81`-`$BF` off them, which draws world-locked on a
horizontal map (#563), gets "vertical maps" unless BG3 is alone on the main screen (mode 0E), which stays
"camera-locked layer 3"; and a tide byte, `$80` or `$C0`+ on any tileset,
or `$00` on tileset 1 or 3, gets "vertical map with an untraced layer 3 type". Vanilla: the sweep test "vanilla
vertical maps with a drawn layer 3 are exactly $0E7 and $1CE" finds only those two.
Settings
`$00` is Layer3TideSetting 0 (not a tide: 512 px repeat, whole tilemap), the non-tide path of `CODE_05C40C`: off Castle1
and Underground1 it sets Layer3YPos = Layer1YPos every frame
(`CODE_05C428` to `CODE_05C48D`), so it is camera-locked like `$81`. A `$80`
level runs `CODE_00A007` (`bank_00.asm:4184-4189`), which copies
`BigCrusherColors` over CGRAM colors 12-15 after `LoadPalette`
(`bank_00.asm:4868-4870`); the level palette path applies it (`readCrusherColors`),
so layer 3 palette 3 and any layer 1 or 2 pixel using those colors show it.

**Measured, one ROM.** Over the vanilla ROM's 512 slot ids that have level data
(one machine, `buildL3Verdict` against a straight decode, with an empty palette
and no vertical flag; a scratch sweep tallied by reason, Mode 7 taken from the
mode's `special` table, not committed; measured after #805): layer 3 is drawn on
26, refused as camera-locked on 0, in a Mode 7 room on 24, and 462 have no
layer 3. Before #563 and #805 it was 22 drawn and 4 camera-locked (`$011 $018
$130 $1C1`); #1089 made it 25 drawn and 1 refused (`$018`), and #805 drew `$018`
(mode 0E), the additive layer 3 over layers 1 and 2
(docs/rom/layer3-world-locked.md). `$009`, `$0E7` and `$1CE` draw. With each
map's real vertical flag the tally is the same: `$0E7` and `$1CE` are the only
vertical maps with a layer 3, and both draw since #806; before #806 both were
refused as vertical maps, 24 drawn (same scratch sweep, merged code and develop
4d45665e, one machine, 2026-11-13). The 24
Mode 7 rooms also have no layer 3 setting, so their verdict reason reads "no
layer 3": the reason is reported before the Mode 7 one, the tally above is not.
The corpus sweep in
`test/suite/unit/MapScreenL3.test.ts` compares every slot's priority bit, plane
lists, CGADSUB and draw decision with a straight decode of the header and the
tables.

---

## The L1 handler interpreter

`src/rom/objectHandlers/interpret.ts` (#351) runs an object handler's own
bytes and returns its Map16 buffer writes, or a refusal with a reason. Phase 1
only compares it with the hand ports; the ports still render.

**State.** A, X, Y (8- or 16-bit, with M/X), N, Z, C, DB, the direct page,
and a typed stack of call frames and data bytes. Any value may be UNKNOWN.
The loader's direct-page inputs are set as `bank_05.asm:677-782` leaves them:
`_A`/`_B`, `$57`, `$59`, `$5A`, `$6B`, `$6E`. Other inputs are named:
`$1928`/`$1BA1` (screen), `$1931` (tileset), switch palace flags, and the
game-state bytes (item memory, coins, 1-ups, moons, midway), which default to 0.
Buffer reads see this object's own writes, else `$25` low / `$00` high; what
earlier objects left is a phase 2 input. Writes come back as buffer addresses;
`applyWrites` turns them into a horizontal-level grid.

**Primitives.** Only two. `JSL` to a routine whose 36 bytes hash to
ExecutePtrLong (`bank_00.asm:864-884`) reads the inline `dl` table and leaves
`_0`-`_5`, A, Y, C and M/X as the routine does. `MVN` copies inside one
Map16 buffer. Every shared helper (page select, write+advance, row+1,
bookmark, merges) runs inline from the ROM.

**Refusals.** An opcode+mode outside the 65 measured on vanilla; `JSL` to
anything but the dispatch; a return over pushed data, or of the wrong kind
(the loader JSLs the entry, so it must end in `RTL`); execution or a dispatch
target outside the $8000-$FFFF half of a ROM bank; a read of unmodelled RAM,
SRAM or unmapped space; an UNKNOWN value at a branch, an index, a pointer or a
buffer write; a write outside the buffers, the direct page (direct-page mode
only, and never the loader's `$65`-`$67`) and `$1BA1`, so ext `$00`/`$01`
refuse (the parser owns screen exits and jumps); an absolute write while DB is
unknown; the budgets.

**Budgets.** 250,000 steps and 16,384 buffer writes per object. Vanilla's
largest completed run needs 99,776 steps (CODE_0DBADC) and 13,470 writes
(the castle wall, CODE_0DDF3A), measured at screen 1, row 2, column 3.

**Differential.** `test/suite/unit/L1Interpret.corpus.test.ts` runs every
object, size and tileset dispatcher on vanilla against the ports, at columns
0, 3 and 15 of screen 5, each on a row where the object fits (moving it down a
row moves every write down a row), on a blank grid. Each known disagreement is
allow-listed by routine (`test/suite/support/l1AllowList.ts`) with an issue
number or the quirk it is, plus the exact number of cases it absorbs and a
digest of the interpreter's output, so an entry cannot quietly widen. A row
flagged `offScreenOnly` (#453, only the #300 row today) absorbs only
differences off the object's own screen; the port's own output is otherwise
not pinned by the digest (follow-up #751).

That sweep draws on a blank grid, at three columns only, so it cannot see a
port that overwrites part of a tile already there, or drift at other columns
(#1445). Two more runs cover that. The same test file runs a few extended
objects at the columns with known drift (`$80` and `$84` at column 8, `$49` at
columns 10 to 14, `$90` at column 14; `WIDE_PLACEMENTS`, allow-list
`KNOWN_WIDE`). `L1Interpret.filled.nightly.test.ts` runs every case again on
two filled grids, a page 1 fill and a seeded random fill of page 0 and page 1
tiles, with both sides starting on the same tiles. A difference counts there
only when its cell does not already differ in the blank run of the same case,
so the blank rows keep their meaning. The cost of that rule: a cell that
already differs on the blank grid hides any filled difference in the same
cell. Of the 241,205 non-refused blank cases (of 242,688), 7,811 differ on the
blank grid. Of those, 7,251 add no new cell on the page 1 fill, and separately
7,251 on the random fill: measured for each fill with this sweep (vanilla, one
machine, 2026-12-20, a one-off count, not a pinned test). A fault confined to
those cells is not seen here. Each filled row names the page-byte cause and
the cells it covers (`KNOWN_FILLED`, #1107). Vanilla, one machine, 2026-12-20:
the wide runs differ on 8 of 8 blank cases (all drift, each tile copied a
screen right per row) and add nothing on the fills. The filled runs add 2,846
cases with a new cell on the page 1 fill and 2,103 on the random fill, all
with the port writing page 0 where the game writes only the low byte, in
`CODE_0DB9C0`, `0DB7AA`, `0DB863`, `0DA7C1` and `0DBADC`. These are not the
4,524 and 2,713 of the 2026-12-18 design review (#1445, #1107): that run
counted differences over a filtered set of 38,406 cases with its own fills and
without the blank-cell rule, so the two count different sets. The fills hold
pages 0 and 1 only, so the lost high page bits of `0DBA4C` and `0DDF3A` (#1107
item 2) cannot be seen.

---

## Known Gaps / Not Yet Implemented

Corrected 2026-11-07: was a five-row table, because each row is false or unverifiable now. Palette variants 1-7 are read (8 variants x 24 bytes, `DATA_00ABD3`; PaletteLoader.ts header). Colors 13-15 load for the rows the header lists. Sprites are drawn by running the ROM's own code (`docs/sprites/`), not from an atlas. GFX33 is not loaded into BG space (see Pipeline Overview). `TILE_UNKNOWN` is declared in ObjectExpander.ts and referenced nowhere else, so "L2 object types all expand to TILE_UNKNOWN" does not hold. Open gaps are tracked as issues and in the module headers. [EST: `grep` over `src/` and `theia/`]

---

## Message Protocol (reference VS Code extension only)

Corrected 2026-11-07: was a full `load` message type (`atlasData`, `atlasWidth`, `tileUvMap`, a six-field header), because the message no longer carries an atlas. It now ships `tileGrid`, `l2TileGrid`, `map16Defs`, `map16BgDefs`, raw indexed VRAM, `romBytes`, animation and palette-animation data and more, so the live shape is the `postMessage({ type: 'load', ... })` call in `src/providers/MapEditorProvider.ts`. The other messages still exist: extension to webview `error`; webview to extension `ready`, `rerender` (palette, sprite-set, tileset and header-override fields, see `postRerender` in `src/webview/mapEditor/main.ts`) and `edit` (`kind`, `tileId`, `col`, `row`). The Theia app does not use this protocol: the map tab calls `ProjectService` over JSON-RPC (`theia/extension/src/common/project-protocol.ts`, see [theia-shell.md](../architecture/theia-shell.md)). [EST]
