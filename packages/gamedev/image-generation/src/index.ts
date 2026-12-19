/**
 * Image generation for the agent: the `image_generate` tool makes game art, UI pieces, and textures with Google's Nano
 * Banana 3, a whole set in one call, on transparent backgrounds and at exact sizes when asked, and saves them into the
 * game project, for every Session and, through WASD Engine's MCP server, for other agents on the computer. The images
 * come from the WASD Engine API at `apiOrigin`, which makes them with Google's Gemini API and charges them to the
 * signed-in account's plan, one request per image, so the tool needs a signed-in account and no Google key. `dataRoot`
 * keeps the images as generated of the images the tool changed, and the pictures of sets outside game projects, for
 * `keepDays` days. Activation makes no request; it removes what the data folder kept longer than that.
 *
 * Function plugin: named exports `name`, `inject`, `Config`, and `apply`.
 * @module @deepseek-ai/dsh-image-generation
 */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { accountAccess, createLimiter, gatewayOrigin, modelSeesImages, sessionFiles } from '@deepseek-ai/dsh-game-mcp/kit'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ImageApi, waitingFetch } from './api.ts'
import { ImageDataFolder } from './data.ts'
import { imageMcpProvider } from './mcp.ts'
import { FINISH_MARGIN_MS } from './run.ts'
import type { ParameterTexts } from './spec.ts'
import { imageToolDefinitions, type ImageToolHost, type ImageToolSurface } from './tools.ts'

export type * from './types.ts'

/** Cordis plugin name. */
export const name = 'image-generation'

/** Services the plugin needs. */
export const inject = ['tools', 'workingDirectory']

/**
 * How much longer than a generation's time limit its request waits for the API's answer and for each part of the
 * image, so that the time limit, and not undici's own limits of 300 s, ends a generation that the API may still charge.
 */
const ANSWER_MARGIN_MS = 60_000

/** Deployment configuration of the image tool. */
export interface Config {
  /** Origin of the WASD Engine API, the inference origin that the account sign-in releases its token to. */
  apiOrigin: string
  /**
   * The plugin's data folder: the images as generated of the images the tool changed, images made but not saved, and
   * pictures of sets outside game projects.
   */
  dataRoot: string
  /** How long one request waits for the API's answer; the API waits up to 300 s for Google. */
  generationTimeoutMs: number
  /**
   * Time limit of one `image_generate` call; no image starts later than this less one generation's limit and 30 s, and
   * no download runs past this less 30 s.
   */
  batchTimeoutMs: number
  /** Most images of one set. */
  maxItems: number
  /** Most generations at once across all calls of the plugin: the WASD Engine API's limit per account. */
  maxConcurrent: number
  /** Busy answers one image may meet before its set ends. */
  busyRetries: number
  /** Most time one call waits on busy answers. */
  busyWaitMs: number
  /** Days the data folder keeps what it holds. */
  keepDays: number
  /** Longest side in pixels of the preview that a single image's result shows. */
  previewEdge: number
  /**
   * Side in pixels toward which the picture of a set enlarges images with a smaller exact size by whole multiples
   * without smoothing, so that small icons and pixel art show their pixels; larger images are never enlarged.
   */
  sheetEnlargeEdge: number
}

/** Validates the configuration when the plugin loads. */
export const Config: z<Partial<Config> & Pick<Config, 'dataRoot'>, Config> = z.object({
  apiOrigin: z.string().pattern(/^https?:\/\/\S+$/u).default('https://api.wasdengine.com'),
  dataRoot: z.string().min(1).required(),
  generationTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(330_000),
  batchTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(900_000),
  maxItems: z.natural().min(1).max(64).default(48),
  maxConcurrent: z.natural().min(1).default(4),
  busyRetries: z.natural().default(5),
  busyWaitMs: z.natural().max(MAX_TIMER_DELAY_MS).default(120_000),
  keepDays: z.natural().min(1).default(7),
  previewEdge: z.natural().min(256).max(1568).default(1024),
  sheetEnlargeEdge: z.natural().min(1).default(256),
})

/** How the parameters that name files read to the Session's own agent: paths relative to its working directory. */
const SESSION_TEXTS: ParameterTexts = {
  path: 'For a single image: path of the file to write, relative to the working directory, such as art/items/potion.png.',
  images: 'Paths of existing images, or of a folder to send every image in it, relative to the working directory, such as references/icons.',
  folder: 'Folder that the items\' paths start from, relative to the working directory, such as assets/icons.',
  itemPath: 'File to write, relative to folder, or to the working directory without it.',
  sheet: 'Path of a new .jpg file for the picture of the set, relative to the working directory, such as .wasdengine/sheets/icons-1.jpg, '
    + 'which Godot leaves out of the game; graphics_review takes it as image.',
}

/**
 * The surface of the Session's own tool: each picture becomes an attachment that the Session's model receives, and a
 * model that does not accept images gets the text alone.
 * @param ctx - plugin context with the optional attachment and model services.
 * @returns the surface.
 */
function sessionSurface(ctx: Context): ImageToolSurface {
  return {
    texts: SESSION_TEXTS,
    seesImages: exec => modelSeesImages(ctx, exec),
    async keep(_exec, image) {
      const attachments = ctx.get('attachments')
      if (attachments === undefined) return undefined
      const [stored] = await attachments.saveImages([{ data: image.data, mediaType: image.mediaType, name: image.name }])
      return stored
    },
  }
}

/**
 * Register the image tool for this plugin's lifetime, offer it to WASD Engine's MCP server while it runs, and remove
 * what the data folder kept longer than `keepDays`.
 * @param ctx - plugin context with the tool registry and the working directory service.
 * @param config - validated configuration.
 * @throws Error when `dataRoot` is not an absolute path, when `batchTimeoutMs` leaves no time to start an image, or
 * when `apiOrigin` is not an HTTP or HTTPS origin.
 */
export function apply(ctx: Context, config: Config): void {
  if (!isAbsolute(config.dataRoot)) throw new Error(`Image generation plugin: dataRoot must be an absolute path, got ${JSON.stringify(config.dataRoot)}.`)
  if (config.batchTimeoutMs <= config.generationTimeoutMs + FINISH_MARGIN_MS) {
    throw new Error(`Image generation plugin: batchTimeoutMs (${String(config.batchTimeoutMs)}) must exceed generationTimeoutMs `
      + `(${String(config.generationTimeoutMs)}) by more than ${String(FINISH_MARGIN_MS)}, the time a call keeps to save its files.`)
  }
  const apiOrigin = gatewayOrigin(config.apiOrigin, 'Image generation')
  const api = new ImageApi({
    apiOrigin,
    generationTimeoutMs: config.generationTimeoutMs,
    fetch: waitingFetch(Math.min(MAX_TIMER_DELAY_MS, config.generationTimeoutMs + ANSWER_MARGIN_MS)),
    access: accountAccess(ctx),
  })
  const data = new ImageDataFolder(config.dataRoot, config.keepDays)
  const host: ImageToolHost = {
    api,
    // One limiter for both surfaces, so the Session's calls and the connected agents' calls share it.
    limiter: createLimiter(config.maxConcurrent),
    generationTimeoutMs: config.generationTimeoutMs,
    batchTimeoutMs: config.batchTimeoutMs,
    busyRetries: config.busyRetries,
    busyWaitMs: config.busyWaitMs,
    previewEdge: config.previewEdge,
    data,
    maxItems: config.maxItems,
    sheetEnlargeEdge: config.sheetEnlargeEdge,
    file: sessionFiles(ctx),
  }
  for (const definition of imageToolDefinitions(host, sessionSurface(ctx))) ctx.tools.register(definition)
  // Agents connected through WASD Engine's MCP server get the same tool.
  ctx.inject(['gameMcp'], (inner) => {
    inner.effect(() => inner.gameMcp.provide(imageMcpProvider(host)), 'image-generation: game MCP tools')
  })
  // What the data folder kept too long goes when the plugin starts; a failed sweep leaves it for the next start.
  void data.sweep(Date.now()).catch((error: unknown) => {
    ctx.logger.warn(`image-generation: could not sweep the data folder: ${error instanceof Error ? error.message : String(error)}`)
  })
}
