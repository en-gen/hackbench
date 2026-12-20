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

  it('holds the masked value, not the one loaded', () => {
    const rom = blankRom()
    //  LDA #$05 : AND #$03 : JSR wanted
    rom.writeAt(AT, [0xa9, 0x05, 0x29, 0x03, ...jsr(TARGET), ...RTS])
    const acc = callAt(rom).accumulator
    expect(acc).not.toEqual({ kind: 'immediate', value: 5 })
    expect(acc).toEqual({ kind: 'immediate', value: 1 })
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

  it('reports a branch once, however many depths reached it', () => {
    const rom = cart('viaFirst')
    rom.writeAt(R, [0xd0, 0x00, ...jsr(S), ...RTS])
    const { branches } = walkHandler(rom, AT, { watch, callDepth: 2 })
    expect(branches.filter(b => b.at === R)).toHaveLength(1)
  })
})
