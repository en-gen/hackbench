/**
 * #1444: `drawPlanes` draws each 8-pixel run of a plane once, from the last row to write it, instead of
 * drawing every row and copy over the ones before. The old loop is kept verbatim in
 * support/drawPlanesOld.ts; every case here compares the two byte for byte, null planes included.
 * A one-pixel sweep covers each of a cell's 32 ink bits. Synthetic cases need no ROM; the $0F7 row count skips without one. The every-map sweep is
 * MapScreenPlaneRows.nightly.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { SmwRom } from '../../../src/rom/SmwRom'
import { RomFile } from '../../../src/rom/RomFile'
import { SWITCH_FLAGS_UNCLEARED as UNCLEARED } from '../../../src/rom/ObjectExpander'
import {
  buildMapInputs,
  drawPlanes,
  screenTiles,
} from '../../../theia/extension/src/node/map-screen'
import { drawPlanesOld, l2CellAt, samePlanes as same, type Cell, type CellAt, type Planes } from '../support/drawPlanesOld' // prettier-ignore
import { sub, tile } from '../support/mapInputs'
import { VANILLA, hasRom, romPath } from '../support/corpus'

type Draw = (v: boolean, s: number, rows: number, o: { dy: number; period?: number }, c: CellAt) => Planes // prettier-ignore
/** mulberry32: a seeded generator, so a failing case reruns the same. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** A 16x16 cell: each 8-pixel run clear, opaque, or one pixel opaque; each quadrant's priority random. */
function randomCell(r: () => number, id: number, ink: 'clear' | 'solid' | 'mixed'): Cell {
  const rgba = new Uint8ClampedArray(1024)
  for (let run = 0; run < 32; run++) {
    const mode = ink === 'mixed' ? Math.floor(r() * 3) : ink === 'solid' ? 1 : 0
    for (let i = 0; i < 8; i++) {
      const o = (run * 8 + i) * 4
      rgba.set([id, run, i, mode === 1 || (mode === 2 && i === 3) ? 255 : 0], o)
    }
  }
  const q = () => sub(1, 0, r() < 0.5)
  return { rgba, owner: tile(id, [q(), q(), q(), q()]) }
}

/** A grid of cells drawn from a small pool, some undefined; `fresh` hands out a new rgba per call, as L1 does. */
function randomGrid(
  r: () => number,
  rows: number,
  cols: number,
  holes: number,
  fresh: boolean,
): CellAt {
  const pool = Array.from({ length: 6 }, (_, i) => randomCell(r, i + 1, i === 0 ? 'clear' : i === 1 ? 'solid' : 'mixed')) // prettier-ignore
  const grid = Array.from({ length: rows }, () => Array.from({ length: cols }, () => (r() < holes ? undefined : pool[Math.floor(r() * pool.length)]))) // prettier-ignore
  return (x, y) => {
    const c = grid[y]?.[x]
    return c && fresh ? { rgba: c.rgba.slice(), owner: c.owner } : c
  }
}

// Below 16 a row's own copies overlap, so the order copies are claimed in shows.
const PERIODS = [Infinity, 512, 64, 40, 16, 8, 5, 1]
const DYS = [0, 7, -5, 16, 200, -300, 511, 1000]

interface Case {
  isVertical: boolean
  screen: number
  rows: number
  dy: number
  period: number
  cellAt: CellAt
}

/** A cell whose four quadrants all take one priority. */
const flat = (c: Cell, high = false): Cell => ({ rgba: c.rgba, owner: tile(c.owner.id, [0, 1, 2, 3].map(() => sub(1, 0, high))) }) // prettier-ignore
const RED = randomCell(rng(1), 1, 'solid')
const BLUE = randomCell(rng(2), 2, 'solid')
const CLEAR = randomCell(rng(4), 3, 'clear')

/**
 * Built cases, each the shape one wrong loop gets wrong. Vertical, period 64 (4 rows): rows 0, 4 and 8
 * land on one band. `hole`: row 8 is undefined at x 0 and row 4 at x 1. `coveredInk`: a clear row covers
 * the only ink. `crossPlane`: a low-priority row covers a high-priority one, which stays in its plane.
 */
const HOLE: (Cell | undefined)[][] = [[flat(RED), flat(RED)], [], [], [], [flat(BLUE), undefined], [], [], [], [undefined, flat(RED)]] // prettier-ignore
const BUILT: Record<'hole' | 'coveredInk' | 'crossPlane', Case> = {
  hole: { isVertical: true, screen: 0, rows: 9, dy: 0, period: 64, cellAt: (x, y) => HOLE[y]?.[x] },
  coveredInk: { isVertical: true, screen: 0, rows: 5, dy: 0, period: 64, cellAt: (_x, y) => (y === 0 ? flat(RED) : y === 4 ? flat(CLEAR) : undefined) }, // prettier-ignore
  crossPlane: { isVertical: true, screen: 0, rows: 5, dy: 0, period: 64, cellAt: (_x, y) => (y === 0 ? flat(RED, true) : y === 4 ? flat(BLUE) : undefined) }, // prettier-ignore
}

/** The built cases, then every period with every dy, both orientations, three seeded grids each. */
function* cases(): Generator<Case> {
  yield* Object.values(BUILT)
  const r = rng(1444)
  for (const isVertical of [true, false])
    for (const period of PERIODS)
      for (const dy of DYS)
        for (let n = 0; n < 3; n++) {
          // A period under 16 puts height / period copies of every row on screen: few rows keep it fast.
          const rows = (period < 16 ? [1, 2, 3, 5] : [1, 5, 40, 100])[Math.floor(r() * 4)]!
          const holes = [0, 0.3, 0.9][Math.floor(r() * 3)]!
          const cellAt = randomGrid(r, rows, isVertical ? 32 : 64, holes, r() < 0.3)
          yield { isVertical, screen: [0, 1, 3][Math.floor(r() * 3)]!, rows, dy, period, cellAt }
        }
}

/** Which quadrants (tl, tr, bl, br) are high priority: each pattern routes a run to a different plane. */
const PRIORITY_PATTERNS = {
  allLow: [false, false, false, false],
  allHigh: [true, true, true, true],
  topRightHigh: [false, true, false, false],
  mixed: [true, false, false, true],
}

/** A cell clear but for one opaque pixel at (px, py), so each of its 32 ink bits is tested alone. */
function onePixel(px: number, py: number, highs: boolean[]): Cell {
  const rgba = new Uint8ClampedArray(1024)
  rgba.set([9, px, py, 255], (py * 16 + px) * 4)
  return {
    rgba,
    owner: tile(
      9,
      highs.map(h => sub(1, 0, h)),
    ),
  }
}

const run = (draw: Draw, c: Case) => draw(c.isVertical, c.screen, c.rows, { dy: c.dy, period: c.period }, c.cellAt) // prettier-ignore

/** The first case where `draw` differs from the old loop, or null; and how many were compared. */
function firstDifference(draw: Draw): { differs: string | null; compared: number } {
  let compared = 0
  for (const c of cases()) {
    compared++
    if (!same(run(drawPlanesOld, c), run(draw, c))) return { differs: JSON.stringify({ ...c, cellAt: undefined }), compared } // prettier-ignore
  }
  return { differs: null, compared }
}

/**
 * The new loop with one defect planted, to prove `firstDifference` can fail: `undefinedCovers` lets an
 * undefined cell claim the runs under it, `sharedClaims` lets a cell in one plane hide the other plane,
 * `winnersOnly` sets `drew` only from the rows that are drawn.
 */
function planted(defect: 'undefinedCovers' | 'sharedClaims' | 'winnersOnly'): Draw {
  return (isVertical, screen, rows, { dy, period = Infinity }, cellAt) => {
    const { w, h } = screenTiles(isVertical)
    const [x0, top, width, height] = [isVertical ? 0 : screen * w, isVertical ? screen * h * 16 : 0, w * 16, h * 16] // prettier-ignore
    const planes = [0, 1].map(() => new Uint8ClampedArray(width * height * 4))
    const drew = [false, false]
    const claimed = new Uint8Array(height * w * 4)
    for (let y = rows - 1; y >= 0; y--) {
      const shifted = y * 16 + dy
      const base = Number.isFinite(period) ? ((shifted % period) + period) % period : shifted
      const copies = Number.isFinite(period) ? Math.ceil((top + height - base) / period) : 1
      for (let k = copies - 1; k >= (Math.ceil((top - 15 - base) / period) || 0); k--) {
        const at = base + k * (Number.isFinite(period) ? period : 0)
        if (at + 16 <= top || at >= top + height) continue
        for (let x = 0; x < w; x++) {
          const cell = cellAt(x0 + x, y)
          for (const [qx, qy, q] of [
            [0, 0, 'tl'],
            [8, 0, 'tr'],
            [0, 8, 'bl'],
            [8, 8, 'br'],
          ] as const) {
            const p = cell?.owner[q].priority ? 1 : 0
            for (let py = qy; py < qy + 8; py++) {
              const outY = at + py - top
              if (outY < 0 || outY >= height) continue
              const run = ((outY * w + x) * 2 + (qx >> 3)) * 2 + (defect === 'sharedClaims' ? 0 : p)
              if (!cell) {
                if (defect === 'undefinedCovers') claimed[run] = claimed[run + 1] = 1
                continue
              }
              const row = cell.rgba.subarray((py * 16 + qx) * 4, (py * 16 + qx + 8) * 4)
              const ink = row.some((v, i) => i % 4 === 3 && v !== 0)
              if (defect !== 'winnersOnly') drew[p] ||= ink
              if (claimed[run]) continue
              claimed[run] = 1
              drew[p] ||= ink
              planes[p]!.set(row, (outY * width + x * 16 + qx) * 4)
            }
          }
        }
      }
    }
    return [drew[0] ? planes[0]! : null, drew[1] ? planes[1]! : null]
  }
}

describe('drawPlanes against the old loop (synthetic, #1444)', () => {
  it(
    'matches byte for byte over vertical, period, dy, rows and undefined cells',
    { timeout: 120_000 },
    () => {
      expect(firstDifference(drawPlanes)).toEqual({ differs: null, compared: 3 + 2 * 8 * 8 * 3 }) // prettier-ignore
    },
  )

  it.each(['undefinedCovers', 'sharedClaims', 'winnersOnly'] as const)(
    'goes red on a planted defect: %s',
    { timeout: 120_000 },
    defect => {
      expect(firstDifference(planted(defect)).differs).not.toBeNull()
    },
  )

  it('an undefined cell in a later row lets the row under it show', () => {
    const [lo] = run(drawPlanes, BUILT.hole)
    expect(lo![0]).toBe(2) // x 0: row 8 undefined, row 4 (blue) shows
    expect(lo![16 * 4]).toBe(1) // x 1: row 8 (red) covers row 4's hole and row 0
  })

  it('a covered row with ink still marks its plane drawn, though a clear row covers it', () => {
    const [lo, hi] = run(drawPlanes, BUILT.coveredInk)
    expect(lo).not.toBeNull()
    expect(lo!.some((v, i) => i % 4 === 3 && v !== 0)).toBe(false)
    expect(hi).toBeNull()
  })

  it('a row in one plane does not hide a row under it in the other', () => {
    const [lo, hi] = run(drawPlanes, BUILT.crossPlane)
    expect([lo![0], hi![0]]).toEqual([2, 1])
  })

  it('matches the old loop with one opaque pixel at each of 256 spots, 4 priority patterns', () => {
    let compared = 0
    const differs: string[] = []
    for (const [name, highs] of Object.entries(PRIORITY_PATTERNS))
      for (let p = 0; p < 256; p++) {
        const cell = onePixel(p % 16, p >> 4, highs)
        const at: CellAt = (x, y) => (x === 0 && y === 0 ? cell : undefined)
        compared++
        if (
          !same(drawPlanesOld(false, 0, 1, { dy: 0 }, at), drawPlanes(false, 0, 1, { dy: 0 }, at))
        )
          differs.push(`${name} (${p % 16},${p >> 4})`)
      }
    expect({ differs, compared }).toEqual({ differs: [], compared: 1024 })
  })

  it('the last run of a cell counts as ink: only pixel (15,15) opaque, all low', () => {
    const cell = onePixel(15, 15, PRIORITY_PATTERNS.allLow)
    const [lo, hi] = drawPlanes(false, 0, 1, { dy: 0 }, (x, y) => (x === 0 && y === 0 ? cell : undefined)) // prettier-ignore
    expect([lo === null, hi === null]).toEqual([false, true])
  })

  it('a right-half run reads its own ink bit: only pixel (12,0) opaque, top right high', () => {
    const cell = onePixel(12, 0, PRIORITY_PATTERNS.topRightHigh)
    const [lo, hi] = drawPlanes(false, 0, 1, { dy: 0 }, (x, y) => (x === 0 && y === 0 ? cell : undefined)) // prettier-ignore
    expect([lo === null, hi === null]).toEqual([true, false])
  })

  it('counts only the row copies that wrote a run', () => {
    // 64 rows of period 32 rows: two rows on each band, and the screen's 16 bands are 16 of them.
    const stats = { drawn: 0 }
    drawPlanes(true, 0, 64, { dy: 0, period: 512 }, () => flat(RED), stats)
    expect(stats.drawn).toBe(16)
  })
})

// ── Vanilla ──────────────────────────────────────────────────────────────────

describe.skipIf(!hasRom(VANILLA))('drawPlanes on vanilla (#1444)', () => {
  const rom = () => new SmwRom(RomFile.load(romPath(VANILLA)))

  // $0F7's image is 27 rows of the plane's 32, every row all defined or all undefined (vanilla, read 2026-12-20):
  // 5 of every 32 bands have no cell in any of their 13 rows, so 26 screens x 16 bands x 27 / 32 = 351.
  it('$0F7 draws 351 row copies where the old loop drew 5408, 13 to a band', () => {
    const built = buildMapInputs(rom(), 0xf7, UNCLEARED)
    if (!built.ok || !built.inputs.l2?.ok) throw new Error('$0F7 has no background')
    const m = built.inputs
    const l2 = built.inputs.l2.l2
    expect({ kind: l2.kind, vertical: m.isVertical, screens: m.screenCount, rows: l2.grid.length, dy: l2.dy }).toEqual({ kind: 'image', vertical: true, screens: 26, rows: 416, dy: 0 }) // prettier-ignore
    const cellAt = l2CellAt(m, l2.tiles, (x, y) => l2.grid[y]?.[x])
    let oldCopies = 0
    const stats = { drawn: 0 }
    for (let s = 0; s < m.screenCount; s++) {
      const counted: CellAt = (x, y) => ((oldCopies += x === 0 ? 1 : 0), cellAt(x, y))
      const before = drawPlanesOld(true, s, l2.grid.length, { dy: l2.dy, period: 512 }, counted)
      expect(same(before, drawPlanes(true, s, l2.grid.length, { dy: l2.dy, period: 512 }, cellAt, stats))).toBe(true) // prettier-ignore
    }
    expect({ oldCopies, drawn: stats.drawn }).toEqual({ oldCopies: 26 * 16 * 13, drawn: 351 })
  })
})
