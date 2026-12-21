/**
 * Test-only ways to put layers on disk. The product writes a layer through
 * stageLayer + commitLayer (an edit) and moveLayerToRedo (an undo); these
 * compose exactly those, so a fixture is laid out the way the product lays it.
 */
import { commitLayer, moveLayerToRedo, stageLayer } from '../../../src/project/OpsStore'
import type { Layer } from '../../../src/project/WorkingRom'

/** Puts `layer` on top of the applied stack: the next `NNNN.json` of `ops/`. */
export function appendLayer(projectDirectory: string, layer: Layer): void {
  commitLayer(stageLayer(projectDirectory, layer))
}

/** Puts `layer` on top of the redo stack: applied, then undone. */
export function pushRedoLayer(projectDirectory: string, layer: Layer): void {
  appendLayer(projectDirectory, layer)
  moveLayerToRedo(projectDirectory, layer.id)
}
