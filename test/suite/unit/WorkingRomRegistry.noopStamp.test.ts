/**
 * #1441 (an edit that changes nothing adds no layer) and #1442 (our own write
 * leaves the stored stamp current; a re-read parses each layer file once and
 * compares redo copies against that same read).
 *
 * Every byte here is synthetic (syntheticRegistryRom, buildCart): CI has no ROM.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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
import { FULL_WORD_MASK } from '../../../src/rom/PaletteOp'
import { loromToOffset } from '../../../src/rom/addressing'
import { buildCart } from '../support/syntheticGfxCart'
import { fakeRom, MARIO_RED_ADDR } from '../support/syntheticRegistryRom'

/** Every wrapped fs call is logged, so a test can say "nothing was written" or "read once". */
const fsLog = vi.hoisted(() => ({ calls: [] as { call: string; target: string }[] }))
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
  ] as const) {
    const real = actual[name] as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      fsLog.calls.push({ call: name, target: String(args[0]).replace(/\\/g, '/') })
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
    it('a slow re-read reads each layer file once, applied and redo, duplicates included', () => {
      const { manifestPath, dir } = makeProject()
      setRed(manifestPath, '$391F', '$1000')
      setRed(manifestPath, '$1000', '$2000')
      working.undo(manifestPath) // redo: the $2000 layer
      const redoFile = fs.readdirSync(path.join(dir, 'ops', 'redo'))[0]
      // A pulled stray: a copy of an APPLIED layer in the redo area, to force the compare.
      const applied = fs.readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8')
      fs.writeFileSync(path.join(dir, 'ops', 'redo', '0009.json'), applied)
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
      expect(redoFile).toBeDefined()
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

  it('an applied file rewritten after the read cannot make an old-content copy look different', () => {
    appendLayer(dir, layer('A', '$1000'))
    pushRedoLayer(dir, layer('B', '$2000')) // redo/0000.json is B; give it A's old content by id
    fs.writeFileSync(
      path.join(dir, 'ops', 'redo', '0000.json'),
      fs.readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8'),
    )
    const reads = new LayerReads()
    loadLayers(dir, reads) // the replay's read: A holds $1000
    // A pull rewrites the applied A after that read.
    fs.writeFileSync(
      path.join(dir, 'ops', '0000.json'),
      fs.readFileSync(path.join(dir, 'ops', '0000.json'), 'utf8').replace('$1000', '$5555'),
    )
    expect([...dropRedoDuplicates(dir, new Set(['A']), reads)]).toEqual(['A'])
    // Equal to what was READ: deleted as a proven duplicate, not moved aside.
    expect(fs.existsSync(path.join(dir, 'ops', 'redo', '0000.json'))).toBe(false)
    expect(fs.readdirSync(path.join(dir, 'ops')).some(n => n.startsWith('redo.kept.'))).toBe(false)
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
