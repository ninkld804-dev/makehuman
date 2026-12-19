/**
 * The server with real services: it listens on loopback with a token, serves the providers' tools to the official
 * MCP client over Streamable HTTP, streams its view to the window, and withdraws a provider's tools with it. It waits
 * for its port while another program or another WASD Engine holds it, and keeps the agents that called with its token.
 */
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { GameProjectController } from '@deepseek-ai/dsh-api-workspace-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AccountView, DeepSeekAccount } from '@deepseek-ai/dsh-deepseek-account'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport, type Progress } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import GameMcpServer, {
  SIGNED_OUT_MESSAGE, type Config, type GameMcpProjectCreated, type GameMcpProvider, type GameMcpToolResult, type GameMcpView,
} from '../src/index.ts'
import { tokenProof } from '../src/token.ts'
import { MAIN_ENGINE } from './engines.ts'

const TIMEOUT = 30_000

const echo = defineTool({
  name: 'echo',
  description: 'Echo the text back.',
  parameters: { text: { type: 'string', required: true } },
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { echoed: { type: 'string', required: true } } },
    render: (_args, value) => [{ type: 'text', text: `echo: ${value.echoed}` }],
  },
  execute: async args => ({ echoed: args.text }),
})

const alpha: GameMcpProvider = {
  id: 'alpha',
  title: 'Alpha',
  description: 'Echoes text.',
  instructions: 'Call alpha_echo to check the connection.',
  tools: () => [
    { name: 'alpha_echo', definition: echo, readOnly: true },
    {
      name: 'alpha_show',
      definition: echo,
      prepare: async (args, call) => {
        call.reveal(brandString<SessionId>(`session-of-${call.client.id}`))
        return { args }
      },
    },
  ],
  status: () => Promise.resolve({ state: 'ready' }),
}

let root: string
let ctx: Context

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-server-'))
  ctx = new Context()
  await ctx.plugin(TypertRegistry)
})

afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
})

/** A started server, its settled view, every view it sent, and the controller that ends its watch. */
interface Started {
  server: GameMcpServer
  view: GameMcpView
  views: GameMcpView[]
  stop: AbortController
  fiber: ReturnType<Context['plugin']>
}

/** Start the server, in the test's Host or another one, and wait until its view settles in a state other than `starting`. */
async function start(config: Partial<Config> = {}, host: Context = ctx): Promise<Started> {
  const fiber = host.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(root, 'data'), port: 0, ...config }))
  await fiber
  const server = host.get('gameMcp') as GameMcpServer
  const stop = new AbortController()
  const views: GameMcpView[] = []
  void (async () => {
    for await (const view of server.watch(stop.signal)) views.push(view)
  })()
  host.effect(() => () => { stop.abort() })
  await vi.waitFor(() => { expect(views.at(-1)?.state ?? 'starting').not.toBe('starting') }, { timeout: TIMEOUT })
  return { server, view: views.at(-1) as GameMcpView, views, stop, fiber }
}

/** A second Host, as another WASD Engine on the computer runs, which the test stops. */
async function otherHost(): Promise<Context> {
  const other = new Context()
  onTestFinished(() => other.fiber.dispose())
  await other.plugin(TypertRegistry)
  return other
}

/** A loopback server of another program, which answers every request with `answer`, until the test ends. */
async function otherProgram(answer: string, asked: string[]): Promise<{ server: Server; port: number }> {
  const server: Server = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.end(answer)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  return { server, port: (server.address() as AddressInfo).port }
}

async function connect(url: string, token: string, name = 'claude-code'): Promise<Client> {
  const client = new Client({ name, version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  return client
}

function text(result: Awaited<ReturnType<Client['callTool']>>): string {
  return (result.content as Array<{ type: string; text?: string }>).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** Send one raw request; fetch cannot set a foreign Host header. */
function raw(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    sent.on('error', reject)
    sent.end('{}')
  })
}

/** Send one raw GET and read its answer. */
function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest(url, { method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      response.on('end', () => { resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }) })
      response.on('error', reject)
    })
    sent.on('error', reject)
    sent.end()
  })
}

/** The status of a POST that declares a body of `length` bytes and sends none of it, so only its headers can answer it. */
function headersOnly(url: string, headers: Record<string, string>, length: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let answered = false
    const sent = httpRequest(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(length), ...headers } }, (response) => {
      answered = true
      response.resume()
      resolve(response.statusCode ?? 0)
      sent.destroy()
    })
    sent.on('error', (error) => { if (!answered) reject(error) })
    sent.flushHeaders()
  })
}

describe('GameMcpServer', () => {
  it('serves the providers\' tools to an MCP client that has the token', async () => {
    const { server, view } = await start()
    ctx.effect(() => server.provide(alpha))
    expect(view).toMatchObject({ state: 'listening', clients: [] })
    const url = view.url as string
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u)
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    expect(view.prompt).toContain(`URL: ${url}`)
    expect(view.prompt).toContain(`Bearer ${token}`)

    const client = await connect(url, token)
    expect(client.getServerVersion()).toMatchObject({ name: 'wasd-engine', title: 'WASD Engine' })
    const instructions = client.getInstructions() ?? ''
    expect(instructions.startsWith('WASD Engine is the game development app open on this computer, and this server gives you its game tools, ')).toBe(true)
    // The instructions are the overview alone and say where they end; the plugin's guide comes from a search of the plugin.
    expect(instructions.endsWith('and reply in at most 10 lines.\n\nWhat each plugin adds, by the id that starts its tools\' names:\n'
      + '- alpha: Echoes text.\n\nThese are the whole instructions.')).toBe(true)
    expect(instructions).not.toContain('Call alpha_echo to check the connection.')
    expect(text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'alpha' } })))
      .toContain('Alpha guide (where it names one of the tools below without the alpha_ prefix, add the prefix):\n\nCall alpha_echo to check the connection.')
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(['search_game_tools', 'call_game_tool', 'create_game_project', 'alpha_echo', 'alpha_show'])
    expect(tools[3]).toMatchObject({ annotations: { readOnlyHint: true }, inputSchema: { type: 'object', required: ['text'] } })

    expect(text(await client.callTool({ name: 'alpha_echo', arguments: { text: 'hi' } }))).toBe('echo: hi')
    expect(text(await client.callTool({ name: 'call_game_tool', arguments: { name: 'alpha_echo', arguments: { text: 'by name' } } }))).toBe('echo: by name')
    expect(text(await client.callTool({ name: 'search_game_tools', arguments: { query: 'echo' } }))).toContain('alpha_echo (Alpha): Echo the text back.')
    // A search without a query or a plugin returns the instructions again, then the tools' names.
    expect(text(await client.callTool({ name: 'call_game_tool', arguments: { name: 'search_game_tools', arguments: {} } })))
      .toBe(`${instructions}\n\nTools, by plugin, with whether the plugin is ready:\n- alpha (ready): alpha_echo, alpha_show\n\n`
        + 'Set plugin to read a plugin\'s guide and what each of its tools does, or search with a query to see tools\' parameters.')
    const unknown = await client.callTool({ name: 'call_game_tool', arguments: { name: 'nope' } })
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toContain('no game tool named "nope"')
    expect((await client.callTool({ name: 'call_game_tool', arguments: {} })).isError).toBe(true)
    expect((await client.callTool({ name: 'call_game_tool', arguments: { name: 'alpha_echo', arguments: 'x' } })).isError).toBe(true)
  }, TIMEOUT)

  it('answers an agent that connects while the plugins load once the composition has loaded them, so the instructions name every provider', async () => {
    const loaded = Promise.withResolvers<undefined>()
    ctx.provide('loader', { await: () => loaded.promise })
    const { server, view, views } = await start()
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const connecting = connect(view.url as string, token)
    // The server has the agent's first request before the plugin that offers Alpha loads.
    await vi.waitFor(() => { expect(views.at(-1)?.clients).toMatchObject([{ id: 'claude-code' }]) }, { timeout: TIMEOUT })
    ctx.effect(() => server.provide(alpha))
    loaded.resolve(undefined)
    const client = await connecting
    expect(client.getInstructions()).toContain('\n- alpha: Echoes text.\n')
    expect((await client.listTools()).tools.map(tool => tool.name)).toContain('alpha_echo')
  }, TIMEOUT)

  it('stops waiting for the composition after readyTimeoutMs, once, and says so', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    // A plugin that never finishes loading keeps the Loader from settling.
    ctx.provide('loader', { await: () => new Promise<void>(() => {}) })
    const { server, view } = await start({ readyTimeoutMs: 200 })
    ctx.effect(() => server.provide(alpha))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const started = performance.now()
    const first = await connect(view.url as string, token)
    expect(performance.now() - started).toBeGreaterThanOrEqual(150)
    expect(first.getInstructions()).toContain('\n- alpha: Echoes text.\n')
    const second = await connect(view.url as string, token, 'codex-mcp-client')
    expect(text(await second.callTool({ name: 'alpha_echo', arguments: { text: 'hi' } }))).toBe('echo: hi')
    const timedOut = warn.mock.calls.filter(([message]) => typeof message === 'string' && message.includes('did not finish loading'))
    expect(timedOut).toEqual([['game-mcp: the plugins did not finish loading within 200 ms, so agents that connect now get the '
      + 'instructions of the providers registered so far: ["Alpha"]']])
  }, TIMEOUT)

  it('answers with the providers it has when the wait for the composition fails, and says why', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    ctx.provide('loader', { await: () => Promise.reject(new Error('the tree failed to load')) })
    const { server, view } = await start()
    ctx.effect(() => server.provide(alpha))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)
    expect(client.getInstructions()).toContain('\n- alpha: Echoes text.\n')
    expect(warn).toHaveBeenCalledWith('game-mcp: the plugins could not be awaited: the tree failed to load')
  }, TIMEOUT)

  it('settles a request\'s wait for the composition as soon as the plugin stops, releasing the wait\'s deadline', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    // A delay that no timer of the SDK or the client uses picks the wait's deadline out of the timers.
    const readyTimeoutMs = 43_210
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const cleared = vi.spyOn(globalThis, 'clearTimeout')
    onTestFinished(() => {
      timers.mockRestore()
      cleared.mockRestore()
    })
    ctx.provide('loader', { await: () => new Promise<void>(() => {}) })
    const fiber = ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(root, 'data'), port: 0, readyTimeoutMs }))
    await fiber
    const server = ctx.get('gameMcp') as GameMcpServer
    const watching = new AbortController()
    const views: GameMcpView[] = []
    void (async () => {
      for await (const view of server.watch(watching.signal)) views.push(view)
    })()
    ctx.effect(() => () => { watching.abort() })
    await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = new Client({ name: 'claude-code', version: '2.1.0' })
    const connecting = client.connect(new StreamableHTTPClientTransport(new URL(views.at(-1)?.url as string), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    await vi.waitFor(() => { expect(views.at(-1)?.clients).toMatchObject([{ id: 'claude-code' }]) }, { timeout: TIMEOUT })
    // The agent's first request waits on the deadline that the wait set.
    const started = timers.mock.calls.findIndex(([, delay]) => delay === readyTimeoutMs)
    expect(started).toBeGreaterThanOrEqual(0)
    // The spied overloads type the timer as any; the test only compares it.
    const deadline: unknown = timers.mock.results[started]?.value
    expect(deadline).toBeDefined()
    expect(cleared).not.toHaveBeenCalledWith(deadline)
    await fiber.dispose()
    // The stop settled the wait, which released its deadline at once instead of after readyTimeoutMs.
    await vi.waitFor(() => { expect(cleared).toHaveBeenCalledWith(deadline) }, { timeout: 5_000 })
    await expect(connecting).rejects.toThrow()
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('did not finish loading'))
  }, TIMEOUT)

  it('warns when a provider\'s description makes the overview longer than agents such as Claude Code read', async () => {
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const { server } = await start()
    ctx.effect(() => server.provide(alpha))
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('overview'))
    ctx.effect(() => server.provide({ ...alpha, id: 'wordy', title: 'Wordy', description: 'x'.repeat(4096), tools: () => [] }))
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(new RegExp(
      '^game-mcp: with Wordy, the overview of the server instructions comes to \\d+ characters, more than the 4096 that Claude Code '
      + 'passes to its model; shorten the providers\' descriptions$', 'u')))
  }, TIMEOUT)

  it('starts a long call\'s response at once and reports progress while it runs, on the 2026-07-28 revision', async () => {
    let finish = (): void => {}
    const finished = new Promise<void>((resolve) => { finish = resolve })
    const slow = defineTool({
      name: 'slow',
      description: 'Wait until the test lets the call end.',
      parameters: {},
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { done: { type: 'boolean', required: true } } },
        render: () => [{ type: 'text', text: 'done' }],
      },
      execute: async () => {
        await finished
        return { done: true }
      },
    })
    const { server, view } = await start({ progressIntervalMs: 20 })
    ctx.effect(() => server.provide({ ...alpha, tools: () => [{ name: 'alpha_slow', definition: slow }] }))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    // The content type of each tools/call response, recorded once its headers arrive.
    const begun: string[] = []
    const client = new Client({ name: 'claude-code', version: '2.1.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } })
    await client.connect(new StreamableHTTPClientTransport(new URL(view.url as string), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (input, init) => {
        const response = await fetch(input, init)
        if (typeof init?.body === 'string' && init.body.includes('"tools/call"')) begun.push(response.headers.get('content-type') ?? '')
        return response
      },
    }))
    ctx.effect(() => () => client.close())

    // An agent that asked for no progress: the response begins while the tool still runs.
    const quiet = client.callTool({ name: 'alpha_slow', arguments: {} })
    await vi.waitFor(() => { expect(begun).toEqual([expect.stringContaining('text/event-stream')]) }, { timeout: TIMEOUT })
    // An agent that asked for progress hears from the call at every interval.
    const updates: Progress[] = []
    const reported = client.callTool({ name: 'alpha_slow', arguments: {} }, { onprogress: (update) => { updates.push(update) } })
    await vi.waitFor(() => { expect(updates.length).toBeGreaterThanOrEqual(2) }, { timeout: TIMEOUT })
    expect(updates.slice(0, 2).map(update => update.progress)).toEqual([1, 2])
    for (const update of updates) expect(update.message).toMatch(/^Still running after \d+ s\.$/u)
    finish()
    expect(text(await quiet)).toBe('done')
    expect(text(await reported)).toBe('done')
    const count = updates.length
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(updates).toHaveLength(count)
  }, TIMEOUT)

  it('reports the connected agents\' tool calls through activity() while they run, and stops listening once the server stops', async () => {
    let finish = (): void => {}
    const finished = new Promise<void>((resolve) => { finish = resolve })
    const slow = defineTool({
      name: 'slow',
      description: 'Wait until the test lets the call end.',
      parameters: {},
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { done: { type: 'boolean', required: true } } },
        render: () => [{ type: 'text', text: 'done' }],
      },
      execute: async () => {
        await finished
        return { done: true }
      },
    })
    const listeners = () => ctx.waterfall('game-mcp/activity', () => Promise.resolve([]))
    expect(await listeners()).toEqual([])
    const { server, view, fiber } = await start()
    expect(await server.activity()).toEqual([{ source: 'connected-agents', busy: false }])
    ctx.effect(() => server.provide({ ...alpha, tools: () => [{ name: 'alpha_slow', definition: slow }] }))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)
    const before = Date.now()
    const call = client.callTool({ name: 'alpha_slow', arguments: {} })
    await vi.waitFor(async () => {
      expect(await server.activity()).toEqual([{ source: 'connected-agents', busy: true, lastBusyAt: expect.any(Number) as number }])
    }, { timeout: TIMEOUT })
    finish()
    expect(text(await call)).toBe('done')
    const [entry] = await server.activity()
    expect(entry).toMatchObject({ source: 'connected-agents', busy: false })
    expect(entry?.lastBusyAt).toBeGreaterThanOrEqual(before)
    await fiber.dispose()
    expect(await listeners()).toEqual([])
  }, TIMEOUT)

  it('refuses every tool call while WASD Engine is signed out, and runs them once someone signs in', async () => {
    let status: AccountView['status'] | 'unreadable' = 'signed-out'
    const account: Pick<DeepSeekAccount, 'getState' | 'getBalance'> = {
      getState: async () => {
        if (status === 'unreadable') throw new Error('storage unavailable')
        return { status, links: { usageUrl: '', topUpUrl: '' }, attempt: null }
      },
      // An account service that reports no allowance, so no call is refused for its AI usage.
      getBalance: () => Promise.resolve({ status: 'ready', value: [], bonusWallets: [] }),
    }
    ctx.provide('deepseekAccount', account)
    const { server, view } = await start()
    ctx.effect(() => server.provide(alpha))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)
    // The tools stay listed, so the agent learns what signing in gives it.
    expect((await client.listTools()).tools).toHaveLength(5)
    for (const call of [
      { name: 'alpha_echo', arguments: { text: 'hi' } },
      { name: 'search_game_tools', arguments: { query: 'echo' } },
      { name: 'call_game_tool', arguments: { name: 'alpha_echo', arguments: { text: 'hi' } } },
      { name: 'create_game_project', arguments: { name: 'Game', location: root } },
    ]) {
      const refused = await client.callTool(call)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toBe(SIGNED_OUT_MESSAGE)
    }
    status = 'credential-stored'
    expect(text(await client.callTool({ name: 'alpha_echo', arguments: { text: 'hi' } }))).toBe('echo: hi')
    status = 'unreadable'
    expect(text(await client.callTool({ name: 'alpha_echo', arguments: { text: 'hi' } }))).toBe(SIGNED_OUT_MESSAGE)
  }, TIMEOUT)

  it('creates game projects for a connected agent, by name and through call_game_tool, without a Session', async () => {
    const registered: string[] = []
    ctx.provide('workspaceRegistry', {
      create: async (path: string) => {
        const canonical = await realpath(path)
        registered.push(canonical)
        return { id: `w${registered.length}`, path: canonical, title: basename(canonical), sessionIds: [], createdAt: '', updatedAt: '' }
      },
    } as never)
    const createSession = vi.fn()
    ctx.provide('sessionController', { create: createSession, resolveAgent: createSession } as never)
    const documents = join(await realpath(root), 'Documents')
    new GameProjectController(ctx, { documentsDirectory: documents, documentsLookupTimeoutMs: 10_000, required: false }, () => Promise.resolve(''))
    const events: Array<GameMcpToolResult | SessionId> = []
    ctx.on('game-mcp/tool-result', (result) => { events.push(result) })
    ctx.on('game-mcp/reveal', (sessionId) => { events.push(sessionId) })
    const created: GameMcpProjectCreated[] = []
    ctx.on('game-mcp/project-created', (project) => { created.push(project) })
    // The system's temporary folder holds the test's Documents folder.
    const { server, view } = await start({ temporaryFolders: [] })
    ctx.effect(() => server.provide(alpha))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)

    const listed = (await client.listTools()).tools.find(tool => tool.name === 'create_game_project')
    expect(listed).toMatchObject({
      title: 'Create game project',
      inputSchema: { required: ['name'], properties: { name: { type: 'string' }, location: { type: 'string' }, model: { type: 'string' } } },
    })
    expect(listed?.annotations?.readOnlyHint).toBeUndefined()
    expect(client.getInstructions()).toContain('\n1. Plan, 5 minutes: create the project with create_game_project unless you have its folder, ')

    const first = await client.callTool({ name: 'create_game_project', arguments: { name: 'Space Frogs' } })
    expect(first.isError).toBeFalsy()
    expect(text(first)).toContain(`Created the game project "Space Frogs" in ${join(documents, 'WASD Engine', 'Space Frogs')}, which WASD Engine lists among the user's game projects.`)
    const second = await client.callTool({
      name: 'call_game_tool',
      arguments: { name: 'create_game_project', arguments: { name: 'Moon Miner', location: documents, model: 'Claude Fable 5.2' } },
    })
    expect(text(second)).toContain(`Created the game project "Moon Miner" in ${join(documents, 'Moon Miner')}`)
    const again = await client.callTool({ name: 'create_game_project', arguments: { name: 'Moon Miner', location: documents } })
    expect(again.isError).toBe(true)
    expect(text(again)).toBe(`${join(documents, 'Moon Miner')} already exists; pass another name or location.`)

    expect(registered).toEqual([join(documents, 'WASD Engine', 'Space Frogs'), join(documents, 'Moon Miner')])
    // The projects hold no Session, the window is asked to show none, and no provider tool ran.
    expect(createSession).not.toHaveBeenCalled()
    expect(events).toEqual([])
    // Each created project is reported with the agent that created it and the model it named; the refused one is not.
    const agent = { id: 'claude-code', title: 'Claude Code' }
    expect(created).toEqual([
      { client: agent, path: join(documents, 'WASD Engine', 'Space Frogs') },
      { client: agent, path: join(documents, 'Moon Miner'), model: 'Claude Fable 5.2' },
    ])
  }, TIMEOUT)

  it('names the game engines in the setup prompt while their plugins offer tools', async () => {
    const { server, view, views } = await start()
    expect(view.prompt).not.toContain('to run, test, and play my game')
    const withdraw = server.provide(MAIN_ENGINE)
    await vi.waitFor(() => { expect(views.at(-1)?.prompt).toContain('Main to run, test, and play my game') })
    withdraw()
    await vi.waitFor(() => { expect(views.at(-1)?.prompt).toBe(view.prompt) })
  }, TIMEOUT)

  it('keeps an agent\'s work in the system\'s temporary folders out of the game projects by default', async () => {
    // The system's temporary folder holds the test's folder, as it holds an agent's scratch folder.
    const scratch = join(await realpath(root), 'scratch')
    await mkdir(scratch)
    const register = vi.fn()
    ctx.provide('workspaceRegistry', { list: () => [], create: register, archivedSessionIds: [] } as never)
    const sessionId = brandString<SessionId>('scratch-session')
    const createSession = vi.fn(async () => ({ sessionId }))
    ctx.provide('sessionController', { create: createSession, resolveAgent: async () => ({ agent: { id: sessionId } }) } as never)
    const createProject = vi.fn()
    ctx.provide('gameProjectController', { defaults: vi.fn(), create: createProject } as never)
    const { server, view } = await start()
    ctx.effect(() => server.provide({
      id: 'scratch',
      title: 'Scratch',
      description: 'Echoes text in the agent\'s Session of a game project.',
      tools: () => [{ name: 'scratch_echo', definition: echo, prepare: async (args, call) => ({ args, agent: await call.session(scratch) }) }],
      status: () => Promise.resolve({ state: 'ready' }),
    }))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)

    expect(text(await client.callTool({ name: 'scratch_echo', arguments: { text: 'hi' } }))).toBe('echo: hi')
    expect(register).not.toHaveBeenCalled()
    expect(createSession).toHaveBeenCalledWith({ cwd: scratch })
    const refused = await client.callTool({ name: 'create_game_project', arguments: { name: 'Game', location: scratch } })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain(`${scratch} is in a temporary folder, whose files the system may delete, so WASD Engine creates no game project there.`)
    expect(createProject).not.toHaveBeenCalled()
  }, TIMEOUT)

  it('refuses requests without the token, from foreign hosts and origins, and outside its endpoint', async () => {
    const { view } = await start()
    const url = view.url as string
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    expect(await raw(url, {})).toBe(401)
    expect(await raw(url, { authorization: 'Bearer wrong' })).toBe(401)
    expect(await raw(url, { authorization: `Bearer ${token}`, host: 'attacker.example:80' })).toBe(403)
    expect(await raw(url, { authorization: `Bearer ${token}`, origin: 'https://attacker.example' })).toBe(403)
    expect(await raw(url.replace('/mcp', '/other'), { authorization: `Bearer ${token}` })).toBe(404)
    // A refused request is answered from its headers, before any of its body arrives.
    expect(await headersOnly(url, {}, 5 * 1024 * 1024)).toBe(401)
    expect(await headersOnly(url, { authorization: `Bearer ${token}`, origin: 'https://attacker.example' }, 1024)).toBe(403)
  }, TIMEOUT)

  it('reports the agents it saw and asks the window to show the Sessions their calls name', async () => {
    const { server, view, views } = await start()
    ctx.effect(() => server.provide(alpha))
    const revealed: SessionId[] = []
    ctx.on('game-mcp/reveal', (sessionId) => { revealed.push(sessionId) })
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token, 'codex-mcp-client')
    await vi.waitFor(() => { expect(views.at(-1)?.clients).toMatchObject([{ id: 'codex-mcp-client', title: 'Codex' }]) }, { timeout: TIMEOUT })
    await client.callTool({ name: 'alpha_show', arguments: { text: 'show' } })
    await client.callTool({ name: 'alpha_show', arguments: { text: 'again' } })
    expect(revealed).toEqual(['session-of-codex-mcp-client', 'session-of-codex-mcp-client'])
  }, TIMEOUT)

  it('withdraws a provider\'s tools when its registration is disposed, and refuses a taken or invalid id', async () => {
    const { server, view } = await start()
    const dispose = server.provide(alpha)
    expect(() => server.provide({ ...alpha })).toThrow('already has the id "alpha"')
    expect(() => server.provide({ ...alpha, id: 'Not Valid' })).toThrow('invalid provider id')
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(view.url as string, token)
    expect((await client.listTools()).tools).toHaveLength(5)
    dispose()
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['search_game_tools', 'call_game_tool', 'create_game_project'])
    expect(text(await client.callTool({ name: 'search_game_tools', arguments: {} }))).toBe('WASD Engine offers no game tools right now.')
  }, TIMEOUT)

  it('changes its token once while another program holds the configured port, and listens on the port once it is free', async () => {
    const asked: string[] = []
    // The program answers the server's question, as every request, without the proof of the token.
    const holder = await otherProgram('not a proof', asked)
    const earlier = 'a'.repeat(43)
    await mkdir(join(root, 'data'), { recursive: true })
    await writeFile(join(root, 'data', 'token'), `${earlier}\n`)
    const { view, views } = await start({ port: holder.port, portRetryMs: 20 })
    expect(view).toMatchObject({ state: 'failed', clients: [], outdated: [] })
    expect(view.message).toBe(`Port ${holder.port} is in use by another program. Quit that program, and WASD Engine starts its MCP server once the port is `
      + 'free. The server\'s token changed, so set up your agents again with the new prompt.')
    expect(view.url).toBeUndefined()
    expect(view.prompt).toBeUndefined()
    const renewed = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    expect(renewed).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(renewed).not.toBe(earlier)
    // The server asks at every attempt, with a challenge and no token, and the token changes only the first time.
    await vi.waitFor(() => { expect(asked.length).toBeGreaterThanOrEqual(3) }, { timeout: TIMEOUT })
    for (const path of asked) expect(path).toMatch(/^\/token-proof\?challenge=[A-Za-z0-9_-]{43}$/u)
    expect((await readFile(join(root, 'data', 'token'), 'utf8')).trim()).toBe(renewed)

    holder.server.closeAllConnections()
    holder.server.close()
    await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
    const url = `http://127.0.0.1:${holder.port}/mcp`
    expect(views.at(-1)).toMatchObject({ url, prompt: expect.stringContaining(`Bearer ${renewed}`) as string })
    expect(views.at(-1)?.message).toBeUndefined()
    const client = await connect(url, renewed)
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['search_game_tools', 'call_game_tool', 'create_game_project'])
  }, TIMEOUT)

  it('stands by with its token while another WASD Engine that holds it serves the port, and serves the same agents once that one stops', async () => {
    const serving = await start({}, await otherHost())
    const url = serving.view.url as string
    const port = Number(new URL(url).port)
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const { server, view, views } = await start({ port, portRetryMs: 20 })
    expect(view).toMatchObject({ state: 'standby', url, clients: [], outdated: [] })
    expect(view.prompt).toBe(serving.view.prompt)
    expect(view.message).toBeUndefined()
    // An agent calls the serving WASD Engine, and the server on standby names it from the agents that one saves.
    const client = await connect(url, token, 'codex-mcp-client')
    await vi.waitFor(() => { expect(views.at(-1)?.clients).toMatchObject([{ id: 'codex-mcp-client', title: 'Codex' }]) }, { timeout: TIMEOUT })
    expect(views.at(-1)?.state).toBe('standby')

    await serving.fiber.dispose()
    await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
    expect(views.at(-1)).toMatchObject({ url, prompt: view.prompt, clients: [{ id: 'codex-mcp-client' }] })
    // The agent keeps its setup: the same endpoint and token reach the server that took over.
    ctx.effect(() => server.provide(alpha))
    expect(text(await client.callTool({ name: 'call_game_tool', arguments: { name: 'alpha_echo', arguments: { text: 'hi' } } }))).toBe('echo: hi')
    expect((await readFile(join(root, 'data', 'token'), 'utf8')).trim()).toBe(token)
  }, TIMEOUT)

  it('proves its token to a server that asks with a challenge, without sending the token', async () => {
    const { view } = await start()
    const port = Number(new URL(view.url as string).port)
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const challenge = 'c'.repeat(43)
    const proof = await get(`http://127.0.0.1:${port}/token-proof?challenge=${challenge}`)
    expect(proof).toEqual({ status: 200, body: tokenProof(token, challenge) })
    expect((await get(`http://127.0.0.1:${port}/token-proof?challenge=short`)).status).toBe(400)
    expect((await get(`http://127.0.0.1:${port}/token-proof`)).status).toBe(400)
    expect(await raw(`http://127.0.0.1:${port}/token-proof?challenge=${challenge}`, {})).toBe(400)
    expect((await get(`http://127.0.0.1:${port}/token-proof?challenge=${challenge}`, { host: 'attacker.example:80' })).status).toBe(403)
    expect((await get(`http://127.0.0.1:${port}/token-proof?challenge=${challenge}`, { origin: 'https://attacker.example' })).status).toBe(403)
  }, TIMEOUT)

  it('names the agents that call with an earlier token until they call with the current one', async () => {
    const { view, views } = await start()
    const url = view.url as string
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const claude = 'claude-code/2.1.0 (cli)'
    expect(await raw(url, { authorization: `Bearer ${'b'.repeat(43)}`, 'user-agent': claude })).toBe(401)
    // A header without a value in the token's format names no agent.
    expect(await raw(url, { authorization: 'Bearer wrong', 'user-agent': 'codex-cli-rs/0.40.0' })).toBe(401)
    expect(await raw(url, { 'user-agent': 'codex-cli-rs/0.40.0' })).toBe(401)
    await vi.waitFor(() => { expect(views.at(-1)?.outdated).toMatchObject([{ id: 'claude-code', title: 'Claude Code' }]) }, { timeout: TIMEOUT })
    expect(views.at(-1)?.clients).toEqual([])

    // The agent, set up again, calls with the current token.
    await raw(url, { authorization: `Bearer ${token}`, 'user-agent': claude })
    await vi.waitFor(() => { expect(views.at(-1)?.outdated).toEqual([]) }, { timeout: TIMEOUT })
    expect(views.at(-1)?.clients).toMatchObject([{ id: 'claude-code', title: 'Claude Code' }])
  }, TIMEOUT)

  it('lists the agents that called with its token in earlier runs, and none once the token changes', async () => {
    const first = await start()
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    await connect(first.view.url as string, token, 'codex-mcp-client')
    await vi.waitFor(() => { expect(first.views.at(-1)?.clients).toMatchObject([{ id: 'codex-mcp-client' }]) }, { timeout: TIMEOUT })
    await first.fiber.dispose()

    const second = await start()
    expect(second.view).toMatchObject({ state: 'listening', clients: [{ id: 'codex-mcp-client', title: 'Codex', lastSeen: expect.any(Number) as number }] })
    await second.fiber.dispose()

    // Another WASD Engine sharing the data folder changed the token.
    await writeFile(join(root, 'data', 'token'), `${'c'.repeat(43)}\n`)
    const third = await start()
    expect(third.view).toMatchObject({ state: 'listening', clients: [] })
  }, TIMEOUT)

  it('announces no change of its tool list, and answers an agent of an earlier run on the same port without a new connection', async () => {
    const first = await start()
    ctx.effect(() => first.server.provide(alpha))
    const token = (await readFile(join(root, 'data', 'token'), 'utf8')).trim()
    const client = await connect(first.view.url as string, token)
    // An agent subscribes to list changes, with a request it holds open between its calls, only for a server that announces them.
    expect(client.getServerCapabilities()?.tools).toEqual({})
    expect(text(await client.callTool({ name: 'alpha_echo', arguments: { text: 'before' } }))).toBe('echo: before')
    await first.fiber.dispose()

    // WASD Engine opens again: the server listens on the same port with the token of the data folder.
    const second = await start({ port: Number(new URL(first.view.url as string).port) })
    ctx.effect(() => second.server.provide(alpha))
    expect(second.view.url).toBe(first.view.url)
    expect(text(await client.callTool({ name: 'alpha_echo', arguments: { text: 'after' } }))).toBe('echo: after')
  }, TIMEOUT)

  it('reports a server that cannot start', async () => {
    await writeFile(join(root, 'data'), 'a file where the data folder belongs')
    const { view } = await start()
    expect(view).toMatchObject({ state: 'failed', clients: [] })
    expect(view.message).toMatch(/^The MCP server could not start: /u)
    expect(view.url).toBeUndefined()
    expect(view.prompt).toBeUndefined()
  }, TIMEOUT)

  it('refuses a relative data folder or temporary folder', async () => {
    expect(() => new GameMcpServer(ctx, GameMcpServer.Config({ dataRoot: 'relative' }))).toThrow('dataRoot must be an absolute path')
    const other = new Context()
    onTestFinished(() => other.fiber.dispose())
    await other.plugin(TypertRegistry)
    expect(() => new GameMcpServer(other, GameMcpServer.Config({ dataRoot: root, temporaryFolders: [root, 'scratch'] })))
      .toThrow('temporaryFolders must hold absolute paths, got "scratch".')
  })

  it('refuses new game guidance of only whitespace, and adds none by default', async () => {
    expect(GameMcpServer.Config({ dataRoot: root }).newGameGuidance).toBe('')
    expect(() => new GameMcpServer(ctx, GameMcpServer.Config({ dataRoot: root, newGameGuidance: ' \n\t' })))
      .toThrow('newGameGuidance must be empty or hold more than whitespace.')
  })
})
