/**
 * runAppMcpServer in process, bound to injected streams, signals, and exit:
 * option validation, the worker script copy, one fake worker per calling
 * Session behind the definition's tools, setup notes, the tools' budgets,
 * worker starter, options, and stop of their Session's worker, each tool's
 * declaration of what its calls do after a stop that lost the worker's state,
 * and the workers' and the starter's shutdown when the client goes away.
 */
import { EventEmitter } from 'node:events'
import { access, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { runAppMcpServer, type AppMcpServerDefinition, type AppWorkers } from '../src/app-server.ts'
import { FAILURE_CODE_META_KEY } from '../src/failure-code.ts'
import type { AppMcpProcess } from '../src/mcp-server.ts'
import { AppServerOptionFields, encodeServerOptions, parseAppServerOptions, type AppServerOptions } from '../src/options.ts'
import type { AppWorkerScope } from '../src/pool.ts'
import { SESSION_SCOPE_CAPABILITY, SESSION_SCOPE_META_KEY } from '../src/session-scope.ts'
import { defineAppTool, withSetupNotes } from '../src/tools.ts'
import type { JsonObject } from '../src/types.ts'
import { FAKE_WORKER, PipeClientTransport, isAlive, killQuietly, temporaryDirectory, textOf } from './harness.ts'

const TIMEOUT = 60_000

interface FakeOptions extends AppServerOptions {
  readonly greeting: string
}

const FakeOptions = z.strictObject({ ...AppServerOptionFields, greeting: z.string() })

/** The fake worker starter, which tells the tools the greeting it started with and counts its shutdowns. */
interface FakeWorkers extends AppWorkers {
  readonly startedWith: string
}

/** The fake application: one fake worker per start, a note per start, and tools that report what they received. */
type FakeApplication = AppMcpServerDefinition<FakeOptions, FakeWorkers> & {
  readonly copies: string[]
  readonly scopes: AppWorkerScope[]
  readonly closes: string[]
}

function fakeApplication(workerScript: URL): FakeApplication {
  const copies: string[] = []
  const scopes: AppWorkerScope[] = []
  const closes: string[] = []
  return {
    copies,
    scopes,
    closes,
    name: 'wasd_fake',
    app: 'Fake',
    version: '1.2.3',
    instructions: 'Fake application tools for the specs.',
    workerScript,
    parseOptions: (value: JsonObject) => parseAppServerOptions('Fake', FakeOptions, value),
    workers: (options, dependencies) => {
      const notes: string[] = []
      return {
        async start(signal, scope) {
          scopes.push(scope)
          const copy = await dependencies.workerScript()
          copies.push(copy)
          const worker = await dependencies.start({
            argv: [process.execPath, FAKE_WORKER], cwd: scope.directory, env: { ...process.env },
            readyTimeoutMs: 15_000, logTailBytes: options.maxLogBytes,
          }, signal)
          notes.push(`Fake ${worker.ready.version} started for ${options.greeting}.`)
          return worker
        },
        takeNotes: () => notes.splice(0),
        close: () => { closes.push(options.greeting) },
        startedWith: options.greeting,
      }
    },
    tools: (dependencies, workers, options) => [
      defineAppTool({
        name: 'echo',
        afterLostState: 'fail',
        description: 'Echo the text through the worker.',
        input: { text: z.string() },
        async run(args, signal) {
          return withSetupNotes(dependencies, { text: JSON.stringify(await dependencies.call('echo', { text: args.text }, { signal })) })
        },
      }),
      defineAppTool({
        name: 'worker_pid',
        afterLostState: 'run',
        description: 'Report the worker pid.',
        input: {},
        async run(_args, signal) {
          return withSetupNotes(dependencies, { text: JSON.stringify(await dependencies.call('pid', {}, { signal })) })
        },
      }),
      defineAppTool({
        name: 'worker_fail',
        afterLostState: 'run',
        description: 'Run a worker method that raises an exception.',
        input: {},
        async run(_args, signal) {
          return withSetupNotes(dependencies, { text: JSON.stringify(await dependencies.call('fail', {}, { signal })) })
        },
      }),
      defineAppTool({
        name: 'stop_worker',
        afterLostState: 'run',
        description: 'Stop the worker of the calling Session.',
        input: {},
        run: async (_args, signal) => ({ text: JSON.stringify(await dependencies.stopWorker(signal)) }),
      }),
      defineAppTool({
        name: 'budgets',
        afterLostState: 'run',
        description: 'Report the dependencies the tools received.',
        input: {},
        run: async () => ({
          text: JSON.stringify({
            dataRoot: dependencies.dataRoot, requestTimeoutMs: dependencies.requestTimeoutMs, maxTimeoutMs: dependencies.maxTimeoutMs,
            starter: workers.startedWith, greeting: options.greeting,
          }),
        }),
      }),
    ],
  }
}

interface Process extends AppMcpProcess {
  readonly stdin: PassThrough
  readonly stdout: PassThrough
  readonly exited: Promise<number>
}

function fakeProcess(): Process {
  const exit = Promise.withResolvers<number>()
  return {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    signals: new EventEmitter(),
    exit: (code) => { exit.resolve(code) },
    exited: exit.promise,
  }
}

function argv(options: JsonObject): string[] {
  return [process.execPath, '/opt/fake/lib/worker.js', encodeServerOptions(options)]
}

const BUDGETS = {
  requestTimeoutMs: 15_000, toolCallTimeoutMs: 75_000, graceMs: 1000, maxLogBytes: 4096, maxWorkers: 4, workerMemoryBytes: 0,
  workerCores: 0, minAvailableMemoryBytes: 0, workerIdleTimeoutMs: 600_000, workerReclaimIdleMs: 600_000,
}

/** A tool call that names a Session the way the Host's MCP client does. */
function inSession(session: string, name: string, args: JsonObject = {}): { name: string; arguments: JsonObject; _meta: JsonObject } {
  return { name, arguments: args, _meta: { [SESSION_SCOPE_META_KEY]: session } }
}

describe('runAppMcpServer', () => {
  it('serves the tools over a shared worker and stops it when stdin ends', async () => {
    const dataRoot = await temporaryDirectory('dsh-app-mcp-run-')
    const shipped = join(dataRoot, 'shipped-worker.py')
    await writeFile(shipped, 'print("fake worker")\n')
    const application = fakeApplication(pathToFileURL(shipped))
    const io = fakeProcess()
    await runAppMcpServer(application, argv({ dataRoot, ...BUDGETS, greeting: 'the specs' }), io)
    const client = new Client({ name: 'spec', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
    onTestFinished(async () => {
      await client.close()
      if (!io.stdin.writableEnded) io.stdin.end()
      await io.exited
    })
    await client.connect(new PipeClientTransport(io.stdout, io.stdin))

    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['echo', 'worker_pid', 'worker_fail', 'stop_worker', 'budgets'])
    expect(client.getInstructions()).toBe('Fake application tools for the specs.')
    expect(client.getServerVersion()).toMatchObject({ name: 'wasd_fake', version: '1.2.3' })
    expect(application.copies).toEqual([])

    expect(textOf(await client.callTool({ name: 'echo', arguments: { text: 'hi' } }))).toBe('Fake 1.2.3 started for the specs.\n\n{"text":"hi"}')
    expect(application.copies).toHaveLength(1)
    expect(relative(await realpath(dataRoot), application.copies[0]!)).toMatch(/^payload\/[0-9a-f]{16}\/shipped-worker\.py$/u)
    await expect(readFile(application.copies[0]!, 'utf8')).resolves.toBe('print("fake worker")\n')
    const worker = Number(textOf(await client.callTool({ name: 'worker_pid', arguments: {} })))
    onTestFinished(() => { killQuietly(worker) })
    expect(isAlive(worker)).toBe(true)
    // A worker request may use the tool-call budget less the 30 s that a worker start and the result keep; the tools
    // also get the starter and the validated options.
    expect(JSON.parse(textOf(await client.callTool({ name: 'budgets', arguments: {} }))))
      .toEqual({ dataRoot, requestTimeoutMs: 15_000, maxTimeoutMs: 45_000, starter: 'the specs', greeting: 'the specs' })
    expect(application.closes).toEqual([])

    io.stdin.end()
    await expect(io.exited).resolves.toBe(0)
    expect(application.closes).toEqual(['the specs'])
    await vi.waitFor(() => { expect(isAlive(worker)).toBe(false) }, { timeout: TIMEOUT })
  }, TIMEOUT)

  it('runs one worker per calling Session, in its own folder, and stops them all when stdin ends', async () => {
    const dataRoot = await temporaryDirectory('dsh-app-mcp-sessions-')
    const shipped = join(dataRoot, 'shipped-worker.py')
    await writeFile(shipped, 'print("fake worker")\n')
    const application = fakeApplication(pathToFileURL(shipped))
    const io = fakeProcess()
    await runAppMcpServer(application, argv({ dataRoot, ...BUDGETS, greeting: 'the specs' }), io)
    const client = new Client({ name: 'spec', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
    onTestFinished(async () => {
      await client.close()
      if (!io.stdin.writableEnded) io.stdin.end()
      await io.exited
    })
    await client.connect(new PipeClientTransport(io.stdout, io.stdin))
    expect(client.getServerCapabilities()?.experimental?.[SESSION_SCOPE_CAPABILITY]).toEqual({})

    // The first call of each Session reports its own worker's start, and no other Session's.
    expect(textOf(await client.callTool(inSession('alpha', 'echo', { text: 'a' })))).toBe('Fake 1.2.3 started for the specs.\n\n{"text":"a"}')
    expect(textOf(await client.callTool(inSession('beta', 'echo', { text: 'b' })))).toBe('Fake 1.2.3 started for the specs.\n\n{"text":"b"}')
    const alpha = Number(textOf(await client.callTool(inSession('alpha', 'worker_pid'))))
    const beta = Number(textOf(await client.callTool(inSession('beta', 'worker_pid'))))
    const shared = Number(textOf(await client.callTool({ name: 'worker_pid', arguments: {} })).split('\n').at(-1))
    for (const pid of [alpha, beta, shared]) onTestFinished(() => { killQuietly(pid) })
    expect(new Set([alpha, beta, shared]).size).toBe(3)
    expect(Number(textOf(await client.callTool(inSession('alpha', 'worker_pid'))))).toBe(alpha)
    // A tool stops its own Session's worker on request, and that Session's next call starts a fresh one in the same folder.
    expect(textOf(await client.callTool(inSession('alpha', 'stop_worker')))).toBe('true')
    await vi.waitFor(() => { expect(isAlive(alpha)).toBe(false) }, { timeout: TIMEOUT })
    expect([isAlive(beta), isAlive(shared)]).toEqual([true, true])
    const fresh = Number(textOf(await client.callTool(inSession('alpha', 'worker_pid'))).split('\n').at(-1))
    onTestFinished(() => { killQuietly(fresh) })
    expect(fresh).not.toBe(alpha)
    const root = join(dataRoot, 'workers', String(process.pid))
    expect(application.scopes).toEqual([
      { key: 'session:alpha', directory: join(root, '1') },
      { key: 'session:beta', directory: join(root, '2') },
      { key: 'shared', directory: join(root, '3') },
      { key: 'session:alpha', directory: join(root, '1') },
    ])

    io.stdin.end()
    await expect(io.exited).resolves.toBe(0)
    await vi.waitFor(() => { for (const pid of [beta, shared, fresh]) expect(isAlive(pid)).toBe(false) }, { timeout: TIMEOUT })
    await expect(access(root)).rejects.toThrow()
  }, TIMEOUT)

  it('runs as many workers as the computer\'s memory and processors allow, and starts none while memory is short', async () => {
    const dataRoot = await temporaryDirectory('dsh-app-mcp-machine-')
    const shipped = join(dataRoot, 'shipped-worker.py')
    await writeFile(shipped, 'print("fake worker")\n')
    const application = fakeApplication(pathToFileURL(shipped))
    const io = fakeProcess()
    let available = 4 * 1024 ** 3
    // 8 GiB and 8 logical processors at 8 GiB and 4 processors per worker allow one worker.
    const machine = { totalMemoryBytes: 8 * 1024 ** 3, cores: 8, availableMemoryBytes: () => available }
    const idleTimeoutMs = 1500
    await runAppMcpServer(application, argv({
      dataRoot, ...BUDGETS, workerMemoryBytes: 8 * 1024 ** 3, workerCores: 4, minAvailableMemoryBytes: 1024 ** 3,
      workerIdleTimeoutMs: idleTimeoutMs,
      greeting: 'the specs',
    }), io, undefined, machine)
    const client = new Client({ name: 'spec', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
    onTestFinished(async () => {
      await client.close()
      if (!io.stdin.writableEnded) io.stdin.end()
      await io.exited
    })
    await client.connect(new PipeClientTransport(io.stdout, io.stdin))

    const alpha = Number(textOf(await client.callTool(inSession('alpha', 'worker_pid'))).split('\n').at(-1))
    onTestFinished(() => { killQuietly(alpha) })
    // Beta's call waits for the one place until alpha's worker has had no call for the idle timeout.
    const asked = performance.now()
    const beta = Number(textOf(await client.callTool(inSession('beta', 'worker_pid'))).split('\n').at(-1))
    onTestFinished(() => { killQuietly(beta) })
    expect(performance.now() - asked).toBeGreaterThanOrEqual(idleTimeoutMs - 100)
    await vi.waitFor(() => { expect(isAlive(alpha)).toBe(false) }, { timeout: TIMEOUT })
    expect(isAlive(beta)).toBe(true)

    available = 512 * 1024 ** 2
    expect(textOf(await client.callTool(inSession('alpha', 'echo', { text: 'a' })))).toContain('stopped after 2 seconds without calls')
    // Alpha's next call gets the place once beta's worker has stopped the same way, and its start finds memory short.
    const refused = await client.callTool(inSession('alpha', 'echo', { text: 'a' }))
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toBe('The computer has 512.0 MiB of memory available, less than the 1.0 GiB that starting a Fake worker needs, '
      + 'so it did not start. Stop games you no longer need, wait for other work to finish, or ask the user to close programs they are not '
      + 'using, then try again.\n\nError code: LOW_MEMORY')
    await vi.waitFor(() => { expect(isAlive(beta)).toBe(false) }, { timeout: TIMEOUT })
    expect(application.scopes.map(scope => scope.key)).toEqual(['session:alpha', 'session:beta'])
  }, TIMEOUT)

  it('runs the calls of tools that declare run in a fresh worker after an idle stop, with the notice first, and fails the others', async () => {
    const dataRoot = await temporaryDirectory('dsh-app-mcp-lost-')
    const shipped = join(dataRoot, 'shipped-worker.py')
    await writeFile(shipped, 'print("fake worker")\n')
    const application = fakeApplication(pathToFileURL(shipped))
    const io = fakeProcess()
    await runAppMcpServer(application, argv({ dataRoot, ...BUDGETS, workerIdleTimeoutMs: 300, greeting: 'the specs' }), io)
    const client = new Client({ name: 'spec', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
    onTestFinished(async () => {
      await client.close()
      if (!io.stdin.writableEnded) io.stdin.end()
      await io.exited
    })
    await client.connect(new PipeClientTransport(io.stdout, io.stdin))
    const notice = 'The Fake worker of this conversation stopped after 1 second without calls; its state (open files, scene, unsaved changes) '
      + 'was lost.'
    const idle = async (session: string): Promise<void> => {
      const pid = Number(textOf(await client.callTool(inSession(session, 'worker_pid'))).split('\n').at(-1))
      await vi.waitFor(() => { expect(isAlive(pid)).toBe(false) }, { timeout: TIMEOUT })
    }

    // A call of a tool that needs none of the lost state runs in a fresh worker; its result starts with the notice.
    await idle('alpha')
    const ran = textOf(await client.callTool(inSession('alpha', 'worker_pid'))).split('\n\n')
    expect(ran.slice(0, 2)).toEqual([notice, 'Fake 1.2.3 started for the specs.'])
    onTestFinished(() => { killQuietly(Number(ran[2])) })
    // The Session was told, so the next call of a tool that works on the state runs as usual.
    expect(textOf(await client.callTool(inSession('alpha', 'echo', { text: 'a' })))).toBe('{"text":"a"}')

    // An error of such a call after the stop starts with the notice too, and keeps its failure's code.
    await idle('beta')
    const raised = await client.callTool(inSession('beta', 'worker_fail'))
    expect(raised.isError).toBe(true)
    expect(textOf(raised)).toMatch(new RegExp(`^${notice.replaceAll(/[().]/gu, '\\$&')}\n\nValueError: boom\n\n[\\s\\S]*Error code: WORKER_REMOTE$`, 'u'))
    expect(raised._meta?.[FAILURE_CODE_META_KEY]).toBe('WORKER_REMOTE')

    // A call of a tool that works on the lost state fails without running, and the next call starts a fresh worker.
    await idle('gamma')
    const refused = await client.callTool(inSession('gamma', 'echo', { text: 'g' }))
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toBe('The Fake worker of this conversation stopped after 1 second without calls; its state (open files, scene, '
      + 'unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then call it again.\n\nError code: WORKER_EXITED')
    expect(refused._meta?.[FAILURE_CODE_META_KEY]).toBe('WORKER_EXITED')
    expect(textOf(await client.callTool(inSession('gamma', 'echo', { text: 'g' })))).toBe('Fake 1.2.3 started for the specs.\n\n{"text":"g"}')
  }, TIMEOUT)

  it('refuses missing or invalid options before it serves', async () => {
    const application = fakeApplication(pathToFileURL('/opt/fake/py/worker.py'))
    const io = fakeProcess()
    await expect(runAppMcpServer(application, [process.execPath, '/opt/fake/lib/worker.js'], io)).rejects.toThrow(TypeError)
    await expect(runAppMcpServer(application, argv({ dataRoot: '/data/fake', greeting: 'x' }), io))
      .rejects.toThrow(/^Fake MCP server options are invalid: [\s\S]*requestTimeoutMs/)
    expect(io.stdout.readableLength).toBe(0)
  })
})
