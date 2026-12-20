/**
 * #1444's every-map sweep: on vanilla, `drawPlanes` draws L1 and L2 byte for byte as the old loop
 * (support/drawPlanesOld.ts) did, on every screen of every map and every screen past the last. About
 * 100 s on one machine, so it runs nightly; MapScreenPlaneRows.test.ts has the synthetic cases.
 */
import { describe, expect, it } from 'vitest'
import { SmwRom } from '../../../src/rom/SmwRom'
import { RomFile } from '../../../src/rom/RomFile'
import { SWITCH_FLAGS_UNCLEARED as UNCLEARED } from '../../../src/rom/ObjectExpander'
import { renderMap16Tile } from '../../../src/rom/TileRenderer'
import { ghostOf, overlayHidden } from '../../../src/rom/render/HiddenTiles'
import { MAX_BEYOND_SCREENS } from '../../../src/rom/model/MapGutter'
import {
  buildMapInputs,
  cellOf,
  drawL1Planes,
  drawL2Beyond,
  drawL2Planes,
} from '../../../theia/extension/src/node/map-screen'
import { drawPlanesOld, oldBeyond, oldL2, samePlanes as same, type CellAt } from '../support/drawPlanesOld' // prettier-ignore
import { VANILLA, hasRom, romPath } from '../support/corpus'

describe.skipIf(!hasRom(VANILLA))('drawPlanes on every vanilla map (#1444)', () => {
  it('every map draws L1 and L2 the same as the old loop, on its screens and past them', () => {
    const r = new SmwRom(RomFile.load(romPath(VANILLA)))
    let maps = 0
    let calls = 0
    for (let index = 0; index < 0x200; index++) {
      const built = buildMapInputs(r, index, UNCLEARED)
      if (!built.ok) continue
      maps++
      const m = built.inputs
      const l1At =
        (screen: number): CellAt =>
        (x, y) => {
          const id = m.grid[y]?.[x]
          if (id === undefined) return undefined
          const { def, art } = cellOf(m, id, screen)
          if (!def) return undefined
          const rgba = renderMap16Tile(def, m.vram, { colors: m.colors })
          const ghost = art && ghostOf(rgba, art.off, art.alts, c => c.rgba)
          if (ghost) overlayHidden(rgba, 16, 0, 0, ghost)
          return { rgba, owner: def }
        }
      const l2 = m.l2?.ok ? m.l2.l2 : undefined
      const period = l2?.kind === 'image' || !m.isVertical ? 512 : Infinity
      for (let s = 0; s < m.screenCount + MAX_BEYOND_SCREENS; s++) {
        const l1 = drawL1Planes(m, s)
        expect(same([l1.l1Low, l1.l1High], drawPlanesOld(m.isVertical, s, m.grid.length, { dy: 0 }, l1At(s))), `map ${index} screen ${s} L1`).toBe(true) // prettier-ignore
        calls++
        if (!l2) continue
        const now = s < m.screenCount ? drawL2Planes(m, l2, s) : drawL2Beyond(m, l2, s)
        const before = s < m.screenCount ? oldL2(m, l2, s, period) : oldBeyond(m, l2, s, period)
        expect(same([now.l2Low, now.l2High], before), `map ${index} screen ${s} L2`).toBe(true)
        calls++
      }
    }
    // 18679 screens (each map's own and the gutter's), L1 and L2 on each: every map that builds has a background.
    expect({ maps, calls }).toEqual({ maps: 488, calls: 2 * 18679 })
  }, 600_000)
})
