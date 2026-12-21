/**
 * Persists a WorkingRom's edit layers under a project's `ops/` directory.
 *
 * One file per layer, named by a zero-padded stack index so directory order
 * IS stack order with no separate manifest to drift from it. Each file holds
 * `{ id, label, ops }`, hand-formatted so every op sits on its own line -
 * that is the reviewable unit, and a diff should show exactly the ops that
 * changed.
 *
 * Fully committed: `old`, `address` and `new` are all cartridge-derived hex
 * words (2-3 bytes each), not raw bytes, and carrying `old` is what makes a
 * layer stack portable - a collaborator who clones the project gets working
 * undo without needing the same machine that made the edit. This is a
 * deliberate exception to "no ROM-derived bytes in git": see docs/testing.md
 * and CLAUDE.md's copyright rule, which this trades off in the owner's
 * favour for a few bytes of hex text, not for cartridge images.
 *
 * Layers `undo` takes back off the stack are not deleted: they move to
 * `ops/redo/`, same format and same naming, so a redo survives closing the
 * project. It nests INSIDE `ops/` so everything op-shaped lives under one
 * directory, and the applied-stack reader is unaffected because it filters to
 * `.json` and a directory is not one.
 *
 * `.hbproj` projects predating this feature have no `ops/` directory; reading
 * one back is simply an empty stack, not an error.
 */
import * as fs from 'fs'
import * as path from 'path'
import { Layer, Op } from './WorkingRom'
import { renameWithRetry, writeTempFile } from './atomicWrite'
import type { GfxCharEdit } from '../rom/GfxLayer'

export const OPS_DIR = 'ops'
/** The undone-layer area, nested inside `ops/`. */
export const REDO_DIR = 'redo'

function opsDir(projectDirectory: string): string {
  return path.join(projectDirectory, OPS_DIR)
}

function redoDir(projectDirectory: string): string {
  return path.join(opsDir(projectDirectory), REDO_DIR)
}

const NUMBERED = /^(\d+)\.json$/

/** Digits without leading zeros: an exact numeric key at any length. */
const digitsOf = (name: string): string | undefined => {
  const m = NUMBERED.exec(name)
  return m ? m[1].replace(/^0+(?=\d)/, '') : undefined
}

/**
 * Stack order: numbered names by value, so `10000.json` follows `9999.json`
 * (a plain text sort puts it between `1000` and `1001`), then any other
 * `.json` by name, as a hand-placed file always sorted after the digits.
 */
function compareLayerNames(a: string, b: string): number {
  const x = digitsOf(a)
  const y = digitsOf(b)
  if (x !== undefined && y !== undefined) {
    return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0) || (a < b ? -1 : a > b ? 1 : 0)
  }
  if (x !== undefined) return -1
  if (y !== undefined) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Layer files in one area, in stack order. A subdirectory has no extension.
 * Only "no such directory" reads as an empty area: any other failure
 * (permissions, a file where the folder should be) throws, because treating
 * it as empty made the next layer take index 0000 and replace layer 0.
 */
function layerFiles(dir: string): string[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return names.filter(f => f.endsWith('.json')).sort(compareLayerNames)
}

/**
 * The file name for the next layer in `dir`: one past the HIGHEST numbered
 * file, not the file count, so a gap (a hand edit, a merge) cannot make the
 * next write land on an existing layer. Padded to at least 4 digits, which
 * is what existing projects use; a 5th digit simply makes the name longer.
 */
function nextLayerName(dir: string): string {
  let max = -1n
  for (const f of layerFiles(dir)) {
    const d = digitsOf(f)
    if (d !== undefined && BigInt(d) > max) max = BigInt(d)
  }
  return `${String(max + 1n).padStart(4, '0')}.json`
}

/** Refuses a destination that exists, so a move or commit never replaces a layer. */
function requireAbsent(file: string): void {
  if (fs.existsSync(file)) throw new Error(`${file} already exists; refusing to replace a layer`)
}

/**
 * One op per line, valid JSON: `JSON.parse` reads it back unchanged. A gfx
 * layer holds one pixel per line instead, and only the pixels the user
 * changed, so it carries no artwork the user did not draw.
 */
function formatLayerFile(layer: Layer): string {
  const head = `{\n  "id": ${JSON.stringify(layer.id)},\n  "label": ${JSON.stringify(layer.label)},\n`
  if (layer.kind === 'unreadable')
    throw new Error(`${layer.id} was never read, so it cannot be written`)
  if (layer.kind === 'gfx') {
    const chars = layer.chars
      .map(c => {
        const lines = c.pixels.map(p => `        ${JSON.stringify(pixel(p))}`).join(',\n')
        return `    {\n      "file": ${c.file},\n      "tile": ${c.tile},\n      "pixels": [\n${lines}\n      ]\n    }`
      })
      .join(',\n')
    return head + `  "kind": "gfx",\n  "chars": [\n${chars}\n  ]\n}\n`
  }
  const opLines = layer.ops.map(o => `    ${JSON.stringify(o)}`).join(',\n')
  return head + `  "ops": [\n${opLines}\n  ]\n` + `}\n`
}

function pixel(p: { x: number; y: number; value: number }): {
  x: number
  y: number
  value: number
} {
  return { x: p.x, y: p.y, value: p.value }
}

const isInt = (v: unknown): boolean => Number.isInteger(v)

/** A computed value or the error it threw, kept so a repeat call answers the same. */
type Outcome<T> = { value: T } | { failure: unknown }

function settled<T>(cache: Map<string, Outcome<T>>, key: string, make: () => T): T {
  let hit = cache.get(key)
  if (!hit) {
    try {
      hit = { value: make() }
    } catch (failure) {
      hit = { failure }
    }
    cache.set(key, hit)
  }
  if ('failure' in hit) throw hit.failure
  return hit.value
}

/**
 * One read of the layer files: each file is read and parsed at most once, and
 * everyone who needs its content during that read (the replay, the redo
 * duplicate check, the sweep's proof) gets the SAME content. That is what
 * keeps a slow re-read to one parse per file, and what stops a layer file
 * rewritten by a pull between the read and a compare from changing the
 * compare's answer: it is made against what was loaded, never the disk "now".
 * Make one per open or re-read and drop it afterwards; it is never refreshed.
 */
export class LayerReads {
  private readonly texts = new Map<string, Outcome<string>>()
  private readonly strict = new Map<string, Outcome<unknown>>()
  private readonly objects = new Map<string, Record<string, unknown> | undefined>()

  private text(file: string): string {
    return settled(this.texts, file, () => fs.readFileSync(file, 'utf8'))
  }

  /** The file's JSON exactly as JSON.parse reads it (a BOM is an error); throws as it does. */
  parse(file: string): unknown {
    return settled(this.strict, file, () => JSON.parse(this.text(file)) as unknown)
  }

  /** A layer file's parsed JSON (a leading BOM ignored), or undefined when it is not a JSON object. */
  object(file: string): Record<string, unknown> | undefined {
    if (this.objects.has(file)) return this.objects.get(file)
    let out: Record<string, unknown> | undefined
    try {
      const text = this.text(file)
      const stripped = text.replace(/^\uFEFF/, '')
      const v = stripped === text ? this.parse(file) : (JSON.parse(stripped) as unknown)
      out =
        typeof v === 'object' && v !== null && !Array.isArray(v)
          ? (v as Record<string, unknown>)
          : undefined
    } catch {
      out = undefined
    }
    this.objects.set(file, out)
    return out
  }
}

/**
 * With `lenient`, a file that is not JSON, or a gfx layer this build cannot
 * read, comes back as an `unreadable` layer rather than throwing. That is
 * for `ops/redo/` only, where it refuses when redone and the project still
 * opens.
 */
function loadFrom(dir: string, lenient: boolean, reads: LayerReads): Layer[] {
  return layerFiles(dir).map(f => {
    let parsed: Record<string, unknown>
    try {
      parsed = reads.parse(path.join(dir, f)) as Record<string, unknown>
    } catch (err) {
      if (!lenient) throw err
      const reason = `${path.join(dir, f)} is not valid JSON: ${(err as Error).message}`
      return { id: f, label: f, kind: 'unreadable', reason }
    }
    const refuse = (reason: string, id = f, label = f): Layer => {
      if (lenient) return { id, label, kind: 'unreadable', reason }
      throw new Error(reason)
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return refuse(`${path.join(dir, f)} is not a layer object`)
    }
    const id = parsed.id as string
    const label = parsed.label as string
    if (parsed.kind !== 'gfx') {
      if (!Array.isArray(parsed.ops))
        return refuse(`${path.join(dir, f)} has no ops list`, id, label)
      return { id, label, ops: parsed.ops as Op[] }
    }
    // Refused whole rather than half-read: a pixel that parses to something
    // else would paint a character the user never drew. The first form held
    // one character at the top level; it reads as a one-element `chars`.
    const raw = Array.isArray(parsed.chars)
      ? (parsed.chars as unknown[])
      : [{ file: parsed.file, tile: parsed.tile, pixels: parsed.pixels }]
    if (raw.length === 0 || !raw.every(isGfxCharEdit))
      return refuse(`${path.join(dir, f)} is not a gfx layer this build understands`, id, label)
    return {
      id,
      label,
      kind: 'gfx',
      chars: (raw as GfxCharEdit[]).map(c => ({
        file: c.file,
        tile: c.tile,
        pixels: c.pixels.map(pixel),
      })),
    }
  })
}

const okPixel = (p: unknown): boolean => {
  const q = p as { x: number; y: number; value: number }
  return typeof q === 'object' && q !== null && isInt(q.x) && isInt(q.y) && isInt(q.value)
}

/**
 * Whether `c` is a character edit a layer file may hold. The one rule behind
 * both reading a layer back and accepting one to write (WorkingRomRegistry.setGfx),
 * so nothing can be written that the next open refuses.
 */
export function isGfxCharEdit(c: unknown): boolean {
  const q = c as { file: number; tile: number; pixels: unknown[] }
  return (
    typeof q === 'object' &&
    q !== null &&
    isInt(q.file) &&
    isInt(q.tile) &&
    Array.isArray(q.pixels) &&
    q.pixels.length > 0 && // a character that changes nothing is not an edit
    q.pixels.every(okPixel)
  )
}

/**
 * The top file of `dir`, checked to hold `expectedId`. Anything else on top
 * (a pulled layer) is not the caller's, so this throws and touches nothing.
 */
function topFileHolding(dir: string, expectedId: string): string {
  const files = layerFiles(dir)
  const last = files[files.length - 1]
  const file = last && path.join(dir, last)
  const onDisk = file ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Layer).id : 'nothing'
  if (!file || onDisk !== expectedId) {
    throw new Error(`top of ${dir} is ${onDisk}, not ${expectedId}`)
  }
  return file
}

/**
 * The one crash-safe move behind undo and redo: the top file of `from`, if it
 * holds `expectedId`, is renamed to the next name in `to`. One rename, so the
 * layer is in exactly one area before and after, and a failure changes
 * nothing; a copy followed by a delete could leave it in both.
 */
function moveTop(from: string, to: string, expectedId: string): void {
  fs.mkdirSync(to, { recursive: true })
  const src = topFileHolding(from, expectedId)
  const dest = path.join(to, nextLayerName(to))
  requireAbsent(dest)
  renameWithRetry(src, dest)
}

export interface OpsStamp {
  /** Name, size and mtime of every file in both areas. */
  key: string
  /** Latest mtime or ctime of any of them, in ms. */
  newest: number
  /** `name:size:mtime` of each file in `ops/`, in stack order. */
  applied: string[]
  /** The same for `ops/redo/`. */
  redo: string[]
  /** Each of those files' own latest mtime or ctime, in ms, keyed `applied:<entry>` or `redo:<entry>`. */
  times: Map<string, number>
}

/**
 * Stats only, no reads or parses, which is why get() can take it on every
 * request. A changed key means "re-read and compare", not "changed".
 * `newest` is separate from the key because ctime is on a coarse clock on
 * Linux (a same-tick rewrite leaves it unchanged), so it is compared against
 * WHEN the stamp was taken rather than for equality; it is also what a copy
 * preserving mtime (`cp -p`, archive extraction) cannot set.
 */
export function opsStamp(projectDirectory: string): OpsStamp {
  const parts: string[] = []
  const areas: string[][] = []
  const times = new Map<string, number>()
  let newest = 0
  for (const [area, dir] of [
    ['applied', opsDir(projectDirectory)],
    ['redo', redoDir(projectDirectory)],
  ] as const) {
    const entries: string[] = []
    for (const f of layerFiles(dir)) {
      const st = fs.statSync(path.join(dir, f))
      const entry = `${f}:${st.size}:${st.mtimeMs}`
      entries.push(entry)
      times.set(`${area}:${entry}`, Math.max(st.mtimeMs, st.ctimeMs))
      newest = Math.max(newest, st.mtimeMs, st.ctimeMs)
    }
    parts.push(...entries, '/')
    areas.push(entries)
  }
  return { key: parts.join('|'), newest, applied: areas[0]!, redo: areas[1]!, times }
}

/** Every persisted layer, oldest (bottom of stack) first. */
export function loadLayers(projectDirectory: string, reads = new LayerReads()): Layer[] {
  return loadFrom(opsDir(projectDirectory), false, reads)
}

/** A layer written under a temp name, not yet part of the stack. */
export interface StagedLayer {
  tmp: string
  final: string
  /** Exactly what was written, so a caller can tell the file is still ours after the commit. */
  text: string
}

/**
 * Writes the next layer to `NNNN.json.<pid>.tmp` (created exclusively,
 * flushed, closed). layerFiles keeps only an exact `.json` suffix, so a
 * staged file (or one a crash leaves behind) is invisible to load and to
 * opsStamp until commitLayer renames it. A failed write removes its own temp.
 */
export function stageLayer(projectDirectory: string, layer: Layer): StagedLayer {
  const dir = opsDir(projectDirectory)
  fs.mkdirSync(dir, { recursive: true })
  const final = path.join(dir, nextLayerName(dir))
  requireAbsent(final)
  const tmp = `${final}.${process.pid}.tmp`
  // Same pid, so a leftover is this process's own earlier failure, never a sibling's live temp.
  fs.rmSync(tmp, { force: true })
  const text = formatLayerFile(layer)
  writeTempFile(tmp, text)
  return { tmp, final, text }
}

/** Puts a staged layer on the stack, retrying the short Windows locks; refuses to replace a file. */
export function commitLayer(staged: StagedLayer): void {
  requireAbsent(staged.final)
  renameWithRetry(staged.tmp, staged.final)
}

/**
 * Whether the committed file still holds the bytes staged: a raw read of the
 * one file we wrote, not a layer parse. False on any difference or failure.
 */
export function committedHolds(staged: StagedLayer): boolean {
  try {
    return fs.readFileSync(staged.final, 'utf8') === staged.text
  } catch {
    return false
  }
}

/**
 * The raw text of the newest layer file in the applied or redo area, or
 * undefined: what an undo or redo is about to move, and what arrives. A raw
 * read, not a parse.
 */
export function topLayerText(
  projectDirectory: string,
  area: 'applied' | 'redo',
): string | undefined {
  const dir = area === 'applied' ? opsDir(projectDirectory) : redoDir(projectDirectory)
  try {
    const files = layerFiles(dir)
    const last = files[files.length - 1]
    return last === undefined ? undefined : fs.readFileSync(path.join(dir, last), 'utf8')
  } catch {
    return undefined
  }
}

/** Removes a staged layer that will not be committed. */
export function discardStaged(staged: StagedLayer): void {
  fs.unlinkSync(staged.tmp)
}

/** Every undone layer, oldest-undone first; the LAST is what redo re-applies. */
export function loadRedoLayers(projectDirectory: string, reads = new LayerReads()): Layer[] {
  return loadFrom(redoDir(projectDirectory), true, reads)
}

/** Undo's disk half: the top applied layer becomes the newest redo entry, in one rename. */
export function moveLayerToRedo(projectDirectory: string, expectedId: string): void {
  moveTop(opsDir(projectDirectory), redoDir(projectDirectory), expectedId)
}

/** Redo's disk half: the newest redo entry becomes the top applied layer, in one rename. */
export function moveRedoToLayers(projectDirectory: string, expectedId: string): void {
  moveTop(redoDir(projectDirectory), opsDir(projectDirectory), expectedId)
}

/** Prefix of the directory `setRedoAside` moves `ops/redo/` to; never a layer area. */
const ASIDE_PREFIX = 'redo.gone.'
/** Prefix a proven aside is renamed to before it is deleted, so a half-deleted one never looks live. */
const DEAD_PREFIX = 'redo.dead.'
/** Characters a layer id may have to be part of an aside name; our generated ids all do. */
const NAME_SAFE_ID = /^[A-Za-z0-9_.-]+$/
/** `<layerId>-<pid>-<time>`; the id is greedy, so a UUID with hyphens parses whole. */
const ASIDE_TAIL = '([A-Za-z0-9_.-]+)-(\\d+)-([0-9a-z]{7,})'
const ASIDE_NAME = new RegExp(`^redo\\.gone\\.${ASIDE_TAIL}$`)
const DEAD_NAME = new RegExp(`^redo\\.dead\\.${ASIDE_TAIL}$`)
/** Exactly what stageLayer generates: `NNNN.json.<pid>.tmp`. */
const STAGED_TMP = /^\d+\.json\.(\d+)\.tmp$/

/**
 * Ends the redo future by renaming `ops/redo/` aside: one atomic step, where
 * a recursive delete that dies part-way strands half the history. Returns the
 * aside directory, or undefined when there is nothing to set aside (no redo
 * folder, or one with no layer files, which is left alone). The caller deletes
 * it (dropRedoAside) once the new layer has committed, or puts it back
 * (restoreRedoAside).
 *
 * The aside is named `redo.gone.<layerId>-<pid>-<time>`, `layerId` being the
 * id of the layer whose commit makes the aside garbage. A later open can then
 * delete it only when a layer file on disk carries that id (sweepRedoAsides).
 * Throws, touching nothing, for an id that cannot be part of a directory name.
 */
export function setRedoAside(projectDirectory: string, layerId: string): string | undefined {
  if (!NAME_SAFE_ID.test(layerId)) throw new Error(`layer id ${layerId} cannot name an aside`)
  const redo = redoDir(projectDirectory)
  if (layerFiles(redo).length === 0) return undefined // throws on a real read error, so the edit is refused
  const aside = path.join(
    opsDir(projectDirectory),
    `${ASIDE_PREFIX}${layerId}-${process.pid}-${Date.now().toString(36).padStart(7, '0')}`,
  )
  try {
    renameWithRetry(redo, aside)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
  return aside
}

/**
 * Undoes setRedoAside: the redo history is back where it was. An EMPTY
 * `ops/redo/` is removed first, because Windows refuses a rename onto an
 * existing directory even when empty; rmdir fails harmlessly on a full one.
 */
export function restoreRedoAside(projectDirectory: string, aside: string): void {
  const redo = redoDir(projectDirectory)
  try {
    fs.rmdirSync(redo)
  } catch {
    // Absent or not empty: the rename below decides.
  }
  renameWithRetry(aside, redo)
}

/**
 * Deletes an aside whose edit committed, best effort. The directory is renamed
 * to `redo.dead.<...>` first (atomic), then removed: a delete that dies
 * part-way leaves a dead folder, never an aside that looks like live history.
 * If the rename fails the aside stays as it was, and a later open proves it
 * again before touching it. A failed rm leaves a dead folder the next open
 * finishes.
 */
export function dropRedoAside(aside: string): void {
  const dead = path.join(
    path.dirname(aside),
    DEAD_PREFIX + path.basename(aside).slice(ASIDE_PREFIX.length),
  )
  try {
    renameWithRetry(aside, dead)
  } catch {
    return
  }
  removeQuietly(dead)
}

function removeQuietly(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true })
  } catch {
    // Settled on the next open.
  }
}

/**
 * Whether `pid` belongs to a process that may still be running and is not
 * this one. `kill(pid, 0)` sends nothing: ESRCH means gone, EPERM means alive
 * but not ours to signal, anything else is treated as alive (never delete on
 * a doubt).
 */
function liveForeign(pid: number): boolean {
  if (pid === process.pid) return false
  if (!Number.isSafeInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/**
 * Ids of the layers committed on disk: parsed from the JSON of the exact
 * `NNNN.json` files directly in `ops/` and `ops/redo/`. Not a filename
 * fallback, not a staged temp, nothing inside an aside, no recursion. An area
 * that cannot be read (absent, or a file where the folder belongs) holds none.
 */
function committedIds(projectDirectory: string, reads: LayerReads): Set<string> {
  const ids = new Set<string>()
  for (const dir of [opsDir(projectDirectory), redoDir(projectDirectory)]) {
    let files: string[]
    try {
      files = layerFiles(dir).filter(f => NUMBERED.test(f))
    } catch {
      continue
    }
    for (const f of files) {
      const id = layerIdOf(reads, path.join(dir, f))
      if (id !== undefined) ids.add(id)
    }
  }
  return ids
}

/**
 * Settles what a crash left under `ops/`, best effort, on open. Open NEVER
 * restores history and NEVER deletes history it cannot prove is garbage:
 * - an aside (`redo.gone.<layerId>-<pid>-<time>`, directories only) is deleted
 *   only when a layer file on disk carries `layerId` (committedIds), checked
 *   now, via the rename-then-rm of dropRedoAside. Any other aside (its edit
 *   never committed, an older build's name, two asides, malformed layers) is
 *   kept and ignored: that history is hidden, not deleted;
 * - a `redo.dead.*` folder is the rest of a delete that died, always safe to finish;
 * - an aside or staged temp (`NNNN.json.<pid>.tmp`) whose pid is a live other
 *   process is skipped, as that process may be mid-edit; a temp of ours or of a
 *   dead pid is removed, as it is never a layer.
 * Folders and files with any other name are not ours and are never touched.
 * Evidence scope: unit tests with injected failures, one machine.
 */
export function sweepRedoAsides(projectDirectory: string, reads = new LayerReads()): void {
  const dir = opsDir(projectDirectory)
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  let proof: Set<string> | undefined
  for (const e of entries) {
    const full = path.join(dir, e.name)
    const tmp = e.isFile() ? STAGED_TMP.exec(e.name) : null
    if (tmp) {
      if (liveForeign(Number(tmp[1]))) continue
      try {
        fs.unlinkSync(full)
      } catch {
        // Still not a layer; the next open tries again.
      }
      continue
    }
    if (!e.isDirectory()) continue
    if (DEAD_NAME.test(e.name)) {
      removeQuietly(full)
      continue
    }
    const m = ASIDE_NAME.exec(e.name)
    // Digits-only is the older NNNN key and `clear` the removed one: no layer id to prove.
    if (!m || /^\d+$/.test(m[1]) || m[1] === 'clear' || liveForeign(Number(m[2]))) continue
    proof ??= committedIds(projectDirectory, reads)
    if (proof.has(m[1])) dropRedoAside(full)
  }
}

/** Prefix of the folder a same-id, different-content redo copy is moved to; never a layer area. */
const KEPT_PREFIX = 'redo.kept.'

/** Deep equality of parsed JSON: key order never matters, array order does. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every(
    k =>
      Object.prototype.hasOwnProperty.call(b, k) &&
      sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  )
}

/** sameJson, where a throw (a pathologically nested pair overflows the stack) means "not the same". */
function provenSame(a: unknown, b: unknown): boolean {
  try {
    return sameJson(a, b)
  } catch {
    return false
  }
}

/**
 * Moves a redo file into its own new `redo.kept.<name>-<pid>-<time>` folder
 * under `ops/`, by one rename (never copy then delete). The folder is created
 * exclusively, so a name already taken is never reused and an earlier kept
 * copy is never replaced; the file goes into an empty folder, so the rename
 * overwrites nothing. Returns whether it moved; a failure leaves the file
 * where it was and removes only the empty folder it made.
 */
function keepRedoCopy(projectDirectory: string, file: string): boolean {
  const base = path.basename(file)
  const stamp = Date.now().toString(36).padStart(7, '0')
  for (let n = 0; n < 100; n++) {
    const suffix = n === 0 ? stamp : `${stamp}${n.toString(36)}`
    const folder = path.join(
      opsDir(projectDirectory),
      `${KEPT_PREFIX}${base}-${process.pid}-${suffix}`,
    )
    try {
      fs.mkdirSync(folder)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      return false
    }
    try {
      renameWithRetry(file, path.join(folder, base))
      return true
    } catch {
      try {
        fs.rmdirSync(folder) // empty, ours; rmdir refuses anything else
      } catch {
        // An empty folder left behind is harmless.
      }
      return false
    }
  }
  return false
}

/**
 * Settles redo files whose id is also an applied layer's. A copy proven the
 * SAME layer (parsed JSON deep-equal to an applied file with that id, so
 * line endings, a BOM, key order and trailing whitespace do not matter) is
 * deleted: it is what a crash mid-move in an older build, or a pull, leaves,
 * and offered as a redo it would refuse as stale or apply the layer twice. A
 * copy with different parsed content, or that either side fails to parse as,
 * is never deleted and never offered: it is moved to a `redo.kept.*` folder
 * (keepRedoCopy), where a user can recover it by hand. The caller passes the
 * ids of an applied area that LOADED, so a damaged applied layer never causes
 * a redo copy to be touched. Returns every id that must be hidden from the
 * redo stack in memory: deleted, moved, or (when delete and move both fail)
 * left in place. Best effort per file; nothing is ever deleted without proof.
 *
 * Both sides are compared as `reads` holds them: the applied layers the caller
 * already loaded for its replay, and each redo file once, so a normal read
 * parses nothing twice. A copy is deleted only when it equals that read AND a
 * fresh parse of the applied file now (parsed only for a copy that already
 * equals the read, which is rare): an applied file a pull rewrote after the
 * read would otherwise make the copy the last one of the old content. Any
 * other copy is moved to `redo.kept.*`.
 */
export function dropRedoDuplicates(
  projectDirectory: string,
  appliedIds: ReadonlySet<string>,
  reads = new LayerReads(),
): Set<string> {
  const hidden = new Set<string>()
  const redo = redoDir(projectDirectory)
  const redoFiles = layerFiles(redo)
  if (redoFiles.length === 0 || appliedIds.size === 0) return hidden
  const applied = opsDir(projectDirectory)
  const appliedLayers = new Map<string, { file: string; layer: Record<string, unknown> }[]>()
  for (const f of layerFiles(applied)) {
    const parsed = reads.object(path.join(applied, f))
    const id = parsed?.id
    if (parsed === undefined || typeof id !== 'string' || !appliedIds.has(id)) continue
    appliedLayers.set(id, [
      ...(appliedLayers.get(id) ?? []),
      { file: path.join(applied, f), layer: parsed },
    ])
  }
  for (const f of redoFiles) {
    const file = path.join(redo, f)
    const parsed = reads.object(file)
    const id = parsed?.id
    if (parsed === undefined || typeof id !== 'string' || !appliedIds.has(id)) continue
    hidden.add(id)
    // Equal to what was read AND to the applied file as it is now: a pull that
    // rewrote the applied file since the read would otherwise leave this copy
    // as the last one of the old content, and it is deleted.
    const same = appliedLayers
      .get(id)
      ?.some(
        a => provenSame(a.layer, parsed) && provenSame(new LayerReads().object(a.file), parsed),
      )
    if (same) {
      try {
        fs.unlinkSync(file)
      } catch {
        // Still hidden in memory; the next open tries again.
      }
    } else {
      keepRedoCopy(projectDirectory, file)
    }
  }
  return hidden
}

/** A layer file's id as written in its JSON, or undefined for one that is not JSON or has no string id. */
function layerIdOf(reads: LayerReads, file: string): string | undefined {
  const id = reads.object(file)?.id
  return typeof id === 'string' ? id : undefined
}
