/**
 * Differential: the L1 handler interpreter against the hand ports, on vanilla
 * (en-gen/hackbench#351). Every standard object x size x tileset dispatcher,
 * and every extended object, at columns 0, 3 and 15 of screen 5, each on a row
 * where it fits (test/suite/support/l1Differential.ts).
 *
 * Every disagreement and refusal must be on the allow-list
 * (test/suite/support/l1AllowList.ts), and every entry must absorb exactly the
 * measured number of cases with the measured output.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { fingerprint } from '../../../src/rom/Fingerprint'
import { EXECUTE_PTR_LONG_SHA256 } from '../../../src/rom/objectHandlers/interpret'
import { hasRom, freshRom, VANILLA } from '../support/corpus'
import {
  sweep,
  sweepWide,
  sweepFilled,
  FILLS,
  WIDE_PLACEMENTS,
  caseCount,
  dispatcherTilesets,
  caseName,
  hex6,
  type DiffRun,
} from '../support/l1Differential'
import {
  tally,
  KNOWN_DISAGREEMENTS,
  KNOWN_REFUSALS,
  KNOWN_WIDE,
  type Tally,
} from '../support/l1AllowList'

/** ExecutePtrLong in the vanilla cart (bank_00.asm:864). */
const EXECUTE_PTR_LONG = 0x0086fa

describe.skipIf(!hasRom(VANILLA))('interpret vs the ports, vanilla (#351)', () => {
  let runs: DiffRun[] = []
  let t: Tally

  beforeAll(() => {
    runs = sweep(freshRom(VANILLA))
    t = tally(runs, caseName)
  }, 600_000)

  it('recognizes ExecutePtrLong on vanilla by its fingerprint', () => {
    expect(fingerprint(freshRom(VANILLA).readAt(EXECUTE_PTR_LONG, 36))).toBe(
      EXECUTE_PTR_LONG_SHA256,
    )
  })

  it('ran every case, and most agree', () => {
    expect(runs.length).toBe(caseCount(dispatcherTilesets(freshRom(VANILLA)).length))
    expect(runs.filter(r => r.differs === false).length / runs.length).toBeGreaterThan(0.9)
  })

  it('has no disagreement outside the allow-list', () => {
    expect(t.unexpected.slice(0, 20)).toEqual([])
  })

  it('has no refusal outside the allow-list', () => {
    expect(t.unexplainedRefusals.slice(0, 20)).toEqual([])
  })

  it('absorbs exactly the measured cases under each disagreement entry', () => {
    const want = KNOWN_DISAGREEMENTS.map(k => ({
      routine: hex6(k.routine),
      why: k.why,
      expect: k.expect,
    }))
    expect(t.disagreements).toEqual(want)
  })

  it('refuses exactly the measured number of cases per handler', () => {
    expect(t.refusals).toEqual(KNOWN_REFUSALS)
  })
})

/** The wide columns (#1445): a few cases, blank and on both fills, so they stay in test:unit. */
describe.skipIf(!hasRom(VANILLA))(
  'interpret vs the ports, wide columns and filled grids (#1445)',
  () => {
    let blank: DiffRun[] = []
    let runs: DiffRun[] = []
    let t: Tally

    beforeAll(() => {
      const rom = freshRom(VANILLA)
      blank = sweepWide(rom)
      runs = [...blank, ...FILLS.flatMap(f => sweepFilled(rom, blank, f))]
      t = tally(runs, caseName, KNOWN_WIDE, [])
    }, 60_000)

    it('ran every wide case on the blank grid and both fills, none refused', () => {
      const want = WIDE_PLACEMENTS.reduce((n, p) => n + p.cols.length, 0)
      expect(blank.length).toBe(want)
      expect(runs.length).toBe(want * 3)
      expect(runs.filter(r => r.refusal !== null)).toEqual([])
    })

    it('has no disagreement outside the wide allow-list', () => {
      expect(t.unexpected).toEqual([])
      expect(t.unexplainedRefusals).toEqual([])
    })

    it('absorbs exactly the measured cases under each wide entry', () => {
      expect(t.disagreements).toEqual(
        KNOWN_WIDE.map(k => ({ routine: hex6(k.routine), why: k.why, expect: k.expect })),
      )
    })

    it.each([
      ['col 8', [0x0deb6a, 0x0dc2e9]],
      ['cols 10-14', [0x0deabf]],
      ['col 14', [0x0dc31e]],
    ])('turns red without the %s rows', (_g, leaves) => {
      const without = KNOWN_WIDE.filter(k => !leaves.includes(k.routine))
      const lines = tally(runs, caseName, without, []).unexpected
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.every(l => leaves.some(a => l.includes(hex6(a))))).toBe(true)
    })
  },
)
