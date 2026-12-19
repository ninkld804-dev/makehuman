/**
 * The numbered sheets that game tool plugins draw, so that one picture shows an agent many images: a grid of equal cells
 * that fits the limits of a picture an agent receives, the size each picture is drawn at in its cell, the checkerboard
 * that shows transparency, the pixel font of the cells' numbers, {@link drawSheet}, which decodes, fits, places, and
 * encodes a whole sheet, and {@link markSheetsFolder}, which keeps the pictures of a game project's sheets folder out of
 * the game and out of git. The kit imports no image library: {@link drawSheet} takes the plugin's own sharp, typed by the
 * few calls it makes ({@link SheetSharp}), so neither the kit's code nor its declarations need sharp.
 * @module @deepseek-ai/dsh-game-mcp/src/sheet
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** One RGBA picture in memory. */
export interface RawPicture {
  readonly data: Buffer
  readonly width: number
  readonly height: number
}

/** The size a picture is drawn at. */
export interface Fit {
  readonly width: number
  readonly height: number
  /** Whether the picture is enlarged by a whole multiple without smoothing. */
  readonly nearest: boolean
}

/**
 * The size a picture is drawn at in a box: a whole multiple of its size, enlarged without smoothing, when it fits at
 * least twice and may be enlarged; else its own size, or smaller to fit.
 * @param width - the picture's width.
 * @param height - the picture's height.
 * @param boxWidth - the box's width.
 * @param boxHeight - the box's height.
 * @param enlarge - whether a picture that fits at least twice is enlarged.
 * @returns the size, at most the box's.
 */
export function fitInto(width: number, height: number, boxWidth: number, boxHeight: number, enlarge: boolean): Fit {
  const factor = enlarge ? Math.floor(Math.min(boxWidth / width, boxHeight / height)) : 1
  if (factor >= 2) return { width: width * factor, height: height * factor, nearest: true }
  const scale = Math.min(1, boxWidth / width, boxHeight / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), nearest: false }
}

/** Pixel font glyphs, 5 wide and 7 tall, `#` drawn. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': [' ### ', '#   #', '#  ##', '# # #', '##  #', '#   #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  '2': [' ### ', '#   #', '    #', '   # ', '  #  ', ' #   ', '#####'],
  '3': ['#### ', '    #', '    #', ' ### ', '    #', '    #', '#### '],
  '4': ['   # ', '  ## ', ' # # ', '#  # ', '#####', '   # ', '   # '],
  '5': ['#####', '#    ', '#### ', '    #', '    #', '#   #', ' ### '],
  '6': [' ### ', '#    ', '#    ', '#### ', '#   #', '#   #', ' ### '],
  '7': ['#####', '    #', '   # ', '  #  ', ' #   ', ' #   ', ' #   '],
  '8': [' ### ', '#   #', '#   #', ' ### ', '#   #', '#   #', ' ### '],
  '9': [' ### ', '#   #', '#   #', ' ####', '    #', '    #', ' ### '],
  'A': [' ### ', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  'D': ['#### ', '#   #', '#   #', '#   #', '#   #', '#   #', '#### '],
  'E': ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#####'],
  'F': ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#    '],
  'G': [' ### ', '#   #', '#    ', '# ###', '#   #', '#   #', ' ####'],
  'I': [' ### ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  'M': ['#   #', '## ##', '# # #', '#   #', '#   #', '#   #', '#   #'],
  'N': ['#   #', '##  #', '# # #', '#  ##', '#   #', '#   #', '#   #'],
  'O': [' ### ', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  'S': [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
  'V': ['#   #', '#   #', '#   #', '#   #', '#   #', ' # # ', '  #  '],
  ' ': ['     ', '     ', '     ', '     ', '     ', '     ', '     '],
}

/**
 * Draw a label: white pixel-font text on a dark box.
 * @param text - digits and the letters of GIF, ANIM, VIDEO, and MS; other characters are skipped.
 * @param scale - size of one font pixel.
 * @returns the label.
 */
export function drawLabel(text: string, scale: number): RawPicture {
  // The glyphs are ASCII, so splitting into UTF-16 units loses nothing.
  const glyphs = text.toUpperCase().split('').flatMap(character => GLYPHS[character] === undefined ? [] : [GLYPHS[character]])
  const pad = 2 * scale
  const width = Math.max(1, glyphs.length * 6 - 1) * scale + 2 * pad
  const height = 7 * scale + 2 * pad
  const data = Buffer.alloc(width * height * 4)
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = 17
    data[offset + 1] = 17
    data[offset + 2] = 20
    data[offset + 3] = 224
  }
  glyphs.forEach((rows, index) => {
    rows.forEach((row, y) => {
      for (let x = 0; x < 5; x++) {
        if (row[x] !== '#') continue
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const offset = ((pad + y * scale + dy) * width + pad + (index * 6 + x) * scale + dx) * 4
            data[offset] = 255
            data[offset + 1] = 255
            data[offset + 2] = 255
            data[offset + 3] = 255
          }
        }
      }
    })
  })
  return { data, width, height }
}

/**
 * A checkerboard that shows where an image is transparent.
 * @param width - its width.
 * @param height - its height.
 * @returns the checkerboard.
 */
export function checkerboard(width: number, height: number): RawPicture {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = ((x >> 3) + (y >> 3)) % 2 === 0 ? 58 : 44
      const offset = (y * width + x) * 4
      data[offset] = shade
      data[offset + 1] = shade
      data[offset + 2] = shade
      data[offset + 3] = 255
    }
  }
  return { data, width, height }
}

/** One picture placed on a sheet. */
export interface Placement {
  readonly picture: RawPicture
  readonly left: number
  readonly top: number
}

/** Pixels between cells and around a sheet whose cells do not touch. */
export const SHEET_GAP = 8

/** Limits of a picture an agent receives. */
export interface SheetLimits {
  /** Longest side, in pixels. */
  readonly maxEdge: number
  /** Most pixels. */
  readonly maxPixels: number
}

/** Where a sheet draws a small copy of each picture: in rows under its cells, in the pictures' order. */
export interface SmallCopies {
  /** Side of each copy's square, in pixels. */
  readonly size: number
  /** Copies in one row. */
  readonly columns: number
  /** Rows of copies. */
  readonly rows: number
  /** Top of the first row on the sheet, in pixels. */
  readonly top: number
}

/** A grid of equal cells that fits the limits. */
export interface SheetGrid {
  /** Pictures the grid holds. */
  readonly count: number
  readonly columns: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  /** Pixels between cells and around the sheet. */
  readonly gap: number
  /** Width of the sheet in pixels. */
  readonly width: number
  /** Height of the sheet in pixels, with the small copies. */
  readonly height: number
  /** The small copies under the cells, when the grid leaves room for them. */
  readonly small?: SmallCopies
}

/** The choices of {@link sheetGrid}. */
export interface SheetGridOptions {
  /** Pixels between cells and around the sheet; 0 for tiles that touch. Default: {@link SHEET_GAP}. */
  readonly gap?: number | undefined
  /**
   * Most pixels of a cell's longer side, a whole number; pass the pictures' own longer side so that none is enlarged.
   * Default: no cap.
   */
  readonly maxCell?: number | undefined
  /** Most columns, a whole number. Default: no cap. */
  readonly maxColumns?: number | undefined
  /**
   * Room for a copy of every picture in a square of this many pixels, a whole number, such as the size a game shows icons
   * at: rows of copies under the cells, as many in a row as the sheet's width holds, with the same gap. Default: none.
   */
  readonly small?: number | undefined
}

/**
 * The grid with the largest cells for `count` pictures of one aspect ratio within the limits: for each number of
 * columns, the largest cell whose sheet stays within the longest side and the pixels, and of those the largest cell, a
 * tie going to the smaller sheet and then to fewer columns. The cell's longer side is a whole number of pixels and its
 * shorter side the nearest whole pixel to the aspect ratio, a tie going to the smaller.
 * @param count - the pictures, at least 1.
 * @param aspect - width over height of the pictures, such as 1280 / 720.
 * @param limits - the sheet's limits.
 * @param options - gap, largest cell, most columns, and small copies.
 * @returns the grid.
 * @throws {RangeError} when a number is out of range, or when not even 1-pixel cells fit.
 */
export function sheetGrid(count: number, aspect: number, limits: SheetLimits, options: SheetGridOptions = {}): SheetGrid {
  const gap = options.gap ?? SHEET_GAP
  if (!Number.isInteger(count) || count < 1) throw new RangeError(`A sheet holds at least 1 picture, not ${count}.`)
  if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError(`A sheet's aspect ratio is a positive number, not ${aspect}.`)
  if (!Number.isInteger(gap) || gap < 0) throw new RangeError(`A sheet's gap is a whole number of pixels, not ${gap}.`)
  const whole = [['small copies', options.small], ['largest cell', options.maxCell], ['most columns', options.maxColumns]] as const
  for (const [name, value] of whole) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
      throw new RangeError(`A sheet's ${name} is a whole number from 1, not ${value}.`)
    }
  }
  let best: SheetGrid | undefined
  for (let columns = 1; columns <= Math.min(count, options.maxColumns ?? count); columns++) {
    const grid = largestCells(count, columns, aspect, limits, gap, options)
    if (grid !== undefined && (best === undefined || larger(grid, best))) best = grid
  }
  if (best === undefined) {
    throw new RangeError(`${count} pictures do not fit on one sheet within ${limits.maxEdge} px a side and ${limits.maxPixels} pixels.`)
  }
  return best
}

/**
 * The grid of the largest cells with a given number of columns.
 * @param count - the pictures.
 * @param columns - the columns.
 * @param aspect - width over height of the pictures.
 * @param limits - the sheet's limits.
 * @param gap - pixels between cells and around the sheet.
 * @param options - largest cell and small copies.
 * @returns the grid, or undefined when not even 1-pixel cells fit.
 */
function largestCells(
  count: number, columns: number, aspect: number, limits: SheetLimits, gap: number, options: SheetGridOptions,
): SheetGrid | undefined {
  const rows = Math.ceil(count / columns)
  const stretch = Math.max(aspect, 1 / aspect)
  // Upper bounds of the longer side: the cells along it, and the pixels of the cells alone, whose shorter side is at
  // least the exact one less half a pixel. Small copies or the fit at a smaller side may still make a larger side fail.
  const perCell = limits.maxPixels / (columns * rows)
  const bound = Math.min(
    Math.floor((limits.maxEdge - gap) / (aspect >= 1 ? columns : rows)) - gap,
    Math.floor(stretch / 4 + Math.sqrt((stretch * stretch) / 16 + stretch * perCell)) + 1,
    options.maxCell ?? Number.POSITIVE_INFINITY,
  )
  for (let side = bound; side >= 1; side--) {
    const shorter = Math.max(1, Math.ceil(side / stretch - 0.5 - 1e-9))
    const grid = gridOf(count, columns, rows, aspect >= 1 ? side : shorter, aspect >= 1 ? shorter : side, gap, options.small)
    if (grid === undefined || grid.width > limits.maxEdge || grid.height > limits.maxEdge) continue
    if (grid.width * grid.height <= limits.maxPixels) return grid
  }
  return undefined
}

/**
 * A grid of given cells.
 * @param count - the pictures.
 * @param columns - the columns.
 * @param rows - the rows.
 * @param cellWidth - each cell's width.
 * @param cellHeight - each cell's height.
 * @param gap - pixels between cells and around the sheet.
 * @param small - side of each small copy, or undefined for none.
 * @returns the grid, or undefined when not one small copy fits in the sheet's width.
 */
function gridOf(
  count: number, columns: number, rows: number, cellWidth: number, cellHeight: number, gap: number, small: number | undefined,
): SheetGrid | undefined {
  const width = gap + columns * (cellWidth + gap)
  const cellsHeight = gap + rows * (cellHeight + gap)
  const grid = { count, columns, rows, cellWidth, cellHeight, gap, width, height: cellsHeight }
  if (small === undefined) return grid
  const perRow = Math.floor((width - gap) / (small + gap))
  if (perRow < 1) return undefined
  const smallRows = Math.ceil(count / perRow)
  return {
    ...grid,
    height: cellsHeight + smallRows * (small + gap),
    small: { size: small, columns: perRow, rows: smallRows, top: cellsHeight },
  }
}

/**
 * Whether a grid's cells are larger than another's, or as large on a smaller sheet.
 * @param grid - the grid.
 * @param other - the other grid.
 * @returns true when `grid` is the better one.
 */
function larger(grid: SheetGrid, other: SheetGrid): boolean {
  const cell = grid.cellWidth * grid.cellHeight
  const otherCell = other.cellWidth * other.cellHeight
  return cell > otherCell || (cell === otherCell && grid.width * grid.height < other.width * other.height)
}

/**
 * The top-left corner of cell `index` in a grid.
 * @param grid - the grid.
 * @param index - the cell, from 0 in reading order.
 * @returns the corner on the sheet.
 */
export function cellOrigin(grid: SheetGrid, index: number): { left: number; top: number } {
  return {
    left: grid.gap + (index % grid.columns) * (grid.cellWidth + grid.gap),
    top: grid.gap + Math.floor(index / grid.columns) * (grid.cellHeight + grid.gap),
  }
}

/** The choices of {@link cellPlacements}. */
export interface CellOptions {
  /** The number drawn in the cell's top-left corner. Default: none. */
  readonly number?: number | undefined
  /** The picture under the cell's picture, as large as the cell, such as a {@link checkerboard}. Default: none. */
  readonly background?: RawPicture | undefined
  /**
   * Largest size of one pixel of the number's font, a whole number; a number that does not fit in the cell at this size
   * is drawn smaller. Default: one per 96 pixels of the cell's shorter side, from 2 to 4.
   */
  readonly labelScale?: number | undefined
}

/**
 * The placements that draw one fitted picture in its cell: the background, the picture centered, and its number in the
 * top-left corner, in that order. The number is drawn at the largest size up to `labelScale` at which it fits in the
 * cell, and in a cell too small for it even at size 1, cut to the cell, so that no placement reaches past its cell.
 * @param grid - the grid.
 * @param index - the cell, from 0 in reading order.
 * @param picture - the picture, at most the cell's size, as {@link fitInto} makes it; undefined for a cell that stays empty.
 * @param options - number, background, and the number's size.
 * @returns the placements in drawing order.
 */
export function cellPlacements(grid: SheetGrid, index: number, picture: RawPicture | undefined, options: CellOptions = {}): Placement[] {
  const { left, top } = cellOrigin(grid, index)
  const placements = boxPlacements(left, top, grid.cellWidth, grid.cellHeight, picture, options.background)
  if (options.number !== undefined) {
    const scale = options.labelScale ?? Math.max(2, Math.min(4, Math.round(Math.min(grid.cellWidth, grid.cellHeight) / 96)))
    placements.push({ picture: cellLabel(String(options.number), scale, grid.cellWidth, grid.cellHeight), left, top })
  }
  return placements
}

/**
 * A cell's number that stays within its cell: the label at the largest size from `scale` down to 1 that fits, or else
 * the label at size 1 cut to the cell's size from its top-left corner.
 * @param text - the number.
 * @param scale - the largest size of one pixel of the font.
 * @param cellWidth - the cell's width.
 * @param cellHeight - the cell's height.
 * @returns the label, at most the cell's size.
 */
function cellLabel(text: string, scale: number, cellWidth: number, cellHeight: number): RawPicture {
  for (let size = scale; size > 1; size--) {
    const label = drawLabel(text, size)
    if (label.width <= cellWidth && label.height <= cellHeight) return label
  }
  const label = drawLabel(text, 1)
  const width = Math.min(label.width, cellWidth)
  const height = Math.min(label.height, cellHeight)
  if (width === label.width && height === label.height) return label
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) label.data.copy(data, y * width * 4, y * label.width * 4, (y * label.width + width) * 4)
  return { data, width, height }
}

/**
 * The placements of a picture centered in a box over a background.
 * @param left - the box's left edge.
 * @param top - the box's top edge.
 * @param boxWidth - the box's width.
 * @param boxHeight - the box's height.
 * @param picture - the picture, at most the box's size, or undefined for none.
 * @param background - the picture under it, as large as the box, or undefined for none.
 * @returns the placements in drawing order.
 */
function boxPlacements(
  left: number, top: number, boxWidth: number, boxHeight: number, picture: RawPicture | undefined, background: RawPicture | undefined,
): Placement[] {
  const placements: Placement[] = background === undefined ? [] : [{ picture: background, left, top }]
  if (picture !== undefined) {
    placements.push({
      picture,
      left: left + Math.floor((boxWidth - picture.width) / 2),
      top: top + Math.floor((boxHeight - picture.height) / 2),
    })
  }
  return placements
}

/**
 * The sharp calls that {@link drawSheet} makes, so that a plugin passes the sharp it loads and neither the kit's code
 * nor its declarations need sharp. `typeof sharp` of sharp 0.35 is one.
 */
export interface SheetSharp {
  /** A new image of one color. */
  (options: {
    readonly create: {
      readonly width: number
      readonly height: number
      readonly channels: 4
      readonly background: { readonly r: number; readonly g: number; readonly b: number; readonly alpha: number }
    }
  }): SheetImage
  /** An image file's bytes, or raw RGBA pixels. */
  (input: Buffer, options: {
    readonly limitInputPixels?: number
    readonly raw?: { readonly width: number; readonly height: number; readonly channels: 4 }
  }): SheetImage
}

/** One sharp image and the calls {@link drawSheet} makes on it. */
export interface SheetImage {
  /** Its size once turned upright. */
  metadata(): Promise<{ readonly autoOrient: { readonly width: number; readonly height: number } }>
  autoOrient(): SheetImage
  ensureAlpha(): SheetImage
  resize(width: number, height: number, options: { readonly fit: 'fill'; readonly kernel?: 'nearest' }): SheetImage
  composite(images: Array<{
    readonly input: Buffer
    readonly raw: { readonly width: number; readonly height: number; readonly channels: 4 }
    readonly left: number
    readonly top: number
  }>): SheetImage
  jpeg(options: { readonly quality: number; readonly chromaSubsampling: string; readonly mozjpeg: boolean }): SheetImage
  png(options: { readonly compressionLevel: number }): SheetImage
  raw(): SheetImage
  toBuffer(options: { readonly resolveWithObject: true }): Promise<{
    readonly data: Buffer
    readonly info: { readonly width: number; readonly height: number }
  }>
}

/** A color: red, green, and blue from 0 to 255. */
export interface SheetColor {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** One picture of a sheet: an image file's bytes, or pixels already in memory; absent for a cell that stays empty under its number. */
export interface SheetCell {
  readonly image?: Buffer | RawPicture | undefined
  /** The number in the cell's top-left corner. Default: none. */
  readonly number?: number | undefined
}

/** The choices of {@link drawSheet}. */
export interface DrawSheetOptions {
  /** What shows behind each picture: a gray checkerboard, which shows transparency, or a color. Default: the checkerboard. */
  readonly background?: 'checkerboard' | SheetColor | undefined
  /** The file's type. Default: JPEG. */
  readonly format?: 'jpeg' | 'png' | undefined
  /** JPEG quality, from 1 to 100. Default: 88. */
  readonly quality?: number | undefined
  /** Whether a picture that fits its cell at least twice is enlarged by a whole multiple without smoothing. Default: false. */
  readonly enlargeSmall?: boolean | undefined
  /**
   * Largest size of one pixel of the numbers' font, smaller where a number does not fit its cell, as
   * {@link cellPlacements} takes it. Default: as it chooses it.
   */
  readonly labelScale?: number | undefined
}

/** A cell whose image could not be decoded: it stays empty under its number. */
export interface NotDrawnCell {
  /** The cell, from 0. */
  readonly index: number
  /** The first line of the decoder's message. */
  readonly reason: string
}

/** A drawn sheet. */
export interface DrawnSheet {
  /** The encoded file. */
  readonly data: Buffer
  readonly width: number
  readonly height: number
  /** The cells whose image could not be decoded, in cell order. */
  readonly notDrawn: readonly NotDrawnCell[]
}

/** Most pixels one image file decodes to. */
const MAX_INPUT_PIXELS = 12_000 * 12_000

/** The sheet's own color, between and around the cells. */
const SHEET_COLOR = { r: 24, g: 24, b: 27, alpha: 1 }

/**
 * Draw a sheet: each cell's image fitted into its cell (never enlarged, except small pixel art by whole multiples when
 * `enlargeSmall` is set, as the reference sheet does), centered over the background, with its number within the cell as
 * {@link cellPlacements} draws it, so that every grid from {@link sheetGrid} can be drawn; when the grid has small copies,
 * each image again fitted into its small square, in the same order, without numbers. The images decode one after
 * another, upright and with their first frame only, and are resized to the size they are drawn at.
 * @param sharpLibrary - the plugin's sharp.
 * @param cells - the cells in order, at most the grid's count.
 * @param grid - the grid, from {@link sheetGrid}.
 * @param options - background, file type, quality, and enlarging.
 * @returns the encoded file (JPEG quality 88 at 4:4:4 by default, or PNG) with its size, and the cells not drawn.
 * @throws {RangeError} when there are more cells than the grid has.
 */
export async function drawSheet(
  sharpLibrary: SheetSharp, cells: readonly SheetCell[], grid: SheetGrid, options: DrawSheetOptions = {},
): Promise<DrawnSheet> {
  if (cells.length > grid.count) throw new RangeError(`${cells.length} cells do not fit in a grid of ${grid.count}.`)
  const backdrop = options.background ?? 'checkerboard'
  const ground = (width: number, height: number): RawPicture =>
    backdrop === 'checkerboard' ? checkerboard(width, height) : filled(width, height, backdrop)
  const cellGround = ground(grid.cellWidth, grid.cellHeight)
  const small = grid.small
  const smallGround = small === undefined ? undefined : ground(small.size, small.size)
  const enlarge = options.enlargeSmall ?? false
  const placements: Placement[] = []
  const notDrawn: NotDrawnCell[] = []
  for (const [index, cell] of cells.entries()) {
    let drawn: { readonly picture: RawPicture; readonly copy: RawPicture | undefined } | undefined
    if (cell.image !== undefined) {
      try {
        const picture = await fitted(sharpLibrary, cell.image, grid.cellWidth, grid.cellHeight, enlarge)
        drawn = { picture, copy: small === undefined ? undefined : await fitted(sharpLibrary, cell.image, small.size, small.size, enlarge) }
      } catch (error) {
        notDrawn.push({ index, reason: (error instanceof Error ? error.message : String(error)).replace(/\n[\s\S]*/u, '').trim() })
      }
    }
    const cellOptions = { number: cell.number, background: cellGround, labelScale: options.labelScale }
    placements.push(...cellPlacements(grid, index, drawn?.picture, cellOptions))
    if (small !== undefined) {
      const left = grid.gap + (index % small.columns) * (small.size + grid.gap)
      const top = small.top + Math.floor(index / small.columns) * (small.size + grid.gap)
      placements.push(...boxPlacements(left, top, small.size, small.size, drawn?.copy, smallGround))
    }
  }
  const sheet = sharpLibrary({ create: { width: grid.width, height: grid.height, channels: 4, background: SHEET_COLOR } })
    .composite(placements.map(({ picture, left, top }) => ({
      input: picture.data,
      raw: { width: picture.width, height: picture.height, channels: 4 as const },
      left,
      top,
    })))
  const encoded = options.format === 'png'
    ? sheet.png({ compressionLevel: 9 })
    : sheet.jpeg({ quality: options.quality ?? 88, chromaSubsampling: '4:4:4', mozjpeg: true })
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, notDrawn }
}

/**
 * A picture of one color.
 * @param width - its width.
 * @param height - its height.
 * @param color - its color.
 * @returns the picture, opaque.
 */
function filled(width: number, height: number, color: SheetColor): RawPicture {
  const data = Buffer.alloc(width * height * 4, 255)
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = color.r
    data[offset + 1] = color.g
    data[offset + 2] = color.b
  }
  return { data, width, height }
}

/**
 * An image fitted into a box as {@link fitInto} sizes it, decoded or resized by sharp.
 * @param sharpLibrary - the plugin's sharp.
 * @param image - an image file's bytes, decoded upright with its first frame only, or pixels in memory.
 * @param boxWidth - the box's width.
 * @param boxHeight - the box's height.
 * @param enlarge - whether a picture that fits at least twice is enlarged without smoothing.
 * @returns the picture, at most the box's size.
 * @throws {Error} sharp's error when the image cannot be decoded.
 */
async function fitted(
  sharpLibrary: SheetSharp, image: Buffer | RawPicture, boxWidth: number, boxHeight: number, enlarge: boolean,
): Promise<RawPicture> {
  if (Buffer.isBuffer(image)) {
    const file = sharpLibrary(image, { limitInputPixels: MAX_INPUT_PIXELS })
    const { width, height } = (await file.metadata()).autoOrient
    return await pixels(sized(file.autoOrient().ensureAlpha(), width, height, fitInto(width, height, boxWidth, boxHeight, enlarge)))
  }
  const fit = fitInto(image.width, image.height, boxWidth, boxHeight, enlarge)
  if (fit.width === image.width && fit.height === image.height) return image
  const source = sharpLibrary(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
  return await pixels(sized(source, image.width, image.height, fit))
}

/**
 * An image resized to a fit, unless it has that size already.
 * @param image - the image.
 * @param width - its width.
 * @param height - its height.
 * @param fit - the size to draw it at.
 * @returns the image at that size.
 */
function sized(image: SheetImage, width: number, height: number, fit: Fit): SheetImage {
  if (fit.width === width && fit.height === height) return image
  return image.resize(fit.width, fit.height, fit.nearest ? { fit: 'fill', kernel: 'nearest' } : { fit: 'fill' })
}

/**
 * An image's RGBA pixels.
 * @param image - the image, with an alpha channel.
 * @returns its pixels.
 */
async function pixels(image: SheetImage): Promise<RawPicture> {
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/**
 * What the `.gitignore` file of a game project's sheets folder, `.wasdengine/sheets`, holds: the pictures that the game
 * tools draw there, the JPEG sheets of image sets and the PNG sheets of models with the work files of a sheet that a
 * stopped run left.
 */
export const SHEETS_GITIGNORE = '# Pictures that WASD Engine drew of sets of images and models.\n*.jpg\n*.png\n'

/**
 * Give a game project's sheets folder the files that keep its pictures out of the game and out of git: an empty
 * `.gdignore` and {@link SHEETS_GITIGNORE} as `.gitignore`, each written only when the folder lacks it, so a file that
 * the folder holds already, such as one the user wrote, stays as it is.
 * @param folder - absolute path of the folder, which exists.
 * @returns when both files are there.
 * @throws the write's error for anything but a file that exists.
 */
export async function markSheetsFolder(folder: string): Promise<void> {
  for (const [name, content] of [['.gdignore', ''], ['.gitignore', SHEETS_GITIGNORE]] as const) {
    try {
      await writeFile(join(folder, name), content, { flag: 'wx' })
    } catch (error) {
      // A file that the folder holds already stays as it is.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}
