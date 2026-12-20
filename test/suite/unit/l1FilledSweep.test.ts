/**
 * The filled-grid half of the #351 differential (#1445), on synthetic grids
 * and runs only: no ROM, so this runs in CI. A planted port that writes page 0
 * over a cell whose page the game leaves alone passes on the blank grid and
 * fails on a filled one; a difference the blank run of the same case already
 * has is not new; and each wide-column allow-list group is needed.
 */
import { describe, expect, it } from 'vitest'
import {
  FILLS,
  fillTile,
  newFilledRig,
  newRig,
  stepCase,
  stepFilled,
  type DiffRun,
  type Fill,
} from '../support/l1Differential'
import { KNOWN_FILLED, KNOWN_WIDE, driftShaped, tally } from '../support/l1AllowList'

const SCREEN = 5
const at = (row: number, col: number) => row * 0x10000 + col
/** The interpreter's low-byte write of tile `v` at (row, col of screen 5). */
const lowWrite = (row: number, col: number, v: number) => ({
  addr: 0x7ec800 + SCREEN * 0x1b0 + row * 16 + (col & 15),
  value: v,
})
const fresh = (over: Partial<DiffRun> = {}): DiffRun => ({
  kind: 'standard',
  tileset: 0,
  obj: 1,
  size: 0,
  col: 3,
  row: 2,
  fits: true,
  leaf: 0x0daaaa,
  top: 0x0daaaa,
  refusal: null,
  differs: null,
  ownScreenDiffers: null,
  writtenDiffers: null,
  digest: 'aa',
  portDigest: null,
  ...over,
})
const COL = SCREEN * 16 + 5
const TILE = 0x41
/** The planted fault: writes the low byte with page 0, so any page the cell had is lost. */
const overwritesPage = (g: number[][]) => (g[3][COL] = TILE)
/** What the game does: replaces the low byte and leaves the page. */
const keepsPage = (g: number[][]) => (g[3][COL] = (g[3][COL] & ~0xff) | TILE)
const name = () => 'planted'

describe('fillTile', () => {
  it('page1 is page 1 with low byte $25 everywhere', () => {
    for (const [row, col] of [
      [0, 0],
      [13, 85],
      [26, 511],
    ])
      expect(fillTile('page1', row, col)).toBe(0x125)
  })
  it('random holds only pages 0 and 1, both of them, and many low bytes, the same every call', () => {
    const tiles = Array.from({ length: 27 * 512 }, (_v, i) => fillTile('random', i >> 9, i & 511))
    expect(tiles.every(t => t >= 0 && t <= 0x1ff)).toBe(true)
    expect(new Set(tiles.map(t => t >> 8))).toEqual(new Set([0, 1]))
    expect(new Set(tiles.map(t => t & 0xff)).size).toBe(256)
    expect(tiles.filter(t => t >> 8 === 1).length / tiles.length).toBeGreaterThan(0.4)
    expect(fillTile('random', 7, 99)).toBe(fillTile('random', 7, 99))
  })
  it('blank is the empty tile', () => {
    expect(fillTile('blank', 3, 3)).toBe(0x25)
  })
})

describe('a planted port that overwrites the page byte (#1107, #1445)', () => {
  const blank = (expand: (g: number[][]) => void) => {
    const run = fresh()
    stepCase(newRig(), run, { writes: [lowWrite(3, COL, TILE)], refusal: null }, expand)
    return run
  }
  const filled = (expand: (g: number[][]) => void, blankCells?: number[]) =>
    FILLS.map(fill => {
      const run = fresh()
      const rig = newFilledRig(fill)
      stepFilled(rig, run, { writes: [lowWrite(3, COL, TILE)], refusal: null }, expand, blankCells)
      return { fill, run, rig }
    })

  it('passes on the blank grid', () => {
    const run = blank(overwritesPage)
    expect([run.differs, run.writtenDiffers]).toEqual([false, false])
    expect(tally([run], name, [], []).unexpected).toEqual([])
  })
  it('fails on the page1 fill, and on the random fill where the cell holds page 1', () => {
    const page1Cell = fillTile('random', 3, COL) >> 8 === 1
    for (const { fill, run } of filled(overwritesPage)) {
      const expected = fill === 'page1' || page1Cell
      expect(run.differs, fill).toBe(expected)
      if (!expected) continue
      expect(run.fill).toBe(fill)
      expect(run.diffCells).toEqual([at(3, COL)])
      expect(run.pageOverwritten).toBe(true)
      expect(run.ownScreenDiffers).toBe(true)
      expect(tally([run], name, [], []).unexpected).toEqual([`planted leaf $0DAAAA`])
    }
  })
  it('the game-shaped port passes on both fills', () => {
    for (const { run } of filled(keepsPage)) expect(run.differs).toBe(false)
  })
  it('a difference whose cell already differs in the blank run is not new', () => {
    for (const { run } of filled(overwritesPage, [at(3, COL)])) {
      expect(run.differs).toBe(false)
      expect(run.diffCells).toBeUndefined()
    }
  })
  it('a different low byte is not a page overwrite', () => {
    const [{ run }] = filled(g => (g[3][COL] = 0x142))
    expect(run.differs).toBe(true)
    expect(run.pageOverwritten).toBe(false)
  })
  it('the page byte the interpreter wrote itself is not the port overwriting it', () => {
    const run = fresh()
    const writes = [lowWrite(3, COL, TILE), { addr: lowWrite(3, COL, 0).addr + 0x10000, value: 0 }]
    stepFilled(newFilledRig('page1'), run, { writes, refusal: null }, g => (g[3][COL] = 0x41))
    expect(run.differs).toBe(false)
    stepFilled(newFilledRig('page1'), run, { writes, refusal: null }, g => (g[3][COL] = 0x42))
    expect([run.differs, run.pageOverwritten]).toEqual([true, false])
  })
  it('puts every written cell back to the fill, so the next case starts clean', () => {
    for (const { fill, rig } of filled(overwritesPage)) {
      expect(rig.port.raw[3][COL]).toBe(fillTile(fill, 3, COL))
      expect(rig.mine.raw[3][COL]).toBe(fillTile(fill, 3, COL))
    }
  })
  it('a refusal is left unjudged on the filled grid (the blank run judges it)', () => {
    const run = fresh()
    const refusal = { reason: 'step budget', at: 0 }
    stepFilled(newFilledRig('page1'), run, { writes: [], refusal }, overwritesPage)
    expect([run.differs, run.portDigest]).toEqual([null, null])
  })
})

/**
 * A blank run drawn with drift: the port's block on row r + k, and the
 * interpreter's copy of it k screens right (#655, #1107 comment 2).
 */
const drifted = (leaf: number, obj: number, col: number, width: number, extra: number[] = []) => {
  const cells: number[] = []
  for (let k = 1; k <= 3; k++) {
    const first = SCREEN * 16 + col
    for (let i = 0; i < width; i++) cells.push(at(2 + k, first + i))
    for (let i = 0; i < width; i++) cells.push(at(2 + k, first + i + 16 * k))
  }
  return fresh({
    kind: 'extended',
    obj,
    size: obj,
    col,
    leaf,
    top: leaf,
    differs: true,
    ownScreenDiffers: true,
    writtenDiffers: true,
    portDigest: 'pp',
    diffCells: [...cells, ...extra].sort((a, b) => a - b),
  })
}

describe('driftShaped', () => {
  it('accepts each row repeated (row - start) screens right', () => {
    expect(driftShaped(drifted(0x0deabf, 0x49, 10, 6))).toBe(true)
  })
  it('refuses an extra cell, a shift by the wrong number of screens, or no cells', () => {
    expect(driftShaped(drifted(0x0deabf, 0x49, 10, 6, [at(9, 90)]))).toBe(false)
    const off = drifted(0x0deabf, 0x49, 10, 6)
    off.diffCells = off.diffCells!.map(k => (k >> 16 === 4 && k % 0x10000 > 100 ? k + 16 : k))
    expect(driftShaped(off)).toBe(false)
    expect(driftShaped(fresh({ diffCells: [] }))).toBe(false)
    expect(driftShaped(fresh({ diffCells: [at(2, 90), at(2, 106)] }))).toBe(false)
  })
})

/** The three new column groups and a drifted run for each column in them. */
const GROUPS: { group: string; leaves: number[]; runs: DiffRun[] }[] = [
  {
    group: 'col 8',
    leaves: [0x0deb6a, 0x0dc2e9],
    runs: [drifted(0x0deb6a, 0x80, 8, 10), drifted(0x0dc2e9, 0x84, 8, 9)],
  },
  {
    group: 'cols 10-14',
    leaves: [0x0deabf],
    runs: [10, 11, 12, 13, 14].map(c => drifted(0x0deabf, 0x49, c, 6)),
  },
  { group: 'col 14', leaves: [0x0dc31e], runs: [drifted(0x0dc31e, 0x90, 14, 2)] },
]
/** Lines that say a run was not absorbed (not the port-pin lines: synthetic digests never match). */
const notAbsorbed = (u: string[]) => u.filter(l => !l.includes('port output'))

describe('planted defect per wide column group: removing its rows turns the tally red', () => {
  it.each(GROUPS)('$group', ({ leaves, runs }) => {
    expect(notAbsorbed(tally(runs, name, KNOWN_WIDE, []).unexpected)).toEqual([])
    const without = KNOWN_WIDE.filter(k => !leaves.includes(k.routine))
    expect(without.length).toBeLessThan(KNOWN_WIDE.length)
    expect(notAbsorbed(tally(runs, name, without, []).unexpected)).toHaveLength(runs.length)
  })
  it('no wide row absorbs a filled run, or a run outside its columns, or one not drift shaped', () => {
    for (const { runs } of GROUPS) {
      const r = runs[0]
      for (const bad of [
        { ...r, fill: 'page1' as const },
        { ...r, col: 3 },
        { ...r, diffCells: [...r.diffCells!, at(20, 85)] },
      ])
        expect(notAbsorbed(tally([bad], name, KNOWN_WIDE, []).unexpected)).toHaveLength(1)
    }
  })
})

const hex = (a: number) => `$${a.toString(16)}`

describe('the filled rows absorb only the page-byte cause, at the cells named (#1107)', () => {
  /** A filled run of `leaf` at column 3, row 2, whose new cells are `rel` from there. */
  const pageRun = (leaf: number, fill: Fill, rel: [number, number][], po = true) =>
    fresh({
      leaf,
      top: leaf,
      fill,
      differs: true,
      ownScreenDiffers: true,
      writtenDiffers: false,
      portDigest: 'pp',
      pageOverwritten: po,
      diffCells: rel.map(([y, x]) => at(2 + y, SCREEN * 16 + 3 + x)),
    })
  const absorbed = (r: DiffRun) =>
    notAbsorbed(tally([r], name, KNOWN_FILLED, []).unexpected).length === 0
  // [leaf, new cells its row absorbs, new cells it must not]
  const SHAPES: [number, [number, number][], [number, number][]][] = [
    [
      0x0db9c0,
      [
        [0, 0],
        [2, 1],
        [4, 0],
      ],
      [
        [0, 0],
        [1, 0],
      ],
    ],
    [0x0db7aa, [[0, 1]], [[0, 0]]],
    [
      0x0db863,
      [[0, 0]],
      [
        [0, 0],
        [0, 1],
      ],
    ],
  ]
  const ANY = [0x0da7c1, 0x0dbadc]

  it.each(FILLS)('absorbs each cause on the %s fill', fill => {
    for (const [leaf, good] of SHAPES)
      expect(absorbed(pageRun(leaf, fill, good)), hex(leaf)).toBe(true)
    for (const leaf of ANY) {
      const r = pageRun(leaf, fill, [
        [0, 0],
        [3, 5],
      ])
      expect(absorbed(r), hex(leaf)).toBe(true)
    }
  })
  it.each(FILLS)('refuses other cells, other differences and blank runs on the %s fill', fill => {
    for (const [leaf, good, bad] of SHAPES) {
      expect(absorbed(pageRun(leaf, fill, bad)), hex(leaf)).toBe(false)
      expect(absorbed(pageRun(leaf, fill, good, false)), hex(leaf)).toBe(false)
      expect(absorbed({ ...pageRun(leaf, fill, good), fill: undefined }), hex(leaf)).toBe(false)
    }
    for (const leaf of ANY)
      expect(absorbed(pageRun(leaf, fill, [[0, 0]], false)), hex(leaf)).toBe(false)
    expect(absorbed(pageRun(0x0daaaa, fill, [[0, 0]]))).toBe(false)
  })
  it('has one row per cause and fill', () => {
    expect(KNOWN_FILLED).toHaveLength(10)
    for (const fill of FILLS)
      expect(KNOWN_FILLED.filter(k => String(k.why).endsWith(`${fill} fill`))).toHaveLength(5)
  })
})
