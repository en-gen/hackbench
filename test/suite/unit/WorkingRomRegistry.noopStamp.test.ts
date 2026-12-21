/**
 * #1441 (an edit that changes nothing adds no layer) and #1442 (our own write
 * leaves the stored stamp current; a re-read parses each layer file once and
 * compares redo copies against that same read).
 *
 * Every byte here is synthetic (syntheticRegistryRom, buildCart): CI has no ROM.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync } from 'fs'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { RomRegistry } from '../../../src/project/RomRegistry'
import { createProject } from '../../../src/project/Project'
import { WorkingRomRegistry } from '../../../src/project/WorkingRomRegistry'
import {
  LayerReads,
  dropRedoDuplicates,
  loadLayers,
  loadRedoLayers,
  opsStamp,
} from '../../../src/project/OpsStore'
import { appendLayer, pushRedoLayer } from '../support/opsFixtures'
import type { Layer } from '../../../src/project/WorkingRom'
import { WorkingRom } from '../../../src/project/WorkingRom'
import { FULL_WORD_MASK } from '../../../src/rom/PaletteOp'
import { loromToOffset } from '../../../src/rom/addressing'
import { buildCart } from '../support/syntheticGfxCart'
import { fakeRom, MARIO_RED_ADDR } from '../support/syntheticRegistryRom'

/** Every wrapped fs call is logged, so a test can say "nothing was written" or "read once". */
const fsLog = vi.hoisted(() => ({
  calls: [] as { call: string; target: string }[],
  /** Runs before each wrapped call: lets a test land an outside change at a chosen moment. */
  hook: null as null | ((call: string, target: string) => void),
}))
vi.mock('fs', async importOriginal => {
  const actual = await importOriginal<typeof import('fs')>()
  const wrapped: Record<string, unknown> = { ...actual }
  for (const name of [
    'writeFileSync',
    'unlinkSync',
    'rmSync',
    'renameSync',
    'openSync',
    'writeSync',
    'mkdirSync',
    'rmdirSync',
    'readFileSync',
    'readdirSync',
  ] as const) {
    const real = actual[name] as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      const target = String(args[0]).replace(/\\/g, '/')
      fsLog.calls.push({ call: name, target })
      fsLog.hook?.(name, target)
      return real(...args)
    }
  }
  return { ...wrapped, default: wrapped }
})

let tmp: string
let romRegistry: RomRegistry
let working: WorkingRomRegistry

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-noop-'))
  romRegistry = new RomRegistry(path.join(tmp, 'rom-registry.json'))
  working = new WorkingRomRegistry(romRegistry)
})
afterEach(() => {
  fsLog.hook = null
  fs.rmSync(tmp, { recursive: true, force: true })
})

function makeProject(): { manifestPath: string; dir: string } {
  const romPath = path.join(tmp, 'game.sfc')
  fs.writeFileSync(romPath, fakeRom())
  romRegistry.register(romPath)
  const p = createProject({ romPath, name: 'MyHack', directory: path.join(tmp, 'MyHack') })
  return { manifestPath: p.manifestPath, dir: dirOf(p.manifestPath) }
}

function dirOf(manifestPath: string): string {
  const r = working.get(manifestPath)
  if (r.status !== 'ok') throw new Error(`expected ok, got ${r.status}`)
  return r.project.directory
}

const setRed = (m: string, oldHex: string, newHex: string, mask?: number) =>
  working.setWord(m, { romAddr: MARIO_RED_ADDR, oldHex, newHex, mask })

/** Everything under `ops/`, with sizes: what "nothing moved on disk" compares. */
function opsTree(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full)
      else out.push(`${path.relative(dir, full).replace(/\\/g, '/')}:${fs.statSync(full).size}`)
    }
  }
  if (fs.existsSync(path.join(dir, 'ops'))) walk(path.join(dir, 'ops'))
  return out.sort()
}

const MUTATING = new Set([
  'writeFileSync',
  'unlinkSync',
  'rmSync',
  'renameSync',
  'writeSync',
  'mkdirSync',
  'rmdirSync',
])
const underOps = (c: { target: string }): boolean => /\/ops(\/|$)/.test(c.target)
const layerReads = (): string[] =>
  fsLog.calls
    .filter(c => c.call === 'readFileSync' && /\/ops\/(redo\/)?[^/]+\.json$/.test(c.target))
    .map(c => c.target)

describe('#1441 an edit that changes nothing', () => {
  it('returns unchanged: no layer, nothing written or moved, redo kept in memory and on disk', () => {
    const { manifestPath, dir } = makeProject()
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    working.undo(manifestPath) // one undone layer is waiting in ops/redo/
    const treeBefore = opsTree(dir)
    expect(treeBefore.some(f => f.startsWith('ops/redo'))).toBe(true)

    fsLog.calls.length = 0
    const r = setRed(manifestPath, '$391F', '$391F') // the value it already has
    const touched = fsLog.calls.filter(c => MUTATING.has(c.call) && underOps(c))

    expect(r.status).toBe('unchanged')
    expect(touched).toEqual([])
    expect(opsTree(dir)).toEqual(treeBefore)
    expect(working.editStack(manifestPath)).toMatchObject({ canUndo: false, canRedo: true })
    // The kept redo still applies.
    expect(working.redo(manifestPath).status).toBe('ok')
    const w = working.get(manifestPath)
    if (w.status !== 'ok') throw new Error('unreachable')
    const off = loromToOffset(MARIO_RED_ADDR, w.working.baseBytes().length, false) as number
    expect(w.working.bytes()[off] | (w.working.bytes()[off + 1] << 8)).toBe(0x1000)
  })

  it('compares after masking: a difference only in bit 15 is no change under the BGR555 mask', () => {
    const { manifestPath } = makeProject()
    expect(setRed(manifestPath, '$391F', '$B91F').status).toBe('unchanged')
    const r = working.get(manifestPath)
    if (r.status !== 'ok') throw new Error('unreachable')
    expect(r.working.stack).toHaveLength(0)
  })

  it('an edit that changes at least one byte still records its layer (full mask, bit 15 only)', () => {
    const { manifestPath, dir } = makeProject()
    expect(setRed(manifestPath, '$391F', '$B91F', FULL_WORD_MASK).status).toBe('ok')
    expect(loadLayers(dir)).toHaveLength(1)
  })

  it('an ordinary change still records one layer and ends the redo future', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    working.undo(manifestPath)
    expect(setRed(manifestPath, '$391F', '$2000').status).toBe('ok')
    expect(loadLayers(dir)).toHaveLength(1)
    expect(loadRedoLayers(dir)).toHaveLength(0)
  })

  it('a stale oldHex is still refused, even when new equals the old guess', () => {
    const { manifestPath } = makeProject()
    expect(setRed(manifestPath, '$0BAD', '$0BAD').status).toBe('stale')
  })

  describe('graphics', () => {
    function gfxProject(): string {
      const romPath = path.join(tmp, 'gfx.sfc')
      fs.writeFileSync(romPath, buildCart({ filler: 4096 }).rom.buffer)
      romRegistry.register(romPath)
      return createProject({ romPath, name: 'Gfx', directory: path.join(tmp, 'Gfx') }).manifestPath
    }
    const paint = (value: number) => [{ file: 2, tile: 0, pixels: [{ x: 0, y: 0, value }] }]

    it('saving the pixels already there is unchanged and keeps redo; a new value still saves', () => {
      const m = gfxProject()
      expect(working.setGfx(m, paint(1)).status).toBe('ok')
      working.undo(m)
      expect(working.setGfx(m, paint(1)).status).toBe('ok') // ends the redo future, as today
      working.setGfx(m, paint(2))
      working.undo(m) // redo: the 2
      const dir = dirOf(m)
      const treeBefore = opsTree(dir)

      fsLog.calls.length = 0
      const r = working.setGfx(m, paint(1)) // the value the stack below already shows
      expect(r.status).toBe('unchanged')
      expect(fsLog.calls.filter(c => MUTATING.has(c.call) && underOps(c))).toEqual([])
      expect(opsTree(dir)).toEqual(treeBefore)
      expect(working.editStack(m)).toMatchObject({ canRedo: true })
      expect(working.setGfx(m, paint(3)).status).toBe('ok')
    })
  })
})

describe('#1442 the stamp after our own write', () => {
  const redLayer = (id: string, oldHex: string, newHex: string): Layer => ({
    id,
    label: `pulled ${id}`,
    ops: [{ address: '$00B2CE', old: oldHex, new: newHex }],
  })
  const redWord = (m: string): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error('unreachable')
    const off = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }
  const spin = (ms: number): void => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // a ctime clock is coarse; the rewrite below must land on a later tick
    }
  }

  it('after an edit, undo and redo the next get re-reads no layer file', () => {
    const { manifestPath } = makeProject()
    for (const step of [
      () => setRed(manifestPath, '$391F', '$1000'),
      () => working.undo(manifestPath),
      () => working.redo(manifestPath),
    ]) {
      expect(step().status).toBe('ok')
      fsLog.calls.length = 0
      expect(working.get(manifestPath).status).toBe('ok')
      expect(layerReads()).toEqual([])
    }
  })

  it('the first read after a hand change still reads (the oracle can count)', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    appendLayer(dir, redLayer('pulled', '$1000', '$2000'))
    fsLog.calls.length = 0
    expect(redWord(manifestPath)).toBe(0x2000)
    expect(layerReads().length).toBeGreaterThan(0)
  })

  it('a layer pulled in while our own write finishes is picked up', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    working.undo(manifestPath) // a redo copy exists, so the edit below deletes an aside
    // The pull lands between our commit and the end of the write.
    const real = fs.rmSync
    let pulled = false
    vi.spyOn(fs, 'rmSync').mockImplementation(((...a: Parameters<typeof fs.rmSync>) => {
      if (!pulled && /redo\.dead\./.test(String(a[0]))) {
        pulled = true
        appendLayer(dir, redLayer('pulled', '$2000', '$3000'))
      }
      return real(...a)
    }) as typeof fs.rmSync)
    try {
      expect(setRed(manifestPath, '$391F', '$2000').status).toBe('ok')
    } finally {
      vi.restoreAllMocks()
    }
    expect(pulled).toBe(true)
    const r = working.get(manifestPath)
    if (r.status !== 'ok') throw new Error('unreachable')
    expect(r.working.stack.map(l => l.id).slice(1)).toEqual(['pulled'])
    expect(redWord(manifestPath)).toBe(0x3000)
  })

  // Same name, same size, mtime put back: only ctime says it was written, and
  // the stamp our own write took must not be deaf to that.
  it('a layer file replaced right after our own write is picked up', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    const file = path.join(dir, 'ops', '0000.json')
    // A whole-second mtime survives utimes exactly, so it can be put back below.
    // Undo then redo moves the file by rename (mtime kept), so the stamp the
    // redo takes is ours AND carries that mtime.
    const pinned = new Date('2026-01-01T00:00:00Z')
    fs.utimesSync(file, pinned, pinned)
    working.undo(manifestPath)
    expect(working.redo(manifestPath).status).toBe('ok')
    const keyBefore = opsStamp(dir).key
    working.get(manifestPath) // trusted: no reads

    spin(30)
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"new":"$1000"', '"new":"$7C00"'))
    fs.utimesSync(file, pinned, pinned)
    expect(opsStamp(dir).key).toBe(keyBefore) // only ctime moved: the key alone cannot see it
    expect(redWord(manifestPath)).toBe(0x7c00)
  })

  it('a layer added right after our own undo is picked up', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    working.undo(manifestPath)
    appendLayer(dir, redLayer('pulled', '$391F', '$2000'))
    expect(redWord(manifestPath)).toBe(0x2000)
  })

  describe('one parse per layer file', () => {
    it('a slow re-read reads each layer file once, applied and redo', () => {
      const { manifestPath, dir } = makeProject()
      setRed(manifestPath, '$391F', '$1000')
      setRed(manifestPath, '$1000', '$2000')
      working.undo(manifestPath) // redo: the $2000 layer
      appendLayer(dir, redLayer('pulled', '$1000', '$3000')) // forces the slow path

      const parse = vi.spyOn(JSON, 'parse')
      fsLog.calls.length = 0
      try {
        expect(working.get(manifestPath).status).toBe('ok')
      } finally {
        const layerParses = parse.mock.calls.filter(
          c => typeof c[0] === 'string' && /"label"/.test(c[0]),
        ).length
        parse.mockRestore()
        const reads = layerReads()
        expect(reads.length).toBeGreaterThan(0)
        expect(reads).toEqual([...new Set(reads)]) // none twice
        expect(layerParses).toBeLessThanOrEqual(reads.length)
      }
    })
  })
})

describe('#1442 the redo compare uses the read, not the disk now', () => {
  const layer = (id: string, to: string): Layer => ({
    id,
    label: id,
    ops: [{ address: '$00B2CE', old: '$391F', new: to }],
  })
  let dir: string
  beforeEach(() => {
    dir = path.join(tmp, 'store')
    fs.mkdirSync(dir)
  })

  it('a copy equal to what was read but not to the applied file now is kept, not deleted', () => {
    appendLayer(dir, layer('A', '$1000'))
    pushRedoLayer(dir, layer('B', '$2000')) // redo/0000.json is B; give it A's old content by id
    const old = fs.readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8')
    fs.writeFileSync(path.join(dir, 'ops', 'redo', '0000.json'), old)
    const reads = new LayerReads()
    loadLayers(dir, reads) // the replay's read: A holds $1000
    // A pull rewrites the applied A after that read: the copy is now the last one of the old content.
    fs.writeFileSync(path.join(dir, 'ops', '0000.json'), old.replace('$1000', '$5555'))
    expect([...dropRedoDuplicates(dir, new Set(['A']), reads)]).toEqual(['A'])
    const kept = fs.readdirSync(path.join(dir, 'ops')).filter(n => n.startsWith('redo.kept.'))
    expect(kept).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, 'ops', kept[0], '0000.json'), 'utf8')).toBe(old)
  })

  it('a copy equal to the read AND to the applied file now is still deleted as a duplicate', () => {
    appendLayer(dir, layer('A', '$1000'))
    pushRedoLayer(dir, layer('B', '$2000'))
    fs.writeFileSync(
      path.join(dir, 'ops', 'redo', '0000.json'),
      fs.readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8'),
    )
    expect([...dropRedoDuplicates(dir, new Set(['A']), new LayerReads())]).toEqual(['A'])
    expect(fs.existsSync(path.join(dir, 'ops', 'redo', '0000.json'))).toBe(false)
    expect(fs.readdirSync(path.join(dir, 'ops')).some(n => n.startsWith('redo.kept.'))).toBe(false)
  })

  // C3: a failure is as final as a success within one read, or sweep, load and
  // dedupe could each see a different file.
  it('a layer file that failed on the first read gives the same answer to every later step', () => {
    const file = path.join(dir, 'ops', '0000.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const reads = new LayerReads()
    expect(reads.object(file)).toBeUndefined() // the sweep's or the dedupe's look: not there yet
    fs.writeFileSync(file, JSON.stringify(layer('A', '$1000'))) // a pull lands it
    expect(() => loadLayers(dir, reads)).toThrow() // the load still sees the first read
    expect(reads.object(file)).toBeUndefined()
    expect(loadLayers(dir)).toHaveLength(1) // a NEW read sees the file as it is
  })

  it('and a copy equal only to the NEW disk content is kept, never deleted', () => {
    appendLayer(dir, layer('A', '$1000'))
    pushRedoLayer(dir, layer('B', '$2000'))
    const reads = new LayerReads()
    loadLayers(dir, reads)
    const rewritten = fs
      .readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8')
      .replace('$1000', '$5555')
    fs.writeFileSync(path.join(dir, 'ops', '0000.json'), rewritten)
    fs.writeFileSync(path.join(dir, 'ops', 'redo', '0000.json'), rewritten)
    expect([...dropRedoDuplicates(dir, new Set(['A']), reads)]).toEqual(['A'])
    const kept = fs.readdirSync(path.join(dir, 'ops')).filter(n => n.startsWith('redo.kept.'))
    expect(kept).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, 'ops', kept[0], '0000.json'), 'utf8')).toBe(rewritten)
  })
})

/** Review round: an outside change landing between an edit's own get() and its write. */
describe('#1442 a change between get() and our own write is never stamped as seen', () => {
  const spin = (ms: number): void => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // a ctime clock is coarse
    }
  }
  const hx = (n: number): string => '$' + n.toString(16).toUpperCase().padStart(4, '0')
  const wordAt = (m: string, addr: number): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error(r.status)
    const off = loromToOffset(addr, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }
  /** A second edit (another word) whose `append` first runs `outside`: after get() and wouldChange, before the write. */
  function editDuring(m: string, outside: () => void): void {
    const real = WorkingRom.prototype.append
    let ran = false
    const spy = vi.spyOn(WorkingRom.prototype, 'append').mockImplementation(function (
      this: WorkingRom,
      l: Layer,
    ) {
      if (!ran) {
        ran = true
        outside()
      }
      return real.call(this, l)
    })
    try {
      const cur = wordAt(m, MARIO_RED_ADDR + 2)
      const r = setWordAt(m, MARIO_RED_ADDR + 2, hx(cur), hx((cur ^ 1) & 0x7fff))
      expect(['ok', 'stale']).toContain(r)
    } finally {
      spy.mockRestore()
    }
    expect(ran).toBe(true)
  }
  const setWordAt = (m: string, addr: number, oldHex: string, newHex: string): string =>
    working.setWord(m, { romAddr: addr, oldHex, newHex }).status

  // A1: the stamp the write takes must not vouch for a file it never read.
  it('an mtime-preserving same-size rewrite in that gap is picked up', () => {
    const { manifestPath, dir } = makeProject()
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    const file = path.join(dir, 'ops', '0000.json')
    const pinned = new Date('2026-01-01T00:00:00Z')
    fs.utimesSync(file, pinned, pinned)
    spin(2500) // past the racy window, so the next get is trusted by age alone
    working.get(manifestPath)
    editDuring(manifestPath, () => {
      spin(30)
      fs.writeFileSync(
        file,
        fs.readFileSync(file, 'utf8').replace('"new":"$1000"', '"new":"$7C00"'),
      )
      fs.utimesSync(file, pinned, pinned)
    })
    spin(30)
    expect(wordAt(manifestPath, MARIO_RED_ADDR)).toBe(0x7c00)
  })

  // C1: a layer pulled in during that gap.
  it('a layer pulled in during that gap is picked up', () => {
    const { manifestPath, dir } = makeProject()
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    editDuring(manifestPath, () =>
      appendLayer(dir, {
        id: 'pulled',
        label: 'pulled',
        ops: [{ address: '$00B2CE', old: '$1000', new: '$3000' }],
      }),
    )
    expect(wordAt(manifestPath, MARIO_RED_ADDR)).toBe(0x3000)
  })
})

describe('#1442 more of our own writes keep the stamp', () => {
  const layerWord = (m: string): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error(r.status)
    const off = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }

  // C2: an edit that ends a redo future removes the redo files; the stamp must expect exactly that.
  it('an edit made while redo exists leaves the next get with nothing to read', () => {
    const { manifestPath } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    working.undo(manifestPath) // redo: one layer
    expect(setRed(manifestPath, '$391F', '$2000').status).toBe('ok') // ends it
    fsLog.calls.length = 0
    expect(layerWord(manifestPath)).toBe(0x2000)
    expect(layerReads()).toEqual([])
  })

  // D4: an undo moves one file; the file that appears in redo must be that file.
  it('a pull that swaps the file we moved into redo for another is picked up', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    const redoFile = path.join(dir, 'ops', 'redo', '0000.json')
    let armed = false
    let done = false
    fsLog.hook = (call, target) => {
      if (call === 'renameSync' && target.endsWith('/ops/0000.json')) armed = true
      else if (armed && !done && call === 'readdirSync') {
        done = true
        // Between our rename and the stamp: the moved file is replaced by a different layer.
        fs.rmSync(redoFile)
        fs.writeFileSync(
          redoFile,
          JSON.stringify({
            id: 'foreign',
            label: 'foreign redo layer',
            ops: [{ address: '$00B2CE', old: '$391F', new: '$7C00' }],
          }),
        )
      }
    }
    expect(working.undo(manifestPath).status).toBe('ok')
    fsLog.hook = null
    expect(done).toBe(true)
    expect(working.editStack(manifestPath)).toMatchObject({ redoLabel: 'foreign redo layer' })
  })
})

/** C5: the unchanged decision swept over masks and bit positions, not one case. */
describe('#1441 the unchanged decision, swept', () => {
  it('word edits: unchanged exactly when no differing bit survives the mask', () => {
    const { manifestPath } = makeProject()
    const current = 0x391f
    let cases = 0
    for (const mask of [undefined, FULL_WORD_MASK, 0x00ff, 0xff00]) {
      const effective = mask ?? 0x7fff
      for (let bit = 0; bit < 16; bit++) {
        const next = current ^ (1 << bit)
        const hex = '$' + next.toString(16).toUpperCase().padStart(4, '0')
        const r = setRed(manifestPath, '$391F', hex, mask)
        // The op writes `new & mask` over the whole word, so it is a no-op only when that IS the current word.
        const expectUnchanged = (next & effective) === current
        expect(r.status, `mask ${mask} bit ${bit}`).toBe(expectUnchanged ? 'unchanged' : 'ok')
        if (r.status === 'ok') expect(working.undo(manifestPath).status).toBe('ok')
        cases++
      }
    }
    expect(cases).toBe(64)
  })

  describe('graphics: several characters in one save', () => {
    function gfxProject(): string {
      const romPath = path.join(tmp, 'gfx.sfc')
      fs.writeFileSync(romPath, buildCart({ filler: 4096 }).rom.buffer)
      romRegistry.register(romPath)
      return createProject({ romPath, name: 'Gfx', directory: path.join(tmp, 'Gfx') }).manifestPath
    }
    const px = (tile: number, value: number) => ({
      file: 2,
      tile,
      pixels: [{ x: 0, y: 0, value }],
    })

    it('one changed character among unchanged ones is a change; all unchanged is not', () => {
      const m = gfxProject()
      expect(working.setGfx(m, [px(0, 1), px(1, 1)]).status).toBe('ok')
      const rows: [string, ReturnType<typeof px>[], string][] = [
        ['both as they are', [px(0, 1), px(1, 1)], 'unchanged'],
        ['first as it is, second new', [px(0, 1), px(1, 2)], 'ok'],
        ['first new, second as it was', [px(0, 3), px(1, 2)], 'ok'],
        ['both as they now are', [px(0, 3), px(1, 2)], 'unchanged'],
      ]
      for (const [name, chars, want] of rows) {
        expect(working.setGfx(m, chars).status, name).toBe(want)
      }
      expect(rows.length).toBe(4)
    })
  })
})

/** C4: what the servers answer. Needs the Theia workspace (they import inversify), as Map16WriteGate does. */
const theiaInstalled = existsSync(
  path.resolve(__dirname, '../../../theia/node_modules/@theia/core/package.json'),
)
describe.skipIf(!theiaInstalled)('#1441 the servers on an unchanged edit', () => {
  it('palette setColor with the color it has replies as the palettes stand and writes nothing', async () => {
    const { PaletteServiceImpl } = await import('../../../theia/extension/src/node/palette-server')
    const { manifestPath, dir } = makeProject()
    const svc = Object.assign(new PaletteServiceImpl(), { workingRoms: working })
    const loaded = await svc.loadPalettes(manifestPath)
    expect(loaded.status).not.toBe('stale')
    fsLog.calls.length = 0
    const r = await svc.setColor(manifestPath, MARIO_RED_ADDR, '$391F', '$391F')
    expect(r).toEqual(loaded)
    expect(fsLog.calls.filter(c => MUTATING.has(c.call) && underOps(c))).toEqual([])
    expect(opsTree(dir)).toEqual([])
    await svc.setColor(manifestPath, MARIO_RED_ADDR, '$391F', '$1000')
    expect(opsTree(dir)).toHaveLength(1)
  })

  it('gfx saveGfx of pixels the ROM already shows answers unchanged, and adds no layer', async () => {
    const { GfxServiceImpl } = await import('../../../theia/extension/src/node/gfx-server')
    const romPath = path.join(tmp, 'gfx.sfc')
    fs.writeFileSync(romPath, buildCart({ filler: 4096 }).rom.buffer)
    romRegistry.register(romPath)
    const m = createProject({ romPath, name: 'Gfx', directory: path.join(tmp, 'Gfx') }).manifestPath
    const svc = Object.assign(new GfxServiceImpl(), { workingRoms: working })
    const chars = [{ file: 2, tile: 0, pixels: [{ x: 0, y: 0, value: 1 }] }]
    expect((await svc.saveGfx(m, chars)).status).toBe('ok')
    expect(await svc.saveGfx(m, chars)).toEqual({ status: 'unchanged' })
    expect(opsTree(dirOf(m))).toHaveLength(1)
  })
})

/** CodeRabbit: another process rewrites the file we just committed, before our stamp. */
describe('#1442 a rewrite between our commit and our stamp is picked up', () => {
  const word = (m: string): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error(r.status)
    const off = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }
  /** Runs `rewrite` once, at the first read or listing after a `.tmp` is renamed into place. */
  const afterCommit = (rewrite: () => void, renamed = /\.tmp$/): void => {
    let armed = false
    let done = false
    fsLog.hook = (call, target) => {
      if (call === 'renameSync' && renamed.test(target)) armed = true
      else if (armed && !done && (call === 'readFileSync' || call === 'readdirSync')) {
        done = true
        rewrite()
      }
    }
  }

  it.each([
    ['same size', (t: string) => t.replace('"new":"$1000"', '"new":"$7C00"')],
    ['different size', (t: string) => t.replace('"new":"$1000"', '"new":"$7C00" ') + '\n\n'],
  ])('an edit whose file is rewritten (%s) is read again by the next get', (_name, change) => {
    const { manifestPath, dir } = makeProject()
    const file = path.join(dir, 'ops', '0000.json')
    afterCommit(() => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8'))))
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    fsLog.hook = null
    expect(word(manifestPath)).toBe(0x7c00)
  })

  // Size and mtime put back, so the moved file looks like ours to the stat check: only its bytes differ.
  it('an undo whose moved file is rewritten, mtime restored, is read again by the next get', () => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    const pinned = new Date('2026-01-01T00:00:00Z')
    fs.utimesSync(path.join(dir, 'ops', '0000.json'), pinned, pinned)
    const end = Date.now() + 2500 // past the racy window, so the stamp before the undo is trusted
    while (Date.now() < end) {
      // wait
    }
    working.get(manifestPath)
    const file = path.join(dir, 'ops', 'redo', '0000.json')
    afterCommit(
      () => {
        fs.writeFileSync(
          file,
          fs.readFileSync(file, 'utf8').replace('"new":"$1000"', '"new":"$7C00"'),
        )
        fs.utimesSync(file, pinned, pinned)
      },
      /\/ops\/0000\.json$/, // an undo renames the applied file; there is no temp
    )
    expect(working.undo(manifestPath).status).toBe('ok')
    fsLog.hook = null
    working.redo(manifestPath) // the redo applies what is on disk now
    expect(word(manifestPath)).toBe(0x7c00)
  })
})

/** CodeRabbit follow-up: a rewrite landing right AFTER the byte check must not be recorded as ours. */
describe('#1442 a rewrite right after the content check is picked up', () => {
  const spinMs = (ms: number): void => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // wait
    }
  }
  const word = (m: string): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error(r.status)
    const off = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }
  const SAME = (t: string): string => t.replace('"new":"$1000"', '"new":"$7C00"')
  const BIGGER = (t: string): string => t.replace('"new":"$1000"', '"new":"$7C00" ') + '\n\n'
  const pinned = new Date('2026-01-01T00:00:00Z')

  /**
   * Rewrites `file` on the first wrapped fs call after the read that checks
   * it (the byte check), or, when our code makes no further call, as soon as
   * the operation returns: both are "right after the check". The mtime is
   * put back so only ctime shows it.
   */
  function rewriteAfterCheck(
    file: string,
    change: (t: string) => string,
    renamed: RegExp,
  ): { finish: () => void } {
    let armed = false
    let checked = false
    let done = false
    const rewrite = (): void => {
      done = true
      fsLog.hook = null
      spinMs(30) // a ctime clock is coarse: land on a later tick
      fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')))
      fs.utimesSync(file, pinned, pinned)
    }
    fsLog.hook = (call, target) => {
      if (done) return
      if (call === 'renameSync' && renamed.test(target)) armed = true
      else if (armed && checked) rewrite()
      else if (armed && call === 'readFileSync' && target === file.replace(/\\/g, '/'))
        checked = true
    }
    return {
      finish: () => {
        if (!done) rewrite()
        fsLog.hook = null
      },
    }
  }

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])('edit, file rewritten (%s)', (_n, change) => {
    const { manifestPath, dir } = makeProject()
    const file = path.join(dir, 'ops', '0000.json')
    const probe = rewriteAfterCheck(file, change, /\.tmp$/)
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    probe.finish()
    expect(word(manifestPath)).toBe(0x7c00)
  })

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])('undo, moved file rewritten (%s)', (_n, change) => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    fs.utimesSync(path.join(dir, 'ops', '0000.json'), pinned, pinned)
    spinMs(2500) // past the racy window: the stamp before the undo is trusted
    working.get(manifestPath)
    const probe = rewriteAfterCheck(
      path.join(dir, 'ops', 'redo', '0000.json'),
      change,
      /\/ops\/0000\.json$/,
    )
    expect(working.undo(manifestPath).status).toBe('ok')
    probe.finish()
    working.redo(manifestPath) // applies what is on disk now
    expect(word(manifestPath)).toBe(0x7c00)
  })

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])('redo, moved file rewritten (%s)', (_n, change) => {
    const { manifestPath, dir } = makeProject()
    setRed(manifestPath, '$391F', '$1000')
    working.undo(manifestPath)
    fs.utimesSync(path.join(dir, 'ops', 'redo', '0000.json'), pinned, pinned)
    spinMs(2500)
    working.get(manifestPath)
    const probe = rewriteAfterCheck(
      path.join(dir, 'ops', '0000.json'),
      change,
      /\/ops\/redo\/0000\.json$/,
    )
    expect(working.redo(manifestPath).status).toBe('ok')
    probe.finish()
    expect(word(manifestPath)).toBe(0x7c00)
  })
})

/** CodeRabbit 3: our own stamp must not vouch for an applied layer we did not write. */
describe('#1442 an outside rewrite of a layer we did not write, during our write, is picked up', () => {
  const spinMs = (ms: number): void => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      // wait
    }
  }
  const pinned = new Date('2026-01-01T00:00:00Z')
  const SAME = (t: string): string => t.replace('"new":"$1000"', '"new":"$7C00"')
  const BIGGER = (t: string): string => t.replace('"new":"$1000"', '"new":"$7C00" ') + '\n\n'
  const SECOND = MARIO_RED_ADDR + 2
  const hex = (n: number): string => '$' + n.toString(16).toUpperCase().padStart(4, '0')
  const wordAt = (m: string, addr: number): number => {
    const r = working.get(m)
    if (r.status !== 'ok') throw new Error(r.status)
    const off = loromToOffset(addr, r.working.baseBytes().length, false) as number
    return r.working.bytes()[off] | (r.working.bytes()[off + 1] << 8)
  }
  const editSecond = (m: string): string => {
    const cur = wordAt(m, SECOND)
    return working.setWord(m, { romAddr: SECOND, oldHex: hex(cur), newHex: hex(cur ^ 1) }).status
  }
  /** Two applied layers, the first pinned old enough that a stamp over it is trusted by age. */
  function twoLayers(): { manifestPath: string; first: string } {
    const { manifestPath, dir } = makeProject()
    expect(setRed(manifestPath, '$391F', '$1000').status).toBe('ok')
    expect(editSecond(manifestPath)).toBe('ok')
    const first = path.join(dir, 'ops', '0000.json')
    fs.utimesSync(first, pinned, pinned)
    spinMs(2500)
    working.get(manifestPath)
    return { manifestPath, first }
  }
  /** Rewrites `file` (mtime restored) just before the first rename matching `when`. */
  function rewriteAt(file: string, change: (t: string) => string, when: RegExp): void {
    let done = false
    fsLog.hook = (call, target) => {
      if (done || call !== 'renameSync' || !when.test(target)) return
      done = true
      fsLog.hook = null
      spinMs(30)
      fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')))
      fs.utimesSync(file, pinned, pinned)
    }
  }
  const word = (m: string): number => wordAt(m, MARIO_RED_ADDR)

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])('edit, first layer rewritten (%s)', (_n, change) => {
    const { manifestPath, first } = twoLayers()
    rewriteAt(first, change, /\.tmp$/) // the commit is about to land
    expect(editSecond(manifestPath)).toBe('ok')
    fsLog.hook = null
    expect(word(manifestPath)).toBe(0x7c00)
  })

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])('undo, first layer rewritten (%s)', (_n, change) => {
    const { manifestPath, first } = twoLayers()
    rewriteAt(first, change, /\/ops\/0001\.json$/) // the move of the top layer
    expect(working.undo(manifestPath).status).toBe('ok')
    fsLog.hook = null
    expect(word(manifestPath)).toBe(0x7c00)
  })

  it.each([
    ['same size', SAME],
    ['different size', BIGGER],
  ])(
    'redo, first layer rewritten (%s)',
    (_n, change) => {
      const { manifestPath, first } = twoLayers()
      expect(working.undo(manifestPath).status).toBe('ok')
      // The undo's own stamp is of ours; wait it out so the redo's before-stamp is trusted by age as well.
      spinMs(2500)
      working.get(manifestPath)
      rewriteAt(first, change, /\/ops\/redo\/0000\.json$/)
      expect(working.redo(manifestPath).status).toBe('ok')
      fsLog.hook = null
      expect(word(manifestPath)).toBe(0x7c00)
    },
    15000,
  )
})
