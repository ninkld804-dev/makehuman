/**
 * The body of an app MCP server entry: decode and validate the options the
 * Host passed, keep one application worker per calling Session, and serve the
 * application's tools over stdio until the client goes away. The entry
 * supplies only what belongs to its application.
 *
 * @module
 */

import { join } from 'node:path'
import type { z } from 'zod'
import { JsonLineWorker, type JsonLineWorkerSpec, type WorkerReady } from './json-line-worker.ts'
import { nodeMachine, processLimit, type MachineResources } from './machine.ts'
import { materializePayload } from './materialize.ts'
import { failureResult, serveAppMcp, type AppMcpProcess, type AppTool, type AppToolResult } from './mcp-server.ts'
import { RESULT_RESERVE_MS, TOOL_CALL_RESERVE_MS, decodeServerOptions, type AppServerOptions } from './options.ts'
import { SHARED_SCOPE, WorkerPool, type AppWorkerScope, type WorkerPoolFiles } from './pool.ts'
import type { WorkerCallOptions } from './supervisor.ts'
import type { AppToolDependencies } from './tools.ts'
import type { JsonObject } from './types.ts'

/** What an application's worker starter receives from the server process. */
export interface AppWorkerDependencies<W extends { readonly ready: WorkerReady } = JsonLineWorker> {
  /** Resolves the worker script to a real file that the application can open, outside `app.asar`. */
  readonly workerScript: () => Promise<string>
  /** Starts a worker process and resolves after its ready line. */
  readonly start: (spec: JsonLineWorkerSpec, signal: AbortSignal) => Promise<W>
}

/** Starts an application's workers for the worker pool and keeps setup notes for the next tool result. */
export interface AppWorkers {
  /**
   * Prepare the application and start one worker for one Session. Starts run one at a time, so first-use setup
   * shared by every worker, such as installing the application, never runs twice at once.
   * @param signal - cancels the preparation and the wait for the ready line.
   * @param scope - the Session and the directory for this worker's own files, such as its application profile.
   * @returns the ready worker.
   */
  start(signal: AbortSignal, scope: AppWorkerScope): Promise<JsonLineWorker>
  /**
   * Hand over the setup notes gathered since the previous call.
   * @returns the notes, oldest first.
   */
  takeNotes(): readonly string[]
  /** Stop the processes that the starter runs besides the workers, such as one-shot script runs; shutdown calls it. */
  close?(): void
}

/** What one application contributes to its MCP server process. */
export interface AppMcpServerDefinition<O extends AppServerOptions, W extends AppWorkers = AppWorkers> {
  /** Server name reported to the client. */
  readonly name: string
  /** Application name in the worker pool's messages, such as `Blender`. */
  readonly app: string
  /** Server version reported to the client. */
  readonly version: string
  /** Server instructions, which the client adds to the system prompt. */
  readonly instructions: string
  /** `file:` URL of the shipped worker script; the application opens its copy under `<dataRoot>/payload/`. */
  readonly workerScript: URL
  /**
   * Validate the options that the Host passed.
   * @param value - the decoded options.
   * @returns the typed options.
   */
  readonly parseOptions: (value: JsonObject) => O
  /**
   * Create the application's worker starter.
   * @param options - the validated options.
   * @param dependencies - the worker script copy and the worker start.
   * @returns the starter the supervisor uses.
   */
  readonly workers: (options: O, dependencies: AppWorkerDependencies) => W
  /**
   * Build the tools of one calling Session. The server builds them once for its tool list and once for each tool call,
   * and runs the called tool of that build; the names and declarations must be the same in every build.
   * @param dependencies - worker access, setup notes, the data directory, and request budgets.
   * @param workers - the worker starter that `workers` created, which the server process keeps for its lifetime.
   * @param options - the validated options.
   * @returns the tools in the order the server lists them.
   */
  readonly tools: (dependencies: AppToolDependencies, workers: W, options: O) => readonly AppTool<z.ZodRawShape>[]
}

/**
 * Run an app MCP server process. It decodes `argv[2]` and validates it with `parseOptions`, then
 * serves the tools with `serveAppMcp`. Each calling Session gets its own worker from a `WorkerPool`,
 * which runs at most `processLimit` of `maxWorkers`, `workerMemoryBytes`, and `workerCores` on this computer, starts
 * none while the computer has less than `minAvailableMemoryBytes` available, and stops a Session's worker after
 * `workerIdleTimeoutMs` without calls, for a waiting call of another Session after `workerReclaimIdleMs` without
 * calls, or when a tool of that Session asks with `stopWorker`; calls that name no Session share one worker. Each
 * worker call of a tool call carries the tool's `afterLostState`, and a tool call whose worker call tells the Session
 * about a stop that lost the worker's state starts its result, or its error, with the notice. A
 * worker's request budget is `requestTimeoutMs` and its shutdown grace `graceMs`; the pool starts a worker through `workers` on
 * the Session's first call, after copying the worker script with `materializePayload`, and gives it
 * a numbered folder in `<dataRoot>/workers/<pid>/`, the folder of the server process. The pool and the tools get
 * `toolCallTimeoutMs` less `TOOL_CALL_RESERVE_MS` as their `maxTimeoutMs`, which bounds a call's wait for a free worker
 * and its request together, the pool gets `toolCallTimeoutMs` less `RESULT_RESERVE_MS` as its `callDeadlineMs`, by
 * which a call's request ends however long the start of its worker took, and the tools get `dataRoot`,
 * `requestTimeoutMs`, the worker starter, and the options. Shutdown closes
 * the pool, which stops every worker and deletes the worker folders.
 * @param definition - the application's name, instructions, worker script, options, workers, and tools.
 * @param argv - the server process's `process.argv`.
 * @param io - the process resources to serve on; omission binds the current process.
 * @param files - file-system effects of the worker pool; omission uses Node's.
 * @param machine - the computer's memory and processors; omission reads this computer's.
 * @returns once the server is serving.
 * @throws TypeError when `argv[2]` holds no server options; RangeError when `requestTimeoutMs` is more than
 *   `toolCallTimeoutMs` less `TOOL_CALL_RESERVE_MS`; the errors of `parseOptions` and `serveAppMcp`.
 */
export async function runAppMcpServer<O extends AppServerOptions, W extends AppWorkers>(
  definition: AppMcpServerDefinition<O, W>, argv: readonly string[], io?: AppMcpProcess, files?: WorkerPoolFiles,
  machine: MachineResources = nodeMachine(),
): Promise<void> {
  const options = definition.parseOptions(decodeServerOptions(argv))
  const workers = definition.workers(options, {
    workerScript: async () => await materializePayload(definition.workerScript, options.dataRoot),
    start: async (spec, signal) => await JsonLineWorker.start(spec, signal),
  })
  const maxTimeoutMs = options.toolCallTimeoutMs - TOOL_CALL_RESERVE_MS
  const pool = new WorkerPool({
    app: definition.app,
    root: join(options.dataRoot, 'workers'),
    start: async (signal, scope) => await workers.start(signal, scope),
    takeNotes: () => workers.takeNotes(),
    maxWorkers: processLimit({ max: options.maxWorkers, memoryBytes: options.workerMemoryBytes, cores: options.workerCores }, machine),
    minAvailableMemoryBytes: options.minAvailableMemoryBytes,
    availableMemory: machine.availableMemoryBytes,
    idleTimeoutMs: options.workerIdleTimeoutMs,
    reclaimIdleMs: options.workerReclaimIdleMs,
    requestTimeoutMs: options.requestTimeoutMs,
    maxTimeoutMs,
    callDeadlineMs: options.toolCallTimeoutMs - RESULT_RESERVE_MS,
    closeGraceMs: options.graceMs,
    files,
  })
  await pool.prepare()
  const toolsOf = (
    scope: string, lostState: Pick<WorkerCallOptions, 'afterLostState' | 'onLostState'>,
  ): readonly AppTool<z.ZodRawShape>[] => definition.tools({
    call: async (method, params, callOptions) => await pool.call(scope, method, params, { ...callOptions, ...lostState }),
    takeNotes: () => pool.takeNotes(scope),
    stopWorker: async signal => await pool.stopWorker(scope, signal),
    dataRoot: options.dataRoot,
    requestTimeoutMs: options.requestTimeoutMs,
    maxTimeoutMs,
  }, workers, options)
  const listed = toolsOf(SHARED_SCOPE, {})
  const declared = new Map(listed.map(tool => [tool.name, tool.afterLostState]))
  await serveAppMcp({
    name: definition.name,
    version: definition.version,
    instructions: definition.instructions,
    tools: listed,
    scopedTool: (session, name) => {
      const afterLostState = declared.get(name)
      if (afterLostState === undefined) return undefined
      const notices: string[] = []
      const tools = toolsOf(session === undefined ? SHARED_SCOPE : `session:${session}`, {
        afterLostState, onLostState: (notice) => { notices.push(notice) },
      })
      const tool = tools.find(candidate => candidate.name === name)
      return tool === undefined ? undefined : withLostStateNotices(tool, notices)
    },
    onClose: async () => {
      workers.close?.()
      await pool.close()
    },
    process: io,
  })
}

/**
 * A tool whose result, or error result, starts with the notices of stops that lost the worker's state, which its
 * worker calls gather in `notices` as they tell the Session about them; an error result keeps its failure's code.
 * @param tool - the tool of one tool call.
 * @param notices - the notices that the tool call's worker calls hand over.
 * @returns the tool with the notices first, separated by blank lines.
 */
function withLostStateNotices(tool: AppTool<z.ZodRawShape>, notices: readonly string[]): AppTool<z.ZodRawShape> {
  return {
    ...tool,
    run: async (args, signal) => {
      let result: AppToolResult
      try {
        result = await tool.run(args, signal)
      } catch (error) {
        if (notices.length === 0) throw error
        const failed = failureResult(error)
        return { ...failed, text: [...notices, failed.text].join('\n\n') }
      }
      return notices.length === 0 ? result : { ...result, text: [...notices, result.text].join('\n\n') }
    },
  }
}
