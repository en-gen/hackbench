/**
 * WorkingRomRegistry: one WorkingRom per open project, shared by every
 * backend service. See docs/glossary.md, "Working copy".
 *
 * `setWord` always records one committed `edit` layer, validated against
 * the value currently at that address.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { RomRegistry } from '../../../src/project/RomRegistry'
import { createProject, RomIdentity } from '../../../src/project/Project'
import {
  WorkingRomEntry,
  WorkingRomRegistry,
  romFileOf,
  smwRomOf,
} from '../../../src/project/WorkingRomRegistry'
import {
  commitLayer,
  moveLayerToRedo,
  setRedoAside,
  stageLayer,
  loadLayers,
  loadRedoLayers,
  opsStamp,
} from '../../../src/project/OpsStore'
import { appendLayer, pushRedoLayer } from '../support/opsFixtures'
import { GfxLayer, Layer, WorkingRom } from '../../../src/project/WorkingRom'
import { loromToOffset } from '../../../src/rom/addressing'
import { GfxTable } from '../../../src/rom/GfxTable'
import type { GfxCharEdit } from '../../../src/rom/GfxLayer'
import { RomFile } from '../../../src/rom/RomFile'
import { buildCart } from '../support/syntheticGfxCart'
import { fakeRom, MARIO_RED_ADDR } from '../support/syntheticRegistryRom'
import { slow } from '../support/loadTimeout'

/**
 * Fault injection for the write paths: `fsFault.hook`, when set, runs before
 * each wrapped call and may throw (a failed write) or act (a pull landing
 * mid-operation). Portable, unlike provoking real I/O errors, and CI is Linux.
 */
const fsFault = vi.hoisted(() => ({
  hook: null as null | ((call: string, target: string) => void | { value: unknown }),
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
    'readdirSync',
    'existsSync',
  ] as const) {
    const real = actual[name] as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      const out = fsFault.hook?.(name, String(args[0]))
      if (out && 'value' in out) return out.value
      return real(...args)
    }
  }
  return { ...wrapped, default: wrapped }
})

let tmp: string
let romRegistry: RomRegistry
let working: WorkingRomRegistry

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-wrreg-'))
  romRegistry = new RomRegistry(path.join(tmp, 'rom-registry.json'))
  working = new WorkingRomRegistry(romRegistry)
})
afterEach(() => {
  fsFault.hook = null
  vi.useRealTimers()
  fs.rmSync(tmp, { recursive: true, force: true })
})

function makeProject(): { manifestPath: string } {
  const romPath = path.join(tmp, 'game.sfc')
  fs.writeFileSync(romPath, fakeRom())
  romRegistry.register(romPath)
  const p = createProject({ romPath, name: 'MyHack', directory: path.join(tmp, 'MyHack') })
  return { manifestPath: p.manifestPath }
}

describe('WorkingRomRegistry', () => {
  it('rom-not-located when the cartridge was never registered', () => {
    const romPath = path.join(tmp, 'unregistered.sfc')
    fs.writeFileSync(romPath, fakeRom())
    const p = createProject({ romPath, name: 'Ghost', directory: path.join(tmp, 'Ghost') })
    // A fresh registry instance that never saw this ROM registered.
    const isolated = new WorkingRomRegistry(new RomRegistry(path.join(tmp, 'other-registry.json')))
    const r = isolated.get(p.manifestPath)
    expect(r.status).toBe('rom-not-located')
  })

  it('records the data banks from the BASE ROM on build; a hand edit wins on the next build (#755)', () => {
    const { manifestPath } = makeProject()
    const file = path.join(path.dirname(manifestPath), 'meta', 'data-banks.json')
    const first = working.get(manifestPath)
    if (first.status !== 'ok') throw new Error('not ok')
    expect(first.dataBanks.objectCode).toHaveProperty('notFound') // the fake cart has no loader
    const config = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(config.rom).toBe(first.project.baseRom.sha256)

    config.banks.objectCode = '$8D'
    fs.writeFileSync(file, JSON.stringify(config))
    const again = new WorkingRomRegistry(romRegistry).get(manifestPath)
    expect(again.status === 'ok' && again.dataBanks.objectCode).toEqual({ bank: 0x8d })
  })

  it('a hand edit is seen by the SAME registry on its next get, with no rebuild (#755)', () => {
    const { manifestPath } = makeProject()
    const file = path.join(path.dirname(manifestPath), 'meta', 'data-banks.json')
    const first = working.get(manifestPath)
    if (first.status !== 'ok') throw new Error('not ok')
    const config = JSON.parse(fs.readFileSync(file, 'utf8'))
    config.banks.objectCode = '$2D'
    fs.writeFileSync(file, JSON.stringify(config))
    const again = working.get(manifestPath)
    expect(again.status === 'ok' && again.working).toBe(first.working) // served from the cache
    expect(again.status === 'ok' && again.dataBanks.objectCode).toEqual({ bank: 0x2d })
  })

  it('a project folder that refuses the write still gets the detection, not a config refusal (#755)', () => {
    const { manifestPath } = makeProject()
    fsFault.hook = (call, target) => {
      // Writes only: a read-only folder still reads, and the existence probes must not trip.
      if (call === 'existsSync' || call === 'readdirSync') return
      if (target.includes('data-banks')) throw new Error('EACCES: read-only')
    }
    const r = working.get(manifestPath)
    const why = r.status === 'ok' && (r.dataBanks.objectCode as { notFound?: string }).notFound
    expect(why).toMatch(/loader/)
    expect(why).not.toMatch(/data-banks\.json/)
    expect(fs.existsSync(path.join(path.dirname(manifestPath), 'meta', 'data-banks.json'))).toBe(false) // prettier-ignore
  })

  it('setWord records one persisted edit layer and updates bytes()', () => {
    const { manifestPath } = makeProject()
    const r1 = working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$391F',
      newHex: '$03E0',
    })
    expect(r1.status).toBe('ok')
    if (r1.status !== 'ok') throw new Error('unreachable')

    const offset = loromToOffset(MARIO_RED_ADDR, r1.working.baseBytes().length, false) as number
    const bytes = r1.working.bytes()
    expect(bytes[offset] | (bytes[offset + 1] << 8)).toBe(0x03e0)

    const persisted = loadLayers(r1.project.directory)
    expect(persisted).toHaveLength(1)
    const first = persisted[0]
    expect('ops' in first ? first.ops[0] : undefined).toEqual({
      address: '$00B2CE',
      old: '$391F',
      new: '$03E0',
    })
  })

  it('each call against the newly-committed value records its own layer, in order', () => {
    const { manifestPath } = makeProject()
    working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
    const r2 = working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$1000', // the value the FIRST call just committed, not the original
      newHex: '$2000',
    })
    expect(r2.status).toBe('ok')
    if (r2.status !== 'ok') throw new Error('unreachable')

    expect(r2.working.stack).toHaveLength(2)
    expect(loadLayers(r2.project.directory)).toHaveLength(2)

    const offset = loromToOffset(MARIO_RED_ADDR, r2.working.baseBytes().length, false) as number
    const bytes = r2.working.bytes()
    expect(bytes[offset] | (bytes[offset + 1] << 8)).toBe(0x2000)
  })

  it('setWord refuses a stale oldHex instead of silently overwriting', () => {
    const { manifestPath } = makeProject()
    working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$391F',
      newHex: '$03E0',
    })
    const stale = working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$391F', // no longer true: the first edit already changed it
      newHex: '$7C00',
    })
    expect(stale.status).toBe('stale')
    // The rejected edit never persisted a second layer.
    const r = working.get(manifestPath)
    if (r.status !== 'ok') throw new Error('unreachable')
    expect(loadLayers(r.project.directory)).toHaveLength(1)
  })

  it('the same manifest path returns the same in-memory WorkingRom across calls', () => {
    const { manifestPath } = makeProject()
    const a = working.get(manifestPath)
    const b = working.get(manifestPath)
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('unreachable')
    expect(a.working).toBe(b.working)
  })

  // The cache is keyed by path; a `git pull` can repoint the manifest under it.
  describe('the cached copy follows the manifest base ROM identity', () => {
    function rewriteBaseRom(manifestPath: string, baseRom: Partial<RomIdentity>): void {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      manifest.baseRom = { ...manifest.baseRom, ...baseRom }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest))
    }

    it('reports rom-not-located once the manifest names a ROM not on this machine', () => {
      const { manifestPath } = makeProject()
      expect(working.get(manifestPath).status).toBe('ok')
      rewriteBaseRom(manifestPath, { sha256: 'f'.repeat(64), title: 'SOMEONE ELSES ROM' })
      const r = working.get(manifestPath)
      expect(r.status).toBe('rom-not-located')
      if (r.status !== 'rom-not-located') throw new Error('unreachable')
      expect(r.baseRom.title).toBe('SOMEONE ELSES ROM')
    })

    it('loads the newly named ROM when it is registered, not the cached one', () => {
      const { manifestPath } = makeProject()
      const before = working.get(manifestPath)
      if (before.status !== 'ok') throw new Error('unreachable')

      const other = fakeRom()
      other[0] ^= 0xff
      const otherPath = path.join(tmp, 'other.sfc')
      fs.writeFileSync(otherPath, other)
      const otherIdentity = romRegistry.register(otherPath)
      rewriteBaseRom(manifestPath, { sha256: otherIdentity.sha256 })

      const after = working.get(manifestPath)
      if (after.status !== 'ok') throw new Error('unreachable')
      expect(after.working).not.toBe(before.working)
      expect(after.romPath).toBe(otherPath)
      expect(after.working.bytes()[0]).toBe(other[0])
    })

    it('reports unreadable while the manifest is gone, and the same copy once it is back', () => {
      const { manifestPath } = makeProject()
      const a = working.get(manifestPath)
      const saved = fs.readFileSync(manifestPath)
      fs.rmSync(manifestPath)
      expect(working.get(manifestPath).status).toBe('unreadable')
      fs.writeFileSync(manifestPath, saved)
      const b = working.get(manifestPath)
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('unreachable')
      expect(b.working).toBe(a.working)
    })

    it('keeps the in-memory copy, edits included, when only the title changes', () => {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$03E0' })
      const a = working.get(manifestPath)
      rewriteBaseRom(manifestPath, { title: 'RETITLED' })
      const b = working.get(manifestPath)
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('unreachable')
      expect(b.working).toBe(a.working)
      expect(b.working.stack).toHaveLength(1)
      expect(b.project.baseRom.title).toBe('RETITLED')
    })
  })

  // A `git pull` can add, remove or rewrite ops/ files under the same base ROM.
  describe('the cached copy follows the ops/ directory on disk', () => {
    const redLayer = (id: string, oldHex: string, newHex: string): Layer => ({
      id,
      label: `pulled ${id}`,
      ops: [{ address: '$00B2CE', old: oldHex, new: newHex }],
    })

    const redWord = (w: WorkingRom): number => {
      const offset = loromToOffset(MARIO_RED_ADDR, w.baseBytes().length, false) as number
      const bytes = w.bytes()
      return bytes[offset] | (bytes[offset + 1] << 8)
    }

    function opened(manifestPath: string): { w: WorkingRom; dir: string } {
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error(`expected ok, got ${r.status}`)
      return { w: r.working, dir: r.project.directory }
    }

    /** A project on a synthetic ROM with a GFX arena. */
    function gfxProject(): { manifestPath: string; dir: string } {
      const romPath = path.join(tmp, 'gfx.sfc')
      fs.writeFileSync(romPath, buildCart({ filler: 4096 }).rom.buffer)
      romRegistry.register(romPath)
      const dirPath = path.join(tmp, 'Gfx')
      const { manifestPath } = createProject({ romPath, name: 'Gfx', directory: dirPath })
      return { manifestPath, dir: opened(manifestPath).dir }
    }
    const gfxLayer = (id: string, value: number): GfxLayer => ({
      id,
      label: id,
      kind: 'gfx',
      chars: [{ file: 2, tile: 0, pixels: [{ x: 0, y: 0, value }] }],
    })
    const gfxPixel = (manifestPath: string, tile: number): number | undefined => {
      const bytes = Buffer.from(opened(manifestPath).w.bytes())
      return GfxTable.load(new RomFile('w.sfc', bytes)).tile(2, tile)?.[0]
    }

    it('picks up a layer file added on disk', () => {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const { dir } = opened(manifestPath)

      appendLayer(dir, redLayer('pulled', '$1000', '$2000'))

      const { w } = opened(manifestPath)
      expect(w.stack.map(l => l.id).slice(1)).toEqual(['pulled'])
      expect(redWord(w)).toBe(0x2000)
    })

    // Same file name, same layer id and label: only the ops moved.
    it('picks up a layer file rewritten in place', () => {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const { w: before, dir } = opened(manifestPath)
      const { id, label } = before.stack[0]

      fs.rmSync(path.join(dir, 'ops'), { recursive: true })
      appendLayer(dir, { id, label, ops: [{ address: '$00B2CE', old: '$391F', new: '$7C00' }] })

      const { w } = opened(manifestPath)
      expect(w.stack.map(l => l.id)).toEqual([id])
      expect(redWord(w)).toBe(0x7c00)
    })

    it('picks up a layer file added to the redo area on disk', () => {
      const { manifestPath } = makeProject()
      const { dir } = opened(manifestPath)

      pushRedoLayer(dir, redLayer('pulled', '$391F', '$2000'))

      expect(working.editStack(manifestPath)).toMatchObject({
        status: 'ok',
        canRedo: true,
        redoLabel: 'pulled pulled',
      })
    })

    it('undo after an external change does not delete a file the working copy never applied', () => {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const { w: before, dir } = opened(manifestPath)
      const mine = before.stack[0].id

      appendLayer(dir, redLayer('pulled', '$1000', '$2000'))

      // Undo takes the pulled layer, which is now the top in memory AND on
      // disk; the edit this copy made stays applied in both.
      expect(working.undo(manifestPath)).toMatchObject({ status: 'ok', redoLabel: 'pulled pulled' })
      const { w } = opened(manifestPath)
      expect(loadLayers(dir).map(l => l.id)).toEqual([mine])
      expect(w.stack.map(l => l.id)).toEqual([mine])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual(['pulled'])
      expect(redWord(w)).toBe(0x1000)
    })

    // A pulled stack that does not apply to this ROM refuses edits rather
    // than letting them land on a copy that disagrees with disk.
    it('reports unreadable, and refuses edits, when the pulled layers do not apply', () => {
      const { manifestPath } = makeProject()
      const { dir } = opened(manifestPath)

      appendLayer(dir, redLayer('foreign', '$0BAD', '$2000'))

      expect(working.get(manifestPath).status).toBe('unreadable')
      const r = working.setWord(manifestPath, {
        romAddr: MARIO_RED_ADDR,
        oldHex: '$391F',
        newHex: '$1000',
      })
      expect(r.status).toBe('unreadable')
      expect(loadLayers(dir).map(l => l.id)).toEqual(['foreign'])
    })

    // Same name, same size, mtime put back: only ctime says it was written.
    it('picks up a same-size rewrite whose mtime was preserved', () => {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const file = path.join(opened(manifestPath).dir, 'ops', '0000.json')
      // A whole-second mtime survives the round trip through utimes exactly.
      const pinned = new Date('2026-01-01T00:00:00Z')
      fs.utimesSync(file, pinned, pinned)
      opened(manifestPath)

      const text = fs.readFileSync(file, 'utf8')
      fs.writeFileSync(file, text.replace('"new":"$1000"', '"new":"$7C00"'))
      fs.utimesSync(file, pinned, pinned)

      expect(redWord(opened(manifestPath).w)).toBe(0x7c00)
    })

    // A gfx layer has no `ops`, so a comparison keyed on them would call two
    // different characters the same layer and keep the stale copy.
    it.each([
      ['a pixel value', '"value":1', '"value":2', 0, 2],
      ['the character number', '"tile": 0', '"tile": 1', 1, 1],
    ])('picks up a same-size gfx layer rewrite of %s whose mtime was preserved', (...c) => {
      const [, from, to, tile, value] = c
      const { manifestPath, dir } = gfxProject()
      appendLayer(dir, gfxLayer('g', 1))
      expect(gfxPixel(manifestPath, 0)).toBe(1)
      expect(gfxPixel(manifestPath, tile)).not.toBe(value) // the rewrite is visible

      const file = path.join(dir, 'ops', '0000.json')
      const pinned = new Date('2026-01-01T00:00:00Z')
      fs.utimesSync(file, pinned, pinned)
      opened(manifestPath)
      const text = fs.readFileSync(file, 'utf8')
      fs.writeFileSync(file, text.replace(from, to))
      fs.utimesSync(file, pinned, pinned)

      expect(gfxPixel(manifestPath, tile)).toBe(value)
    })

    describe('setGfx', () => {
      const px = (value: number): GfxCharEdit['pixels'] => [{ x: 0, y: 0, value }]

      it('appends ONE layer for several characters, to the stack and to disk, and ends redo', () => {
        const { manifestPath, dir } = gfxProject()
        const r = working.setGfx(manifestPath, [
          { file: 2, tile: 0, pixels: px(5) },
          { file: 2, tile: 1, pixels: px(6) },
        ])
        expect(r.status).toBe('ok')
        expect(gfxPixel(manifestPath, 0)).toBe(5)
        expect(gfxPixel(manifestPath, 1)).toBe(6)
        expect(opened(manifestPath).w.stack).toHaveLength(1)
        expect(loadLayers(dir)).toHaveLength(1)
        working.undo(manifestPath)
        expect(gfxPixel(manifestPath, 0)).not.toBe(5)
        expect(gfxPixel(manifestPath, 1)).not.toBe(6)
        working.redo(manifestPath)
        expect(gfxPixel(manifestPath, 1)).toBe(6)
      })

      it('refuses a character the file lacks, and leaves stack and disk alone', () => {
        const { manifestPath, dir } = gfxProject()
        const r = working.setGfx(manifestPath, [
          { file: 2, tile: 0, pixels: px(5) },
          { file: 2, tile: 999, pixels: px(1) },
        ])
        expect(r.status).toBe('refused')
        expect(opened(manifestPath).w.stack).toHaveLength(0)
        expect(loadLayers(dir)).toHaveLength(0)
      })

      it('keeps the redo, in memory and on disk, when the layer write fails after an undo', () => {
        const { manifestPath, dir } = gfxProject()
        working.setGfx(manifestPath, [{ file: 2, tile: 0, pixels: px(5) }])
        const undone = opened(manifestPath).w.stack[0].id
        working.undo(manifestPath)
        fsFault.hook = call => {
          if (call === 'writeSync') throw new Error('disk full')
        }
        const r = working.setGfx(manifestPath, [{ file: 2, tile: 1, pixels: px(6) }])
        fsFault.hook = null
        expect(r.status).toBe('io-error')
        expect(loadLayers(dir)).toHaveLength(0)
        expect(loadRedoLayers(dir).map(l => l.id)).toEqual([undone])
        expect(working.editStack(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
      })

      it('keeps the held instance and its redo when the layer write fails after an undo', () => {
        const { manifestPath } = gfxProject()
        working.setGfx(manifestPath, [{ file: 2, tile: 0, pixels: px(5) }])
        const held = opened(manifestPath).w
        const undone = held.stack[0].id
        working.undo(manifestPath)
        fsFault.hook = call => {
          if (call === 'writeSync') throw new Error('disk full')
        }
        expect(working.setGfx(manifestPath, [{ file: 2, tile: 1, pixels: px(6) }]).status).toBe(
          'io-error',
        )
        fsFault.hook = null
        expect(opened(manifestPath).w).toBe(held)
        expect(held.redoStack.map(l => l.id)).toEqual([undone])
      })

      it('pops the layer back off when the disk write fails', () => {
        const { manifestPath } = gfxProject()
        const held = opened(manifestPath).w // get() would reload from disk and hide a leak
        fsFault.hook = call => {
          if (call === 'writeSync') throw new Error('disk full')
        }
        const r = working.setGfx(manifestPath, [{ file: 2, tile: 0, pixels: px(5) }])
        expect(r.status).toBe('io-error')
        expect(held.stack).toHaveLength(0)
      })

      it.each([
        [
          'no pixels',
          [
            { file: 2, tile: 0, pixels: px(1) },
            { file: 2, tile: 1, pixels: [] },
          ],
          /character 1.*one or more pixels/i,
        ],
        [
          'a fractional tile',
          [{ file: 2, tile: 0.5, pixels: px(1) }],
          /character 0.*whole-number/i,
        ],
        ['no characters', [], /nothing to save/i],
      ])('refuses a layer with %s, writes nothing, and the project still opens', (...c) => {
        const [, chars, reason] = c
        const { manifestPath, dir } = gfxProject()
        const r = working.setGfx(manifestPath, chars)
        expect(r.status).toBe('refused')
        expect(r.status === 'refused' && r.reason).toMatch(reason)
        expect(loadLayers(dir)).toHaveLength(0)
        expect(new WorkingRomRegistry(romRegistry).get(manifestPath).status).toBe('ok')
      })

      it('keeps its own copy of the pixels: a caller mutating its array changes nothing', () => {
        const { manifestPath } = gfxProject()
        const edits = [{ file: 2, tile: 0, pixels: px(5) }]
        working.setGfx(manifestPath, edits)
        const held = opened(manifestPath).w
        const bytes = Buffer.from(held.bytes())
        edits[0]!.pixels[0]!.value = 1 // the caller reuses its objects
        edits[0]!.pixels.push({ x: 1, y: 1, value: 2 })
        const layer = held.stack[0]
        expect(layer?.kind === 'gfx' && layer.chars[0]!.pixels).toEqual(px(5))
        // The next get() agrees with disk, so the same working copy comes back.
        expect(opened(manifestPath).w).toBe(held)
        expect(Buffer.compare(bytes, Buffer.from(held.bytes()))).toBe(0)
      })

      it('a multi-character layer reopens to the live bytes, every character', () => {
        const { manifestPath } = gfxProject()
        const edits = [0, 1, 2].map(tile => ({
          file: 2,
          tile,
          pixels: px(((gfxPixel(manifestPath, tile) ?? 0) + 1) & 7),
        }))
        expect(working.setGfx(manifestPath, edits).status).toBe('ok')
        const live = Buffer.from(opened(manifestPath).w.bytes())
        const fresh = new WorkingRomRegistry(romRegistry).get(manifestPath)
        if (fresh.status !== 'ok') throw new Error(fresh.status)
        expect(Buffer.compare(live, Buffer.from(fresh.working.bytes()))).toBe(0)
        for (const e of edits) {
          const t = GfxTable.load(new RomFile('f.sfc', Buffer.from(fresh.working.bytes())))
          expect(t.tile(2, e.tile)![0]).toBe(e.pixels[0]!.value)
        }
      })

      it('a refused Save after an undo leaves the redo layer, in memory and on disk', () => {
        const { manifestPath, dir } = gfxProject()
        working.setGfx(manifestPath, [{ file: 2, tile: 0, pixels: px(5) }])
        working.undo(manifestPath)
        expect(loadRedoLayers(dir)).toHaveLength(1)
        expect(working.setGfx(manifestPath, [{ file: 2, tile: 999, pixels: px(1) }]).status).toBe(
          'refused',
        )
        expect(working.editStack(manifestPath)).toMatchObject({ canRedo: true })
        expect(loadRedoLayers(dir)).toHaveLength(1)
      })

      it('a good Save ends the redo future, on disk too', () => {
        const { manifestPath, dir } = gfxProject()
        working.setGfx(manifestPath, [{ file: 2, tile: 0, pixels: px(5) }])
        working.undo(manifestPath)
        working.setGfx(manifestPath, [{ file: 2, tile: 1, pixels: px(6) }])
        expect(working.editStack(manifestPath)).toMatchObject({ canRedo: false })
        expect(loadRedoLayers(dir)).toHaveLength(0)
      })
    })

    // ops/redo/ is not validated on open for word layers (a stale one opens
    // and refuses on redo). A damaged gfx layer there gets the same policy.
    it.each([
      ['a bad shape', (t: string) => t.replace('"x":0', '"x":0.5'), /gfx layer/],
      ['truncated JSON', (t: string) => t.slice(0, 40), /0000\.json/],
      ['JSON null', () => 'null', /0000\.json/],
      ['word ops that are not a list', () => '{"id":"bad","label":"b","ops":3}', /0000\.json/],
    ])('opens with a gfx layer in ops/redo/ that has %s, and refuses only that redo', (...c) => {
      const [, damage, reason] = c
      const { manifestPath, dir } = gfxProject()
      pushRedoLayer(dir, gfxLayer('bad', 1))
      const file = path.join(dir, 'ops', 'redo', '0000.json')
      fs.writeFileSync(file, damage(fs.readFileSync(file, 'utf8')))

      expect(working.get(manifestPath).status).toBe('ok')
      expect(working.editStack(manifestPath)).toMatchObject({ canRedo: true })
      const r = working.redo(manifestPath)
      expect(r.status).toBe('stale')
      expect(r.status === 'stale' && r.reason).toMatch(reason)
      expect(opened(manifestPath).w.stack).toHaveLength(0)
    })

    // Runs of ten, so replaying per layer (40 decodes) and per run (4) differ.
    // 5.1 s worst over 10 runs, two concurrent full unit runs, 32-core machine, 2026-10-10
    it('reopens 4 runs of 10 gfx layers with one table decode per run', slow(11000), () => {
      const { manifestPath, dir } = gfxProject()
      for (let i = 0; i < 40; i++) {
        appendLayer(dir, {
          ...gfxLayer(`g${i}`, 1 + (i % 7)),
          chars: [{ file: i, tile: 0, pixels: [{ x: 0, y: 0, value: 1 + (i % 7) }] }],
        })
        if (i % 10 !== 9) continue
        const [o, n] = [(i - 9) / 10, (i + 1) / 10].map(v => `$${v.toString(16)}`)
        appendLayer(dir, {
          id: `p${i}`,
          label: 'p',
          ops: [{ address: '$00F000', old: o!, new: n! }],
        })
      }
      const loads = vi.spyOn(GfxTable, 'load')
      try {
        expect(new WorkingRomRegistry(romRegistry).get(manifestPath).status).toBe('ok')
        expect(loads).toHaveBeenCalledTimes(4)
      } finally {
        loads.mockRestore()
      }
    })

    // Views hold the instance (working-copy-notifier.ts), so the copy's own
    // writes, and a touch that changes nothing, must not rebuild it.
    it('keeps the same instance across its own edit, undo and redo, and a no-op touch', () => {
      const { manifestPath } = makeProject()
      const { w: first, dir } = opened(manifestPath)

      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      expect(opened(manifestPath).w).toBe(first)
      working.undo(manifestPath)
      expect(opened(manifestPath).w).toBe(first)
      working.redo(manifestPath)
      expect(opened(manifestPath).w).toBe(first)

      const file = path.join(dir, 'ops', '0000.json')
      fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000))
      expect(opened(manifestPath).w).toBe(first)
      expect(first.stack).toHaveLength(1)
    })
  })

  // Undo and redo are one rename between the two areas, and an edit is stage,
  // move the redo area aside, commit. No failed step, and no pull landing
  // mid-way, may lose a layer or leave memory and disk disagreeing (#1440,
  // #666, #225). Faults are injected through the fs mock above.
  describe('the edit store under injected file failures', () => {
    const ops = (dir: string) => path.join(dir, 'ops')
    const inRedo = (target: string) => target.includes(`${path.sep}redo${path.sep}`)
    const aside = (target: string) => target.includes('redo.gone')
    const isTmp = (target: string) => target.endsWith('.tmp')
    const asidesIn = (dir: string) =>
      fs.readdirSync(ops(dir)).filter(f => f.startsWith('redo.gone'))
    const deadIn = (dir: string) => fs.readdirSync(ops(dir)).filter(f => f.startsWith('redo.dead'))
    const busy = () => Object.assign(new Error('busy'), { code: 'EPERM' })
    const aLayer = (id: string, old: string, neu: string): Layer => ({
      id,
      label: id,
      ops: [{ address: '$00B2CE', old, new: neu }],
    })

    function editedOnce(): { manifestPath: string; w: WorkingRom; dir: string; mine: string } {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      return { manifestPath, w: r.working, dir: r.project.directory, mine: r.working.stack[0].id }
    }
    const wr = (oldHex: string, newHex: string) => ({ romAddr: MARIO_RED_ADDR, oldHex, newHex })
    const tmpsIn = (dir: string) => fs.readdirSync(ops(dir)).filter(f => f.endsWith('.tmp'))
    const fresh = (manifestPath: string) => {
      const f = new WorkingRomRegistry(romRegistry).get(manifestPath)
      if (f.status !== 'ok') throw new Error('unreachable')
      return f
    }

    // The aside name carries the layer id, so two edits must never share one (the old 16-bit suffix could).
    it('new layer ids are UUIDs and unique across many edits', () => {
      const { manifestPath, dir } = editedOnce()
      const hex = (n: number): string => `$${n.toString(16).toUpperCase().padStart(4, '0')}`
      for (let i = 0; i < 40; i++) {
        expect(working.setWord(manifestPath, wr(hex(0x1000 + i), hex(0x1001 + i))).status).toBe(
          'ok',
        )
      }
      const found = loadLayers(dir).map(l => l.id)
      expect(new Set(found).size).toBe(41)
      for (const id of found) expect(id).toMatch(/^edit-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    })

    // Persist order: the aside is taken only after the temp layer is on disk, so a failed
    // write never touches ops/redo, even when an aside restore would also have failed.
    it('a failed temp write leaves redo untouched: no rename of ops/redo is attempted', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      const renames: string[] = []
      fsFault.hook = (call, target) => {
        if (call === 'renameSync') {
          renames.push(target)
          throw new Error('locked')
        }
        if ((call === 'openSync' || call === 'writeFileSync') && isTmp(target))
          throw new Error('disk full')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$2000')).status).toBe('io-error')
      fsFault.hook = null

      expect(renames.filter(t => inRedo(t) || t.endsWith(`${path.sep}redo`))).toEqual([])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
      expect(asidesIn(dir)).toEqual([])
    })

    it('undo whose move fails keeps the layer applied, in memory and on disk', () => {
      const { manifestPath, w, dir, mine } = editedOnce()
      fsFault.hook = call => {
        if (call === 'renameSync') throw new Error('locked')
      }

      expect(working.undo(manifestPath).status).toBe('io-error')
      fsFault.hook = null

      expect(loadLayers(dir).map(l => l.id)).toEqual([mine])
      expect(loadRedoLayers(dir)).toEqual([])
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working).toBe(w)
      expect(r.working.stack.map(l => l.id)).toEqual([mine])
    })

    it('redo whose move fails keeps the layer redoable, in memory and on disk', () => {
      const { manifestPath, w, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = call => {
        if (call === 'renameSync') throw new Error('locked')
      }

      expect(working.redo(manifestPath).status).toBe('io-error')
      fsFault.hook = null

      expect(loadLayers(dir)).toEqual([])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working).toBe(w)
      expect(r.working.redoStack.map(l => l.id)).toEqual([mine])
    })

    // #1440 item 4: develop wrote the destination, then failed to delete the
    // source and the compensating delete, so the layer sat in both areas and a
    // fresh read applied a redo the caller was told had failed.
    it('a redo that reports an error is not applied on the next read', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = (call, target) => {
        if (call === 'unlinkSync') throw new Error('locked')
        if (call === 'renameSync' && inRedo(target)) throw new Error('locked too')
      }
      expect(working.redo(manifestPath)).toMatchObject({ status: 'io-error' })
      fsFault.hook = null

      const f = fresh(manifestPath)
      expect(f.working.stack).toEqual([])
      expect(f.working.redoStack.map(l => l.id)).toEqual([mine])
      expect(loadLayers(dir)).toEqual([])
    })

    // The pull lands before the move names its layer (mkdirSync is the first
    // call after get()); the move must refuse rather than move the wrong file.
    it('undo refuses to move a layer pulled on top between get() and the move', () => {
      const { manifestPath, dir, mine } = editedOnce()
      fsFault.hook = (call, target) => {
        if (call !== 'mkdirSync' || !target.endsWith(`${path.sep}redo`)) return
        fsFault.hook = null
        appendLayer(dir, aLayer('pulled', '$1000', '$2000'))
      }

      expect(working.undo(manifestPath)).toMatchObject({
        status: 'io-error',
        reason: expect.stringContaining('pulled'),
      })
      fsFault.hook = null

      expect(loadLayers(dir).map(l => l.id)).toEqual([mine, 'pulled'])
      expect(loadRedoLayers(dir)).toEqual([])
      expect(working.get(manifestPath)).toMatchObject({ status: 'ok' })
      expect(working.editStack(manifestPath)).toMatchObject({ canRedo: false })
    })

    it('redo refuses to move a redo layer pulled on top between get() and the move', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = (call, target) => {
        if (call !== 'mkdirSync' || !target.endsWith(`${path.sep}ops`)) return
        fsFault.hook = null
        pushRedoLayer(dir, aLayer('pulled', '$391F', '$2000'))
      }

      expect(working.redo(manifestPath).status).toBe('io-error')
      fsFault.hook = null

      expect(loadLayers(dir)).toEqual([])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine, 'pulled'])
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working.stack).toEqual([])
      expect(r.working.redoStack.map(l => l.id)).toEqual([mine, 'pulled'])
    })

    // #1440 item 3: a layer in both areas with the duplicate last. Develop
    // kept the stray file, so an undo wrote a second copy and every redo
    // failed on the top-of-stack check.
    it('a layer in both areas, duplicate last: opening removes the redo copy and undo and redo work', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.setWord(manifestPath, wr('$1000', '$2000'))
      working.undo(manifestPath) // redo: [B]
      const [a, b] = [loadLayers(dir)[0], loadRedoLayers(dir)[0]]
      pushRedoLayer(dir, a) // redo: [B, A]; A is applied too

      const f = fresh(manifestPath)
      expect(f.working.stack.map(l => l.id)).toEqual([mine])
      expect(f.working.redoStack.map(l => l.id)).toEqual([b.id])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([b.id])

      const reg = new WorkingRomRegistry(romRegistry)
      expect(reg.undo(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([b.id, mine])
      expect(reg.redo(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
      expect(reg.redo(manifestPath)).toMatchObject({ status: 'ok', canRedo: false })
      expect(loadLayers(dir).map(l => l.id)).toEqual([mine, b.id])
      expect(loadRedoLayers(dir)).toEqual([])
    })

    it('a duplicate redo copy is also removed when it arrives under an open project', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.setWord(manifestPath, wr('$1000', '$2000'))
      working.undo(manifestPath)
      pushRedoLayer(dir, loadLayers(dir)[0])
      expect(working.undo(manifestPath)).toMatchObject({ status: 'ok' })
      expect(loadRedoLayers(dir).filter(l => l.id === mine)).toHaveLength(1)
      expect(working.redo(manifestPath).status).toBe('ok')
    })

    // #1440 re-review: a same-id copy with other content is kept and hidden, never offered.
    describe('a redo copy sharing an applied layer id', () => {
      const keptIn = (dir: string): string[] =>
        fs.readdirSync(path.join(dir, 'ops')).filter(f => f.startsWith('redo.kept.'))

      it('P1: different content is hidden from redo and kept in redo.kept; the rest of the stack works', () => {
        const { manifestPath, dir, mine } = editedOnce()
        working.setWord(manifestPath, wr('$1000', '$2000'))
        working.undo(manifestPath) // redo: [B]
        const b = loadRedoLayers(dir)[0]
        pushRedoLayer(dir, { ...loadLayers(dir)[0], label: 'someone else' }) // same id as applied
        const f = fresh(manifestPath)
        expect(f.working.redoStack.map(l => l.id)).toEqual([b.id])
        expect(keptIn(dir)).toHaveLength(1)
        expect(loadRedoLayers(dir).map(l => l.id)).toEqual([b.id])
        const reg = new WorkingRomRegistry(romRegistry)
        expect(reg.redo(manifestPath)).toMatchObject({ status: 'ok', canRedo: false })
        expect(loadLayers(dir).map(l => l.id)).toEqual([mine, b.id])
        expect(reg.undo(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
        expect(keptIn(dir)).toHaveLength(1)
      })

      it('P2: a CRLF copy of an applied layer on top of a real redo is removed and the layer below is redoable', () => {
        const { manifestPath, dir, mine } = editedOnce()
        working.setWord(manifestPath, wr('$1000', '$2000'))
        working.undo(manifestPath)
        const b = loadRedoLayers(dir)[0]
        pushRedoLayer(dir, loadLayers(dir)[0])
        const redo = path.join(dir, 'ops', 'redo')
        const top = fs.readdirSync(redo).sort().pop() as string
        const text = fs.readFileSync(path.join(redo, top), 'utf8')
        fs.writeFileSync(
          path.join(redo, top),
          JSON.stringify(JSON.parse(text), null, 2).replace(/\n/g, '\r\n'),
        )
        const f = fresh(manifestPath)
        expect(f.working.redoStack.map(l => l.id)).toEqual([b.id])
        expect(keptIn(dir)).toEqual([])
        expect(loadRedoLayers(dir).map(l => l.id)).toEqual([b.id])
        expect(new WorkingRomRegistry(romRegistry).redo(manifestPath)).toMatchObject({
          status: 'ok',
        })
        expect(loadLayers(dir).map(l => l.id)).toEqual([mine, b.id])
      })

      it.each(['unlinkSync', 'renameSync'])(
        'a failed %s leaves the file, and memory still hides it; other redo layers stay',
        hookCall => {
          const { manifestPath, dir } = editedOnce()
          working.setWord(manifestPath, wr('$1000', '$2000'))
          working.undo(manifestPath)
          const b = loadRedoLayers(dir)[0]
          const copy = { ...loadLayers(dir)[0] }
          pushRedoLayer(dir, hookCall === 'renameSync' ? { ...copy, label: 'other' } : copy)
          const before = fs.readdirSync(path.join(dir, 'ops', 'redo')).length
          fsFault.hook = (call, target) => {
            if (call === hookCall && target.includes(`${path.sep}redo${path.sep}`))
              throw new Error('locked')
          }
          const f = fresh(manifestPath)
          fsFault.hook = null
          expect(f.working.redoStack.map(l => l.id)).toEqual([b.id])
          expect(fs.readdirSync(path.join(dir, 'ops', 'redo'))).toHaveLength(before)
          expect(new WorkingRomRegistry(romRegistry).redo(manifestPath).status).toBe('ok')
        },
      )
    })

    it('a rename that fails once and then works: the edit succeeds (#1440 item 2)', () => {
      const { manifestPath, dir } = editedOnce()
      let failed = 0
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && isTmp(target) && failed++ === 0) throw busy()
      }
      expect(working.setWord(manifestPath, wr('$1000', '$2000')).status).toBe('ok')
      fsFault.hook = null
      expect(failed).toBeGreaterThan(1)
      expect(loadLayers(dir)).toHaveLength(2)
      expect(tmpsIn(dir)).toEqual([])
    })

    it('a commit rename that fails refuses the edit with redo intact in memory and on disk (#1440 item 1)', () => {
      const { manifestPath, w, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && isTmp(target)) throw new Error('locked')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$2000')).status).toBe('io-error')
      fsFault.hook = null

      expect(loadLayers(dir)).toEqual([])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
      expect(asidesIn(dir)).toEqual([])
      expect(tmpsIn(dir)).toEqual([])
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working).toBe(w)
      expect(w.redoStack.map(l => l.id)).toEqual([mine])
      expect(working.editStack(manifestPath)).toMatchObject({ canRedo: true })
    })

    // append clears the redo stack in memory; if setting it aside on disk then
    // fails, the stamp has not moved, so only dropping it forces the check.
    // The clock steps past RACY_MS first: inside that window every call
    // compares anyway, which would hide a stamp that was kept.
    it('an edit whose redo aside rename throws is refused: redo intact, no layer written (#666)', () => {
      const { manifestPath, w, dir, mine } = editedOnce()
      working.undo(manifestPath)
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 10_000)
      working.get(manifestPath) // stamps the settled state
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && target.endsWith(`${path.sep}redo`)) throw new Error('locked')
      }

      expect(working.setWord(manifestPath, wr('$391F', '$7C00')).status).toBe('io-error')
      fsFault.hook = null

      expect(loadLayers(dir)).toHaveLength(0)
      expect(tmpsIn(dir)).toEqual([])
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working).toBe(w)
      expect(w.redoStack.map(l => l.id)).toEqual([mine])
      expect(working.editStack(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
    })

    // Develop: the recursive clear removed one file before it threw, stranding
    // half the history and refusing the edit. Now the delete is after the commit.
    it('an aside delete that throws after the commit keeps the edit; the stray aside is ignored, then swept (#666)', () => {
      const { manifestPath, dir } = editedOnce()
      working.setWord(manifestPath, wr('$1000', '$2000'))
      working.undo(manifestPath)
      working.undo(manifestPath)
      fsFault.hook = (call, target) => {
        if (call !== 'rmSync' || !target.includes('redo.dead')) return
        fs.unlinkSync(path.join(target, '0001.json')) // part of the delete lands
        throw new Error('locked')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$3000')).status).toBe('ok')
      fsFault.hook = null

      expect(loadLayers(dir).map(l => ('ops' in l ? l.ops[0]?.new : undefined))).toEqual(['$3000'])
      expect(loadRedoLayers(dir)).toEqual([])
      expect(asidesIn(dir)).toEqual([]) // renamed to redo.dead first, so it never looks live
      expect(deadIn(dir)).toHaveLength(1)
      expect(opsStamp(dir).key).not.toContain('redo.')
      expect(working.editStack(manifestPath)).toMatchObject({ status: 'ok', canRedo: false })
      const f = fresh(manifestPath) // a project open finishes the delete
      expect(f.working.stack).toHaveLength(1)
      expect(f.working.redoStack).toEqual([])
      expect(deadIn(dir)).toEqual([])
    })

    it('a leftover aside from an older build neither blocks the next edit nor is read as redo, and is kept', () => {
      const { manifestPath, dir } = editedOnce()
      working.undo(manifestPath)
      const old = path.join(ops(dir), 'redo.gone.0099-1-abc')
      fs.mkdirSync(old)
      fs.writeFileSync(path.join(old, '0000.json'), '{"id":"ghost","label":"ghost","ops":[]}')
      expect(fresh(manifestPath).working.redoStack).toHaveLength(1)
      expect(asidesIn(dir)).toEqual(['redo.gone.0099-1-abc']) // unproven: kept, never deleted
      expect(working.setWord(manifestPath, wr('$391F', '$2000')).status).toBe('ok')
      expect(fs.existsSync(path.join(old, '0000.json'))).toBe(true)
    })

    // Rule v2: the commit fails AND the aside cannot be put back. The aside is
    // the only copy of the redo history; it is kept, hidden, never restored on open.
    it('a commit failure whose aside restore also fails: the edit is refused and the aside is kept hidden', () => {
      const { manifestPath, w, dir, mine } = editedOnce()
      working.undo(manifestPath)
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 10_000)
      working.get(manifestPath) // stamps the settled state
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && (isTmp(target) || aside(target))) throw new Error('locked')
      }

      const r = working.setWord(manifestPath, wr('$391F', '$2000'))
      fsFault.hook = null

      expect(r.status).toBe('io-error')
      expect(asidesIn(dir)).toHaveLength(1)
      expect(loadRedoLayers(dir)).toEqual([])
      expect(w.redoStack).toEqual([]) // memory must not claim a redo the disk hides

      const got = fresh(manifestPath)
      expect(got.working.redoStack).toEqual([])
      expect(got.working.stack).toEqual([])
      expect(asidesIn(dir)).toHaveLength(1) // kept: open never restores or deletes it
      expect(loadRedoLayers(dir)).toEqual([])
      expect(
        JSON.parse(fs.readFileSync(path.join(ops(dir), asidesIn(dir)[0], '0000.json'), 'utf8')).id,
      ).toBe(mine)
    })

    // W1: restore failed, then another edit Y committed with no aside to set aside.
    it('W1: after a failed restore, edit Y commits; the next open keeps the aside hidden and Y intact', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && (isTmp(target) || aside(target))) throw new Error('locked')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$2000')).status).toBe('io-error')
      fsFault.hook = null
      expect(working.setWord(manifestPath, wr('$391F', '$3000')).status).toBe('ok')

      const f = fresh(manifestPath)
      expect(f.working.stack.map(l => ('ops' in l ? l.ops[0]?.new : undefined))).toEqual(['$3000'])
      expect(f.working.redoStack).toEqual([]) // not resurrected
      expect(asidesIn(dir)).toHaveLength(1)
      expect(loadRedoLayers(dir)).toEqual([])
      expect(
        JSON.parse(fs.readFileSync(path.join(ops(dir), asidesIn(dir)[0], '0000.json'), 'utf8')).id,
      ).toBe(mine)
    })

    // W2: X committed with a failed drop (aside A names X), X undone, then edit Y.
    // Driven through the store so no open sweeps between the steps.
    it('W2: aside of X survives X being undone and a new edit Y; never restored, stack intact', () => {
      const { manifestPath, dir, mine } = editedOnce()
      const x = mine // X: the committed layer A names
      const a = path.join(ops(dir), `redo.gone.${x}-${process.pid}-0000abc`)
      fs.mkdirSync(a)
      fs.writeFileSync(path.join(a, '0000.json'), JSON.stringify(aLayer('old-redo', '$391F', '$7')))
      moveLayerToRedo(dir, x) // X undone: A is provable only through the redo copy
      const y = stageLayer(dir, aLayer('Y', '$391F', '$4000'))
      setRedoAside(dir, 'Y') // redo (X) goes to aside B
      commitLayer(y)

      const f = fresh(manifestPath)
      expect(f.working.stack.map(l => l.id)).toEqual(['Y'])
      expect(f.working.redoStack).toEqual([])
      expect(loadRedoLayers(dir)).toEqual([])
      expect(fs.existsSync(path.join(a, '0000.json'))).toBe(true) // A: unproven now, kept, hidden
      expect(asidesIn(dir)).toEqual([path.basename(a)]) // B (Y committed) was dropped
    })

    // The process dies after the aside rename, before the commit.
    it('a crash after the aside and before the commit: reopening keeps the aside hidden, removes our temp', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      const staged = stageLayer(dir, aLayer('never', '$391F', '$2000'))
      setRedoAside(dir, 'never') // dead here: temp written, redo set aside, nothing committed

      const f = fresh(manifestPath)
      expect(f.working.redoStack).toEqual([])
      expect(f.working.stack).toEqual([])
      expect(asidesIn(dir)).toHaveLength(1) // hidden, not lost
      expect(
        JSON.parse(fs.readFileSync(path.join(ops(dir), asidesIn(dir)[0], '0000.json'), 'utf8')).id,
      ).toBe(mine)
      expect(tmpsIn(dir)).toEqual([])
      expect(fs.existsSync(staged.tmp)).toBe(false)
    })

    // The edit committed and the process died before the aside delete.
    it('a crash after the commit and before the aside delete: reopening drops the aside', () => {
      const { manifestPath, dir } = editedOnce()
      working.undo(manifestPath)
      const staged = stageLayer(dir, aLayer('done', '$391F', '$2000'))
      setRedoAside(dir, 'done')
      commitLayer(staged)

      const f = fresh(manifestPath)
      expect(f.working.stack.map(l => l.id)).toEqual(['done'])
      expect(f.working.redoStack).toEqual([])
      expect(asidesIn(dir)).toEqual([])
      expect(deadIn(dir)).toEqual([])
    })

    // F3: a damaged applied layer must not cost the redo copy of it.
    it('a damaged applied layer leaves the area unreadable and its redo copy on disk', () => {
      const { manifestPath, dir, mine } = editedOnce()
      pushRedoLayer(dir, loadLayers(dir)[0]) // the same layer in both areas
      // Parses and names its id, but is not a layer: the open must refuse it.
      fs.writeFileSync(path.join(ops(dir), '0000.json'), JSON.stringify({ id: mine, label: 'x' }))

      const f = new WorkingRomRegistry(romRegistry).get(manifestPath)
      expect(f.status).not.toBe('ok')
      const copy = path.join(ops(dir), 'redo', '0000.json')
      expect(fs.existsSync(copy)).toBe(true)
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
    })

    // F6: no history, no rename.
    it('an edit with an empty redo folder renames nothing aside', () => {
      const { manifestPath, dir } = editedOnce()
      fs.mkdirSync(path.join(ops(dir), 'redo'), { recursive: true })
      const renames: string[] = []
      fsFault.hook = (call, target) => {
        if (call === 'renameSync') renames.push(target)
      }
      expect(working.setWord(manifestPath, wr('$1000', '$2000')).status).toBe('ok')
      fsFault.hook = null
      expect(renames.filter(t => !isTmp(t))).toEqual([])
      expect(fs.existsSync(path.join(ops(dir), 'redo'))).toBe(true)
    })

    // A hand-made file next to the folders is not ours.
    it('opening leaves a file named like an aside but not generated by one', () => {
      const { manifestPath, dir } = editedOnce()
      fs.writeFileSync(path.join(ops(dir), 'redo.gone-notes.txt'), 'mine')
      fresh(manifestPath)
      expect(fs.existsSync(path.join(ops(dir), 'redo.gone-notes.txt'))).toBe(true)
    })

    // #1440 item 5. On develop a write that dies part-way leaves NNNN.json.tmp.
    it('a failed staged write leaves no temp file', () => {
      const { manifestPath, dir } = editedOnce()
      fsFault.hook = (call, target) => {
        if (call === 'writeFileSync' && isTmp(target)) {
          fsFault.hook = null
          fs.writeFileSync(target, '{"half":', 'utf8')
          throw new Error('disk full')
        }
        if (call === 'writeSync') throw new Error('disk full')
      }
      expect(working.setWord(manifestPath, wr('$1000', '$2000')).status).toBe('io-error')
      fsFault.hook = null
      expect(tmpsIn(dir)).toEqual([])
      expect(loadLayers(dir)).toHaveLength(1)
    })

    // #225: the area still loads when the write dies between write and rename.
    it('a failure between the staged write and the rename leaves the area loadable', () => {
      const { manifestPath, dir, mine } = editedOnce()
      fsFault.hook = (call, target) => {
        if (call === 'renameSync' && isTmp(target)) throw new Error('power cut')
      }
      expect(working.setWord(manifestPath, wr('$1000', '$2000')).status).toBe('io-error')
      fsFault.hook = null
      expect(loadLayers(dir).map(l => l.id)).toEqual([mine])
      expect(fresh(manifestPath).working.stack.map(l => l.id)).toEqual([mine])
    })

    // #1440 item 6. A failed directory read must not look like "no layers":
    // develop's existsSync does exactly that, and the next layer took 0000.
    it.each(['EACCES', 'EPERM', 'ENOTDIR', 'EIO'])(
      'a folder read error %s refuses the edit and leaves layer 0 untouched',
      code => {
        const { manifestPath, w, dir } = editedOnce()
        const file0 = path.join(ops(dir), '0000.json')
        const before = fs.readFileSync(file0, 'utf8')
        let armed = false
        fsFault.hook = (call, target) => {
          if (call === 'mkdirSync' && target === ops(dir)) armed = true
          if (!armed) return
          // What existsSync reports for a folder it cannot read.
          if (call === 'existsSync' && target === ops(dir)) return { value: false }
          if (call === 'readdirSync' && target === ops(dir)) {
            throw Object.assign(new Error('permission denied'), { code })
          }
        }
        const r = working.setWord(manifestPath, wr('$1000', '$2000'))
        fsFault.hook = null

        expect(r).toMatchObject({
          status: 'io-error',
          reason: expect.stringContaining('permission'),
        })
        expect(fs.readFileSync(file0, 'utf8')).toBe(before)
        expect(tmpsIn(dir)).toEqual([])
        expect(w.stack).toHaveLength(1)
      },
    )

    // A held instance would hide a redo that was never restored in memory;
    // the checks below read the registry's own copy, not editStack().
    it('a layer write that fails after an undo keeps the held instance and its redo', () => {
      const { manifestPath, w, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = call => {
        if (call === 'writeSync') throw new Error('disk full')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$2000')).status).toBe('io-error')
      fsFault.hook = null
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('unreachable')
      expect(r.working).toBe(w)
      expect(w.redoStack.map(l => l.id)).toEqual([mine])
    })

    it('a setWord whose layer write fails after an undo keeps the redo, in memory and on disk', () => {
      const { manifestPath, dir, mine } = editedOnce()
      working.undo(manifestPath)
      fsFault.hook = call => {
        if (call === 'writeSync') throw new Error('disk full')
      }
      expect(working.setWord(manifestPath, wr('$391F', '$7C00')).status).toBe('io-error')
      fsFault.hook = null
      expect(loadLayers(dir)).toHaveLength(0)
      expect(loadRedoLayers(dir).map(l => l.id)).toEqual([mine])
      expect(working.editStack(manifestPath)).toMatchObject({ status: 'ok', canRedo: true })
    })

    it('a rename that fails pops the failed edit from the held copy', () => {
      const { manifestPath, w } = editedOnce()
      fsFault.hook = call => {
        if (call === 'renameSync') throw new Error('locked')
      }
      expect(working.setWord(manifestPath, wr('$1000', '$2000')).status).toBe('io-error')
      fsFault.hook = null
      expect(w.stack).toHaveLength(1)
    })

    it('a rename and a discard that both fail still report the rename and leave the store usable', () => {
      const { manifestPath, w, dir } = editedOnce()
      fsFault.hook = call => {
        if (call === 'renameSync') throw new Error('locked')
        if (call === 'unlinkSync') throw new Error('locked too')
      }
      const r = working.setWord(manifestPath, wr('$1000', '$2000'))
      fsFault.hook = null
      expect(r).toMatchObject({ status: 'io-error', reason: 'locked' })
      expect(w.stack).toHaveLength(1)
      // The stranded temp is not a layer: not loaded, and the next edit replaces it.
      expect(tmpsIn(dir)).toHaveLength(1)
      expect(loadLayers(dir)).toHaveLength(1)
      expect(working.setWord(manifestPath, wr('$1000', '$3000')).status).toBe('ok')
      expect(loadLayers(dir).map(l => ('ops' in l ? l.ops[0]?.new : undefined))).toEqual([
        '$1000',
        '$3000',
      ])
      expect(fresh(manifestPath).working.stack).toHaveLength(2)
    })

    it('a stranded temp from a failed rename is invisible to a fresh open', () => {
      const { manifestPath, dir } = editedOnce()
      fsFault.hook = call => {
        if (call === 'renameSync' || call === 'unlinkSync') throw new Error('locked')
      }
      working.setWord(manifestPath, wr('$1000', '$2000'))
      fsFault.hook = null
      expect(tmpsIn(dir)).toEqual([`0001.json.${process.pid}.tmp`])
      expect(fs.readdirSync(ops(dir)).filter(f => f === '0001.json')).toEqual([])
      expect(fresh(manifestPath).working.stack).toHaveLength(1)
    })

    it('a setWord whose layer write fails pops it from the held working copy', () => {
      const { manifestPath } = makeProject()
      const got = working.get(manifestPath)
      if (got.status !== 'ok') throw new Error('unreachable')
      const held = got.working // a later get() would reload from disk and hide a leak
      fsFault.hook = call => {
        if (call === 'writeSync') throw new Error('disk full')
      }
      const r = working.setWord(manifestPath, {
        romAddr: MARIO_RED_ADDR,
        oldHex: '$391F',
        newHex: '$1000',
      })
      fsFault.hook = null
      expect(r.status).toBe('io-error')
      expect(held.stack).toHaveLength(0)
    })
  })

  /**
   * setWord backs Map16 edits too, where bit 15 is real data (vertical
   * flip), not padding. Without `mask: FULL_WORD_MASK` this bit would be
   * silently dropped on write (the default BGR555 behaviour every palette
   * op relies on) - see PaletteOp.ts's `Op.mask`.
   */
  it('setWord with FULL_WORD_MASK writes and validates all 16 bits, not just the low 15', () => {
    const { manifestPath } = makeProject()
    const r1 = working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$391F',
      newHex: '$83E0', // bit 15 set: would be dropped to $03E0 under the default mask
      mask: 0xffff,
    })
    expect(r1.status).toBe('ok')
    if (r1.status !== 'ok') throw new Error('unreachable')
    const offset = loromToOffset(MARIO_RED_ADDR, r1.working.baseBytes().length, false) as number
    const bytes = r1.working.bytes()
    expect(bytes[offset] | (bytes[offset + 1] << 8)).toBe(0x83e0)

    // A stale check against the pre-bit-15 value must now fail: with the
    // full mask, $03E0 no longer matches what is actually committed ($83E0).
    const stale = working.setWord(manifestPath, {
      romAddr: MARIO_RED_ADDR,
      oldHex: '$03E0',
      newHex: '$0000',
      mask: 0xffff,
    })
    expect(stale.status).toBe('stale')
  })
})

/**
 * Undo/redo across the persisted stack.
 *
 * The acceptance the owner asked for: an undone layer is KEPT, so redo can
 * put it back, and it is kept ON DISK, so closing and reopening the project
 * still offers the redo. A new edit ends that future.
 */
describe('WorkingRomRegistry undo/redo', () => {
  const edit = (manifestPath: string, oldHex: string, newHex: string) =>
    working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex, newHex })

  const wordAt = (mp: string): number => {
    const r = working.get(mp)
    if (r.status !== 'ok') throw new Error('unreachable')
    const offset = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    const bytes = r.working.bytes()
    return bytes[offset] | (bytes[offset + 1] << 8)
  }

  const dirOf = (mp: string): string => {
    const r = working.get(mp)
    if (r.status !== 'ok') throw new Error('unreachable')
    return r.project.directory
  }

  it('editStack reports what is undoable and redoable, and what each is called', () => {
    const { manifestPath } = makeProject()
    expect(working.editStack(manifestPath)).toMatchObject({
      status: 'ok',
      canUndo: false,
      canRedo: false,
    })

    edit(manifestPath, '$391F', '$03E0')

    expect(working.editStack(manifestPath)).toMatchObject({
      status: 'ok',
      canUndo: true,
      canRedo: false,
      undoLabel: 'set $00B2CE to $03E0',
    })
  })

  it('undo reverts the bytes and moves the layer file into the redo area', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$03E0')
    const dir = dirOf(manifestPath)

    const r = working.undo(manifestPath)

    expect(r.status).toBe('ok')
    expect(wordAt(manifestPath)).toBe(0x391f)
    expect(loadLayers(dir)).toHaveLength(0)
    expect(loadRedoLayers(dir).map(l => l.label)).toEqual(['set $00B2CE to $03E0'])
  })

  it('redo re-applies the layer and moves its file back into the applied stack', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$03E0')
    working.undo(manifestPath)
    const dir = dirOf(manifestPath)

    const r = working.redo(manifestPath)

    expect(r.status).toBe('ok')
    expect(wordAt(manifestPath)).toBe(0x03e0)
    expect(loadLayers(dir)).toHaveLength(1)
    expect(loadRedoLayers(dir)).toHaveLength(0)
  })

  /**
   * The whole point of persisting the redo area rather than holding it in
   * memory. A second registry over the same project directory is exactly
   * what the next launch of the app sees.
   */
  it('a reopened project still offers the redo, and redoing it works', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$03E0')
    working.undo(manifestPath)

    const reopened = new WorkingRomRegistry(romRegistry)
    expect(reopened.editStack(manifestPath)).toMatchObject({
      status: 'ok',
      canUndo: false,
      canRedo: true,
      redoLabel: 'set $00B2CE to $03E0',
    })

    expect(reopened.redo(manifestPath).status).toBe('ok')
    const r = reopened.get(manifestPath)
    if (r.status !== 'ok') throw new Error('unreachable')
    const offset = loromToOffset(MARIO_RED_ADDR, r.working.baseBytes().length, false) as number
    const bytes = r.working.bytes()
    expect(bytes[offset] | (bytes[offset + 1] << 8)).toBe(0x03e0)
  })

  it('a new edit clears the redo future on disk, not just in memory', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$03E0')
    working.undo(manifestPath)
    const dir = dirOf(manifestPath)
    expect(loadRedoLayers(dir)).toHaveLength(1)

    edit(manifestPath, '$391F', '$7C00')

    expect(loadRedoLayers(dir)).toHaveLength(0)
    expect(working.editStack(manifestPath)).toMatchObject({ canRedo: false })
    // And a registry reopening the project agrees: nothing lingers.
    expect(new WorkingRomRegistry(romRegistry).editStack(manifestPath)).toMatchObject({
      canRedo: false,
    })
  })

  it('undo and redo are LIFO across several edits', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$1000')
    edit(manifestPath, '$1000', '$2000')

    working.undo(manifestPath)
    expect(wordAt(manifestPath)).toBe(0x1000)
    working.undo(manifestPath)
    expect(wordAt(manifestPath)).toBe(0x391f)
    working.redo(manifestPath)
    expect(wordAt(manifestPath)).toBe(0x1000)
    working.redo(manifestPath)
    expect(wordAt(manifestPath)).toBe(0x2000)
  })

  it('undo with nothing to undo is an ok no-op, not a failure', () => {
    const { manifestPath } = makeProject()
    expect(working.undo(manifestPath)).toMatchObject({ status: 'ok', canUndo: false })
    expect(wordAt(manifestPath)).toBe(0x391f)
  })

  it('redo with nothing to redo is an ok no-op, not a failure', () => {
    const { manifestPath } = makeProject()
    edit(manifestPath, '$391F', '$03E0')
    expect(working.redo(manifestPath)).toMatchObject({ status: 'ok', canRedo: false })
    expect(wordAt(manifestPath)).toBe(0x03e0)
  })

  it('a project whose cartridge is not on this machine reports that, rather than throwing', () => {
    const romPath = path.join(tmp, 'unregistered.sfc')
    fs.writeFileSync(romPath, fakeRom())
    const p = createProject({ romPath, name: 'Ghost', directory: path.join(tmp, 'Ghost') })
    const isolated = new WorkingRomRegistry(new RomRegistry(path.join(tmp, 'other-registry.json')))
    expect(isolated.undo(p.manifestPath).status).toBe('rom-not-located')
    expect(isolated.redo(p.manifestPath).status).toBe('rom-not-located')
    expect(isolated.editStack(p.manifestPath).status).toBe('rom-not-located')
  })

  describe('base ROM gone while a copy is cached (#975)', () => {
    function cachedWithEdit() {
      const { manifestPath } = makeProject()
      working.setWord(manifestPath, { romAddr: MARIO_RED_ADDR, oldHex: '$391F', newHex: '$1000' })
      const first = working.get(manifestPath)
      if (first.status !== 'ok') throw new Error('not ok')
      return { manifestPath, bytes: Buffer.from(first.working.bytes()) }
    }
    const romFile = () => path.join(tmp, 'game.sfc')

    it('open with the ROM renamed answers rom-not-located, releases the copy, and every later get agrees', () => {
      const { manifestPath } = cachedWithEdit()
      const released = vi.fn()
      working.onWorkingCopy(() => {}, released)
      fs.renameSync(romFile(), romFile() + '.moved')
      working.revalidateOnOpen(manifestPath)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(released).toHaveBeenCalledTimes(1)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(working.editStack(manifestPath).status).toBe('rom-not-located')
    })

    it('open with the ROM gone announces onRomChanged once, so an open view redraws', () => {
      const { manifestPath } = cachedWithEdit()
      const changed = vi.fn()
      working.onRomChanged(changed)
      fs.renameSync(romFile(), romFile() + '.moved')
      working.revalidateOnOpen(manifestPath)
      expect(changed).toHaveBeenCalledTimes(1)
      expect(changed).toHaveBeenCalledWith(manifestPath)
    })

    it('a get that finds the ROM gone while the layers moved drops the copy and announces once', () => {
      const { manifestPath } = cachedWithEdit()
      const first = working.get(manifestPath)
      if (first.status !== 'ok') throw new Error('not ok')
      // Layers moved on disk (a pull) force the rebuild path, which needs the ROM.
      appendLayer(first.project.directory, {
        id: 'pulled',
        label: 'pulled',
        ops: [{ address: '$00B2CE', old: '$1000', new: '$2000' }],
      })
      const changed = vi.fn()
      const released = vi.fn()
      working.onRomChanged(changed)
      working.onWorkingCopy(() => {}, released)
      fs.renameSync(romFile(), romFile() + '.moved')
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(changed).toHaveBeenCalledTimes(1)
      expect(changed).toHaveBeenCalledWith(manifestPath)
      expect(released).toHaveBeenCalledTimes(1)
      // Open and get see the same missing ROM: nothing cached any more, no second event.
      working.revalidateOnOpen(manifestPath)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(changed).toHaveBeenCalledTimes(1)
    })

    it('a get for a never-cached project with the ROM gone fires no onRomChanged', () => {
      const { manifestPath } = makeProject()
      const changed = vi.fn()
      working.onRomChanged(changed)
      fs.renameSync(romFile(), romFile() + '.moved')
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(changed).not.toHaveBeenCalled()
    })

    it('open drops and announces once, and the get that follows announces nothing more', () => {
      const { manifestPath } = cachedWithEdit()
      const changed = vi.fn()
      working.onRomChanged(changed)
      fs.renameSync(romFile(), romFile() + '.moved')
      working.revalidateOnOpen(manifestPath)
      expect(changed).toHaveBeenCalledTimes(1)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
      expect(changed).toHaveBeenCalledTimes(1)
    })

    it('with the ROM put back the next get announces once and rebuilds a byte-identical copy', () => {
      const { manifestPath, bytes } = cachedWithEdit()
      fs.renameSync(romFile(), romFile() + '.moved')
      working.revalidateOnOpen(manifestPath)
      const changed = vi.fn()
      working.onRomChanged(changed)
      fs.renameSync(romFile() + '.moved', romFile())
      working.revalidateOnOpen(manifestPath) // nothing cached: does nothing
      expect(changed).not.toHaveBeenCalled()
      const r = working.get(manifestPath)
      if (r.status !== 'ok') throw new Error('not ok')
      expect(changed).toHaveBeenCalledTimes(1)
      expect(Buffer.from(r.working.bytes()).equals(bytes)).toBe(true)
    })

    it('a directory at the path counts as gone, as Project Properties reads it', () => {
      const { manifestPath } = cachedWithEdit()
      fs.renameSync(romFile(), romFile() + '.moved')
      fs.mkdirSync(romFile())
      working.revalidateOnOpen(manifestPath)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
    })

    it('different bytes at the path count as gone', () => {
      const { manifestPath } = cachedWithEdit()
      const other = fakeRom()
      other[0x100] ^= 0xff
      fs.writeFileSync(romFile(), other)
      working.revalidateOnOpen(manifestPath)
      expect(working.get(manifestPath).status).toBe('rom-not-located')
    })

    it('with nothing cached an open builds nothing', () => {
      const { manifestPath } = makeProject()
      const built = vi.fn()
      working.onWorkingCopy(built, () => {})
      working.revalidateOnOpen(manifestPath)
      expect(built).not.toHaveBeenCalled()
    })

    it('without an open, a copy keeps being served after the ROM goes (pinned: the check is open-only)', () => {
      const { manifestPath } = cachedWithEdit()
      fs.renameSync(romFile(), romFile() + '.moved')
      expect(working.get(manifestPath).status).toBe('ok')
    })

    it('open with the ROM present keeps the very same instance', () => {
      const { manifestPath } = cachedWithEdit()
      const a = working.get(manifestPath)
      working.revalidateOnOpen(manifestPath)
      const b = working.get(manifestPath)
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('not ok')
      expect(b.working).toBe(a.working)
    })
  })
})

describe('romFileOf / smwRomOf', () => {
  // Only bytes() is read by the helpers, so a stub stands in for the project.
  const shared = Buffer.alloc(0x10000, 0)
  shared[0x7fd5] = 0x20 // LoROM map mode, so SmwRom accepts it
  shared[0x1234] = 0xab
  const dataBanks = { objectCode: { bank: 0x0d } }
  const entryOver = (bytes: Buffer): WorkingRomEntry =>
    ({
      working: { bytes: () => bytes },
      romPath: 'synthetic.sfc',
      dataBanks,
    }) as unknown as WorkingRomEntry

  it('romFileOf carries the working bytes and the entry data banks', () => {
    const rom = romFileOf(entryOver(shared))
    expect(Buffer.compare(rom.buffer, shared)).toBe(0)
    expect(rom.dataBanks).toBe(dataBanks)
  })

  it('romFileOf reads from a copy, so neither side sees the other write', () => {
    const live = Buffer.from(shared)
    const rom = romFileOf(entryOver(live))
    rom.buffer[0x1234] = 0x11
    expect(live[0x1234]).toBe(0xab)
    live[0x1235] = 0x22
    expect(rom.buffer[0x1235]).toBe(0)
  })

  it('smwRomOf wraps the same bytes and data banks', () => {
    const entry = entryOver(shared)
    const smw = smwRomOf(entry)
    // LoROM $00:9234 is file offset $1234.
    expect(smw.rom.readAt(0x009234, 1)![0]).toBe(0xab)
    expect(smw.rom.readAt(0x009234, 1)![0]).toBe(romFileOf(entry).readAt(0x009234, 1)![0])
    expect(smw.rom.dataBanks).toBe(dataBanks)
  })
})
