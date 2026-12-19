/**
 * The image files of the image tool: each image a call sends, fitted to what the WASD Engine API takes, and the first
 * image of a `match_first` set fitted to the bytes its later requests keep for it; the folders a call names among its
 * images; and each generated image as the tool saves it, in the file type its path names, with its art fitted, or
 * cropped, to the size the call asked for. Sharp loads at the first call that reads or converts an image.
 * @module @deepseek-ai/dsh-image-generation/src/files
 */
import { readdir } from 'node:fs/promises'
import { extname } from 'node:path'
import type sharp from 'sharp'
import type { Metadata, Sharp } from 'sharp'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import type { RawPicture } from '@deepseek-ai/dsh-game-mcp/kit'
import type { PixelBox, RgbaPixels } from './art.ts'
import type { GeneratedImage, ImageFormat, SentImage } from './types.ts'

const requireSharp = createLazyRequire<typeof sharp>('sharp', import.meta.url)

/**
 * The sharp module, loaded at its first use.
 * @returns sharp.
 */
export function sharpLibrary(): typeof sharp {
  return requireSharp()
}

/** Longest side of an image the tool sends; a larger image is scaled down to it. */
export const MAX_SENT_SIDE = 2048

/** Largest image file the API takes. */
export const MAX_SENT_BYTES = 7 * 1024 * 1024

/** Largest total of one request's image files that the API takes. */
export const MAX_SENT_TOTAL_BYTES = 14 * 1024 * 1024

/**
 * Bytes that each later request of a `match_first` set keeps for the first image, which is fitted to them; the call's
 * own images of such a request may hold the rest of {@link MAX_SENT_TOTAL_BYTES}.
 */
export const MATCH_IMAGE_BYTES = 2 * 1024 * 1024

/** Shortest longer side the first image of a `match_first` set is scaled down to; a JPEG of it is far below 1 MB. */
const MIN_MATCH_SIDE = 256

/** The share of its longer side that the first image of a `match_first` set keeps at each step down. */
const MATCH_SCALE_STEP = 0.75

/** Largest file the tool reads as an image to send. */
export const MAX_READ_BYTES = 100 * 1024 * 1024

/** Most pixels an image the tool reads may decode to. */
const MAX_INPUT_PIXELS = 16_384 * 16_384

/** Longest side an SVG image is drawn at before it is sent. */
const SVG_SIDE = 1024

/** The file types the API takes as they are. */
const SENT_FORMATS: ReadonlySet<string> = new Set<ImageFormat>(['png', 'jpeg', 'webp'])

/** The extensions of the files that a folder among a call's images stands for. */
const FOLDER_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

/** The order of a folder's images: by name, with numbers in names compared as numbers. */
const NAME_ORDER = new Intl.Collator('en', { numeric: true })

/** An image file as the tool saves it. */
export interface SavedImage {
  readonly data: Buffer
  readonly width: number
  readonly height: number
}

/** A file the tool cannot send; the message completes "<file> ...". */
export class UnreadableImage extends Error {
  override name = 'UnreadableImage'
}

/**
 * Read an image file's header.
 * @throws UnreadableImage when sharp cannot read it.
 */
async function metadataOf(file: Buffer): Promise<Metadata> {
  try {
    return await requireSharp()(file, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
  } catch (error) {
    throw new UnreadableImage('is not an image file WASD Engine can read; use a PNG, JPEG, or WebP file.', { cause: error })
  }
}

/** Whether a file goes to the API as it is: a PNG, JPEG, or WebP file, upright, one frame, and within the limits. */
function sentAsIs(meta: Metadata, file: Buffer, maxBytes: number): boolean {
  const upright = meta.orientation === undefined || meta.orientation === 1
  const small = Math.max(meta.autoOrient.width, meta.autoOrient.height) <= MAX_SENT_SIDE && file.byteLength <= maxBytes
  return SENT_FORMATS.has(meta.format) && upright && (meta.pages ?? 1) === 1 && small
}

/**
 * An image file fitted to what the API takes. A PNG, JPEG, or WebP file that is upright, one frame, at most
 * {@link MAX_SENT_SIDE} pixels on its longest side, and at most {@link MAX_SENT_BYTES} is sent unchanged. Any other
 * image sharp reads, such as a GIF, a TIFF, an SVG, or a larger photo, is turned upright, scaled down to fit, and saved
 * as PNG when it has transparency and as JPEG otherwise, or as WebP when that file is still too large.
 * @param file - the file's bytes.
 * @returns the image to send.
 * @throws UnreadableImage when sharp cannot read the file, or it cannot be made small enough.
 */
export async function fitForSending(file: Buffer): Promise<SentImage> {
  const load = requireSharp()
  const meta = await metadataOf(file)
  const { width, height } = meta.autoOrient
  if (sentAsIs(meta, file, MAX_SENT_BYTES)) return { mimeType: `image/${meta.format as ImageFormat}`, data: file, width, height }
  const density = meta.format === 'svg' ? Math.min(100_000, Math.max(1, (72 * SVG_SIDE) / Math.max(width, height))) : undefined
  const fitted = load(file, { limitInputPixels: MAX_INPUT_PIXELS, ...density === undefined ? {} : { density } })
    .autoOrient()
    .resize({ width: MAX_SENT_SIDE, height: MAX_SENT_SIDE, fit: 'inside', withoutEnlargement: true })
  try {
    let mimeType: SentImage['mimeType'] = meta.hasAlpha ? 'image/png' : 'image/jpeg'
    const first = meta.hasAlpha
      ? fitted.clone().png({ compressionLevel: 9 })
      : fitted.clone().jpeg({ quality: 90, mozjpeg: true })
    let encoded = await first.toBuffer({ resolveWithObject: true })
    if (encoded.data.byteLength > MAX_SENT_BYTES) {
      mimeType = 'image/webp'
      encoded = await fitted.clone().webp({ quality: 90 }).toBuffer({ resolveWithObject: true })
    }
    if (encoded.data.byteLength > MAX_SENT_BYTES) throw new UnreadableImage(`is larger than ${MAX_SENT_BYTES / (1024 * 1024)} MB even scaled down; pass a smaller image.`)
    return { mimeType, data: encoded.data, width: encoded.info.width, height: encoded.info.height }
  } catch (error) {
    if (error instanceof UnreadableImage) throw error
    throw new UnreadableImage('could not be converted to an image WASD Engine can send; save it as PNG or JPEG.', { cause: error })
  }
}

/**
 * The first image of a `match_first` set as its later requests send it: unchanged when the API takes it as it is and it
 * is at most `maxBytes`, else a JPEG at quality 90, upright, drawn over white wherever it is transparent, at most
 * {@link MAX_SENT_SIDE} pixels on its longer side and a quarter smaller at each step until it is at most `maxBytes` or
 * {@link MIN_MATCH_SIDE} pixels on that side.
 * @param file - the image as generated.
 * @param maxBytes - the bytes kept for it, at least 1 MB, which a JPEG of {@link MIN_MATCH_SIDE} pixels always fits.
 * @returns the image to send.
 * @throws UnreadableImage when sharp cannot read it.
 */
export async function fitWithin(file: Buffer, maxBytes: number): Promise<SentImage> {
  const meta = await metadataOf(file)
  const { width, height } = meta.autoOrient
  if (sentAsIs(meta, file, maxBytes)) return { mimeType: `image/${meta.format as ImageFormat}`, data: file, width, height }
  const load = requireSharp()
  const smaller = (side: number): number => Math.max(MIN_MATCH_SIDE, Math.floor(side * MATCH_SCALE_STEP))
  for (let side = Math.min(MAX_SENT_SIDE, Math.max(width, height)); ; side = smaller(side)) {
    const { data, info } = await load(file, { limitInputPixels: MAX_INPUT_PIXELS })
      .autoOrient()
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer({ resolveWithObject: true })
    if (data.byteLength <= maxBytes || side <= MIN_MATCH_SIDE) return { mimeType: 'image/jpeg', data, width: info.width, height: info.height }
  }
}

/**
 * The images that a folder among a call's images stands for: its .png, .jpg, .jpeg, .webp, and .gif files, without
 * hidden ones and without its subfolders' files.
 * @param folder - absolute path of the folder.
 * @returns the files' names, by name with numbers compared as numbers.
 */
export async function folderImages(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true })
  return entries
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && !entry.name.startsWith('.') && FOLDER_IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map(entry => entry.name)
    .sort((left, right) => NAME_ORDER.compare(left, right))
}

/**
 * Encode an image in a file type: PNG at the highest compression, JPEG at quality 92 drawn over white wherever the
 * image is transparent, or WebP at quality 92.
 * @param image - the image.
 * @param format - the file type.
 * @returns the file's bytes and its pixel size.
 */
async function encode(image: Sharp, format: ImageFormat): Promise<SavedImage> {
  const encoded = format === 'png'
    ? image.png({ compressionLevel: 9, adaptiveFiltering: true })
    : format === 'jpeg'
      ? image.flatten({ background: '#ffffff' }).jpeg({ quality: 92, mozjpeg: true })
      : image.webp({ quality: 92 })
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/**
 * A generated image in the file type a path names: the API's file unchanged when it already is that type, else
 * converted, with JPEG drawn over white wherever the image is transparent.
 * @param image - the image the API returned.
 * @param format - the file type to save.
 * @returns the file's bytes and its pixel size.
 */
export async function encodeForSaving(image: GeneratedImage, format: ImageFormat): Promise<SavedImage> {
  if (image.format === format) return { data: image.data, width: image.width, height: image.height }
  return await encode(requireSharp()(image.data, { limitInputPixels: MAX_INPUT_PIXELS }), format)
}

/**
 * A generated image's pixels, for finding its art: 8-bit sRGB with alpha, which is opaque everywhere in an image without
 * an alpha channel.
 * @param image - the image the API returned.
 * @returns its RGBA pixels.
 */
export async function rgbaPixels(image: GeneratedImage): Promise<RgbaPixels> {
  const { data, info } = await requireSharp()(image.data, { limitInputPixels: MAX_INPUT_PIXELS })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/**
 * Art on a transparent background trimmed to its rectangle, scaled with Lanczos to fit inside a size less a margin on
 * each side, and centered on a transparent image of that size.
 * @param image - the image's RGBA pixels.
 * @param box - the art's rectangle, as `findArt` of `art.ts` finds it.
 * @param width - the saved file's width.
 * @param height - the saved file's height.
 * @param margin - transparent pixels on each side, less than half the smaller side.
 * @param format - `png` or `webp`.
 * @returns the file's bytes and its pixel size, `width` × `height`.
 */
export async function fitArt(
  image: RgbaPixels, box: PixelBox, width: number, height: number, margin: number, format: ImageFormat,
): Promise<SavedImage> {
  const roomWidth = Math.max(1, width - 2 * margin)
  const roomHeight = Math.max(1, height - 2 * margin)
  const scale = Math.min(roomWidth / box.width, roomHeight / box.height)
  const artWidth = Math.min(roomWidth, Math.max(1, Math.round(box.width * scale)))
  const artHeight = Math.min(roomHeight, Math.max(1, Math.round(box.height * scale)))
  const left = Math.floor((width - artWidth) / 2)
  const top = Math.floor((height - artHeight) / 2)
  const fitted = requireSharp()(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .extract(box)
    .resize({ width: artWidth, height: artHeight, kernel: 'lanczos3', fit: 'fill' })
    .extend({ left, right: width - artWidth - left, top, bottom: height - artHeight - top, background: { r: 0, g: 0, b: 0, alpha: 0 } })
  return await encode(fitted, format)
}

/**
 * A generated image cropped around its center to the shape of a size, then scaled with Lanczos to that size.
 * @param image - the image the API returned.
 * @param width - the saved file's width.
 * @param height - the saved file's height.
 * @param format - the file type to save.
 * @returns the file's bytes and its pixel size, `width` × `height`.
 */
export async function coverCrop(image: GeneratedImage, width: number, height: number, format: ImageFormat): Promise<SavedImage> {
  const cropped = requireSharp()(image.data, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize({ width, height, fit: 'cover', position: 'centre', kernel: 'lanczos3' })
  return await encode(cropped, format)
}

/**
 * A saved image's pixels scaled down to fit a box, for its cell in the picture of a set.
 * @param file - the saved file's bytes.
 * @param boxWidth - the box's width.
 * @param boxHeight - the box's height.
 * @returns RGBA pixels, at most the box's size and never larger than the image.
 */
export async function thumbnail(file: Buffer, boxWidth: number, boxHeight: number): Promise<RawPicture> {
  const { data, info } = await requireSharp()(file, { limitInputPixels: MAX_INPUT_PIXELS })
    .ensureAlpha()
    .resize({ width: boxWidth, height: boxHeight, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
