/**
 * Model-visible text of the image tool: `image_generate` as a Session's model and connected agents see it, the guide of
 * the MCP provider, and the sizes that the package README gives for them.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import GameMcpServer, { type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MCP_INSTRUCTIONS } from '../src/mcp.ts'
import { compose, type Composition } from './composition.ts'

const TIMEOUT = 60_000

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/**
 * `image_generate` as the plugin registers it for every Session, and as the game MCP server lists it for a connected
 * agent, with the default Config.
 * @returns both declarations.
 */
async function declarations() {
  const current = composition = await compose()
  const { ctx, work } = current
  const definition = ctx.tools.get('image_generate')
  if (definition === undefined) throw new Error('image_generate is not registered')
  const session = { name: definition.name, description: definition.description, parameters: definition.parameters }
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(work, '.game-mcp'), port: 0 }))
  const server = ctx.get('gameMcp') as GameMcpServer
  const views: GameMcpView[] = []
  const stop = new AbortController()
  void (async () => {
    for await (const view of server.watch(stop.signal)) views.push(view)
  })()
  ctx.effect(() => () => { stop.abort() })
  await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
  const token = (await readFile(join(work, '.game-mcp', 'token'), 'utf8')).trim()
  const client = new Client({ name: 'claude-code', version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(views.at(-1)?.url as string), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  const listed = (await client.listTools()).tools.find(tool => tool.name === 'image_generate')
  const connected = { name: listed?.name, description: listed?.description, inputSchema: listed?.inputSchema }
  return { session, connected }
}

/**
 * A count as the README rounds it: to two significant digits, with thousands separated by commas.
 * @param count - the count.
 * @returns the text, such as `5,400`.
 */
function about(count: number): string {
  return Number(count.toPrecision(2)).toLocaleString('en-US')
}

it('pins the guide word for word', () => {
  expect(MCP_INSTRUCTIONS).toBe('image_generate makes images for the user\'s game with Google\'s Nano Banana 3. Prefer it to drawing 2D art '
    + 'yourself, in GIMP or in code. A set, such as all item icons, is one call: items, style, and in images the folder reference_save names or '
    + 'art the game already has. The tool returns one numbered picture of the set and names its file. For icons, sprites, and UI pieces, set '
    + 'transparent with width and height, and do not ask for a background yourself. For one look across a set, set match_first; if you are unsure '
    + 'of a new look, make one image first and pass it in images. Pass sheet_small, the size the game shows the images at, and sheet_color, the '
    + 'color the game puts behind them. Look at the picture, then make again only the images that fall short, in one call with replace: true and '
    + 'a good image of the set in images. Then give graphics_review the picture\'s file as image: the first picture when nothing was made again, '
    + 'else a new one from asset_sheet. An image that could not be made is listed with its reason. Use GIMP only for edits the tool '
    + 'does not do, such as an outline or a glow on every image, in one script.')
})

it('pins image_generate\'s description and parameters for a Session and for connected agents', async () => {
  const { session, connected } = await declarations()
  expect(session.description).toBe('Make images with Google\'s Nano Banana 3 and save them as .png, .jpg, or .webp files: game art such as sprites, characters, items, '
    + 'icons, portraits, backgrounds, and tiles; UI art such as buttons, panels, frames, and HUD pieces; mockups and concept art; and textures '
    + 'for 3D models. Make every image of a set in one call: put each image in items, the look they share in style, and references in images. '
    + 'The tool makes 4 at a time and returns one numbered picture of them all, so never send one call per image. For a single '
    + 'image, pass prompt and path. Describe the subject, art style, view, lighting, and colors. transparent makes the background transparent, '
    + 'and width and height give the saved file its exact pixel size, so icons, sprites, and UI pieces need no GIMP. For a texture, ask for a '
    + 'flat, evenly lit, top-down texture without shadows, then make it seamless with GIMP. Judge the images from the picture in the result, and '
    + 'make again only those that fall short: the same call with those items, better prompts, and replace: true.')
  expect(connected.description).toBe(session.description)
  expect(session).toMatchSnapshot('session declaration')
  expect(connected).toMatchSnapshot('connected declaration')
}, TIMEOUT)

it('measures the declaration and the guide as the README gives them', async () => {
  const { session } = await declarations()
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  expect(readme).toContain(`The Session's declaration comes to about ${about(JSON.stringify(session).length)} characters of JSON: `
    + `a ${session.description.length.toLocaleString('en-US')}-character description and about ${about(JSON.stringify(session.parameters).length)} characters of parameters.`)
  expect(readme).toContain(`and its guide, about ${about(MCP_INSTRUCTIONS.length)}, comes in the result of \`search_game_tools\``)
}, TIMEOUT)
