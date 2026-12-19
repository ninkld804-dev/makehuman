/**
 * The viewers' three.js chunk: both views, the agent's pictures, and the welcome art import this one module on first use, so the bundle
 * emits all of three.js as one self-contained lazy chunk; the client module loader cannot load a chunk that another
 * lazy chunk requires, so nothing here imports the browser half's other modules.
 */
export { renderModelTiles, type ModelTile, type ModelTilePlan } from './agent.ts'
export { decodeImage, type DecodedImageFormat } from './image.ts'
export { bonesOf, describeModel, disposeObject, loadModel, morphTargetsOf, statsOf, type LoadedModel, type ModelSource, type ModelStats, type MorphTargets } from './model.ts'
export { ModelTooLargeError } from './model-sizes.ts'
export { ModelStage, type ClipClock } from './stage.ts'
export { VoxModelTooLargeError, VoxWorkTooLargeError } from './vox.ts'
export { WelcomeDiorama, type WelcomeDioramaOptions } from './welcome.ts'
export type { DioramaPointer } from './welcome-world.ts'
