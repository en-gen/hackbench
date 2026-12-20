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
import { renameWithRetry, writeFileAtomic, writeTempFile } from './atomicWrite'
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

/** Prefix of the directory `setRedoAside` moves `ops/redo/` to; never a layer area. */
const ASIDE_PREFIX = 'redo.gone'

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

/**
 * With `lenient`, a file that is not JSON, or a gfx layer this build cannot
 * read, comes back as an `unreadable` layer rather than throwing. That is
 * for `ops/redo/` only, where it refuses when redone and the project still
 * opens.
 */
function loadFrom(dir: string, lenient = false): Layer[] {
  return layerFiles(dir).map(f => {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Record<string, unknown>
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

/** Writes `layer` as the next file of `dir`, atomically (temp, flush, rename). */
function appendTo(dir: string, layer: Layer): void {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, nextLayerName(dir))
  requireAbsent(file)
  writeFileAtomic(file, formatLayerFile(layer))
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

/**
 * Deletes the top file only if it holds `expectedId`, the layer the caller
 * just took off in memory. Anything else on top (a pulled layer) is not the
 * caller's to delete, so this throws and leaves the area untouched.
 */
function popFrom(dir: string, expectedId: string): void {
  fs.unlinkSync(topFileHolding(dir, expectedId))
}

export interface OpsStamp {
  /** Name, size and mtime of every file in both areas. */
  key: string
  /** Latest mtime or ctime of any of them, in ms. */
  newest: number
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
  let newest = 0
  for (const dir of [opsDir(projectDirectory), redoDir(projectDirectory)]) {
    for (const f of layerFiles(dir)) {
      const st = fs.statSync(path.join(dir, f))
      parts.push(`${f}:${st.size}:${st.mtimeMs}`)
      newest = Math.max(newest, st.mtimeMs, st.ctimeMs)
    }
    parts.push('/')
  }
  return { key: parts.join('|'), newest }
}

/** Every persisted layer, oldest (bottom of stack) first. */
export function loadLayers(projectDirectory: string): Layer[] {
  return loadFrom(opsDir(projectDirectory))
}

/**
 * Write a new layer as the next entry in the stack.
 *
 * The caller is responsible for having already validated the layer against
 * the working copy (WorkingRom.append throws on a stale `old`); this only
 * persists what was already accepted in memory.
 */
export function appendLayer(projectDirectory: string, layer: Layer): void {
  commitLayer(stageLayer(projectDirectory, layer))
}

/** A layer written under a temp name, not yet part of the stack. */
export interface StagedLayer {
  tmp: string
  final: string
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
  writeTempFile(tmp, formatLayerFile(layer))
  return { tmp, final }
}

/** Puts a staged layer on the stack, retrying the short Windows locks; refuses to replace a file. */
export function commitLayer(staged: StagedLayer): void {
  requireAbsent(staged.final)
  renameWithRetry(staged.tmp, staged.final)
}

/** Removes a staged layer that will not be committed. */
export function discardStaged(staged: StagedLayer): void {
  fs.unlinkSync(staged.tmp)
}

/** Deletes the top (most recently appended) layer file; see popFrom. */
export function popLayer(projectDirectory: string, expectedId: string): void {
  popFrom(opsDir(projectDirectory), expectedId)
}

/** Every undone layer, oldest-undone first; the LAST is what redo re-applies. */
export function loadRedoLayers(projectDirectory: string): Layer[] {
  return loadFrom(redoDir(projectDirectory), true)
}

/** Records a layer `undo` took off the stack, so redo can put it back. */
export function pushRedoLayer(projectDirectory: string, layer: Layer): void {
  appendTo(redoDir(projectDirectory), layer)
}

/** Deletes the most recently undone layer file; see popFrom. */
export function popRedoLayer(projectDirectory: string, expectedId: string): void {
  popFrom(redoDir(projectDirectory), expectedId)
}

/** Undo's disk half: the top applied layer becomes the newest redo entry, in one rename. */
export function moveLayerToRedo(projectDirectory: string, expectedId: string): void {
  moveTop(opsDir(projectDirectory), redoDir(projectDirectory), expectedId)
}

/** Redo's disk half: the newest redo entry becomes the top applied layer, in one rename. */
export function moveRedoToLayers(projectDirectory: string, expectedId: string): void {
  moveTop(redoDir(projectDirectory), opsDir(projectDirectory), expectedId)
}

/**
 * Ends the redo future by renaming `ops/redo/` aside: one atomic step, where
 * a recursive delete that dies part-way strands half the history. Returns the
 * aside directory, or undefined when there is nothing to set aside (no redo
 * folder, or one with no layer files, which is left alone). The caller deletes
 * it (dropRedoAside) once the new layer has committed, or puts it back
 * (restoreRedoAside).
 *
 * The aside is named `redo.gone.<NNNN>-<pid>-<time>`, NNNN being the staged
 * layer whose commit makes the aside garbage, so a crash leaves enough on disk
 * for sweepRedoAsides to tell "edit committed, drop it" from "edit never
 * happened, put it back". Without a staged layer (clearRedo, which deletes
 * straight away) the key is `clear`: nothing to restore.
 */
export function setRedoAside(projectDirectory: string, staged?: StagedLayer): string | undefined {
  const redo = redoDir(projectDirectory)
  if (layerFiles(redo).length === 0) return undefined // throws on a real read error, so the edit is refused
  const key = staged ? path.basename(staged.final, '.json') : 'clear'
  const aside = path.join(
    opsDir(projectDirectory),
    `${ASIDE_PREFIX}.${key}-${process.pid}-${Date.now().toString(36)}`,
  )
  try {
    renameWithRetry(redo, aside)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
  return aside
}

/** Undoes setRedoAside: the redo history is back where it was. */
export function restoreRedoAside(projectDirectory: string, aside: string): void {
  renameWithRetry(aside, redoDir(projectDirectory))
}

/**
 * Deletes an aside directory, best effort: a failure leaves a stray directory
 * that load and opsStamp never read and sweepRedoAsides settles on the next open.
 */
export function dropRedoAside(aside: string): void {
  try {
    fs.rmSync(aside, { recursive: true, force: true })
  } catch {
    // Settled on the next open.
  }
}

/** Exactly what setRedoAside generates; anything else under `ops/` is not ours to touch. */
const ASIDE_NAME = /^redo\.gone\.(\d+|clear)-\d+-[0-9a-z]+$/
/** Exactly what stageLayer generates: `NNNN.json.<pid>.tmp`. */
const STAGED_TMP = /^\d+\.json\.\d+\.tmp$/

/**
 * Settles what a crash left under `ops/`, best effort, on open:
 * - an aside directory (generated name, directories only) whose edit never
 *   committed (`ops/<NNNN>.json` absent) while `ops/redo/` is absent holds the
 *   ONLY copy of the redo history, so it is renamed back; otherwise it is
 *   garbage and removed;
 * - a staged temp (`NNNN.json.<pid>.tmp`) is never a layer, so it is removed.
 * Evidence scope: unit tests with injected failures, one machine. A second
 * process editing the same project at the same instant is not guarded.
 */
export function sweepRedoAsides(projectDirectory: string): void {
  const dir = opsDir(projectDirectory)
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isFile() && STAGED_TMP.test(e.name)) {
      try {
        fs.unlinkSync(full)
      } catch {
        // Still not a layer; the next open tries again.
      }
      continue
    }
    const m = e.isDirectory() ? ASIDE_NAME.exec(e.name) : null
    if (!m) continue
    const committed = m[1] === 'clear' || fs.existsSync(path.join(dir, `${m[1]}.json`))
    if (!committed && !fs.existsSync(redoDir(projectDirectory))) {
      try {
        restoreRedoAside(projectDirectory, full)
        continue
      } catch {
        continue // keep it: dropping it would lose the history; the next open tries again
      }
    }
    dropRedoAside(full)
  }
}

/**
 * Removes the redo copy of every layer whose id is in `appliedIds`: what a
 * crash mid-move in an older build, or a pull, can leave. Left on disk, a
 * duplicate at the top of `redo/` makes every redo refuse (the top is not the
 * layer redo names) and an undo write a second copy. The caller passes the ids
 * of an applied area that LOADED, so a damaged applied layer never causes a
 * redo copy to be deleted. Best effort per file.
 */
export function dropRedoDuplicates(
  projectDirectory: string,
  appliedIds: ReadonlySet<string>,
): void {
  const dir = redoDir(projectDirectory)
  for (const f of layerFiles(dir)) {
    const file = path.join(dir, f)
    const id = layerIdOf(file)
    if (id === undefined || !appliedIds.has(id)) continue
    try {
      fs.unlinkSync(file)
    } catch {
      // Still filtered out in memory; the next open tries again.
    }
  }
}

/** A layer file's id, or undefined for one that is not JSON. */
function layerIdOf(file: string): string | undefined {
  try {
    const id = (JSON.parse(fs.readFileSync(file, 'utf8')) as { id?: unknown }).id
    return typeof id === 'string' ? id : undefined
  } catch {
    return undefined
  }
}

/** Ends the redo future, which a new edit does. Safe when there is none. */
export function clearRedo(projectDirectory: string): void {
  const aside = setRedoAside(projectDirectory)
  if (aside) dropRedoAside(aside)
}
