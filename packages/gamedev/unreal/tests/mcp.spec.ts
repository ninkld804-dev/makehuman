/**
 * Agents connected through WASD Engine's MCP server run the Session's own Unreal tools for a Session of their own: the
 * chain from the official MCP client over HTTP, through the game MCP server and the Unreal provider, to a stand-in
 * Unreal Engine.
 */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import GameMcpServer, { type GameMcpProvider, type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it, vi } from 'vitest'
import type { UnrealStatus } from '../src/installation.ts'
import { unrealMcpProvider } from '../src/mcp.ts'
import { unrealInstructions } from '../src/prompt.ts'
import { liveAgent } from './composition.ts'
import { fakePlatform } from './fake-unreal.ts'
import { going, writeFiles } from './scratch.ts'
import { studio, type Studio } from './studio.ts'

const TIMEOUT = 60_000

interface Connected extends Studio {
  readonly client: Client
  /** The Sessions that calls created, by their Workspaces' folders. */
  readonly sessions: () => ReadonlyMap<string, readonly SessionId[]>
  /** The Sessions that the window was asked to show. */
  readonly revealed: readonly SessionId[]
  /** Call a tool as the connected agent. */
  readonly ask: (name: string, args?: Record<string, unknown>) => Promise<Answer>
}

/** What a connected agent reads of a call. */
interface Answer {
  readonly text: string
  readonly images: readonly string[]
  readonly failed: boolean
}

/** The composition with the game MCP server, a Workspace registry, and a Session controller that creates live Agents. */
async function connected(...options: Parameters<typeof studio>): Promise<Connected> {
  const made = await studio(...options)
  const { ctx, folder } = made
  const workspaces: { id: string; path: string; sessionIds: SessionId[] }[] = []
  ctx.provide('workspaceRegistry', {
    list: () => workspaces,
    create: async (path: string) => {
      const workspace = { id: `w${workspaces.length + 1}`, path, sessionIds: [] }
      workspaces.push(workspace)
      return workspace
    },
    archivedSessionIds: [],
  } as never)
  let created = 0
  ctx.provide('sessionController', {
    create: async ({ workspaceId }: { workspaceId: string }) => {
      const sessionId = brandString<SessionId>(`agent-session-${++created}`)
      workspaces.find(workspace => workspace.id === workspaceId)!.sessionIds.push(sessionId)
      await liveAgent(ctx, true, sessionId)
      return { sessionId }
    },
    resolveAgent: (id: SessionId) => {
      const agent = ctx.agents.get(id)
      return Promise.resolve(agent === undefined ? undefined : { agent })
    },
    rename: async ({ title }: { title: string }) => ({ title, seq: 1 }),
  } as never)
  // The system's temporary folder holds the spec's projects, which the server registers.
  await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(folder, 'game-mcp'), port: 0, temporaryFolders: [] }))
  const server = ctx.get('gameMcp') as GameMcpServer
  const views: GameMcpView[] = []
  const stop = new AbortController()
  void (async () => { for await (const view of server.watch(stop.signal)) views.push(view) })()
  ctx.effect(() => () => { stop.abort() })
  await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
  const token = (await readFile(join(folder, 'game-mcp', 'token'), 'utf8')).trim()
  const client = new Client({ name: 'claude-code', version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(views.at(-1)!.url as string), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  const revealed: SessionId[] = []
  ctx.on('game-mcp/reveal', (sessionId) => { revealed.push(sessionId) })
  return {
    ...made,
    client,
    sessions: () => new Map(workspaces.map(({ path, sessionIds }) => [path, sessionIds])),
    revealed,
    ask: async (name, args = {}) => {
      const { content, isError } = await client.callTool({ name, arguments: args })
      const blocks = content as { type: string; text?: string; data?: string; mimeType?: string }[]
      return {
        text: blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'),
        images: blocks.flatMap(block => block.type === 'image' ? [`${block.mimeType}, ${Buffer.from(block.data!, 'base64').byteLength} bytes`] : []),
        failed: isError === true,
      }
    },
  }
}

describe('the Unreal tools over WASD Engine\'s MCP server', () => {
  it('lists them with an absolute project and a Session name, and gives their guide', async () => {
    const { client, ask } = await connected()
    expect(client.getInstructions()).toContain('\n- unreal: Make, edit, run, and play Unreal Engine 5.9 games.\n')
    const tools = (await client.listTools()).tools.filter(({ name }) => name.startsWith('unreal_'))
    const summary = tools.map(tool => [tool.name, tool.inputSchema.required ?? [], tool.annotations?.readOnlyHint ?? false])
    expect(summary).toEqual([
      ['unreal_project', ['project', 'name', 'template'], false], ['unreal_run', [], false], ['unreal_play', ['steps'], false], ['unreal_logs', [], true],
      ['unreal_stop', [], false], ['unreal_tools', [], true], ['unreal_edit', ['calls'], false], ['unreal_python', ['code'], false], ['unreal_package', [], false],
    ])
    for (const { name, inputSchema } of tools) {
      expect(JSON.stringify(inputSchema.properties?.project)).toContain(name === 'unreal_project' ? 'Absolute path of an existing folder for the project' : 'Default: the project of your previous Unreal call.')
      expect(JSON.stringify(inputSchema.properties?.session)).toContain('each name runs its own game')
    }
    const { text } = await ask('search_game_tools', { plugin: 'unreal' })
    expect(text).toContain(unrealInstructions('5.9'))
    expect(text).toContain('unreal_*, ready, 9 tools')
  }, TIMEOUT)

  it('says how a new game starts with Unreal Engine', async () => {
    const { client, ask, folder, ctx } = await connected()
    const path = join(folder, 'Race')
    ctx.provide('gameProjectController', {
      create: async () => {
        await mkdir(path)
        return { workspace: { title: 'Race', path }, git: true }
      },
    } as never)
    expect(client.getInstructions()).toContain('create the project with create_game_project unless you have its folder, call unreal_project, and write a plan file: ')
    const created = await ask('create_game_project', { name: 'Race', location: folder })
    expect(created.failed, created.text).toBe(false)
    expect(created.text).toContain('Make the game in this folder, and fill it with unreal_project, whose templates bring a level, a character, and input that work at once, ')
    // The project then goes where the server made its folder.
    expect((await ask('unreal_project', { project: path, name: 'Race', template: 'blank' })).text).toContain(`Created ${join(path, 'Race.uproject')}.`)
  }, TIMEOUT)

  it('makes a project and plays its game in the window, for the project of the agent\'s previous call', async () => {
    const { ask, folder, sessions, revealed, ctx } = await connected()
    const race = join(folder, 'race')
    await mkdir(race)
    expect((await ask('unreal_project', { project: race, name: 'Race', template: 'third_person' })).text).toContain(`Created ${race}/Race.uproject.`)
    expect(revealed).toEqual([])
    const run = await ask('unreal_run', { shot: true })
    expect(run).toEqual({ text: 'Race runs in Unreal Engine 5.9.0, map /Game/Map, at 1280x720, muted.', images: [expect.stringMatching(/^image\/jpeg, \d+ bytes$/u)], failed: false })
    const play = await ask('unreal_play', { steps: [{ shot: true }, { shot: true }] })
    expect(play.images).toHaveLength(1)
    const [session] = sessions().get(race)!
    expect(revealed).toEqual([session, session])
    expect(ctx.godot.session(ctx.agents.get(session!)!).run?.runtimeKind).toBe('unreal')
    expect((await ask('unreal_stop')).text).toBe('Stopped the game.')
    // Without pictures a result has text alone.
    expect((await ask('unreal_logs')).images).toEqual([])
  }, TIMEOUT)

  it('runs a game for each session name, and remembers each one\'s project', async () => {
    const { ask, folder, sessions } = await connected()
    const [one, two] = [join(folder, 'one'), join(folder, 'two')]
    await writeFiles(folder, { 'one/One.uproject': '{}', 'two/inner/Two.uproject': '{}' })
    expect((await ask('unreal_run', { project: one, session: 'Builder' })).text).toContain('One runs')
    expect((await ask('unreal_run', { project: two, session: 'Tester' })).text).toContain('Two runs')
    expect((await ask('unreal_play', { session: 'builder ', steps: [{ python: '1' }] })).text).toBe('1. Step: done\n\nNo new errors or warnings.')
    // A name of its own starts with the agent's most recent project.
    expect((await ask('unreal_run', { session: 'third' })).text).toContain('One runs')
    expect([...sessions()].map(([path, ids]) => [path, ids.length])).toEqual([[one, 2], [join(two, 'inner'), 1]])
  }, TIMEOUT)

  it('refuses a project that is missing, relative, or on another computer', async () => {
    const { ask, work } = await connected()
    const refused = async (name: string, args: Record<string, unknown>): Promise<string> => {
      const { text, failed } = await ask(name, args)
      expect(failed).toBe(true)
      return text
    }
    expect(await refused('unreal_run', {})).toContain('Pass project: the absolute path of the folder that holds the .uproject file.')
    expect(await refused('unreal_project', { name: 'Race', template: 'blank' })).toContain('project')
    expect(await refused('unreal_run', { project: 'race' })).toContain('project must be an absolute path on this computer, not "race".')
    for (const path of ['//server/share', '\\\\server\\share', '/\\server']) expect(await refused('unreal_run', { project: path })).toContain('on this computer')
    expect(await refused('unreal_run', { project: work })).toContain(`No .uproject file in ${work}`)
    expect(await refused('unreal_run', { project: 5 })).toContain('project')
  }, TIMEOUT)
})

describe('how ready the tools are', () => {
  /** The provider that the plugin gives the server. */
  async function provider(...options: Parameters<typeof studio>): Promise<{ readonly provider: GameMcpProvider; readonly made: Studio }> {
    const made = await studio(...options)
    const providers: GameMcpProvider[] = []
    made.ctx.provide('gameMcp', { provide: (given: GameMcpProvider) => { providers.push(given); return () => {} } } as never)
    await vi.waitFor(() => { expect(providers).toHaveLength(1) })
    return { provider: providers[0]!, made }
  }

  it('is what the installation says', async () => {
    const { provider: given } = await provider({ xcode: '' })
    expect(await given.status(going)).toEqual({ state: 'unavailable', message: 'Unreal Engine needs Xcode, which the user installs from the App Store and opens once.' })
  })

  const engine = { platform: fakePlatform('mac', '/'), root: '/UE_5.9', version: '5.9.0', build: '1' }
  it.each<[UnrealStatus, object]>([
    [{ state: 'ready', engine, plugin: '/p' }, { state: 'ready' }],
    // A call compiles the plugin or waits for it.
    [{ state: 'uncompiled', engine }, { state: 'ready' }],
    [{ state: 'installing', phase: 'preparing' }, { state: 'ready' }],
    [{ state: 'installing', phase: 'external' }, { state: 'starting', message: 'The Epic Games Launcher is still installing Unreal Engine 5.9; try again once it has finished.' }],
    [{ state: 'missing', needs: 'engine' }, { state: 'unavailable', message: expect.stringContaining('Unreal Engine 5.9 is not installed.') as string }],
    [{ state: 'downloadable' }, { state: 'starting', message: 'WASD Engine is about to download Unreal Engine; try again in a few minutes.' }],
    [{ state: 'installing', phase: 'downloading', receivedBytes: 1, totalBytes: 2 }, { state: 'starting', message: 'WASD Engine is still downloading Unreal Engine; try again in a few minutes.' }],
    [{ state: 'missing', needs: 'agreement' }, { state: 'unavailable', message: expect.stringContaining('Only the user can accept it.') as string }],
    [{ state: 'failed', message: 'broken' }, { state: 'unavailable', message: 'broken' }],
    [{ state: 'unsupported' }, { state: 'unavailable', message: 'WASD Engine runs Unreal Engine on Macs with Apple silicon and on Windows PCs with an Intel or AMD processor.' }],
  ])('puts %o as %o', async (status, expected) => {
    expect(await unrealMcpProvider({} as never, () => Promise.resolve(status), '5.9').status(going)).toEqual(expected)
  })

  it('checks the types of the arguments that it adds itself', async () => {
    const { provider: given } = await provider()
    const tool = given.tools().find(({ name }) => name === 'unreal_run')!
    await expect(tool.prepare!({ project: 5 }, {} as never)).rejects.toThrow('project must be a string.')
    await expect(tool.prepare!({ session: [] }, {} as never)).rejects.toThrow('session must be a string.')
  })
})
