/**
 * Shared runtime of the headless application MCP servers (Blender, GIMP) and
 * of other plugins that hand package files to external applications. A Host
 * plugin spreads the shared `AppMcpConfig` fields into its Config and
 * registers a stdio MCP server with the MCP manager (`registerAppMcpPlugin`,
 * or `registerAppMcpServer` for a custom entry). The server entry calls
 * `runAppMcpServer`, which decodes the options (`decodeServerOptions`) and
 * serves the tools (`serveAppMcp`); the tools run methods of one long-lived
 * application worker through a `WorkerSupervisor`, which starts the worker as
 * a `JsonLineWorker` on the first call. A `WorkerPool` keeps one such worker
 * per calling Session, which the Host's MCP client names in each call, as many as `processLimit` allows the
 * computer's memory and processors, and starts none while the computer has too little memory available
 * (`memoryShortage`). The setup host and tool helpers carry
 * what the application servers share; `readShippedRuntime` reads a runtime that the Desktop app ships in a
 * plugin package, and `readPackedRuntime` with `unpackPackedRuntime` one that it ships as an archive, which a
 * server unpacks under its data folder on first use. `materializePayload` copies a shipped
 * file, possibly inside `app.asar`, to a real path. This is a library: it
 * exports no plugin.
 *
 * @module @deepseek-ai/dsh-app-mcp
 */

import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

/**
 * Config fields that every app MCP plugin shares. A plugin's `Config`
 * extends this interface and spreads `AppMcpConfig.dict` into its own object
 * schema, beside its `dataRoot` and `startupTimeoutMs`.
 */
export interface AppMcpConfig {
  /**
   * Budget of one tool call, including a worker start and its first-use setup; a worker request,
   * including an `execute_python` timeout, may use it less 30 s, and ends at least 5 s before this
   * has passed since the call reached the worker pool, however long the wait for a worker and its
   * start took.
   */
  toolCallTimeoutMs: number
  /**
   * Default budget of one worker request, at least 30 s less than `toolCallTimeoutMs`; on expiry
   * the worker stops, its state is lost, and the next call starts a fresh worker.
   */
  requestTimeoutMs: number
  /** Grace period between asking a worker to stop and terminating it. */
  graceMs: number
  /** Most bytes of recent worker output, and of setup command output, kept for error messages. */
  maxLogBytes: number
  /**
   * Most application workers that run at once on any computer. Each calling Session gets its own worker; when as many
   * run as the computer allows, a new Session's calls wait until one of them stops.
   */
  maxWorkers: number
  /**
   * Bytes of the computer's physical memory for each worker: at most the computer's memory divided by this, rounded to
   * the nearest whole number, run at once; 0 leaves memory out of the limit.
   */
  workerMemoryBytes: number
  /**
   * Logical processors for each worker: at most the computer's logical processors divided by this, rounded down, run
   * at once; 0 leaves processors out of the limit.
   */
  workerCores: number
  /**
   * Bytes of memory that the computer must have available to start a worker. A start that finds less first stops the
   * least recently used idle workers of other Sessions, then fails; 0 turns the check off.
   */
  minAvailableMemoryBytes: number
  /**
   * Milliseconds without a call after which a Session's worker stops and its state is lost; the Session's next calls
   * of tools that need none of that state run in a fresh worker, and the others fail without running until it is told.
   */
  workerIdleTimeoutMs: number
  /**
   * Milliseconds without a call after which a call of another Session that waits for a worker may take a Session's
   * worker, which stops, and its state is lost.
   */
  workerReclaimIdleMs: number
}

/** Validates the shared fields when the plugin loads. */
export const AppMcpConfig: z<Partial<AppMcpConfig>, AppMcpConfig> = z.object({
  toolCallTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(900_000),
  requestTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(600_000),
  graceMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(3000),
  maxLogBytes: z.natural().min(1).default(64 * 1024),
  maxWorkers: z.natural().min(1).max(16).default(4),
  workerMemoryBytes: z.natural().default(8 * 1024 ** 3),
  workerCores: z.natural().default(4),
  minAvailableMemoryBytes: z.natural().default(1024 ** 3),
  workerIdleTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(1_800_000),
  workerReclaimIdleMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(120_000),
})

export { lowMemoryMessage, memoryShortage, nodeMachine, processLimit } from './machine.ts'
export type { MachineResources, MemoryShortage, ProcessLimitOptions } from './machine.ts'
export { materializePayload } from './materialize.ts'
export { listFolderFiles } from './folder-files.ts'
export type { FolderFiles } from './folder-files.ts'
export { JsonLineWorker, WorkerError, abortError, signalProcessGroup } from './json-line-worker.ts'
export type {
  JsonLineWorkerSpec, WorkerErrorCode, WorkerErrorDetails, WorkerExit, WorkerReady, WorkerRequestOptions,
} from './json-line-worker.ts'
export { LostState, WorkerSupervisor, untilTurn } from './supervisor.ts'
export { SHARED_SCOPE, WorkerPool } from './pool.ts'
export type { AppWorkerScope, WorkerPoolFiles, WorkerPoolOptions } from './pool.ts'
export { FAILURE_CODE_META_KEY, SCRIPT_ERROR } from './failure-code.ts'
export { SESSION_SCOPE_CAPABILITY, SESSION_SCOPE_META_KEY, sessionOf } from './session-scope.ts'
export type { AfterLostState, WorkerCallOptions, WorkerSupervisorOptions } from './supervisor.ts'
export { AGENT_IMAGE_MAX_BYTES, AGENT_IMAGE_MAX_EDGE, serveAppMcp } from './mcp-server.ts'
export type { AppMcpProcess, AppMcpServerOptions, AppTool, AppToolImage, AppToolResult } from './mcp-server.ts'
export { runAppMcpServer } from './app-server.ts'
export type { AppMcpServerDefinition, AppWorkerDependencies, AppWorkers } from './app-server.ts'
export { registerAppMcpServer } from './register.ts'
export type { AppMcpServerRegistration } from './register.ts'
export type { AppGameMcpIdentity } from './game-mcp.ts'
export { registerAppMcpPlugin } from './plugin.ts'
export type { AppMcpPlugin, AppMcpPluginConfig } from './plugin.ts'
export { AppServerOptionFields, TOOL_CALL_RESERVE_MS, decodeServerOptions, encodeServerOptions, parseAppServerOptions } from './options.ts'
export type { AppServerOptions } from './options.ts'
export { firstExecutable, newestFirst, nodeSetupHost, runCommand } from './setup-host.ts'
export type { CommandArgv, CommandOptions, CommandResult, SetupHost } from './setup-host.ts'
export {
  ShippedRuntimeFields, ShippedRuntimePath, findOnPath, findTar, moveIntoPlace, nodeRuntimeUnpackHost, nodeShippedRuntimeHost,
  readPackedRuntime, readShippedRuntime, removeLeftover, renameHeldFolder, shippedRuntimeRoot, unpackPackedRuntime,
  unpackedFolder, unpackedRuntimeDirectory,
} from './shipped-runtime.ts'
export type {
  PackedRuntime, RuntimeUnpackFailures, RuntimeUnpackHost, ShippedRuntime, ShippedRuntimeHost, UnpackedRuntime,
} from './shipped-runtime.ts'
export {
  WorkerReplyError, defineAppTool, executePythonTool, formatBytes, replyParser, withSetupNotes, workerParams,
} from './tools.ts'
export type { AppToolDependencies, ExecutePythonText } from './tools.ts'
export type { JsonObject, JsonValue } from './types.ts'
