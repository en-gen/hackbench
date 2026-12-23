/**
 * The handler walk's cost and its confident-wrong-answer cases (#1438, #1439).
 *
 * Every ROM here is built from bytes in the test; no corpus, no copied
 * vanilla bytes. The cost tests count probe steps, never time.
 *
 * Evidence scope: synthetic carts, static reads, one machine.
 */

import { describe, it, expect } from 'vitest'
import { RomFile } from '../../../src/rom/RomFile'
import { walkHandler, DEFAULT_PROBE_BUDGET } from '../../../src/rom/dispatch/HandlerWalk'

function blankRom(): RomFile {
  const bytes = new Uint8Array(0x400000).fill(0xea)
  bytes[0x7fd5] = 0x20
  return RomFile.fromBytes('synthetic.sfc', bytes)
}

const AT = 0x038000
const TARGET = 0x039000
const watch = new Map([[TARGET, 'wanted']])
const jsr = (t: number) => [0x20, t & 0xff, (t >> 8) & 0xff]
const jsl = (t: number) => [0x22, t & 0xff, (t >> 8) & 0xff, (t >> 16) & 0xff]
const RTS = [0x60]

describe('the return probe shares one step budget (#1438)', () => {
  const CHAIN = 0x048000
  const at = (i: number) => CHAIN + i * 0x40

  /**
   * `depth` routines. The first `branching` of them are `BEQ over : JSR next
   * : JSR next : RTS`, so the callee is walked twice from one routine; the
   * rest are `JSR next : RTS`. The last one calls routine 0, which closes a
   * cycle: every verdict then rests on a call still being decided, is
   * provisional, and is never remembered. That is what made each level cost
   * twice the one below it.
   */
  function chain(depth: number, branching: number): RomFile {
    const rom = blankRom()
    rom.writeAt(AT, [...jsl(at(0)), ...RTS])
    for (let i = 0; i < depth; i++) {
      const next = at((i + 1) % depth)
      const body =
        i < branching ? [0xf0, 0x03, ...jsr(next), ...jsr(next), ...RTS] : [...jsr(next), ...RTS]
      rom.writeAt(at(i), body)
    }
    return rom
  }
  const probe = (rom: RomFile) => walkHandler(rom, AT, { watch, callDepth: 0 })

  it.each([
    ['18 levels, every level branching', 18, 18],
    ['64 levels, the top 16 branching', 64, 16],
  ])('%s: total steps stay within one budget', (_name, depth, branching) => {
    const r = probe(chain(depth, branching))
    expect(r.probeSteps).toBeLessThanOrEqual(DEFAULT_PROBE_BUDGET)
  })

  it('a probe that spends the budget refuses, and never says returns or does not return', () => {
    const r = probe(chain(18, 18))
    expect(r.stops.has('probeBudget')).toBe(true)
    expect(r.stops.has('nonReturningCall')).toBe(false)
  })

  it('a probe that fits the budget still decides', () => {
    const r = probe(chain(4, 4))
    expect(r.stops.has('probeBudget')).toBe(false)
    expect(r.stops.has('nonReturningCall')).toBe(false)
    expect(r.probeSteps).toBeGreaterThan(0)
    expect(r.probeSteps).toBeLessThan(DEFAULT_PROBE_BUDGET)
  })
})

describe('the accumulator after AND #imm (#1439)', () => {
  const callAt = (rom: RomFile) => walkHandler(rom, AT, { watch }).reached.get('wanted')!

  // The walk does not evaluate ROM code (.claude/rules/rom-interpretation.md),
  // so an AND of a loaded immediate is unknown, whatever the mask; the one
  // loaded must not survive it, not even when the mask is $FF.
  it.each([
    [0x05, 0x03],
    [0xff, 0x0f],
    [0xf0, 0x3c],
    [0x80, 0x7f],
    [0xaa, 0x55],
    [0x5a, 0xff],
  ])('LDA #%i : AND #%i leaves the accumulator unknown, not the one loaded', (value, mask) => {
    const rom = blankRom()
    rom.writeAt(AT, [0xa9, value, 0x29, mask, ...jsr(TARGET), ...RTS])
    expect(callAt(rom).accumulator).toEqual({ kind: 'unknown' })
  })

  it.each([0x0001, 0x00ff, 0x8000, 0xffff])(
    'a 16-bit AND #%i is never evaluated as an 8-bit one',
    mask => {
      const rom = blankRom()
      //  REP #$20 : AND #imm16 : JSR wanted
      rom.writeAt(AT, [0xc2, 0x20, 0x29, mask & 0xff, mask >> 8, ...jsr(TARGET), ...RTS])
      expect(callAt(rom).accumulator).toEqual({ kind: 'unknown' })
    },
  )

  it('REP #$20 : LDA table,Y : AND #imm16 is unknown, not a low-byte bit test', () => {
    const rom = blankRom()
    rom.writeAt(AT, [0xc2, 0x20, 0xb9, 0x34, 0x12, 0x29, 0x01, 0x00, 0xd0, 0x00, ...RTS])
    const { branches } = walkHandler(rom, AT, { watch })
    expect(branches).toHaveLength(1)
    expect(branches[0].accumulator).toEqual({ kind: 'unknown' })
  })

  it('is unknown after an AND it cannot evaluate', () => {
    const rom = blankRom()
    //  LDA $1234,Y : AND #$03 : AND #$01 : JSR wanted
    rom.writeAt(AT, [0xb9, 0x34, 0x12, 0x29, 0x03, 0x29, 0x01, ...jsr(TARGET), ...RTS])
    expect(callAt(rom).accumulator).toEqual({ kind: 'unknown' })
  })
})

describe('call order does not change what the walk reaches (#1439)', () => {
  const A = 0x03a000
  const R = 0x03a100
  const S = 0x03a200

  /** `R` calls `S`, and `S` calls the watched routine. With `callDepth` 2,
   *  reaching `R` through `A` lands on it at the limit, one call short of `S`. */
  function cart(order: 'viaFirst' | 'directFirst'): RomFile {
    const rom = blankRom()
    const viaA = jsr(A)
    const direct = jsr(R)
    rom.writeAt(AT, [
      ...(order === 'viaFirst' ? [...viaA, ...direct] : [...direct, ...viaA]),
      ...RTS,
    ])
    rom.writeAt(A, [...jsr(R), ...RTS])
    rom.writeAt(R, [...jsr(S), ...RTS])
    rom.writeAt(S, [...jsr(TARGET), ...RTS])
    // The probe walks into the watched routine too, so it must come back.
    rom.writeAt(TARGET, RTS)
    return rom
  }
  const reached = (rom: RomFile) => [
    ...walkHandler(rom, AT, { watch, callDepth: 2 }).reached.keys(),
  ]

  it('finds the routine whichever call comes first', () => {
    expect(reached(cart('directFirst'))).toEqual(['wanted'])
    expect(reached(cart('viaFirst'))).toEqual(['wanted'])
  })

  // The whole result is order independent while `insnBudget` does not bind:
  // a callDepth stop at a site that a shallower arrival later descends into
  // is withdrawn. Only instructionsDecoded and probeSteps (work counters) may
  // differ. When insnBudget binds, which arrival spends it first decides what
  // the walk reaches; the test after this one pins that, it does not fix it.
  it('gives the same reached, branches, stores and stops whichever call comes first', () => {
    const whole = (o: 'viaFirst' | 'directFirst') => {
      const r = walkHandler(cart(o), AT, { watch, callDepth: 2 })
      return {
        reached: [...r.reached],
        branches: r.branches,
        tileStores: r.tileStores,
        stops: [...r.stops].sort(),
      }
    }
    expect(whole('viaFirst')).toEqual(whole('directFirst'))
  })

  it('with insnBudget binding, order DOES change the result (documented, inherent to re-walks)', () => {
    const at = (o: 'viaFirst' | 'directFirst') => {
      const r = walkHandler(cart(o), AT, { watch, callDepth: 2, insnBudget: 3 })
      return { reached: [...r.reached.keys()], stops: [...r.stops].sort() }
    }
    expect(at('viaFirst')).toEqual({ reached: [], stops: ['callDepth', 'insnBudget'] })
    expect(at('directFirst')).toEqual({ reached: ['wanted'], stops: ['insnBudget'] })
  })

  it('reports a branch once, however many depths reached it', () => {
    const rom = cart('viaFirst')
    rom.writeAt(R, [0xd0, 0x00, ...jsr(S), ...RTS])
    const { branches } = walkHandler(rom, AT, { watch, callDepth: 2 })
    expect(branches.filter(b => b.at === R)).toHaveLength(1)
  })
})

describe('a probe costs the same whichever callee was probed first (#1438 review)', () => {
  const A = 0x03a000
  const B = 0x03a100
  const C = 0x03a200
  const X = 0x03b000
  const D = 0x03a400
  const nops = (n: number) => Array<number>(n).fill(0xea)
  const jmp = (t: number) => [0x4c, t & 0xff, (t >> 8) & 0xff]

  const whole = (rom: RomFile, opts: object = {}) => {
    const r = walkHandler(rom, AT, { watch, callDepth: 0, ...opts })
    return {
      reached: [...r.reached],
      branches: r.branches,
      tileStores: r.tileStores,
      stops: [...r.stops].sort(),
    }
  }
  /** Same routines, the handler's first two calls in either order. */
  function cart(handler: number[], build: (rom: RomFile) => void): RomFile {
    const rom = blankRom()
    rom.writeAt(AT, [...handler, ...jsr(TARGET), ...RTS])
    build(rom)
    rom.writeAt(TARGET, RTS)
    return rom
  }
  const sameEitherOrder = (
    build: (rom: RomFile) => void,
    first: number[],
    second: number[],
    opts: object = {},
  ) => {
    const one = whole(cart([...first, ...second], build), opts)
    const two = whole(cart([...second, ...first], build), opts)
    expect(one).toEqual(two)
    return one
  }

  it('a remembered callee still costs its steps', () => {
    const build = (rom: RomFile) => {
      rom.writeAt(A, [...jsr(B), ...jsr(C), ...RTS])
      rom.writeAt(B, [...nops(60), ...RTS])
      rom.writeAt(C, [...nops(60), ...RTS])
    }
    const r = sameEitherOrder(build, jsr(B), jsr(A), { probeBudget: 100 })
    // A needs 120+ steps under 100: refused either way.
    expect(r.stops).toContain('probeBudget')
    expect(r.reached).toEqual([])
  })

  it('a callee that fits alone and a caller that does not: same either way (A = JSR B, 50 NOPs)', () => {
    const build = (rom: RomFile) => {
      rom.writeAt(A, [...jsr(B), ...nops(50), ...RTS])
      rom.writeAt(B, [...nops(60), ...RTS])
    }
    const r = sameEitherOrder(build, jsr(B), jsr(A), { probeBudget: 100 })
    expect(r.stops).toContain('probeBudget')
  })

  it('a callee that ends in a jump into its caller costs the same either way', () => {
    // A = JSR B : JSR C : RTS, and C runs 60 NOPs then JMP A+6, A's RTS.
    const build = (rom: RomFile) => {
      rom.writeAt(A, [...jsr(B), ...jsr(C), ...RTS])
      rom.writeAt(B, [...nops(60), ...RTS])
      rom.writeAt(C, [...nops(60), ...jmp(A + 6)])
    }
    const one = whole(cart([...jsr(B), ...jsr(C), ...jsr(A)], build), { probeBudget: 100 })
    const two = whole(cart([...jsr(A), ...jsr(B), ...jsr(C)], build), { probeBudget: 100 })
    expect(one).toEqual(two)
  })

  it('two callees sharing a JMP tail give one result either way, at 100 and at the default', () => {
    for (const [tail, opts] of [
      [60, { probeBudget: 100 }],
      // B and D each cost about the tail; together they pass the default.
      [Math.ceil(DEFAULT_PROBE_BUDGET * 0.6), {}],
    ] as const) {
      const build = (rom: RomFile) => {
        rom.writeAt(X, [...nops(tail), ...RTS])
        rom.writeAt(B, jmp(X))
        rom.writeAt(D, jmp(X))
        rom.writeAt(A, [...jsr(B), ...jsr(D), ...RTS])
      }
      const r = sameEitherOrder(build, jsr(B), jsr(A), opts)
      expect(r.stops, `tail ${tail}`).toContain('probeBudget')
    }
  })

  it('a budget refusal is not remembered: a later probe of the callee starts fresh', () => {
    const build = (rom: RomFile) => {
      rom.writeAt(A, [...jsr(B), ...jsr(C), ...RTS])
      rom.writeAt(B, [...nops(60), ...RTS])
      rom.writeAt(C, [...nops(60), ...RTS])
    }
    //  BNE +4 : JSR A : RTS | JSR C : JSR wanted : RTS
    const rom = blankRom()
    rom.writeAt(AT, [0xd0, 0x04, ...jsr(A), ...RTS, ...jsr(C), ...jsr(TARGET), ...RTS])
    build(rom)
    rom.writeAt(TARGET, RTS)
    const r = whole(rom, { probeBudget: 100 })
    expect(r.stops).toContain('probeBudget')
    expect(r.reached.map(([k]) => k)).toEqual(['wanted'])
  })

  it('the budget boundary is exact, for a fresh callee and for a remembered one', () => {
    // N NOPs then RTS is N + 1 steps: that budget decides, one less refuses.
    const fresh = (budget: number) => {
      const rom = blankRom()
      rom.writeAt(AT, [...jsr(B), ...jsr(TARGET), ...RTS])
      rom.writeAt(B, [...nops(40), ...RTS])
      rom.writeAt(TARGET, RTS)
      return whole(rom, { probeBudget: budget })
    }
    expect(fresh(41).stops).not.toContain('probeBudget')
    expect(fresh(41).reached.map(([k]) => k)).toEqual(['wanted'])
    expect(fresh(40).stops).toContain('probeBudget')

    // A = JSR B : RTS after B is remembered: 1 + B's 61 + 1 = 63.
    const remembered = (budget: number) => {
      const rom = blankRom()
      rom.writeAt(AT, [...jsr(B), ...jsr(A), ...jsr(TARGET), ...RTS])
      rom.writeAt(A, [...jsr(B), ...RTS])
      rom.writeAt(B, [...nops(60), ...RTS])
      rom.writeAt(TARGET, RTS)
      return whole(rom, { probeBudget: budget })
    }
    expect(remembered(63).stops).not.toContain('probeBudget')
    expect(remembered(62).stops).toContain('probeBudget')
  })
})

describe('a provisional state is re-decided and re-charged each time it is reached (#1438 review)', () => {
  const R = 0x03a100
  const S = 0x03a200

  // AT = JSR R : RTS.  R = JSR S x calls : RTS.  S = BEQ +0 : JSR S : RTS.
  // S's self call hits `onStack`, so S's verdict is provisional and never
  // memoised: every probe of S decodes it again.
  const run = (calls: number, probeBudget: number) => {
    const rom = blankRom()
    rom.writeAt(AT, [...jsr(R), ...RTS])
    rom.writeAt(R, [...Array.from({ length: calls }, () => jsr(S)).flat(), ...RTS])
    rom.writeAt(S, [0xf0, 0x00, ...jsr(S), ...RTS])
    return walkHandler(rom, AT, { watch, probeBudget })
  }

  it('refuses at a budget below the work done, though the distinct cost is lower', () => {
    expect(run(2, 6).stops).toContain('probeBudget')
    expect(run(2, 20).stops).not.toContain('probeBudget')
    expect(run(2, 20).stops).not.toContain('nonReturningCall')
  })

  // Hand derivation, n calls. One probe of S is 3 steps (BEQ, JSR S answered
  // provisionally at no cost, RTS). The walk probes S once for the inline
  // descent plus once per JSR S in R: 3(n+1). The probe of R is n * (1 JSR +
  // 3 for S) + 1 RTS = 4n + 1, since S is re-decided on every call. Total
  // 7n + 4: 18 for n = 2, 60 for n = 8.
  it('steps grow with the number of calls to the provisional state', () => {
    expect(run(2, 1000).probeSteps).toBe(18)
    expect(run(8, 1000).probeSteps).toBe(60)
  })
})

describe('a site is reported once per flag state, not once per address (#1439 review)', () => {
  const SHARED = 0x03a000
  const BR = SHARED + 2 + 3 + 2

  it('keeps the 8-bit side bit test when the 16-bit side reaches the branch first', () => {
    const rom = blankRom()
    // AT: BNE +5 : REP #$20 : JMP BR | SEP #$20 : JMP SHARED
    rom.writeAt(AT, [
      0xd0,
      0x05,
      0xc2,
      0x20,
      0x4c,
      BR & 0xff,
      (BR >> 8) & 0xff,
      0xe2,
      0x20,
      0x4c,
      SHARED & 0xff,
      (SHARED >> 8) & 0xff,
    ])
    // SHARED: LDY $9E,X : LDA $1234,Y : AND #$01 : BR: BNE +2 : NOP : NOP : RTS
    rom.writeAt(SHARED, [0xb4, 0x9e, 0xb9, 0x34, 0x12, 0x29, 0x01, 0xd0, 0x02, 0xea, 0xea, ...RTS])
    const { branches } = walkHandler(rom, AT, { watch })
    const at = branches.filter(b => b.at === BR).map(b => b.accumulator.kind)
    expect(at).toContain('tableBitTest')
  })
})

describe('a store is reported once however many depths reach it (#1439 review)', () => {
  it('does not duplicate a tile store on a shallower re-walk', () => {
    const A = 0x03a000
    const R = 0x03a100
    const S = 0x03a200
    const rom = blankRom()
    rom.writeAt(AT, [...jsr(A), ...jsr(R), ...RTS])
    rom.writeAt(A, [...jsr(R), ...RTS])
    //  R: LDA #$05 : STA $0202 : JSR S : RTS
    rom.writeAt(R, [0xa9, 0x05, 0x8d, 0x02, 0x02, ...jsr(S), ...RTS])
    rom.writeAt(S, RTS)
    const { tileStores } = walkHandler(rom, AT, { watch, callDepth: 2 })
    expect(tileStores).toHaveLength(1)
  })
})
