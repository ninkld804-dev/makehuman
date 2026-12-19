/**
 * The pictures an `image_generate` result shows: one numbered picture of a set, drawn with the sheet helpers of
 * `@deepseek-ai/dsh-game-mcp/kit`, and the preview of a single image. Both are JPEGs within the limits of what Claude
 * reads unscaled and of the graphics reviewer, with transparency drawn over a gray checkerboard or the set's color. The
 * picture of a set enlarges small images, such as icons of 32 pixels, by whole multiples without smoothing, so they show
 * their pixels in cells large enough for their numbers.
 * @module @deepseek-ai/dsh-image-generation/src/picture
 */
import { drawSheet, sheetGrid, type DrawnSheet, type SheetCell, type SheetGrid, type SheetLimits } from '@deepseek-ai/dsh-game-mcp/kit'
import { sharpLibrary } from './files.ts'
import type { ItemSpec } from './spec.ts'
import type { Rgb } from './types.ts'

/** The limits of the picture of a set: what Claude reads unscaled, and what the graphics reviewer takes. */
export const PICTURE_LIMITS: SheetLimits = { maxEdge: 1568, maxPixels: 1_150_000 }

/** Width over height of a shape such as `16:9`. */
function ratio(shape: string): number {
  const [across = 1, down = 1] = shape.split(':').map(Number)
  return across / down
}

/**
 * The largest whole multiple a framed image is drawn at in the picture of a set: the largest that keeps its longer side
 * within `edge`, and 1 for an image longer than half of `edge`, which is never enlarged.
 * @param side - the image's longer side.
 * @param edge - the side toward which smaller images are enlarged.
 * @returns the multiple, at least 1.
 */
function largestMultiple(side: number, edge: number): number {
  return Math.max(1, Math.floor(edge / side))
}

/**
 * The largest cell of the picture of a set whose items set exact sizes: the largest such image's longer side, or that
 * side's largest whole multiple within `edge` when it is smaller, and shorter than the next multiple of each such
 * image's longer side, because the picture enlarges every image that fits its cell at least twice: no image is drawn
 * past its own largest multiple. An image of the size Nano Banana makes, 1024 pixels or more on its longer side, sets no
 * limit, since no cell of the picture is twice its size.
 * @param items - the set's items.
 * @param edge - the side toward which smaller images are enlarged.
 * @returns the cell's longer side, or undefined when no item sets an exact size.
 */
function largestCell(items: readonly ItemSpec[], edge: number): number | undefined {
  const sides = items.flatMap(item => item.frame === undefined ? [] : [Math.max(item.frame.width, item.frame.height)])
  if (sides.length === 0) return undefined
  const below = sides.map(side => (largestMultiple(side, edge) + 1) * side - 1)
  if (sides.length < items.length) return Math.min(...below)
  const longest = Math.max(...sides)
  return Math.min(longest * largestMultiple(longest, edge), ...below)
}

/**
 * The grid of the picture of a set: a cell for every item in item order, shaped like the set's images when they share
 * one shape and square otherwise, as large as {@link PICTURE_LIMITS} allow up to the largest cell the images' exact
 * sizes give, and the small copies under the cells when the call asks for them. Cells too narrow for one small copy are
 * made as wide as one, which enlarges the images in them further.
 * @param items - the set's items.
 * @param small - side of the small copy of each image, if any.
 * @param enlargeEdge - the side toward which smaller images are enlarged by whole multiples.
 * @returns the grid.
 * @throws {RangeError} when the cells and the small copies do not fit on one picture within {@link PICTURE_LIMITS}.
 */
export function setGrid(items: readonly ItemSpec[], small: number | undefined, enlargeEdge: number): SheetGrid {
  const shapes = new Set(items.map(item => item.frame === undefined ? ratio(item.aspectRatio) : item.frame.width / item.frame.height))
  const [shape = 1] = shapes
  const aspect = shapes.size === 1 ? shape : 1
  const maxCell = largestCell(items, enlargeEdge)
  try {
    return sheetGrid(items.length, aspect, PICTURE_LIMITS, { maxCell, small })
  } catch (error) {
    const room = small === undefined ? undefined : aspect >= 1 ? small : Math.ceil(small / aspect)
    if (!(error instanceof RangeError) || maxCell === undefined || room === undefined || maxCell >= room) throw error
    return sheetGrid(items.length, aspect, PICTURE_LIMITS, { maxCell: room, small })
  }
}

/**
 * Draw the picture of a set: each image in its numbered cell, an image not made as an empty cell with its number, and
 * the small copies under the cells when the grid has them. An image that fits its cell, or its small copy's square, at
 * least twice is enlarged there by the largest whole multiple that fits, without smoothing; a larger image is scaled
 * down to fit.
 * @param cells - one cell for each item, in item order.
 * @param grid - the grid from {@link setGrid}.
 * @param color - the color behind the images, or undefined for a gray checkerboard.
 * @returns the JPEG and its size.
 */
export async function drawSetPicture(cells: readonly SheetCell[], grid: SheetGrid, color: Rgb | undefined): Promise<DrawnSheet> {
  return await drawSheet(sharpLibrary(), cells, grid, { background: color ?? 'checkerboard', enlargeSmall: true })
}

/**
 * The preview of a single image: the saved file at most `edge` pixels on its longer side, never enlarged, with any
 * transparency drawn over a gray checkerboard.
 * @param file - the saved file's bytes.
 * @param width - its width.
 * @param height - its height.
 * @param edge - the longest side of the preview.
 * @returns the JPEG and its size, or undefined when the file cannot be decoded, which would leave the preview empty.
 */
export async function drawPreview(file: Buffer, width: number, height: number, edge: number): Promise<DrawnSheet | undefined> {
  const grid = sheetGrid(1, width / height, { maxEdge: edge, maxPixels: edge * edge }, { gap: 0, maxCell: Math.max(width, height) })
  const drawn = await drawSheet(sharpLibrary(), [{ image: file }], grid)
  return drawn.notDrawn.length === 0 ? drawn : undefined
}
