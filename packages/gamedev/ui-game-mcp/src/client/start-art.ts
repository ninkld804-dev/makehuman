/**
 * The pictures of Start developing's choices, made for WASD Engine with Nano Banana 2.1 as WebP files in the cards'
 * 16:10: one for each dimension, each camera of each dimension, and each art style. Every picture shows one countryside
 * with a cottage, an oak, and the adventurer in the purple hooded cape, of whom the first-person picture shows the hand.
 */
import camera25dIsometric from './assets/start/camera-2-5d-isometric.webp'
import camera25dSide from './assets/start/camera-2-5d-side.webp'
import camera2dSide from './assets/start/camera-2d-side.webp'
import camera2dTopDown from './assets/start/camera-2d-top-down.webp'
import camera3dFirstPerson from './assets/start/camera-3d-first-person.webp'
import camera3dThirdPerson from './assets/start/camera-3d-third-person.webp'
import camera3dTopDown from './assets/start/camera-3d-top-down.webp'
import dimension25d from './assets/start/dimension-2-5d.webp'
import dimension2d from './assets/start/dimension-2d.webp'
import dimension3d from './assets/start/dimension-3d.webp'
import styleHandDrawn from './assets/start/style-hand-drawn.webp'
import styleLowPoly from './assets/start/style-low-poly.webp'
import stylePixel from './assets/start/style-pixel.webp'
import styleRealistic from './assets/start/style-realistic.webp'
import styleToon from './assets/start/style-toon.webp'
import styleVector from './assets/start/style-vector.webp'
import styleVoxel from './assets/start/style-voxel.webp'
import type { StartCameraOption, StartDimension, StartStyle } from './develop-prompt.ts'

/** The picture of each dimension. */
export const DIMENSION_ART: Readonly<Record<StartDimension, string>> = {
  '2d': dimension2d,
  '25d': dimension25d,
  '3d': dimension3d,
}

/** The picture of each camera of each dimension. */
export const CAMERA_ART: Readonly<Record<StartCameraOption, string>> = {
  '2d.side': camera2dSide,
  '2d.topDown': camera2dTopDown,
  '25d.isometric': camera25dIsometric,
  '25d.side': camera25dSide,
  '3d.firstPerson': camera3dFirstPerson,
  '3d.thirdPerson': camera3dThirdPerson,
  '3d.topDown': camera3dTopDown,
}

/** The picture of each art style: the same cottage, tree, and adventurer, drawn in the style. */
export const STYLE_ART: Readonly<Record<StartStyle, string>> = {
  pixel: stylePixel,
  handDrawn: styleHandDrawn,
  vector: styleVector,
  lowPoly: styleLowPoly,
  toon: styleToon,
  voxel: styleVoxel,
  realistic: styleRealistic,
}

/** Every picture of the choices, which the dialog loads as it opens. */
export const START_PICTURES: readonly string[] = [
  ...Object.values(DIMENSION_ART), ...Object.values(CAMERA_ART), ...Object.values(STYLE_ART),
]
