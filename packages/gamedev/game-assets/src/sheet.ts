/**
 * The numbered sheet of `asset_sheet`: the project images a call names, read on the Host with sharp and drawn with the
 * kit's sheet helpers on one picture within the limits of a picture an agent receives, and the new file it is saved
 * to, which never replaces a file. Each image is decoded upright, its first frame only, at most the size of its cell or
 * of its small copy's square, whichever is larger, so a set of large textures holds no full-size copy in memory and
 * each small copy is drawn from a picture at least its size. Small images, such as pixel art, are enlarged by whole
 * multiples without smoothing toward {@link SheetLook.enlargeEdge} and never past it, and larger images are never
 * enlarged. An image sharp cannot read keeps its number and an empty cell. A sheet saved without a name goes to the
 * `.wasdengine/sheets` folder of the Godot project that holds the images, which Godot skips and whose `.gdignore` and
 * `.gitignore`, from the kit's `markSheetsFolder`, keep the pictures out of the game and out of git. Sharp loads at the
 * first sheet.
 * @module @deepseek-ai/dsh-game-assets/src/sheet
 */
import { mkdir, open, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type sharp from 'sharp'
import {
  drawSheet, fitInto, markSheetsFolder, pathFolder, sheetGrid, statOf,
  type RawPicture, type SheetCell, type SheetColor, type SheetGrid, type SheetLimits,
} from '@deepseek-ai/dsh-game-mcp/kit'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import { insideFolder } from './scan.ts'

const requireSharp = createLazyRequire<typeof sharp>('sharp', import.meta.url)

/** Extensions of the images that a folder adds to a sheet, which sharp reads. */
export const SHEET_FOLDER_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])

/** WASD Engine's own folder of a project, and the folder in it that holds the sheets saved without a name. */
export const SHEETS_FOLDER = '.wasdengine/sheets'

/** The reason of an image that sharp does not read, completing "<number> <path> ...". */
export const UNREADABLE_IMAGE = 'is not an image WASD Engine can read here; use asset_view.'

/** Most pixels one image decodes to. */
const MAX_INPUT_PIXELS = 12_000 * 12_000

/** Largest ratio between two images' aspect ratios that still counts as one shape, so that their cells take it. */
const SAME_ASPECT = 1.02

/** Longest part of a decoder's message that a reason quotes. */
const MAX_REASON = 160

/** Longest name before the number of a sheet saved without a name, in characters. */
const MAX_STEM = 48

/** Most numbers tried for a sheet saved without a name. */
export const MAX_SHEET_NUMBER = 10_000

/** One image of a sheet. */
export interface SheetSource {
  /** `/`-separated path relative to the project folder. */
  readonly path: string
  /** Absolute path, whose real path lies inside the project folder's. */
  readonly absolute: string
}

/** A size in pixels. */
export interface PixelSize {
  readonly width: number
  readonly height: number
}

/** One image of a sheet once its size is read. */
export interface MeasuredImage {
  readonly source: SheetSource
  /** Its upright size; undefined when sharp cannot read it. */
  readonly size: PixelSize | undefined
  /** Why it is not drawn, completing "<number> <path> ..."; undefined when it can be. */
  readonly notDrawn: string | undefined
}

/** How a sheet looks. */
export interface SheetLook {
  /** Limits of the picture. */
  readonly limits: SheetLimits
  /**
   * Side in pixels toward which images smaller than it are enlarged by whole multiples, never past it; larger ones are
   * never enlarged.
   */
  readonly enlargeEdge: number
  /** Side of the square each image is drawn again in under the cells; undefined for none. */
  readonly small: number | undefined
  /** What shows behind each image. */
  readonly background: 'checkerboard' | SheetColor
  /** The file's type. */
  readonly format: 'jpeg' | 'png'
}

/** One numbered image of a drawn sheet. */
export interface SheetEntry {
  /** `/`-separated path relative to the project folder. */
  readonly path: string
  /** Its upright width; absent when it was not drawn. */
  readonly width?: number
  /** Its upright height; absent when it was not drawn. */
  readonly height?: number
  /** Whether any of its pixels is not fully opaque; absent when it was not drawn. */
  readonly transparent?: boolean
  /** Why it was not drawn, completing "<number> <path> ..."; absent when it was drawn. */
  readonly notDrawn?: string
}

/** A drawn sheet. */
export interface AssetSheet {
  /** The encoded file. */
  readonly data: Buffer
  readonly width: number
  readonly height: number
  /** The images in number order. */
  readonly entries: readonly SheetEntry[]
}

/**
 * The first line of an error's message, cut to {@link MAX_REASON} characters.
 * @param error - the error.
 * @returns the reason, without a final period.
 */
function reasonOf(error: unknown): string {
  const first = (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim().replace(/\.$/u, '') ?? ''
  return first.length > MAX_REASON ? `${first.slice(0, MAX_REASON - 1)}…` : first
}

/**
 * Read the upright size of each image, from its header.
 * @param sources - the images in number order.
 * @param signal - cancellation, checked before each image.
 * @returns each image with its size, or with why it cannot be drawn.
 * @throws the signal's reason once it aborts.
 */
export async function measureSheetImages(sources: readonly SheetSource[], signal: AbortSignal): Promise<MeasuredImage[]> {
  const sharpLibrary = requireSharp()
  const measured: MeasuredImage[] = []
  for (const source of sources) {
    signal.throwIfAborted()
    try {
      const { autoOrient } = await sharpLibrary(source.absolute, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
      measured.push({ source, size: { width: autoOrient.width, height: autoOrient.height }, notDrawn: undefined })
    } catch (error) {
      const reason = reasonOf(error)
      measured.push({ source, size: undefined, notDrawn: /unsupported image format/iu.test(reason) ? UNREADABLE_IMAGE : `could not be read: ${reason}.` })
    }
  }
  return measured
}

/**
 * The largest whole multiple an image is drawn at: the largest that keeps its longer side within
 * {@link SheetLook.enlargeEdge}, and 1 for an image longer than half of that side, which is never enlarged.
 * @param side - the image's longer side.
 * @param edge - the enlarging side.
 * @returns the multiple, at least 1.
 */
function largestMultiple(side: number, edge: number): number {
  return Math.max(1, Math.floor(edge / side))
}

/**
 * The grid of a sheet: a cell for every image, the drawn ones and the ones that keep an empty cell, as large as the
 * limits allow and at most the largest image's longer side, or that side's largest whole multiple within
 * {@link SheetLook.enlargeEdge} when it is smaller. The kit enlarges every picture that fits its cell at least twice
 * by the same rule, so the cells also stay shorter than the next multiple of each image's longer side: no image is
 * drawn past its own largest multiple, whatever the other images' sizes. The cells take the images' shape when they
 * all share one, else they are square.
 * @param images - the images in number order, at least one of them with a size.
 * @param look - the limits, the enlarging, and the small copies.
 * @returns the grid.
 * @throws {RangeError} when the cells and the small copies do not fit on one picture within the limits.
 */
export function assetSheetGrid(images: readonly MeasuredImage[], look: SheetLook): SheetGrid {
  const sizes = images.flatMap(image => image.size === undefined ? [] : [image.size])
  const sides = sizes.map(size => Math.max(size.width, size.height))
  const longest = Math.max(...sides)
  const maxCell = Math.min(
    longest * largestMultiple(longest, look.enlargeEdge),
    ...sides.map(side => (largestMultiple(side, look.enlargeEdge) + 1) * side - 1),
  )
  const aspects = sizes.map(size => size.width / size.height)
  const aspect = Math.max(...aspects) / Math.min(...aspects) <= SAME_ASPECT ? aspects[0] ?? 1 : 1
  return sheetGrid(images.length, aspect, look.limits, { maxCell, small: look.small })
}

/**
 * An image decoded upright, its first frame, at its own size or smaller to fit the larger of its cell and its small
 * copy's square, so that the kit draws both from it and no copy is enlarged from a picture shrunk to a smaller cell.
 * @param sharpLibrary - sharp.
 * @param path - the image's absolute path.
 * @param size - its upright size.
 * @param grid - the grid whose cell, and small copy when it has them, the image fits.
 * @returns its RGBA pixels.
 * @throws {Error} sharp's error when the file cannot be decoded.
 */
async function cellPicture(sharpLibrary: typeof sharp, path: string, size: PixelSize, grid: SheetGrid): Promise<RawPicture> {
  const copy = grid.small?.size ?? 0
  const target = fitInto(size.width, size.height, Math.max(grid.cellWidth, copy), Math.max(grid.cellHeight, copy), false)
  const image = sharpLibrary(path, { limitInputPixels: MAX_INPUT_PIXELS }).autoOrient().ensureAlpha()
  const shrunk = target.width < size.width || target.height < size.height ? image.resize(target.width, target.height, { fit: 'fill' }) : image
  const decoded = await shrunk.raw().toBuffer({ resolveWithObject: true })
  return { data: decoded.data, width: decoded.info.width, height: decoded.info.height }
}

/**
 * Whether any pixel of an RGBA picture is not fully opaque.
 * @param picture - the picture.
 * @returns true when it has transparency.
 */
function seeThrough(picture: RawPicture): boolean {
  for (let alpha = 3; alpha < picture.data.length; alpha += 4) if ((picture.data[alpha] ?? 255) < 255) return true
  return false
}

/**
 * Draw a sheet: each image in its numbered cell, in number order, and again in its small square under the cells when
 * the grid has small copies; an image that cannot be decoded keeps its number and an empty cell.
 * @param images - the images in number order, as {@link measureSheetImages} read them.
 * @param grid - the grid, from {@link assetSheetGrid}.
 * @param look - the background and the file's type.
 * @param signal - cancellation, checked before each image and before encoding.
 * @returns the encoded sheet and its entries.
 * @throws the signal's reason once it aborts.
 */
export async function drawAssetSheet(
  images: readonly MeasuredImage[], grid: SheetGrid, look: SheetLook, signal: AbortSignal,
): Promise<AssetSheet> {
  const sharpLibrary = requireSharp()
  const cells: SheetCell[] = []
  const entries: SheetEntry[] = []
  for (const [index, { source, size, notDrawn }] of images.entries()) {
    signal.throwIfAborted()
    let entry: SheetEntry = { path: source.path, notDrawn: notDrawn ?? UNREADABLE_IMAGE }
    let picture: RawPicture | undefined
    if (size !== undefined) {
      try {
        picture = await cellPicture(sharpLibrary, source.absolute, size, grid)
        entry = { path: source.path, width: size.width, height: size.height, transparent: seeThrough(picture) }
      } catch (error) {
        entry = { path: source.path, notDrawn: `could not be drawn: ${reasonOf(error)}.` }
      }
    }
    cells.push({ image: picture, number: index + 1 })
    entries.push(entry)
  }
  signal.throwIfAborted()
  const sheet = await drawSheet(sharpLibrary, cells, grid, { background: look.background, format: look.format, enlargeSmall: true })
  // The cells hold decoded pictures, which the kit only resizes; a failure there leaves the cell empty all the same.
  for (const { index, reason } of sheet.notDrawn) {
    const path = entries[index]?.path ?? ''
    entries[index] = { path, notDrawn: `could not be drawn: ${reason}.` }
  }
  return { data: sheet.data, width: sheet.width, height: sheet.height, entries }
}

/**
 * The folder that holds the images of a sheet: the deepest folder that holds all of them.
 * @param paths - the images' `/`-separated paths relative to the project folder.
 * @returns the folder relative to the project folder; empty for the project folder.
 */
export function commonFolder(paths: readonly string[]): string {
  const folders = paths.map(path => pathFolder(path).split('/').filter(part => part !== ''))
  const first = folders[0] ?? []
  let depth = 0
  while (depth < first.length && folders.every(parts => parts[depth] === first[depth])) depth++
  return first.slice(0, depth).join('/')
}

/**
 * The name of a sheet saved without a name, before its number: the last name of the images' folder in lowercase
 * letters and digits joined by hyphens, or `images` for the project folder.
 * @param folder - the images' folder relative to the project folder.
 * @returns the name.
 */
export function sheetStem(folder: string): string {
  const words = (folder.slice(folder.lastIndexOf('/') + 1).normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join('-')
  return Array.from(words).slice(0, MAX_STEM).join('').replace(/-+$/u, '') || 'images'
}

/**
 * The folder for the sheets of images saved without a name: {@link SHEETS_FOLDER} in the nearest folder from the
 * images' folder up to the project folder that holds a Godot project, so that the sheet counts as that game's, else in
 * the project folder.
 * @param project - absolute project folder.
 * @param folder - the images' folder relative to the project folder.
 * @returns the absolute folder, which may not exist yet.
 */
export async function sheetsFolderFor(project: string, folder: string): Promise<string> {
  const parts = folder.split('/').filter(part => part !== '')
  for (let depth = parts.length; depth > 0; depth--) {
    const candidate = join(project, ...parts.slice(0, depth))
    if ((await statOf(join(candidate, 'project.godot')))?.isFile() === true) return join(candidate, SHEETS_FOLDER)
  }
  return join(project, SHEETS_FOLDER)
}

/**
 * Make a folder for a sheet inside the project folder, unless it exists: the folder's nearest existing ancestor must
 * lie inside the project folder by its real path, so that no folder is made, and no file written, through a link
 * that leads out of the project.
 * @param project - absolute project folder.
 * @param folder - absolute folder of the sheet.
 * @returns false when the folder leads outside the project folder.
 * @throws when the folder cannot be made, such as where a file has the name of one of its folders.
 */
export async function makeSheetFolder(project: string, folder: string): Promise<boolean> {
  let existing = folder
  while ((await statOf(existing)) === undefined && dirname(existing) !== existing) existing = dirname(existing)
  if (!insideFolder(await realpath(project), await realpath(existing))) return false
  await mkdir(folder, { recursive: true })
  return insideFolder(await realpath(project), await realpath(folder))
}

/**
 * Write a file only where nothing has its path, as one exclusive creation, so that two calls never write one path and
 * no file, and no link, is replaced; a write that fails removes what it made.
 * @param path - absolute path, whose folder exists.
 * @param data - the file's bytes.
 * @returns false when a file, folder, or link has the path.
 */
export async function writeNewFile(path: string, data: Uint8Array): Promise<boolean> {
  let handle
  try {
    handle = await open(path, 'wx')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  let written = false
  try {
    await handle.writeFile(data)
    written = true
  } finally {
    await handle.close()
    if (!written) await rm(path, { force: true })
  }
  return true
}

/**
 * Save a sheet without a name: as `<stem>-<n>.<extension>` in a sheets folder, with the first free number from 1,
 * after the folder's `.gdignore` and `.gitignore`, which keep Godot from importing its pictures and git from listing
 * them, unless it holds them already.
 * @param folder - absolute sheets folder, which exists.
 * @param stem - the name before the number.
 * @param extension - the file's extension.
 * @param data - the file's bytes.
 * @returns the absolute path of the saved file; undefined, with nothing saved, when the first
 * {@link MAX_SHEET_NUMBER} numbers are all taken.
 */
export async function saveNumberedSheet(folder: string, stem: string, extension: string, data: Uint8Array): Promise<string | undefined> {
  await markSheetsFolder(folder)
  for (let number = 1; number <= MAX_SHEET_NUMBER; number++) {
    const path = join(folder, `${stem}-${String(number)}.${extension}`)
    if (await writeNewFile(path, data)) return path
  }
  return undefined
}
