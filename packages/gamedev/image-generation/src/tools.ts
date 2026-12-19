/**
 * The model-facing image tool: `image_generate` makes a whole set of images in one call, or a single image, with
 * Google's Nano Banana 3, from prompts and up to 14 images to edit or to match each, and saves each as a PNG, JPEG,
 * or WebP file, with a transparent background and its exact pixel size when the call asks; a set's result shows one
 * numbered picture of all its images, and a single image's result the image itself. Every image comes from the WASD
 * Engine API, which makes it with Google's Gemini API and charges the signed-in account's plan, one request per image.
 * One set of definitions serves one {@link ImageToolSurface}: the Session's own agent, or agents connected through WASD
 * Engine's MCP server.
 * @module @deepseek-ai/dsh-image-generation/src/tools
 */
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ImageBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { textBlocks } from '@deepseek-ai/dsh-game-mcp/kit'
import { codeOf, IMAGE_ERROR, ImageGenerationError } from './errors.ts'
import { IMAGE_VALUE_SCHEMA, renderImageValue, type ImageValue } from './result.ts'
import { makeImages, reserveCall, type RunHost, type ShownImage } from './run.ts'
import { imageParameters, MODEL_NAME, resolveCall, type ParameterTexts, type ResolveHost } from './spec.ts'

/**
 * About how long one generation takes through the WASD Engine API, waiting included, so that a set made 4 at a time
 * takes about 6 seconds an image.
 */
const SECONDS_PER_GENERATION = 24

/** A single-image call that starts within this time of its caller's last one is told to pass a set instead. */
const NUDGE_WINDOW_MS = 60_000

/** A picture as the attachment store keeps it, which the Session's result carries. */
export type StoredPicture = NonNullable<ImageValue['picture']>

/** How one set of tool definitions reaches its callers. */
export interface ImageToolSurface {
  /** How the parameters that name files read to these callers. */
  readonly texts: ParameterTexts
  /**
   * Whether the caller of a call sees images; a caller that does not gets the text alone, and a single image no preview.
   * @param exec - the call's execution.
   * @returns true when the caller's model accepts images.
   */
  seesImages(exec: ToolRunContext): Promise<boolean>
  /**
   * Give a call's picture to its caller.
   * @param exec - the call's execution.
   * @param image - the picture of the set, or the single image's preview.
   * @returns the stored picture that the result carries, or undefined when it reaches the caller another way.
   */
  keep(exec: ToolRunContext, image: ShownImage): Promise<StoredPicture | undefined>
}

/** What the tool needs from the plugin. */
export interface ImageToolHost extends RunHost {
  /** Most items of a set. */
  readonly maxItems: number
  /** Side in pixels toward which the picture of a set enlarges smaller images by whole multiples. */
  readonly sheetEnlargeEdge: number
  /**
   * The file one call names.
   * @param requested - the path the call names: absolute, or relative to the calling Session's working directory.
   * @param exec - the call's execution.
   * @returns the absolute path.
   * @throws Error for a network path, or for a relative path in a call without a Session.
   */
  file(requested: string, exec: ToolRunContext): Promise<string>
}

/** The tool's description, which names how many images it makes at a time. */
function description(atOnce: number): string {
  return `Make images with Google's ${MODEL_NAME} and save them as .png, .jpg, or .webp files: game art such as sprites, characters, items, `
    + 'icons, portraits, backgrounds, and tiles; UI art such as buttons, panels, frames, and HUD pieces; mockups and concept art; and textures '
    + 'for 3D models. Make every image of a set in one call: put each image in items, the look they share in style, and references in images. '
    + `The tool makes ${String(atOnce)} at a time and returns one numbered picture of them all, so never send one call per image. For a single `
    + 'image, pass prompt and path. Describe the subject, art style, view, lighting, and colors. transparent makes the background transparent, '
    + 'and width and height give the saved file its exact pixel size, so icons, sprites, and UI pieces need no GIMP. For a texture, ask for a '
    + 'flat, evenly lit, top-down texture without shadows, then make it seamless with GIMP. Judge the images from the picture in the result, and '
    + 'make again only those that fall short: the same call with those items, better prompts, and replace: true.'
}

/**
 * Run a step that comes before anything is paid for. Its failure becomes an {@link ImageGenerationError} that says that
 * nothing was made, with the failure's own code or `IMAGE_REFUSED`; a cancelled call ends with its cancellation.
 */
async function beforePaying<T>(exec: ToolRunContext, step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (error) {
    exec.signal.throwIfAborted()
    const message = `${error instanceof Error ? error.message : String(error)} Nothing was made.`
    throw new ImageGenerationError(message, codeOf(error, IMAGE_ERROR.refused), { cause: error })
  }
}

/**
 * Store a call's picture for its caller.
 * @returns the stored picture, or undefined when there is none or the store refused it.
 */
async function keepPicture(surface: ImageToolSurface, exec: ToolRunContext, image: ShownImage): Promise<StoredPicture | undefined> {
  try {
    return await surface.keep(exec, image)
  } catch {
    // The files and the picture's file are saved, and the text names the picture's path for the caller to read.
    return undefined
  }
}

/**
 * The image block of a result's picture.
 * @param picture - the reference the attachment store returned, so its id is a stored attachment id.
 * @returns the block, or none without a picture.
 */
function pictureBlocks(picture: ImageValue['picture']): ImageBlock[] {
  if (picture === undefined) return []
  return [{ type: 'image', attachment: { ...picture, attachmentId: brandString<AttachmentId>(picture.attachmentId) } }]
}

/**
 * Build the image tool definitions.
 * @param host - plugin operations and limits the tool uses.
 * @param surface - how these definitions reach their callers.
 * @returns the definitions, not registered.
 */
export function imageToolDefinitions(host: ImageToolHost, surface: ImageToolSurface): ToolDefinition[] {
  const atOnce = host.limiter.max
  const secondsPerImage = Math.max(1, Math.round(SECONDS_PER_GENERATION / atOnce))
  /** When each caller's last single-image call started; callers without an Agent share one entry. */
  const lastSingle = new WeakMap<object, number>()
  const noAgent = {}
  const resolveHost: ResolveHost = {
    maxItems: host.maxItems,
    sheets: host.data.sheets,
    sheetEnlargeEdge: host.sheetEnlargeEdge,
    file: (requested, exec) => host.file(requested, exec),
  }
  return [defineTool({
    name: 'image_generate',
    description: description(atOnce),
    parameters: imageParameters(surface.texts, { maxItems: host.maxItems, secondsPerImage }),
    output: {
      schema: IMAGE_VALUE_SCHEMA,
      render: (_args, value) => [...textBlocks(renderImageValue(value)), ...pictureBlocks(value.picture)],
    },
    timeoutMs: host.batchTimeoutMs,
    isConcurrencySafe: () => true,
    presentCall: (args) => {
      const count = args.items?.length
      const title = count === undefined
        ? args.path ?? 'image'
        : `${String(count)} ${count === 1 ? 'image' : 'images'}${args.folder === undefined ? '' : ` in ${args.folder}`}`
      return { card: 'generic', kind: 'edit', title }
    },
    async execute(args, exec) {
      const clock = { started: performance.now(), at: new Date() }
      const spec = await beforePaying(exec, () => resolveCall(args, resolveHost, exec))
      let nudge = false
      if (spec.form === 'single') {
        const caller = exec.agent ?? noAgent
        const last = lastSingle.get(caller)
        nudge = last !== undefined && clock.started - last < NUDGE_WINDOW_MS
        lastSingle.set(caller, clock.started)
      }
      const sees = await surface.seesImages(exec)
      const reservations = await beforePaying(exec, () => reserveCall(spec))
      const made = await makeImages(spec, reservations, host, exec, clock, sees)
      const picture = sees && made.image !== undefined ? await keepPicture(surface, exec, made.image) : undefined
      return { ...made.value, ...nudge ? { nudge: atOnce } : {}, ...picture === undefined ? {} : { picture } }
    },
  })]
}
