/**
 * What one `image_generate` call asks for: its parameters as agents read them, and {@link resolveCall}, which turns a
 * call's arguments into the set it makes, with every default applied, every path resolved, and the images it sends
 * read, or refuses the call before any image is paid for. A call passes `items` for a set or `prompt` and `path` for a
 * single image; a single image is a set of one item.
 * @module @deepseek-ai/dsh-image-generation/src/spec
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { InferArgs, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { kilobytes, namedFileSize, replaceableFile, statOf, type SheetGrid } from '@deepseek-ai/dsh-game-mcp/kit'
import { IMAGE_ERROR, ImageGenerationError } from './errors.ts'
import { fitForSending, folderImages, MATCH_IMAGE_BYTES, MAX_READ_BYTES, MAX_SENT_TOTAL_BYTES, UnreadableImage } from './files.ts'
import { setGrid } from './picture.ts'
import type { ImageAspectRatio, ImageFormat, ImageSize, Rgb, SentImage } from './types.ts'

/** Nano Banana 3's image shapes, width to height. */
export const IMAGE_ASPECT_RATIOS = [
  '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1',
] as const satisfies readonly ImageAspectRatio[]

/** The resolutions of Nano Banana 3 that the tool offers. */
export const IMAGE_SIZES = ['1K', '2K', '4K'] as const satisfies readonly ImageSize[]

/** Longest prompt the API takes, with style and the tool's own sentences. */
export const MAX_PROMPT_CHARACTERS = 10_000

/** Most images one request sends: Nano Banana 3 takes up to 10 of objects and 4 of characters. */
export const MAX_IMAGES = 14

/** The model that makes the images, as results name it. */
export const MODEL_NAME = 'Nano Banana 3'

/** Smallest and largest side of a saved file that a call sets with width and height. */
const SIDE_RANGE = [16, 4096] as const

/** Smallest and largest size of the small copies on the picture of a set. */
const SMALL_RANGE = [16, 128] as const

/** The pixels of each resolution, which its images have at any shape. */
const SIZE_PIXELS: Readonly<Record<ImageSize, number>> = { '1K': 1024 * 1024, '2K': 2048 * 2048, '4K': 4096 * 4096 }

/** How far a saved file may exceed the pixels a resolution gives on a side before the call needs a larger one. */
const SIZE_TOLERANCE = 1.05

/** The file type of each extension a path may end in. */
const FORMATS: Readonly<Record<string, ImageFormat>> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }

/** The sentence added to the prompt of an image made on a transparent background, so its art keeps clear of the edges. */
export const EDGE_SENTENCE = 'The subject touches no edge of the image.'

/** The sentence added to every item after the first of a set made with `match_first`. */
export const MATCH_SENTENCE = 'The first image is another image of this set. Match its art style, line weight, lighting, and framing exactly, '
  + 'and show a different subject.'

/** The parameters that only a set takes. */
const SET_PARAMETERS = ['folder', 'match_first', 'sheet', 'sheet_small', 'sheet_color'] as const

/** How the parameters that name files read to one surface's callers. */
export interface ParameterTexts {
  /** `path`, before "Ends in ...". */
  readonly path: string
  /** `images`, before "At most 14 ...". */
  readonly images: string
  /** `folder`. */
  readonly folder: string
  /** `path` of an item, before "Ends in ...". */
  readonly itemPath: string
  /** `sheet`, before its default. */
  readonly sheet: string
}

/** The numbers that the parameters name. */
export interface ParameterLimits {
  /** Most items of a set. */
  readonly maxItems: number
  /** About how many seconds a set takes for each image. */
  readonly secondsPerImage: number
}

/** The parameter schema of `image_generate`, as {@link imageParameters} builds it. */
function parameterSchema(texts: ParameterTexts, limits: ParameterLimits) {
  const ends = 'Ends in .png, .jpg, .jpeg, or .webp.'
  return {
    items: {
      type: 'array',
      description: `The images of a set, at most ${String(limits.maxItems)}, made in about ${String(limits.secondsPerImage)} seconds an image: `
        + 'each with path and prompt, what this one image shows. An item may also set images, aspect_ratio, size, transparent, '
        + 'width, height, and margin for itself.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: `${texts.itemPath} ${ends}` },
          prompt: { type: 'string', required: true, description: 'What this image shows.' },
          images: { type: 'array', items: { type: 'string' } },
          aspect_ratio: { type: 'string', enum: IMAGE_ASPECT_RATIOS },
          size: { type: 'string', enum: IMAGE_SIZES },
          transparent: { type: 'boolean' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          margin: { type: 'integer' },
        },
      },
    },
    folder: { type: 'string', description: texts.folder },
    style: {
      type: 'string',
      description: 'Text put before every prompt: the art style, view, lighting, framing, and what to leave out. Write it once here, not in each item.',
    },
    prompt: {
      type: 'string',
      description: `For a single image: what to make, or what to change in the images. With style, at most ${String(MAX_PROMPT_CHARACTERS)} characters.`,
    },
    path: { type: 'string', description: `${texts.path} ${ends}` },
    images: {
      type: 'array',
      items: { type: 'string' },
      description: `${texts.images} At most ${String(MAX_IMAGES)} with an item's own: images to edit, references to work from, or images `
        + 'whose character, object, or art style to match. Default: none.',
    },
    match_first: {
      type: 'boolean',
      description: 'Make the first item alone, then send it with every other item as the art style to match, so a set shares one look. Default: false.',
    },
    aspect_ratio: {
      type: 'string',
      enum: IMAGE_ASPECT_RATIOS,
      description: 'Shape, width to height. Default: the shape closest to width and height when you pass them, else the shape of the first '
        + 'image, or 1:1 without images.',
    },
    size: { type: 'string', enum: IMAGE_SIZES, description: '1K (about 1 megapixel), 2K (about 4), or 4K (about 16). Default: 1K.' },
    transparent: {
      type: 'boolean',
      description: 'Make the image with a transparent background, saved as .png or .webp; with width and height, the tool trims it to the '
        + 'art. Default: false.',
    },
    width: {
      type: 'integer',
      description: `Exact pixel width of the saved file, from ${String(SIDE_RANGE[0])} to ${String(SIDE_RANGE[1])}, with height. Transparent art is `
        + 'scaled to fit inside and centered; any other image is cropped around its center to that shape and scaled. Default: as generated.',
    },
    height: { type: 'integer', description: 'Exact pixel height of the saved file, with width.' },
    margin: {
      type: 'integer',
      description: 'Transparent pixels left around fitted art. Default: 4% to 8% of the smaller side, more for compact shapes, so a set looks '
        + 'even; pass 0 for art that touches the edges, such as a panel.',
    },
    sheet: {
      type: 'string',
      description: `${texts.sheet} Default: a new file in .wasdengine/sheets of the game project that holds the images, else in WASD Engine's `
        + 'data folder; the result names it.',
    },
    sheet_small: {
      type: 'integer',
      description: `Also draw each image at this many pixels, from ${String(SMALL_RANGE[0])} to ${String(SMALL_RANGE[1])}: the size the game shows `
        + 'it at. Default: none.',
    },
    sheet_color: {
      type: 'string',
      description: 'Color behind the images in the picture, as #rrggbb, such as the game\'s panel color. Default: a gray checkerboard.',
    },
    replace: { type: 'boolean', description: 'Overwrite files that exist. Default: false.' },
  } as const
}

/** The parameter schema of `image_generate`. */
export type ImageParameters = ReturnType<typeof parameterSchema>

/**
 * The parameters of `image_generate`.
 * @param texts - how the parameters that name files read to these callers.
 * @param limits - the numbers the parameters name.
 * @returns the parameter schema.
 */
export function imageParameters(texts: ParameterTexts, limits: ParameterLimits): ImageParameters {
  return parameterSchema(texts, limits)
}

/** The arguments of one `image_generate` call. */
export type ImageArgs = InferArgs<ImageParameters>

/** How a saved file gets its exact size. */
export interface ItemFrame {
  readonly width: number
  readonly height: number
  /** Transparent pixels around fitted art; undefined for the default, which depends on the art. */
  readonly margin: number | undefined
}

/** One image of a call, with every default applied. */
export interface ItemSpec {
  /** Position in the call's items, from 0; 0 for a single image. */
  readonly index: number
  /** The image's number in the result and on the picture of the set, from 1. */
  readonly number: number
  /** The path as the result lists it: relative to the listed folder of a set, or as the call named a single image. */
  readonly listed: string
  /** Absolute path of the file to write. */
  readonly path: string
  readonly format: ImageFormat
  /** The prompt as sent: style, the item's prompt, and the tool's own sentences, a blank line apart. */
  readonly prompt: string
  /** Absolute paths of the image files sent with the item, in order, each file once: the shared ones, then its own. */
  readonly images: readonly string[]
  readonly aspectRatio: ImageAspectRatio
  readonly size: ImageSize
  /** Whether the image is made on a transparent background. */
  readonly transparent: boolean
  /** The exact size of the saved file, when the call set one. */
  readonly frame: ItemFrame | undefined
}

/** Where the picture of a set goes and how it looks. */
export interface SheetSpec {
  /** Absolute path the call named, or undefined for a new numbered file in `folder`. */
  readonly path: string | undefined
  /** As the call named `path`, for the result. */
  readonly named: string | undefined
  /** The folder of a new numbered file. */
  readonly folder: string
  /**
   * Whether `folder` is the `.wasdengine/sheets` folder of a game project and holds the new numbered file, so that the
   * folder gets the files that keep its pictures out of the game and out of git.
   */
  readonly inProject: boolean
  /** The name of a new numbered file before its number. */
  readonly name: string
  /** The grid of the picture, with the small copies when the call asks for them. */
  readonly grid: SheetGrid
  /** The color behind the images, or undefined for a gray checkerboard. */
  readonly color: Rgb | undefined
}

/** What one call makes, every default applied. */
export interface CallSpec {
  /** `set` for a call with items, `single` for one with prompt and path. */
  readonly form: 'set' | 'single'
  readonly items: readonly ItemSpec[]
  /** Whether the first item is made alone and sent with the others as the style to match. */
  readonly matchFirst: boolean
  readonly replace: boolean
  /** Every image file the call sends, fitted to what the API takes, by absolute path. */
  readonly sent: ReadonlyMap<string, SentImage>
  /** The images a single image is made from, as the call named them, a folder's files each by its own path. */
  readonly sentNames: readonly string[]
  /** The folder a set's result lists its files in, as the call named it or, without one, the files' common folder. */
  readonly folder: string | undefined
  /** The picture of a set. */
  readonly sheet: SheetSpec | undefined
}

/** What resolving a call needs from the plugin. */
export interface ResolveHost {
  /** Most items of a set. */
  readonly maxItems: number
  /** Absolute path of the folder for pictures of sets that lie in no game project. */
  readonly sheets: string
  /** Side in pixels toward which the picture of a set enlarges smaller images by whole multiples. */
  readonly sheetEnlargeEdge: number
  /**
   * The file one call names.
   * @param requested - the path the call names: absolute, or relative to the calling Session's working directory.
   * @param exec - the call's execution.
   * @returns the absolute path.
   * @throws Error for a network path.
   */
  file(requested: string, exec: ToolRunContext): Promise<string>
}

/** Refuse the call before any image is paid for. */
function refuse(message: string): never {
  throw new ImageGenerationError(message, IMAGE_ERROR.refused)
}

/**
 * The supported shape closest to an image's.
 * @param width - the image's width.
 * @param height - the image's height.
 * @returns the aspect ratio whose width-to-height ratio is nearest on a logarithmic scale.
 */
export function closestAspectRatio(width: number, height: number): ImageAspectRatio {
  const target = Math.log(width / height)
  const distance = (ratio: ImageAspectRatio): number => Math.abs(Math.log(ratioOf(ratio)) - target)
  return IMAGE_ASPECT_RATIOS.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best)
}

/** Width over height of a shape. */
function ratioOf(ratio: ImageAspectRatio): number {
  const [across, down] = ratio.split(':').map(Number) as [number, number]
  return across / down
}

/**
 * The resolution of the smallest size whose images hold a saved file of a size at a shape.
 * @param width - the saved file's width.
 * @param height - the saved file's height.
 * @param aspectRatio - the shape the image is made at.
 * @returns the smallest size that holds it, or undefined when not even 4K does.
 */
function sizeFor(width: number, height: number, aspectRatio: ImageAspectRatio): ImageSize | undefined {
  return IMAGE_SIZES.find((size) => {
    const across = Math.sqrt(SIZE_PIXELS[size] * ratioOf(aspectRatio))
    const down = SIZE_PIXELS[size] / across
    return width <= across * SIZE_TOLERANCE && height <= down * SIZE_TOLERANCE
  })
}

/**
 * A color argument.
 * @param value - `#rrggbb`, in either case.
 * @returns the color, or undefined when the value is no such color.
 */
export function parseColor(value: string): Rgb | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(value)
  if (match === null) return undefined
  const [, r = '', g = '', b = ''] = match
  return { r: Number.parseInt(r, 16), g: Number.parseInt(g, 16), b: Number.parseInt(b, 16) }
}

/** The settings that an item may set for itself and that the call sets for every item. */
interface ItemSettings {
  readonly images?: readonly string[] | undefined
  readonly aspect_ratio?: ImageAspectRatio | undefined
  readonly size?: ImageSize | undefined
  readonly transparent?: boolean | undefined
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly margin?: number | undefined
}

/** One requested image before its defaults: a set's item, or a single image's prompt and path. */
interface RequestedItem extends ItemSettings {
  readonly path: string
  readonly prompt: string
}

/**
 * Refuse a settings value out of range.
 * @param settings - the settings.
 * @param prefix - how the refusal names their owner, such as `items[3].`, or empty for the call's own.
 */
function checkSettings(settings: ItemSettings, prefix: string): void {
  for (const side of ['width', 'height'] as const) {
    const value = settings[side]
    if (value !== undefined && (value < SIDE_RANGE[0] || value > SIDE_RANGE[1])) {
      refuse(`${prefix}${side} must be an integer from ${String(SIDE_RANGE[0])} to ${String(SIDE_RANGE[1])}.`)
    }
  }
  if (settings.margin !== undefined && settings.margin < 0) refuse(`${prefix}margin must be 0 or more.`)
}

/**
 * The key that the absolute paths of one file share: the path with its `.`, `..`, and repeated separators resolved, on
 * Windows with backslashes for its slashes, and in lowercase on macOS and Windows, whose file names ignore case by default.
 * @param path - absolute path.
 * @returns the key.
 */
function fileKey(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'linux' ? resolved : resolved.toLowerCase()
}

/**
 * Where a path lies below a folder.
 * @param folder - absolute folder.
 * @param path - absolute path.
 * @returns the `/`-separated path relative to the folder, or undefined for the folder itself and for a path outside it,
 * such as one on another drive.
 */
function relativeWithin(folder: string, path: string): string | undefined {
  const steps = relative(folder, path)
  if (steps === '' || steps === '..' || steps.startsWith(`..${sep}`) || isAbsolute(steps)) return undefined
  return steps.split(sep).join('/')
}

/**
 * The deepest folder that holds every path.
 * @param paths - absolute paths.
 * @returns the folder, or undefined when the paths share none, such as paths on two drives.
 */
function commonFolder(paths: readonly string[]): string | undefined {
  const [first, ...rest] = paths
  if (first === undefined) return undefined
  let folder = dirname(first)
  while (!rest.every(path => relativeWithin(folder, path) !== undefined)) {
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
  return folder
}

/**
 * The game project that holds a folder: the nearest folder at or above it with a `project.godot` file.
 * @param folder - absolute path, which need not exist yet.
 * @returns the project's folder, or undefined when no folder above holds one.
 */
async function gameProject(folder: string): Promise<string | undefined> {
  for (let current = folder; ; current = dirname(current)) {
    if ((await statOf(join(current, 'project.godot')))?.isFile() === true) return current
    if (dirname(current) === current) return undefined
  }
}

/** The name of a set's picture: the folder's name with only letters, digits, `.`, `_`, and `-`. */
function sheetName(folder: string): string {
  const name = basename(folder).replace(/[^\w.-]+/gu, '-').replace(/^[.-]+/u, '').slice(0, 40)
  return name === '' ? 'images' : name
}

/** The requested images of a call before defaults: a set's items, or the single image. */
function requestedItems(args: ImageArgs, maxItems: number): { readonly form: 'set' | 'single'; readonly items: readonly RequestedItem[] } {
  const asSet = args.items !== undefined && args.prompt === undefined && args.path === undefined
  const asSingle = args.items === undefined && args.prompt !== undefined && args.path !== undefined
  if (!asSet && !asSingle) refuse('Pass items for a set, or prompt and path for a single image.')
  if (args.items === undefined) {
    const setOnly = SET_PARAMETERS.filter(name => args[name] !== undefined)
    if (setOnly.length > 0) refuse(`${setOnly.join(', ')} ${setOnly.length === 1 ? 'goes' : 'go'} with items, not with prompt and path.`)
    return { form: 'single', items: [{ path: args.path ?? '', prompt: args.prompt ?? '' }] }
  }
  if (args.items.length < 1 || args.items.length > maxItems) refuse(`items must hold 1 to ${String(maxItems)} images; it holds ${String(args.items.length)}.`)
  return { form: 'set', items: args.items }
}

/** One item's settings with the call's own as defaults, and the prompt as sent; refuses what does not fit. */
function itemSettings(args: ImageArgs, requested: RequestedItem, index: number, form: 'set' | 'single', matchFirst: boolean) {
  const own: ItemSettings = form === 'set' ? requested : {}
  const named = form === 'set' ? `items[${String(index)}]` : undefined
  const about = named === undefined ? '' : `${named}: `
  const format = FORMATS[extname(requested.path).toLowerCase()]
  if (format === undefined) refuse(`${named === undefined ? '' : `${named}.`}path must end in .png, .jpg, .jpeg, or .webp; it names the file type.`)
  const prompt = requested.prompt.trim()
  if (prompt === '') refuse(named === undefined ? 'prompt must not be empty.' : `${named} has no prompt.`)
  const transparent = own.transparent ?? args.transparent ?? false
  if (transparent && format === 'jpeg') refuse(`${about}transparent needs a .png or .webp path.`)
  const width = own.width ?? args.width
  const height = own.height ?? args.height
  if ((width === undefined) !== (height === undefined)) refuse(`${about}width and height go together; pass both.`)
  const margin = own.margin ?? args.margin
  if (width !== undefined && height !== undefined && margin !== undefined && margin * 2 >= Math.min(width, height)) {
    refuse(`${about}margin ${String(margin)} leaves no room for the art in ${String(width)}×${String(height)}.`)
  }
  const style = args.style?.trim() ?? ''
  const sentences = [style, prompt, matchFirst && index > 0 ? MATCH_SENTENCE : '', transparent ? EDGE_SENTENCE : ''].filter(part => part !== '')
  const sent = sentences.join('\n\n')
  // oxlint-disable-next-line typescript/no-misused-spread -- the API counts code points, as Python does: an emoji is one character.
  const characters = [...sent].length
  if (characters > MAX_PROMPT_CHARACTERS) {
    refuse(`${named === undefined ? 'prompt' : `${named}.prompt`} must be at most ${String(MAX_PROMPT_CHARACTERS)} characters with style and the `
      + `tool's own sentences; it has ${String(characters)}.`)
  }
  const frame = width === undefined || height === undefined ? undefined : { width, height, margin }
  return { format, prompt: sent, transparent, frame, about, named }
}

/** An image or folder a call names among its images, expanded to the files it stands for. */
interface NamedImages {
  /** Absolute paths. */
  readonly paths: readonly string[]
  /** As the call named them, a folder's files each by its own path. */
  readonly names: readonly string[]
}

/**
 * Expand the images a call names: a folder stands for its .png, .jpg, .jpeg, .webp, and .gif files in name order.
 * @param named - the paths as the call named them.
 * @param host - the resolver of named files.
 * @param exec - the call.
 * @returns the files.
 */
async function expandImages(named: readonly string[], host: ResolveHost, exec: ToolRunContext): Promise<NamedImages> {
  const paths: string[] = []
  const names: string[] = []
  for (const name of named) {
    const path = await host.file(name, exec)
    const found = await stat(path).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') refuse(`${name} does not exist.`)
      throw error
    })
    if (!found.isDirectory()) {
      paths.push(path)
      names.push(name)
      continue
    }
    const files = await folderImages(path)
    if (files.length === 0) refuse(`${name} holds no .png, .jpg, .jpeg, .webp, or .gif file.`)
    if (files.length > MAX_IMAGES) refuse(`${name} holds ${String(files.length)} images; pass at most ${String(MAX_IMAGES)} of them by path.`)
    for (const file of files) {
      paths.push(join(path, file))
      names.push(`${name.replace(/[\\/]+$/u, '')}/${file}`)
    }
  }
  return { paths, names }
}

/**
 * The images of one request, each file once, where it is first named: a file named twice, as in a call's images and an
 * item's own, or in a folder and by its own path, is counted, sized, and sent once.
 * @param lists - the images in the order they are sent.
 * @returns the files.
 */
function onceEach(...lists: readonly NamedImages[]): NamedImages {
  const seen = new Set<string>()
  const paths: string[] = []
  const names: string[] = []
  for (const list of lists) {
    for (const [at, path] of list.paths.entries()) {
      const key = fileKey(path)
      if (seen.has(key)) continue
      seen.add(key)
      paths.push(path)
      names.push(list.names[at] ?? path)
    }
  }
  return { paths, names }
}

/**
 * Read an image file a call sends and fit it to what the API takes.
 * @param path - absolute path.
 * @param name - the path as the call named it.
 * @returns the image to send.
 */
async function readImage(path: string, name: string): Promise<SentImage> {
  const size = await namedFileSize(path, name).catch((error: unknown) => refuse((error as Error).message))
  if (size > MAX_READ_BYTES) refuse(`${name} is larger than ${String(MAX_READ_BYTES / (1024 * 1024))} MB; pass a smaller image.`)
  try {
    return await fitForSending(await readFile(path))
  } catch (error) {
    if (error instanceof UnreadableImage) refuse(`${name} ${error.message}`)
    throw error
  }
}

/**
 * The grid of the picture of a set, or the refusal of small copies that leave no room for its cells.
 * @param items - the set's items.
 * @param small - side of the small copies, if the call asks for them.
 * @param enlargeEdge - the side toward which smaller images are enlarged.
 * @returns the grid.
 * @throws ImageGenerationError with code `IMAGE_REFUSED` when the small copies do not fit on one picture with the cells.
 */
function pictureGrid(items: readonly ItemSpec[], small: number | undefined, enlargeEdge: number): SheetGrid {
  try {
    return setGrid(items, small, enlargeEdge)
  } catch (error) {
    // Without small copies, cells of one pixel fit any set the tool takes, so only the copies can leave no room.
    if (!(error instanceof RangeError) || small === undefined) throw error
    return refuse(`sheet_small ${String(small)} leaves no room on the picture for the images' cells; pass a smaller sheet_small, or none.`)
  }
}

/**
 * Turn one call's arguments into what it makes, or refuse it before any image is paid for: the form, every item with
 * its defaults, prompt as sent, absolute path, and images, each file once a request and read and fitted once, the
 * picture's place and grid, and the checks that no two items and no item and the picture name one file, that no file
 * exists that the call may not replace, and that the images of each request, with the first image of a `match_first`
 * set, stay within what one request sends. Two paths name one file when they differ only in `.`, `..`, or repeated
 * separators, or, on macOS and Windows, in case.
 * @param args - the call's arguments, valid against {@link imageParameters}.
 * @param host - the plugin's limits and the resolver of named files.
 * @param exec - the call.
 * @returns the call's set.
 * @throws ImageGenerationError with code `IMAGE_REFUSED`, or the resolver's Error for a network path, when the call
 * cannot run.
 */
export async function resolveCall(args: ImageArgs, host: ResolveHost, exec: ToolRunContext): Promise<CallSpec> {
  const { form, items: requested } = requestedItems(args, host.maxItems)
  const matchFirst = args.match_first ?? false
  checkSettings(args, '')
  for (const [index, item] of form === 'set' ? requested.entries() : []) checkSettings(item, `items[${String(index)}].`)
  const settings = requested.map((item, index) => itemSettings(args, item, index, form, matchFirst))
  const small = args.sheet_small
  if (small !== undefined && (small < SMALL_RANGE[0] || small > SMALL_RANGE[1])) {
    refuse(`sheet_small must be an integer from ${String(SMALL_RANGE[0])} to ${String(SMALL_RANGE[1])}.`)
  }
  const color = args.sheet_color === undefined ? undefined : parseColor(args.sheet_color)
  if (args.sheet_color !== undefined && color === undefined) refuse('sheet_color must be a color as #rrggbb, such as #20242c.')
  if (args.sheet !== undefined && !['.jpg', '.jpeg'].includes(extname(args.sheet).toLowerCase())) refuse('sheet must end in .jpg or .jpeg.')

  // Paths: the folder, then each item's file, absolute.
  const folder = args.folder === undefined ? undefined : await host.file(args.folder, exec)
  const paths: string[] = []
  for (const item of requested) {
    paths.push(folder === undefined || isAbsolute(item.path) ? await host.file(item.path, exec) : join(folder, item.path))
  }
  const seen = new Map<string, number>()
  for (const [index, path] of paths.entries()) {
    const key = fileKey(path)
    const earlier = seen.get(key)
    if (earlier !== undefined) refuse(`items[${String(earlier)}] and items[${String(index)}] name the same file.`)
    seen.set(key, index)
  }
  const sheetPath = form === 'set' && args.sheet !== undefined ? await host.file(args.sheet, exec) : undefined
  if (sheetPath !== undefined) {
    const same = seen.get(fileKey(sheetPath))
    if (same !== undefined) refuse(`sheet names the same file as items[${String(same)}].`)
    if (await statOf(sheetPath) !== undefined) refuse(`sheet exists: ${args.sheet ?? sheetPath}. Pass another name.`)
  }

  // Files that the call may not replace.
  const replace = args.replace ?? false
  const existing: string[] = []
  for (const [index, path] of paths.entries()) {
    const name = requested[index]?.path ?? path
    if (form === 'single') {
      await replaceableFile(path, name, replace, 'image_generate')
      continue
    }
    if (await replaceableFile(path, name, true)) existing.push(name)
  }
  if (!replace && existing.length > 0) {
    refuse(`${String(existing.length)} ${existing.length === 1 ? 'file exists' : 'files exist'}: ${existing.join(', ')}. `
      + `Pass replace: true or ${existing.length === 1 ? 'another path' : 'other paths'}.`)
  }

  // Images: each request's, the shared ones then the item's own, each file once a request and read and fitted once.
  const shared = onceEach(await expandImages(args.images ?? [], host, exec))
  const itemImages: NamedImages[] = []
  for (const item of form === 'set' ? requested : []) itemImages.push(onceEach(shared, await expandImages(item.images ?? [], host, exec)))
  const firstImage = matchFirst && requested.length > 1 ? 1 : 0
  if (shared.paths.length + firstImage > MAX_IMAGES) {
    refuse(`images sends ${String(shared.paths.length + firstImage)} images${firstImage === 1 ? ' with the first image' : ''}; at most ${String(MAX_IMAGES)}.`)
  }
  for (const [index, images] of itemImages.entries()) {
    const count = images.paths.length + (index > 0 ? firstImage : 0)
    if (count > MAX_IMAGES) refuse(`items[${String(index)}] sends ${String(count)} images with the shared ones; at most ${String(MAX_IMAGES)}.`)
  }
  const sent = new Map<string, SentImage>()
  const read = new Map<string, SentImage>()
  for (const { paths: files, names } of [shared, ...itemImages]) {
    for (const [at, path] of files.entries()) {
      const key = fileKey(path)
      const image = read.get(key) ?? await readImage(path, names[at] ?? path)
      read.set(key, image)
      sent.set(path, image)
    }
  }

  const items: ItemSpec[] = []
  const listFolder = form === 'single' ? undefined : folder ?? commonFolder(paths)
  for (const [index, item] of requested.entries()) {
    const setting = settings[index]
    const path = paths[index]
    if (setting === undefined || path === undefined) continue
    const images = (form === 'set' ? itemImages[index] : shared)?.paths ?? []
    const total = images.reduce((sum, image) => sum + (sent.get(image)?.data.byteLength ?? 0), 0)
    // A later item of a `match_first` set also sends the first image, fitted to the bytes kept for it.
    const beside = matchFirst && index > 0
    const room = MAX_SENT_TOTAL_BYTES - (beside ? MATCH_IMAGE_BYTES : 0)
    if (total > room) {
      refuse(`${setting.named === undefined ? 'The images' : `The images of ${setting.named}`} come to ${kilobytes(total)}, more than the `
        + `${String(room / (1024 * 1024))} MB one request sends${beside ? ' beside the first image' : ''}; pass fewer or smaller images.`)
    }
    const itemOwn: ItemSettings = form === 'set' ? item : {}
    const first = images[0] === undefined ? undefined : sent.get(images[0])
    const aspectRatio = itemOwn.aspect_ratio ?? args.aspect_ratio
      ?? (setting.frame !== undefined ? closestAspectRatio(setting.frame.width, setting.frame.height) : undefined)
      ?? (matchFirst && index > 0 ? items[0]?.aspectRatio : undefined)
      ?? (first === undefined ? '1:1' : closestAspectRatio(first.width, first.height))
    const size = itemOwn.size ?? args.size ?? '1K'
    if (setting.frame !== undefined) {
      const fits = sizeFor(setting.frame.width, setting.frame.height, aspectRatio)
      const area = `width ${String(setting.frame.width)} × height ${String(setting.frame.height)}`
      if (fits === undefined) refuse(`${setting.about}${area} is larger than a ${aspectRatio} image is made even at 4K.`)
      if (IMAGE_SIZES.indexOf(fits) > IMAGE_SIZES.indexOf(size)) refuse(`${setting.about}${area} needs size ${fits}.`)
    }
    const listed = form === 'single'
      ? item.path
      : (folder !== undefined && !isAbsolute(item.path) ? item.path.split(/[\\/]+/u).join('/') : undefined)
        ?? (listFolder === undefined ? undefined : relativeWithin(listFolder, path))
        ?? path
    items.push({
      index, number: index + 1, listed, path, format: setting.format, prompt: setting.prompt, images, aspectRatio, size,
      transparent: setting.transparent, frame: setting.frame,
    })
  }

  let sheet: SheetSpec | undefined
  if (form === 'set') {
    const anchor = folder ?? dirname(paths[0] ?? '')
    const project = await gameProject(anchor)
    sheet = {
      path: sheetPath,
      named: args.sheet,
      folder: project === undefined ? host.sheets : join(project, '.wasdengine', 'sheets'),
      inProject: project !== undefined && sheetPath === undefined,
      name: sheetName(anchor),
      grid: pictureGrid(items, small, host.sheetEnlargeEdge),
      color,
    }
  }
  return {
    form, items, matchFirst, replace, sent,
    sentNames: form === 'single' ? shared.names : [],
    folder: form === 'single' ? undefined : args.folder ?? listFolder,
    sheet,
  }
}
