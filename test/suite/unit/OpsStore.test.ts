/**
 * Persisting a WorkingRom's edit layers under a project's `ops/` directory.
 * Fully committed: `old` travels with `address` and `new` (docs/glossary.md,
 * "Op"), so a layer file is self-contained and portable across machines.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { spawnSync } from 'child_process'
import { randomUUID } from 'crypto'
import {
  dropRedoDuplicates,
  moveLayerToRedo,
  moveRedoToLayers,
  restoreRedoAside,
  setRedoAside,
  sweepRedoAsides,
  stageLayer,
  commitLayer,
  loadLayers,
  loadRedoLayers,
  opsStamp,
  OPS_DIR,
  REDO_DIR,
} from '../../../src/project/OpsStore'
import { Layer } from '../../../src/project/WorkingRom'
import { appendLayer, pushRedoLayer } from '../support/opsFixtures'
import { loadTimeout } from '../support/loadTimeout'

vi.setConfig({ testTimeout: loadTimeout(30_000), hookTimeout: loadTimeout(30_000) })

/** `fsFault.hook`, when set, runs before each wrapped call and may throw (a failed delete or move). */
const fsFault = vi.hoisted(() => ({
  hook: null as null | ((call: string, target: string) => void),
}))
vi.mock('fs', async importOriginal => {
  const actual = await importOriginal<typeof import('fs')>()
  const wrapped: Record<string, unknown> = { ...actual }
  for (const name of ['unlinkSync', 'renameSync', 'mkdirSync'] as const) {
    const real = actual[name] as (...args: unknown[]) => unknown
    wrapped[name] = (...args: unknown[]) => {
      fsFault.hook?.(name, String(args[0]))
      return real(...args)
    }
  }
  return { ...wrapped, default: wrapped }
})

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-ops-'))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

const layer = (id: string): Layer => ({
  id,
  label: `set Mario's red (${id})`,
  ops: [{ address: '$00B2CE', old: '$391F', new: '$03E0' }],
})

const layerText = (id: string): string => JSON.stringify(layer(id))

describe('OpsStore', () => {
  it('a project with no ops/ directory yet loads as an empty stack', () => {
    expect(loadLayers(tmp)).toEqual([])
  })

  it('round-trips a layer: address, old and new all survive, unchanged', () => {
    appendLayer(tmp, layer('L1'))
    const loaded = loadLayers(tmp)
    expect(loaded).toHaveLength(1)
    expect(loaded[0]).toEqual(layer('L1'))
  })

  it('preserves stack order across several appends', () => {
    appendLayer(tmp, layer('L1'))
    appendLayer(tmp, layer('L2'))
    appendLayer(tmp, layer('L3'))
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L1', 'L2', 'L3'])
  })

  it('each layer file is one op per line and carries "old" (nothing is gitignored)', () => {
    appendLayer(tmp, layer('L1'))
    const files = fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.endsWith('.json'))
    expect(files).toHaveLength(1)
    const text = fs.readFileSync(path.join(tmp, OPS_DIR, files[0]), 'utf8')
    const opLine = text.split('\n').find(l => l.includes('"address"'))
    expect(opLine).toBeDefined()
    expect(opLine).toContain('"old"')
    expect(opLine).toContain('"new"')
    // Valid JSON on its own once trailing comma/brackets are trimmed - the
    // real round-trip above already proves parseability; this just proves
    // the "one op per line" shape a reviewer's diff depends on.
    expect(JSON.parse(opLine!.trim().replace(/,$/, ''))).toEqual({
      address: '$00B2CE',
      old: '$391F',
      new: '$03E0',
    })
  })
})

describe('OpsStore staged layers', () => {
  it('a stray NNNN.json.tmp is not a layer and does not move opsStamp', () => {
    appendLayer(tmp, layer('L1'))
    const before = opsStamp(tmp).key
    fs.writeFileSync(path.join(tmp, OPS_DIR, '0001.json.tmp'), '{"half":', 'utf8')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L1'])
    expect(opsStamp(tmp).key).toBe(before)
  })
})

/**
 * The redo area: `ops/redo/`, holding layers `undo` took off the stack.
 *
 * Persisted rather than held in memory so redo survives closing the project.
 * Same file format and same zero-padded naming as `ops/` itself, so the
 * highest index is the top of the stack - the next layer `redo` re-applies.
 */
describe('OpsStore redo area', () => {
  it('a project with no redo/ directory yet loads as an empty redo stack', () => {
    expect(loadRedoLayers(tmp)).toEqual([])
  })

  it('round-trips an undone layer: address, old and new all survive', () => {
    pushRedoLayer(tmp, layer('L1'))
    expect(loadRedoLayers(tmp)).toEqual([layer('L1')])
  })

  it('preserves undo order, oldest-undone first', () => {
    pushRedoLayer(tmp, layer('L3'))
    pushRedoLayer(tmp, layer('L2'))
    pushRedoLayer(tmp, layer('L1'))
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L3', 'L2', 'L1'])
  })

  /**
   * `redo/` lives INSIDE `ops/`, so this proves the applied-stack reader is
   * not confused by it. `layerFiles` filters to `.json`, which a directory
   * is not - but that is an invariant worth a test rather than a reading,
   * because a redo entry leaking into the applied stack would re-apply an
   * edit the user explicitly undid.
   */
  it('redo entries never appear in the applied stack', () => {
    appendLayer(tmp, layer('APPLIED'))
    pushRedoLayer(tmp, layer('UNDONE'))
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['APPLIED'])
  })

  it('the redo area sits under ops/, one file per undone layer', () => {
    pushRedoLayer(tmp, layer('L1'))
    const files = fs.readdirSync(path.join(tmp, OPS_DIR, REDO_DIR)).filter(f => f.endsWith('.json'))
    expect(files).toHaveLength(1)
  })

  // A numbered layer file written by hand, bypassing the store.
  const put = (dir: string, name: string, id: string): void => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), JSON.stringify(layer(id)))
  }
  const opsNames = (dir = path.join(tmp, OPS_DIR)): string[] =>
    fs.readdirSync(dir).filter(f => f.endsWith('.json'))

  // #225: the count-based index overwrote layer 2 here.
  it('the next layer after a numbering gap is one past the highest, never an existing name', () => {
    put(path.join(tmp, OPS_DIR), '0000.json', 'A')
    put(path.join(tmp, OPS_DIR), '0002.json', 'C')
    appendLayer(tmp, layer('D'))
    expect(opsNames()).toEqual(['0000.json', '0002.json', '0003.json'])
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['A', 'C', 'D'])
  })

  it('a gap in the redo area numbers the next entry past the highest too', () => {
    const redo = path.join(tmp, OPS_DIR, REDO_DIR)
    put(redo, '0000.json', 'A')
    put(redo, '0002.json', 'C')
    pushRedoLayer(tmp, layer('D'))
    expect(opsNames(redo)).toEqual(['0000.json', '0002.json', '0003.json'])
  })

  it('refuses to commit over an existing layer file', () => {
    const staged = stageLayer(tmp, layer('A'))
    put(path.join(tmp, OPS_DIR), path.basename(staged.final), 'RIVAL')
    expect(() => commitLayer(staged)).toThrow(/already exists/)
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['RIVAL'])
  })

  // #225: a text sort puts 10000.json between 1000.json and 1001.json.
  it('layers replay in numeric order past 9999, in both areas', () => {
    for (const area of [path.join(tmp, OPS_DIR), path.join(tmp, OPS_DIR, REDO_DIR)]) {
      put(area, '1001.json', 'L1001')
      put(area, '9999.json', 'L9999')
      put(area, '1000.json', 'L1000')
    }
    appendLayer(tmp, layer('L10000'))
    pushRedoLayer(tmp, layer('R10000'))
    expect(opsNames()).toContain('10000.json')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L1000', 'L1001', 'L9999', 'L10000'])
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1000', 'L1001', 'L9999', 'R10000'])
    appendLayer(tmp, layer('L10001'))
    expect(
      loadLayers(tmp)
        .map(l => l.id)
        .pop(),
    ).toBe('L10001')
    expect(opsNames()).toContain('10001.json')
  })

  it('an existing project with 4-digit names opens in the same order and appends a padded name', () => {
    for (const n of ['0000', '0001', '0002']) put(path.join(tmp, OPS_DIR), `${n}.json`, `L${n}`)
    appendLayer(tmp, layer('NEW'))
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L0000', 'L0001', 'L0002', 'NEW'])
    expect(opsNames().pop()).toBe('0003.json')
  })

  // #1440 item 6.
  it('a folder that cannot be read as a directory throws instead of reading as empty', () => {
    fs.writeFileSync(path.join(tmp, OPS_DIR), 'not a folder') // ENOTDIR on read, not ENOENT
    expect(() => loadLayers(tmp)).toThrow()
    expect(() => stageLayer(tmp, layer('A'))).toThrow()
  })

  it('undo and redo are one rename each: the file moves and its bytes are unchanged', () => {
    appendLayer(tmp, layer('A'))
    appendLayer(tmp, layer('B'))
    const bytes = fs.readFileSync(path.join(tmp, OPS_DIR, '0001.json'), 'utf8')
    moveLayerToRedo(tmp, 'B')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['A'])
    expect(fs.readFileSync(path.join(tmp, OPS_DIR, REDO_DIR, '0000.json'), 'utf8')).toBe(bytes)
    moveRedoToLayers(tmp, 'B')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['A', 'B'])
    expect(loadRedoLayers(tmp)).toEqual([])
  })

  it('a move names its layer and refuses, changing nothing, when another is on top', () => {
    appendLayer(tmp, layer('A'))
    expect(() => moveLayerToRedo(tmp, 'B')).toThrow(/top of/)
    expect(() => moveRedoToLayers(tmp, 'A')).toThrow()
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['A'])
    expect(loadRedoLayers(tmp)).toEqual([])
  })

  // Moved here from the popLayer and popRedoLayer tests: the top file must be the named layer.
  it('a move refuses, changing nothing, when a pulled layer is on top of either area', () => {
    appendLayer(tmp, layer('A'))
    appendLayer(tmp, layer('PULLED'))
    expect(() => moveLayerToRedo(tmp, 'A')).toThrow(/PULLED/)
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['A', 'PULLED'])
    moveLayerToRedo(tmp, 'PULLED')
    pushRedoLayer(tmp, layer('R2'))
    put(path.join(tmp, OPS_DIR, REDO_DIR), '0009.json', 'PULLED2')
    expect(() => moveRedoToLayers(tmp, 'R2')).toThrow(/PULLED2/)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['PULLED', 'R2', 'PULLED2'])
  })

  it('setRedoAside hides the whole redo history at once and restoreRedoAside brings it back', () => {
    pushRedoLayer(tmp, layer('L1'))
    pushRedoLayer(tmp, layer('L2'))
    const aside = setRedoAside(tmp, 'E') as string
    expect(path.basename(aside)).toMatch(/^redo\.gone\.E-\d+-[0-9a-z]{7,}$/)
    expect(loadRedoLayers(tmp)).toEqual([])
    expect(opsStamp(tmp).key).not.toContain('redo.gone')
    restoreRedoAside(tmp, aside)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1', 'L2'])
    expect(setRedoAside(path.join(tmp, 'nothing'), 'E')).toBeUndefined()
  })

  // Windows refuses a rename onto an existing directory, even an empty one.
  it('restoreRedoAside replaces an empty ops/redo/ and never a populated one', () => {
    pushRedoLayer(tmp, layer('L1'))
    const aside = setRedoAside(tmp, 'E') as string
    fs.mkdirSync(path.join(tmp, OPS_DIR, REDO_DIR))
    restoreRedoAside(tmp, aside)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1'])
    const second = setRedoAside(tmp, 'F') as string
    pushRedoLayer(tmp, layer('NEWER'))
    expect(() => restoreRedoAside(tmp, second)).toThrow()
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['NEWER'])
  })

  it('setRedoAside refuses an id that cannot be part of a folder name, touching nothing', () => {
    pushRedoLayer(tmp, layer('L1'))
    for (const id of ['a/b', 'a\\b', '', 'a b', '..\\x'])
      expect(() => setRedoAside(tmp, id)).toThrow(/cannot name an aside/)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1'])
  })

  // F6: nothing to set aside, so nothing is renamed.
  it('setRedoAside leaves a redo folder with no layer files where it is', () => {
    const redo = path.join(tmp, OPS_DIR, REDO_DIR)
    fs.mkdirSync(redo, { recursive: true })
    fs.writeFileSync(path.join(redo, 'notes.txt'), 'hand note')
    expect(setRedoAside(tmp, 'E')).toBeUndefined()
    expect(fs.existsSync(path.join(redo, 'notes.txt'))).toBe(true)
    expect(fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.startsWith('redo.gone'))).toEqual(
      [],
    )
  })

  // RULE v2: open never restores and never deletes history it cannot prove is garbage.
  describe('sweepRedoAsides', () => {
    const ops = (): string => path.join(tmp, OPS_DIR)
    const names = (prefix: string): string[] =>
      fs.existsSync(ops()) ? fs.readdirSync(ops()).filter(f => f.startsWith(prefix)) : []
    const asides = (): string[] => names('redo.gone')
    const dead = (): string[] => names('redo.dead')
    const tmps = (): string[] => names('').filter(f => f.endsWith('.tmp'))
    /** A pid that is certainly gone: a child that already exited. */
    const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid as number
    /** A pid that is certainly alive and not ours: this test run's parent. */
    const foreignPid = process.ppid
    const ids = (ls: Layer[]): string[] => ls.map(l => l.id)

    /** Stack [A, B, C], redo [R1, R2]; then an edit E sets the redo aside and dies before its commit. */
    function crashedAfterAside(editId = 'E'): {
      aside: string
      staged: ReturnType<typeof stageLayer>
    } {
      for (const id of ['A', 'B', 'C']) appendLayer(tmp, layer(id))
      pushRedoLayer(tmp, layer('R1'))
      pushRedoLayer(tmp, layer('R2'))
      const staged = stageLayer(tmp, layer(editId))
      return { aside: setRedoAside(tmp, editId) as string, staged }
    }
    /** What the aside held, so a test can prove it was not touched. */
    const heldIds = (aside: string): string[] =>
      fs.readdirSync(aside).map(f => JSON.parse(fs.readFileSync(path.join(aside, f), 'utf8')).id)

    // Each state of ops/redo/ after the crash: the aside is kept in all of them.
    const states: Array<[string, () => void]> = [
      ['absent', () => undefined],
      ['empty', () => fs.mkdirSync(path.join(ops(), REDO_DIR))],
      ['populated by a later undo', () => pushRedoLayer(tmp, layer('NEWER'))],
      [
        'holding only non-json files',
        () => {
          fs.mkdirSync(path.join(ops(), REDO_DIR))
          fs.writeFileSync(path.join(ops(), REDO_DIR, 'notes.txt'), 'mine')
        },
      ],
    ]
    for (const [state, arrange] of states) {
      it(`keeps an unproven aside, hides it from load and opsStamp, with ops/redo ${state}`, () => {
        const { aside } = crashedAfterAside()
        arrange()
        const redoBefore = fs.existsSync(path.join(ops(), REDO_DIR))
          ? loadRedoLayers(tmp).map(l => l.id)
          : []

        sweepRedoAsides(tmp)

        expect(asides()).toEqual([path.basename(aside)])
        expect(heldIds(aside)).toEqual(['R1', 'R2'])
        expect(ids(loadLayers(tmp))).toEqual(['A', 'B', 'C'])
        expect(fs.existsSync(path.join(ops(), REDO_DIR)) ? ids(loadRedoLayers(tmp)) : []).toEqual(
          redoBefore,
        )
        expect(opsStamp(tmp).key).not.toContain('redo.gone')
        expect(tmps()).toEqual([]) // our own abandoned temp is not a layer and goes
        expect(dead()).toEqual([])
      })
    }

    it('keeps two unproven asides', () => {
      const { aside: first } = crashedAfterAside('E')
      pushRedoLayer(tmp, layer('R3'))
      const second = setRedoAside(tmp, 'F') as string
      sweepRedoAsides(tmp)
      expect(asides().sort()).toEqual([path.basename(first), path.basename(second)].sort())
      expect(heldIds(first)).toEqual(['R1', 'R2'])
      expect(heldIds(second)).toEqual(['R3'])
    })

    it('drops an aside whose id is in ops/, via redo.dead, leaving stack and redo as they are', () => {
      const { aside, staged } = crashedAfterAside()
      commitLayer(staged)
      sweepRedoAsides(tmp)
      expect(asides()).toEqual([])
      expect(dead()).toEqual([])
      expect(fs.existsSync(aside)).toBe(false)
      expect(ids(loadLayers(tmp))).toEqual(['A', 'B', 'C', 'E'])
      expect(loadRedoLayers(tmp)).toEqual([])
    })

    it('drops an aside whose id is only in ops/redo/ (committed, then undone)', () => {
      const { aside, staged } = crashedAfterAside()
      commitLayer(staged)
      moveLayerToRedo(tmp, 'E')
      sweepRedoAsides(tmp)
      expect(fs.existsSync(aside)).toBe(false)
      expect(ids(loadLayers(tmp))).toEqual(['A', 'B', 'C'])
      expect(ids(loadRedoLayers(tmp))).toEqual(['E'])
    })

    it('proves by the id in the file with high layer numbers (0003 and 10000), not the file name', () => {
      put(ops(), '0003.json', 'X3')
      put(ops(), '10000.json', 'X10000')
      pushRedoLayer(tmp, layer('R1'))
      pushRedoLayer(tmp, layer('R2'))
      const a = setRedoAside(tmp, 'X10000') as string
      pushRedoLayer(tmp, layer('R3'))
      pushRedoLayer(tmp, layer('R4'))
      const b = setRedoAside(tmp, 'X3') as string
      pushRedoLayer(tmp, layer('R5'))
      const c = setRedoAside(tmp, '10000') as string // a NAME that is a file name, not an id
      sweepRedoAsides(tmp)
      expect(fs.existsSync(a)).toBe(false)
      expect(fs.existsSync(b)).toBe(false)
      expect(fs.existsSync(c)).toBe(true)
    })

    // M15 witness: the key is the real layer id, not a constant. Only E committed here.
    it('drops only the aside whose own id committed', () => {
      const { aside: forE, staged } = crashedAfterAside('E')
      commitLayer(staged)
      pushRedoLayer(tmp, layer('R9'))
      const forF = setRedoAside(tmp, 'F') as string
      sweepRedoAsides(tmp)
      expect(fs.existsSync(forE)).toBe(false)
      expect(fs.existsSync(forF)).toBe(true)
    })

    it('reads a UUID layer id (hyphens) back out of the aside name', () => {
      const id = `edit-${randomUUID()}`
      appendLayer(tmp, layer(id))
      pushRedoLayer(tmp, layer('R1'))
      const aside = setRedoAside(tmp, id) as string
      pushRedoLayer(tmp, layer('R2'))
      const other = setRedoAside(tmp, `edit-${randomUUID()}`) as string
      sweepRedoAsides(tmp)
      expect(fs.existsSync(aside)).toBe(false)
      expect(fs.existsSync(other)).toBe(true)
    })

    it('finishes the delete of a half-deleted redo.dead folder, always', () => {
      const d = path.join(ops(), `redo.dead.E-${process.pid}-0000abc`)
      fs.mkdirSync(d, { recursive: true })
      fs.writeFileSync(path.join(d, '0001.json'), layerText('R2'))
      const foreign = path.join(ops(), `redo.dead.F-${foreignPid}-0000abc`)
      fs.mkdirSync(foreign)
      sweepRedoAsides(tmp)
      expect(dead()).toEqual([])
    })

    it('skips an aside and a temp whose pid is a live other process', () => {
      const { aside, staged } = crashedAfterAside()
      commitLayer(staged) // proven
      const foreignAside = path.join(ops(), `redo.gone.E-${foreignPid}-0000abc`)
      fs.renameSync(aside, foreignAside)
      const foreignTmp = path.join(ops(), `0007.json.${foreignPid}.tmp`)
      fs.writeFileSync(foreignTmp, 'half')
      sweepRedoAsides(tmp)
      expect(fs.existsSync(foreignAside)).toBe(true)
      expect(fs.existsSync(foreignTmp)).toBe(true)
    })

    it('deletes a temp of a dead pid or of ours, and a proven aside of a dead pid', () => {
      const { aside, staged } = crashedAfterAside()
      commitLayer(staged)
      const pid = deadPid()
      const deadAside = path.join(ops(), `redo.gone.E-${pid}-0000abc`)
      fs.renameSync(aside, deadAside)
      fs.writeFileSync(path.join(ops(), `0007.json.${pid}.tmp`), 'half')
      fs.writeFileSync(path.join(ops(), `0008.json.${process.pid}.tmp`), 'half')
      sweepRedoAsides(tmp)
      expect(tmps()).toEqual([])
      expect(fs.existsSync(deadAside)).toBe(false)
    })

    // Proof scope: a temp is not a committed layer, whatever it holds.
    it('keeps the aside when only a temp (no final file) holds the edit id', () => {
      const { aside, staged } = crashedAfterAside()
      expect(fs.existsSync(staged.tmp)).toBe(true)
      sweepRedoAsides(tmp)
      expect(fs.existsSync(staged.tmp)).toBe(false) // ours: swept
      expect(fs.existsSync(aside)).toBe(true)
      // A live process's temp holding the id is left, and still proves nothing.
      const other = path.join(ops(), `0003.json.${foreignPid}.tmp`)
      fs.writeFileSync(other, layerText('E'))
      sweepRedoAsides(tmp)
      expect(fs.existsSync(other)).toBe(true)
      expect(fs.existsSync(aside)).toBe(true)
    })

    it('never counts a file that is not an exact NNNN.json holding the id, or any file inside an aside', () => {
      const { aside } = crashedAfterAside()
      fs.writeFileSync(path.join(ops(), 'draft.json'), layerText('E'))
      fs.writeFileSync(path.join(ops(), '0003.json.bak'), layerText('E'))
      fs.writeFileSync(path.join(ops(), '0003.json.json'), layerText('E'))
      fs.mkdirSync(path.join(ops(), 'sub'))
      fs.writeFileSync(path.join(ops(), 'sub', '0000.json'), layerText('E'))
      fs.writeFileSync(path.join(aside, '0000.json'), layerText('E')) // an aside holding its own id
      sweepRedoAsides(tmp)
      expect(fs.existsSync(aside)).toBe(true)
    })

    it('never counts malformed layer files, or the file name, as proof', () => {
      const { aside } = crashedAfterAside()
      // Not an id from JSON: broken JSON, no id, id of another type, a non-object.
      fs.writeFileSync(path.join(ops(), '0003.json'), '{"id": "E", "label":')
      fs.writeFileSync(path.join(ops(), '0004.json'), '{"label": "E"}')
      fs.writeFileSync(path.join(ops(), '0005.json'), '{"id": 3, "label": "E", "ops": []}')
      fs.writeFileSync(path.join(ops(), '0006.json'), '["E"]')
      fs.mkdirSync(path.join(ops(), REDO_DIR), { recursive: true })
      fs.writeFileSync(path.join(ops(), REDO_DIR, '0000.json'), 'not json')
      const e = setRedoAside(tmp, 'G') as string
      sweepRedoAsides(tmp)
      expect(fs.existsSync(e)).toBe(true)
      expect(fs.existsSync(aside)).toBe(true)
    })

    it('keeps an aside in the older NNNN shape and one with the removed clear key, even with a layer of that name', () => {
      put(ops(), '0003.json', '0003')
      put(ops(), '0004.json', 'clear')
      const old = path.join(ops(), `redo.gone.0003-${process.pid}-0000abc`)
      const clear = path.join(ops(), `redo.gone.clear-${process.pid}-0000abc`)
      for (const d of [old, clear]) {
        fs.mkdirSync(d)
        put(d, '0000.json', 'R1')
      }
      sweepRedoAsides(tmp)
      expect(asides().sort()).toEqual([path.basename(clear), path.basename(old)].sort())
    })

    it('never touches a folder or file a user may have named, or a redo that is a file', () => {
      fs.mkdirSync(ops(), { recursive: true })
      put(ops(), '0000.json', 'E')
      const kept = [
        'redo.gone-notes.txt',
        'redo.gone-notes',
        'redo.gone.x-mine',
        'redo.gone.E-mine',
        'redo.gone.E-1-mine',
        'redo.dead-notes',
        'redo.dead.x-mine',
        'redo.dead.E-1-mine',
      ]
      for (const n of kept) {
        if (n.endsWith('.txt')) fs.writeFileSync(path.join(ops(), n), 'mine')
        else {
          fs.mkdirSync(path.join(ops(), n))
          put(path.join(ops(), n), '0000.json', 'R1')
        }
      }
      fs.writeFileSync(
        path.join(ops(), `redo.gone.E-${process.pid}-0000abc`),
        'a file, not a directory',
      )
      fs.writeFileSync(path.join(ops(), `redo.dead.E-${process.pid}-0000abc`), 'a file too')
      sweepRedoAsides(tmp)
      expect(fs.readdirSync(ops()).sort()).toEqual(
        [
          '0000.json',
          ...kept,
          `redo.gone.E-${process.pid}-0000abc`,
          `redo.dead.E-${process.pid}-0000abc`,
        ].sort(),
      )
      expect(fs.existsSync(path.join(ops(), 'redo.gone.x-mine', '0000.json'))).toBe(true)
    })

    it('does not throw, and touches nothing, when ops/redo is a file', () => {
      appendLayer(tmp, layer('A'))
      fs.writeFileSync(path.join(ops(), REDO_DIR), 'a file')
      const aside = path.join(ops(), `redo.gone.A-${process.pid}-0000abc`)
      fs.mkdirSync(aside)
      put(aside, '0000.json', 'R1')
      expect(() => sweepRedoAsides(tmp)).not.toThrow()
      expect(fs.readFileSync(path.join(ops(), REDO_DIR), 'utf8')).toBe('a file')
      expect(fs.existsSync(aside)).toBe(false) // A is committed in ops/, so proven
    })

    it('removes only a temp of the exact generated shape', () => {
      fs.mkdirSync(ops(), { recursive: true })
      for (const n of ['0003.json.4242.tmp', 'draft.json.4242.tmp', '0003.json.tmp', 'x.tmp'])
        fs.writeFileSync(path.join(ops(), n), 'x')
      // 4242 may be live on this machine; only a dead or our pid is swept, so use ours.
      fs.writeFileSync(path.join(ops(), `0004.json.${process.pid}.tmp`), 'x')
      sweepRedoAsides(tmp)
      expect(
        fs
          .readdirSync(ops())
          .filter(f => !f.includes('4242'))
          .sort(),
      ).toEqual(['0003.json.tmp', 'x.tmp'])
    })

    it('keeps non-layer names ending .<our pid>.tmp, and temps of pid 0 or an unsafe pid', () => {
      // kill reports every pid gone, so only the explicit guard keeps these two.
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' })
      })
      try {
        fs.mkdirSync(ops(), { recursive: true })
        const kept = [
          `draft.json.${process.pid}.tmp`,
          `0003.json.${process.pid}.bak.tmp`,
          `notes.${process.pid}.tmp`,
          '0003.json.0.tmp',
          '0004.json.99999999999999999999.tmp',
        ]
        for (const n of kept) fs.writeFileSync(path.join(ops(), n), 'x')
        fs.writeFileSync(path.join(ops(), `0005.json.${process.pid}.tmp`), 'x')
        fs.writeFileSync(path.join(ops(), '0006.json.4242.tmp'), 'x') // a plain dead pid IS swept
        sweepRedoAsides(tmp)
        expect(fs.readdirSync(ops()).sort()).toEqual([...kept].sort())
      } finally {
        kill.mockRestore()
      }
    })

    // The generated shape of a dead folder is owned by HackBench, even if a user typed it.
    it('deletes a redo.dead folder of the exact generated shape, whoever made it', () => {
      fs.mkdirSync(ops(), { recursive: true })
      const d = path.join(ops(), 'redo.dead.x-4242-abcdefg')
      fs.mkdirSync(d)
      put(d, '0000.json', 'R1')
      sweepRedoAsides(tmp)
      expect(fs.existsSync(d)).toBe(false)
    })

    it('does not restore on open, whichever way the folders stand', () => {
      const { aside } = crashedAfterAside()
      sweepRedoAsides(tmp)
      expect(fs.existsSync(path.join(ops(), REDO_DIR))).toBe(false)
      expect(fs.existsSync(aside)).toBe(true)
    })
  })

  // The applied area must load before anything is deleted for being a duplicate.
  it('dropRedoDuplicates removes only byte-identical redo copies of the named applied ids', () => {
    appendLayer(tmp, layer('A'))
    pushRedoLayer(tmp, layer('X'))
    pushRedoLayer(tmp, layer('A'))
    expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
    expect(dropRedoDuplicates(tmp, new Set()).size).toBe(0)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
  })

  describe('dropRedoDuplicates: same layer by parsed content, else kept aside', () => {
    const redoDirPath = (): string => path.join(tmp, OPS_DIR, REDO_DIR)
    const keptDirs = (): string[] =>
      fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.startsWith('redo.kept.'))
    const redoNames = (): string[] =>
      fs.existsSync(redoDirPath()) ? fs.readdirSync(redoDirPath()) : []
    /** Writes `text` as the next redo file, as a pulled copy would arrive. */
    const putRedo = (text: string | Buffer): string => {
      fs.mkdirSync(redoDirPath(), { recursive: true })
      const n = String(redoNames().length).padStart(4, '0')
      const file = path.join(redoDirPath(), `${n}.json`)
      fs.writeFileSync(file, text)
      return file
    }
    const A = (): string => JSON.stringify(layer('A'), null, 2)

    it('keeps and hides a same-id copy with different content, in redo.kept, and the rest still works', () => {
      appendLayer(tmp, layer('A'))
      pushRedoLayer(tmp, layer('X'))
      const other: Layer = { ...layer('A'), label: 'a different history' }
      const file = putRedo(JSON.stringify(other))
      const before = fs.readFileSync(file)
      expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
      expect(fs.existsSync(file)).toBe(false)
      const kept = keptDirs()
      expect(kept).toHaveLength(1)
      expect(kept[0]).toMatch(new RegExp(`^redo\\.kept\\.0001\\.json-${process.pid}-[0-9a-z]{7,}$`))
      expect(fs.readFileSync(path.join(tmp, OPS_DIR, kept[0], '0001.json')).equals(before)).toBe(
        true,
      )
      // load, stamp and sweep ignore the folder; undo/redo of the rest works.
      const stamp = opsStamp(tmp)
      sweepRedoAsides(tmp)
      expect(opsStamp(tmp)).toEqual(stamp)
      expect(keptDirs()).toEqual(kept)
      moveRedoToLayers(tmp, 'X')
      expect(loadLayers(tmp).map(l => l.id)).toEqual(['A', 'X'])
      moveLayerToRedo(tmp, 'X')
      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
    })

    it.each([
      ['CRLF and indentation', () => A().replace(/\n/g, '\r\n')],
      ['a BOM', () => '\uFEFF' + A()],
      [
        'reordered keys',
        () => {
          const l = layer('A')
          return JSON.stringify({ ops: 'ops' in l ? l.ops : [], label: l.label, id: 'A' })
        },
      ],
      ['trailing whitespace', () => A() + '\n\n  '],
    ])(
      'deletes a copy that differs only by %s, and the redo below it stays redoable',
      (_n, text) => {
        appendLayer(tmp, layer('A'))
        pushRedoLayer(tmp, layer('R'))
        putRedo(text())
        expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
        expect(redoNames()).toHaveLength(1)
        expect(keptDirs()).toEqual([])
        expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['R'])
        moveRedoToLayers(tmp, 'R')
      },
    )

    it('deletes the applied bytes plus a trailing newline', () => {
      appendLayer(tmp, layer('A'))
      const applied = path.join(
        tmp,
        OPS_DIR,
        fs.readdirSync(path.join(tmp, OPS_DIR)).find(f => f.endsWith('.json')) as string,
      )
      putRedo(fs.readFileSync(applied, 'utf8') + '\n')
      dropRedoDuplicates(tmp, new Set(['A']))
      expect(redoNames()).toEqual([])
      expect(keptDirs()).toEqual([])
    })

    it('deletes a copy of a gfx layer, and keeps a gfx copy with different pixels', () => {
      const gfx = (v: number): Layer => ({
        id: 'G',
        label: 'g',
        kind: 'gfx',
        chars: [{ file: 1, tile: 2, pixels: [{ x: 0, y: 0, value: v }] }],
      })
      appendLayer(tmp, gfx(1))
      putRedo(JSON.stringify(gfx(1), null, 4))
      dropRedoDuplicates(tmp, new Set(['G']))
      expect(redoNames()).toEqual([])
      putRedo(JSON.stringify(gfx(2)))
      dropRedoDuplicates(tmp, new Set(['G']))
      expect(redoNames()).toEqual([])
      expect(keptDirs()).toHaveLength(1)
    })

    it('never treats a copy that fails to parse or validate as the same layer: kept and hidden', () => {
      appendLayer(tmp, layer('A'))
      const broken = putRedo(JSON.stringify({ id: 'A', label: 'x' })) // parses, no ops
      dropRedoDuplicates(tmp, new Set(['A']))
      expect(fs.existsSync(broken)).toBe(false)
      expect(keptDirs()).toHaveLength(1)
      // Not JSON at all: no id to match, so it is not touched and not deleted.
      const junk = putRedo('{ not json')
      dropRedoDuplicates(tmp, new Set(['A']))
      expect(fs.readFileSync(junk, 'utf8')).toBe('{ not json')
    })

    it('never counts an applied file that is not a layer as the same: kept', () => {
      appendLayer(tmp, layer('A'))
      const applied = path.join(tmp, OPS_DIR, '0000.json')
      const same = putRedo(fs.readFileSync(applied))
      fs.writeFileSync(applied, '{ broken')
      dropRedoDuplicates(tmp, new Set(['A'])) // ids say A loaded, but no file proves it
      expect(fs.existsSync(same)).toBe(false) // never deleted: moved aside
      expect(keptDirs()).toHaveLength(1)
    })

    it('a failed unlink deletes nothing and still hides the id', () => {
      appendLayer(tmp, layer('A'))
      const file = putRedo(A())
      fsFault.hook = call => {
        if (call === 'unlinkSync') throw new Error('locked')
      }
      try {
        expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      } finally {
        fsFault.hook = null
      }
      expect(fs.existsSync(file)).toBe(true)
    })

    it('a failed move leaves the original in place, deletes nothing, and still hides the id', () => {
      appendLayer(tmp, layer('A'))
      const file = putRedo(JSON.stringify({ ...layer('A'), label: 'other' }))
      const before = fs.readFileSync(file)
      const calls: string[] = []
      fsFault.hook = call => {
        calls.push(call)
        if (call === 'renameSync') throw Object.assign(new Error('nope'), { code: 'EXDEV' })
      }
      try {
        expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      } finally {
        fsFault.hook = null
      }
      expect(calls).not.toContain('unlinkSync')
      expect(fs.readFileSync(file).equals(before)).toBe(true)
      expect(keptDirs()).toEqual([]) // the empty folder it made is removed
    })

    it('a failure to create the folder keeps the original in place', () => {
      appendLayer(tmp, layer('A'))
      const file = putRedo(JSON.stringify({ ...layer('A'), label: 'other' }))
      fsFault.hook = call => {
        if (call === 'mkdirSync') throw Object.assign(new Error('denied'), { code: 'EACCES' })
      }
      try {
        expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      } finally {
        fsFault.hook = null
      }
      expect(fs.existsSync(file)).toBe(true)
    })

    it('never overwrites an earlier kept copy: a taken folder name gets another', () => {
      appendLayer(tmp, layer('A'))
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
      try {
        const first = putRedo(JSON.stringify({ ...layer('A'), label: 'one' }))
        dropRedoDuplicates(tmp, new Set(['A']))
        expect(fs.existsSync(first)).toBe(false)
        const keptFirst = keptDirs()
        const bytes = fs.readFileSync(path.join(tmp, OPS_DIR, keptFirst[0], '0000.json'))
        // Same name, pid and clock: the generated folder name collides.
        putRedo(JSON.stringify({ ...layer('A'), label: 'two' }))
        dropRedoDuplicates(tmp, new Set(['A']))
        const all = keptDirs()
        expect(all).toHaveLength(2)
        expect(
          fs.readFileSync(path.join(tmp, OPS_DIR, keptFirst[0], '0000.json')).equals(bytes),
        ).toBe(true)
        for (const d of all)
          expect(fs.readdirSync(path.join(tmp, OPS_DIR, d))).toEqual(['0000.json'])
      } finally {
        now.mockRestore()
      }
    })

    // Red only under the mutant that drops the key-count check in sameJson: it makes an
    // applied-subset-of-redo pair compare equal.
    it('keeps a redo copy that is a strict superset of the applied layer', () => {
      appendLayer(tmp, layer('A'))
      const file = putRedo(JSON.stringify({ ...layer('A'), kind: 'ops', chars: [] }))
      expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      expect(fs.existsSync(file)).toBe(false)
      expect(keptDirs()).toHaveLength(1)
    })

    // Reverse direction: the applied layer has the extra key and the redo copy lacks it. Red
    // only under the mutant that drops the key-count check and swaps the arguments.
    it('keeps a redo copy that is a strict subset of the applied layer', () => {
      appendLayer(tmp, layer('A'))
      const applied = path.join(tmp, OPS_DIR, '0000.json')
      const l = layer('A')
      const ops = 'ops' in l ? l.ops : []
      fs.writeFileSync(applied, JSON.stringify({ id: 'A', label: l.label, ops, extra: 1 }))
      const file = putRedo(JSON.stringify({ id: 'A', label: l.label, ops }))
      expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      expect(fs.existsSync(applied)).toBe(true)
      expect(fs.existsSync(file)).toBe(false)
      expect(keptDirs()).toHaveLength(1)
    })

    // Same mutant story: without the Array.isArray check, [X] and {"0": X} compare equal.
    it('keeps a redo copy whose ops object has the applied array as its only index keys', () => {
      appendLayer(tmp, layer('A'))
      const l = layer('A')
      const x = 'ops' in l ? l.ops[0] : undefined
      const file = putRedo(JSON.stringify({ id: 'A', label: l.label, ops: { '0': x } }))
      dropRedoDuplicates(tmp, new Set(['A']))
      expect(fs.existsSync(file)).toBe(false)
      expect(keptDirs()).toHaveLength(1)
    })

    it('ignores an empty redo.kept folder left by a crash, and never deletes it', () => {
      appendLayer(tmp, layer('A'))
      pushRedoLayer(tmp, layer('R'))
      const empty = path.join(tmp, OPS_DIR, 'redo.kept.0000.json-4242-0abcdef')
      fs.mkdirSync(empty)
      const stamp = opsStamp(tmp)
      expect(loadLayers(tmp).map(l => l.id)).toEqual(['A'])
      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['R'])
      sweepRedoAsides(tmp)
      expect(opsStamp(tmp)).toEqual(stamp)
      expect(fs.existsSync(empty)).toBe(true)
      expect(fs.readdirSync(empty)).toEqual([])
    })

    it('treats a comparison that throws on pathological nesting as not the same: kept, nothing deleted', () => {
      // Depends on the default V8 stack limit: the depth far exceeds what any realistic
      // --stack-size would survive, so the recursive comparison overflows and throws.
      appendLayer(tmp, layer('A'))
      const depth = 200_000
      const deep = '['.repeat(depth) + ']'.repeat(depth)
      const text = `{"id":"A","label":"deep","ops":[],"deep":${deep}}`
      const applied = path.join(tmp, OPS_DIR, '0000.json')
      fs.writeFileSync(applied, text)
      const file = putRedo(text)
      expect([...dropRedoDuplicates(tmp, new Set(['A']))]).toEqual(['A'])
      expect(fs.existsSync(applied)).toBe(true)
      expect(fs.existsSync(file)).toBe(false)
      const kept = keptDirs()
      expect(kept).toHaveLength(1)
      expect(fs.existsSync(path.join(tmp, OPS_DIR, kept[0], '0000.json'))).toBe(true)
    })

    it('does nothing for an id that is not applied, whatever else is in redo', () => {
      appendLayer(tmp, layer('A'))
      pushRedoLayer(tmp, layer('X'))
      expect(dropRedoDuplicates(tmp, new Set(['A'])).size).toBe(0)
      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
    })
  })

  // Documented placement: numbers by value (leading zeros ignored), then any
  // other .json by name.
  it('orders by numeric value with leading zeros, and non-numeric names after the numbers', () => {
    const area = path.join(tmp, OPS_DIR)
    put(area, '10.json', 'T10')
    put(area, '0002.json', 'T2')
    put(area, 'abc.json', 'ABC')
    put(area, '0000.json', 'T0')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['T0', 'T2', 'T10', 'ABC'])
    appendLayer(tmp, layer('NEXT'))
    expect(opsNames()).toContain('0011.json')
  })
})
