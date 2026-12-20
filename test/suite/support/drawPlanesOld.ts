/**
 * `drawPlanes` from theia/extension/src/node/map-screen.ts as it stood at develop e6b19d1d, before
 * #1444 stopped drawing rows that a later row overwrites. Kept verbatim (body unchanged, the types
 * restated, the export added) as the oracle the new loop is compared against. Never edit the body.
 */
import type { Map16Tile } from '../../../src/rom/Map16'
import { SCREEN_H_VERT, SCREEN_W } from '../../../src/rom/LevelParser'
import { renderMap16Tile } from '../../../src/rom/TileRenderer'
import { screenTiles, type MapInputs } from '../../../theia/extension/src/node/map-screen'

type Plane = Uint8ClampedArray | null
interface DrawnCell {
  rgba: Uint8ClampedArray
  owner: Map16Tile
}

export function drawPlanesOld(
  isVertical: boolean,
  screen: number,
  rows: number,
  { dy, period = Infinity }: { dy: number; period?: number },
  cellAt: (x: number, y: number) => DrawnCell | undefined,
): [Plane, Plane] {
  const { w, h } = screenTiles(isVertical)
  const x0 = isVertical ? 0 : screen * w
  const top = isVertical ? screen * h * 16 : 0
  const width = w * 16
  const height = h * 16
  const planes = [0, 1].map(() => new Uint8ClampedArray(width * height * 4))
  const drew = [false, false]
  for (let y = 0; y < rows; y++) {
    const shifted = y * 16 + dy
    const base = Number.isFinite(period) ? ((shifted % period) + period) % period : shifted
    // Every copy of this row, one per period, that reaches the screen.
    const copies = Number.isFinite(period) ? Math.ceil((top + height - base) / period) : 1
    for (let k = Math.ceil((top - 15 - base) / period) || 0; k < copies; k++) {
      const at = base + k * (Number.isFinite(period) ? period : 0)
      if (at + 16 <= top || at >= top + height) continue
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
            const row = cell.rgba.subarray((py * 16 + qx) * 4, (py * 16 + qx + 8) * 4)
            if (!drew[p]) drew[p] = row.some((v, i) => i % 4 === 3 && v !== 0)
            planes[p]!.set(row, (outY * width + x * 16 + qx) * 4)
          }
        }
      }
    }
  }
  return [drew[0] ? planes[0]! : null, drew[1] ? planes[1]! : null]
}

// ── Shared by the #1444 tests (not part of the old loop) ─────────────────────

export type Cell = DrawnCell
export type CellAt = (x: number, y: number) => Cell | undefined
export type Planes = [Plane, Plane]

/** Both planes equal byte for byte, a null plane only against a null plane. */
export const samePlanes = (a: Planes, b: Planes) =>
  a.every((p, i) => (p === null ? b[i] === null : b[i] !== null && Buffer.from(p).equals(Buffer.from(b[i]!)))) // prettier-ignore

/** The cellAt `drawL2` builds (map-screen.ts), restated for the old loop. */
export function l2CellAt(
  m: MapInputs,
  tiles: readonly (Map16Tile | undefined)[],
  idAt: (x: number, y: number) => number | null | undefined,
): CellAt {
  const drawn = new Map<number, Uint8ClampedArray>()
  return (x, y) => {
    const id = idAt(x, y)
    const def = id == null ? undefined : tiles[id]
    if (!def) return undefined
    let rgba = drawn.get(def.id)
    if (!rgba) drawn.set(def.id, (rgba = renderMap16Tile(def, m.vram, { colors: m.colors })))
    return { rgba, owner: def }
  }
}

type L2 = Extract<NonNullable<MapInputs['l2']>, { ok: true }>['l2']

/** `drawL2Planes` on the old loop. */
export const oldL2 = (m: MapInputs, l2: L2, s: number, period: number) =>
  drawPlanesOld(m.isVertical, s, l2.grid.length, { dy: l2.dy, period }, l2CellAt(m, l2.tiles, (x, y) => l2.grid[y]?.[x])) // prettier-ignore

/** `drawL2Beyond` on the old loop: an image's whole plane, or what an object stream wrote past the edge. */
export function oldBeyond(m: MapInputs, l2: L2, s: number, period: number): Planes {
  const at = (rows: number, idAt: (x: number, y: number) => number | null | undefined) =>
    drawPlanesOld(m.isVertical, s, rows, { dy: l2.dy, period }, l2CellAt(m, l2.tiles, idAt))
  if (l2.kind === 'image' && l2.plane) {
    const plane = l2.plane
    return at(plane.length, (x, y) => plane[y]?.[x % plane[0]!.length])
  }
  const beyond = l2.beyond
  if (!beyond) return [null, null]
  const edge = m.screenCount * (m.isVertical ? SCREEN_H_VERT : SCREEN_W)
  return m.isVertical
    ? at(edge + beyond.length, (x, y) => (y < edge ? l2.grid[y] : beyond[y - edge])?.[x])
    : at(beyond.length, (x, y) => beyond[y]?.[x - edge])
}
