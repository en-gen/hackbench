/**
 * Call order, cost and refusal in the handler walk's return probe (#1438
 * review rounds 3 and 4). Synthetic bytes only; no corpus.
 *
 * The invariant under test: a top-level probe is charged the sum of the OWN
 * steps of every distinct routine state it reaches, each counted once, so a
 * fresh decision and a remembered one cost the same and no call order
 * changes a verdict or a refusal.
 *
 * Evidence scope: synthetic carts, static reads, one machine. The fuzz is
 * seeded and deterministic; it is a smoke test over the shapes it generates,
 * not a proof.
 */

import { describe, it, expect } from 'vitest'
import { RomFile } from '../../../src/rom/RomFile'
import { walkHandler, type WalkOptions } from '../../../src/rom/dispatch/HandlerWalk'

function blankRom(): RomFile {
  const bytes = new Uint8Array(0x400000).fill(0xea)
  bytes[0x7fd5] = 0x20
  return RomFile.fromBytes('synthetic.sfc', bytes)
}

const AT = 0x038000
const TARGET = 0x039000
const watch = new Map([[TARGET, 'wanted']])
const jsr = (t: number) => [0x20, t & 0xff, (t >> 8) & 0xff]
const jmp = (t: number) => [0x4c, t & 0xff, (t >> 8) & 0xff]
const RTS = [0x60]
const nops = (n: number) => Array<number>(n).fill(0xea)

/** Everything a caller reads, minus the two work counters. */
function whole(rom: RomFile, opts: Partial<WalkOptions> = {}) {
  const r = walkHandler(rom, AT, { watch, callDepth: 0, ...opts })
  return {
    reached: [...r.reached],
    branches: r.branches,
    tileStores: r.tileStores,
    stops: [...r.stops],
  }
}

/** `BNE +4 : JSR c : RTS` per call, so every call is its own path and one
 *  that never returns cannot hide the ones after it. */
function handlerOf(calls: number[]): number[] {
  const out: number[] = []
  for (const c of calls) out.push(0xd0, 0x04, ...jsr(c), ...RTS)
  out.push(...jsr(TARGET), ...RTS)
  return out
}

describe('a probe costs its distinct routines, not the calls that reach them (F1)', () => {
  const at = (i: number) => 0x03a000 + i * 0x20

  /** `levels` routines, each calling the next `k` times. The last is a
   *  plain return, so every call comes back and develop decides at any depth. */
  function fanChain(levels: number, k: number): RomFile {
    const rom = blankRom()
    rom.writeAt(AT, [...jsr(at(0)), ...jsr(TARGET), ...RTS])
    for (let i = 0; i < levels; i++) {
      const calls = i === levels - 1 ? [] : Array.from({ length: k }, () => jsr(at(i + 1))).flat()
      rom.writeAt(at(i), [...calls, ...RTS])
    }
    rom.writeAt(TARGET, RTS)
    return rom
  }

  it.each([
    [2, 12],
    [2, 30],
    [3, 8],
    [3, 20],
  ])('calling the next routine %i times, %i levels deep, is decided and reaches wanted', (k, n) => {
    const r = whole(fanChain(n, k))
    expect(r.stops).not.toContain('probeBudget')
    expect(r.reached.map(([key]) => key)).toEqual(['wanted'])
  })
})

describe('a remembered callee cannot overdraw the budget into a decision (F2)', () => {
  const A = 0x03a000
  const B = 0x03a100
  const JML_IND = [0xdc, 0x00, 0x00]

  it('gives the same stops whichever of B and A was probed first', () => {
    const build = (first: number, second: number) => {
      const rom = blankRom()
      // B: 90 NOPs then JML [$0000], so it never returns and costs 91.
      rom.writeAt(B, [...nops(90), ...JML_IND])
      // A: 20 NOPs then JSR B.
      rom.writeAt(A, [...nops(20), ...jsr(B), ...RTS])
      rom.writeAt(AT, [0xd0, 0x04, ...jsr(first), ...RTS, ...jsr(second), ...RTS])
      return rom
    }
    const bFirst = whole(build(B, A), { probeBudget: 100 })
    const aFirst = whole(build(A, B), { probeBudget: 100 })
    expect(bFirst.stops.slice().sort()).toEqual(aFirst.stops.slice().sort())
    expect(aFirst.stops).toContain('probeBudget')
  })
})

describe('the budget boundary after a remembered callee is exact (C5)', () => {
  const A = 0x03a000
  const B = 0x03a100

  it('a hit that lands exactly on the budget still decides, in either order', () => {
    // B: 59 NOPs then JML [$0000] (own 60, never returns). A: JSR B (own 1).
    // A's whole charge is 61, which a budget of 61 allows.
    const build = (first: number, second: number) => {
      const rom = blankRom()
      rom.writeAt(B, [...nops(59), 0xdc, 0x00, 0x00])
      rom.writeAt(A, [...jsr(B), ...RTS])
      rom.writeAt(AT, [0xd0, 0x04, ...jsr(first), ...RTS, ...jsr(second), ...RTS])
      return rom
    }
    for (const [first, second] of [
      [B, A],
      [A, B],
    ]) {
      const r = whole(build(first, second), { probeBudget: 61 })
      expect(r.stops).toContain('nonReturningCall')
      expect(r.stops).not.toContain('probeBudget')
    }
  })
})

describe('probePeak reports the largest top-level charge (C9)', () => {
  const at = (i: number) => 0x03a000 + i * 0x20

  it('equals the steps of a single fresh probe, and moves with its size', () => {
    const peakFor = (levels: number) => {
      const rom = blankRom()
      rom.writeAt(AT, [...jsr(at(0)), ...jsr(TARGET), ...RTS])
      for (let i = 0; i < levels; i++) {
        const calls = i === levels - 1 ? [] : [...jsr(at(i + 1)), ...jsr(at(i + 1))]
        rom.writeAt(at(i), [...calls, ...RTS])
      }
      rom.writeAt(TARGET, RTS)
      const r = walkHandler(rom, AT, { watch, callDepth: 0 })
      return { peak: r.probePeak, steps: r.probeSteps }
    }
    const small = peakFor(4)
    const big = peakFor(18)
    // One fresh top-level probe: nothing is remembered, so charge equals steps.
    expect(big.peak).toBe(big.steps)
    expect(small.peak).toBe(small.steps)
    // Each level adds JSR, JSR, RTS and the last adds one RTS.
    expect(small.peak).toBe(3 * 3 + 1)
    expect(big.peak).toBe(17 * 3 + 1)
  })
})

describe('stops keep the order a first-arrival walk gives them (F3)', () => {
  it('callDepth stays ahead of a later computedJump in the same walk', () => {
    const A = 0x03a000
    const R = 0x03a100
    const S = 0x03a200
    const T = 0x03a300
    const rom = blankRom()
    rom.writeAt(AT, [...jsr(A), ...jsr(R), ...RTS])
    rom.writeAt(A, [...jsr(R), ...RTS])
    // R: JSR S : JMP ($1234)   S: JSR T : RTS   (callDepth 2 cuts T)
    rom.writeAt(R, [...jsr(S), 0x6c, 0x34, 0x12])
    rom.writeAt(S, [...jsr(T), ...RTS])
    rom.writeAt(T, RTS)
    const r = whole(rom, { callDepth: 2 })
    // Alphabetical, which is the order a first-arrival walk gives here.
    expect(r.stops).toEqual(['callDepth', 'computedJump', 'nonReturningCall'])
  })
})

describe('fuzz: no call order changes the result (F1, F2, M15, M16, JMP tails)', () => {
  // mulberry32: small, seeded, no dependency.
  function rng(seed: number) {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const ROUTINES = 7
  const at = (i: number) => 0x03a000 + i * 0x400
  const TAIL = 0x03b800

  function build(seed: number): { rom: RomFile; budget: number; calls: number[] } {
    const rnd = rng(seed)
    const int = (n: number) => Math.floor(rnd() * n)
    const rom = blankRom()
    rom.writeAt(TAIL, [...nops(10 + int(30)), ...RTS])
    rom.writeAt(TARGET, RTS)
    for (let i = 0; i < ROUTINES; i++) {
      const body: number[] = []
      for (let items = 1 + int(4); items > 0; items--) {
        const kind = int(5)
        if (kind <= 1) body.push(...nops(int(40)))
        else if (kind === 2 && i + 1 < ROUTINES)
          body.push(...jsr(at(i + 1 + int(ROUTINES - i - 1))))
        else if (kind === 3 && i + 1 < ROUTINES)
          body.push(0xd0, 0x03, ...jsr(at(i + 1 + int(ROUTINES - i - 1))))
        else body.push(...nops(int(10)))
      }
      const end = int(5)
      if (end <= 1) body.push(...RTS)
      else if (end === 2) body.push(...jmp(TAIL))
      else if (end === 3)
        body.push(0xdc, 0x00, 0x00) // JML [$0000]: never returns
      else body.push(...RTS)
      rom.writeAt(at(i), body)
    }
    const calls = Array.from({ length: 2 + int(3) }, () => at(int(ROUTINES)))
    return { rom, budget: 30 + int(120), calls }
  }

  const SEEDS = 400
  it(`gives one result per handler call order over ${SEEDS} seeded carts`, () => {
    const mismatches: number[] = []
    let refusing = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { rom, budget, calls } = build(seed)
      const results = [calls, calls.slice().reverse(), [...calls.slice(1), calls[0]]].map(order => {
        rom.writeAt(AT, handlerOf(order))
        const r = whole(rom, { probeBudget: budget })
        return { ...r, stops: r.stops.slice().sort() }
      })
      if (results[0].stops.includes('probeBudget')) refusing++
      if (
        JSON.stringify(results[0]) !== JSON.stringify(results[1]) ||
        JSON.stringify(results[0]) !== JSON.stringify(results[2])
      ) {
        mismatches.push(seed)
      }
    }
    // The limit has to bind on a fair share of carts or this proves nothing.
    expect(refusing).toBeGreaterThan(SEEDS / 20)
    expect(mismatches).toEqual([])
  })
})
