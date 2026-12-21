/**
 * `run_script` runs: one process per run with its own folder, output log, files, Blender user folder, and folder for
 * temporary files; the runs of every call within the server's places, their time limits, and the computer's available
 * memory; cancellation and shutdown, also of runs whose output processes outside their process groups hold open; and
 * the call folders kept. A Node stand-in plays the worker script's script mode.
 */
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signalProcessGroup, type MachineResources } from '@deepseek-ai/dsh-app-mcp'
import type { ScriptLaunch } from '../src/environment.ts'
import { BlenderScriptError, BlenderScripts, runFolderName, type ScriptCall, type ScriptCallReport } from '../src/scripts.ts'
import type { BlenderServerOptions } from '../src/types.ts'

vi.mock('@deepseek-ai/dsh-app-mcp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@deepseek-ai/dsh-app-mcp')>()
  return { ...actual, signalProcessGroup: vi.fn(actual.signalProcessGroup) }
})

const FAKE_RUN = fileURLToPath(new URL('fixtures/fake-run.mjs', import.meta.url))
const GiB = 1024 ** 3
/** Whether file permissions keep this process from deleting files, which they do not for root or on Windows. */
const permissionsHold = process.platform !== 'win32' && process.getuid?.() !== 0

let root = ''
let dataRoot = ''
let project = ''
/** Processes that runs left in sessions of their own, which the server never signals; each test ends them. */
const escapees: number[] = []
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-blender-scripts-'))
  dataRoot = join(root, 'data')
  project = join(root, 'game', 'tools')
  await mkdir(project, { recursive: true })
})
afterEach(async () => {
  for (const pid of escapees.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch (_gone) {
      // ESRCH: the process already ended.
    }
  }
  await rm(root, { recursive: true, force: true })
})

/** Whether a process with the id exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (_gone) {
    // ESRCH: no process has the id.
    return false
  }
  return true
}

function options(overrides: Partial<BlenderServerOptions> = {}): BlenderServerOptions {
  return {
    dataRoot, backend: 'auto', bpyVersion: '5.2.3', pythonVersion: '3.13', uvPath: '', blenderPath: '', startupTimeoutMs: 30_000, firstStartupTimeoutMs: 180_000,
    requestTimeoutMs: 600_000, toolCallTimeoutMs: 900_000, graceMs: 3000, maxLogBytes: 65_536, maxWorkers: 4, workerMemoryBytes: 0,
    workerCores: 0, minAvailableMemoryBytes: 0, workerIdleTimeoutMs: 600_000, workerReclaimIdleMs: 120_000, addonStore: '', maxScripts: 2,
    scriptMemoryBytes: 0, scriptCores: 0, keptScriptResults: 20, scriptLogBytes: 1024 * 1024, executePreviewEdge: 512,
    executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000,
    modelUploads: false,
    runtimeDownload: true, runtimeVersion: '5.2.3-wasd.1', runtimeManifestUrl: 'https://example.test/manifest.json', runtimeManifestSha256: 'a'.repeat(64), ...overrides,
  }
}

function machine(available = 8 * GiB): MachineResources {
  return { totalMemoryBytes: 16 * GiB, cores: 8, availableMemoryBytes: () => available }
}

const LAUNCH: ScriptLaunch = {
  backend: 'bpy', shipped: true, repair: '', argv: [process.execPath, FAKE_RUN], env: { PATH: process.env.PATH ?? '' }, notes: ['Unpacked bpy.'],
  loadMs: 0, loaded: () => {},
}

function scripts(overrides: Partial<BlenderServerOptions> = {}, resources = machine()): BlenderScripts {
  return new BlenderScripts(options(overrides), { launch: async () => LAUNCH, machine: resources })
}

/** Write a plan for the stand-in as the script file, and return its path. */
async function plan(name: string, value: object): Promise<string> {
  const path = join(project, name)
  await writeFile(path, JSON.stringify(value))
  return path
}

function call(script: string, fields: Partial<ScriptCall> = {}): ScriptCall {
  return { script, runs: [{ args: [] }], timeoutMs: 30_000, callTimeoutMs: 60_000, ...fields }
}

async function received(folder: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(folder, 'files', 'received.json'), 'utf8')) as Record<string, unknown>
}

const signal = (): AbortSignal => new AbortController().signal

/** What the first run of the only call under `dataRoot` received, once its process has ended and been reaped. */
async function endedRun(): Promise<Record<string, unknown>> {
  const calls = join(dataRoot, 'script-runs')
  for (let tries = 0; tries < 400; tries += 1) {
    const [folder] = existsSync(calls) ? await readdir(calls) : []
    const file = folder === undefined ? '' : join(calls, folder, '1', 'files', 'received.json')
    let got: Record<string, unknown> | undefined
    try {
      got = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    } catch (_notYet) {
      // ENOENT or a SyntaxError: the run has not written the file, or is still writing it.
    }
    if (got !== undefined && !alive(got.pid as number)) return got
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error('The run did not end.')
}

describe('runFolderName', () => {
  it('keeps letters, digits, dots, underscores, and dashes of at most 40 characters', () => {
    expect(runFolderName('walk cycle/v2')).toBe('walk-cycle-v2')
    expect(runFolderName('..hidden..')).toBe('hidden')
    expect(runFolderName('???')).toBe('')
    expect(runFolderName('a'.repeat(39) + '-b')).toBe('a'.repeat(39))
  })
})

describe('BlenderScripts', () => {
  it('runs one run in the script\'s folder with its own files and Blender user folder, and keeps its output', async () => {
    const script = await plan('bake.json', { print: ['loading', '', 'baked 3 clips'], printError: ['warning: slow'], files: { 'clips/walk.json': '{}' } })
    const blend = join(project, 'hero.blend')
    await writeFile(blend, '')
    const report = await scripts().run(call(script, { blend, runs: [{ args: ['--fps', '30'] }] }), signal())
    const run = report.runs[0]!
    expect(report).toMatchObject({ script, blend, runtime: 'the bpy module that WASD Engine ships', parallel: 1, notes: ['Unpacked bpy.'] })
    expect(run).toMatchObject({
      args: ['--fps', '30'], status: 'finished', exitCode: 0, limitMs: 30_000, lastLine: 'warning: slow', files: ['clips/walk.json', 'received.json'], totalFiles: 2,
    })
    expect(run.folder).toBe(join(report.resultsDir, '1'))
    expect(report.resultsDir.startsWith(join(dataRoot, 'script-runs'))).toBe(true)
    expect(report.output).toBe('loading\n\nbaked 3 clips\nwarning: slow')
    expect(report.omittedLines).toBe(0)
    expect(await received(run.folder)).toMatchObject({
      args: ['--fps', '30'], cwd: await realpath(project), blend, script, user: join(run.folder, 'blender-user'), userExists: true, pipe: true,
      threads: null,
    })
    // The Blender user folder goes with the run; the log and the summary stay.
    expect(existsSync(join(run.folder, 'blender-user'))).toBe(false)
    expect(await readFile(join(run.folder, 'output.log'), 'utf8')).toBe('loading\n\nbaked 3 clips\nwarning: slow\n')
    expect(JSON.parse(await readFile(join(report.resultsDir, 'summary.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(report)))
  })

  it('runs named runs at most as many at once as its places allow, each with its own status', async () => {
    const log = join(root, 'order.log')
    const script = await plan('batch.json', {
      log,
      runs: {
        a: { sleepMs: 300 }, b: { sleepMs: 300 }, c: { exit: 3, print: ['Traceback (most recent call last):', 'ValueError: bad clip'] },
        d: { signal: 'SIGKILL' }, e: { sleepMs: 5000 },
      },
    })
    const runner = scripts({ maxScripts: 2 })
    expect(runner.limit).toBe(2)
    const report = await runner.run(call(script, {
      timeoutMs: 1500,
      runs: [{ args: ['a'], name: 'walk cycle' }, { args: ['b'] }, { args: ['c'], name: '!!' }, { args: ['d'] }, { args: ['e'], name: 'slow' }],
    }), signal())
    expect(report.parallel).toBe(2)
    expect(report.output).toBeUndefined()
    expect(report.runs.map(run => run.folder.slice(report.resultsDir.length + 1))).toEqual(['1-walk-cycle', '2', '3', '4', '5-slow'])
    expect(report.runs.map(run => run.status)).toEqual(['finished', 'finished', 'failed', 'failed', 'timed-out'])
    expect(report.runs[0]).toMatchObject({ name: 'walk cycle', args: ['a'], exitCode: 0 })
    expect(report.runs[2]).toMatchObject({ exitCode: 3, lastLine: 'ValueError: bad clip' })
    expect(report.runs[3]).toMatchObject({ signal: 'SIGKILL' })
    expect(report.runs[3]!.exitCode).toBeUndefined()
    expect(report.runs[4]!.exitCode).toBeUndefined()
    expect(report.runs[4]!.signal).toBeUndefined()
    // Never more than two runs between a start and an end.
    let running = 0
    let most = 0
    for (const line of (await readFile(log, 'utf8')).trim().split('\n').sort((x, y) => Number(x.split(' ')[2]) - Number(y.split(' ')[2]))) {
      running += line.startsWith('start') ? 1 : -1
      most = Math.max(most, running)
    }
    expect(most).toBe(2)
  })

  it('shares its places among calls, so one place runs one run of any call at a time', async () => {
    const log = join(root, 'calls.log')
    const script = await plan('slow.json', { log, sleepMs: 300 })
    const runner = scripts({ maxScripts: 1 })
    const [first, second] = await Promise.all([
      runner.run(call(script, { runs: [{ args: ['one'] }] }), signal()),
      runner.run(call(script, { runs: [{ args: ['two'] }] }), signal()),
    ])
    expect([first.runs[0]!.status, second.runs[0]!.status]).toEqual(['finished', 'finished'])
    // Each call reaches the places once its files are checked and its folder exists, so either may run first.
    const events = (await readFile(log, 'utf8')).trim().split('\n').map(line => line.split(' ').slice(0, 2).join(' '))
    const earlier = events[0]?.split(' ')[1] ?? ''
    const later = earlier === 'one' ? 'two' : 'one'
    expect(events).toEqual([`start ${earlier}`, `end ${earlier}`, `start ${later}`, `end ${later}`])
  })

  it('starts no run after the call\'s time ran out and stops the runs that still run then', async () => {
    const script = await plan('long.json', { sleepMs: 5000 })
    const started = Date.now()
    const report = await scripts({ maxScripts: 1 }).run(call(script, { callTimeoutMs: 800, runs: [{ args: [] }, { args: [] }] }), signal())
    expect(Date.now() - started).toBeLessThan(4000)
    expect(report.runs.map(run => run.status)).toEqual(['timed-out', 'not-started'])
    // The run started with what was left of the call's time as its limit.
    expect(report.runs[0]!.limitMs).toBeGreaterThan(0)
    expect(report.runs[0]!.limitMs).toBeLessThanOrEqual(800)
    expect(report.runs[1]).toMatchObject({
      reason: 'The call\'s 1 seconds ran out before the run could start.', durationMs: 0, limitMs: 0, files: [], totalFiles: 0,
    })
  })

  it('counts the call\'s time from startedAt when the call names it', async () => {
    const script = await plan('long.json', { sleepMs: 5000 })
    const started = Date.now()
    const report = await scripts({ maxScripts: 1 }).run(call(script, {
      callTimeoutMs: 60_000, startedAt: started - 59_200, runs: [{ args: [] }, { args: [] }],
    }), signal())
    expect(Date.now() - started).toBeLessThan(4000)
    expect(report.runs.map(run => run.status)).toEqual(['timed-out', 'not-started'])
    expect(report.runs[0]!.limitMs).toBeLessThanOrEqual(800)
    expect(report.runs[1]).toMatchObject({ reason: 'The call\'s 60 seconds ran out before the run could start.' })
  })

  it('gives each run its launch\'s time to load Blender first beyond its time limit, within the call\'s, and records each run that ended', async () => {
    const script = await plan('ok.json', {})
    const loaded = vi.fn()
    const launch: ScriptLaunch = { ...LAUNCH, loadMs: 20_000, loaded }
    const runner = new BlenderScripts(options(), { launch: async () => launch, machine: machine() })
    const report = await runner.run(call(script, { runs: [{ args: [] }, { args: [] }] }), signal())
    expect(report.runs.map(run => [run.status, run.limitMs, run.loadMs])).toEqual([['finished', 50_000, 20_000], ['finished', 50_000, 20_000]])
    expect(loaded).toHaveBeenCalledTimes(2)
    const capped = await runner.run(call(script, { callTimeoutMs: 40_000 }), signal())
    expect(capped.runs[0]!.limitMs).toBeGreaterThan(39_000)
    expect(capped.runs[0]!.limitMs).toBeLessThanOrEqual(40_000)
    // A run that does not start loads nothing.
    const short = new BlenderScripts(options({ minAvailableMemoryBytes: GiB }), { launch: async () => launch, machine: machine(GiB / 2) })
    expect((await short.run(call(script), signal())).runs[0]!.status).toBe('not-started')
    expect(loaded).toHaveBeenCalledTimes(3)
    // A launch without time to load gives each run the call's time limit alone.
    const plain = await scripts().run(call(script), signal())
    expect(plain.runs[0]!.limitMs).toBe(30_000)
    expect(plain.runs[0]!.loadMs).toBeUndefined()
  })

  it('gives each run scriptCores threads for the model library when scriptCores is above 0', async () => {
    const script = await plan('threads.json', {})
    const report = await scripts({ scriptCores: 3 }).run(call(script), signal())
    expect(await received(report.runs[0]!.folder)).toMatchObject({ threads: '3' })
  })

  it('stops waiting for a place at the call\'s deadline while another call holds every place, and reports its runs', async () => {
    const quick = await plan('quick.json', {})
    const slow = await plan('slow.json', { sleepMs: 4000 })
    const runner = scripts({ maxScripts: 1 })
    const holder = new AbortController()
    const holding = runner.run(call(slow), holder.signal)
    // The other call takes the only place first.
    await new Promise(resolve => setTimeout(resolve, 300))
    const started = Date.now()
    const report = await runner.run(call(quick, { callTimeoutMs: 600, runs: [{ args: [], name: 'first' }, { args: [] }] }), signal())
    expect(Date.now() - started).toBeLessThan(2500)
    expect(report.runs.map(run => run.status)).toEqual(['not-started', 'not-started'])
    expect(report.runs[0]).toMatchObject({ name: 'first', reason: 'The call\'s 1 seconds ran out before the run could start.', durationMs: 0 })
    expect(JSON.parse(await readFile(join(report.resultsDir, 'summary.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(report)))
    // The call that held the place goes on to its end, and cancelling it still cancels it.
    holder.abort(new Error('done with the test'))
    await expect(holding).rejects.toThrow('done with the test')
  })

  it('starts no run while the computer has less memory available than a worker start needs', async () => {
    const script = await plan('any.json', {})
    const report = await scripts({ minAvailableMemoryBytes: GiB }, machine(GiB / 2)).run(call(script), signal())
    expect(report.runs[0]).toMatchObject({ status: 'not-started' })
    expect(report.runs[0]!.reason)
      .toMatch(/^The computer has 512\.0 MiB of memory available, less than the 1\.0 GiB that starting a Blender script run needs/u)
    expect(report.output).toBeUndefined()
  })

  it('sizes its places by the computer\'s memory and processors', () => {
    expect(scripts({ maxScripts: 8, scriptMemoryBytes: 2 * GiB, scriptCores: 2 }).limit).toBe(4)
    expect(scripts({ maxScripts: 8, scriptMemoryBytes: 4 * GiB, scriptCores: 0 }).limit).toBe(4)
    expect(scripts({ maxScripts: 3, scriptMemoryBytes: 0, scriptCores: 0 }).limit).toBe(3)
  })

  it('cuts output.log at scriptLogBytes and says so, and keeps the end of the output in the report', async () => {
    const script = await plan('loud.json', { bytes: 5000, print: ['', 'last line'] })
    const report = await scripts({ scriptLogBytes: 1000 }).run(call(script), signal())
    const log = await readFile(join(report.runs[0]!.folder, 'output.log'), 'utf8')
    expect(log).toBe(`${'x'.repeat(1000)}\n[WASD Engine left out the output after its first 1000 bytes.]\n`)
    expect(report.runs[0]).toMatchObject({ status: 'finished', outputCut: true, lastLine: 'last line' })
    expect(report.output?.endsWith('\nlast line')).toBe(true)
  })

  it('stops the processes that a run left running once it exits', async () => {
    const script = await plan('orphan.json', { orphan: true })
    const started = Date.now()
    const report = await scripts().run(call(script), signal())
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(report.runs[0]!.status).toBe('finished')
    const orphan = (await received(report.runs[0]!.folder)).orphan as number
    expect(() => process.kill(orphan, 0)).toThrow()
  })

  it('stops its runs when the call is cancelled, and settles once every run\'s process has ended', async () => {
    const script = await plan('wait.json', { sleepMs: 30_000 })
    const controller = new AbortController()
    const started = Date.now()
    const running = scripts().run(call(script, { runs: [{ args: [] }, { args: [] }, { args: [] }] }), controller.signal)
    const calls = join(dataRoot, 'script-runs')
    // Cancel once both places run.
    for (let tries = 0; tries < 100; tries += 1) {
      const folders = existsSync(calls) ? await readdir(calls) : []
      if (folders.length === 1 && ['1', '2'].every(run => existsSync(join(calls, folders[0]!, run, 'files', 'received.json')))) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    controller.abort(new Error('cancelled by the agent'))
    await expect(running).rejects.toThrow('cancelled by the agent')
    expect(Date.now() - started).toBeLessThan(10_000)
    const [folder = ''] = await readdir(calls)
    const pids = await Promise.all(['1', '2'].map(async run => (await received(join(calls, folder, run))).pid as number))
    for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow()
    expect(existsSync(join(calls, folder, '3'))).toBe(false)
  })

  it('stops its runs and refuses calls after close', async () => {
    const script = await plan('wait.json', { sleepMs: 30_000 })
    const runner = scripts()
    const running = runner.run(call(script), signal())
    await new Promise(resolve => setTimeout(resolve, 300))
    runner.close()
    expect((await running).runs[0]).toMatchObject({ status: 'failed', signal: 'SIGKILL' })
    await expect(runner.run(call(script), signal())).rejects.toThrow(new BlenderScriptError('The Blender server is shutting down.'))
  })

  it('refuses a missing script or .blend file before it prepares Blender', async () => {
    let launched = 0
    const runner = new BlenderScripts(options(), { launch: async () => { launched += 1; return LAUNCH }, machine: machine() })
    await expect(runner.run(call(join(project, 'missing.py')), signal())).rejects.toThrow(`The script ${join(project, 'missing.py')} does not exist.`)
    await expect(runner.run(call(project), signal())).rejects.toThrow(`The script ${project} is not a file.`)
    const script = await plan('ok.json', {})
    await expect(runner.run(call(script, { blend: join(project, 'gone.blend') }), signal())).rejects.toThrow(/^The \.blend file .* does not exist\.$/u)
    expect(launched).toBe(0)
  })

  it('says why a run could not start', async () => {
    const script = await plan('ok.json', {})
    const missing: ScriptLaunch = { ...LAUNCH, argv: [join(root, 'no-such-blender')] }
    const report = await new BlenderScripts(options(), { launch: async () => missing, machine: machine() }).run(call(script), signal())
    expect(report.runs[0]).toMatchObject({ status: 'not-started' })
    expect(report.runs[0]!.reason).toMatch(/^The run could not start: spawn .*no-such-blender ENOENT$/u)
  })

  it('gives each run its own folder for temporary files, which goes with the run also when the run is stopped', async () => {
    const script = await plan('temp.json', { runs: { quick: { tempFile: true }, slow: { tempFile: true, sleepMs: 30_000 } } })
    const report = await scripts().run(call(script, { timeoutMs: 1500, runs: [{ args: ['quick'] }, { args: ['slow'] }] }), signal())
    expect(report.runs.map(run => run.status)).toEqual(['finished', 'timed-out'])
    for (const run of report.runs) {
      const temp = join(run.folder, 'tmp')
      const got = await received(run.folder)
      try {
        expect(got).toMatchObject({ temp: { TMPDIR: temp, TEMP: temp, TMP: temp }, tempFile: join(temp, `wasd-fake-run-${String(got.pid)}.tmp`) })
        expect(existsSync(temp)).toBe(false)
      } finally {
        await rm(got.tempFile as string, { force: true })
      }
    }
  })

  it.skipIf(!permissionsHold)('reports a run whose Blender user folder it cannot delete as the run ended, and leaves the folder', async () => {
    const script = await plan('locked.json', { lock: true, print: ['done'] })
    const report = await scripts().run(call(script), signal())
    const locked = join(report.runs[0]!.folder, 'blender-user', 'locked')
    try {
      expect(report.runs[0]).toMatchObject({ status: 'finished', exitCode: 0, lastLine: 'done' })
      expect(existsSync(join(locked, 'held'))).toBe(true)
    } finally {
      await chmod(locked, 0o700)
    }
  })

  it.skipIf(process.platform === 'win32')('ends runs at their time limit while processes outside their process groups hold their output open', async () => {
    const script = await plan('escape.json', { runs: { exits: { escape: 10_000, print: ['done'] }, sleeps: { escape: 10_000, sleepMs: 30_000 } } })
    const started = Date.now()
    const report = await scripts({ graceMs: 200 }).run(call(script, { timeoutMs: 1000, runs: [{ args: ['exits'] }, { args: ['sleeps'] }] }), signal())
    for (const run of report.runs) escapees.push((await received(run.folder)).escaped as number)
    expect(Date.now() - started).toBeLessThan(4000)
    // The run whose process exited before its time limit keeps its exit's status and all of its output.
    expect(report.runs[0]).toMatchObject({ status: 'finished', exitCode: 0, lastLine: 'done' })
    expect(report.runs[1]).toMatchObject({ status: 'timed-out' })
  })

  it.skipIf(process.platform === 'win32')('settles a cancelled call whose run exited while a process outside its process group holds its output open', async () => {
    const script = await plan('escape.json', { escape: 10_000 })
    const controller = new AbortController()
    const running = scripts({ graceMs: 200 }).run(call(script), controller.signal)
    escapees.push((await endedRun()).escaped as number)
    const cancelled = Date.now()
    controller.abort(new Error('cancelled by the agent'))
    await expect(running).rejects.toThrow('cancelled by the agent')
    expect(Date.now() - cancelled).toBeLessThan(2000)
  })

  it.skipIf(process.platform === 'win32')('on close, signals no run whose process exited, and stops waiting for its output', async () => {
    const script = await plan('escape.json', { escape: 10_000 })
    const runner = scripts({ graceMs: 200 })
    const running = runner.run(call(script), signal())
    escapees.push((await endedRun()).escaped as number)
    const signalled = vi.mocked(signalProcessGroup).mock.calls.length
    const closed = Date.now()
    runner.close()
    expect((await running).runs[0]).toMatchObject({ status: 'finished', exitCode: 0 })
    expect(Date.now() - closed).toBeLessThan(2000)
    // A Windows process id is reused soon after its process exits, so signalling it could stop another program.
    expect(vi.mocked(signalProcessGroup).mock.calls.length).toBe(signalled)
  })

  it('keeps the newest keptScriptResults call folders', async () => {
    const script = await plan('quick.json', {})
    const runner = scripts({ keptScriptResults: 2 })
    const reports: ScriptCallReport[] = []
    for (let index = 0; index < 3; index += 1) reports.push(await runner.run(call(script), signal()))
    const left = await readdir(join(dataRoot, 'script-runs'))
    expect(left.sort()).toEqual(reports.slice(1).map(report => report.resultsDir.slice(join(dataRoot, 'script-runs').length + 1)).sort())
  })

  it.skipIf(!permissionsHold)('runs a call while an old call folder cannot be deleted, and leaves the folder to a later call', async () => {
    const calls = join(dataRoot, 'script-runs')
    const locked = join(calls, '20000101T000000000Z-000000', '1', 'locked')
    await mkdir(locked, { recursive: true })
    await writeFile(join(locked, 'held'), '')
    await chmod(locked, 0o500)
    const script = await plan('quick.json', {})
    const runner = scripts({ keptScriptResults: 1 })
    try {
      expect((await runner.run(call(script), signal())).runs[0]).toMatchObject({ status: 'finished' })
      expect(existsSync(join(locked, 'held'))).toBe(true)
    } finally {
      await chmod(locked, 0o700)
    }
    // The later call deletes it, and the folder of the call before, which no call reads any more.
    const later = await runner.run(call(script), signal())
    expect(await readdir(calls)).toEqual([basename(later.resultsDir)])
  })

  it('keeps the folder of a call whose files its caller still reads, and deletes it on a newer call once they are read', async () => {
    const script = await plan('slow-reader.json', { files: { 'report.json': '{"built": true}' } })
    const runner = scripts({ keptScriptResults: 1 })
    const folder = Promise.withResolvers<string>()
    const reading = Promise.withResolvers<undefined>()
    const first = runner.runAndRead(call(script), signal(), async (report) => {
      folder.resolve(report.resultsDir)
      await reading.promise
      return await readFile(join(report.runs[0]!.folder, 'files', 'report.json'), 'utf8')
    })
    const kept = await folder.promise
    await runner.run(call(script), signal())
    expect(existsSync(kept)).toBe(true)
    reading.resolve(undefined)
    expect(await first).toBe('{"built": true}')
    await runner.run(call(script), signal())
    expect(existsSync(kept)).toBe(false)
  })
})
