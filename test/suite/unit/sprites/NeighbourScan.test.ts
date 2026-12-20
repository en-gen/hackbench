/**
 * #841: a sprite whose own code scans the slot tables for a companion ($9C looks for a $9B in slots 0-9 and
 * draws it, SMWDisX bank_02.asm:12118-12148) is run a second time with the map list's neighbors in the other
 * slots. Synthetic, no ROM: the cart adds id 50 (draws its own piece, then scans slots 9..0 for a status-8
 * sprite numbered 51 and draws a piece at that slot's position under that slot's OAM index, as
 * PutHammerBroOnPlat does), id 51 (draws nothing, as $9B alone), id 52 (draws its own piece in its own turn).
 * Evidence scope: the fixture's own routines; the vanilla maps are graded by spriteGrade.captures.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { freshRom, hasRom, VANILLA } from '../../support/corpus'
import { romWindowHits } from '../../support/romWindows'
import { RomFile } from '../../../../src/rom/RomFile'
import { SmwRom } from '../../../../src/rom/SmwRom'
import { loadClasses } from '../../../../src/rom/sprites/interp/LoadClass'
import { L1ModelCache } from '../../../../theia/extension/src/node/map-screen'
import { mapSpriteFrames, mapSprites } from '../../../../theia/extension/src/node/map-sprites'
import {
  NEIGHBOUR_EXTRA_BIT_REASON,
  neighboursOf,
} from '../../../../src/rom/sprites/interp/Neighbours'
import { Refusal } from '../../../../src/rom/cpu/call'
import { drawnParts, Machine, RAM, runOnce } from '../../../../src/rom/sprites/interp/SpriteRunner'
import { shellLoad } from '../../../../src/rom/sprites/ShellSprites'
import { withSeed } from '../../../../src/rom/sprites/interp/SpriteSeed'
import type { LevelSprite } from '../../../../src/rom/LevelParser'
import type { DataBanks } from '../../../../src/rom/DataBanks'
import {
  drawSprites,
  joinReasons,
  interpDrawer,
  interpParts,
} from '../../../../theia/extension/src/node/map-sprites'
import { COLORS } from '../../support/mapInputs'
import { buildSyntheticRom, SYNTHETIC_INIT_TABLE_OFFSET } from '../../support/syntheticSpriteRom'

/** Which sprite ids ran (#1443): the real runOnce, recorded. */
const ran: number[] = []
vi.mock('../../../../src/rom/sprites/interp/SpriteRunner', async importOriginal => {
  const real = await importOriginal<typeof import('../../../../src/rom/sprites/interp/SpriteRunner')>() // prettier-ignore
  return { ...real, runOnce: (...a: Parameters<typeof real.runOnce>) => (ran.push(a[1]), real.runOnce(...a)) } // prettier-ignore
})

const SCANNER = 50
const QUIET = 51
const DRAWS = 52
/** Draws its own piece only when it finds no companion; on finding one it draws the companion and moves its own piece 8 px. */
const SHIFTS = 53
/** Scans for id COMP and draws it with a tile from two cells: InitSpriteTables' $1600,X and its own INIT's $1640,X. */
const INITS = 54
const COMP = 55
/** Scans the number table only (never the status table). */
const NUMONLY = 56
/** Draws the companion with its x HIGH byte ($14E0,X) as the tile. */
const HIGHBYTE = 57
/** Scans for a status-9 sprite numbered 5, which is what list id $DB becomes (#837 shells). */
const SHELLSCAN = 58
const SHELL_LIST_ID = 0xdb
/** Draws nothing of its own; scans for id QUIET and draws only that companion. */
const BARE = 59
/** Moves itself +8 in X, THEN draws, and sets the companion's position from its own (as $9C does) before drawing it. */
const TRAVELS = 60
/** Draws the companion first and its own piece after it (the order that leaves a sticky "drawing for" attribution wrong). */
const CHILD_FIRST = 61
/** Draws nothing and scans nothing unless Mario's X ($D1) equals its own; then draws, scans for QUIET and draws it (a scan only a reveal condition reaches). */
const GATED_SCAN = 62
/** The same gate and a draw, with no scan. */
const GATED_PLAIN = 63
/** GATED_SCAN with the gate moved to Mario 16 px left of it: the reveal search's SECOND try (RevealSearch.ts BESIDE), not its first. */
const LATE_SCAN = 64
/** Scans at rest (draws nothing there) and draws without scanning once Mario's X equals its own: the winning reveal run does not scan. */
const REST_SCAN = 65

/** Every byte run this file's cart plants, for the copyright check at the foot of the file. */
const planted: number[][] = []

function cart(
  opts: { breakShellLoader?: boolean; travel?: { x: number; y: number }; spawnInit?: boolean } = {},
): RomFile {
  const bytes = new Uint8Array(buildSyntheticRom().buffer)
  const off = (snes: number) => (snes >>> 16) * 0x8000 + ((snes & 0xffff) - 0x8000)
  const put = (snes: number, b: number[]) => {
    expect(bytes.subarray(off(snes), off(snes) + b.length).every(v => v === 0)).toBe(true)
    bytes.set(b, off(snes))
    planted.push([...b])
  }
  // JSR $8640 (id 0's draw) / LDY #9 / loop: LDA $14C8,Y / EOR #8 / BNE next / LDA $009E,Y / EOR #51 / BEQ found
  // / next: DEY / BPL loop / RTS / found: PHX / TYX / JSR $8640 / PLX / RTS
  put(0x019800, [
    0x20, 0x40, 0x86, 0xa0, 0x09, 0xb9, 0xc8, 0x14, 0x49, 0x08, 0xd0, 0x07, 0xb9, 0x9e, 0x00,
    0x49, QUIET, 0xf0, 0x04, 0x88, 0x10, 0xef, 0x60, 0xda, 0xbb, 0x20, 0x40, 0x86, 0xfa, 0x60,
  ]) // prettier-ignore
  // LDY #9 / loop: LDA $14C8,Y / EOR #8 / BNE next / LDA $009E,Y / EOR #51 / BEQ found / next: DEY / BPL loop
  // / JSR $8640 / RTS / found: PHX / TYX / JSR $8640 / PLX / LDA $E4,X / CLC / ADC #8 / STA $E4,X / JSR $8640 / RTS
  put(0x019900, [
    0xa0, 0x09, 0xb9, 0xc8, 0x14, 0x49, 0x08, 0xd0, 0x07, 0xb9, 0x9e, 0x00, 0x49, QUIET, 0xf0, 0x07,
    0x88, 0x10, 0xef, 0x20, 0x40, 0x86, 0x60, 0xda, 0xbb, 0x20, 0x40, 0x86, 0xfa, 0xb5, 0xe4, 0x18,
    0x69, 0x08, 0x95, 0xe4, 0x20, 0x40, 0x86, 0x60,
  ]) // prettier-ignore
  const main = (id: number, at: number) => put(0x018320 + 9 + id * 2, [at & 0xff, at >> 8])
  // mainTable entries default to $8600 (an RTS), which are not zero: clear the three words first.
  for (const id of [SCANNER, DRAWS, SHIFTS]) {
    const o = off(0x018320 + 9 + id * 2)
    bytes[o] = 0
    bytes[o + 1] = 0
  }
  // Scanner shape: JSR own / LDY #9 / loop: [LDA $14C8,Y / EOR #8 / BNE next] LDA $9E,Y / EOR #num / BEQ found
  // / next: DEY / BPL loop / RTS / found: PHX / TYX / JSR draw / PLX / RTS.
  const scan = (num: number, own: number, draw: number, withStatus: boolean, status = 8) => {
    const body = [...(withStatus ? [0xb9, 0xc8, 0x14, 0x49, status, 0xd0, 0x07] : []), 0xb9, 0x9e, 0x00, 0x49, num, 0xf0, 0x04, 0x88] // prettier-ignore
    return [0x20, own & 0xff, own >> 8, 0xa0, 0x09, ...body, 0x10, 256 - (body.length + 2), 0x60, 0xda, 0xbb, 0x20, draw & 0xff, draw >> 8, 0xfa, 0x60] // prettier-ignore
  }
  // A draw written for this test: y before x, then the tile bytes given, then the attribute and the size bit (Y is a multiple of 4, so AND #$FC is a no-op; the NOPs are padding).
  // OAM index from $15EA,X; x, y from $E4/$D8,X less the camera ($1A/$1C).
  const drawing = (tile: number[]) => [0xb5, 0xd8, 0x38, 0xea, 0xe5, 0x1c, 0xbc, 0xea, 0x15, 0xea, 0x99, 0x01, 0x03, 0xb5, 0xe4, 0x38, 0xea, 0xe5, 0x1a, 0x99, 0x00, 0x03, ...tile, 0xa9, 0x0a, 0x99, 0x03, 0x03, 0x98, 0x29, 0xfc, 0x4a, 0xea, 0x4a, 0xa8, 0xa9, 0x02, 0xea, 0x99, 0x60, 0x04, 0x60] // prettier-ignore
  // tile = $1600,X + $1640,X
  put(0x019b00, drawing([0xbd, 0x00, 0x16, 0x18, 0x7d, 0x40, 0x16, 0x99, 0x02, 0x03]))
  put(0x019b80, [0xa9, 0x2c, 0x9d, 0x40, 0x16, 0x60]) // COMP's INIT: LDA #$2C / STA $1640,X / RTS
  put(0x019e00, drawing([0xbd, 0xe0, 0x14, 0x99, 0x02, 0x03])) // tile = $14E0,X
  put(0x019a00, scan(COMP, 0x8640, 0x9b00, true))
  put(0x019c00, scan(QUIET, 0x8640, 0x8640, false))
  put(0x019d00, scan(QUIET, 0x8640, 0x9e00, true))
  put(0x019f00, scan(5, 0x8640, 0x8640, true, 9))
  put(0x019f80, scan(QUIET, 0x8600, 0x8640, true)) // own = an RTS: nothing drawn alone
  // MAIN: LDA $E4,X / CLC / ADC #8 / STA $E4,X (travel first) / JSR draw / LDY #9 / loop: [LDA $14C8,Y / EOR #8 / BNE next]
  // [LDA $9E,Y / EOR #51 / BEQ found] next: DEY / BPL loop / RTS / found: companion Y = own Y - 16, X = own X / PHX / TYX / JSR draw / PLX / RTS
  const t = opts.travel ?? { x: 8, y: 0 }
  const step = (cell: number, by: number) =>
    by ? [0xb5, cell, 0x18, 0x69, by & 0xff, 0x95, cell] : []
  put(0x01a000, [
    ...step(0xe4, t.x), ...step(0xd8, t.y), 0x20, 0x40, 0x86, 0xa0, 0x09, 0xb9, 0xc8, 0x14, 0x49,
    0x08, 0xd0, 0x07, 0xb9, 0x9e, 0x00, 0x49, QUIET, 0xf0, 0x04, 0x88, 0x10, 0xef, 0x60, 0x38, 0xb5,
    0xd8, 0xe9, 0x10, 0x99, 0xd8, 0x00, 0xb5, 0xe4, 0x99, 0xe4, 0x00, 0xda, 0xbb, 0x20, 0x40, 0x86,
    0xfa, 0x60,
  ]) // prettier-ignore
  // LDY #9 / loop: [LDA $14C8,Y / EOR #8 / BNE next] [LDA $9E,Y / EOR #51 / BEQ found] next: DEY / BPL loop / JSR draw / RTS
  // / found: PHX / TYX / JSR draw / PLX / JSR draw / RTS: the companion is drawn BEFORE the sprite's own piece.
  put(0x01a100, [
    0xa0, 0x09, 0xb9, 0xc8, 0x14, 0x49, 0x08, 0xd0, 0x07, 0xb9, 0x9e, 0x00, 0x49, QUIET, 0xf0, 0x07,
    0x88, 0x10, 0xef, 0x20, 0x40, 0x86, 0x60, 0xda, 0xbb, 0x20, 0x40, 0x86, 0xfa, 0x20, 0x40, 0x86,
    0x60,
  ]) // prettier-ignore
  // LDA $D1 / CMP $E4,X / BNE out / JSR draw / LDY #9 / loop: [LDA $14C8,Y / EOR #8 / BNE next] LDA $9E,Y / EOR #51 / BEQ found
  // / next: DEY / BPL loop / out: RTS / found: PHX / TYX / JSR draw / PLX / RTS
  put(0x01a200, [
    0xa5, 0xd1, 0xd5, 0xe4, 0xd0, 0x16, 0x20, 0x40, 0x86, 0xa0, 0x09, 0xb9, 0xc8, 0x14, 0x49, 0x08,
    0xd0, 0x07, 0xb9, 0x9e, 0x00, 0x49, QUIET, 0xf0, 0x04, 0x88, 0x10, 0xef, 0x60, 0xda, 0xbb, 0x20,
    0x40, 0x86, 0xfa, 0x60,
  ]) // prettier-ignore
  // LDA $D1 / SEC / SBC $E4,X / CMP #$F0 / BNE out, then GATED_SCAN's body (offsets inside it are the same).
  put(0x01a400, [
    0xa5, 0xd1, 0x38, 0xf5, 0xe4, 0xc9, 0xf0, 0xd0, 0x16, 0x20, 0x40, 0x86, 0xa0, 0x09, 0xb9, 0xc8,
    0x14, 0x49, 0x08, 0xd0, 0x07, 0xb9, 0x9e, 0x00, 0x49, QUIET, 0xf0, 0x04, 0x88, 0x10, 0xef, 0x60,
    0xda, 0xbb, 0x20, 0x40, 0x86, 0xfa, 0x60,
  ]) // prettier-ignore
  // LDA $D1 / CMP $E4,X / BEQ draw / LDY #9 / loop: LDA $9E,Y / DEY / BPL loop / RTS / draw: JSR draw / RTS
  put(0x01a500, [
    0xa5, 0xd1, 0xd5, 0xe4, 0xf0, 0x09, 0xa0, 0x09, 0xb9, 0x9e, 0x00, 0x88, 0x10, 0xfa, 0x60, 0x20,
    0x40, 0x86, 0x60,
  ]) // prettier-ignore
  put(0x01a300, [0xa5, 0xd1, 0xd5, 0xe4, 0xd0, 0x03, 0x20, 0x40, 0x86, 0x60]) // LDA $D1 / CMP $E4,X / BNE out / JSR draw / out: RTS
  for (const id of [TRAVELS, CHILD_FIRST, GATED_SCAN, GATED_PLAIN, LATE_SCAN, REST_SCAN]) {
    const o = off(0x018320 + 9 + id * 2)
    bytes[o] = 0
    bytes[o + 1] = 0
  }
  const word = (table: number, id: number, v: number) => {
    const o = off(table + id * 2)
    bytes[o] = v & 0xff
    bytes[o + 1] = v >> 8
  }
  word(0x018170 + SYNTHETIC_INIT_TABLE_OFFSET, COMP, 0x9b80)
  for (const id of [INITS, NUMONLY, HIGHBYTE, SHELLSCAN, BARE]) word(0x018320 + 9, id, 0)
  word(0x018320 + 9, INITS, 0x9a00)
  word(0x018320 + 9, NUMONLY, 0x9c00)
  word(0x018320 + 9, HIGHBYTE, 0x9d00)
  word(0x018320 + 9, SHELLSCAN, 0x9f00)
  word(0x018320 + 9, BARE, 0x9f80)
  main(SCANNER, 0x9800)
  // The scanner's INIT spawns id 81 into the slot below it (syntheticCompanion.ts: id 80's INIT).
  if (opts.spawnInit) word(0x018170 + SYNTHETIC_INIT_TABLE_OFFSET, SCANNER, 0xa600)
  main(DRAWS, 0x8640)
  main(SHIFTS, 0x9900)
  main(TRAVELS, 0xa000)
  main(CHILD_FIRST, 0xa100)
  main(GATED_SCAN, 0xa200)
  main(GATED_PLAIN, 0xa300)
  main(LATE_SCAN, 0xa400)
  main(REST_SCAN, 0xa500)
  // The shell ceiling compare's opcode ($02A8C0) is what shellLoad reads for a id from $C9 up: a wrong byte refuses.
  if (opts.breakShellLoader) bytes[off(0x02a8c0)] = 0xea
  return RomFile.fromBytes('scan.sfc', bytes)
}

const seedWith = (neighbours?: { id: number; x: number; y: number }[]) =>
  withSeed({ sprite: { x: 0x80, y: 0x80 }, ...(neighbours ? { neighbours } : {}) })
const partsOf = (m: ReturnType<typeof runOnce>) => m.passes[m.chosen!]!.parts

describe('neighbour run for a sprite that scans the slot tables (#841)', () => {
  const rom = cart()

  it('alone, the scanner draws its own piece only and is marked as scanning', () => {
    const m = runOnce(rom, SCANNER, seedWith())
    expect(partsOf(m)).toHaveLength(1)
    expect(m.neighbourRun).toBeUndefined()
  })

  it('with a quiet neighbour listed, the scanner draws the neighbour too and says so', () => {
    const m = runOnce(rom, SCANNER, seedWith([{ id: QUIET, x: 0x90, y: 0x70 }]))
    expect(m.neighbourRun).toBe('adopted')
    expect(m.dependsOn).toContain('neighbours')
    const parts = partsOf(m)
    expect(parts).toHaveLength(2)
    // The companion is drawn at ITS position, under its own OAM index.
    expect(parts.map(p => [p.dx, p.dy]).sort()).toEqual([[0, 0], [16, -16]]) // prettier-ignore
    expect(new Set(parts.map(p => p.oam)).size).toBe(2)
  })

  it("a neighbour's own draw is not counted", () => {
    const m = runOnce(rom, SCANNER, seedWith([{ id: DRAWS, x: 0x90, y: 0x70 }, { id: QUIET, x: 0xa0, y: 0x70 }])) // prettier-ignore
    // Id 52 draws in its own turn at (16, -16); only the scanner's piece and id 51's are the scanner's.
    expect(partsOf(m).map(p => [p.dx, p.dy]).sort()).toEqual([[0, 0], [32, -16]]) // prettier-ignore
  })

  it('a scan that finds nothing changes nothing', () => {
    const alone = runOnce(rom, SCANNER, seedWith())
    const m = runOnce(rom, SCANNER, seedWith([{ id: DRAWS, x: 0x90, y: 0x70 }]))
    expect(m.neighbourRun).toBe('same')
    expect(m.dependsOn).not.toContain('neighbours')
    expect(partsOf(m)).toEqual(partsOf(alone))
  })

  it('a sprite that draws nothing alone but draws its companion is adopted from an empty run', () => {
    const alone = runOnce(rom, BARE, seedWith())
    expect(alone.chosen).toBeUndefined()
    const m = runOnce(rom, BARE, seedWith([{ id: QUIET, x: 0x90, y: 0x70 }]))
    expect(m.neighbourRun).toBe('adopted')
    expect(partsOf(m).map(p => [p.dx, p.dy])).toEqual([[16, -16]])
  })

  it('a companion found only by changing its own part is not adopted', () => {
    const neighbours = [{ id: QUIET, x: 0x90, y: 0x70 }]
    const alone = runOnce(rom, SHIFTS, seedWith())
    const m = runOnce(rom, SHIFTS, seedWith(neighbours))
    expect(m.scansSlots).toBe(true)
    expect(m.neighbourRun).toBe('same')
    expect(m.dependsOn).not.toContain('neighbours')
    expect(partsOf(m)).toEqual(partsOf(alone))
  })

  it('a neighbour run with no seed.neighbours is refused with a reason, not a crash', () => {
    const make = () => new Machine(rom, seedWith(), SCANNER, undefined, true)
    expect(make).toThrow(Refusal)
    expect(make).toThrow(/neighbour run.*seed lists no neighbours/)
  })

  it('a neighbour run with an empty seed.neighbours is refused the same way', () => {
    const make = () => new Machine(rom, seedWith([]), SCANNER, undefined, true)
    expect(make).toThrow(Refusal)
    expect(make).toThrow(/neighbour run.*seed lists no neighbours/)
  })

  it('a sprite that does not scan is not run again', () => {
    const m = runOnce(rom, 0, seedWith([{ id: QUIET, x: 0x90, y: 0x70 }]))
    expect(m.neighbourRun).toBeUndefined()
    expect(m.scansSlots).toBeUndefined()
    expect(partsOf(m)).toHaveLength(1)
  })

  it('the sprite under test in a high slot still gets its neighbours', () => {
    const m = runOnce(rom, SCANNER, withSeed({ slot: 9, sprite: { x: 0x80, y: 0x80 }, neighbours: [{ id: QUIET, x: 0x90, y: 0x70 }] })) // prettier-ignore
    expect(partsOf(m)).toHaveLength(2)
  })
})

describe('neighbour placement (#841)', () => {
  const rom = cart()
  const chars = (m: ReturnType<typeof runOnce>) =>
    partsOf(m)
      .map(p => p.char)
      .sort((a, b) => a - b)

  it("a companion's INIT runs and the loop's InitSpriteTables stores reach its slot before the scanner draws it", () => {
    const m = runOnce(rom, INITS, seedWith([{ id: COMP, x: 0x90, y: 0x70 }]))
    expect(m.neighbourRun).toBe('adopted')
    // $55 from InitSpriteTables(X = its slot) + $2C from its own INIT; either missing changes the tile.
    expect(chars(m)).toEqual([0x24, 0x81])
  })

  it('a scanner that reads only the number table is still run again', () => {
    const m = runOnce(rom, NUMONLY, seedWith([{ id: QUIET, x: 0x90, y: 0x70 }]))
    expect(m.scansSlots).toBe(true)
    expect(m.neighbourRun).toBe('adopted')
    expect(partsOf(m)).toHaveLength(2)
  })

  it('a companion on the next screen is placed with its x high byte (drawn from $14E0,X)', () => {
    const m = runOnce(rom, HIGHBYTE, seedWith([{ id: QUIET, x: 0x110, y: 0x70 }]))
    expect(m.neighbourRun).toBe('adopted')
    expect(chars(m)).toEqual([0x01, 0x24])
  })

  it("a neighbour that refuses in the second run is reported as refused, and the scanner's own picture stands", () => {
    // Id 4's MAIN executes COP: the run alone has no neighbor to refuse on.
    const alone = runOnce(rom, SCANNER, seedWith())
    const m = runOnce(rom, SCANNER, seedWith([{ id: 4, x: 0x90, y: 0x70 }, { id: QUIET, x: 0xa0, y: 0x70 }])) // prettier-ignore
    expect(m.neighbourRun).toBe('refused')
    expect(partsOf(m)).toEqual(partsOf(alone))
  })
})

describe('which neighbours the sprite drew, and where (#1049, D137)', () => {
  const rom = cart()
  const near = (id: number, index: number, x = 0x90) => ({ id, x, y: 0x70, index })

  it('names, by list index, the neighbours the sprite drew itself and not the ones that drew in their own turn', () => {
    const m = runOnce(rom, SCANNER, seedWith([near(DRAWS, 7), near(QUIET, 9, 0xa0)]))
    expect(m.neighbourRun).toBe('adopted')
    const kids = m.passes[m.chosen!]!.drew?.children
    expect(kids?.map(c => c.index)).toEqual([9])
    // Its one piece is the part the parent drew for it, and not the parent's own.
    expect(kids![0]!.oam).toHaveLength(1)
    expect(partsOf(m).some(p => p.oam === kids![0]!.oam[0])).toBe(true)
  })

  it('names none when the second run is not taken or the sprite never drew a neighbour', () => {
    expect(runOnce(rom, SCANNER, seedWith()).passes[0]!.drew).toBeUndefined()
    const same = runOnce(rom, SCANNER, seedWith([near(DRAWS, 7)]))
    expect(same.neighbourRun).toBe('same')
    expect(same.passes[same.chosen!]!.drew).toBeUndefined()
  })

  it('the whole group sits at the spawn-frame offsets whichever way the parent moves before it draws (D137)', () => {
    // The parent steps before it draws and puts the child at its own X and 16 above its own Y: at rest that is
    // the parent's piece at (0, 0) and the child's at (0, -16), whatever the step was.
    for (const t of [
      { x: 8, y: 0 },
      { x: -8, y: 0 },
      { x: 0, y: 8 },
      { x: 0, y: -8 },
    ]) {
      // Both frame policies: the map serves `atRest` (parts measured from where the pass ended).
      for (const atRest of [false, true]) {
        const m = runOnce(cart({ travel: t }), TRAVELS, seedWith([near(QUIET, 3)]), { atRest })
        const why = JSON.stringify({ t, atRest })
        expect(m.neighbourRun, why).toBe('adopted')
        const at = partsOf(m).map(p => [p.dx, p.dy]).sort((a, b) => a[1]! - b[1]!) // prettier-ignore
        expect(at, why).toEqual([[0, -16], [0, 0]]) // prettier-ignore
        // The shift is how far the parent had moved from where the parts are measured when it drew.
        expect(m.passes[m.chosen!]!.drew, why).toMatchObject({ children: [{ index: 3 }], shift: atRest ? { x: 0, y: 0 } : t }) // prettier-ignore
      }
    }
  })

  it('a parent that has not moved when it draws has no shift to take off', () => {
    const m = runOnce(rom, SCANNER, seedWith([near(QUIET, 3)]))
    expect(m.passes[m.chosen!]!.drew?.shift).toEqual({ x: 0, y: 0 })
  })
})

describe('a sprite its parent drew, through the real drawer (#1049)', () => {
  const rom = cart()
  const vram = { sp1: Array.from({ length: 512 }, () => new Uint8Array(64).fill(1)) }
  const sp = (index: number, spriteId: number, x: number, y: number, screen = 0) => ({ index, x, y, spriteId, screen, extraBit: false, raw: [], streamOffset: 0 }) as LevelSprite // prettier-ignore
  const drawn = (list: LevelSprite[]) => drawSprites(list, { vram, colors: COLORS } as never, interpDrawer(rom, 0x104, { isVertical: false, screenCount: 2 }, runOnce, () => withSeed({ loaded: new Uint8Array(0x2000) }), undefined, undefined, undefined, list)) // prettier-ignore

  it('a lone companion the scanner draws is listed as drawn by it, at its own position, with only its own tiles', () => {
    const [parent, child, far] = drawn([sp(0, SCANNER, 8, 8), sp(1, QUIET, 9, 7), sp(2, QUIET, 2, 7, 5)]) // prettier-ignore
    expect(child).toMatchObject({ index: 1, status: 'drawn', drawnBy: 0, x: 144, y: 112 })
    expect(child!.reason).toBeUndefined()
    // The scanner draws two pieces, its own and the companion's: the companion gets the one it drew.
    expect(parent!.parts!.length).toBe(2 * child!.parts!.length)
    // Another companion, on a screen the scanner's neighbors do not reach, keeps its marker.
    expect(far).toMatchObject({ index: 2, status: 'placeholder' }) // this synthetic cart has no readable loader routing, so its empty run keeps the box (#1011)
  })

  it('an extra-bit companion is not seeded: the scanner draws as alone and the entry stays a placeholder (#1173)', () => {
    const custom = { ...sp(1, QUIET, 9, 7), raw: [0x08] } as LevelSprite
    const [alone] = drawn([sp(0, SCANNER, 8, 8)])
    const [parent, child] = drawn([sp(0, SCANNER, 8, 8), custom])
    expect(parent!.parts).toEqual(alone!.parts)
    expect(child).toMatchObject({ index: 1, status: 'placeholder', reason: 'extraBits' })
    expect(child!.drawnBy).toBeUndefined()
  })

  it.each([
    [
      'only an extra-bit companion (none left to seed)',
      [sp(0, SCANNER, 8, 8), { ...sp(1, QUIET, 9, 7), raw: [0x08] }],
      true,
    ],
    [
      'an extra-bit and a stock companion',
      [sp(0, SCANNER, 8, 8), { ...sp(1, QUIET, 9, 7), raw: [0x08] }, sp(2, QUIET, 7, 7)],
      true,
    ],
    ['a stock companion only', [sp(0, SCANNER, 8, 8), sp(1, QUIET, 9, 7)], false],
    [
      'an extra-bit entry beside a sprite that does not scan',
      [sp(0, DRAWS, 8, 8), { ...sp(1, QUIET, 9, 7), raw: [0x08] }],
      false,
    ],
  ] as [string, LevelSprite[], boolean][])(
    '%# marked unverified = %s (#1173)',
    (_n, list, marked) => {
      const reason = drawn(list)[0]!.unverified ?? ''
      expect(reason.includes(NEIGHBOUR_EXTRA_BIT_REASON)).toBe(marked)
    },
  )

  it.each([0, 1, 8, 9, 12])(
    '%i stock neighbors beside an extra-bit one: still marked (the cap does not hide it, #1173)',
    n => {
      const stock = Array.from({ length: n }, (_, i) => sp(2 + i, QUIET, 1 + i, 9))
      const list = [
        sp(0, SCANNER, 8, 8),
        { ...sp(1, QUIET, 15, 15), raw: [0x08] } as LevelSprite, // the farthest in range, so the cap would cut it
        ...stock,
      ]
      expect(drawn(list)[0]!.unverified).toContain(NEIGHBOUR_EXTRA_BIT_REASON)
    },
  )

  const stub = (
    list: LevelSprite[],
    mark: (probe: boolean | undefined) => string | undefined,
    reveal = false,
  ) => {
    const run = ((r: RomFile, id: number, q: never, o?: { stopAtDraw?: boolean }) => {
      const m = runOnce(r, id, q)
      return { ...m, ...(reveal && o?.stopAtDraw ? { passes: [] } : {}), unverifiedReason: mark(o?.stopAtDraw) }
    }) as typeof runOnce // prettier-ignore
    const d = interpDrawer(rom, 0x104, { isVertical: false, screenCount: 2 }, run, () => withSeed({ loaded: new Uint8Array(0x2000) }), undefined, undefined, undefined, list, reveal) // prettier-ignore
    return drawSprites(list, { vram, colors: COLORS } as never, d)[0]!.unverified
  }
  const withExtra = [sp(0, SCANNER, 8, 8), { ...sp(1, QUIET, 9, 7), raw: [0x08] } as LevelSprite]

  it('a scanner that already carries another reason keeps it and gains the extra-bit one (#1173)', () => {
    expect(stub(withExtra, () => 'earlier')).toBe(`earlier; ${NEIGHBOUR_EXTRA_BIT_REASON}`)
  })

  it("the reveal search's own reason and the carried one are both kept, once each (#1173)", () => {
    const u = stub(withExtra, probe => (probe === false ? 'own' : undefined), true)
    expect(u).toBe(`own; ${NEIGHBOUR_EXTRA_BIT_REASON}`)
    expect(stub(withExtra, () => NEIGHBOUR_EXTRA_BIT_REASON, true)).toBe(NEIGHBOUR_EXTRA_BIT_REASON)
  })

  describe('a scan only a reveal condition reaches (#1173)', () => {
    const extra = { ...sp(1, QUIET, 15, 15), raw: [0x08] } as LevelSprite
    const stock = sp(2, QUIET, 9, 7)
    const revealed = (list: LevelSprite[]) => {
      const run = interpDrawer(rom, 0x104, { isVertical: false, screenCount: 2 }, runOnce, () => withSeed({ loaded: new Uint8Array(0x2000) }), undefined, undefined, undefined, list, true) // prettier-ignore
      return drawSprites(list, { vram, colors: COLORS } as never, run)[0]!
    }
    it.each([
      ['no ordinary neighbors', [sp(0, GATED_SCAN, 8, 8), extra], true],
      [
        'a scan only the second reveal try opens, no neighbors',
        [sp(0, LATE_SCAN, 8, 8), extra],
        true,
      ],
      ['a scan at rest that the winning run does not make', [sp(0, REST_SCAN, 8, 8), extra], false],
      ['an ordinary neighbor too', [sp(0, GATED_SCAN, 8, 8), extra, stock], true],
      ['no extra-bit entry', [sp(0, GATED_SCAN, 8, 8), stock], false],
      ['a gated sprite that does not scan', [sp(0, GATED_PLAIN, 8, 8), extra], false],
    ] as [string, LevelSprite[], boolean][])('%# marked = %s', (_n, list, marked) => {
      const d = revealed(list)
      expect(d.status).toBe('drawn')
      expect((d.unverified ?? '').includes(NEIGHBOUR_EXTRA_BIT_REASON)).toBe(marked)
    })
  })

  it('an at-rest reason that is not the neighbor one still reaches the revealed picture (#1173)', () => {
    const list = [sp(0, REST_SCAN, 8, 8), { ...sp(1, QUIET, 15, 15), raw: [0x08] } as LevelSprite]
    expect(stub(list, probe => (probe === undefined ? 'earlier' : undefined), true)).toBe('earlier')
  })

  it('the mark survives the reveal search, which swaps in its own model (#1173)', () => {
    // A probe run (stopAtDraw) draws nothing, so the sprite counts as hidden and the search's rerun replaces the model.
    const blind = ((r: RomFile, id: number, q: never, o?: { stopAtDraw?: boolean }) => o?.stopAtDraw ? { ...runOnce(r, id, q), passes: [] } : runOnce(r, id, q)) as typeof runOnce // prettier-ignore
    const list = [sp(0, SCANNER, 8, 8), { ...sp(1, QUIET, 9, 7), raw: [0x08] } as LevelSprite]
    const run = interpDrawer(rom, 0x104, { isVertical: false, screenCount: 2 }, blind, () => withSeed({ loaded: new Uint8Array(0x2000) }), undefined, undefined, undefined, list, true) // prettier-ignore
    const [parent] = drawSprites(list, { vram, colors: COLORS } as never, run)
    expect(parent!.unverified).toContain(NEIGHBOUR_EXTRA_BIT_REASON)
  })

  it('a parent that draws the companion before its own piece still gives the companion only its own tiles', () => {
    const [parent, child] = drawn([sp(0, CHILD_FIRST, 8, 8), sp(1, QUIET, 9, 7)])
    expect(child).toMatchObject({ status: 'drawn', drawnBy: 0 })
    expect(parent!.parts!.length).toBe(2 * child!.parts!.length)
  })
})

describe('a neighbour id the loader reader refuses is not placed (#841)', () => {
  it('$DB is skipped and the next neighbour takes the first free slot, not the one after', () => {
    const rom = cart({ breakShellLoader: true })
    expect(shellLoad(rom, SHELL_LIST_ID).refusal).toBeDefined()
    const m = new Machine(rom, seedWith([{ id: SHELL_LIST_ID, x: 0x90, y: 0x70 }, { id: QUIET, x: 0xa0, y: 0x70 }]), 0, undefined, true) // prettier-ignore
    const w = m.bus.wram
    // Slot 0 is the sprite under test, so the first free slot is 1.
    expect(m.neighbourSlots).toEqual([1])
    expect(w[RAM.spriteNumber + 1]).toBe(QUIET)
    for (let k = 2; k < 10; k++) expect(w[RAM.status + k]).toBe(0)
  })
})

describe('a shell neighbour is placed as the loader loads it (#837, #841)', () => {
  const rom = cart()
  const near = { x: 0x90, y: 0x70 }

  it('list id $DB takes number 5 and status 9, so a scan for a status-9 number 5 finds it', () => {
    const m = runOnce(rom, SHELLSCAN, seedWith([{ id: SHELL_LIST_ID, ...near }]))
    expect(m.neighbourRun).toBe('adopted')
    expect(partsOf(m)).toHaveLength(2)
  })

  it('a plain id equal to the shell number is not a status-9 sprite, so the same scan finds nothing', () => {
    const m = runOnce(rom, SHELLSCAN, seedWith([{ id: 5, ...near }]))
    expect(m.neighbourRun).toBe('same')
  })
})

describe('joinReasons (#1173)', () => {
  it.each([
    [['a', ''], 'a'],
    [['', undefined], undefined],
    [['a; b', 'b'], 'a; b'],
    [['a', 'b'], 'a; b'],
  ] as [(string | undefined)[], string | undefined][])('%j gives %j', (args, want) => {
    expect(joinReasons(...args)).toBe(want)
  })
})

describe('neighboursOf', () => {
  const sp = (index: number, screen: number, x: number, spriteId = 1, y = 5): LevelSprite =>
    ({ screen, x, y, spriteId, extraBit: false, raw: [0, 0, 0], index, streamOffset: index }) // prettier-ignore
  const px = (e: LevelSprite) => ({ x: e.x * 16, y: e.y * 16 })

  it('keeps the screen and the one each side, drops itself and generators, nearest first', () => {
    const me = sp(0, 4, 70)
    const list = [me, sp(1, 6, 100), sp(2, 5, 90), sp(3, 3, 60), sp(4, 4, 71, 0xcb), sp(5, 4, 72)]
    expect(neighboursOf(list, me, px).map(n => n.x / 16)).toEqual([72, 60, 90])
  })

  it('keeps $C8, the status-9 shell ids ($DA-$DD, $DF) and nothing else from $C8 to $FF', () => {
    const me = sp(0, 4, 70)
    const keep = [0xc8, 0xda, 0xdb, 0xdc, 0xdd, 0xdf]
    for (let id = 0xc8; id <= 0xff; id++) {
      const kept = neighboursOf([me, sp(1, 4, 71, id)], me, px).length === 1
      expect(kept, `id $${id.toString(16)}`).toBe(keep.includes(id))
    }
  })

  it('leaves out an entry with the extra bit (raw[0] bit 3), keeps the rest whatever the other low bits (#1173)', () => {
    const me = sp(0, 4, 70)
    for (let raw0 = 0; raw0 < 0xff; raw0++) {
      // YYYYEEsy; $FF ends the list (bank_02.asm:5253-5255)
      const other = { ...sp(1, 4, 71), raw: [raw0, 0, 0] }
      expect(neighboursOf([me, other], me, px).length, `raw[0]=${raw0}`).toBe(raw0 & 0x08 ? 0 : 1)
    }
    expect(neighboursOf([me, { ...sp(1, 4, 71), raw: [] }], me, px)).toHaveLength(1) // no byte: not flagged
  })

  it('filters before it caps: nine nearer extra-bit entries do not crowd out a farther stock one (#1173)', () => {
    const me = sp(0, 4, 70)
    const near = Array.from({ length: 9 }, (_, i) => ({
      ...sp(i + 1, 4, 71 + i),
      raw: [0x08, 0, 0],
    }))
    const far = sp(10, 4, 90)
    expect(neighboursOf([me, ...near, far], me, px).map(n => n.index)).toEqual([10])
  })

  it('orders by distance in x and y together, not x alone', () => {
    const me = sp(0, 4, 70)
    // Same x distance, different y: ties on x alone keep list order. Then a nearer x that is far in y.
    const list = [me, sp(1, 4, 71, 1, 15), sp(2, 4, 71, 1, 6), sp(3, 4, 69, 1, 25)]
    expect(neighboursOf(list, me, px).map(n => n.y / 16)).toEqual([6, 15, 25])
  })

  it('caps at the free slots (9 of 0-9)', () => {
    const me = sp(0, 1, 20)
    const list = [me, ...Array.from({ length: 15 }, (_, i) => sp(i + 1, 1, 21 + i))]
    expect(neighboursOf(list, me, px)).toHaveLength(9)
  })
})

describe.skipIf(!hasRom(VANILLA))(
  'the fixture routines are not copied from the game (#841)',
  () => {
    it('no 8 consecutive planted bytes occur anywhere in the vanilla cart', () => {
      planted.length = 0
      cart()
      expect(planted.length).toBeGreaterThan(10)
      expect(romWindowHits(planted, freshRom().buffer, 8)).toEqual([])
    })
  },
)

// #840: the neighbor run draws the sprite's own writes alone (#841); a companion is a plain-run notion. The map
// view's cell count is what a viewer sees (a 16 x 16 piece is 4 cells).
describe('companions and the neighbor run (#840)', () => {
  const cells = (m: ReturnType<typeof runOnce>) =>
    interpParts(drawnParts(m.passes[m.chosen!]!)).length
  const nb = (id: number, x: number) => ({ id, x, y: 0x70 })

  it('neighbors whose own INIT spawns something add no companions: 8 cells, not 12', () => {
    const seed = withSeed({ slot: 5, sprite: { x: 0x80, y: 0x80 }, neighbours: [nb(QUIET, 0x90), nb(83, 0xa0)] }) // prettier-ignore
    const m = runOnce(cart(), SCANNER, seed)
    expect(m.passes[m.chosen!]!.companions ?? []).toEqual([])
    expect(cells(m)).toBe(8)
  })

  it("a sprite's own companion keeps the run alone: the neighbor run that cannot draw it is not adopted", () => {
    const m = runOnce(cart({ spawnInit: true }), SCANNER, withSeed({ slot: 5, sprite: { x: 0x80, y: 0x80 }, neighbours: [nb(QUIET, 0x90)] })) // prettier-ignore
    expect(m.scansSlots).toBe(true)
    expect(m.neighbourRun).toBe('same')
    expect(m.passes[m.chosen!]!.companions).toHaveLength(1)
    expect(cells(m)).toBe(8)
  })
})

/** The served frames path, end to end on the scanner cart (its loader is unreadable): a $9C-like parent's child rides with it unless the parent is boxed. */
describe('mapSpriteFrames: the parent fallback routes as the map does (#1011)', () => {
  afterEach(() => vi.restoreAllMocks())
  const served = (parentFlags: number, more: number[] = []) => {
    const rom = cart()
    const bytes = Uint8Array.from(rom.buffer)
    bytes[0x7fd5] = 0x20
    const at = bytes.length - 0x40
    bytes.set([0, 0x80 | parentFlags, 0x80, SCANNER, 0x70, 0x90, QUIET, ...more, 0xff], at)
    const snes = ((at >> 15) << 16) | (0x8000 + (at & 0x7fff))
    const pointer = vi.spyOn(SmwRom.prototype, 'getLevelSpritePointer').mockReturnValue(snes)
    const vram = { sp1: Array.from({ length: 512 }, () => new Uint8Array(64).fill(1)) }
    const inputs = { vram, colors: COLORS, isVertical: false, screenCount: 2 }
    return {
      bytes,
      inputs,
      cache: new L1ModelCache(() => ({ ok: true, inputs }) as never),
      rom,
      pointer,
      snes,
    }
  }
  const reasonOf = (parentFlags: number) => {
    const { bytes, cache } = served(parentFlags)
    return (mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1) as { reason?: string }).reason
  }

  it('a parent with no extra bit gives its child the rides-with answer; with bit 2 it is boxed and the child is not claimed', () => {
    expect(loadClasses(served(0).rom).status).toBe('unavailable')
    expect(reasonOf(0)).toBe('ridesWith')
    for (const flags of [0x04, 0x08, 0x0c]) expect(reasonOf(flags), `flags ${flags}`).not.toBe('ridesWith') // prettier-ignore
  })

  // #1443: the map's own reply already says who drew the child, so its frames run the child alone.
  it("with the map's sprites loaded, a child's frames run no other sprite", () => {
    const { bytes, cache } = served(0)
    const map = mapSprites(cache, bytes, 'x.sfc', 0x104)
    expect(map.status === 'ok' && map.sprites.find(s => s.index === 1)?.drawnBy).toBe(0)
    ran.length = 0
    expect(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1)).toMatchObject({ reason: 'ridesWith' })
    expect(ran.length).toBeGreaterThan(0)
    expect(ran.filter(id => id !== QUIET)).toEqual([])
  })

  // The reply is read for the asked sprite only: the far companion (screen 5, out of the scanner's reach) is drawn by nobody,
  // so it must not take the answer of the child next to the scanner.
  it("a sprite no parent drew does not take another sprite's rides-with answer", () => {
    const { bytes, cache } = served(0, [0x70, 0x25, QUIET]) // sp(2, QUIET, 2, 7, 5)
    const map = mapSprites(cache, bytes, 'x.sfc', 0x104)
    if (map.status !== 'ok') throw new Error(`map unavailable: ${map.status}`)
    expect(map.sprites.find(s => s.index === 1)?.drawnBy).toBe(0)
    expect(map.sprites.find(s => s.index === 2)).toMatchObject({ status: 'placeholder' })
    expect(map.sprites.find(s => s.index === 2)?.drawnBy).toBeUndefined()
    expect(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 2)).toMatchObject({
      status: 'ok',
      frames: [],
    })
    expect((mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 2) as { reason?: string }).reason).not.toBe('ridesWith') // prettier-ignore
    expect(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1)).toMatchObject({ reason: 'ridesWith' })
  })

  // The fallback: the model builds, but the map reply's own compute throws (here: its sprite pointer read, after the
  // frames' own read succeeded), so the frames draw the map's sprites themselves (drawnByParent) and still say ridesWith.
  it("when the map reply's compute throws after the model builds, the frames still find the parent", () => {
    const { bytes, cache, pointer, snes } = served(0)
    pointer.mockReset()
    pointer.mockImplementationOnce(() => snes).mockImplementation(() => { throw new Error('planted: compute fails') }) // prettier-ignore
    expect(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1)).toMatchObject({
      status: 'ok',
      reason: 'ridesWith',
    })
    expect(pointer).toHaveBeenCalledTimes(2) // the frames' own read, then compute's, which threw
    // The map reply is still unavailable for these bytes (an unavailable reply is not kept), for the planted reason.
    expect(mapSprites(cache, bytes, 'x.sfc', 0x104)).toMatchObject({ status: 'unavailable' })
    expect(JSON.stringify(mapSprites(cache, bytes, 'x.sfc', 0x104))).toContain(
      'planted: compute fails',
    )
  })

  // Edits, undo and redo hand out new bytes (WorkingRom.applyOnTop / withoutTop copy them); a project switch brings
  // another ROM. Each step asks for the frames first (that call computes the map's reply for the new bytes itself), then
  // loads the map, then asks again (now answered from the kept reply).
  it('an edit, undo, redo or project switch never answers from the bytes before it', () => {
    const plain = served(0)
    const boxed = served(0x04) // the edit: bit 2 on the parent boxes it, so nothing claims the child
    const copy = (b: Uint8Array) => Uint8Array.from(b)
    const steps: [string, Uint8Array, string, boolean][] = [
      ['open', plain.bytes, 'x.sfc', true],
      ['edit', copy(boxed.bytes), 'x.sfc', false],
      ['undo', copy(plain.bytes), 'x.sfc', true],
      ['redo', copy(boxed.bytes), 'x.sfc', false],
      ['switch', copy(plain.bytes), 'y.sfc', true],
      ['switch back', copy(boxed.bytes), 'x.sfc', false],
    ]
    for (const [step, bytes, path, rides] of steps) {
      const first = mapSpriteFrames(plain.cache, bytes, path, 0x104, 1) as { reason?: string }
      expect(first.reason === 'ridesWith', `${step}, frames before the map is loaded`).toBe(rides)
      mapSprites(plain.cache, bytes, path, 0x104)
      const then = mapSpriteFrames(plain.cache, bytes, path, 0x104, 1) as { reason?: string }
      expect(then.reason === 'ridesWith', `${step}, map first`).toBe(rides)
    }
  })

  // A hand edit to meta/data-banks.json keeps the same bytes array (project-server.ts `located` calls useBanks), and
  // L1ModelCache.useBanks drops those bytes' models; the map's reply and its frames must follow, not answer from before.
  describe('a data-bank edit on the same bytes', () => {
    const banks = (bank: number): DataBanks => ({ objectCode: { bank } })
    /** A cache whose model depends on the banks: under bank $2D no sprite char is loaded, so the scanner draws nothing. */
    const banked = () => {
      const { bytes, inputs } = served(0)
      let builds = 0
      const cache = new L1ModelCache(rom => {
        builds++
        const moved = rom.rom.dataBanks?.objectCode?.bank === 0x2d
        return { ok: true, inputs: { ...inputs, ...(moved ? { vram: { sp1: [] } } : {}) } } as never
      })
      return { bytes, cache, builds: () => builds }
    }
    const drawnBy = (r: ReturnType<typeof mapSprites>) =>
      r.status === 'ok' ? r.sprites.find(s => s.index === 1)?.drawnBy : 'unavailable'
    const reason = (r: unknown) => (r as { reason?: string }).reason
    /** Bank $0D, the map loaded (its reply kept), then the hand edit to bank $2D on the same bytes. */
    const edited = () => {
      const { bytes, cache } = banked()
      cache.useBanks(bytes, banks(0x0d))
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBe(0)
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).toBe('ridesWith')
      cache.useBanks(bytes, banks(0x2d))
      return { bytes, cache }
    }

    it('the control: a cache that only saw bank $2D has no parent for sprite 1', () => {
      const { bytes, cache } = banked()
      cache.useBanks(bytes, banks(0x2d))
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBeUndefined()
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).not.toBe('ridesWith')
    })

    it("the map's reply follows the banks", () => {
      const { bytes, cache } = edited()
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBeUndefined()
    })

    it('the frames answer follows the banks', () => {
      const { bytes, cache } = edited()
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).not.toBe('ridesWith')
    })

    // A revert ($0D, $2D, $0D) gives the first answer back, from a reply computed afresh under the new banks object, not
    // the one kept from before the edit; the step in between already follows the edit.
    it('a revert to the first banks gives the first answer, recomputed', () => {
      const { bytes, cache } = edited()
      const before = cache.banksFor(bytes)
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBeUndefined()
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).not.toBe('ridesWith')
      const edit = mapSprites(cache, bytes, 'x.sfc', 0x104)
      cache.useBanks(bytes, banks(0x0d))
      expect(cache.banksFor(bytes)).not.toBe(before)
      const reverted = mapSprites(cache, bytes, 'x.sfc', 0x104)
      expect(reverted).not.toBe(edit)
      expect(drawnBy(reverted)).toBe(0)
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).toBe('ridesWith')
    })

    // A reply computed while no banks were set yet (banksFor undefined) is dropped when the first banks arrive.
    it('a reply computed before any banks, then the first banks arrive: the reply follows them', () => {
      const { bytes, cache } = banked()
      expect(cache.banksFor(bytes)).toBeUndefined()
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBe(0)
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).toBe('ridesWith')
      cache.useBanks(bytes, banks(0x2d))
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBeUndefined()
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).not.toBe('ridesWith')
    })

    // The planted defect: a reply cache blind to the banks (banksFor pinned to the first banks) answers from before
    // the edit, which is what the two cases above would see, so they can go red.
    it('planted: a reply cache that ignores the banks keeps the old answer', () => {
      const { bytes, cache } = banked()
      cache.useBanks(bytes, banks(0x0d))
      const first = cache.banksFor(bytes)
      vi.spyOn(cache, 'banksFor').mockReturnValue(first)
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBe(0)
      cache.useBanks(bytes, banks(0x2d))
      expect(drawnBy(mapSprites(cache, bytes, 'x.sfc', 0x104))).toBe(0)
      expect(reason(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1))).toBe('ridesWith')
    })

    it('unchanged banks keep the reply: nothing is recomputed', () => {
      const { bytes, cache, builds } = banked()
      cache.useBanks(bytes, banks(0x0d))
      const first = mapSprites(cache, bytes, 'x.sfc', 0x104)
      cache.useBanks(bytes, banks(0x0d))
      ran.length = 0
      expect(mapSprites(cache, bytes, 'x.sfc', 0x104)).toBe(first)
      expect(mapSpriteFrames(cache, bytes, 'x.sfc', 0x104, 1)).toMatchObject({
        reason: 'ridesWith',
      })
      expect(ran.filter(id => id !== QUIET)).toEqual([])
      expect(builds()).toBe(1)
    })
  })
})
