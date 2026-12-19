/** A run launches Godot, authenticates the harness, serves requests, collects logs, streams frames, and ends cleanly. */
import { writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SubprocessRuntime, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { afterEach, describe, expect, it } from 'vitest'
import { frameStream } from '../src/frames.ts'
import { importArgv, ProjectImports } from '../src/imports.ts'
import { LogSequence } from '../src/logs.ts'
import type { HarnessFrame, HarnessRecordFrame } from '../src/protocol.ts'
import {
  gameArgv, GodotRequestError, GodotRunStateError, LIMIT_FPS, MAX_INPUT_EVENTS, MAX_LOG_MESSAGE_CHARS, type GodotRun,
} from '../src/run.ts'
import { launcherArgv } from '../src/runtime.ts'
import type { GodotInputEvent } from '../src/types.ts'
import {
  fakeLog, fakeRequests, launch, runSpec, scratch, subprocessFixture, until, writeProject, type FakeGodotConfig, type GodotGameSpec,
  type Scratch, type SubprocessFixture,
} from './helpers.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const signal = new AbortController().signal
const tick = (milliseconds = 20) => new Promise(resolve => setTimeout(resolve, milliseconds))

/** Scratch folder of the latest {@link start}. */
let dir: Scratch | undefined
const folders: Scratch[] = []
const hosts: SubprocessFixture[] = []
const runs: GodotRun[] = []

afterEach(async () => {
  await Promise.all(runs.splice(0).map(run => run.stop()))
  await Promise.all(hosts.splice(0).map(host => host.ctx.fiber.dispose()))
  await Promise.all(folders.splice(0).map(folder => folder.cleanup()))
  dir = undefined
})

interface Started {
  readonly run: GodotRun
  readonly project: string
  readonly warnings: string[]
}

type Overrides = Partial<GodotGameSpec> | ((project: string) => Partial<GodotGameSpec>)

async function start(
  config: FakeGodotConfig,
  overrides: Overrides = {},
  options: { subprocess?: (real: SubprocessRuntime) => SubprocessRuntime; imports?: ProjectImports } = {},
): Promise<Started> {
  dir = await scratch('run')
  folders.push(dir)
  const host = await subprocessFixture()
  hosts.push(host)
  const project = await writeProject(join(dir.root, 'game'), config)
  const warnings: string[] = []
  const subprocess = options.subprocess?.(host.subprocess) ?? host.subprocess
  const spec = runSpec(dir.fakeGodot, project, typeof overrides === 'function' ? overrides(project) : overrides)
  const run = launch(subprocess, spec, warnings, new LogSequence(), options.imports)
  runs.push(run)
  return { run, project, warnings }
}

/**
 * Wrap the subprocess service so that a run's abort does not reach its game process.
 * @param hold - ends the processes instead.
 * @param onAbort - called when a run aborts its process.
 * @returns the wrapper factory for {@link start}.
 */
function outliving(hold: AbortSignal, onAbort: () => void = () => {}): (real: SubprocessRuntime) => SubprocessRuntime {
  return real => Object.create(real, {
    spawn: {
      value: (spec: SubprocessSpawnSpec) => {
        spec.signal?.addEventListener('abort', onAbort, { once: true })
        return real.spawn({ ...spec, signal: hold })
      },
    },
  }) as SubprocessRuntime
}

/**
 * Wrap the subprocess service so that a spec learns when a game process exited.
 * @param onExit - called once the process is gone and its output was read, before the run learns it.
 * @returns the wrapper factory for {@link start}.
 */
function watched(onExit: () => void): (real: SubprocessRuntime) => SubprocessRuntime {
  return real => Object.create(real, {
    spawn: {
      value: (spec: SubprocessSpawnSpec) => {
        const handle = real.spawn(spec)
        void handle.done.then(onExit)
        return handle
      },
    },
  }) as SubprocessRuntime
}

async function running(config: FakeGodotConfig, overrides: Partial<GodotGameSpec> = {}): Promise<Started> {
  const started = await start(config, overrides)
  await started.run.started()
  expect(started.run.view().phase).toBe('running')
  return started
}

describe('command lines', () => {
  const libgodot = { kind: 'libgodot', runner: '/rt/godot_runner', library: '/rt/libgodot.dylib' } as const

  it('prefixes LibGodot arguments with the runner and its parent watch', () => {
    expect(launcherArgv(libgodot, 42, ['--path', '/p'])).toEqual(['/rt/godot_runner', '--libgodot', '/rt/libgodot.dylib', '--parent-pid', '42', '--', '--path', '/p'])
  })

  it('builds the import and game command lines', () => {
    const spec = runSpec('/bin/godot', '/p', { runtime: libgodot, windowless: true, size: { width: 800, height: 600 }, scene: 'res://level.tscn', harnessPath: '/h.gd' })
    expect(importArgv(spec.runtime, spec.hostPid, spec.project.dir)).toEqual([...launcherArgv(libgodot, process.pid, []), '--headless', '--path', '/p', '--import'])
    expect(gameArgv(spec, 1234, 'abc')).toEqual([
      ...launcherArgv(libgodot, process.pid, []), '--path', '/p', '--embedded', '--script', '/h.gd', '--audio-driver', 'Dummy',
      '--resolution', '800x600', '--', '--wasd-port=1234', '--wasd-token=abc', '--wasd-scene=res://level.tscn',
    ])
    const windowed = runSpec('/bin/godot_runner', '/p', { muted: false, harnessPath: '/h.gd' })
    expect(gameArgv(windowed, 1, 't'))
      .toEqual([...launcherArgv(windowed.runtime, process.pid, []), '--path', '/p', '--script', '/h.gd', '--', '--wasd-port=1', '--wasd-token=t'])
  })

  it('repeats a fixed frame rate for the harness, which applies the frame rate cap that Godot does not apply to it', () => {
    const fixed = runSpec('/bin/godot_runner', '/p', { muted: false, harnessPath: '/h.gd', engineArgs: ['--fixed-fps', '30', '--max-fps', '60'] })
    expect(gameArgv(fixed, 1, 't')).toEqual([
      ...launcherArgv(fixed.runtime, process.pid, []), '--path', '/p', '--script', '/h.gd', '--fixed-fps', '30', '--max-fps', '60',
      '--', '--wasd-port=1', '--wasd-token=t', '--wasd-fixed-fps=30',
    ])
  })

  it('renders a Web run with the Compatibility renderer', () => {
    const web = runSpec('/bin/godot_runner', '/p', { muted: false, harnessPath: '/h.gd', web: true })
    expect(gameArgv(web, 1, 't')).toEqual([
      ...launcherArgv(web.runtime, process.pid, []), '--path', '/p', '--script', '/h.gd', '--rendering-method', 'gl_compatibility',
      '--', '--wasd-port=1', '--wasd-token=t',
    ])
  })
})

posix('starting', () => {
  it('runs the import step first and logs its errors and warnings', async () => {
    const { run, project } = await start({
      import: { stdout: 'progress line\n', stderr: 'ERROR: bad import\n   at: load (res://a.png:1)\nWARNING: careful\n' },
      game: {},
    }, { importBeforeRun: true })
    const phases: string[] = []
    run.subscribe(() => { phases.push(run.view().phase) })
    await run.started()
    expect(phases.indexOf('starting')).toBeLessThan(phases.indexOf('running'))
    expect(run.view()).toMatchObject({ phase: 'running', errorCount: 1, warningCount: 1 })
    expect(run.logs.last(10)).toMatchObject([
      { source: 'import', level: 'error', message: 'bad import', file: 'res://a.png', line: 1, function: 'load' },
      { source: 'import', level: 'warning', message: 'careful' },
    ])
    // The runner passes Godot the command line after its own `--libgodot ... --` options, which the fake records.
    const spec = runSpec(dir?.fakeGodot as string, project, { importBeforeRun: true })
    const expected = importArgv(spec.runtime, spec.hostPid, project).slice(launcherArgv(spec.runtime, spec.hostPid, []).length)
    expect((await fakeLog(project))[0]).toEqual({ argv: expected })
  })

  it('turns off the Blender importer before the import step of a project that holds a .blend file, and logs why', async () => {
    const { run, project } = await start({ import: {}, game: {} }, (dir) => {
      writeFileSync(join(dir, 'ship.blend'), 'blend')
      return { importBeforeRun: true }
    })
    await run.started()
    expect(run.logs.last(10)[0]).toMatchObject({ source: 'import', level: 'warning', message: expect.stringContaining('because of res://ship.blend') as string })
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('import/blender/enabled=false')
  })

  it.each([
    [{ exitCode: 134, stderr: 'handle_crash: Program crashed with signal 11\n' }, 'ended abnormally (exit code 134: Program crashed with signal 11)'],
    [{ exitCode: 1, stdout: 'handle_crash: stdout crash\n' }, 'ended abnormally (exit code 1: stdout crash)'],
    [{ signal: 'SIGKILL' }, 'ended abnormally (signal SIGKILL)'],
  ])('keeps running after an abnormal import end and warns: %j', async (importer, message) => {
    const { run } = await start({ import: importer, game: {} }, { importBeforeRun: true })
    await run.started()
    expect(run.view().phase).toBe('running')
    expect(run.logs.last(5).at(-1)).toMatchObject({ source: 'import', level: 'warning', message: expect.stringContaining(message) as string })
  })

  it('fails when the import step times out or cannot start', async () => {
    const slow = await start({ import: { delayMs: 5000 }, game: {} }, { importBeforeRun: true, importTimeoutMs: 200 })
    await slow.run.started()
    expect(slow.run.view()).toMatchObject({
      phase: 'failed',
      message: expect.stringMatching(new RegExp('^The Godot import step did not finish within 0\\.2 s\\. Godot printed no progress, so it had not '
        + 'begun scanning the project\'s files, and it printed nothing in its last [\\d.]+ s\\. The godot plugin\'s importTimeoutMs setting sets the '
        + 'time limit\\.$', 'u')) as string,
    })
    expect(slow.run.outputTail(5)).toBe('')
    await slow.run.stop()
    const missing = await start({}, { importBeforeRun: true, runtime: { kind: 'libgodot', runner: join(dir?.root as string, 'no-godot'), library: '/no-libgodot' } })
    await missing.run.started()
    expect(missing.run.view()).toMatchObject({ phase: 'failed', message: expect.stringContaining('The Godot import step could not start') as string })
  })

  it('imports after the other import steps and checks of the project, and makes the project current', async () => {
    const imports = new ProjectImports()
    const gate = Promise.withResolvers<undefined>()
    let held: Promise<undefined> | undefined
    const { run, project } = await start({ game: {} }, (folder) => {
      held = imports.exclusive(folder, () => gate.promise, signal)
      return { importBeforeRun: true }
    }, { imports })
    await until(() => run.view().phase === 'importing')
    await tick(100)
    expect(await fakeLog(project)).toEqual([])
    gate.resolve(undefined)
    await held
    await run.started()
    expect(run.view().phase).toBe('running')
    expect((await fakeLog(project)).slice(0, 2)).toMatchObject([{ argv: expect.arrayContaining(['--import']) as string[] }, { imported: true }])
    expect(await imports.outdated(project, signal)).toBe(false)
  })

  it('ends as exited when stopped while it waits for another import of the project', async () => {
    const imports = new ProjectImports()
    const gate = Promise.withResolvers<undefined>()
    const { run, project } = await start({ game: {} }, (folder) => {
      void imports.exclusive(folder, () => gate.promise, signal)
      return { importBeforeRun: true }
    }, { imports })
    await until(() => run.view().phase === 'importing')
    await run.stop()
    expect(run.view()).toMatchObject({ phase: 'exited' })
    gate.resolve(undefined)
    await tick(100)
    expect(await fakeLog(project)).toEqual([])
  })

  it('ends as exited when stopped during the import step', async () => {
    const { run } = await start({ import: { delayMs: 5000 }, game: {} }, { importBeforeRun: true })
    await until(() => run.view().phase === 'importing')
    await run.stop()
    expect(run.view()).toMatchObject({ phase: 'exited' })
    expect(run.view().message).toBeUndefined()
  })

  it('fails with the process output when the game exits before connecting', async () => {
    const { run } = await start({ game: { stderr: 'SCRIPT ERROR: Parse Error: oops\n   at: GDScript::reload (res://main.gd:2)\n', exitBeforeConnect: 3 } })
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', exitCode: 3, errorCount: 1 })
    expect(run.view().message).toBe('The game exited before it connected (exit code 3).\nLast output:\nSCRIPT ERROR: Parse Error: oops\n   at: GDScript::reload (res://main.gd:2)')
    expect(run.logs.last(5)).toMatchObject([{ source: 'process', level: 'script_error', file: 'res://main.gd', line: 2 }])
    await run.stop()
    await expect(run.wait({ frames: 1 }, signal)).rejects.toThrow('no longer running')
  })

  it('fails when the game cannot be spawned or the spawn throws', async () => {
    const missing = await start({}, { runtime: { kind: 'libgodot', runner: join('/nonexistent', 'godot_runner'), library: '/no-libgodot' } })
    await missing.run.started()
    expect(missing.run.view()).toMatchObject({ phase: 'failed', message: expect.stringContaining('The game could not start: spawn') as string })
    const thrown = await start({}, {}, {
      subprocess: real => Object.create(real, { spawn: { value: () => { throw new Error('spawn exploded') } } }) as SubprocessRuntime,
    })
    await thrown.run.started()
    expect(thrown.run.view()).toMatchObject({ phase: 'failed', message: 'The game could not start: Error: spawn exploded' })
  })

  it('fails when the game does not connect in time, refusing a late hello', async () => {
    const hold = new AbortController()
    try {
      // The game connects with its valid token only after the deadline, and outlives the run's abort until the Host closes the connection.
      const { run, project } = await start(
        { game: { connectDelayMs: 300 } },
        { startTimeoutMs: 100 },
        { subprocess: outliving(hold.signal) },
      )
      const phases: string[] = []
      run.subscribe(() => { phases.push(run.view().phase) })
      await run.started()
      expect(run.view()).toMatchObject({ phase: 'failed', message: 'The game did not connect within 0.1 s.' })
      expect(phases).not.toContain('running')
      expect(await fakeLog(project)).toContainEqual({ closed: true })
    } finally {
      hold.abort()
    }
  })

  it('keeps the reason of a failed start that a stop follows while the game still ends', async () => {
    const hold = new AbortController()
    const aborted = Promise.withResolvers<undefined>()
    const { run } = await start(
      { game: { connect: 'never' } },
      { startTimeoutMs: 100 },
      { subprocess: outliving(hold.signal, () => { aborted.resolve(undefined) }) },
    )
    await aborted.promise
    const stopping = run.stop()
    hold.abort()
    await stopping
    expect(run.view()).toMatchObject({ phase: 'failed', message: 'The game did not connect within 0.1 s.' })
  })

  it('accepts a hello that shares its chunk with a message above the limit before authentication', async () => {
    const firstLogs = Array.from({ length: 1500 }, (_, index) => ({ level: 'stdout', message: `line ${index} ${'x'.repeat(40)}`, time_ms: index }))
    const { run } = await running({ game: { first: 'withLogs', firstLogs } }, { maxLogEntries: 2000 })
    await until(() => run.logs.lastSeq >= firstLogs.length)
    expect(run.logs.last(1)).toMatchObject([{ source: 'game', level: 'stdout', message: expect.stringMatching(/^line 1499 /u) as string }])
  })

  it('ends as exited when stopped while starting', async () => {
    const { run, project } = await start({ game: { connect: 'never' } })
    await until(async () => (await fakeLog(project)).length > 0)
    await run.stop()
    expect(run.view()).toMatchObject({ phase: 'exited' })
    expect(run.view().signal).toBe('SIGTERM')
  })

  it.each([
    [{ first: 'frame' }],
    [{ first: 'status' }],
    [{ first: 'garbage' }],
    [{ token: 'x' }],
    [{ token: '0'.repeat(32) }],
  ])('refuses a connection that does not authenticate: %j', async (game) => {
    const { run } = await start({ game })
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', message: 'The game exited before it connected (exit code 0).' })
  })

  it('refuses a harness speaking another protocol', async () => {
    const { run } = await start({ game: { protocol: 1 } })
    await run.started()
    expect(run.view()).toMatchObject({ phase: 'failed', message: 'The game harness speaks protocol 1; this Host speaks 3.' })
  })

  it('reports the layer of a windowless game and ignores one that a windowed game names', async () => {
    const layer = { context: 0x9000_0001, scale: 2 }
    const embedded = await running({ game: { displayServer: 'embedded', layer } })
    expect(embedded.run.view()).toMatchObject({ windowless: true, layer })
    await embedded.run.stop()
    const windowed = await running({ game: { displayServer: 'macos', layer } })
    expect(windowed.run.view().windowless).toBe(false)
    expect(windowed.run.view()).not.toHaveProperty('layer')
  })

  it('accepts the real harness after an idle connection and closes the idle one', async () => {
    const { run, project } = await running({ game: { decoy: true, displayServer: 'embedded', scene: '' } }, { scene: 'res://level.tscn' })
    expect(run.view()).toMatchObject({ windowless: true, scene: 'res://level.tscn', projectName: 'Fake game', launch: { scene: 'res://level.tscn' } })
    await run.stop()
    expect((await fakeLog(project)).filter(entry => entry.closed === true)).toHaveLength(1)
  })
})

posix('messages and requests', () => {
  it('records status, logs, and a repeated hello', async () => {
    const long = 'x'.repeat(MAX_LOG_MESSAGE_CHARS + 10)
    const { run } = await running({
      game: {
        repeatHello: true,
        logs: [
          { level: 'stdout', message: long, time_ms: 1 },
          { level: 'warning', message: 'w', file: '', line: 0, function: '', time_ms: 2 },
          { level: 'script_error', message: 'e', file: 'res://p.gd', line: 9, function: 'f', backtrace: [{ function: 'f', file: 'res://p.gd', line: 9 }], time_ms: 3 },
        ],
        statusIntervalMs: 40,
      },
    })
    await until(() => run.logs.lastSeq >= 3)
    const [first, second, third] = run.logs.last(3)
    expect(first?.message).toHaveLength(MAX_LOG_MESSAGE_CHARS + 1)
    expect(second).toEqual({ seq: 2, runId: 'run-1', source: 'game', level: 'warning', message: 'w', time: expect.any(Number) as number })
    expect(third).toMatchObject({ level: 'script_error', file: 'res://p.gd', line: 9, function: 'f', backtrace: [{ function: 'f', file: 'res://p.gd', line: 9 }] })
    await until(() => (run.view().frame ?? 0) > 2)
    expect(run.view()).toMatchObject({ fps: 60, mouseMode: 0, scene: 'res://main.tscn', errorCount: 1, warningCount: 1, launch: {} })
  })

  it('reports the start request’s scene and size apart from the scene that runs', async () => {
    const { run } = await running({ game: {} }, { scene: 'res://level.tscn', size: { width: 320, height: 200 } })
    await until(() => run.view().scene === 'res://main.tscn')
    expect(run.view().launch).toEqual({ scene: 'res://level.tscn', width: 320, height: 200 })
  })

  it('reports the scale, the renderer of the Web, and the Godot options of the start request', async () => {
    const { run } = await running({ game: {} }, { size: { width: 1280, height: 720 }, scale: 2, web: true, engineArgs: ['--fixed-fps', '30'], args: ['--level=2'] })
    expect(run.view().launch).toEqual({ scale: 2, web: true, args: ['--level=2'], engineArgs: ['--fixed-fps', '30'] })
  })

  it('answers every request type and tracks pause state', async () => {
    const { run, project } = await running({ game: { imageFirst: true, tree: { name: 'Main', class: 'Node2D' }, evalValue: [1, 2] } })
    expect(LIMIT_FPS).toBe(10)
    const shot = await run.screenshot(1280, signal)
    expect(shot.meta).toMatchObject({ width: 640, windowWidth: 640 })
    expect(await run.input([{ kind: 'key', key: 'W', pressed: true }], signal)).toMatchObject({ events: 1 })
    expect(await run.wait({ frames: 6 }, signal)).toMatchObject({ frames: 6, paused: false })
    expect(await run.wait({ seconds: 0.05 }, signal)).toMatchObject({ seconds: 0.05 })
    expect(await run.setPaused(true, signal)).toMatchObject({ paused: true })
    expect(run.view().phase).toBe('paused')
    expect(await run.setPaused(false, signal)).toMatchObject({ paused: false })
    expect(run.view().phase).toBe('running')
    expect(await run.step(3, signal)).toMatchObject({ frames: 3, paused: true })
    expect(run.view().phase).toBe('paused')
    expect(await run.evaluate('scene.name', undefined, signal)).toEqual({ value: [1, 2], valueType: 'String' })
    expect(await run.tree('/root/Main', 2, 10, signal)).toEqual({ tree: { name: 'Main', class: 'Node2D' }, truncated: false })
    expect(await run.tree(undefined, 2, 10, signal)).toMatchObject({ truncated: false })
    const requests = await fakeRequests(project)
    expect(requests.find(request => request.type === 'eval')).not.toHaveProperty('node')
    expect(requests.filter(request => request.type === 'tree')[0]).toMatchObject({ node: '/root/Main', depth: 2, maxNodes: 10 })
    // Each limit is the time the request needs, with frames at 10 per second, plus requestTimeoutMs.
    expect(requests.filter(request => ['input', 'wait', 'step'].includes(request.type as string)).map(request => [request.type, request.timeoutMs])).toEqual([
      ['input', 5100], ['wait', 5600], ['wait', 5050], ['step', 5300],
    ])
  })

  it('limits an input sequence to its waits, a frame per wait, and requestTimeoutMs, and reports a sequence that its limit ended', async () => {
    const { run, project } = await running({ game: { replies: { input: 'timedOut', step: 'timedOut' } } })
    const events: GodotInputEvent[] = [
      { kind: 'key', key: 'W', pressed: true, hold: 30 }, { wait: 0.25 }, { wait: 0 }, { wait: 1.5 }, { kind: 'key', key: 'W', pressed: false },
    ]
    expect(await run.input(events, signal)).toMatchObject({ events: 2, timedOut: true, cancelled: false })
    expect(await run.step(8, signal)).toMatchObject({ frames: 4, paused: true, timedOut: true, cancelled: false })
    expect(run.view().phase).toBe('paused')
    const requests = await fakeRequests(project)
    // 1.75 s of waits, three frames at 10 per second, and requestTimeoutMs; the 30 s hold releases outside the sequence.
    expect(requests.find(request => request.type === 'input')).toMatchObject({ timeoutMs: 1750 + 300 + 5000 })
    expect(requests.find(request => request.type === 'step')).toMatchObject({ frames: 8, timeoutMs: 800 + 5000 })
  })

  it('serves concurrent requests and screenshots answered before their image', async () => {
    const { run, project } = await running({ game: { logs: [] } })
    expect(run.godotVersion).toBe('4.7.2-stable (fake)')
    const waiting = run.wait({ seconds: 0.3 }, signal)
    const [shot, value] = await Promise.all([run.screenshot(320, signal), run.evaluate('position', '/root/Main/Player', signal)])
    expect(shot.image.toString('latin1')).toBe('PNG-BYTES')
    expect(shot.meta).toMatchObject({ width: 320, height: 180, windowWidth: 640, windowHeight: 360 })
    expect(value).toEqual({ value: 'position', valueType: 'String' })
    expect(await waiting).toMatchObject({ seconds: 0.3 })
    expect((await fakeRequests(project)).find(request => request.type === 'eval')).toMatchObject({ node: '/root/Main/Player' })
  })

  it('ignores stray images and late answers', async () => {
    const { run } = await running({ game: { stray: 'eval', statusIntervalMs: 40, replies: { tree: 'slow:400' } } }, { requestTimeoutMs: 200 })
    expect(await run.evaluate('1', undefined, signal)).toMatchObject({ valueType: 'String' })
    await expect(run.tree(undefined, 1, 1, signal)).rejects.toMatchObject({ message: 'The game did not answer tree within 0.2 s.', code: 'GODOT_REQUEST_TIMEOUT' })
    await tick(400)
    expect(await run.evaluate('2', undefined, signal)).toMatchObject({ value: '2' })
  })

  it('reports refused requests with or without a reason', async () => {
    const { run } = await running({ game: { replies: { eval: 'error', tree: 'noerror' } } })
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(new GodotRequestError('fake eval failure', 'GODOT_REQUEST_REFUSED'))
    await expect(run.evaluate('x', undefined, signal)).rejects.toMatchObject({ name: 'GodotRequestError', code: 'GODOT_REQUEST_REFUSED' })
    await expect(run.tree(undefined, 1, 1, signal)).rejects.toMatchObject({ message: 'The game refused the request.', code: 'GODOT_REQUEST_REFUSED' })
  })

  it('cancels a request on abort', async () => {
    const { run } = await running({ game: {} })
    const controller = new AbortController()
    const waiting = run.wait({ seconds: 1.5 }, controller.signal)
    controller.abort(new Error('caller left'))
    await expect(waiting).rejects.toThrow('caller left')
    await expect(run.wait({ frames: 1 }, controller.signal)).rejects.toThrow('caller left')
  })

  it('bounds a wait for seconds in real time and asks the game to drop the waits and sequences that the Host abandons', async () => {
    const { run, project } = await running({ game: { replies: { input: 'none', eval: 'none' } } }, { requestTimeoutMs: 2000 })
    expect(await run.wait({ seconds: 0.05 }, signal)).toMatchObject({ seconds: 0.05, timedOut: false, cancelled: false })
    const left = new AbortController()
    const sequence = run.input([{ wait: 5 }], left.signal)
    const value = run.evaluate('x', undefined, left.signal)
    await until(async () => (await fakeRequests(project)).some(request => request.type === 'eval'))
    left.abort(new Error('caller left'))
    await expect(sequence).rejects.toThrow('caller left')
    await expect(value).rejects.toThrow('caller left')
    await until(async () => (await fakeRequests(project)).some(request => request.type === 'cancel'))
    const requests = await fakeRequests(project)
    expect(requests.find(request => request.type === 'wait')).toMatchObject({ seconds: 0.05, timeoutMs: 2050 })
    expect(requests.filter(request => request.type === 'cancel')).toEqual([
      { type: 'cancel', id: expect.any(Number) as number, request: requests.find(request => request.type === 'input')?.id },
    ])
  })

  it('ends a game that stops responding while requests wait for it as crashed, but not while it keeps sending', async () => {
    const lively = await running({ game: { statusIntervalMs: 40, replies: { wait: 'none' } } }, { requestTimeoutMs: 200 })
    const controller = new AbortController()
    const waiting = lively.run.wait({ seconds: 5 }, controller.signal)
    await tick(400)
    controller.abort(new Error('done waiting'))
    await expect(waiting).rejects.toThrow('done waiting')
    expect(lively.run.view().phase).toBe('running')
    await lively.run.stop()
    // A game that would not act on a quit request still ends at once.
    const frozen = await running({ game: { freezeOn: 'wait', onQuit: 'ignore', stdout: 'frozen game output\n' } }, { requestTimeoutMs: 200, stopGraceMs: 5000 })
    const hang = 'The game stopped responding: it sent nothing for \\d+(\\.\\d)? s, not even the report that it sends every second while a long frame keeps '
      + 'it busy\\. Its whole process had stopped, as when the operating system holds a crashed game while it writes a crash report or security '
      + 'software suspends it, or its connection to WASD Engine stalled, so WASD Engine ended it\\.'
    const asked = Date.now()
    const hung = frozen.run.wait({ seconds: 5 }, signal)
    await expect(hung).rejects.toThrow(new RegExp(`^${hang} Call godot_run to start it again\\.$`, 'u'))
    await expect(hung).rejects.toMatchObject({ code: 'GODOT_NOT_RESPONDING' })
    await frozen.run.whenEnded()
    expect(Date.now() - asked).toBeLessThan(4000)
    expect(frozen.run.view()).toMatchObject({ phase: 'crashed', message: expect.stringMatching(new RegExp(`^${hang}\nLast output:\nfrozen game output$`, 'u')) as string })
    expect((await fakeRequests(frozen.project)).some(request => request.type === 'quit')).toBe(false)
    await expect(frozen.run.evaluate('x', undefined, signal)).rejects.toThrow(GodotRunStateError)
  })

  it('fails an answer that a stopped game never gives with why, also when its deadline comes due with the silence check', async () => {
    const { run } = await running({ game: { freezeOn: 'screenshot', onQuit: 'ignore' } }, { requestTimeoutMs: 200, stopGraceMs: 5000 })
    await run.evaluate('1', undefined, signal)
    // The request goes out right after the game's last answer, and the Host then runs nothing else past its deadline,
    // so the deadline and the silence check come due together.
    const shot = run.screenshot(320, signal)
    const until = Date.now() + 230
    while (Date.now() < until) {
      // The Host's event loop is busy.
    }
    await expect(shot).rejects.toThrow(/^The game stopped responding: it sent nothing for .* Call godot_run to start it again\.$/u)
    await run.whenEnded()
    expect(run.view().phase).toBe('crashed')
  })

  it('reads what the game sent while the Host itself was busy before it judges the game silent', async () => {
    const { run } = await running({ game: { statusIntervalMs: 40 } }, { requestTimeoutMs: 300 })
    // Right after the Host read a status, it sends a request and then runs nothing else for longer than requestTimeoutMs,
    // so the request's silence check comes late while the game's answer and statuses wait to be read.
    const answer = await new Promise<Promise<unknown>>((resolve) => {
      const unsubscribe = run.subscribe((event) => {
        if (event.type !== 'view') return
        unsubscribe()
        const waiting = run.wait({ seconds: 0.05 }, signal)
        const until = Date.now() + 450
        while (Date.now() < until) {
          // The Host's event loop is busy.
        }
        resolve(waiting)
      })
    })
    expect(await answer).toMatchObject({ seconds: 0.05, timedOut: false })
    expect(run.view().phase).toBe('running')
  })

  it('counts the game\'s silence from a silence check that came a second late, as after the computer slept, and keeps the game', async () => {
    // The game sends nothing after its first status until 2.6 s after the wait's arrival, then answers the wait.
    const { run } = await running({ game: { busy: { on: 'wait', ms: 2600, reportAfterMs: 60_000 } } }, { requestTimeoutMs: 2000 })
    await tick(100)
    const waited = run.wait({ seconds: 0.05 }, signal)
    // The Host runs nothing for 2.3 s, as while the computer sleeps, so the silence check due after a second comes 1.3 s
    // late; the game, whose silence then passed requestTimeoutMs, gets requestTimeoutMs from then.
    const until = Date.now() + 2300
    while (Date.now() < until) {
      // The Host does not run.
    }
    expect(await waited).toMatchObject({ seconds: 0.05, timedOut: false })
    expect(run.view().phase).toBe('running')
  })

  it('waits through a frame that the game reports busy, with its instantaneous requests, and warns of the long frame', async () => {
    // The frame outlasts the evaluation's first deadline, at 1 s.
    const { run } = await running({ game: { busy: { on: 'wait', ms: 1500 } } }, { requestTimeoutMs: 1000 })
    // The game runs past its first frame.
    await tick(100)
    const waited = run.wait({ seconds: 0.05 }, signal)
    const value = run.evaluate('x', undefined, signal)
    expect(await waited).toMatchObject({ seconds: 0.05, timedOut: false, cancelled: false })
    expect(await value).toEqual({ value: 'x', valueType: 'String' })
    expect(run.logs.filter(entry => entry.level === 'warning').map(entry => entry.message)).toEqual([
      expect.stringMatching(new RegExp('^Frame \\d+ of the game took \\d+(\\.\\d)? s, so the game showed no new picture and took no input meanwhile; '
        + 'a frame takes this long while the game compiles shaders or builds much at once\\.$', 'u')),
    ])
  })

  it('warns of no busy frame shorter than requestTimeoutMs', async () => {
    const { run } = await running({ game: { busy: { on: 'wait', ms: 300 } } })
    expect(await run.wait({ seconds: 0.05 }, signal)).toMatchObject({ seconds: 0.05, timedOut: false })
    expect(run.logs.filter(entry => entry.level === 'warning')).toEqual([])
  })

  it('gives an instantaneous request requestTimeoutMs from the end of a busy frame that it waited through', async () => {
    // The frame ends at 0.7 s and the evaluation's answer follows 0.4 s later, past its first deadline at 1 s.
    const { run } = await running({ game: { busy: { on: 'wait', ms: 700 }, replies: { eval: 'slow:400' } } }, { requestTimeoutMs: 1000 })
    // The game runs past its first frame.
    await tick(100)
    const waited = run.wait({ seconds: 0.05 }, signal)
    const sent = Date.now()
    expect(await run.evaluate('x', undefined, signal)).toEqual({ value: 'x', valueType: 'String' })
    expect(Date.now() - sent).toBeGreaterThanOrEqual(1000)
    expect(await waited).toMatchObject({ seconds: 0.05, timedOut: false })
  })

  it('fails the waiting requests once the game reports one frame busy for busyTimeoutMs, and asks it to drop them', async () => {
    const { run, project } = await running({ game: { busy: { on: 'wait' } } }, { requestTimeoutMs: 1000, busyTimeoutMs: 2000 })
    // The game runs past its first frame.
    await tick(100)
    const sent = Date.now()
    await expect(run.wait({ seconds: 5 }, signal)).rejects.toThrow(new RegExp('^The game has spent \\d+(\\.\\d)? s in frame \\d+ without finishing it, '
      + 'so it answers nothing until it does\\. It still runs: a frame takes this long while the game compiles shaders or builds much at once, '
      + 'and never ends while a script loops forever\\. If the frame does not end, fix the game\'s script that loops without awaiting, then call '
      + 'godot_run to restart the game\\.$', 'u'))
    expect(run.view().phase).toBe('running')
    expect(Date.now() - sent).toBeGreaterThanOrEqual(1950)
    await until(async () => (await fakeRequests(project)).some(request => request.type === 'cancel'))
    // A request while the same frame lasts fails at once.
    const asked = Date.now()
    await expect(run.evaluate('x', undefined, signal))
      .rejects.toMatchObject({
        message: expect.stringMatching(/^The game has spent \d+(\.\d)? s in frame \d+ without finishing it/u) as string, code: 'GODOT_BUSY_FRAME',
      })
    expect(Date.now() - asked).toBeLessThan(500)
  })

  it('names the first frame of a game that is busy before it drew anything, and warns once that frame ends', async () => {
    const stuck = await running({ game: { busy: {} } }, { requestTimeoutMs: 1000, busyTimeoutMs: 1500 })
    await expect(stuck.run.screenshot(320, signal))
      .rejects.toThrow(/^The game has spent \d+(\.\d)? s in its first frame without finishing it/u)
    const slow = await running({ game: { busy: { ms: 1500 } } }, { requestTimeoutMs: 1000 })
    expect((await slow.run.screenshot(320, signal)).meta).toMatchObject({ format: 'png', frame: 1 })
    expect(slow.run.logs.filter(entry => entry.level === 'warning').map(entry => entry.message)).toEqual([
      expect.stringMatching(/^The game's first frame took \d+(\.\d)? s, so the game showed nothing and took no input until then; /u),
    ])
  })

  it('stops reading the game while a hold lasts, without failing the requests that wait for it, and reads again after', async () => {
    const { run } = await running({ game: { statusIntervalMs: 20, replies: { wait: 'none' } } }, { requestTimeoutMs: 200 })
    const first = run.revision
    await until(() => run.revision > first)
    const release = run.holdReading()
    const controller = new AbortController()
    const waiting = run.wait({ seconds: 5 }, controller.signal)
    let failure: unknown
    waiting.catch((error: unknown) => { failure = error })
    // Statuses the Host read before the hold still arrive.
    await tick(100)
    const held = run.revision
    await tick(500)
    expect(run.revision).toBe(held)
    expect(failure).toBeUndefined()
    release()
    release()
    await until(() => run.revision > held)
    expect(failure).toBeUndefined()
    controller.abort(new Error('done waiting'))
    await expect(waiting).rejects.toThrow('done waiting')
    // A stop reads the game again, so a held game still quits.
    run.holdReading()
    await run.stop()
    expect(run.view().phase).toBe('exited')
  })

  it('reads a game that connects during a hold, and one with several holds, only once every hold is released', async () => {
    // The first logs share the hello's write, so they reach the Host with it.
    const firstLogs = [{ level: 'stdout', message: 'came with the hello', time_ms: 0 }]
    const { run } = await start({ game: { connectDelayMs: 200, statusIntervalMs: 20, first: 'withLogs', firstLogs } })
    const releases = [run.holdReading(), run.holdReading()]
    await run.started()
    await tick(100)
    expect(run.view().frame).toBeUndefined()
    releases[0]?.()
    await tick(100)
    expect(run.view().frame).toBeUndefined()
    expect(run.logs.last(10).map(entry => entry.message)).not.toContain('came with the hello')
    releases[1]?.()
    await until(() => run.view().frame !== undefined)
    expect(run.logs.last(10).map(entry => entry.message)).toContain('came with the hello')
  })

  it('runs code on a node, and code that the game stops once its time is over, only as asked', async () => {
    const { run, project } = await running({ game: { code: { 'return 1': { value: 1, valueType: 'int' } } } })
    expect(await run.runCode('return 1', '/root/Main', 5000, signal, { stoppable: true })).toEqual({ value: 1, valueType: 'int' })
    expect(await run.runCode('return 1', undefined, 5000, signal)).toEqual({ value: 1, valueType: 'int' })
    const [asked, plain] = (await fakeRequests(project)).filter(request => request.type === 'eval')
    expect(asked).toMatchObject({ code: 'return 1', node: '/root/Main', timeoutMs: 5000, stoppable: true })
    expect(plain).not.toHaveProperty('node')
    expect(plain).not.toHaveProperty('stoppable')
  })

  it('refuses requests before the game connects', async () => {
    const { run } = await start({ game: { connect: 'never' } })
    await until(() => run.view().phase === 'starting')
    expect(run.busyFrame).toBeUndefined()
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(new GodotRunStateError('The game is not accepting requests.'))
    await expect(run.evaluate('x', undefined, signal)).rejects.toMatchObject({ name: 'GodotRunStateError', code: 'GODOT_NOT_RUNNING' })
    expect(() => { run.sendUserInput([{ wait: 0 }]) }).toThrow(GodotRunStateError)
  })
})

posix('frames', () => {
  it('starts streaming at connect for an early sink and stops when the last sink leaves', async () => {
    const { run, project } = await start({ game: {} })
    const frames: HarnessFrame[] = []
    const first = run.subscribeFrames({ frame: (frame) => { frames.push(frame) }, end: () => {} })
    await run.started()
    await until(() => frames.length >= 2)
    const second = run.subscribeFrames({ frame: () => {}, end: () => {} })
    first()
    first()
    second()
    await until(async () => (await fakeRequests(project)).filter(request => request.type === 'stream').length === 2)
    expect((await fakeRequests(project)).filter(request => request.type === 'stream')).toEqual([{ type: 'stream', id: expect.any(Number) as number, fps: 50, quality: 0.5, maxWidth: 320, lossless: true }, { type: 'stream', id: expect.any(Number) as number, fps: 0 }])
    expect(frames[0]).toMatchObject({ seq: 1, width: 320, height: 360 })
  })

  it('ends sinks with the run and ends late sinks at once', async () => {
    const { run } = await running({ game: {} })
    let ended = 0
    run.subscribeFrames({ frame: () => {}, end: () => { ended += 1 } })
    await run.stop()
    expect(ended).toBe(1)
    const late = run.subscribeFrames({ frame: () => {}, end: () => { ended += 1 } })
    expect(ended).toBe(2)
    late()
  })

  it('warns about a failed stream request only while the run lives', async () => {
    const failing = await running({ game: { replies: { stream: 'error' } } })
    const leave = failing.run.subscribeFrames({ frame: () => {}, end: () => {} })
    await until(() => failing.warnings.length > 0)
    expect(failing.warnings[0]).toBe('Godot frame streaming request failed: fake stream failure')
    leave()
    await failing.run.stop()
    const silent = await running({ game: { replies: { stream: 'none' } } })
    silent.run.subscribeFrames({ frame: () => {}, end: () => {} })
    await tick()
    await silent.run.stop()
    expect(silent.warnings).toEqual([])
  })
})

posix('frame rate of a game nobody shows', () => {
  const HIDDEN = { hidden: { fps: 10, delayMs: 150 } }
  /** The `maxFps` and `present` of each pace request the fake received, in order. */
  async function paces(project: string): Promise<{ maxFps: unknown; present: unknown }[]> {
    return (await fakeRequests(project)).flatMap(request => request.type === 'pace' ? [{ maxFps: request.maxFps, present: request.present }] : [])
  }
  const hidden = (maxFps: number): { maxFps: number; present: boolean } => ({ maxFps, present: false })

  it('caps a windowless game that nobody shows or uses once the delay passed, and lifts the cap before a request', async () => {
    const { run, project } = await running({ game: { displayServer: 'embedded' } }, HIDDEN)
    await until(async () => (await paces(project)).length === 2)
    // Nothing displays the game, so it stops presenting at once, and its frame rate drops after the delay.
    expect(await paces(project)).toEqual([hidden(0), hidden(10)])
    await run.evaluate('1 + 1', undefined, signal)
    // The request found the game capped, so the cap was lifted before the request reached the game.
    const requests = await fakeRequests(project)
    expect(requests[requests.findIndex(request => request.type === 'eval') - 1]).toMatchObject({ type: 'pace', maxFps: 0, present: false })
    await until(async () => (await paces(project)).length === 4)
    expect(await paces(project)).toEqual([hidden(0), hidden(10), hidden(0), hidden(10)])
  })

  it('keeps a game at its own frame rate while a view or a frame stream shows it, and for the delay after', async () => {
    const { run, project } = await start({ game: { displayServer: 'embedded' } }, HIDDEN)
    const hide = run.show()
    const leave = run.subscribeFrames({ frame: () => {}, end: () => {} })
    await run.started()
    await tick(400)
    hide()
    hide()
    await tick(400)
    // Views keep the frame rate, but only a display keeps the game presenting.
    expect(await paces(project)).toEqual([hidden(0)])
    leave()
    const left = performance.now()
    await until(async () => (await paces(project)).length === 2)
    expect(performance.now() - left).toBeGreaterThanOrEqual(140)
    const shown = run.show()
    await until(async () => (await paces(project)).length === 3)
    expect(await paces(project)).toEqual([hidden(0), hidden(10), hidden(0)])
    shown()
  })

  it('presents a windowless game\'s frames only while a display shows it, which also counts as a view', async () => {
    const early = await start({ game: { displayServer: 'embedded' } }, HIDDEN)
    const shown = early.run.display()
    await early.run.started()
    await tick(400)
    // A display from the start keeps the game presenting and at its own frame rate, so nothing changes.
    expect(await paces(early.project)).toEqual([])
    shown()
    shown()
    await until(async () => (await paces(early.project)).length === 2)
    expect(await paces(early.project)).toEqual([hidden(0), hidden(10)])
    const again = early.run.display()
    await until(async () => (await paces(early.project)).length === 3)
    expect((await paces(early.project))[2]).toEqual({ maxFps: 0, present: true })
    again()
  })

  it('leaves a game with a window at its own frame rate and presenting, and paces only presentation when the hidden frame rate is 0', async () => {
    const windowed = await running({ game: { displayServer: 'macos' } }, HIDDEN)
    const off = await running({ game: { displayServer: 'embedded' } }, { hidden: { fps: 0, delayMs: 0 } })
    await tick(400)
    expect(await paces(windowed.project)).toEqual([])
    expect(await paces(off.project)).toEqual([hidden(0)])
  })

  it('warns about a refused frame rate request', async () => {
    const failing = await running({ game: { displayServer: 'embedded', replies: { pace: 'error' } } }, { hidden: { fps: 10, delayMs: 0 } })
    await until(() => failing.warnings.length > 0)
    expect(failing.warnings[0]).toBe('Godot frame rate request failed: fake pace failure')
  })
})

posix('audio captures', () => {
  it('captures the mix for the requested seconds as interleaved stereo samples, which follow the answer', async () => {
    const { run, project } = await running({ game: {} })
    const { meta, samples } = await run.audio(0.5, signal)
    expect(meta).toMatchObject({ sampleRate: 44100, channels: 2, frames: 22050, driver: 'Dummy', timedOut: false, cancelled: false })
    expect(samples).toHaveLength(44100)
    expect(samples[2]).toBe(samples[3])
    expect(Math.max(...samples.subarray(0, 400))).toBeCloseTo(0.5, 2)
    // The capture's real-time limit is its seconds plus requestTimeoutMs.
    expect((await fakeRequests(project)).find(request => request.type === 'audio')).toMatchObject({ seconds: 0.5, timeoutMs: 5500 })
  })

  it('ends a capture early on stop and keeps what it captured, and abandons it on cancellation', async () => {
    const { run, project } = await running({ game: { replies: { audio: 'untilCancel' } } })
    const stop = new AbortController()
    const capture = run.audio(10, signal, stop.signal)
    await until(async () => (await fakeRequests(project)).some(request => request.type === 'audio'))
    stop.abort()
    const { meta, samples } = await capture
    expect(meta).toMatchObject({ cancelled: true, frames: 4410 })
    expect(samples).toHaveLength(8820)
    const request = (await fakeRequests(project)).find(entry => entry.type === 'audio')
    expect((await fakeRequests(project)).find(entry => entry.type === 'cancel')).toMatchObject({ request: request?.id })
    const abandoned = new AbortController()
    const lost = run.audio(10, abandoned.signal)
    abandoned.abort(new Error('the call ended'))
    await expect(lost).rejects.toThrow('the call ended')
  })

  it('ends a capture whose stop came before it, and cancels one only once that its caller abandoned at the same time', async () => {
    const { run, project } = await running({ game: { replies: { audio: 'untilCancel' } } })
    const stopped = AbortSignal.abort()
    expect((await run.audio(10, signal, stopped)).meta).toMatchObject({ cancelled: true })
    const abandoned = new AbortController()
    const lost = run.audio(10, abandoned.signal, stopped)
    abandoned.abort(new Error('the call ended'))
    await expect(lost).rejects.toThrow('the call ended')
    await run.evaluate('x', undefined, signal)
    expect((await fakeRequests(project)).filter(request => request.type === 'cancel')).toHaveLength(2)
  })
})

posix('recordings', () => {
  const params = { fps: 30, maxWidth: 64, quality: 0.9, frameStep: 0, frameMs: 0, frames: 0, seconds: 5 }

  it('gives each recording its own frames until it stops, at once or at its end', async () => {
    const { run, project } = await running({ game: {} })
    const frames: string[] = []
    const sink = { frame: (frame: HarnessRecordFrame) => { frames.push(`${String(frame.recording)} ${String(frame.index)} ${String(frame.timeMs)} ${frame.image.toString('latin1')}`) } }
    await run.startRecording(7, params, sink, signal)
    const report = { recording: 7, frames: 2, skipped: 0, seconds: 0.5, width: 64, height: 36 }
    expect(await run.stopRecording(7, signal)).toEqual(report)
    expect(frames).toEqual(['7 0 0 RECORDED0', '7 1 500 RECORDED1'])
    expect(await run.stopRecording(7, signal, true)).toEqual(report)
    expect((await fakeRequests(project)).filter(request => request.type === 'record')).toMatchObject([
      { action: 'start', recording: 7, ...params }, { action: 'stop', recording: 7 }, { action: 'stop', recording: 7, wait: true },
    ])
  })

  it('takes no frames for a recording that the game refused to start', async () => {
    const { run } = await running({ game: { replies: { record: 'error' } } })
    const sink = { frame: () => { throw new Error('unexpected frame') } }
    await expect(run.startRecording(1, params, sink, signal)).rejects.toThrow('fake record failure')
    await expect(run.stopRecording(1, signal)).rejects.toThrow('fake record failure')
  })
})

posix('user input', () => {
  it('sends one batch at a time, merging motion and trimming the backlog', async () => {
    const { run, project } = await running({ game: {} })
    run.sendUserInput([{ kind: 'key', key: 'W', pressed: true }, { wait: 0.2 }])
    run.sendUserInput([{ kind: 'mouse_motion', x: 1, y: 1, dx: 1 }, { kind: 'mouse_motion', x: 2, y: 3, dy: 2 }, { kind: 'key', key: 'W', pressed: false }])
    run.sendUserInput([{ kind: 'mouse_motion', x: 4, y: 4, dy: 1 }, { kind: 'mouse_motion', x: 5, y: 5, dx: 3 }])
    await until(async () => (await fakeRequests(project)).filter(request => request.type === 'input').length === 2)
    const inputs = (await fakeRequests(project)).filter(request => request.type === 'input')
    // Game tab input carries no real-time limit, so a batch behind an agent sequence still delivers its releases.
    expect(inputs.map(request => 'timeoutMs' in request)).toEqual([false, false])
    expect(inputs[1]?.events).toEqual([
      { kind: 'mouse_motion', x: 2, y: 3, dx: 1, dy: 2 },
      { kind: 'key', key: 'W', pressed: false },
      { kind: 'mouse_motion', x: 5, y: 5, dx: 3, dy: 1 },
    ])
    run.sendUserInput([{ wait: 0.2 }])
    const flood: GodotInputEvent[] = Array.from({ length: MAX_INPUT_EVENTS + 20 }, (_, index) => ({ kind: 'key', keycode: index + 1, pressed: true }))
    run.sendUserInput(flood)
    await until(async () => (await fakeRequests(project)).filter(request => request.type === 'input').length === 4)
    const last = (await fakeRequests(project)).filter(request => request.type === 'input')[3]?.events as GodotInputEvent[]
    expect(last).toHaveLength(MAX_INPUT_EVENTS)
    expect(last[0]).toEqual({ kind: 'key', keycode: 21, pressed: true })
  })

  it('warns about rejected input only while the run lives', async () => {
    const { run, warnings } = await running({ game: {} })
    run.sendUserInput([{ kind: 'key', key: 'BadKey', pressed: true }])
    await until(() => warnings.length > 0)
    expect(warnings).toEqual(['Godot rejected user input: unknown key BadKey'])
    run.sendUserInput([{ wait: 2 }])
    await run.stop()
    expect(warnings).toHaveLength(1)
    expect(() => { run.sendUserInput([{ wait: 0 }]) }).toThrow('The game is no longer running.')
  })
})

posix('ending', () => {
  it('reports a crash with the output after the connection closed', async () => {
    const { run } = await running({ game: { exitOn: { type: 'eval', code: 3, closeFirst: true, stderr: 'ERROR: boom\nhandle_crash: Program crashed\n' } } })
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(GodotRunStateError)
    await run.whenEnded()
    expect(run.view()).toMatchObject({ phase: 'crashed', exitCode: 3 })
    expect(run.view().message).toBe('The game crashed (exit code 3).\nLast output:\nERROR: boom\nhandle_crash: Program crashed')
    expect(run.logs.last(2)).toMatchObject([{ source: 'process', level: 'error', message: 'boom' }, { source: 'process', level: 'stderr', message: 'handle_crash: Program crashed' }])
  })

  it.each([
    [{ code: 4, closeFirst: true, stdout: 'only stdout\n' }, 'The game crashed (exit code 4).\nLast output:\nonly stdout'],
    [{ code: 5, closeFirst: true }, 'The game crashed (exit code 5).'],
    [{ signal: 'SIGKILL' }, 'The game crashed (signal SIGKILL).'],
  ])('quotes the available output of a crash: %j', async (exit, message) => {
    const { run } = await running({ game: { exitOn: { type: 'eval', ...exit } } })
    await run.evaluate('x', undefined, signal).catch(() => {})
    await run.whenEnded()
    expect(run.view()).toMatchObject({ phase: 'crashed', message })
  })

  it('ends as exited when the game quits by itself, even while another process holds its connection', async () => {
    const closing = await running({ game: { exitOn: { type: 'eval', code: 0, closeFirst: true } } })
    await closing.run.evaluate('x', undefined, signal).catch(() => {})
    await closing.run.whenEnded()
    expect(closing.run.view()).toMatchObject({ phase: 'exited', exitCode: 0 })
    expect(closing.run.view().message).toBeUndefined()
    await closing.run.stop()
    const held = await running({ game: { exitOn: { type: 'eval', code: 0, holdSocket: true } } })
    await held.run.evaluate('x', undefined, signal).catch(() => {})
    await held.run.whenEnded()
    expect(held.run.view()).toMatchObject({ phase: 'exited', exitCode: 0 })
  })

  it('keeps a crash that a stop follows while another process holds the connection, and takes no requests meanwhile', async () => {
    const exited = Promise.withResolvers<undefined>()
    // The game crashes on a request of the run's own, so nothing uses it.
    const { run } = await start(
      { game: { displayServer: 'embedded', exitOn: { type: 'pace', code: 3, holdSocket: true, stderr: 'ERROR: boom\n' } } },
      { windowless: true, hidden: { fps: 10, delayMs: 0 }, stopGraceMs: 500 },
      { subprocess: watched(() => { exited.resolve(undefined) }) },
    )
    await run.started()
    await exited.promise
    await tick()
    expect.soft(run.connected).toBe(false)
    expect.soft(run.idleSince()).toBeUndefined()
    const refused = run.evaluate('x', undefined, signal)
    const stopping = run.stop()
    await expect.soft(refused).rejects.toThrow(new GodotRunStateError('The game is no longer running.'))
    expect.soft(run.terminal).toBe(false)
    await stopping
    expect(run.view()).toMatchObject({ phase: 'crashed', exitCode: 3, message: 'The game crashed (exit code 3).\nLast output:\nERROR: boom' })
  })

  it('reports no silence of a game whose process exited while another process holds its connection', async () => {
    // The game sends its status until it crashes, a tenth of a second after the request.
    const { run } = await running(
      { game: { statusIntervalMs: 40, exitOn: { type: 'eval', code: 3, holdSocket: true } } },
      { requestTimeoutMs: 1500, stopGraceMs: 2200 },
    )
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(new GodotRunStateError('The game is no longer running.'))
    expect(run.view()).toMatchObject({ phase: 'crashed', exitCode: 3, message: 'The game crashed (exit code 3).' })
  })

  it.each([
    ['window', 'The game\'s window was closed, which quit the game.'],
    ['game', 'The game quit by itself, as its code does with get_tree().quit(), such as on Escape or a Quit button.'],
  ])('says why a game that quit without a stop request ended: %s', async (cause, message) => {
    const { run } = await running({ game: { selfExitAfterMs: 300, exitCause: cause, replies: { wait: 'none' } } })
    await expect(run.wait({ seconds: 5 }, signal)).rejects.toThrow(new GodotRunStateError(message))
    await run.whenEnded()
    expect(run.view()).toMatchObject({ phase: 'exited', exitCode: 0, message })
  })

  it('reads the last logs and the reason to quit that the connection holds once the game exited, also while reading was held', async () => {
    const { run } = await running({
      game: { selfExitAfterMs: 300, exitCause: 'window', exitLogs: [{ level: 'stdout', message: 'saved the game', time_ms: 5 }] },
    })
    // A recording holds reading, and never releases it.
    run.holdReading()
    await run.whenEnded()
    expect(run.view()).toMatchObject({ phase: 'exited', exitCode: 0, message: 'The game\'s window was closed, which quit the game.' })
    expect(run.logs.filter(entry => entry.message === 'saved the game')).toHaveLength(1)
  })

  it('gives no reason for a game that quit without saying why, or that the Host stopped', async () => {
    const silent = await running({ game: { selfExitAfterMs: 100, exitCause: 'none' } })
    await silent.run.whenEnded()
    expect(silent.run.view()).toMatchObject({ phase: 'exited', exitCode: 0 })
    expect(silent.run.view().message).toBeUndefined()
    const stopped = await running({ game: {} })
    await stopped.run.stop()
    expect(stopped.run.view()).toMatchObject({ phase: 'exited' })
    expect(stopped.run.view().message).toBeUndefined()
  })

  it('stops a game that closes its connection without exiting', async () => {
    const { run } = await running({ game: { closeOn: 'eval', onHostClose: 'linger' } }, { stopGraceMs: 200 })
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow('The game closed its connection to the Host.')
    await run.whenEnded()
    expect(run.view()).toMatchObject({ phase: 'crashed', signal: 'SIGTERM', message: 'The game closed its connection without exiting and was stopped after 0.2 s.' })
  })

  it('survives a reset connection', async () => {
    const { run } = await running({ game: { resetOn: 'eval', exitAfterReset: 0 } })
    await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(GodotRunStateError)
    await run.whenEnded()
    expect(run.view().phase).toBe('exited')
  })

  it('logs a protocol violation after the handshake and ends the run', async () => {
    const { run } = await running({ game: { garbageAfterHello: true } })
    await run.whenEnded()
    expect(run.logs.filter(entry => entry.source === 'process')).toMatchObject([{ level: 'error', message: expect.stringContaining('The game harness sent an invalid message') as string }])
  })

  it('accepts no requests once a stop began, also while a frozen game outlives the stop', async () => {
    const hold = new AbortController()
    const aborted = Promise.withResolvers<undefined>()
    const failures: unknown[] = []
    const fail = (error: unknown): void => { failures.push(error) }
    process.on('unhandledRejection', fail)
    process.on('uncaughtException', fail)
    try {
      const { run, warnings } = await start(
        { game: { onQuit: 'ignore', replies: { input: 'none' } } },
        { stopGraceMs: 100 },
        { subprocess: outliving(hold.signal, () => { aborted.resolve(undefined) }) },
      )
      await run.started()
      const frames = new AbortController()
      const reader = frameStream(run, frames).getReader()
      await reader.read()
      run.sendUserInput([{ kind: 'key', key: 'W', pressed: true }])
      run.sendUserInput([{ kind: 'key', key: 'W', pressed: false }])
      const stopping = run.stop()
      expect(run.connected).toBe(false)
      expect(() => { run.sendUserInput([{ wait: 0 }]) }).toThrow(new GodotRunStateError('The game is stopping.'))
      await expect(run.evaluate('x', undefined, signal)).rejects.toThrow(new GodotRunStateError('The game is stopping.'))
      // After the quit grace the run aborts the queued input; the game still holds its connection.
      await aborted.promise
      await tick()
      frames.abort()
      expect(await reader.read()).toEqual({ done: true, value: undefined })
      hold.abort()
      await stopping
      await tick(50)
      expect(failures).toEqual([])
      expect(warnings).toEqual([])
      expect(run.view().phase).toBe('exited')
    } finally {
      hold.abort()
      process.off('unhandledRejection', fail)
      process.off('uncaughtException', fail)
    }
  })

  it('terminates a game that ignores quit, and stops only once', async () => {
    const { run } = await running({ game: { onQuit: 'ignore' } }, { stopGraceMs: 200 })
    const first = run.stop()
    expect(run.stop()).toBe(first)
    await first
    expect(run.view()).toMatchObject({ phase: 'exited', signal: 'SIGTERM' })
    expect(run.terminal).toBe(true)
    expect(run.connected).toBe(false)
    await run.stop()
  })

  it('ends a game that is busy in one frame without waiting first for it to quit', async () => {
    const { run, project } = await running({ game: { busy: { on: 'wait' } } }, { stopGraceMs: 4000 })
    const waiting = run.wait({ seconds: 5 }, signal)
    await Promise.all([
      expect(waiting).rejects.toThrow(GodotRunStateError),
      until(() => run.busyFrame !== undefined).then(async () => {
        const stopped = Date.now()
        await run.stop()
        expect(Date.now() - stopped).toBeLessThan(3000)
      }),
    ])
    expect(run.view()).toMatchObject({ phase: 'exited', signal: 'SIGTERM' })
    expect((await fakeRequests(project)).some(request => request.type === 'quit')).toBe(false)
  })

  it('reports a project without a name', async () => {
    const { run, project } = await start({ game: {} }, path => ({ project: { dir: path } }))
    await run.started()
    expect(run.view()).not.toHaveProperty('projectName')
    expect(run.project.dir).toBe(project)
    expect(run.revision).toBeGreaterThan(0)
  })
})
