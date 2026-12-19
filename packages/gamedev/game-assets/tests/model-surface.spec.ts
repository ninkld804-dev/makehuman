/**
 * Model-visible text of the asset tools: the declarations that a Session's model and connected agents see, the guide
 * and the status of the MCP provider, and the sizes that the package README gives for them.
 */
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { Config } from '../src/index.ts'
import { assetMcpProvider, MCP_INSTRUCTIONS, NO_WINDOW_STATUS } from '../src/mcp.ts'
import { MODEL_COST_LIMITS, ModelCosts } from '../src/model-cost.ts'
import { assetToolDefinitions, type AssetToolHost, type AssetToolSurface } from '../src/tools.ts'

/** The host of the default Config, as the plugin builds it; the declarations make no call. */
const config = Config({})
const host: AssetToolHost = {
  scanLimits: { maxFolders: config.maxFolders, maxAssets: config.maxAssets },
  renderTimeoutMs: config.renderTimeoutMs,
  defaultImageEdge: config.imageEdge,
  maxImageEdge: config.maxImageEdge,
  maxImagePixels: config.maxImagePixels,
  maxPreviewBytes: config.maxPreviewBytes,
  maxSheetImages: config.maxSheetImages,
  sheetEnlargeEdge: config.sheetEnlargeEdge,
  modelCosts: new ModelCosts(MODEL_COST_LIMITS),
  project: () => Promise.reject(new Error('The declarations make no call.')),
  windowConnected: () => true,
  render: () => Promise.reject(new Error('The declarations make no call.')),
  revealTarget: agent => agent,
  reveal: () => {},
}
const surface: AssetToolSurface = { seesImages: () => Promise.resolve(true), keep: () => Promise.resolve([]) }

/** The declarations a Session's model sees. */
const session = assetToolDefinitions(host, surface).map(tool => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters,
}))

/** The declarations connected agents see, with `project`. */
const connected = assetMcpProvider(host).tools().map(tool => ({
  name: tool.name,
  description: tool.description ?? tool.definition.description,
  inputSchema: tool.inputSchema ?? tool.definition.parameters,
}))

/**
 * A count as the README rounds it: to two significant digits, with thousands separated by commas.
 * @param count - the count.
 * @returns the text, such as `6,200`.
 */
function about(count: number): string {
  return Number(count.toPrecision(2)).toLocaleString('en-US')
}

it('pins asset_sheet\'s description and parameters word for word', () => {
  const sheet = session.find(tool => tool.name === 'asset_sheet')
  expect(sheet?.description).toBe('Draw many of the game project\'s images on one numbered picture, save it, and return it: look at a set of icons, sprites, or textures at once, and pass the saved file to graphics_review as image. '
    + 'It needs no WASD Engine window. For a 3D model, or one image\'s details, use asset_view.')
  const { properties, required } = sheet?.parameters as { properties: Record<string, { description?: string }>; required: string[] }
  expect(required).toEqual(['paths'])
  expect(Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, schema.description]))).toEqual({
    paths: 'Images or folders, relative to the project folder, at most 64 images. A folder adds the .png, .jpg, .jpeg, .webp, and .gif files in it and below it, in name order.',
    sheet: 'New .jpg file to write, relative to the project folder. Default: a new file in .wasdengine/sheets/, which Godot leaves out of the game.',
    small: 'Also draw each image at this many pixels, from 16 to 128: the size the game shows it at. Default: none.',
    color: 'Color behind the images, as #rrggbb, such as the game\'s panel color. Default: a gray checkerboard.',
  })
})

it('pins the guide and the status without a window word for word', () => {
  expect(MCP_INSTRUCTIONS).toBe('The asset tools list a game project\'s 2D art and 3D models and look at them. '
    + 'Pass the game project\'s folder as project, an absolute path, and asset paths relative to it. '
    + 'asset_search lists the images and models with how many each folder holds. '
    + 'asset_sheet draws many images or whole folders on one numbered picture and saves it: use it to look at a set at once, and to give graphics_review a set you made or changed. It needs no window. '
    + 'asset_view draws one asset and lists the details needed to edit it: '
    + 'a model\'s size, triangles, materials and textures, bones, animation clips, and morph targets, drawn from any side, in its materials, as clay, or as wireframe, with its skeleton and frames across a clip; '
    + 'an image\'s pixel size, transparency, colors, and the 2D animations it plays or takes part in, with their frames. '
    + 'The open WASD Engine window draws asset_view\'s pictures. Set show to open the asset in the user\'s Assets panel when you want them to see it.')
  expect(NO_WINDOW_STATUS).toBe('No WASD Engine window is open, so asset_view fails until the user opens one; asset_search and asset_sheet work without it.')
})

it('pins the declarations of the three tools for a Session and for connected agents', () => {
  expect(session.map(tool => tool.name)).toEqual(['asset_search', 'asset_sheet', 'asset_view'])
  expect(connected.map(tool => tool.name)).toEqual(['asset_search', 'asset_sheet', 'asset_view'])
  expect(session).toMatchSnapshot('session declarations')
  expect(connected).toMatchSnapshot('connected declarations')
})

it('measures the declarations and the guide as the README gives them', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const length = (declarations: readonly object[]): number =>
    declarations.reduce((sum, declaration) => sum + JSON.stringify(declaration).length, 0)
  const sheet = session.filter(tool => tool.name === 'asset_sheet')
  expect(readme).toContain(`The three declarations come to about ${about(length(session))} characters of JSON, \`asset_sheet\`'s about ${about(length(sheet))} of them, `
    + `and about ${about(length(connected))} with the \`project\` parameter that connected agents see;`)
  expect(readme).toContain(`and its guide, about ${about(MCP_INSTRUCTIONS.length)}, comes in the result of \`search_game_tools\``)
})
