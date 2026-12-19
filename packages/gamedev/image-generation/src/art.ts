/**
 * The art of an image made on a transparent background, read from its alpha channel: the rectangle of its pixels more
 * than 3% opaque, how much of that rectangle they cover, whether the image has any transparent pixel, and the sides of
 * the image that the art runs into. `files.ts` trims, scales, and encodes the image by what this module returns.
 * @module @deepseek-ai/dsh-image-generation/src/art
 */

/** Alpha, as a share of 255, above which a pixel counts as art. */
const ART_ALPHA = 0.03

/** Share of a side's pixels that the art may cover before the art counts as cut off there. */
const CUT_OFF_SHARE = 0.01

/** RGBA pixels of an image: 4 bytes a pixel, rows from the top. */
export interface RgbaPixels {
  readonly data: Buffer
  readonly width: number
  readonly height: number
}

/** A side of an image. */
export type Side = 'left' | 'right' | 'top' | 'bottom'

/** A rectangle of pixels. */
export interface PixelBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The art of an image, as its alpha channel shows it. */
export interface Art {
  /** The rectangle around the pixels more than 3% opaque, or undefined when the image has none. */
  readonly box: PixelBox | undefined
  /** How much of its rectangle the art covers, from 0 to 1, counting partly transparent pixels in part. */
  readonly fill: number
  /** Whether some pixel is at most 3% opaque: false for an image that came back without a transparent background. */
  readonly transparent: boolean
  /** Sides on which more than 1% of the pixels are more than 3% opaque, where the art may be cut off. */
  readonly cutOff: readonly Side[]
}

/**
 * The sides on which more than {@link CUT_OFF_SHARE} of the pixels are art.
 * @param image - the pixels.
 * @param threshold - the alpha, from 0 to 255, above which a pixel is art.
 * @returns the sides, in the order left, right, top, bottom.
 */
function touchedSides(image: RgbaPixels, threshold: number): Side[] {
  const { data, width, height } = image
  const isArt = (x: number, y: number): boolean => (data[(y * width + x) * 4 + 3] ?? 0) > threshold
  const counts = { left: 0, right: 0, top: 0, bottom: 0 }
  for (let y = 0; y < height; y++) {
    if (isArt(0, y)) counts.left++
    if (isArt(width - 1, y)) counts.right++
  }
  for (let x = 0; x < width; x++) {
    if (isArt(x, 0)) counts.top++
    if (isArt(x, height - 1)) counts.bottom++
  }
  const sides: Side[] = []
  if (counts.left > height * CUT_OFF_SHARE) sides.push('left')
  if (counts.right > height * CUT_OFF_SHARE) sides.push('right')
  if (counts.top > width * CUT_OFF_SHARE) sides.push('top')
  if (counts.bottom > width * CUT_OFF_SHARE) sides.push('bottom')
  return sides
}

/**
 * The art of an image: the pixels more than 3% opaque, which keeps the faint glow or smoke around art that Nano Banana
 * draws partly transparent.
 * @param image - the image's RGBA pixels.
 * @returns the art's rectangle, its fill, whether the image has a transparent pixel, and the sides the art touches.
 */
export function findArt(image: RgbaPixels): Art {
  const { data, width, height } = image
  const threshold = ART_ALPHA * 255
  let art = 0
  let artPixels = 0
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0
      if (alpha <= threshold) continue
      art += alpha / 255
      artPixels++
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  const box = right < 0 ? undefined : { left, top, width: right - left + 1, height: bottom - top + 1 }
  return {
    box,
    fill: box === undefined ? 0 : art / (box.width * box.height),
    transparent: artPixels < width * height,
    cutOff: touchedSides(image, threshold),
  }
}

/**
 * The margin of transparent pixels around art fitted into a size: 4% of the smaller side for thin or sparse art, up
 * to 8% for compact art that fills its rectangle, so the art of a set looks even in size. A disc fitted to 256 px gets
 * 216 px; a thin blade, 236.
 * @param width - the saved file's width.
 * @param height - the saved file's height.
 * @param fill - how much of its rectangle the art covers ({@link Art.fill}).
 * @returns the margin in pixels.
 */
export function defaultMargin(width: number, height: number, fill: number): number {
  const side = Math.min(width, height)
  return Math.round(side * (0.04 + 0.04 * Math.min(1, Math.max(0, (fill - 0.35) / 0.45))))
}
