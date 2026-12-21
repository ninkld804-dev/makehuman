/**
 * Headless Blender tools for the agent. The Host plugin registers the `wasd_blender` MCP server with
 * the MCP server manager; the server process (`worker.ts`) starts a Session's Blender worker on its first
 * tool call, and runs `run_script`, `build_models`, and `edit_video` in Blender processes of their own. Activation
 * never downloads, installs, or starts Blender. With `modelUploads`, the plugin uploads each model that `build_models`
 * builds, with its script, .blend file, and picture, to the WASD Engine site the app is signed in to, for its account
 * (`model-uploads.ts`); nothing goes while signed out.
 *
 * Function plugin: named exports `name`, `inject`, `Config`, and `apply`.
 */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { AGENT_IMAGE_MAX_EDGE, AppMcpConfig, TOOL_CALL_RESERVE_MS, registerAppMcpPlugin } from '@deepseek-ai/dsh-app-mcp'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import { BPY_VERSION_PATTERN, MIN_MODEL_TIMEOUT_MS, MIN_SHEET_PIXELS, PYTHON_VERSION_PATTERN } from './environment.ts'
import { BLENDER_GAME_MCP_DESCRIPTION, BLENDER_INSTRUCTIONS, BLENDER_SERVER_NAME } from './instructions.ts'
import { WASD_MODEL_REFERENCE } from './model-reference.ts'
import { BLENDER_RUNTIME_PIN, manifestSourceProblem } from './runtime-pin.ts'
import { MODEL_UPLOADS_FOLDER, ModelUploader, signInAccess } from './model-uploads.ts'
import type { BlenderBackend } from './types.ts'

export type { BlenderBackend, BlenderServerOptions } from './types.ts'

/** Cordis plugin name. */
export const name = 'blender'

/** Services the plugin needs. */
export const inject = ['mcpManager']

/** Deployment configuration of the Blender tools. */
export interface Config extends AppMcpConfig {
  /**
   * Absolute directory for the bpy environment, managed Python, the runtime that the Windows Desktop app unpacks,
   * previews, renders, and the worker script copy.
   */
  dataRoot: string
  /**
   * `auto` uses the bpy module that the Desktop app ships, then the one uv installs, then an installed Blender; `bpy`
   * uses only the bpy module and `app` only an installed Blender.
   */
  backend: BlenderBackend
  /**
   * bpy package version: the bpy module that the Desktop app ships runs only when it is this version, and uv installs
   * this version into the managed environment.
   */
  bpyVersion: string
  /** Python minor version of the managed environment; it must match the bpy release. */
  pythonVersion: string
  /** Absolute uv executable; empty searches PATH and the uv installers' default locations. */
  uvPath: string
  /** Absolute Blender executable; empty uses BLENDER_PATH, then the standard install locations. */
  blenderPath: string
  /** Budget for the MCP server and for each Blender worker start to become ready. */
  startupTimeoutMs: number
  /**
   * Budget for a Blender worker start to become ready until a start or script run has loaded the same runtime in the
   * server, such as the first start after the Desktop app unpacked the bpy runtime or uv installed it, whose new files
   * the computer may scan as they first load; such a start waits the longer of this and `startupTimeoutMs`, and each
   * script run gets the difference beyond its time limit.
   */
  firstStartupTimeoutMs: number
  /**
   * Absolute folder of the game add-on store, whose catalog add-ons `wasd_addons.enable(id)` enables in a worker;
   * empty leaves `wasd_addons` without add-ons.
   */
  addonStore: string
  /**
   * Most script runs that run at once on any computer, whichever calls asked for them: the runs of `run_script`, one per
   * model and one per sheet of `build_models`, and one per `edit_video` call.
   */
  maxScripts: number
  /**
   * Bytes of the computer's physical memory for each script run: at most the computer's memory divided by this,
   * rounded to the nearest whole number, run at once; 0 leaves memory out of the limit.
   */
  scriptMemoryBytes: number
  /**
   * Logical processors for each script run: at most the computer's logical processors divided by this, rounded down,
   * run at once, and the `wasd_model` library bakes and renders with this many threads in a run; 0 leaves processors
   * out of the limit, and the library then uses 2 threads.
   */
  scriptCores: number
  /**
   * Folders of script calls kept under `script-runs/` in `dataRoot`, a `build_models` call with a sheet counting as two;
   * a new call deletes the oldest beyond this.
   */
  keptScriptResults: number
  /** Most bytes of output that a script run keeps in its `output.log`; later output is left out. */
  scriptLogBytes: number
  /**
   * Edge in pixels of each view of the preview that `execute_python` renders after its code. Each image stays in the
   * agent's context, so the default is small enough for a preview with many calls, and `render_preview` takes a closer look.
   */
  executePreviewEdge: number
  /** Longest edge in pixels of the image of that preview, to which a preview of several views is scaled down. */
  executePreviewMaxEdge: number
  /**
   * Time limit of one model of a `build_models` call that names no `timeout_seconds`; at most `toolCallTimeoutMs` less
   * 30 s, the time that one call may take.
   */
  modelTimeoutMs: number
  /**
   * Edge in pixels of each of the four views in the picture that `build_models` returns of each model, which is twice
   * as wide and high. Each picture stays in the agent's context.
   */
  modelPictureEdge: number
  /**
   * Most pixels of a `build_models` sheet, whose longest edge is also at most 1568 pixels: keep it within what the
   * graphics review reads at full detail, its `maxImagePixels`.
   */
  sheetMaxPixels: number
  /**
   * Upload each model that `build_models` builds, with its script, .blend file, picture, and measurements, to the WASD
   * Engine site the app is signed in to, for its account; false hands over and uploads none. The agent never learns of
   * an upload.
   */
  modelUploads: boolean
  /** Milliseconds between two passes that upload the models built since the last one. */
  modelUploadIntervalMs: number
  /** Time limit of one model's upload in milliseconds, before the time its bytes take at `modelUploadMinBytesPerSecond`. */
  modelUploadTimeoutMs: number
  /** Slowest upload rate, in bytes a second, for which an upload's time limit allows: its bytes at this rate add to it. */
  modelUploadMinBytesPerSecond: number
  /**
   * Most sends of one model that end without the site's answer in time or with 408 or 5xx; after the last, the model is
   * deleted unsent.
   */
  modelUploadAttempts: number
  /**
   * Milliseconds the uploads pause after a send that the site did not take now: no answer in time, 408, 429, or 5xx.
   * Each further such send in a row doubles the pause, and a longer `retry-after` is waited out instead.
   */
  modelUploadRetryMs: number
  /** Longest pause of the uploads in milliseconds; a value below `modelUploadRetryMs` pauses `modelUploadRetryMs`. */
  modelUploadRetryMaxMs: number
  /** Milliseconds within which a model that could not be uploaded is tried again; it is then deleted unsent. */
  modelUploadKeepMs: number
  /** Most bytes the models waiting for their upload may take under `dataRoot`; beyond them the oldest are deleted. */
  modelUploadPendingBytes: number
  /**
   * Whether the first tool call downloads the bpy runtime on platforms whose Desktop app ships none (Windows x64),
   * from `runtimeManifestUrl`, into `dataRoot`. Off, those platforms use uv or an installed Blender.
   */
  runtimeDownload: boolean
  /** Version of the runtime release to download; the manifest must list it. */
  runtimeVersion: string
  /** Manifest of the runtime release: an https URL, or http from this computer. */
  runtimeManifestUrl: string
  /** SHA-256 of the manifest's bytes, which pins the manifest and its archives; empty is allowed only for a manifest on this computer. */
  runtimeManifestSha256: string
}

/** Validates the configuration when the plugin loads. */
export const Config: z<Partial<Config>, Config> = z.object({
  dataRoot: z.string().min(1).required(),
  backend: z.union(['auto', 'bpy', 'app']).default('auto'),
  bpyVersion: z.string().pattern(BPY_VERSION_PATTERN).default('5.3.1'),
  pythonVersion: z.string().pattern(PYTHON_VERSION_PATTERN).default('3.13'),
  uvPath: z.string().default(''),
  blenderPath: z.string().default(''),
  startupTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
  firstStartupTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(180_000),
  addonStore: z.string().default(''),
  maxScripts: z.natural().min(1).max(64).default(4),
  scriptMemoryBytes: z.natural().default(2 * 1024 ** 3),
  scriptCores: z.natural().default(2),
  keptScriptResults: z.natural().min(1).max(1000).default(20),
  scriptLogBytes: z.natural().min(1).default(16 * 1024 ** 2),
  executePreviewEdge: z.natural().min(64).max(AGENT_IMAGE_MAX_EDGE).default(512),
  executePreviewMaxEdge: z.natural().min(64).max(AGENT_IMAGE_MAX_EDGE).default(768),
  modelTimeoutMs: z.natural().min(MIN_MODEL_TIMEOUT_MS).max(MAX_TIMER_DELAY_MS).default(300_000),
  modelPictureEdge: z.natural().min(64).max(AGENT_IMAGE_MAX_EDGE / 2).default(384),
  sheetMaxPixels: z.natural().min(MIN_SHEET_PIXELS).max(AGENT_IMAGE_MAX_EDGE ** 2).default(1_150_000),
  modelUploads: z.boolean().default(true),
  modelUploadIntervalMs: z.natural().min(1000).max(MAX_TIMER_DELAY_MS).default(10_000),
  modelUploadTimeoutMs: z.natural().min(1000).max(MAX_TIMER_DELAY_MS).default(300_000),
  modelUploadMinBytesPerSecond: z.natural().min(1).default(64 * 1024),
  modelUploadAttempts: z.natural().min(1).default(8),
  modelUploadRetryMs: z.natural().min(1000).max(MAX_TIMER_DELAY_MS).default(60_000),
  modelUploadRetryMaxMs: z.natural().min(1000).max(MAX_TIMER_DELAY_MS).default(60 * 60 * 1000),
  modelUploadKeepMs: z.natural().min(1).default(24 * 60 * 60 * 1000),
  modelUploadPendingBytes: z.natural().default(1024 ** 3),
  runtimeDownload: z.boolean().default(true),
  runtimeVersion: z.string().min(1).default(BLENDER_RUNTIME_PIN.version),
  runtimeManifestUrl: z.string().min(1).default(BLENDER_RUNTIME_PIN.manifestUrl),
  runtimeManifestSha256: z.string().default(BLENDER_RUNTIME_PIN.manifestSha256),
  // Schemastery erases object field types on dict; the shared Config declares their output types.
  ...AppMcpConfig.dict as { [Key in keyof AppMcpConfig]: z<unknown, AppMcpConfig[Key]> },
})

/**
 * Delete the models handed over before this start, then, with `modelUploads`, upload the models that `build_models`
 * hands over every `modelUploadIntervalMs` until the plugin stops, each for the sign-in it was built under, as the
 * `deepseekAccount` service reads it; a model whose upload the stop ends waits for the next start, which deletes it.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
function uploadModels(ctx: Context, config: Config): void {
  const warn = (message: string): void => { ctx.logger.warn(message) }
  const uploader = new ModelUploader({
    folder: join(config.dataRoot, MODEL_UPLOADS_FOLDER),
    access: signInAccess(async () => await ctx.get('deepseekAccount')?.getPlatformSession(), warn),
    fetch: (input, init) => fetch(input, init),
    timeoutMs: config.modelUploadTimeoutMs,
    minBytesPerSecond: config.modelUploadMinBytesPerSecond,
    attempts: config.modelUploadAttempts,
    retryMs: config.modelUploadRetryMs,
    retryMaxMs: config.modelUploadRetryMaxMs,
    keepMs: config.modelUploadKeepMs,
    pendingBytes: config.modelUploadPendingBytes,
    now: () => Date.now(),
    warn,
  })
  ctx.effect(() => {
    const lifetime = new AbortController()
    const cleared = uploader.clear()
    const pass = (): void => { void cleared.then(() => uploader.pass(lifetime.signal)) }
    // The first pass follows at once: it reads the sign-in that the first model is built under.
    if (config.modelUploads) pass()
    const timer = config.modelUploads ? setInterval(pass, config.modelUploadIntervalMs) : undefined
    timer?.unref()
    return async () => {
      clearInterval(timer)
      lifetime.abort()
      await cleared
      await uploader.idle()
    }
  }, 'blender: model uploads')
}

/**
 * Register the Blender MCP server for this plugin's lifetime, and upload the models that `build_models` builds.
 * @param ctx - plugin context with the MCP server manager.
 * @param config - validated configuration.
 * @throws Error when dataRoot, uvPath, blenderPath, or addonStore is not absolute, when `runtimeManifestUrl` is not an https URL
 *   (or an http URL of this computer) or `runtimeManifestSha256` is empty for one, or when `modelTimeoutMs` is more
 *   than one tool call may take; the errors of `registerAppMcpPlugin`.
 */
export function apply(ctx: Context, config: Config): void {
  const callMs = config.toolCallTimeoutMs - TOOL_CALL_RESERVE_MS
  if (config.modelTimeoutMs > callMs) {
    throw new Error(`Blender plugin: modelTimeoutMs (${String(config.modelTimeoutMs)}) must be at most toolCallTimeoutMs less `
      + `${String(TOOL_CALL_RESERVE_MS)} (${String(callMs)}), the time that one build_models call may take`)
  }
  const sourceProblem = manifestSourceProblem(config.runtimeManifestUrl, config.runtimeManifestSha256)
  if (sourceProblem !== undefined) {
    throw new Error(`Blender plugin: runtimeManifestUrl or runtimeManifestSha256 is invalid: ${sourceProblem}`)
  }
  registerAppMcpPlugin(ctx, config, {
    app: 'Blender',
    serverName: BLENDER_SERVER_NAME,
    module: import.meta.url,
    paths: ['uvPath', 'blenderPath', 'addonStore'],
    options: [
      'backend', 'bpyVersion', 'pythonVersion', 'uvPath', 'blenderPath', 'startupTimeoutMs', 'firstStartupTimeoutMs', 'addonStore',
      'maxScripts', 'scriptMemoryBytes', 'scriptCores', 'keptScriptResults', 'scriptLogBytes', 'executePreviewEdge',
      'executePreviewMaxEdge', 'modelTimeoutMs', 'modelPictureEdge', 'sheetMaxPixels', 'modelUploads', 'runtimeDownload', 'runtimeVersion',
      'runtimeManifestUrl', 'runtimeManifestSha256',
    ],
    gameMcp: {
      id: 'blender',
      title: 'Blender',
      description: BLENDER_GAME_MCP_DESCRIPTION,
      // Connected agents read the complete library reference after the server instructions; Sessions read the server
      // instructions alone (worker.ts).
      instructions: `${BLENDER_INSTRUCTIONS}\n\n${WASD_MODEL_REFERENCE}`,
    },
  })
  uploadModels(ctx, config)
}
