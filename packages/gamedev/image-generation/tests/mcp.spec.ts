/**
 * Agents connected through WASD Engine's MCP server use the image tool: the whole chain from the official MCP client
 * over HTTP, through the game MCP server and the image provider, to a fake WASD Engine API, with the image written to
 * the absolute path the agent names and charged to the account the app is signed in to.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import GameMcpServer, { SIGNED_OUT_MESSAGE, type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_INSTRUCTIONS } from '../src/mcp.ts'
import { compose, TOKEN, type Composition } from './composition.ts'
import { solidImage } from './fixtures.ts'

const TIMEOUT = 60_000

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/** The composition with the game MCP server and an official MCP client connected to it. */
async function connected() {
  const current = composition = await compose()
  const { ctx, work } = current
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
  return { ...current, client }
}

type CallResult = Awaited<ReturnType<Client['callTool']>>

function text(result: CallResult): string {
  return (result.content as Array<{ type: string; text?: string }>).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** The image blocks of a result, decoded. */
async function images(result: CallResult): Promise<Array<{ mimeType: string; format: string | undefined; width: number; height: number }>> {
  const blocks = (result.content as Array<{ type: string; data?: string; mimeType?: string }>).filter(block => block.type === 'image')
  return await Promise.all(blocks.map(async (block) => {
    const meta = await sharp(Buffer.from(block.data ?? '', 'base64')).metadata()
    return { mimeType: block.mimeType ?? '', format: meta.format, width: meta.width, height: meta.height }
  }))
}

describe('the image tool over WASD Engine\'s MCP server', () => {
  it('lists image_generate with its files named by absolute path, and the plugin\'s line and guide, which prefer it to drawing 2D art', async () => {
    const { client } = await connected()
    expect(client.getInstructions()).not.toContain(MCP_INSTRUCTIONS)
    expect(client.getInstructions()).toContain('\n- image: Make game art, icons, UI pieces, and textures, many images in one call. '
      + 'Prefer it to drawing 2D art yourself.\n')
    expect(MCP_INSTRUCTIONS).toContain('Prefer it to drawing 2D art yourself, in GIMP or in code. A set, such as all item icons, is one call')
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('image_'))
    expect(tools.map(tool => [tool.name, tool.annotations?.readOnlyHint ?? false])).toEqual([['image_generate', false]])
    const [tool] = tools
    expect(tool?.inputSchema.required ?? []).toEqual([])
    const properties = tool?.inputSchema.properties ?? {}
    expect(JSON.stringify(properties.path)).toContain('For a single image: absolute path of the file to write')
    expect(JSON.stringify(properties.images)).toContain('Absolute paths of existing images, or of a folder')
    expect(JSON.stringify(properties.folder)).toContain('Absolute path of the folder that the items\' paths are relative to.')
    expect(JSON.stringify(properties.sheet)).toContain('Absolute path of a new .jpg file for the picture of the set')
    expect(JSON.stringify(properties.items)).toContain('File to write, relative to folder, or absolute without it.')
    expect(JSON.stringify(properties.items)).toContain('made in about 6 seconds an image')
    const plugin = text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'image' } }))
    expect(plugin).toContain('- Nano Banana (image_*, ready, 1 tools)')
    expect(plugin).toContain(`Nano Banana guide (where it names one of the tools below without the image_ prefix, add the prefix):\n\n${MCP_INSTRUCTIONS}\n\n`)
  }, TIMEOUT)

  it('saves an image at the absolute path with the app\'s account, sending the images it names', async () => {
    const { client, api, work } = await connected()
    const reference = join(work, 'game', 'art', 'hero.png')
    await mkdir(join(work, 'game', 'art'), { recursive: true })
    await writeFile(reference, await solidImage(512, 768))
    const path = join(work, 'game', 'art', 'hero_running.png')
    const made = await client.callTool({
      name: 'call_game_tool',
      arguments: { name: 'image_generate', arguments: { prompt: 'The same hero, running', path, images: [reference] } },
    })
    expect(made.isError).toBeFalsy()
    expect(text(made)).toBe(`Saved a 1024×1024 image (Nano Banana 3, 1K, 2:3) to ${path} (${Math.max(1, Math.round(api.image.data.byteLength / 1024))} KB). Made from 1 image.`)
    expect(await images(made)).toEqual([{ mimeType: 'image/jpeg', format: 'jpeg', width: 1024, height: 1024 }])
    expect(await readFile(path)).toEqual(api.image.data)
    expect(api.requests.map(request => [request.path, request.token, request.body.aspect_ratio])).toEqual([['/v1/images/generate', TOKEN, '2:3']])
  }, TIMEOUT)

  it('makes a set in the folder it names and returns the text and the numbered picture', async () => {
    const { client, api, work } = await connected()
    const folder = join(work, 'game', 'icons')
    await mkdir(join(work, 'game'), { recursive: true })
    await writeFile(join(work, 'game', 'project.godot'), '')
    const made = await client.callTool({
      name: 'call_game_tool',
      arguments: { name: 'image_generate', arguments: { folder, items: [{ path: 'coin.png', prompt: 'a coin' }, { path: 'gem.png', prompt: 'a gem' }] } },
    })
    expect(made.isError).toBeFalsy()
    const sheet = join(work, 'game', '.wasdengine', 'sheets', 'icons-1.jpg')
    const [picture] = await images(made)
    expect(picture).toMatchObject({ mimeType: 'image/jpeg', format: 'jpeg' })
    expect(text(made).split('\n').slice(1)).toEqual([
      `In ${folder}: 1 coin.png, 2 gem.png`,
      `Picture: ${sheet} (${String(picture?.width)}×${String(picture?.height)}), numbered as above.`,
    ])
    expect(await readFile(join(folder, 'gem.png'))).toEqual(api.image.data)
    expect(api.requests).toHaveLength(2)
  }, TIMEOUT)

  it('refuses relative paths, and every call while WASD Engine is signed out', async () => {
    const { client, api, account, work } = await connected()
    const relative = await client.callTool({ name: 'image_generate', arguments: { prompt: 'a coin', path: 'coin.png' } })
    expect(relative.isError).toBe(true)
    expect(text(relative)).toContain('path must be an absolute path. Nothing was made.')
    const relativeImages = await client.callTool({ name: 'image_generate', arguments: { prompt: 'a coin', path: join(work, 'coin.png'), images: ['hero.png'] } })
    expect(relativeImages.isError).toBe(true)
    expect(text(relativeImages)).toContain('images must be absolute paths. Nothing was made.')
    const relativeItem = await client.callTool({ name: 'image_generate', arguments: { items: [{ path: 'coin.png', prompt: 'a coin' }] } })
    expect(relativeItem.isError).toBe(true)
    expect(text(relativeItem)).toContain('items[0].path must be an absolute path when folder is not passed. Nothing was made.')
    const relativeFolder = await client.callTool({ name: 'image_generate', arguments: { folder: 'icons', items: [{ path: 'coin.png', prompt: 'a coin' }] } })
    expect(text(relativeFolder)).toContain('folder must be an absolute path. Nothing was made.')
    account.signedIn = false
    const signedOut = await client.callTool({ name: 'image_generate', arguments: { prompt: 'a coin', path: join(work, 'coin.png') } })
    expect(signedOut.isError).toBe(true)
    expect(text(signedOut)).toContain(SIGNED_OUT_MESSAGE)
    expect(api.requests).toEqual([])
  }, TIMEOUT)
})
