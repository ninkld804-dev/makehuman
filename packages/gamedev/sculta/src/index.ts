/**
 * Sculta for the agent: the `sculta_eval`, `sculta_render`, `sculta_export`, `sculta_inspect`, and `sculta_spec` tools
 * model, preview, measure, and export 3D meshes with Sculta, a pure-Rust headless polyhedral modeling engine of about
 * 5 MB that evaluates a script in milliseconds with 6 to 14 MB of memory. Activation downloads and starts nothing; the
 * first tool call downloads the pinned executable from this repository's `sculta-<version>` GitHub release, checks its
 * SHA-256, and keeps it under `dataRoot`. Every call runs one Sculta process, so the plugin keeps no state.
 *
 * Function plugin: named exports `name`, `inject`, `Config`, and `apply`.
 * @module @deepseek-ai/dsh-sculta
 */
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { downloadFolders, sessionPreviews } from '@deepseek-ai/dsh-game-mcp/kit'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { SCULTA_MANIFEST_URL, SCULTA_RUNTIME_VERSION } from './pin.ts'
import { ScultaRuntime } from './runtime.ts'
import { scultaToolDefinitions, type ScultaToolHost } from './tools.ts'

export { ScultaError, SCULTA_ERROR_CODES, type ScultaErrorCode } from './errors.ts'
export { SCULTA_RUNTIME_VERSION, SCULTA_UPSTREAM_COMMIT } from './pin.ts'

/** Cordis plugin name. */
export const name = 'sculta'

/** Services the plugin needs. */
export const inject = ['tools', 'workingDirectory']

/** Deployment configuration of the Sculta tools. */
export interface Config {
  /** Absolute folder for the downloaded runtime and scratch previews. */
  dataRoot: string
  /** Absolute Sculta executable that replaces the downloaded runtime; empty downloads the pinned runtime on first use. */
  binaryPath: string
  /** Runtime version that the release manifest must describe. */
  runtimeVersion: string
  /** URL of the release manifest of `runtimeVersion`. */
  manifestUrl: string
  /** SHA-256 that the manifest's bytes must have; empty accepts any manifest, whose executables are still checked by size and SHA-256. */
  manifestSha256: string
  /** Time limit of one Sculta process. */
  commandTimeoutMs: number
  /** Time limit added to the first call for downloading the runtime. */
  downloadTimeoutMs: number
  /** Most bytes of text that one Sculta process may print. */
  maxOutputBytes: number
}

/** Validates the configuration when the plugin loads. */
export const Config: z<Partial<Config>, Config> = z.object({
  dataRoot: z.string().min(1).required(),
  binaryPath: z.string().default(''),
  runtimeVersion: z.string().min(1).default(SCULTA_RUNTIME_VERSION),
  manifestUrl: z.string().pattern(/^https?:\/\/\S+$/u).default(SCULTA_MANIFEST_URL),
  manifestSha256: z.string().pattern(/^(?:[0-9a-f]{64})?$/u).default(''),
  commandTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(60_000),
  downloadTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(300_000),
  maxOutputBytes: z.natural().min(1024).default(4 * 1024 * 1024),
})

/**
 * Register the Sculta tools for this plugin's lifetime.
 * @param ctx - plugin context with the tool registry and the working directory service.
 * @param config - validated configuration.
 * @throws Error when dataRoot or binaryPath is not absolute, or manifestUrl is not a URL.
 */
export function apply(ctx: Context, config: Config): void {
  if (!isAbsolute(config.dataRoot)) throw new Error(`Sculta plugin: dataRoot must be an absolute path, got ${JSON.stringify(config.dataRoot)}.`)
  if (config.binaryPath !== '' && !isAbsolute(config.binaryPath)) throw new Error(`Sculta plugin: binaryPath must be empty or an absolute path, got ${JSON.stringify(config.binaryPath)}.`)
  if (!URL.canParse(config.manifestUrl)) throw new Error(`Sculta plugin: manifestUrl must be an HTTP or HTTPS URL, got ${JSON.stringify(config.manifestUrl)}.`)
  const folder = downloadFolders(ctx, {
    argument: (message: string) => new ToolArgsError([message]),
  })
  const host: ScultaToolHost = {
    runtime: new ScultaRuntime(config),
    commandTimeoutMs: config.commandTimeoutMs,
    downloadTimeoutMs: config.downloadTimeoutMs,
    maxOutputBytes: config.maxOutputBytes,
    scratchRoot: join(config.dataRoot, 'scratch'),
    resolve: (requested, exec) => folder(requested, '.', exec),
  }
  // Each preview becomes an attachment that the Session's model receives; a model that does not accept images gets none.
  for (const definition of scultaToolDefinitions(host, sessionPreviews(ctx, () => ctx.get('attachments')))) ctx.tools.register(definition)
}
