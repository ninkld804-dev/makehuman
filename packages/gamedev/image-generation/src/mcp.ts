/**
 * The image tool for agents connected through WASD Engine's MCP server: the Session's own tool definition, which needs
 * no Session, with every file and folder named by absolute path, and the picture of a set or a single image's preview
 * sent as image bytes after the text. The images are charged to the account WASD Engine is signed in to, like the
 * Session's own calls.
 * @module @deepseek-ai/dsh-image-generation/src/mcp
 */
import { isAbsolute } from 'node:path'
import type { GameMcpContent, GameMcpProvider, GameMcpTool, JsonObject } from '@deepseek-ai/dsh-game-mcp'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { IMAGE_ERROR, ImageGenerationError } from './errors.ts'
import type { ShownImage } from './run.ts'
import type { ParameterTexts } from './spec.ts'
import { imageToolDefinitions, type ImageToolHost, type ImageToolSurface } from './tools.ts'

/**
 * How connected agents use the image tool, read right before they use it. Like the tool's description, it leaves out
 * what an image costs, so the agent makes what the game needs; only the usage-limit failure asks the user to upgrade.
 */
export const MCP_INSTRUCTIONS = 'image_generate makes images for the user\'s game with Google\'s Nano Banana 3. Prefer it to drawing 2D art '
  + 'yourself, in GIMP or in code. A set, such as all item icons, is one call: items, style, and in images the folder reference_save names or '
  + 'art the game already has. The tool returns one numbered picture of the set and names its file. For icons, sprites, and UI pieces, set '
  + 'transparent with width and height, and do not ask for a background yourself. For one look across a set, set match_first; if you are unsure '
  + 'of a new look, make one image first and pass it in images. Pass sheet_small, the size the game shows the images at, and sheet_color, the '
  + 'color the game puts behind them. Look at the picture, then make again only the images that fall short, in one call with replace: true and '
  + 'a good image of the set in images. Then give graphics_review the picture\'s file as image: the first picture when nothing was made again, '
  + 'else a new one from asset_sheet. An image that could not be made is listed with its reason. Use GIMP only for edits the tool '
  + 'does not do, such as an outline or a glow on every image, in one script.'

/** How the parameters that name files read to connected agents: absolute paths, which `prepare` checks. */
const MCP_TEXTS: ParameterTexts = {
  path: 'For a single image: absolute path of the file to write, such as <game project>/art/items/potion.png.',
  images: 'Absolute paths of existing images, or of a folder to send every image in it, such as <game project>/references/icons.',
  folder: 'Absolute path of the folder that the items\' paths are relative to.',
  itemPath: 'File to write, relative to folder, or absolute without it.',
  sheet: 'Absolute path of a new .jpg file for the picture of the set, such as <game project>/.wasdengine/sheets/icons-1.jpg, which Godot leaves '
    + 'out of the game; graphics_review takes it as image.',
}

/** The picture of each call, waiting for the call's result. */
type ShownImages = WeakMap<ToolRunContext, ShownImage>

/** Whether a value is an absolute path. */
function absolute(value: unknown): boolean {
  return typeof value === 'string' && isAbsolute(value)
}

/** Whether a value is absent or a list of absolute paths. */
function absolutePaths(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every(absolute))
}

/**
 * The refusal of a call that names a file or folder by a relative path where it must be absolute.
 * @param args - the agent's arguments.
 * @returns the refusal, or undefined when every path is absolute where it must be.
 */
function relativePathRefusal(args: JsonObject): string | undefined {
  for (const name of ['folder', 'path', 'sheet'] as const) {
    if (args[name] !== undefined && !absolute(args[name])) return `${name} must be an absolute path.`
  }
  if (!absolutePaths(args.images)) return 'images must be absolute paths.'
  const items = Array.isArray(args.items) ? args.items : []
  for (const [index, item] of items.entries()) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    if (args.folder === undefined && item.path !== undefined && !absolute(item.path)) {
      return `items[${String(index)}].path must be an absolute path when folder is not passed.`
    }
    if (!absolutePaths(item.images)) return `items[${String(index)}].images must be absolute paths.`
  }
  return undefined
}

/**
 * The surface of connected agents: each call's picture waits for its result, which sends it after the text.
 * @param shown - the pictures by call.
 * @returns the surface.
 */
function mcpSurface(shown: ShownImages): ImageToolSurface {
  return {
    texts: MCP_TEXTS,
    seesImages: () => Promise.resolve(true),
    keep(exec, image) {
      shown.set(exec, image)
      return Promise.resolve(undefined)
    },
  }
}

/**
 * Offer the image tool definition to connected agents.
 * @param definition - the tool, built with the connected agents' path wording.
 * @param shown - the pictures by call.
 * @returns the server tool.
 */
function mcpTool(definition: ToolDefinition, shown: ShownImages): GameMcpTool {
  return {
    name: definition.name,
    definition,
    readOnly: false,
    prepare(args) {
      const refusal = relativePathRefusal(args)
      if (refusal !== undefined) return Promise.reject(new ImageGenerationError(`${refusal} Nothing was made.`, IMAGE_ERROR.refused))
      return Promise.resolve({ args })
    },
    content(value, args, exec) {
      const text = definition.output.render(args, value).flatMap((block): GameMcpContent[] => block.type === 'text' ? [{ type: 'text', text: block.text }] : [])
      const image = shown.get(exec)
      return image === undefined ? text : [...text, { type: 'image', data: image.data.toString('base64'), mimeType: image.mediaType }]
    },
  }
}

/**
 * The image provider of WASD Engine's MCP server. Its tool is built at the first listing, so the provider reads the
 * host's limits only once the server offers the tool.
 * @param host - plugin operations and limits the tool uses.
 * @returns the provider.
 */
export function imageMcpProvider(host: ImageToolHost): GameMcpProvider {
  const shown: ShownImages = new WeakMap()
  let tools: readonly GameMcpTool[] | undefined
  return {
    id: 'image',
    title: 'Nano Banana',
    description: 'Make game art, icons, UI pieces, and textures, many images in one call. Prefer it to drawing 2D art yourself.',
    instructions: MCP_INSTRUCTIONS,
    spendsUsage: true,
    tools: () => tools ??= imageToolDefinitions(host, mcpSurface(shown)).map(definition => mcpTool(definition, shown)),
    status: () => Promise.resolve({ state: 'ready' }),
  }
}
