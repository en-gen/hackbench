/**
 * #1443: a sprite's frames take "drawn by its parent" from the map's own reply instead of drawing every sprite again.
 * The answer (`framesAnswer`) reads only whether the sprite has `drawnBy`, so the two paths agree when that flag agrees
 * for every sprite. This sweep compares them on every sprite of every vanilla map: the map's reply against the old path,
 * `drawnByParent` over the drawer `mapSpriteFrames` built before #1443. Evidence scope: the vanilla ROM only.
 * The 14 parented sprites are the $9B rows MapSprites.test.ts lists. 24 maps answer unavailable: on those the model does not
 * build, so mapSpriteFrames stops at cache.get and returns unavailable before it reaches either path.
 */
import { describe, expect, it } from 'vitest'
import { parseLevelSprites } from '../../../../src/rom/LevelParser'
import { RomFile } from '../../../../src/rom/RomFile'
import { SmwRom } from '../../../../src/rom/SmwRom'
import { levelSeed } from '../../../../src/rom/sprites/interp/LevelLoader'
import { L1ModelCache } from '../../../../theia/extension/src/node/map-screen'
import {
  drawnByParent,
  interpDrawer,
  mapSprites,
  readStream,
  type SpriteDrawer,
} from '../../../../theia/extension/src/node/map-sprites'
import { hasRom, romPath, VANILLA } from '../../support/corpus'
import { slow } from '../../support/loadTimeout'

const FLAGS = { yellow: false, green: false, red: false, blue: false }

describe.skipIf(!hasRom(VANILLA))('frames: drawn-by-parent from the map reply (#1443)', () => {
  it(
    'every sprite of every vanilla map gets the same answer as the old path',
    slow(900_000),
    () => {
      const bytes = new Uint8Array(RomFile.load(romPath(VANILLA)).buffer)
      const cache = new L1ModelCache()
      const rom = new SmwRom(RomFile.fromBytes(romPath(VANILLA), Buffer.from(bytes)))
      let [maps, sprites, parented, unavailable] = [0, 0, 0, 0]
      const differ: string[] = []
      for (let map = 0; map < 0x200; map++) {
        const reply = mapSprites(cache, bytes, romPath(VANILLA), map)
        if (reply.status !== 'ok') {
          // The model does not build on these (cache.get), so mapSpriteFrames answers unavailable too, before either path.
          // Its drawnByParent fallback is reached only when the model builds and the reply's compute then throws:
          // no vanilla map does that; NeighbourScan.test.ts plants it on a synthetic ROM.
          unavailable++
          continue
        }
        const built = cache.get(bytes, romPath(VANILLA), map, FLAGS)
        if (!built.ok) throw new Error(`map ${map.toString(16)}: model gone after an ok reply`)
        const model = built.inputs
        const stream = parseLevelSprites(readStream(rom.rom, rom.getLevelSpritePointer(map)!), model.isVertical) // prettier-ignore
        // The drawer mapSpriteFrames built before #1443; each sprite's run is kept, so the loop below draws the map once.
        const base = levelSeed(rom.rom, map)
        const raw = interpDrawer(rom.rom, map, model, undefined, () => base, undefined, undefined, undefined, stream) // prettier-ignore
        const runs = new Map<number, ReturnType<SpriteDrawer>>()
        const draw: SpriteDrawer = s => runs.get(s.index) ?? runs.set(s.index, raw(s)).get(s.index)!
        maps++
        for (const s of stream) {
          sprites++
          const before = drawnByParent(rom.rom, stream, model, draw, s.index)?.drawnBy
          const after = reply.sprites.find(d => d.index === s.index)?.drawnBy
          if (after !== undefined) parented++
          if (before !== after) differ.push(`${map.toString(16)}:${s.index} ${before} -> ${after}`)
        }
      }
      // 2026-12-20, one machine, vanilla ROM: 0 differ; 3 min, so it runs nightly (vitest.corpus.config.ts), not in test:unit.
      expect(differ).toEqual([])
      expect({ maps, sprites, parented, unavailable }).toMatchInlineSnapshot(`
      {
        "maps": 488,
        "parented": 14,
        "sprites": 3239,
        "unavailable": 24,
      }
    `)
    },
  )
})
