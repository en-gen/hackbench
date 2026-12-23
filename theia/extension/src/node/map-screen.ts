/**
 * The map tab's L1 (foreground), drawn one screen at a time (#421 step 3).
 *
 * Pure, so it is unit tested in CI; `ProjectServiceImpl` only resolves the
 * working copy and delegates here. The inputs come from the core's
 * `buildL1Inputs`, the same function the L1 data gate checks. Every cell is
 * drawn by `renderMap16Tile`, the Map16 sheet's own tile renderer, and a
 * cell blank in the switch state shown gets `ghostOf`'s screen door, the
 * sheet's and the preview's rule. The back area is not baked in: it is a
 * layer of its own in the view, so it can be hidden like any other. L1 and
 * L2 (background) are each sent as two planes by the subtile priority bit;
 * the view composites them per screen from `screens`. A layer
 * never overlaps its own planes; L2 sits at a 1:1 horizontal offset, with no
 * parallax, and shifted vertically by its initial Layer2YPos (#113). L3 is two
 * planes by its tile priority bit, drawn on every non-Mode-7 level mode (#561, #562).
 */
import { SmwRom, type MapEntrances } from '../../../../src/rom/SmwRom'
import { entrancesOfMap, readMapEntrances } from '../../../../src/rom/ReadMapEntrances'
import { RomFile } from '../../../../src/rom/RomFile'
import type { DataBanks } from '../../../../src/rom/DataBanks'
import { SCREEN_H, SCREEN_W, SCREEN_W_VERT, SCREEN_H_VERT } from '../../../../src/rom/LevelParser'
import {
  pipeVariantIndex,
  PIPE_VARIANT_TILE_COUNT,
  PIPE_VARIANT_TILE_START,
  type Map16Tile,
} from '../../../../src/rom/Map16'
import {
  buildL1Inputs,
  type L1Inputs,
  type L1InputsResult,
} from '../../../../src/rom/model/L1Model'
import { buildL2Inputs, type L2Inputs, type L2Result } from '../../../../src/rom/model/L2Model'
import {
  buildL3Verdict,
  GRAPH_UNAVAILABLE,
  type L3Inputs,
  type L3Verdict,
} from '../../../../src/rom/model/L3Model'
import {
  L3_HUD_ROW_CUTOFF,
  L3_TILEMAP_COLS,
  L3_TILEMAP_ROWS,
  chooseEntranceNoted,
} from '../../../../src/rom/L3Loader'
import { readLevelBgMode, type BgModeResult } from '../../../../src/rom/BgMode'
import { PALACES, type Palace } from '../../../../src/rom/SwitchBlockTiles'
import { palaceArt, type PalaceArt } from '../../../../src/rom/SwitchArt'
import { renderMap16Tile } from '../../../../src/rom/TileRenderer'
import { ghostOf, overlayHidden } from '../../../../src/rom/render/HiddenTiles'
import { MAP_PLANE_KEYS, type MapStartResult } from '../common/project-protocol'
import type { LevelStart } from '../../../../src/rom/LevelStart'
import { MAX_BEYOND_SCREENS } from '../../../../src/rom/model/MapGutter'
import { FALLBACK_SCREENS } from '../../../../src/rom/model/ScreenPlanes'
import type {
  MapPlaneKey,
  MapScreenResult,
  PalaceIconsResult,
  PalaceIconDto,
  SwitchFlagsDto,
  SwitchStateDto,
} from '../common/project-protocol'
import type { SwitchKind } from '../../../../src/rom/AnimationLoader'
import { switchedVram, type TileSwitchArt } from '../../../../src/rom/SwitchAlternates'
import { buildSwitchButtonArt, buildTileAlternates, ONOFF_BUTTON_TILE_ID } from './map16-decode'

/** A screen's size in tiles: 16 x 27 horizontal, two 16-wide halves x 16 vertical. */
export function screenTiles(isVertical: boolean): { w: number; h: number } {
  return isVertical ? { w: SCREEN_W_VERT, h: SCREEN_H_VERT } : { w: SCREEN_W, h: SCREEN_H }
}

/**
 * The definition a cell draws: its own, or for the pipe tiles the set
 * MAP16AppTable picks by the strip counter (bank_05.asm:119-124), one per
 * screen since a screen is 16 strips.
 */
export function cellOf(
  model: L1Inputs,
  id: number,
  screen: number,
): { def?: Map16Tile; art?: TileSwitchArt } {
  const pipe = id - PIPE_VARIANT_TILE_START
  const sets = model.map16.pipeVariants
  if (pipe >= 0 && pipe < PIPE_VARIANT_TILE_COUNT && sets.length > 0) {
    // A variant shares its base id, so its switch art is its own set's, never `switchArt`'s (#494).
    const k = pipeVariantIndex(screen * 16)
    return { def: sets[k]?.[pipe], art: model.variantSwitchArt[k]?.get(id) }
  }
  return { def: model.map16.tiles[id], art: model.switchArt.get(id) }
}

export const cellDef = (model: L1Inputs, id: number, screen: number) =>
  cellOf(model, id, screen).def

export const SWITCHES_OFF: SwitchStateDto = { blue: false, silver: false, onOff: false }

/** A plane's RGBA, or null when no pixel drew in it (the wire sends no image for it). */
type Plane = Uint8ClampedArray | null
export type L1Planes = Record<'l1Low' | 'l1High', Plane>
export type L2Planes = Record<'l2Low' | 'l2High', Plane>

/** One cell as drawn, and the tile (the cell's own, variant included) whose subtile priorities route its quadrants. */
interface DrawnCell {
  rgba: Uint8ClampedArray
  owner: Map16Tile
}

/**
 * One screen of one layer as [low, high] RGBA planes: each cell's 8x8 quadrants
 * copied into the plane their subtile priority bit (bit 13) picks, `dy` pixels
 * below their grid row. With a finite `period` the shifted grid wraps in it, as
 * the PPU's BG plane does; rows outside the screen are clipped. The planes never
 * overlap, clear where no tile draws.
 *
 * Rows go last to first, and an 8-pixel run of a plane is written once, by the
 * last row (in row order) to write it there: an image wrapped down a vertical map
 * puts 13 rows on one spot of $0F7 (#1444). A run is claimed per plane, as a cell
 * only overwrites the plane its quadrant's priority picks, and an undefined cell
 * claims nothing. `drew` still sees every row, overwritten ones too. `stats`
 * counts the row copies that wrote anything, for tests.
 */
export function drawPlanes(
  isVertical: boolean,
  screen: number,
  rows: number,
  { dy, period = Infinity }: { dy: number; period?: number },
  cellAt: (x: number, y: number) => DrawnCell | undefined,
  stats?: { drawn: number },
): [Plane, Plane] {
  const { w, h } = screenTiles(isVertical)
  const x0 = isVertical ? 0 : screen * w
  const top = isVertical ? screen * h * 16 : 0
  const width = w * 16
  const height = h * 16
  const planes = [0, 1].map(() => new Uint8ClampedArray(width * height * 4))
  const drew = [false, false]
  // One flag per plane per 8-pixel run: [pixel row][cell][half][plane].
  const claimed = new Uint8Array(height * w * 4)
  // Which of a cell's 32 runs (row * 2 + half) hold a pixel, once per drawn cell: a hidden row still sets `drew`.
  const inks = new Map<Uint8ClampedArray, number>()
  const inkOf = (rgba: Uint8ClampedArray) => {
    let ink = inks.get(rgba)
    if (ink === undefined) {
      ink = 0
      for (let i = 3; i < 1024; i += 4) if (rgba[i]) ink |= 1 << (i >> 5)
      inks.set(rgba, ink)
    }
    return ink
  }
  for (let y = rows - 1; y >= 0; y--) {
    const shifted = y * 16 + dy
    const base = Number.isFinite(period) ? ((shifted % period) + period) % period : shifted
    // Every copy of this row, one per period, that reaches the screen.
    const copies = Number.isFinite(period) ? Math.ceil((top + height - base) / period) : 1
    const first = Math.ceil((top - 15 - base) / period) || 0
    for (let k = copies - 1; k >= first; k--) {
      const at = base + k * (Number.isFinite(period) ? period : 0)
      if (at + 16 <= top || at >= top + height) continue
      let wrote = false
      for (let x = 0; x < w; x++) {
        const cell = cellAt(x0 + x, y)
        if (!cell) continue
        for (const [qx, qy, sub] of [
          [0, 0, cell.owner.tl],
          [8, 0, cell.owner.tr],
          [0, 8, cell.owner.bl],
          [8, 8, cell.owner.br],
        ] as const) {
          const p = sub.priority ? 1 : 0
          for (let py = qy; py < qy + 8; py++) {
            const outY = at + py - top
            if (outY < 0 || outY >= height) continue
            const run = ((outY * w + x) * 2 + (qx >> 3)) * 2 + p
            if (!drew[p]) drew[p] = ((inkOf(cell.rgba) >>> (py * 2 + (qx >> 3))) & 1) === 1
            if (claimed[run]) continue
            claimed[run] = 1
            wrote = true
            const row = cell.rgba.subarray((py * 16 + qx) * 4, (py * 16 + qx + 8) * 4)
            planes[p]!.set(row, (outY * width + x * 16 + qx) * 4)
          }
        }
      }
      if (wrote && stats) stats.drawn++
    }
  }
  return [drew[0] ? planes[0]! : null, drew[1] ? planes[1]! : null]
}

/** The chars the switches that are on swap in (#573): a char input, never a grid remap. */
function vramFor(model: L1Inputs, switches: SwitchStateDto) {
  const on = new Set((Object.keys(switches) as SwitchKind[]).filter(k => switches[k]))
  return on.size > 0 && model.anim ? switchedVram(model.anim, model.vram, on) : model.vram
}

/**
 * L1 (foreground) of one screen: each cell drawn with the switches that are
 * on, blank cells given `ghostOf`'s screen door (both ways, #621). The screen
 * door is the cell's own tile art (a pipe variant's, not its base's, #494), so
 * that tile's priority bits route it.
 */
export function drawL1Planes(
  model: L1Inputs,
  screen: number,
  switches: SwitchStateDto = SWITCHES_OFF,
  vram = vramFor(model, switches),
): L1Planes {
  const palette = { colors: model.colors }
  const [l1Low, l1High] = drawPlanes(
    model.isVertical,
    screen,
    model.grid.length,
    { dy: 0 },
    (x, y) => {
      const id = model.grid[y]?.[x]
      if (id === undefined) return undefined
      const { def, art } = cellOf(model, id, screen)
      if (!def) return undefined
      const rgba = renderMap16Tile(def, vram, palette)
      const ghost = art && ghostOf(rgba, art.off, art.alts, c => c.rgba)
      if (ghost) overlayHidden(rgba, 16, 0, 0, ghost)
      return { rgba, owner: def }
    },
  )
  return { l1Low, l1High }
}

/**
 * L2 over a grid read through `idAt`, shared by a map screen and a screen past the end (#1197) so both
 * lay tiles, wrap and priorities out the same way.
 */
function drawL2(
  model: L1Inputs,
  l2: L2Inputs,
  screen: number,
  vram: L1Inputs['vram'],
  rows: number,
  idAt: (x: number, y: number) => number | null | undefined,
): L2Planes {
  const palette = { colors: model.colors }
  const drawn = new Map<number, Uint8ClampedArray>()
  // BG2 is a 64x64-tile plane (bank_00.asm:1270-1271), 512 px, so a shifted grid wraps in it. An image is
  // never streamed (CODE_058883's image modes return, bank_05.asm:1023-1055): one fixed plane, wrapped on
  // every screen. A horizontal object stream fits the plane; a vertical one is streamed, so it is not wrapped.
  const period = l2.kind === 'image' || !model.isVertical ? 512 : Infinity
  const [l2Low, l2High] = drawPlanes(
    model.isVertical,
    screen,
    rows,
    { dy: l2.dy, period },
    (x, y) => {
      const id = idAt(x, y)
      const def = id == null ? undefined : l2.tiles[id]
      if (!def) return undefined
      let rgba = drawn.get(def.id)
      if (!rgba) drawn.set(def.id, (rgba = renderMap16Tile(def, vram, palette)))
      return { rgba, owner: def }
    },
  )
  return { l2Low, l2High }
}

/** L2 (background) of one screen, from the same chars and palette as L1. */
export function drawL2Planes(
  model: L1Inputs,
  l2: L2Inputs,
  screen: number,
  vram = model.vram,
): L2Planes {
  return drawL2(model, l2, screen, vram, l2.grid.length, (x, y) => l2.grid[y]?.[x])
}

/**
 * L2 of a screen PAST the map's last one (#1197), for the gutter. An image is one fixed plane wrapping
 * every 512 px, so it has content at any position (`l2.plane`). An object stream has only the tiles it
 * wrote past the edge (`l2.beyond`); where it wrote none the planes are null. Nothing is repeated from the
 * map's own screens. Separate from `drawL2Planes`, so the map's screens cannot change.
 */
export function drawL2Beyond(
  model: L1Inputs,
  l2: L2Inputs,
  screen: number,
  vram = model.vram,
): L2Planes {
  if (l2.kind === 'image' && l2.plane) {
    const plane = l2.plane
    return drawL2(model, l2, screen, vram, plane.length, (x, y) => plane[y]?.[x % plane[0]!.length])
  }
  const beyond = l2.beyond
  if (!beyond) return { l2Low: null, l2High: null }
  // The stream's grid past the last screen starts at this column (or row, vertical).
  const edge = model.screenCount * (model.isVertical ? SCREEN_H_VERT : SCREEN_W)
  // Vertical: `dy` can push the map's last rows down past the edge, so rows above it are read from the grid.
  return model.isVertical
    ? drawL2(model, l2, screen, vram, edge + beyond.length, (x, y) => (y < edge ? l2.grid[y] : beyond[y - edge])?.[x]) // prettier-ignore
    : drawL2(model, l2, screen, vram, beyond.length, (x, y) => beyond[y]?.[x - edge])
}

export type L3Planes = Record<'l3Low' | 'l3High', Plane>

/**
 * L3 of one screen as [low, high] planes by each tile's priority bit: tile row
 * R (gameplay rows only; the first 8 are the status bar) at level Y
 * R*8 - Layer3YPos + Layer1YPos (a vertical map omits the Layer1YPos term: screen-locked,
 * bank_05.asm:5569-5572 is never reached), x repeating every 512 px (a tide every 256 px
 * over the first 32 columns, see docs/rom/level-rendering.md "Tide X", and its
 * second copy of the tilemap is not drawn). A layer that follows the camera (a loaded smash
 * sprite, #997) is drawn as ONE copy of the 512 px tilemap, at world x = column*8 - Layer3XPos,
 * with no repeat. A world-locked layer (settings byte $81-$BF, #563) puts column 0 at the entrance camera X
 * (`worldLocked.camXPx`) and repeats every 512 px, as the game's wrapping BG3 does. Rows that start above
 * the level are skipped whole, as the reference view does.
 * Char 0 of every 2bpp palette is clear.
 */
export function drawL3Planes(l3: L3Inputs, screen: number): L3Planes {
  const isVertical = l3.isVertical === true
  const { w, h } = screenTiles(isVertical)
  const [width, height] = [w * 16, h * 16]
  // Vertical screens stack over one 32-tile-wide column and X is not paged; horizontal ones sit side by side.
  const x0 = isVertical ? 0 : screen * width
  const cols = l3.tide ? 32 : L3_TILEMAP_COLS
  const cell = (r: number, c: number) => l3.tilemap[r * L3_TILEMAP_COLS + c] ?? 0
  const row = (r: number) => Array.from({ length: L3_TILEMAP_COLS }, (_, c) => cell(r, c))
  let first = L3_HUD_ROW_CUTOFF
  while (first < L3_TILEMAP_ROWS - 1 && row(first).every(v => v === 0)) first++
  // A tide writes its tilemap twice for animation; the copy starts where a row repeats the first one's chars.
  const sameChars = (a: number[], b: number[]) => a.every((v, c) => (v === 0) === (b[c] === 0) && (v & 0x3ff) === (b[c]! & 0x3ff)) // prettier-ignore
  let end = L3_TILEMAP_ROWS
  for (let r = first + 1; l3.tide && r < L3_TILEMAP_ROWS; r++) {
    if (sameChars(row(r), row(first))) {
      end = r
      break
    }
  }
  const planes = [0, 1].map(() => new Uint8ClampedArray(width * height * 4))
  const drew = [false, false]
  // World-locked: column 0 sits at map X camXPx, so a tile at map X m shows column (m - camXPx) (#563); the modulo below repeats it every 512 px, as the game's BG3 does.
  const wl = l3.worldLocked
  const xOff = wl ? -wl.camXPx : (l3.xPx ?? 0)
  for (let r = L3_HUD_ROW_CUTOFF; r < end; r++) {
    // Vertical: BG3 is screen-locked (Layer3Y never follows the camera, layers_v5 1ce), so every
    // screen draws the same band; the camera Y at load only places a horizontal map's band.
    const y = r * 8 - l3.yPx + (isVertical ? 0 : l3.camYPx)
    if (y < 0 || y >= height) continue
    // Tiles sit at Layer3XPos-shifted columns (a smash sprite's X; a world-locked layer's is the entrance camera, negated); a start left of 0 clips the first tile.
    for (let sx = -(xOff & 7); sx < width; sx += 8) {
      const bgX = x0 + sx + xOff
      if (l3.followsCamera && (bgX < 0 || bgX >= cols * 8)) continue
      const word = cell(r, (((bgX % (cols * 8)) + cols * 8) % (cols * 8)) >> 3)
      const pixels = l3.chars[(word & 0x3ff) >> 7]?.[word & 0x7f]
      if (!word || !pixels) continue
      const p = word & 0x2000 ? 1 : 0
      for (let ty = 0; ty < 8; ty++) {
        const outY = y + ty
        if (outY < 0 || outY >= height) continue
        for (let tx = 0; tx < 8; tx++) {
          const v = pixels[((word & 0x8000 ? 7 - ty : ty) << 3) | (word & 0x4000 ? 7 - tx : tx)]!
          const color =
            v === 0 || sx + tx < 0 || sx + tx >= width
              ? undefined
              : l3.colors[((word >> 10) & 7) * 4 + v]
          if (!color) continue
          planes[p]!.set(color, (outY * width + sx + tx) * 4)
          drew[p] = true
        }
      }
    }
  }
  return { l3Low: drew[0] ? planes[0]! : null, l3High: drew[1] ? planes[1]! : null }
}

/** What the map tab draws: L1's inputs plus the background and the layer-order verdict. */
export interface MapInputs extends L1Inputs {
  l2?: L2Result
  /** Layer 3's plane lists, math, priority bit and inputs, or why it is not drawn (#561, #562). Absent: the old order, no math, no layer 3. */
  l3?: L3Verdict
  /** Why the planes' order is unverified (not BG mode 1, or the mode could not be read). */
  orderNote?: string
  /** No route from the overworld reaches the map, so it opens at screen 0: its own note, shown even when Layer 2 is refused (#945). */
  routeNote?: string
}
/** A refusal from the shared cache words itself once: plain `reason`, the gate or exception text in `detail` (#967). */
export type MapInputsResult =
  { ok: true; inputs: MapInputs } | { ok: false; reason: string; detail?: string }

export const base64 = (b: Uint8ClampedArray) =>
  Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64')

type ScreenReply = Exclude<MapScreenResult, { status: 'rom-not-located' }>

/** One screen for the wire, bounded by the map's own screen count. */
export function screenResult(
  model: MapInputs,
  screen: number,
  switches: SwitchStateDto = SWITCHES_OFF,
): ScreenReply {
  if (!Number.isInteger(screen) || screen < 0 || screen >= model.screenCount) {
    return {
      status: 'unavailable',
      reason: `Screen ${screen} is outside this map's ${model.screenCount} screens`,
    }
  }
  const vram = vramFor(model, switches)
  const l2 = model.l2?.ok ? model.l2.l2 : null
  return replyOf(model, screen, {
    ...drawL1Planes(model, screen, switches, vram),
    ...(l2 && drawL2Planes(model, l2, screen, vram)),
    ...(model.l3?.l3 && drawL3Planes(model.l3.l3, screen)),
  })
}

/** The wire reply for a screen whose planes are drawn: the planes plus everything the view stacks and notes them by. */
function replyOf(
  model: MapInputs,
  screen: number,
  drawn: Partial<Record<MapPlaneKey, Plane>>,
): Extract<ScreenReply, { status: 'ok' }> {
  const { w, h } = screenTiles(model.isVertical)
  return {
    status: 'ok',
    screen,
    screenCount: model.screenCount,
    orientation: model.isVertical ? 'vertical' : 'horizontal',
    width: w * 16,
    height: h * 16,
    planes: Object.fromEntries(
      MAP_PLANE_KEYS.map(k => {
        const rgba = drawn[k]
        return [k, rgba ? base64(rgba) : null]
      }),
    ) as Record<MapPlaneKey, string | null>,
    layer3: {
      priority: model.l3?.priority ?? model.header.layer3Priority,
      ...(model.l3?.l3?.followsCamera ? { followsCamera: true } : {}),
      reason: model.l3 ? model.l3.reason : 'Layer 3 not drawn yet',
      ...(model.l3?.l3?.worldLocked && { drifts: true }),
    },
    screens: model.l3?.screens ?? FALLBACK_SCREENS,
    math:
      model.l3?.cgadsub != null
        ? {
            cgadsub: model.l3.cgadsub,
            // The fixed color is BackAreaColors[header byte 1 >> 5], the same entry as the
            // back area (bank_00.asm:5623-5628).
            fixed: [model.backArea[0], model.backArea[1], model.backArea[2]],
          }
        : null,
    layer2Interactive: model.l3?.layer2Interactive ?? false,
    note:
      [...model.unverified, ...l2Notes(model), model.animNote].filter(Boolean).join(' ') ||
      undefined,
    refusedCells: model.refusedCells?.length ? model.refusedCells : undefined,
    layerNotes: [
      model.l2 && !model.l2.ok ? `The background is not drawn: ${model.l2.reason}` : '',
      ...positionNotes(model),
      model.routeNote ?? '',
      model.orderNote ? `Layer order unverified, drawn as BG mode 1: ${model.orderNote}` : '',
    ].filter(Boolean),
    backdrop: [model.backArea[0], model.backArea[1], model.backArea[2]],
  }
}

/**
 * The L1, L2 and L3 planes of a screen past the map's last one, for the gutter (#1197, #1034). L1 is
 * what the grid holds past the edge (a wrapped row, a column past the last screen), null where it
 * holds none. Same reply shape as a screen with no notes: the view composes it with the map's own stacking and
 * color math. Its own bounds check; `screenResult`'s stays as it is. Vertical maps have no Layer 3
 * (L3Model), so only L2 can be present there.
 */
export function beyondResult(
  model: MapInputs,
  screen: number,
  switches: SwitchStateDto = SWITCHES_OFF,
): ScreenReply {
  const last = model.screenCount + MAX_BEYOND_SCREENS
  if (!Number.isInteger(screen) || screen < model.screenCount || screen >= last) {
    return {
      status: 'unavailable',
      reason: `Screen ${screen} is not one of the ${MAX_BEYOND_SCREENS} past this map's ${model.screenCount} screens`,
    }
  }
  const l2 = model.l2?.ok ? model.l2.l2 : null
  const drawn: Partial<Record<MapPlaneKey, Plane>> = {
    ...drawL1Planes(model, screen, switches),
    ...(l2 && drawL2Beyond(model, l2, screen, vramFor(model, switches))),
    ...(model.l3?.l3 && drawL3Planes(model.l3.l3, screen)),
  }
  // Notes and refused cells belong to the map's own screens and are already on them.
  return {
    ...replyOf(model, screen, drawn),
    note: undefined,
    refusedCells: undefined,
    layerNotes: [],
  }
}

/**
 * The "unverified" lines of the background height and the layer 3 position. A reason both give
 * (the entrance-position gate, #909) reads once, naming both parts (#926); parts with no reason
 * list (a hand-built note) keep their note as is.
 */
function positionNotes(model: MapInputs): string[] {
  const l2 = model.l2?.ok ? model.l2.l2 : undefined
  const camY = model.l3?.l3?.camYReasons ?? []
  const parts = [
    { label: 'Background height', reasons: l2?.reasons ?? [] },
    { label: 'Layer 3 position', reasons: camY },
  ]
  const owners = new Map<string, string[]>()
  for (const p of parts) {
    for (const r of p.reasons) owners.set(r, [...(owners.get(r) ?? []), p.label])
  }
  // Reasons with the same owners share a line, so one part alone reads as before.
  const lines = new Map<string, string[]>()
  for (const [reason, labels] of owners) {
    lines.set(labels.join(' and '), [...(lines.get(labels.join(' and ')) ?? []), reason])
  }
  const out = [...lines].map(([who, rs]) => `${who} unverified: ${rs.join(' ')}`)
  return l2 && !l2.reasons && l2.note ? [l2.note, ...out] : out
}

/**
 * Layer 2's build notes for the map note. Duplicates of a layer 1 note are suppressed so the
 * map-wide dispatch note is not repeated once per layer (#493).
 */
function l2Notes(model: MapInputs): string[] {
  const own = model.l2?.ok ? (model.l2.l2.unverified ?? []) : []
  return own.filter(n => !model.unverified.includes(n)).map(n => `Layer 2: ${n}`)
}

/** Each palace's block for the wire: per ROM, so the same on every map. */
export function palaceIconsOf(art: Record<Palace, PalaceArt>): PalaceIconDto[] {
  return PALACES.map(palace => {
    const a = art[palace]
    return 'reason' in a
      ? { palace, unavailable: PALACE_UNDRAWN, detail: a.reason }
      : { palace, uncleared: base64(a.uncleared), cleared: base64(a.cleared) }
  })
}

const flagsKey = (f: SwitchFlagsDto) => `${+f.green}${+f.yellow}${+f.blue}${+f.red}`

// Compatibility re-export: importers (tests, other node modules) took readMapEntrances from here
// before it moved to src/rom/ReadMapEntrances.ts.
export { readMapEntrances }

/**
 * L1's build plus the background and the layer-order verdict. Neither can
 * refuse the map: a background the core cannot read, or an order that cannot be
 * verified, is a note on a map that still draws ("viewers draw; they do not blank").
 */
export function buildMapInputs(
  rom: SmwRom,
  index: number,
  flags: SwitchFlagsDto,
  bgMode: () => BgModeResult = () => readLevelBgMode(rom.rom),
  l1: typeof buildL1Inputs = buildL1Inputs,
  entrances: () => ReadonlyMap<number, MapEntrances> | undefined = () => readMapEntrances(rom),
): MapInputsResult {
  const built = l1(rom, index, flags)
  if (!built.ok) return built
  const bg = bgMode()
  const graph = entrances()
  const via = entrancesOfMap(graph, index)
  return {
    ok: true,
    inputs: {
      ...built.inputs,
      l2: buildL2Inputs(rom, index, built.inputs, graph ? via : GRAPH_UNAVAILABLE),
      l3: buildL3Verdict(rom.rom, index, built.inputs, bg, undefined, undefined, undefined, graph ? via : GRAPH_UNAVAILABLE), // prettier-ignore
      orderNote: bg.ok ? undefined : bg.reason,
      routeNote: chooseEntranceNoted(via).note,
    },
  }
}

/**
 * Built models, keyed by the working copy's bytes ARRAY: `WorkingRom.bytes()`
 * hands out a new one after every change, so an edit is never served a
 * stale model and needs no invalidation of its own.
 */
export class L1ModelCache {
  private readonly byBytes = new WeakMap<Uint8Array, Map<string, MapInputsResult>>()
  private readonly arts = new WeakMap<Uint8Array, Record<Palace, PalaceArt>>()
  /** The BG mode reading scans the ROM, so it is made once per bytes, not per map. */
  private readonly modes = new WeakMap<Uint8Array, BgModeResult>()
  /** So is the exit graph the entrances come from. */
  private readonly entrances = new WeakMap<Uint8Array, ReadonlyMap<number, MapEntrances> | undefined>() // prettier-ignore

  /** The project's resolved data banks for these bytes (meta/data-banks.json); absent means detect from the bytes. */
  private readonly banks = new WeakMap<Uint8Array, DataBanks>()

  constructor(
    private readonly build: typeof buildMapInputs = buildMapInputs,
    private readonly readEntrances: typeof readMapEntrances = readMapEntrances,
  ) {}

  /** A model was built with the banks in force then, so a hand edit to them drops the models of these bytes. */
  useBanks(bytes: Uint8Array, banks: DataBanks): void {
    const before = this.banks.get(bytes)
    if (before && JSON.stringify(before) === JSON.stringify(banks)) return
    this.byBytes.delete(bytes)
    this.banks.set(bytes, banks)
  }

  /** The banks in force for these bytes: a new object exactly when `useBanks` dropped their models, so a reply cache can key on it. */
  banksFor(bytes: Uint8Array): DataBanks | undefined {
    return this.banks.get(bytes)
  }

  get(bytes: Uint8Array, romPath: string, index: number, flags: SwitchFlagsDto): MapInputsResult {
    let models = this.byBytes.get(bytes)
    if (!models) this.byBytes.set(bytes, (models = new Map()))
    const key = `${index}:${flagsKey(flags)}`
    let built = models.get(key)
    if (!built) {
      // A copy: the working copy's array is shared and must not be mutated.
      try {
        const rom = new SmwRom(
          RomFile.fromBytes(romPath, Buffer.from(bytes), this.banks.get(bytes)),
        )
        const bgMode = () => this.modes.get(bytes) ?? this.modes.set(bytes, readLevelBgMode(rom.rom)).get(bytes)! // prettier-ignore
        const entrances = () => {
          if (!this.entrances.has(bytes)) this.entrances.set(bytes, this.readEntrances(rom))
          return this.entrances.get(bytes)
        }
        built = this.build(rom, index, flags, bgMode, undefined, entrances)
      } catch (err) {
        built = { ok: false, reason: (err as Error).message }
      }
      // The one place the gate's ROM-internal text is swapped for plain words (#967); every caller shows `reason` and keeps `detail` for the tooltip or log. // prettier-ignore
      if (!built.ok) built = { ok: false, reason: MAP_UNREADABLE, detail: built.reason }
      if (models.size >= 8) models.delete(models.keys().next().value!)
      models.set(key, built)
    }
    return built
  }

  /** The ROM's palace art, once per working-copy bytes. */
  art(bytes: Uint8Array, romPath: string): Record<Palace, PalaceArt> {
    let art = this.arts.get(bytes)
    if (!art)
      this.arts.set(bytes, (art = palaceArt(RomFile.fromBytes(romPath, Buffer.from(bytes)))))
    return art
  }
}

const MAP_UNREADABLE = 'this part of the map could not be read from the ROM.'
const SWITCH_UNDRAWN = "this switch's picture could not be drawn on this ROM."
const PALACE_UNDRAWN = 'this block could not be drawn on this ROM.'

/**
 * Sprites, collision and block contents share one wording when their read fails (#967): plain
 * words in `reason`, the exception or gate text apart in `detail` for the tooltip.
 */
export const unreadable = (detail: string, reason = MAP_UNREADABLE) =>
  ({ status: 'unavailable', reason, detail }) as const

/** A level-start read as the RPC reply: on failure the plain `reason` and the loader's `detail` (the diagnostic, e.g. on a changed-code ROM) are both kept, the reason alone when there is no detail (#967, #1166). */
export const startResult = (s: LevelStart): MapStartResult =>
  s.ok
    ? { status: 'ok', screen: s.screen, x: s.x, y: s.y, vertical: s.vertical }
    : startUnavailable(s.detail ? `${s.reason}\n${s.detail}` : s.reason)

/** A start position the entrance loader could not work out (#967): plain words, the loader's text apart. */
export const startUnavailable = (detail: string) =>
  ({
    status: 'unavailable',
    reason: 'the start position could not be worked out for this map.',
    detail,
  }) as const

/** The cached model's screen, or its refusal: the cache's plain-words reason with the gate text as detail (#967). */
function onModel(
  cache: L1ModelCache,
  bytes: Uint8Array,
  romPath: string,
  index: number,
  flags: SwitchFlagsDto,
  build: (model: MapInputs) => ScreenReply,
): ScreenReply {
  const built = cache.get(bytes, romPath, index, flags)
  if (built.ok) return build(built.inputs)
  // The cache already swapped the exception or gate text for plain words (#967); a screen note is a sentence, so only the casing is the caller's.
  return { status: 'unavailable', reason: built.reason.replace(/^./, c => c.toUpperCase()), detail: built.detail } // prettier-ignore
}

/** Builds one screen of the map. */
export const mapScreen = (
  cache: L1ModelCache,
  bytes: Uint8Array,
  romPath: string,
  index: number,
  screen: number,
  flags: SwitchFlagsDto,
  switches: SwitchStateDto = SWITCHES_OFF,
): ScreenReply =>
  onModel(cache, bytes, romPath, index, flags, m => screenResult(m, screen, switches))

/** Builds one screen past the last, for the gutter (#1197), from the same cached model as `mapScreen`. */
export const mapBeyond = (
  cache: L1ModelCache,
  bytes: Uint8Array,
  romPath: string,
  index: number,
  screen: number,
  flags: SwitchFlagsDto,
  switches: SwitchStateDto = SWITCHES_OFF,
): ScreenReply =>
  onModel(cache, bytes, romPath, index, flags, m => beyondResult(m, screen, switches))

/**
 * The toolbar's art for this map: each palace's block (per ROM) and each
 * char switch's own, the Map16 inspector's (`buildSwitchButtonArt`), from
 * the map's chars and palette. A map that cannot be built names why.
 */
export function toolbarArtOf(
  rom: RomFile,
  built: L1InputsResult | MapInputsResult,
  art: Record<Palace, PalaceArt>,
): Exclude<PalaceIconsResult, { status: 'rom-not-located' }> {
  if (!built.ok) {
    const every = (text: string) =>
      Object.fromEntries((['blue', 'silver', 'onOff'] as const).map(k => [k, text]))
    return {
      status: 'ok',
      icons: palaceIconsOf(art),
      switchArt: {},
      // A refusal from the shared cache already carries the plain words; a bare one is worded here.
      switchUnavailable: every('detail' in built && built.detail ? built.reason : MAP_UNREADABLE),
      switchDetail: every('detail' in built && built.detail ? built.detail : built.reason),
    }
  }
  const m = built.inputs
  const onOff = m.map16.tiles.filter(t => t?.id === ONOFF_BUTTON_TILE_ID)
  const alternates = m.anim ? buildTileAlternates(m.anim, onOff, m.vram, { colors: m.colors }) : new Map() // prettier-ignore
  const buttons = buildSwitchButtonArt(rom, onOff, alternates, m.vram, { colors: m.colors })
  return {
    status: 'ok',
    icons: palaceIconsOf(art),
    switchArt: buttons.art,
    // The reasons name ROM routines and tile ids: they ride in `switchDetail`, for the tooltip's second line (#967).
    switchUnavailable: Object.fromEntries(Object.keys(buttons.unavailable).map(k => [k, SWITCH_UNDRAWN])), // prettier-ignore
    switchDetail: buttons.unavailable,
  }
}
