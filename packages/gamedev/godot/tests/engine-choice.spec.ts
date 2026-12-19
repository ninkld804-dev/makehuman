/**
 * Godot as one of the engines that the user chooses: agents get its tools while the user builds games with it, it
 * downloads once it is chosen, a game start and an import wait for that download, and the Game tab shows the chosen
 * engine for a folder without a project.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import GameEngines, { type GameEngineId, type GameEngineProvider, type GameEngineView } from '@deepseek-ai/dsh-game-engines'
import type { GameMcpProvider } from '@deepseek-ai/dsh-game-mcp'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/index.ts'
import { GodotRuntimeManager, RUNTIME_MISSING_MESSAGE } from '../src/runtime.ts'
import type { GodotFollowItem, GodotRuntimeView } from '../src/types.ts'
import { compose, type Composition, type CompositionOptions } from './composition.ts'
import { scratch, until } from './helpers.ts'
import { ENGINE_READY, FakeEngine, writeEngineProject } from './other-engine.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const signal = new AbortController().signal
/** The composition's live Session. */
const OWNER = SessionId('owner')
/** This computer, as the runtime release names its build. */
const COMPUTER = `${process.platform}-${process.arch}`

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

/** The service that holds the user's choice, which a spec changes as the window does. */
class Choice {
  /** How Godot installs, once its plugin provided it. */
  godot: GameEngineProvider | undefined

  constructor(private readonly ctx: Context, private engines: readonly GameEngineId[] | undefined) {}

  chosen(): readonly GameEngineId[] | undefined { return this.engines }
  offers(id: GameEngineId): boolean { return this.engines?.includes(id) ?? id === 'godot' }
  provide(provider: GameEngineProvider): () => void {
    this.godot = provider
    return () => { this.godot = undefined }
  }

  /** Change the choice. */
  choose(...engines: GameEngineId[]): void {
    this.engines = engines
    this.ctx.emit('game-engines/changed')
  }
}

interface Chosen extends Composition {
  readonly choice: Choice
}

async function composed(options: CompositionOptions = {}): Promise<Composition> {
  const composition = await compose(options)
  cleanups.push(() => composition.cleanup())
  return composition
}

/** Compose the plugin beside a choice of engines. */
async function chosen(engines: readonly GameEngineId[] | undefined, config: Partial<Config> = {}): Promise<Chosen> {
  let choice: Choice | undefined
  const composition = await composed({
    config,
    services: (ctx) => {
      choice = new Choice(ctx, engines)
      ctx.provide('gameEngines', choice as never)
    },
  })
  return { ...composition, choice: choice as Choice }
}

/** What agents get of the plugin: whether its tools and its section of the system prompt are there. */
async function offered({ ctx }: Composition): Promise<{ readonly tools: boolean[]; readonly guide: boolean }> {
  const { sections } = await ctx.systemPrompt.assemble()
  return {
    tools: ['godot_run', 'godot_play', 'godot_check'].map(name => ctx.tools.get(name) !== undefined),
    guide: sections.some(section => section.name === 'godot'),
  }
}
const OFFERED = { tools: [true, true, true], guide: true }
const WITHDRAWN = { tools: [false, false, false], guide: false }

describe('the tools of a Godot that the user chooses', () => {
  it('reach agents while the user builds games with Godot, and before a choice', async () => {
    const c = await chosen(undefined)
    expect(await offered(c)).toEqual(OFFERED)
    c.choice.choose('unreal')
    expect(await offered(c)).toEqual(WITHDRAWN)
    c.choice.choose('godot', 'unreal')
    expect(await offered(c)).toEqual(OFFERED)
    c.choice.choose('godot')
    expect(await offered(c)).toEqual(OFFERED)
    c.choice.choose('unreal')
    c.choice.choose('unreal')
    expect(await offered(c)).toEqual(WITHDRAWN)
    await c.unload()
    expect(c.choice.godot).toBeUndefined()
    c.choice.choose('godot')
    expect(await offered(c)).toEqual(WITHDRAWN)
  })

  it('reach agents again once the plugin that holds the choice is gone', async () => {
    const c = await composed()
    expect(await offered(c)).toEqual(OFFERED)
    const holder = c.ctx.plugin((ctx: Context) => { ctx.provide('gameEngines', new Choice(ctx, ['unreal']) as never) })
    await holder
    await vi.waitFor(async () => { expect(await offered(c)).toEqual(WITHDRAWN) })
    await holder.dispose()
    expect(await offered(c)).toEqual(OFFERED)
  })

  it('reach agents of other apps through WASD Engine\'s MCP server under the same choice', async () => {
    const providers = new Set<GameMcpProvider>()
    const c = await chosen(['unreal'])
    c.ctx.provide('gameMcp', {
      provide: (provider: GameMcpProvider) => {
        providers.add(provider)
        return () => { providers.delete(provider) }
      },
    } as never)
    c.choice.choose('godot')
    await vi.waitFor(() => { expect([...providers].map(provider => provider.id)).toEqual(['godot']) })
    c.choice.choose('unreal')
    await vi.waitFor(() => { expect(providers.size).toBe(0) })
  })
})

/** What a served release does instead of answering at once. */
interface ReleaseOptions {
  /** Answers the archive only once this settled. */
  readonly until?: Promise<unknown>
  /** Refuses the archive. */
  readonly refused?: boolean
}

/** Serve a release of Godot's runtime for this computer, whose runner is the fake one, and nothing else. */
async function release({ until: held, refused = false }: ReleaseOptions = {}) {
  const files = await scratch('release')
  cleanups.push(() => files.cleanup())
  const path = join(files.root, 'runtime.tar.gz')
  execFileSync('tar', ['-czf', path, '-C', files.root, 'fake-godot', 'fake-libgodot'])
  const archive = await readFile(path)
  const artifact = {
    url: 'runtime.tar.gz', bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex'), runner: 'fake-godot', library: 'fake-libgodot',
  }
  const manifest = { format: 1, version: '4.8-wasd.2', godot: '4.8-stable', artifacts: { [COMPUTER]: artifact } }
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url ?? '')
    if (request.url === '/manifest.json') response.end(JSON.stringify(manifest))
    else if (request.url === '/runtime.tar.gz' && !refused) void Promise.resolve(held).then(() => { response.end(archive) })
    else response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('expected a TCP listener')
  const origin = `http://127.0.0.1:${String(address.port)}`
  return {
    requests,
    config: {
      runnerPath: '', libgodotPath: '', runtimeManifestUrl: `${origin}/manifest.json`, runtimeManifestSha256: '', runtimePlatforms: [COMPUTER],
      webTemplateArchiveUrl: `${origin}/templates.tpz`,
    } satisfies Partial<Config>,
  }
}

const DOWNLOADED = { id: 'godot', state: 'ready', version: '4.8' }

/** The warnings that the plugin logged. */
function warnings({ ctx }: Composition): string[] {
  return ctx.logger.buffer.filter(message => message.type === 'warn').map(message => String(message.args[0])).filter(message => message.startsWith('Godot plugin: '))
}

posix('the installation of a Godot that the user chooses', () => {
  it('starts with the choice and gets the Web template afterwards, whose failure only a share of a game has to mend', async () => {
    const { requests, config } = await release()
    const c = await composed({ config, services: ctx => ctx.plugin(GameEngines, { engines: 'godot' }) })
    await vi.waitFor(async () => {
      expect((await c.ctx.gameEngines.follow(signal)[Symbol.asyncIterator]().next()).value).toEqual({ chosen: ['godot'], engines: [DOWNLOADED] })
    }, { timeout: 10_000 })
    await until(() => warnings(c).length > 0)
    expect(requests).toEqual(['/manifest.json', '/runtime.tar.gz', '/templates.tpz'])
    expect(warnings(c)).toEqual([expect.stringMatching(/^Godot plugin: the Web export template is not downloaded yet: .*404/u)])
  })

  it('is reported to the choice of engines as it goes on', async () => {
    const held = Promise.withResolvers<undefined>()
    const { requests, config } = await release({ until: held.promise })
    const c = await chosen(undefined, config)
    const godot = c.choice.godot as GameEngineProvider
    expect(godot.id).toBe('godot')
    expect(await godot.view(signal)).toEqual({ id: 'godot', state: 'missing', message: RUNTIME_MISSING_MESSAGE })
    expect(requests).toEqual([])
    const seen: GameEngineView[] = []
    const unwatch = godot.watch(() => { void godot.view(signal).then((view) => { seen.push(view) }) })
    const installed = godot.install(signal)
    await until(() => requests.includes('/runtime.tar.gz'))
    expect(await godot.view(signal)).toEqual({ id: 'godot', state: 'installing' })
    held.resolve(undefined)
    expect(await installed).toEqual(DOWNLOADED)
    await until(() => seen.some(view => view.state === 'ready'))
    expect(seen).toContainEqual({
      id: 'godot', state: 'installing',
      progress: { phase: 'extracting', receivedBytes: expect.any(Number) as number, totalBytes: expect.any(Number) as number },
    })
    unwatch()
    const count = seen.length
    expect(await godot.install(signal)).toEqual(DOWNLOADED)
    expect(seen).toHaveLength(count)
    expect(requests.filter(request => request !== '/templates.tpz')).toEqual(['/manifest.json', '/runtime.tar.gz'])
  })

  it('tells agents of other apps when Godot is there', async () => {
    const held = Promise.withResolvers<undefined>()
    const { requests, config } = await release({ until: held.promise })
    const c = await chosen(['godot'], config)
    const providers: GameMcpProvider[] = []
    c.ctx.provide('gameMcp', { provide: (provider: GameMcpProvider) => { providers.push(provider); return () => {} } } as never)
    await until(() => providers.length === 1)
    const status = async (): Promise<unknown> => await providers[0]?.status(signal)
    expect(await status()).toEqual({ state: 'unavailable', message: RUNTIME_MISSING_MESSAGE })
    const installed = c.choice.godot?.install(signal)
    await until(() => requests.includes('/runtime.tar.gz'))
    expect(await status()).toEqual({ state: 'starting', message: 'WASD Engine is installing the Godot runtime.' })
    held.resolve(undefined)
    expect(await installed).toEqual(DOWNLOADED)
    expect(await status()).toEqual({ state: 'ready' })
  })

  it('reports why it failed, and that this computer has no build', async () => {
    const { config } = await release({ refused: true })
    const failing = await chosen(undefined, config)
    expect(await failing.choice.godot?.install(signal)).toMatchObject({ id: 'godot', state: 'failed', message: expect.stringContaining('404') as string })
    expect(warnings(failing)).toEqual([])
    const none = await release()
    const unsupported = await chosen(['godot'], { ...none.config, runtimePlatforms: ['plan9-mips'] })
    const view = await unsupported.choice.godot?.view(signal)
    expect(view).toEqual({ id: 'godot', state: 'unsupported', message: expect.stringContaining(`no build for this computer (${COMPUTER}), only for plan9-mips.`) as string })
    expect(await unsupported.choice.godot?.install(signal)).toEqual(view)
    await expect(unsupported.godot.run(OWNER, {}, signal)).rejects.toMatchObject({ code: 'godot/runtime-unavailable', message: view?.message })
    expect(none.requests).toEqual([])
  })
})

posix('a game while Godot is not there', () => {
  it('waits for the download of a Godot that the user chose, as does an import', async () => {
    const held = Promise.withResolvers<undefined>()
    const { requests, config } = await release({ until: held.promise })
    const c = await chosen(['godot'], config)
    const install = vi.spyOn(GodotRuntimeManager.prototype, 'install')
    cleanups.push(() => { install.mockRestore() })
    const playing = c.godot.run(OWNER, {}, signal)
    const importing = c.godot.importProject(c.project, signal)
    const controller = new AbortController()
    const cancelled = c.godot.importProject(c.project, controller.signal)
    await until(() => install.mock.calls.length === 3 && requests.includes('/runtime.tar.gz'))
    // A cancelled call leaves the download running.
    controller.abort(new Error('the call was cancelled'))
    await expect(cancelled).rejects.toThrow('the call was cancelled')
    held.resolve(undefined)
    expect(await playing).toMatchObject({ runtime: 'libgodot', projectDir: c.project })
    expect(await importing).toMatchObject({ issues: [] })
    expect(requests.filter(request => request === '/runtime.tar.gz')).toHaveLength(1)
  })

  it('waits for a download that the user started in the Game tab, and else says how to get Godot', async () => {
    const held = Promise.withResolvers<undefined>()
    const { requests, config } = await release({ until: held.promise })
    const c = await composed({ config })
    await expect(c.godot.run(OWNER, {}, signal)).rejects.toMatchObject({ code: 'godot/runtime-unavailable', message: RUNTIME_MISSING_MESSAGE })
    expect(await c.godot.importProject(c.project, signal)).toBeUndefined()
    expect(requests).toEqual([])
    const installing = c.godot.installRuntime('libgodot', signal)
    await until(() => requests.includes('/runtime.tar.gz'))
    const playing = c.godot.run(OWNER, {}, signal)
    held.resolve(undefined)
    expect(await installing).toMatchObject({ state: 'ready', kind: 'libgodot', version: '4.8-stable' })
    expect(await playing).toMatchObject({ runtime: 'libgodot' })
  })

  it('says why Godot could not be installed, and tries again with the next start', async () => {
    const { requests, config } = await release({ refused: true })
    const c = await chosen(['godot', 'unreal'], config)
    await expect(c.godot.run(OWNER, {}, signal)).rejects.toMatchObject({
      code: 'godot/runtime-unavailable', message: expect.stringMatching(/^Godot could not be installed: .*404/u) as string,
    })
    expect(await c.godot.importProject(c.project, signal)).toBeUndefined()
    expect(requests.filter(request => request === '/manifest.json')).toHaveLength(2)
  })

  it('says that Godot is missing when its files are gone again right after the installation', async () => {
    const { config } = await release()
    const c = await chosen(['godot'], config)
    const install = vi.spyOn(GodotRuntimeManager.prototype, 'install').mockResolvedValue({ state: 'ready' })
    cleanups.push(() => { install.mockRestore() })
    await expect(c.godot.run(OWNER, {}, signal)).rejects.toMatchObject({ code: 'godot/runtime-unavailable', message: RUNTIME_MISSING_MESSAGE })
  })
})

/** The runtime view that a follow stream of a Session starts with. */
async function shown(c: Composition, sessionId: SessionId, followed: AbortSignal = signal): Promise<GodotRuntimeView> {
  const stream = c.godot.follow(sessionId, followed)[Symbol.asyncIterator]()
  const first = await stream.next()
  await stream.return?.()
  if (first.done === true || first.value.type !== 'snapshot') throw new Error('expected a snapshot')
  return first.value.runtime
}

posix('the engine that the Game tab shows', () => {
  it('is the one that the user builds games with where the Session\'s folder holds no project, also after another choice', async () => {
    const c = await chosen(['godot'])
    await rm(c.project, { recursive: true })
    const engine = new FakeEngine(c.dir.fakeGodot, join(c.dir.root, 'work'))
    engine.wanted = false
    c.godot.registerEngine(engine)
    const controller = new AbortController()
    const items: GodotFollowItem[] = []
    const followed = (async () => { for await (const item of c.godot.follow(OWNER, controller.signal)) items.push(item) })()
    await until(() => items.length > 0)
    expect(items[0]).toMatchObject({ type: 'snapshot', runtime: { kind: 'libgodot', state: 'ready' } })
    engine.wanted = true
    c.choice.choose('unreal')
    await vi.waitFor(() => { expect(items.at(-1)).toEqual({ type: 'runtime', runtime: ENGINE_READY }) })
    const installing: GodotRuntimeView = { kind: 'unreal', state: 'installing' }
    engine.publish(installing)
    await vi.waitFor(() => { expect(items.at(-1)).toEqual({ type: 'runtime', runtime: installing }) })
    controller.abort()
    await followed
  })

  it('comes from the folder of a Session without a live Agent, which is not resumed', async () => {
    const c = await composed()
    const elsewhere = await writeEngineProject(join(c.dir.root, 'elsewhere'))
    c.godot.registerEngine(new FakeEngine(c.dir.fakeGodot, elsewhere))
    const cold = SessionId('cold')
    // This Host reads no Sessions, so the tab shows Godot, which the user builds games with.
    expect(await shown(c, cold)).toMatchObject({ kind: 'libgodot' })
    const observation = {
      header: {} as { cwd?: string }, projections: undefined as { values: { workingDirectory: string | null } } | undefined,
    }
    const released = vi.fn()
    const observeSession = vi.fn(async () => ({ ...observation, [Symbol.dispose]: released }))
    c.ctx.provide('sessionQuery', { observeSession } as never)
    // The default folder holds a Godot project, and the folder that a Session was created in another engine's.
    expect(await shown(c, cold)).toMatchObject({ kind: 'libgodot' })
    observation.header = { cwd: elsewhere }
    expect(await shown(c, cold)).toEqual(ENGINE_READY)
    observation.projections = { values: { workingDirectory: null } }
    expect(await shown(c, cold)).toEqual(ENGINE_READY)
    // A folder that the Session moved to comes before the one that it was created in.
    observation.projections = { values: { workingDirectory: c.project } }
    expect(await shown(c, cold)).toMatchObject({ kind: 'libgodot' })
    expect(observeSession.mock.calls).toEqual(Array.from({ length: 4 }, () => [cold, { signal }]))
    expect(released).toHaveBeenCalledTimes(4)
    expect(c.sessionController.resumed).toEqual([])
  })

  it('is the one that the user builds games with for a Session that cannot be read, unless the stream ended', async () => {
    const c = await chosen(['unreal'])
    c.godot.registerEngine(new FakeEngine(c.dir.fakeGodot, join(c.dir.root, 'work')))
    const controller = new AbortController()
    c.ctx.provide('sessionQuery', {
      observeSession: async (_sessionId: SessionId, options: { readonly signal: AbortSignal }) => {
        if (options.signal === controller.signal) controller.abort(new Error('the tab closed'))
        throw new Error('the Session has no log yet')
      },
    } as never)
    expect(await shown(c, SessionId('new'))).toEqual(ENGINE_READY)
    await expect(shown(c, SessionId('new'), controller.signal)).rejects.toThrow('the tab closed')
  })
})
