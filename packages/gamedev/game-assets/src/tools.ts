/**
 * The model-facing asset tools: `asset_search` lists the game project's 2D art and 3D models; `asset_sheet` draws many
 * of its images on one numbered picture on the Host, saves it as a new file, and returns it; and `asset_view` has a
 * WASD Engine window draw one asset the way its Assets tab does and reports the asset's details: a model from any
 * side, in its materials, as clay, or as wireframe, with its skeleton and frames across a clip; an image at a readable
 * scale with its transparency, colors, and the 2D animations it plays or takes part in. One set of definitions serves
 * one {@link AssetToolSurface}: the Session's own agent, whose images become attachments for its model, or agents
 * connected through WASD Engine's MCP server, whose images travel as image bytes.
 * @module @deepseek-ai/dsh-game-assets/src/tools
 */
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AttachmentId, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type InferValue, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { describeDetails, describeSearch, describeSheet, describeSummary, sizeText, type ListedAsset, type ListedFolder } from './describe.ts'
import { exportOf, extensionOf, formatOf, isBlendFormat, NAME_ORDER } from './formats.ts'
import { MAX_NAMED_FILES, type ModelCosts } from './model-cost.ts'
import { ANSWER_LIMITS, parseDetails } from './result.ts'
import { scanProject, type ProjectScan, type ScanLimits } from './scan.ts'
import {
  assetSheetGrid, commonFolder, drawAssetSheet, makeSheetFolder, MAX_SHEET_NUMBER, measureSheetImages, saveNumberedSheet,
  SHEET_FOLDER_EXTENSIONS, SHEETS_FOLDER, sheetsFolderFor, sheetStem, writeNewFile, type SheetLook, type SheetSource,
} from './sheet.ts'
import type {
  AssetDetails, AssetDrawOptions, AssetRenderedImage, AssetRenderRequest, AssetRenderResult, AssetReveal, AssetViewDirection,
} from './types.ts'
import {
  ATTACHED_IMAGE_SCHEMA, checkedInteger as integerWithin, folderRows, pathFolder, pathName, pathWithin, statOf, windowPath,
  type SheetColor, type SheetGrid,
} from '@deepseek-ai/dsh-game-mcp/kit'

/** Results `asset_search` lists when the call names no limit. */
export const DEFAULT_LIMIT = 50

/** Most results one `asset_search` call lists. */
export const MAX_LIMIT = 200

/** Most frames one `asset_view` call draws across an animation. */
export const MAX_FRAMES = 16

/** Smallest longest edge of a returned image. */
export const MIN_IMAGE_EDGE = 256

/** Fewest pixels of the small copies `asset_sheet` draws. */
export const MIN_SMALL = 16

/** Most pixels of the small copies `asset_sheet` draws. */
export const MAX_SMALL = 128

/** Directions a model is drawn from, in the order the tools name them. */
export const VIEW_DIRECTIONS: readonly AssetViewDirection[] = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom']

/** Most folders `asset_search` lists with their counts. */
const LISTED_FOLDERS = 40

/** Error codes of the asset tools' expected failures. */
export const ASSET_ERROR = {
  /** The path is outside the project folder. */
  outside: 'ASSET_OUTSIDE_PROJECT',
  /** No file at the path. */
  missing: 'ASSET_NOT_FOUND',
  /** The file is not a listed art format. */
  format: 'ASSET_FORMAT',
  /** A Blender file without an exported model. */
  blend: 'ASSET_BLEND_WITHOUT_EXPORT',
  /** An argument out of range. */
  argument: 'ASSET_ARGUMENT',
  /** No WASD Engine window answered. */
  window: 'ASSET_NO_WINDOW',
  /** The window could not draw the asset. */
  draw: 'ASSET_DRAW',
  /** The asset, with the files it loads, is larger than a window reads; or the images do not fit on one sheet. */
  tooLarge: 'ASSET_TOO_LARGE',
  /** A file has the path of the sheet a call writes, or files have every numbered name a sheet without a name may take. */
  exists: 'ASSET_EXISTS',
  /** A folder that a call names cannot be read, such as one without permission. */
  unreadable: 'ASSET_UNREADABLE',
} as const

/** The message of a call that no window answered. */
export const NO_WINDOW_MESSAGE = 'No WASD Engine window is open to draw the asset. Ask the user to open WASD Engine\'s window, then call asset_view again.'

/** What the tools need from the plugin. */
export interface AssetToolHost {
  /** Caps of the project walk. */
  readonly scanLimits: ScanLimits
  /** Time limit of one `asset_view` call in milliseconds. */
  readonly renderTimeoutMs: number
  /** Longest edge of a returned image when the call names none. */
  readonly defaultImageEdge: number
  /** Largest longest edge of a returned image. */
  readonly maxImageEdge: number
  /** Largest area of a returned image in pixels. */
  readonly maxImagePixels: number
  /** Largest file a window reads to draw it, in bytes. */
  readonly maxPreviewBytes: number
  /** Most images one `asset_sheet` call draws. */
  readonly maxSheetImages: number
  /** Side in pixels toward which `asset_sheet` enlarges smaller images by whole multiples. */
  readonly sheetEnlargeEdge: number
  /** What a window's draw of a model costs, which the tools tell the window. */
  readonly modelCosts: ModelCosts
  /**
   * The project folder of one call: the calling Session's working directory.
   * @param exec - the call's execution.
   * @returns the absolute folder.
   */
  project(exec: ToolRunContext): Promise<string>
  /**
   * Whether a WASD Engine window is connected to draw assets.
   * @returns false when the Host knows that none is; true when one is, or when the Host cannot tell.
   */
  windowConnected(): boolean
  /**
   * Ask a WASD Engine window that may read the Agent's Session to draw an asset.
   * @param agent - the calling Agent; its Session's workspace holds the asset.
   * @param request - the asset and what to draw.
   * @param signal - the call's cancellation.
   * @returns the window's validated answer.
   * @throws {HarnessError} `ASSET_NO_WINDOW` when no window answers, or the window's failure.
   */
  render(agent: Agent, request: AssetRenderRequest, signal: AbortSignal): Promise<AssetRenderResult>
  /**
   * The Agent whose Session's Assets tab shows what an Agent asks to show: the root of its subagent tree, whose
   * Session the user watches while teammates and subagents work, or the Agent itself.
   * @param agent - the calling Agent.
   * @returns the Agent whose Session shows the asset.
   */
  revealTarget(agent: Agent): Agent
  /**
   * Open an asset in the Session's Assets tab of the windows that may read the Session.
   * @param reveal - the Session, the asset, and the animation.
   */
  reveal(reveal: AssetReveal): void
}

/** How one set of tool definitions hands drawn images to its callers. */
export interface AssetToolSurface {
  /**
   * Whether the caller of a call sees images; a caller that does not gets the details alone.
   * @param exec - the call's execution.
   * @returns true when the caller's model accepts images.
   */
  seesImages(exec: ToolRunContext): Promise<boolean>
  /**
   * Give a call's drawn images to its caller.
   * @param exec - the call's execution.
   * @param images - the images the window drew.
   * @param name - base name for the images, such as the asset's file name.
   * @returns the stored images that the result carries, or none when they reach the caller another way.
   */
  keep(exec: ToolRunContext, images: readonly AssetRenderedImage[], name: string): Promise<ImageAttachmentRef[]>
}

const STRING = { type: 'string', required: true } as const
const INTEGER = { type: 'integer', required: true } as const
const BOOLEAN = { type: 'boolean', required: true } as const

const SEARCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    project: STRING,
    query: STRING,
    kind: { type: 'string', enum: ['2d', '3d'] },
    folder: { type: 'string' },
    total: INTEGER,
    offset: INTEGER,
    assets: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { path: STRING, kind: { type: 'string', enum: ['image', 'model'], required: true }, format: STRING, bytes: INTEGER },
      },
    },
    folders: {
      type: 'array',
      required: true,
      items: { type: 'object', additionalProperties: false, properties: { path: STRING, images: INTEGER, models: INTEGER } },
    },
    truncated: BOOLEAN,
    unreadable: INTEGER,
  },
} as const

const VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: STRING,
    requested: { type: 'string', description: 'The Blender file the call named, when the drawn model was exported from it.' },
    details: { type: 'json', required: true, description: 'What the window measured: an image\'s or a model\'s details.' },
    captions: { type: 'array', required: true, items: { type: 'string' } },
    images: { type: 'array', required: true, items: ATTACHED_IMAGE_SCHEMA },
    imagesOmitted: { type: 'boolean', description: 'The caller\'s model does not accept images, so none were drawn.' },
    shown: BOOLEAN,
  },
} as const

/** Value of one `asset_view` call. */
type ViewValue = InferValue<typeof VIEW_SCHEMA>

const SHEET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    project: STRING,
    sheet: { type: 'string', required: true, description: 'Absolute path of the saved picture.' },
    width: INTEGER,
    height: INTEGER,
    small: { type: 'integer' },
    folder: { type: 'string', required: true, description: 'The deepest folder that holds every image, relative to the project folder.' },
    found: { type: 'integer', description: 'Images the paths hold, when more than the picture draws.' },
    unreadable: { type: 'integer', description: 'Folders below the paths that could not be read, so their images are not on the picture.' },
    entries: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: STRING,
          width: { type: 'integer' },
          height: { type: 'integer' },
          transparent: { type: 'boolean' },
          notDrawn: { type: 'string', description: 'Why the image was not drawn.' },
        },
      },
    },
    images: { type: 'array', required: true, items: ATTACHED_IMAGE_SCHEMA },
    imagesOmitted: { type: 'boolean', description: 'The caller\'s model does not accept images, so the picture is not attached.' },
  },
} as const

/**
 * The image blocks of a result: its stored images.
 * @param images - the references that the attachment store returned, so their ids are stored attachment ids.
 * @returns one image block per image.
 */
function imageBlocks(images: ViewValue['images']): ContentBlock[] {
  return images.map(image => ({ type: 'image' as const, attachment: { ...image, attachmentId: brandString<AttachmentId>(image.attachmentId) } }))
}

/**
 * Copy details into the JSON a tool result stores.
 * @param details - validated details.
 * @returns the same fields as JSON.
 */
function detailsJson(details: AssetDetails): JsonValue {
  return JSON.parse(JSON.stringify(details)) as JsonValue
}

function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

function fail(message: string, code: string): never {
  throw new HarnessError(message, code)
}

function checkedInteger(value: number | undefined, fallback: number, name: string, min: number, max: number): number {
  return integerWithin(value, fallback, name, min, max, message => fail(message, ASSET_ERROR.argument))
}

/**
 * Resolve an asset path against the project folder.
 * @param project - absolute project folder.
 * @param path - the path the call names: relative to the project folder, or absolute inside it.
 * @returns the absolute path and the `/`-separated workspace path.
 * @throws {HarnessError} `ASSET_OUTSIDE_PROJECT` for a path outside the project folder.
 */
export function workspacePath(project: string, path: string): { readonly absolute: string; readonly path: string } {
  const absolute = resolve(project, path.trim())
  const inside = pathWithin(project, absolute)
  if (inside === undefined || inside === '') fail(`${path} is not a file inside the project folder ${project}.`, ASSET_ERROR.outside)
  return { absolute, path: inside }
}

/**
 * The folder a window reads a call's files inside: the folder in the Session's header, against which the window
 * resolves the Session's paths, when it holds the calling agent's project folder; the project folder otherwise, as for
 * an agent working outside the Session's folder or a Session without one.
 * @param header - the folder in the Session's header, or undefined when the header has none.
 * @param project - the calling agent's project folder.
 * @returns the absolute folder.
 */
export function readRoot(header: string | undefined, project: string): string {
  return header === undefined || pathWithin(header, project) === undefined ? project : header
}

/**
 * Whether a file's real path lies inside a folder's, every link followed, as the window's reads are confined.
 * @param folder - absolute folder.
 * @param path - absolute path of the file.
 * @returns false also when either path cannot be resolved.
 */
async function insideByRealPath(folder: string, path: string): Promise<boolean> {
  let real: [string, string]
  try {
    real = await Promise.all([realpath(folder), realpath(path)])
  } catch {
    // ENOENT, ELOOP, or EACCES: a path that does not resolve is not read.
    return false
  }
  const inside = pathWithin(real[0], real[1])
  return inside !== undefined && inside !== ''
}

/**
 * A path a window gave, which names a file from the folder in the Session's header, as the calling agent names it.
 * @param root - the folder in the Session's header.
 * @param project - the calling agent's project folder: its working directory.
 * @param reported - the window's path, relative to `root` or absolute.
 * @returns the `/`-separated path relative to `project` for a file inside it, and the absolute path otherwise.
 */
export function callerPath(root: string, project: string, reported: string): string {
  const target = isAbsolute(reported) ? reported : resolve(root, reported)
  const inside = pathWithin(project, target)
  return inside === undefined || inside === '' ? target : inside
}

/**
 * The details a window measured, with the files that define an image's animations named as the calling agent names
 * them.
 * @param details - the window's details.
 * @param root - the folder in the Session's header, from which the window names files.
 * @param project - the calling agent's project folder.
 * @returns the details for the agent.
 */
function callerDetails(details: AssetDetails, root: string, project: string): AssetDetails {
  if (details.kind !== 'image' || root === project) return details
  return {
    ...details,
    animations: details.animations.map(animation => (animation.definedIn === undefined
      ? animation
      : { ...animation, definedIn: callerPath(root, project, animation.definedIn) })),
  }
}

/** Most distinct files one glTF model may name for the window to load with it. */
export const MAX_GLTF_FILES = MAX_NAMED_FILES

/**
 * Rank assets for a query: names containing it first, then paths containing it, then paths that hold its characters
 * in order; the rest are left out.
 * @param assets - the assets.
 * @param query - lowercase search text.
 * @returns the matching assets, best first.
 */
function ranked<T extends ListedAsset>(assets: readonly T[], query: string): T[] {
  const score = (asset: T): number => {
    const path = asset.path.toLowerCase()
    const name = pathName(path)
    if (name.startsWith(query)) return 0
    if (name.includes(query)) return 1
    if (path.includes(query)) return 2
    let at = 0
    for (const character of path) if (character === query[at]) at += 1
    return at === query.length ? 3 : -1
  }
  return assets
    .map(asset => ({ asset, score: score(asset) }))
    .filter(entry => entry.score >= 0)
    .sort((left, right) => left.score - right.score || NAME_ORDER.compare(left.asset.path, right.asset.path))
    .map(entry => entry.asset)
}

/**
 * The draw options of one call, validated.
 * @param args - the call's arguments.
 * @param host - the image bounds.
 * @returns the options.
 */
function drawOptions(args: ViewArgs, host: AssetToolHost): AssetDrawOptions {
  const views = args.views === undefined || args.views.length === 0 ? ['iso' as const] : [...new Set(args.views)]
  const size = checkedInteger(args.size, Math.min(host.defaultImageEdge, host.maxImageEdge), 'size', MIN_IMAGE_EDGE, host.maxImageEdge)
  if (args.time !== undefined && (!Number.isFinite(args.time) || args.time < 0)) fail('time must be a number of seconds from 0.', ASSET_ERROR.argument)
  if (args.time !== undefined && args.animation === undefined) fail('time needs animation: the clip to pose the model in.', ASSET_ERROR.argument)
  if (args.fps !== undefined && (!Number.isFinite(args.fps) || args.fps <= 0 || args.fps > 240)) fail('fps must be a number above 0 and at most 240.', ASSET_ERROR.argument)
  const grid = args.grid
  if (grid !== undefined) {
    checkedInteger(grid.columns, 1, 'grid.columns', 1, 256)
    checkedInteger(grid.rows, 1, 'grid.rows', 1, 256)
    if (grid.count !== undefined) checkedInteger(grid.count, 1, 'grid.count', 1, grid.columns * grid.rows)
  }
  const region = args.region
  if (region !== undefined) {
    for (const [key, min] of [['x', 0], ['y', 0], ['width', 1], ['height', 1]] as const) {
      checkedInteger(region[key], min, `region.${key}`, min, 1_000_000)
    }
  }
  return {
    views,
    shading: args.shading ?? 'material',
    skeleton: args.skeleton === true,
    ...args.animation === undefined ? {} : { animation: args.animation },
    ...args.frames === undefined ? {} : { frames: checkedInteger(args.frames, 1, 'frames', 1, MAX_FRAMES) },
    ...args.time === undefined ? {} : { time: args.time },
    ...grid === undefined ? {} : {
      grid: { columns: grid.columns, rows: grid.rows, ...grid.count === undefined ? {} : { count: grid.count } },
    },
    ...args.fps === undefined ? {} : { fps: args.fps },
    ...region === undefined ? {} : { region: { x: region.x, y: region.y, width: region.width, height: region.height } },
    size,
  }
}

/** Arguments of `asset_view`, as the schema types them. */
interface ViewArgs {
  readonly path: string
  readonly views?: readonly AssetViewDirection[]
  readonly shading?: 'material' | 'solid' | 'wireframe'
  readonly skeleton?: boolean
  readonly animation?: string
  readonly frames?: number
  readonly time?: number
  readonly grid?: { readonly columns: number; readonly rows: number; readonly count?: number }
  readonly fps?: number
  readonly region?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly size?: number
  readonly show?: boolean
}

function renderView(value: ViewValue, full: boolean): ContentBlock[] {
  const lines = []
  if (value.requested !== undefined) lines.push(`${value.requested} is a Blender file, which the viewer cannot read; this is the model exported from it.`)
  const details = parseDetails(value.details)
  lines.push(...full ? describeDetails(value.path, details) : describeSummary(value.path, details))
  if (value.imagesOmitted === true) lines.push('Your model does not accept images, so no picture was drawn.')
  else if (value.captions.length > 0) lines.push(`The image${value.captions.length === 1 ? ' shows' : 's show'}: ${value.captions.join('; ')}.`)
  if (value.shown) lines.push('It is open in the user\'s Assets panel.')
  return [...textBlocks(lines.join('\n')), ...imageBlocks(value.images)]
}

/**
 * The background color a call names.
 * @param color - `#rrggbb`.
 * @returns the color.
 * @throws {HarnessError} `ASSET_ARGUMENT` for any other text.
 */
function sheetColor(color: string): SheetColor {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color.trim())
  if (match === null) fail(`color must be #rrggbb, such as #1d2330, not ${color}.`, ASSET_ERROR.argument)
  const [red, green, blue] = match.slice(1).map(hex => Number.parseInt(hex, 16))
  return { r: red ?? 0, g: green ?? 0, b: blue ?? 0 }
}

/** The new file a call names for its sheet. */
interface NamedSheet {
  /** Absolute path. */
  readonly absolute: string
  /** `/`-separated path relative to the project folder. */
  readonly path: string
  readonly format: 'jpeg' | 'png'
}

/**
 * The file a call names for its sheet, which must be new.
 * @param project - absolute project folder.
 * @param sheet - the path the call names.
 * @returns the file.
 * @throws {HarnessError} `ASSET_OUTSIDE_PROJECT` outside the project folder, `ASSET_ARGUMENT` for a file that is not a
 * .jpg, .jpeg, or .png file, and `ASSET_EXISTS` when a file or folder has the path.
 */
async function namedSheet(project: string, sheet: string): Promise<NamedSheet> {
  const target = workspacePath(project, sheet)
  const extension = extensionOf(target.path)
  const format = extension === 'png' ? 'png' : extension === 'jpg' || extension === 'jpeg' ? 'jpeg' : undefined
  if (format === undefined) fail(`sheet must name a new .jpg file, such as review/icons.jpg, not ${target.path}.`, ASSET_ERROR.argument)
  if ((await statOf(target.absolute)) !== undefined) fail(`${target.path} exists; pass another name.`, ASSET_ERROR.exists)
  return { ...target, format }
}

/** The images of a sheet and how many the paths hold. */
interface SheetSources {
  /** The images the sheet draws, in number order: the first `maxSheetImages` the paths hold. */
  readonly sources: readonly SheetSource[]
  /** Images the paths hold, the drawn ones and the rest. */
  readonly found: number
  /** Folders below the named folders that could not be listed, so their images are missing. */
  readonly unreadable: number
}

/**
 * Whether a failure is the file system's, which names its error code and the call that failed.
 * @param error - the failure.
 * @returns true for an error of a file system call, such as `EACCES` from `scandir`.
 */
function isDiskFailure(error: unknown): error is NodeJS.ErrnoException {
  const { code, syscall } = error instanceof Error ? error as NodeJS.ErrnoException : {}
  return typeof code === 'string' && typeof syscall === 'string'
}

/**
 * The failure of the walk of a folder that a call names, as the agent gets it.
 * @param project - absolute project folder.
 * @param path - the folder's path relative to the project folder.
 * @param error - the file system's failure.
 * @returns `ASSET_NOT_FOUND` for a folder that went away since the call looked it up, else `ASSET_UNREADABLE`.
 */
function unlistedFolder(project: string, path: string, error: NodeJS.ErrnoException): HarnessError {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
    return new HarnessError(`No file or folder at ${path} in ${project}. List the project's images with asset_search.`, ASSET_ERROR.missing, { cause: error })
  }
  const shown = path === '' ? 'The project folder' : path
  const reason = error.code === 'EACCES' || error.code === 'EPERM' ? ': permission denied' : ` (${String(error.code)})`
  return new HarnessError(`${shown} cannot be read${reason}; pass folders and images that WASD Engine may read.`, ASSET_ERROR.unreadable, { cause: error })
}

/**
 * The images a call names: each image file, and the .png, .jpg, .jpeg, .webp, and .gif files of each folder and its
 * folders, in name order as the project walk orders them, each once, in the order the call names them; the sheet
 * draws the first `host.maxSheetImages` of them and reads none of the rest.
 * @param project - absolute project folder.
 * @param paths - the files and folders the call names, relative to the project folder or absolute inside it.
 * @param host - the walk's caps and the most images of a sheet.
 * @param signal - cancellation.
 * @returns the images, from 1 to `host.maxSheetImages` of them, how many the paths hold, and how many folders below
 * them could not be listed. A link in a folder counts where it leads inside the project folder.
 * @throws {HarnessError} `ASSET_OUTSIDE_PROJECT` for a path outside the project folder or a link that leads out of it,
 * `ASSET_NOT_FOUND` for a path with nothing at it, `ASSET_FORMAT` for a file that is not an image, `ASSET_TOO_LARGE`
 * for a folder with more files than one walk reads, `ASSET_UNREADABLE` for a folder that cannot be listed, and
 * `ASSET_ARGUMENT` for no images.
 */
async function sheetSources(project: string, paths: readonly string[], host: AssetToolHost, signal: AbortSignal): Promise<SheetSources> {
  const sources = new Map<string, SheetSource>()
  const add = (source: SheetSource): void => {
    if (!sources.has(source.path)) sources.set(source.path, source)
  }
  let unreadable = 0
  for (const named of paths) {
    signal.throwIfAborted()
    const absolute = resolve(project, named.trim())
    const path = pathWithin(project, absolute)
    if (path === undefined) fail(`${named} is not inside the project folder ${project}.`, ASSET_ERROR.outside)
    const shown = path === '' ? 'The project folder' : path
    const info = await statOf(absolute)
    if (info === undefined) fail(`No file or folder at ${path} in ${project}. List the project's images with asset_search.`, ASSET_ERROR.missing)
    if (path !== '' && !await insideByRealPath(project, absolute)) {
      fail(`${path} leads outside the project folder ${project} through a link, so asset_sheet does not read it.`, ASSET_ERROR.outside)
    }
    if (info.isDirectory()) {
      let scan: ProjectScan
      try {
        scan = await scanProject(absolute, project, host.scanLimits, signal)
      } catch (error) {
        if (!signal.aborted && isDiskFailure(error)) throw unlistedFolder(project, path, error)
        throw error
      }
      if (scan.truncated) fail(`${shown} holds more files than one walk reads; pass smaller folders.`, ASSET_ERROR.tooLarge)
      unreadable += scan.unreadable
      for (const asset of scan.assets) {
        if (SHEET_FOLDER_EXTENSIONS.has(extensionOf(asset.name))) {
          add({ path: path === '' ? asset.path : `${path}/${asset.path}`, absolute: join(absolute, ...asset.path.split('/')) })
        }
      }
      continue
    }
    const format = formatOf(path)
    if (format?.kind === 'model') fail(`${path} is a 3D model; look at it with asset_view.`, ASSET_ERROR.format)
    if (format === undefined || !info.isFile()) fail(`${path} is not an image; asset_sheet draws .png, .jpg, .jpeg, .webp, and .gif files.`, ASSET_ERROR.format)
    add({ path, absolute })
  }
  if (sources.size === 0) {
    fail(`${paths.length === 1 ? `${paths.join('')} holds` : `${paths.join(', ')} hold`} no .png, .jpg, .jpeg, .webp, or .gif images.`, ASSET_ERROR.argument)
  }
  return { sources: [...sources.values()].slice(0, host.maxSheetImages), found: sources.size, unreadable }
}

/**
 * Refuse a sheet on which no image could be drawn.
 * @param entries - the images in number order, each with why it was not drawn.
 * @throws {HarnessError} `ASSET_FORMAT`, which lists them.
 */
function noImageDrawn(entries: ReadonlyArray<{ readonly path: string; readonly notDrawn?: string | undefined }>): never {
  fail(`No image could be drawn:\n${entries.map((entry, index) => `${String(index + 1)} ${entry.path} ${entry.notDrawn ?? ''}`).join('\n')}`, ASSET_ERROR.format)
}

/**
 * Make the folder of a sheet's file.
 * @param project - absolute project folder.
 * @param folder - absolute folder.
 * @param shown - the folder as the call's errors name it.
 * @throws {HarnessError} `ASSET_OUTSIDE_PROJECT` when the folder leads outside the project folder through a link, and
 * `ASSET_ARGUMENT` when a file has the name of one of its folders.
 */
async function sheetFolder(project: string, folder: string, shown: string): Promise<void> {
  let inside: boolean
  try {
    inside = await makeSheetFolder(project, folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOTDIR' && code !== 'EEXIST') throw error
    throw new HarnessError(`${shown} cannot be written: a file has the name of one of its folders.`, ASSET_ERROR.argument, { cause: error })
  }
  if (!inside) fail(`${shown} leads outside the project folder ${project} through a link, so asset_sheet does not write there.`, ASSET_ERROR.outside)
}

/**
 * Build the asset tool definitions.
 * @param host - plugin operations the tools call.
 * @param surface - how the definitions hand drawn images to their callers.
 * @returns the definitions, not registered: `asset_search`, `asset_sheet`, then `asset_view`.
 */
export function assetToolDefinitions(host: AssetToolHost, surface: AssetToolSurface): ToolDefinition[] {
  return [defineTool({
    name: 'asset_search',
    description: 'List the game project\'s 2D art and 3D models: images (PNG, JPEG, WebP, GIF, BMP, SVG, AVIF, ICO, TGA, HDR, EXR) and models (glTF and GLB, OBJ, FBX, DAE, STL, PLY, VOX, and Blender files), with how many each folder holds. Without a query, lists them folder by folder; with one, the assets whose name or path contains it, best match first. Pass a path to asset_view to look at one.',
    parameters: {
      query: { type: 'string', description: 'Text in the asset\'s name or path, such as "knight" or "ui/icons". Default: every asset.' },
      kind: { type: 'string', enum: ['2d', '3d'], description: 'Only images (2d) or only models (3d). Default: both.' },
      folder: { type: 'string', description: 'Only assets in this folder or below it, relative to the project folder.' },
      limit: { type: 'integer', description: `Most assets to list, from 1 to ${MAX_LIMIT}. Default: ${DEFAULT_LIMIT}.` },
      offset: { type: 'integer', description: 'Assets to skip, to list more. Default: 0.' },
    },
    output: {
      schema: SEARCH_SCHEMA,
      render: (_args, value) => textBlocks(describeSearch(value)),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const limit = checkedInteger(args.limit, DEFAULT_LIMIT, 'limit', 1, MAX_LIMIT)
      const offset = checkedInteger(args.offset, 0, 'offset', 0, Number.MAX_SAFE_INTEGER)
      const project = await host.project(exec)
      const folder = args.folder === undefined ? undefined : workspaceFolder(project, args.folder)
      const scan = await scanProject(project, project, host.scanLimits, exec.signal)
      const kind = args.kind === undefined ? undefined : args.kind === '2d' ? 'image' : 'model'
      const listed: ListedAsset[] = scan.assets
        .filter(asset => kind === undefined || asset.format.kind === kind)
        .filter(asset => folder === undefined || folder === '' || asset.folder === folder || asset.folder.startsWith(`${folder}/`))
        .map(asset => ({ path: asset.path, kind: asset.format.kind, format: asset.format.label, bytes: asset.bytes }))
      const query = args.query?.trim() ?? ''
      const matching = query === '' ? listed : ranked(listed, query.toLowerCase())
      const counts = new Map<string, { images: number; models: number }>()
      for (const asset of matching) {
        const key = pathFolder(asset.path)
        const entry = counts.get(key) ?? { images: 0, models: 0 }
        if (asset.kind === 'image') entry.images += 1
        else entry.models += 1
        counts.set(key, entry)
      }
      const folders: ListedFolder[] = folderRows(counts, NAME_ORDER, LISTED_FOLDERS)
      return {
        project,
        query,
        ...args.kind === undefined ? {} : { kind: args.kind },
        ...folder === undefined ? {} : { folder },
        total: matching.length,
        offset,
        assets: matching.slice(offset, offset + limit),
        folders,
        truncated: scan.truncated,
        unreadable: scan.unreadable,
      }
    },
  }), defineTool({
    name: 'asset_sheet',
    description: 'Draw many of the game project\'s images on one numbered picture, save it, and return it: look at a set of icons, sprites, or textures at once, and pass the saved file to graphics_review as image. '
      + 'It needs no WASD Engine window. For a 3D model, or one image\'s details, use asset_view.',
    parameters: {
      paths: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: `Images or folders, relative to the project folder, at most ${String(host.maxSheetImages)} images. A folder adds the .png, .jpg, .jpeg, .webp, and .gif files in it and below it, in name order.`,
      },
      sheet: { type: 'string', description: 'New .jpg file to write, relative to the project folder. Default: a new file in .wasdengine/sheets/, which Godot leaves out of the game.' },
      small: { type: 'integer', description: `Also draw each image at this many pixels, from ${String(MIN_SMALL)} to ${String(MAX_SMALL)}: the size the game shows it at. Default: none.` },
      color: { type: 'string', description: 'Color behind the images, as #rrggbb, such as the game\'s panel color. Default: a gray checkerboard.' },
    },
    output: {
      schema: SHEET_SCHEMA,
      render: (_args, value) => [...textBlocks(describeSheet(value)), ...imageBlocks(value.images)],
    },
    // Not concurrency-safe: it writes a new file, which a later call in the same turn, such as a review, reads.
    async execute(args, exec) {
      const small = args.small === undefined ? undefined : checkedInteger(args.small, MIN_SMALL, 'small', MIN_SMALL, MAX_SMALL)
      const background = args.color === undefined ? 'checkerboard' as const : sheetColor(args.color)
      if (args.paths.length === 0) fail('paths names no images: pass image files or folders, relative to the project folder.', ASSET_ERROR.argument)
      if (args.paths.length > host.maxSheetImages) {
        fail(`paths names ${String(args.paths.length)} files or folders, more than the ${String(host.maxSheetImages)} images one sheet draws.`, ASSET_ERROR.argument)
      }
      const project = await host.project(exec)
      const named = args.sheet === undefined ? undefined : await namedSheet(project, args.sheet)
      const { sources, found, unreadable } = await sheetSources(project, args.paths, host, exec.signal)
      const measured = await measureSheetImages(sources, exec.signal)
      if (measured.every(image => image.size === undefined)) {
        noImageDrawn(measured.map(image => ({ path: image.source.path, notDrawn: image.notDrawn })))
      }
      const look: SheetLook = {
        limits: { maxEdge: host.maxImageEdge, maxPixels: host.maxImagePixels },
        enlargeEdge: host.sheetEnlargeEdge,
        small,
        background,
        format: named?.format ?? 'jpeg',
      }
      let grid: SheetGrid
      try {
        grid = assetSheetGrid(measured, look)
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        const copies = small === undefined ? '' : ` with copies at ${String(small)} px`
        throw new HarnessError(
          `${String(sources.length)} images${copies} do not fit on one picture of at most ${String(host.maxImageEdge)} px a side and ${String(host.maxImagePixels)} pixels; pass fewer images${small === undefined ? '' : ' or a smaller small'}.`,
          ASSET_ERROR.tooLarge,
          { cause: error },
        )
      }
      const drawn = await drawAssetSheet(measured, grid, look, exec.signal)
      if (drawn.entries.every(entry => entry.notDrawn !== undefined)) noImageDrawn(drawn.entries)
      const folder = commonFolder(sources.map(source => source.path))
      exec.signal.throwIfAborted()
      let saved: string
      if (named === undefined) {
        const sheets = await sheetsFolderFor(project, folder)
        const shown = pathWithin(project, sheets) ?? SHEETS_FOLDER
        const stem = sheetStem(folder)
        await sheetFolder(project, sheets, shown)
        const numbered = await saveNumberedSheet(sheets, stem, 'jpg', drawn.data)
        if (numbered === undefined) {
          fail(`${shown} holds ${String(MAX_SHEET_NUMBER)} sheets named ${stem}; pass sheet to name a new file.`, ASSET_ERROR.exists)
        }
        saved = numbered
      } else {
        await sheetFolder(project, dirname(named.absolute), named.path)
        if (!await writeNewFile(named.absolute, drawn.data)) fail(`${named.path} exists; pass another name.`, ASSET_ERROR.exists)
        saved = named.absolute
      }
      const sees = await surface.seesImages(exec)
      const picture = {
        data: drawn.data.toString('base64'),
        mediaType: look.format === 'png' ? 'image/png' as const : 'image/jpeg' as const,
        width: drawn.width,
        height: drawn.height,
        caption: `numbered sheet of ${String(drawn.entries.length)} images`,
      }
      const kept = sees ? await surface.keep(exec, [picture], basename(saved)) : []
      return {
        project,
        sheet: saved,
        width: drawn.width,
        height: drawn.height,
        ...small === undefined ? {} : { small },
        folder,
        ...found > sources.length ? { found } : {},
        ...unreadable > 0 ? { unreadable } : {},
        entries: drawn.entries.map(entry => ({ ...entry })),
        images: kept,
        ...sees ? {} : { imagesOmitted: true },
      }
    },
  }), defineTool({
    name: 'asset_view',
    description: 'Look at one 2D or 3D asset of the game project as the Assets panel draws it, and get the details needed to edit it. '
      + 'A model is drawn from the views you ask for, in its materials, as solid clay, or as wireframe, optionally with its skeleton over it; a summary gives its size, triangles, materials, bone count, and animation clips, and details: true lists its bounds, materials and their textures, its bones as a tree, its clips\' animated bones, and its morph targets. '
      + 'The viewer draws the file\'s own materials and the clips stored in it; a game may shade and animate the model otherwise, which godot_view shows from the running game. '
      + 'An image is drawn at a readable size, pixel art enlarged without smoothing, with its pixel size, transparency, and colors, and the 2D animations it plays or takes part in: its own frames (animated GIF, WebP, or PNG), numbered images beside it, Godot SpriteFrames and Sprite2D frame grids that use it, sprite sheet JSON beside it, or a grid you give. '
      + 'Pass animation to see frames across a clip or 2D animation. A Blender file shows the model exported from it. Set show to open the asset in the user\'s Assets panel.',
    parameters: {
      path: { type: 'string', required: true, description: 'The asset, relative to the project folder or absolute inside it, such as "art/hero.glb".' },
      views: { type: 'array', items: { type: 'string', enum: [...VIEW_DIRECTIONS] }, description: 'Models: directions to draw, each a tile of the image. iso looks from the front right and above in perspective; the others look straight at one side without perspective, so proportions can be measured: front at the +Z side, back at -Z, right from +X, left from -X, top down from +Y, bottom up from -Y. Default: ["iso"].' },
      shading: { type: 'string', enum: ['material', 'solid', 'wireframe'], description: 'Models: material (default) draws its own materials and textures; solid draws a uniform clay that shows the shape; wireframe draws the edges of its triangles.' },
      skeleton: { type: 'boolean', description: 'Models: draw the bones over the model. Default: false.' },
      animation: { type: 'string', description: 'A clip name for a model, or an animation name for an image, as the details list them, to draw frames across it.' },
      frames: { type: 'integer', description: `Frames to draw across the animation, from 1 to ${MAX_FRAMES}. Default: 6 for a clip; every frame of a 2D animation up to ${MAX_FRAMES}.` },
      time: { type: 'number', description: 'Models: seconds into the animation to pose the model, instead of frames across it.' },
      grid: {
        type: 'object',
        additionalProperties: false,
        description: 'Images: read the image as a sprite sheet of this grid, frames left to right then top to bottom. The picture shows the grid over the image with each cell\'s number, and the details list it as an animation named grid; pass animation "grid" to see its frames.',
        properties: {
          columns: { type: 'integer', required: true, description: 'Frames across.' },
          rows: { type: 'integer', required: true, description: 'Frames down.' },
          count: { type: 'integer', description: 'Frames in the sheet when its last row is not full.' },
        },
      },
      fps: { type: 'number', description: 'Images: frames per second of a grid, numbered images, or sheet without its own timing. Default: 12.' },
      region: {
        type: 'object',
        additionalProperties: false,
        description: 'Images: draw only this rectangle, in pixels from the top left corner, to see details up close.',
        properties: {
          x: { type: 'integer', required: true },
          y: { type: 'integer', required: true },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
        },
      },
      size: { type: 'integer', description: `Longest edge of the returned image in pixels, from ${MIN_IMAGE_EDGE} to ${host.maxImageEdge}. Default: ${Math.min(host.defaultImageEdge, host.maxImageEdge)}.` },
      show: { type: 'boolean', description: 'Also open the asset in the user\'s Assets panel, with the grid and playing the animation you name. Default: false.' },
      details: { type: 'boolean', description: 'List every detail: the bounds, each material and its textures, the bone tree, each clip\'s animated bones, and the morph target names. Default: false, a summary.' },
    },
    output: {
      schema: VIEW_SCHEMA,
      render: (args, value) => renderView(value, args.details === true),
    },
    timeoutMs: host.renderTimeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) fail('asset_view needs a Session: the window draws the asset from a Session\'s project.', ASSET_ERROR.window)
      const draw = drawOptions(args, host)
      const project = await host.project(exec)
      const target = workspacePath(project, args.path)
      let format = formatOf(target.path)
      if (format === undefined) {
        fail(`${target.path} is not an asset the viewer reads. It reads images (PNG, JPEG, WebP, GIF, BMP, SVG, AVIF, ICO, TGA, HDR, EXR) and models (glTF, GLB, OBJ, FBX, DAE, STL, PLY, VOX, and Blender files through a model exported from them).`, ASSET_ERROR.format)
      }
      const info = await statOf(target.absolute)
      if (info === undefined) fail(`No file at ${target.path} in ${project}. List the project's assets with asset_search.`, ASSET_ERROR.missing)
      if (!info.isFile()) fail(`${target.path} is a folder, not an asset. List its assets with asset_search and folder.`, ASSET_ERROR.missing)
      if (!await insideByRealPath(project, target.absolute)) {
        fail(`${target.path} leads outside the project folder ${project} through a link, so the viewer does not read it.`, ASSET_ERROR.outside)
      }
      let path = target.path
      let absolute = target.absolute
      let drawn = info
      let requested: string | undefined
      if (isBlendFormat(format)) {
        const scan = await scanProject(project, project, host.scanLimits, exec.signal)
        const exported = exportOf({ path: target.path, name: pathName(target.path), folder: pathFolder(target.path), format }, scan.assets)
        if (exported === undefined) {
          fail(`${target.path} is a Blender file, which the viewer cannot read, and the project has no model of the same name exported from it. Export it as GLB beside it, or look at it with Blender's render_preview.`, ASSET_ERROR.blend)
        }
        requested = target.path
        path = exported.path
        absolute = resolve(project, exported.path)
        drawn = await statOf(absolute) ?? fail(`The model exported from ${target.path}, ${exported.path}, is no longer in the project.`, ASSET_ERROR.missing)
        format = exported.format
      }
      const root = readRoot(agent.session.header.cwd, project)
      const sent = windowPath(root, absolute)
      let bytes = drawn.size
      // A model's draw also reads the files it names and allocates what its files ask for, which the window's queue
      // counts so that a heavy model draws alone.
      if (format.kind === 'model' && format.decoder !== 'blend') {
        const cost = await host.modelCosts.cost({
          path: absolute, decoder: format.decoder, size: drawn.size, mtimeMs: drawn.mtimeMs, root, maxBytes: host.maxPreviewBytes,
        }, exec.signal)
        // A glTF model fails without its buffers, so it draws only when all of its files fit what the window reads.
        if (format.decoder === 'gltf' && cost.named > MAX_GLTF_FILES) {
          fail(`The glTF model names ${String(cost.named)} files, more than the ${String(MAX_GLTF_FILES)} the viewer loads with one model.`, ASSET_ERROR.tooLarge)
        }
        if (format.decoder === 'gltf' && bytes + cost.namedBytes > host.maxPreviewBytes) {
          fail(`${path} and the files it names take ${sizeText(bytes + cost.namedBytes)}, more than the ${sizeText(host.maxPreviewBytes)} the viewer reads for one model.`, ASSET_ERROR.tooLarge)
        }
        bytes += cost.namedBytes + cost.memory
      }
      const images = await surface.seesImages(exec)
      let answer: AssetRenderResult
      try {
        answer = await host.render(agent, {
          path: sent,
          root,
          kind: format.kind,
          draw,
          images,
          bytes,
          maxBytes: host.maxPreviewBytes,
          maxPixels: host.maxImagePixels,
          limits: ANSWER_LIMITS,
        }, exec.signal)
      } catch (error) {
        // The window names the asset as it reads it, which an agent working below the project folder names otherwise.
        if (sent === path || !(error instanceof HarnessError)) throw error
        throw new HarnessError(error.message.replaceAll(sent, path), error.code, { cause: error })
      }
      const kept = images && answer.images.length > 0 ? await surface.keep(exec, answer.images, pathName(path)) : []
      const shown = args.show === true
      if (shown) {
        const watched = host.revealTarget(agent)
        host.reveal({
          sessionId: watched.id,
          path: windowPath(watched.session.header.cwd, absolute),
          ...draw.animation === undefined ? {} : { animation: draw.animation },
          ...draw.grid === undefined ? {} : { grid: draw.grid },
        })
      }
      return {
        path,
        ...requested === undefined ? {} : { requested },
        details: detailsJson(callerDetails(answer.details, root, project)),
        captions: answer.images.map(image => image.caption),
        images: kept,
        ...images ? {} : { imagesOmitted: true },
        shown,
      }
    },
  })]
}

/**
 * Resolve a folder filter against the project folder.
 * @param project - absolute project folder.
 * @param folder - the folder the call names.
 * @returns the `/`-separated workspace path of the folder; empty for the project folder.
 * @throws {HarnessError} `ASSET_OUTSIDE_PROJECT` for a folder outside the project folder.
 */
function workspaceFolder(project: string, folder: string): string {
  const trimmed = folder.trim().replace(/[\\/]+$/u, '')
  if (trimmed === '' || trimmed === '.') return ''
  const inside = pathWithin(project, resolve(project, trimmed))
  if (inside === undefined) fail(`${folder} is not a folder inside the project folder ${project}.`, ASSET_ERROR.outside)
  return inside
}

export { windowPath }
