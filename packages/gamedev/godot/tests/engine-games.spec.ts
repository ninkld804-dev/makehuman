/**
 * Games of another engine, whose plugin registers on `ctx.godot`: they start as their engine says, speak the harness
 * protocol, and then play, pause, and stop in the Game tab as Godot's do, while the `godot_*` tools leave them alone.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GameEngineLaunch } from '../src/engines.ts'
import type { GodotRun, GodotRunSpec } from '../src/run.ts'
import type { GodotFollowItem } from '../src/types.ts'
import { fakeAgent } from './agents.ts'
import { callTool, compose, text, type Composition, type CompositionOptions } from './composition.ts'
import { fakeLog, fakeRequests, launch, runSpec, scratch, subprocessFixture, until, type FakeGodotConfig } from './helpers.ts'
import { ENGINE_READY, engineLaunch, FakeEngine, writeEngineProject } from './other-engine.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const signal = new AbortController().signal
/** The composition's live Session. */
const OWNER = SessionId('owner')

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

interface Started {
  readonly run: GodotRun
  readonly project: string
  readonly warnings: string[]
}

/** Fields of the launch that a spec replaces, given the launch it changes. */
type Change = (base: GameEngineLaunch) => Partial<GameEngineLaunch>

/** Start a game of the other engine. */
async function start(game: FakeGodotConfig['game'], change: Change = () => ({}), spec: Partial<GodotRunSpec> = {}): Promise<Started> {
  const dir = await scratch('engine')
  cleanups.push(() => dir.cleanup())
  const host = await subprocessFixture()
  cleanups.push(() => host.ctx.fiber.dispose())
  const project = await writeEngineProject(join(dir.root, 'world'), game)
  const base = engineLaunch(dir.fakeGodot, project)
  const warnings: string[] = []
  const run = launch(host.subprocess, {
    ...runSpec(dir.fakeGodot, project), harnessPath: '', importBeforeRun: true, ...spec, runtime: { ...base, ...change(base) },
  }, warnings)
  cleanups.push(() => run.stop())
  return { run, project, warnings }
}

async function running(game: FakeGodotConfig['game'], change?: Change, spec?: Partial<GodotRunSpec>): Promise<Started> {
  const started = await start(game, change, spec)
  await started.run.started()
  expect(started.run.view()).toMatchObject({ phase: 'running' })
  return started
}

posix('starting a game of another engine', () => {
  it('prepares the game, logs what that reported, and starts the engine\'s own command line', async () => {
    const prepared = Promise.withResolvers<undefined>()
    const { run, project } = await start({}, () => ({
      prepare: async () => {
        await prepared.promise
        return [{ level: 'stdout', message: 'compiled 12 files' }, { level: 'warning', message: 'unused variable', file: 'Player.cpp', line: 7 }]
      },
    }))
    await until(() => run.view().phase === 'importing')
    expect(await fakeLog(project)).toEqual([])
    prepared.resolve(undefined)
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'running', runtime: 'unreal', warningCount: 1, errorCount: 0 })
    expect(run.logs.filter(entry => entry.source === 'import')).toMatchObject([
      { level: 'stdout', message: 'compiled 12 files' }, { level: 'warning', message: 'unused variable', file: 'Player.cpp', line: 7 },
    ])
    expect(await fakeLog(project)).toEqual([{
      argv: ['--path', project, '--', expect.stringMatching(/^--wasd-port=\d+$/u), expect.stringMatching(/^--wasd-token=[0-9a-f]{32}$/u)],
    }])
  })

  it('gives the game its engine\'s environment over the Host\'s, without the variable that makes Electron run as Node', async () => {
    vi.stubEnv('FAKE_ENGINE_HOST', 'of the Host')
    vi.stubEnv('FAKE_ENGINE_REMOVED', 'of the Host')
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    cleanups.push(() => { vi.unstubAllEnvs() })
    const report = 'printf "%s|%s|%s|%s" "$FAKE_ENGINE" "$FAKE_ENGINE_HOST" "${FAKE_ENGINE_REMOVED-unset}" "${ELECTRON_RUN_AS_NODE-unset}" > environment.txt; '
      + 'exec "$0" "$@"'
    const { project } = await running({}, base => ({
      env: { FAKE_ENGINE: 'on', FAKE_ENGINE_REMOVED: undefined },
      argv: (port, token) => ['/bin/sh', '-c', report, ...base.argv(port, token)],
    }))
    expect(await readFile(join(project, 'environment.txt'), 'utf8')).toBe('on|of the Host|unset|unset')
  })

  it('fails with the reason when the game cannot be prepared, and starts nothing', async () => {
    const { run, project } = await start({}, () => ({
      prepare: async () => { throw new Error('The project\'s code does not compile:\nPlayer.cpp(7): error: unknown type name') },
    }))
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', message: 'The project\'s code does not compile:\nPlayer.cpp(7): error: unknown type name' })
    expect(await fakeLog(project)).toEqual([])
  })

  it('ends the preparation when the game is stopped, and starts nothing also when the preparation ends well', async () => {
    const stopped = await start({}, () => ({
      prepare: async preparing => await new Promise((_resolve, reject) => { preparing.addEventListener('abort', () => { reject(new Error('the build was killed')) }) }),
    }))
    await until(() => stopped.run.view().phase === 'importing')
    await stopped.run.stop()
    expect(stopped.run.view()).toMatchObject({ phase: 'exited' })
    expect(stopped.run.view().message).toBeUndefined()
    const finished = await start({}, () => ({
      prepare: async preparing => await new Promise((resolve) => {
        preparing.addEventListener('abort', () => { resolve([{ level: 'stdout', message: 'compiled 12 files' }]) })
      }),
    }))
    await until(() => finished.run.view().phase === 'importing')
    await finished.run.stop()
    expect(finished.run.view()).toMatchObject({ phase: 'exited' })
    expect(finished.run.logs.last(5)).toMatchObject([{ source: 'import', message: 'compiled 12 files' }])
    expect([...await fakeLog(stopped.project), ...await fakeLog(finished.project)]).toEqual([])
  })

  it.each([
    ['of stderr', { stderr: 'booting\nLogFake: Error: no map named Cave\n', stdout: 'LogFake: Error: not this one\n' }, '\nLast output:\nError: no map named Cave'],
    ['of stdout, when stderr gives none', { stderr: 'booting\n', stdout: 'LogFake: Error: no map named Cave\nLogFake: leaving\n' }, '\nLast output:\nError: no map named Cave'],
    ['of neither, when both give none', { stderr: 'booting\n', stdout: 'LogFake: leaving\n' }, ''],
  ])('quotes the reason that the engine finds in the output %s', async (_stream, output, quoted) => {
    const { run } = await start({ ...output, exitBeforeConnect: 3 })
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', exitCode: 3, message: `The game exited before it connected (exit code 3).${quoted}` })
  })

  it('reads each stream of the output that the harness did not send as its engine does, and quotes at most 20 lines', async () => {
    const parseOutput = vi.fn((text: string, stream: 'stdout' | 'stderr') => [{ level: stream, message: text.trim() }])
    const failureOutput = vi.fn((text: string, lines: number) => `${String(lines)} lines of ${text.trim()}`)
    const { run } = await start({ stdout: 'to stdout\n', stderr: 'to stderr\n', exitBeforeConnect: 3 }, () => ({ parseOutput, failureOutput }))
    await run.started()
    expect(run.view().message).toBe('The game exited before it connected (exit code 3).\nLast output:\n20 lines of to stderr')
    expect(run.logs.last(5)).toMatchObject([
      { source: 'process', level: 'stdout', message: 'to stdout' }, { source: 'process', level: 'stderr', message: 'to stderr' },
    ])
    expect(parseOutput.mock.calls).toEqual([['to stdout\n', 'stdout'], ['to stderr\n', 'stderr']])
  })

  it('fails when the game does not connect in time', async () => {
    const { run } = await start({ connect: 'never' }, undefined, { startTimeoutMs: 100 })
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', message: 'The game did not connect within 0.1 s.' })
  })
})

posix('what messages say of another engine\'s game', () => {
  it('names the call that its code quits with', async () => {
    const { run } = await running({ selfExitAfterMs: 100 })
    await run.whenEnded()
    expect(run.view()).toMatchObject({
      phase: 'exited', message: 'The game quit by itself, as its code does with QuitGame(), such as on Escape or a Quit button.',
    })
  })

  it('tells the agent to start the game again with the engine\'s own tool', async () => {
    const busy = await running({ busy: { on: 'wait' } }, undefined, { requestTimeoutMs: 300, busyTimeoutMs: 600 })
    await expect(busy.run.wait({ seconds: 5 }, signal)).rejects.toThrow(/then call unreal_run to restart the game\.$/u)
    const frozen = await running({ freezeOn: 'wait', onQuit: 'ignore' }, undefined, { requestTimeoutMs: 200 })
    await expect(frozen.run.wait({ seconds: 5 }, signal))
      .rejects.toThrow(/^The game stopped responding: .* Call unreal_run to start it again\.$/u)
  })

  it('names the engine in the warnings about requests that its game refused', async () => {
    const { run, warnings } = await running(
      { displayServer: 'embedded', replies: { stream: 'error', pace: 'error' } }, undefined, { windowless: true, hidden: { fps: 10, delayMs: 0 } },
    )
    await until(() => warnings.length > 0)
    expect(warnings.splice(0)).toContain('Unreal frame rate request failed: fake pace failure')
    const leave = run.subscribeFrames({ frame: () => {}, end: () => {} })
    run.sendUserInput([{ kind: 'key', key: 'BadKey', pressed: true }])
    await until(() => warnings.includes('Unreal frame streaming request failed: fake stream failure') && warnings.includes('Unreal rejected user input: unknown key BadKey'))
    leave()
  })
})

/** A composition with the other engine's plugin registered. */
interface Composed extends Composition {
  readonly engine: FakeEngine
  /** The folder of the engine's project, which requests name `world`. */
  readonly world: string
  /** Withdraw the engine. */
  withdraw(): void
}

async function composed(options: CompositionOptions = {}, game: FakeGodotConfig['game'] = {}): Promise<Composed> {
  const composition = await compose(options)
  cleanups.push(() => composition.cleanup())
  const work = join(composition.dir.root, 'work')
  const engine = new FakeEngine(composition.dir.fakeGodot, work)
  const world = await writeEngineProject(join(work, 'world'), game)
  return { ...composition, engine, world, withdraw: composition.godot.registerEngine(engine) }
}

/** Read follow items until one satisfies `match`. */
async function until$(stream: AsyncIterator<GodotFollowItem>, match: (item: GodotFollowItem) => boolean): Promise<GodotFollowItem> {
  for (;;) {
    const next = await stream.next()
    if (next.done === true) throw new Error('the follow stream ended')
    if (match(next.value)) return next.value
  }
}

/** A failure of another engine's plugin. */
class EngineError extends HarnessError {
  override name = 'EngineError'
}

posix('the Game tab and another engine', () => {
  it('plays, pauses, steers, shows, and stops a project of the other engine, and follows its engine', async () => {
    const c = await composed()
    const controller = new AbortController()
    const stream = c.godot.follow(OWNER, controller.signal)[Symbol.asyncIterator]()
    // The Session's folder holds a Godot project, so the tab shows Godot until the Session runs another engine's game.
    expect((await stream.next()).value).toMatchObject({ type: 'snapshot', run: null, runtime: { kind: 'libgodot' } })
    const request = { project: 'world', scene: '/Game/Maps/Cave', width: 800, height: 450, args: ['--seed', '7'] }
    const view = await c.godot.run(OWNER, request, signal)
    expect(c.engine.opened).toEqual([{ ...request, muted: false }])
    expect(view).toMatchObject({
      runtime: 'unreal', startedBy: 'user', muted: false, windowless: true, projectDir: c.world, projectName: 'Fake world',
      launch: { scene: '/Game/Maps/Cave', width: 800, height: 450, args: ['--seed', '7'] },
    })
    expect(await until$(stream, item => item.type === 'runtime')).toEqual({ type: 'runtime', runtime: ENGINE_READY })
    await until$(stream, item => item.type === 'run' && item.run?.phase === 'running')
    expect((await fakeLog(c.world))[0]).toMatchObject({ argv: ['--path', c.world, '--', expect.any(String), expect.any(String)] })
    const shown = c.godot.view(OWNER, view.runId, controller.signal)[Symbol.asyncIterator]()
    expect((await shown.next()).value).toEqual({ type: 'shown' })
    expect(await c.godot.control(OWNER, { action: 'pause' }, signal)).toMatchObject({ phase: 'paused', runtime: 'unreal' })
    expect(await c.godot.control(OWNER, { action: 'resume' }, signal)).toMatchObject({ phase: 'running' })
    c.godot.input(OWNER, view.runId, [{ kind: 'key', key: 'W', pressed: true }], signal)
    await until(async () => (await fakeRequests(c.world)).some(sent => sent.type === 'input'))
    await c.godot.stop(OWNER, signal)
    expect(await until$(stream, item => item.type === 'run' && item.run?.phase === 'exited')).toMatchObject({ run: { runtime: 'unreal' } })
    expect((await shown.next()).done).toBe(true)
    // The Session's next game is Godot's again.
    expect(await c.godot.run(OWNER, {}, signal)).toMatchObject({ runtime: 'libgodot', projectDir: c.project })
    expect(await until$(stream, item => item.type === 'runtime')).toMatchObject({ runtime: { kind: 'libgodot' } })
    controller.abort()
  })

  it('starts and stops games for the engine\'s own tools, muted unless the call says otherwise', async () => {
    const c = await composed()
    const { agent } = c.owner
    const run = await c.godot.startGame(agent, 'unreal', { project: 'world' }, signal)
    expect(run.view()).toMatchObject({ phase: 'running', startedBy: 'agent', muted: true, runtime: 'unreal', launch: {} })
    expect(c.godot.session(agent).run).toBe(run)
    expect(c.godot.session(agent).game).toBeUndefined()
    const audible = await c.godot.startGame(agent, 'unreal', { project: 'world', muted: false }, signal)
    expect(audible.view()).toMatchObject({ phase: 'running', muted: false })
    expect(run.view().phase).toBe('exited')
    await c.godot.stopGame(agent)
    expect(audible.view().phase).toBe('exited')
    expect(c.engine.opened).toEqual([{ project: 'world', muted: true }, { project: 'world', muted: false }])
    await c.unload()
    const loud = await composed({ config: { agentRunsMuted: false } })
    expect((await loud.godot.startGame(loud.owner.agent, 'unreal', { project: 'world' }, signal)).view()).toMatchObject({ muted: false })
  })

  it('streams the game as the plugin is configured, with the frame rate and width of an engine that has its own', async () => {
    const c = await composed({ config: { streamFps: 20, streamQuality: 0.8, streamMaxWidth: 640, streamLossless: false } })
    for (const stream of [undefined, { fps: 60, maxWidth: 1920 }]) {
      c.engine.stream = stream
      const run = await c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, signal)
      const leave = run.subscribeFrames({ frame: () => {}, end: () => {} })
      await until(async () => (await fakeRequests(c.world)).filter(sent => sent.type === 'stream' && sent.fps !== 0).length === (stream === undefined ? 1 : 2))
      leave()
    }
    expect((await fakeRequests(c.world)).filter(sent => sent.type === 'stream' && sent.fps !== 0)).toMatchObject([
      { fps: 20, quality: 0.8, maxWidth: 640, lossless: false }, { fps: 60, quality: 0.8, maxWidth: 1920, lossless: false },
    ])
  })

  it('ends only the wait of a cancelled start once the game was launched, and starts nothing when cancelled before', async () => {
    const c = await composed({}, { connectDelayMs: 300 })
    const controller = new AbortController()
    const starting = c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, controller.signal)
    await until(async () => (await fakeLog(c.world)).length > 0)
    controller.abort(new Error('the call was cancelled'))
    await expect(starting).rejects.toThrow('the call was cancelled')
    const { run } = c.godot.session(c.owner.agent)
    await run?.started()
    expect(run?.view()).toMatchObject({ phase: 'running' })
    await expect(c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, controller.signal)).rejects.toThrow('the call was cancelled')
    expect(c.godot.session(c.owner.agent).run).toBe(run)
  })

  it('refuses to play or install an engine that no plugin runs, and no longer finds its projects', async () => {
    const c = await composed()
    c.withdraw()
    const unknown = 'No plugin runs games of the engine unreal here.'
    await expect(c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, signal)).rejects.toMatchObject({ code: 'GODOT_UNAVAILABLE', message: unknown })
    await expect(c.godot.installRuntime('unreal', signal)).rejects.toMatchObject({
      isDSHRemoteError: true, code: 'godot/runtime-unavailable', message: unknown, details: { message: unknown },
    })
    await expect(c.godot.run(OWNER, { project: 'world' }, signal)).rejects.toMatchObject({ code: 'godot/no-project', details: { directory: c.world } })
  })

  it('installs the engine whose plugin is asked, and shows why it could not', async () => {
    const c = await composed()
    c.engine.current = { kind: 'unreal', state: 'missing' }
    expect(await c.godot.installRuntime('unreal', signal)).toEqual(ENGINE_READY)
    c.engine.install = async () => { throw new EngineError('Xcode is not installed.', 'ENGINE_SETUP') }
    await expect(c.godot.installRuntime('unreal', signal)).rejects.toMatchObject({
      isDSHRemoteError: true, code: 'godot/request-failed', message: 'Xcode is not installed.', details: { message: 'Xcode is not installed.' },
    })
  })

  it('shows why the engine cannot start the game, and passes on its Remote failures and a cancellation as they are', async () => {
    const c = await composed()
    c.engine.failure = new EngineError('Unreal Engine 5.9 is not installed.', 'ENGINE_MISSING')
    await expect(c.godot.run(OWNER, { project: 'world' }, signal)).rejects.toMatchObject({
      isDSHRemoteError: true, code: 'godot/request-failed', message: 'Unreal Engine 5.9 is not installed.',
      details: { message: 'Unreal Engine 5.9 is not installed.' }, cause: c.engine.failure,
    })
    c.engine.failure = new RemoteError('gateway/bad-request', 'The map has no name.', {})
    await expect(c.godot.run(OWNER, { project: 'world' }, signal)).rejects.toBe(c.engine.failure)
    c.engine.failure = new DOMException('The start was cancelled.', 'AbortError')
    await expect(c.godot.run(OWNER, { project: 'world' }, signal)).rejects.toBe(c.engine.failure)
    // The engine's own tools get the failure itself.
    c.engine.failure = new EngineError('Unreal Engine 5.9 is not installed.', 'ENGINE_MISSING')
    await expect(c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, signal)).rejects.toBe(c.engine.failure)
    expect(c.godot.session(c.owner.agent).run).toBeUndefined()
  })
})

posix('the run limits and the Godot tools beside another engine\'s game', () => {
  it('counts the games of every engine, and tells the agent whose idle game made room how to start it again', async () => {
    const c = await composed({ config: { maxRuns: 1, idleRunStopMs: 100 } }, { displayServer: 'embedded' })
    const other = await fakeAgent(c.ctx, 'other')
    const idle = await c.godot.startGame(other.agent, 'unreal', { project: 'world' }, signal)
    // A start from the Game tab waits for no slot, so it fails while the other Session's game was used a moment ago.
    await expect(c.godot.run(OWNER, {}, signal)).rejects.toMatchObject({ code: 'godot/too-many-runs', details: { limit: 1 } })
    await until(() => Date.now() - (idle.idleSince() ?? Date.now()) > 150)
    expect(await c.godot.run(OWNER, {}, signal)).toMatchObject({ runtime: 'libgodot' })
    expect(idle.view()).toMatchObject({
      phase: 'exited',
      message: 'WASD Engine stopped this game to start another Session\'s game: this computer runs at most 1 game at once, and this one had gone '
        + 'unused for 1 second. Call unreal_run to start it again.',
    })
    // The user's Godot game leaves no room for another engine's.
    await expect(c.godot.run(SessionId('other'), { project: 'world' }, signal)).rejects.toMatchObject({ code: 'godot/too-many-runs' })
  })

  it('keeps the Godot tools off the other engine\'s game, whose errors its own tools report', async () => {
    const c = await composed({}, { logs: [{ level: 'error', message: 'Accessed None', time_ms: 1 }] })
    const run = await c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, signal)
    await until(() => run.view().errorCount === 1)
    expect(text(await callTool(c, 'godot_logs'))).toBe('Error: No game has run in this Session; call godot_run first.')
    expect(text(await callTool(c, 'godot_screenshot'))).toBe('Error: No game is running in this Session; call godot_run first.')
    // A check of the Godot project in the Session's folder says nothing of the other game's log.
    await writeFile(join(c.project, 'main.gd'), 'extends Node\n')
    expect(text(await callTool(c, 'godot_check'))).toBe(`Checked 1 scripts in ${c.project}: no errors.`)
    expect(c.godot.session(c.owner.agent).takeUnreported().current?.entries).toMatchObject([{ message: 'Accessed None' }])
    // One game runs per Session, whichever engine it is of.
    const played = await callTool(c, 'godot_run')
    expect(text(played)).toContain('The game is running: Fake game')
    expect(run.view().phase).toBe('exited')
    await c.godot.startGame(c.owner.agent, 'unreal', { project: 'world' }, signal)
    expect(text(await callTool(c, 'godot_stop'))).toBe('Stopped the game.')
    expect(c.godot.session(c.owner.agent).run?.view()).toMatchObject({ phase: 'exited', runtime: 'unreal' })
  })
})
