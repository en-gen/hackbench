/**
 * The #351 differential again on filled grids (#1445): every PLACEMENTS case
 * on a page 1 fill and on a seeded random fill of page 0 and page 1 tiles,
 * both sides starting on the same tiles. Only differences whose cell does not
 * already differ in the blank run of the same case count; they must all be on
 * KNOWN_FILLED (test/suite/support/l1AllowList.ts), with the measured counts.
 * Runs through `npm run test:corpus`, not `test:unit`: the blank sweep it needs
 * and the two filled ones take about six minutes together (vanilla, one
 * machine). The wide columns and the filled-grid wiring run in `test:unit`
 * (L1Interpret.corpus.test.ts, l1FilledSweep.test.ts).
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { hasRom, freshRom, VANILLA } from '../support/corpus'
import { sweep, sweepFilled, FILLS, caseName, hex6, type DiffRun } from '../support/l1Differential'
import { tally, KNOWN_FILLED, type Tally } from '../support/l1AllowList'

describe.skipIf(!hasRom(VANILLA))('interpret vs the ports on filled grids, vanilla (#1445)', () => {
  let blank: DiffRun[] = []
  let runs: DiffRun[] = []
  let t: Tally

  beforeAll(() => {
    const rom = freshRom(VANILLA)
    blank = sweep(rom, { cells: true })
    runs = FILLS.flatMap(f => sweepFilled(rom, blank, f))
    t = tally(runs, caseName, KNOWN_FILLED, [])
  }, 1_800_000)

  it('ran every case the blank grid did not refuse, on both fills', () => {
    expect(runs.length).toBe(blank.filter(r => r.refusal === null).length * FILLS.length)
    expect(new Set(runs.map(r => r.fill))).toEqual(new Set(FILLS))
  })

  it('has no new difference and no refusal outside the filled allow-list', () => {
    expect(t.unexpected.slice(0, 20)).toEqual([])
    expect(t.unexplainedRefusals.slice(0, 20)).toEqual([])
  })

  it('absorbs exactly the measured cases under each filled entry', () => {
    expect(t.disagreements).toEqual(
      KNOWN_FILLED.map(k => ({ routine: hex6(k.routine), why: k.why, expect: k.expect })),
    )
  })

  it('turns red without any one filled entry', () => {
    KNOWN_FILLED.forEach((k, i) => {
      const lines = tally(
        runs,
        caseName,
        KNOWN_FILLED.filter((_k, j) => j !== i),
        [],
      ).unexpected
      expect(
        lines.some(l => l.includes(`leaf ${hex6(k.routine)}`)),
        String(k.why),
      ).toBe(true)
    })
  })
})
