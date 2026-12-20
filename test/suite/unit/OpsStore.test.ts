/**
 * Persisting a WorkingRom's edit layers under a project's `ops/` directory.
 * Fully committed: `old` travels with `address` and `new` (docs/glossary.md,
 * "Op"), so a layer file is self-contained and portable across machines.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  appendLayer,
  clearRedo,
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
  popLayer,
  popRedoLayer,
  pushRedoLayer,
  opsStamp,
  OPS_DIR,
  REDO_DIR,
} from '../../../src/project/OpsStore'
import { Layer } from '../../../src/project/WorkingRom'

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

  it('pop removes only the most recently appended layer', () => {
    appendLayer(tmp, layer('L1'))
    appendLayer(tmp, layer('L2'))
    popLayer(tmp, 'L2')
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L1'])
  })

  // The caller names the layer it just took off in memory. A top file that is
  // not that layer (a `git pull` landed one on top) belongs to someone else.
  it('pop refuses, and deletes nothing, when the top file is not the named layer', () => {
    appendLayer(tmp, layer('L1'))
    appendLayer(tmp, layer('PULLED'))
    expect(() => popLayer(tmp, 'L1')).toThrow(/PULLED/)
    expect(loadLayers(tmp).map(l => l.id)).toEqual(['L1', 'PULLED'])
  })

  it('popping an empty stack refuses: the named layer is not on disk', () => {
    expect(() => popLayer(tmp, 'L1')).toThrow()
    expect(loadLayers(tmp)).toEqual([])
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

  it('popRedoLayer removes only the most recently undone layer', () => {
    pushRedoLayer(tmp, layer('L2'))
    pushRedoLayer(tmp, layer('L1'))
    popRedoLayer(tmp, 'L1')
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L2'])
  })

  it('popRedoLayer refuses, and deletes nothing, when the top file is not the named layer', () => {
    pushRedoLayer(tmp, layer('L1'))
    pushRedoLayer(tmp, layer('PULLED'))
    expect(() => popRedoLayer(tmp, 'L1')).toThrow(/PULLED/)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1', 'PULLED'])
  })

  it('popping an empty redo stack refuses: the named layer is not on disk', () => {
    expect(() => popRedoLayer(tmp, 'L1')).toThrow()
    expect(loadRedoLayers(tmp)).toEqual([])
  })

  it('clearRedo empties the redo area, and is safe when there is none', () => {
    expect(() => clearRedo(tmp)).not.toThrow()
    pushRedoLayer(tmp, layer('L1'))
    pushRedoLayer(tmp, layer('L2'))
    clearRedo(tmp)
    expect(loadRedoLayers(tmp)).toEqual([])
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

  it('setRedoAside hides the whole redo history at once and restoreRedoAside brings it back', () => {
    pushRedoLayer(tmp, layer('L1'))
    pushRedoLayer(tmp, layer('L2'))
    const staged = stageLayer(tmp, layer('E'))
    const aside = setRedoAside(tmp, staged) as string
    expect(loadRedoLayers(tmp)).toEqual([])
    expect(opsStamp(tmp).key).not.toContain('redo.gone')
    restoreRedoAside(tmp, aside)
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1', 'L2'])
    expect(setRedoAside(path.join(tmp, 'nothing'), staged)).toBeUndefined()
  })

  // F6: nothing to set aside, so nothing is renamed.
  it('setRedoAside leaves a redo folder with no layer files where it is', () => {
    const redo = path.join(tmp, OPS_DIR, REDO_DIR)
    fs.mkdirSync(redo, { recursive: true })
    fs.writeFileSync(path.join(redo, 'notes.txt'), 'hand note')
    const staged = stageLayer(tmp, layer('E'))
    expect(setRedoAside(tmp, staged)).toBeUndefined()
    expect(fs.existsSync(path.join(redo, 'notes.txt'))).toBe(true)
    expect(fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.startsWith('redo.gone'))).toEqual(
      [],
    )
  })

  // F1: the aside is the only copy of the redo history until its edit commits.
  describe('sweepRedoAsides', () => {
    const asides = (): string[] =>
      fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.startsWith('redo.gone'))

    it('puts the redo history back when its edit never committed (crash after the aside)', () => {
      pushRedoLayer(tmp, layer('L1'))
      pushRedoLayer(tmp, layer('L2'))
      const staged = stageLayer(tmp, layer('E'))
      setRedoAside(tmp, staged) // crash here: no commit, no restore
      expect(loadRedoLayers(tmp)).toEqual([])

      sweepRedoAsides(tmp)

      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['L1', 'L2'])
      expect(loadLayers(tmp)).toEqual([])
      expect(asides()).toEqual([])
      // The abandoned temp is not a layer and goes too (F5).
      expect(fs.readdirSync(path.join(tmp, OPS_DIR)).filter(f => f.endsWith('.tmp'))).toEqual([])
    })

    it('drops the aside once its edit committed (crash before the delete)', () => {
      pushRedoLayer(tmp, layer('L1'))
      const staged = stageLayer(tmp, layer('E'))
      setRedoAside(tmp, staged)
      commitLayer(staged)

      sweepRedoAsides(tmp)

      expect(loadRedoLayers(tmp)).toEqual([])
      expect(loadLayers(tmp).map(l => l.id)).toEqual(['E'])
      expect(asides()).toEqual([])
    })

    it('drops the aside rather than replace a redo folder that exists again', () => {
      pushRedoLayer(tmp, layer('OLD'))
      const staged = stageLayer(tmp, layer('E'))
      setRedoAside(tmp, staged)
      pushRedoLayer(tmp, layer('NEWER')) // redo/ is back, with different content

      sweepRedoAsides(tmp)

      expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['NEWER'])
      expect(asides()).toEqual([])
    })

    // F4: only the exact generated shape, and only directories.
    it('leaves a file or folder that merely starts with redo.gone', () => {
      const ops = path.join(tmp, OPS_DIR)
      fs.mkdirSync(ops, { recursive: true })
      fs.writeFileSync(path.join(ops, 'redo.gone-notes.txt'), 'mine')
      fs.mkdirSync(path.join(ops, 'redo.gone-by-hand'))
      fs.writeFileSync(path.join(ops, 'redo.gone.0001-1-abc'), 'a file, not a directory')
      sweepRedoAsides(tmp)
      expect(fs.readdirSync(ops).sort()).toEqual([
        'redo.gone-by-hand',
        'redo.gone-notes.txt',
        'redo.gone.0001-1-abc',
      ])
    })

    it('removes only a temp of the exact generated shape', () => {
      const ops = path.join(tmp, OPS_DIR)
      fs.mkdirSync(ops, { recursive: true })
      for (const n of ['0003.json.4242.tmp', 'draft.json.4242.tmp', '0003.json.tmp', 'x.tmp'])
        fs.writeFileSync(path.join(ops, n), 'x')
      sweepRedoAsides(tmp)
      expect(fs.readdirSync(ops).sort()).toEqual(['0003.json.tmp', 'draft.json.4242.tmp', 'x.tmp'])
    })
  })

  // The applied area must load before anything is deleted for being a duplicate.
  it('dropRedoDuplicates removes only the redo copies of the named applied ids', () => {
    pushRedoLayer(tmp, layer('X'))
    pushRedoLayer(tmp, layer('A'))
    dropRedoDuplicates(tmp, new Set(['A']))
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
    dropRedoDuplicates(tmp, new Set())
    expect(loadRedoLayers(tmp).map(l => l.id)).toEqual(['X'])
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
