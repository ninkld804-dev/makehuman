/**
 * Run, test, and play Godot games: the Host owner of game runs, the `godot_*` tools, the Game tab's `godot`
 * Remote namespace, and the `GET /api/godot.frames` frame stream.
 * @module @deepseek-ai/dsh-godot
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FiberState, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import {
  materializePayload, memoryShortage, nodeMachine, processLimit, type MachineResources, type MemoryShortage,
} from '@deepseek-ai/dsh-app-mcp'
import { brandString } from '@deepseek-ai/dsh-brand'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { GameEngineView } from '@deepseek-ai/dsh-game-engines'
import type {} from '@deepseek-ai/dsh-game-mcp'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { delay, untilAborted, untilSettledOrAborted } from './abort.ts'
import { ANDROID_KEY_FOLDER, androidExportEnvironment, ensureAndroidKeystore, findAndroidToolchain } from './android.ts'
import { checkProject, selectScripts, type CheckReport, type CheckRequest } from './check.ts'
import { GameEngines, type GameEngineGame, type GameEngineProvider, type OtherEngineKind } from './engines.ts'
import {
  EXPORT_RESTORE_FOLDER, exportDesktop, exportMobile, exportServer, exportWeb, pendingExportRestores, replayExportRestore, WEB_EXPORT_ENTRY,
} from './export.ts'
import { followSession } from './follow.ts'
import { serveFrames } from './frames.ts'
import { ProjectImports, type GodotImportOutcome } from './imports.ts'
import { APPLE_TEAM_ID, detectAppleTeam } from './ios.ts'
import { runInstanceGroup } from './instances.ts'
import { GodotInputError, hasPointerEvents, parseInputEvents, parseWindowSize, screenshotToWindow } from './input.ts'
import { defaultWindowSize, fixedFps, MAX_FIXED_FPS, parseEngineArgs, parseGameArgs } from './launch.ts'
import { LogSequence } from './logs.ts'
import { godotMcpProvider } from './mcp.ts'
import { refuseCSharp, resolveGodotProject, resolveScene } from './project.ts'
import { GodotRun, MAX_INPUT_EVENTS, type GodotRunSpec } from './run.ts'
import { GodotSessions, LowMemoryError, type GodotSession } from './runs.ts'
import {
  bundledRuntimeRoot, createRuntimeHost, GodotRuntimeManager, RUNTIME_MISSING_MESSAGE, type ResolvedGodotRuntime,
} from './runtime.ts'
import { captureRecording, checkRecordRequest, type GodotRecording, type GodotRecordRequest } from './record.ts'
import { ProcessSlots } from './slots.ts'
import {
  createCallFolder, DEFAULT_SCRIPT_SECONDS, finishCallFolder, GodotScriptError, importReport, LISTED_ENGINE_ISSUES, MAX_RUN_NAME_CHARS,
  MAX_SCRIPT_CALL_SECONDS, MAX_SCRIPT_RUNS, MAX_SCRIPT_SECONDS, resolveScript, runFolderName, runScript, runScriptRuns, type EngineIssue,
  type GodotImportReport, type GodotScriptReport, type GodotScriptRunsReport, type ScriptRun, type ScriptRunTurns,
} from './script.ts'
import { registerGodotTools, type GodotScriptRequest, type GodotToolHost } from './tools.ts'
import { GodotVideoError, GodotVideoRecorder, videoPath } from './video.ts'
import { checkWebBuild, GodotWebCheckError, WEB_CHECK_UNAVAILABLE } from './web-check.ts'
import type {
  GodotControlRequest, GodotDesktopExport, GodotDesktopExportRequest, GodotDesktopPlatform, GodotFollowItem, GodotInputEvent,
  GodotInstancesReport, GodotInstancesRequest, GodotMobileExport, GodotMobileExportRequest, GodotMobilePlatform, GodotRunRequest,
  GodotRunStarter, GodotRunView, GodotRuntimeKind, GodotRuntimeView, GodotServerExport, GodotServerExportRequest, GodotViewItem,
  GodotWebCheck, GodotWebCheckRequest, GodotWebExport, GodotWebExportRequest,
} from './types.ts'
import type { ExportTemplateManager } from './export-template.ts'
import {
  DESKTOP_TEMPLATES, godotEngineView, godotPrompt, godotRelease, GodotUnavailableError, MOBILE_TEMPLATES, NO_RECORDING_WINDOW,
  notRunning, remoteFailure, templateManager, validateConfig, type PlatformTemplate,
} from './controller-parts.ts'

export type * from './types.ts'
export { GodotAndroidToolchainError } from './android.ts'
export { GodotExportError, WEB_EXPORT_ENTRY, WEB_EXPORT_PRESET } from './export.ts'
export { GodotProjectError, resolveGodotProject } from './project.ts'
export type { GodotProject } from './project.ts'
export { GodotTemplateError } from './export-template.ts'
export { GodotWebCheckError } from './web-check.ts'
export { GodotScriptError } from './script.ts'
export type { EngineIssue, GodotImportReport, GodotScriptReport, GodotScriptRunsReport, ScriptRunResult, ScriptRunStatus } from './script.ts'
export type { GodotScriptRequest } from './tools.ts'
export type { GodotRecordedImage, GodotRecording, GodotRecordRequest } from './record.ts'
export type { GameEngineGame, GameEngineLaunch, GameEngineProvider, OtherEngineKind } from './engines.ts'
export type { EngineOutputLine } from './output.ts'
export type { GodotRun } from './run.ts'
export type { GodotSession } from './runs.ts'

/** Plugin configuration. */
export interface Config {
  /** Absolute folder for the managed runtime and copies of the harness scripts. */
  dataRoot: string
  /** Managed LibGodot runtime version. */
  runtimeVersion: string
  /** Release manifest of the managed runtime. */
  runtimeManifestUrl: string
  /** SHA-256 the release manifest must have, which pins every archive it lists; empty for a manifest served without a pin. */
  runtimeManifestSha256: string
  /**
   * The computers that the release has a build for, each named by its Node.js platform and architecture, such as
   * `darwin-arm64`; on any other one Godot is not available. Change it together with `runtimeVersion`.
   */
  runtimePlatforms: string[]
  /** Absolute LibGodot library; set together with `runnerPath`. Empty uses the managed runtime. */
  libgodotPath: string
  /** Absolute `godot_runner`; set together with `libgodotPath`. */
  runnerPath: string
  /** Frames per second streamed to the Game tab. */
  streamFps: number
  /** JPEG quality of streamed JPEG frames, 0.1 to 1. */
  streamQuality: number
  /**
   * Stream lossless PNG frames while preparing a PNG frame keeps up with `streamFps`, and JPEG frames otherwise; `false` streams
   * only JPEG frames.
   */
  streamLossless: boolean
  /** Largest streamed frame width in pixels. */
  streamMaxWidth: number
  /** Import the project's assets before each run. */
  importBeforeRun: boolean
  /** Deadline of one import step, before a run or a check, and of the script loading of one `godot_check`, in milliseconds. */
  importTimeoutMs: number
  /** Deadline from launch until the game connects, in milliseconds. */
  startTimeoutMs: number
  /**
   * Deadline of instantaneous game requests, the longest silence of a running game while a request waits, and the
   * real time that a wait, a step, or an agent input sequence may take beyond the time it needs, in milliseconds. A game
   * whose main loop is busy in one frame says so while it lasts, so it is not silent, and its instantaneous requests wait
   * until the frame ends, then for `requestTimeoutMs` more.
   */
  requestTimeoutMs: number
  /**
   * Longest time that a game's main loop may spend in one frame, such as a first frame that compiles shaders, before the
   * requests that wait for the game fail, in milliseconds.
   */
  busyTimeoutMs: number
  /** Grace between asking a game to quit and terminating it, in milliseconds. */
  stopGraceMs: number
  /** Bytes of process output kept per stream for diagnostics. */
  processOutputBytes: number
  /** Log entries kept per run. */
  maxLogEntries: number
  /** Most games that may run at once across Sessions on any computer, each counted until its process ended. */
  maxRuns: number
  /**
   * Bytes of the computer's physical memory for each game: at most the computer's memory divided by this, rounded to
   * the nearest whole number, run at once; 0 leaves memory out of the limit.
   */
  runMemoryBytes: number
  /**
   * Logical processors for each game: at most the computer's logical processors divided by this, rounded down, run at
   * once; 0 leaves processors out of the limit.
   */
  runCores: number
  /**
   * Milliseconds that a game an agent started must go unused, shown in no Game tab and serving no request, before a
   * start that finds every run slot taken stops it; 0 makes such a start wait or fail instead.
   */
  idleRunStopMs: number
  /**
   * Milliseconds that a game start of an agent waits for a run slot while the games of other Sessions use every slot,
   * before it fails; 0 makes it fail at once, as a Game tab start always does.
   */
  runSlotWaitMs: number
  /** Most script checks and exports that run at once; later ones wait for one to end. */
  maxHeadlessProcesses: number
  /** Most `godot_script` runs that run at once across Sessions on any computer; later ones wait for one to end. */
  maxScripts: number
  /**
   * Bytes of the computer's physical memory for each `godot_script` run: at most the computer's memory divided by this,
   * rounded to the nearest whole number, run at once; 0 leaves memory out of the limit.
   */
  scriptMemoryBytes: number
  /**
   * Logical processors for each `godot_script` run: at most the computer's logical processors divided by this, rounded
   * down, run at once; 0 leaves processors out of the limit.
   */
  scriptCores: number
  /** Folders of `godot_script` calls that each project keeps in its data folder; a new call deletes the oldest beyond it. */
  keptScriptResults: number
  /** Bytes of memory that the computer must have available to start a game, a script check, or an export; 0 turns the check off. */
  minAvailableMemoryBytes: number
  /**
   * Milliseconds that a game start of an agent, a script, a script check, an import, or an export waits for
   * `minAvailableMemoryBytes` to be available before it fails; 0 makes it fail at once, as a Game tab start always does.
   */
  memoryWaitMs: number
  /** Milliseconds between the checks of available memory while a start waits for it. */
  memoryRecheckMs: number
  /**
   * Frames per second of a windowless game that no Game tab shows and no tool or tab request uses; 0 leaves every game
   * at its own frame rate.
   */
  hiddenFps: number
  /** Milliseconds after the game connected, or after the latest view or request ended, before `hiddenFps` applies. */
  hiddenDelayMs: number
  /** Whether games the agent starts run without audio unless the call says otherwise. */
  agentRunsMuted: boolean
  /**
   * Height in pixels toward which a run that names no window size grows a shorter project window, by a whole factor,
   * when the project's stretch mode scales its content; 0 keeps every project's window size.
   */
  minWindowHeight: number
  /** JPEG quality of the frames that `godot_record` captures, 0.1 to 1. */
  recordQuality: number
  /** Bytes of captured frames kept for a window that encodes a recording more slowly than the game captures it. */
  recordBufferBytes: number
  /** Largest video `godot_record` saves, in bytes. */
  maxVideoBytes: number
  /**
   * Export templates archive (`.tpz`) that holds the single-threaded Web release template of the runtime's Godot
   * version, from which a Web export downloads only that template with HTTP range requests; the default holds WASD
   * Engine's build of the template (`wasdengine/web-template/BUILD.md`).
   */
  webTemplateArchiveUrl: string
  /** Path of the single-threaded Web release template inside that archive. */
  webTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  webTemplateSha256: string
  /** Absolute Web release template ZIP to use instead of the download; empty downloads it. */
  webTemplatePath: string
  /** Godot export templates archive of the runtime's Godot version, from which a Windows export downloads only its template. */
  windowsTemplateArchiveUrl: string
  /** Path of the 64-bit x86 Windows release template inside that archive. */
  windowsTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  windowsTemplateSha256: string
  /** Absolute Windows release template `.exe` to use instead of the download; empty downloads it. */
  windowsTemplatePath: string
  /** Godot export templates archive of the runtime's Godot version, from which a macOS export downloads only its template. */
  macosTemplateArchiveUrl: string
  /** Path of the macOS template ZIP inside that archive. */
  macosTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  macosTemplateSha256: string
  /** Absolute macOS template ZIP to use instead of the download; empty downloads it. */
  macosTemplatePath: string
  /**
   * Godot export templates archive of the runtime's Godot version, from which a dedicated server export downloads only
   * its template.
   */
  serverTemplateArchiveUrl: string
  /** Path of the Linux x86_64 release template inside that archive, for dedicated server exports. */
  serverTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  serverTemplateSha256: string
  /** Absolute Linux x86_64 release template to use instead of the download; empty downloads it. */
  serverTemplatePath: string
  /** Godot export templates archive of the runtime's Godot version, from which an Android export downloads only its template. */
  androidTemplateArchiveUrl: string
  /** Path of the Android release template APK inside that archive. */
  androidTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  androidTemplateSha256: string
  /** Absolute Android release template APK to use instead of the download; empty downloads it. */
  androidTemplatePath: string
  /** Godot export templates archive of the runtime's Godot version, from which an iOS export downloads only its template. */
  iosTemplateArchiveUrl: string
  /** Path of the iOS template ZIP inside that archive. */
  iosTemplateEntry: string
  /** Lowercase hex SHA-256 of that template; change it together with the archive. */
  iosTemplateSha256: string
  /** Absolute iOS template ZIP to use instead of the download; empty downloads it. */
  iosTemplatePath: string
  /**
   * Absolute JDK folder, holding `bin/java` and `bin/keytool`, that Android exports sign their builds with; empty finds
   * one in `JAVA_HOME`, Android Studio, or the usual JDK installations.
   */
  androidJavaPath: string
  /**
   * Absolute Android SDK folder, holding `platform-tools` and `build-tools`, that Android exports use; empty finds one in
   * `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or where Android Studio installs it.
   */
  androidSdkPath: string
  /** Deadline of one export, the asset import it starts included, in milliseconds. */
  exportTimeoutMs: number
  /** Most headless instances one group of `runInstances` starts at once on any computer. */
  maxInstances: number
  /**
   * Bytes of the computer's physical memory for each instance of a group: at most the computer's memory divided by
   * this, rounded to the nearest whole number, run in one group; 0 leaves memory out of the limit.
   */
  instanceMemoryBytes: number
  /**
   * Logical processors for each instance of a group: at most the computer's logical processors divided by this,
   * rounded down, run in one group; 0 leaves processors out of the limit.
   */
  instanceCores: number
  /**
   * Command line that starts the browser of Web checks, without its argument: the Desktop app's executable, and the
   * application folder when Electron runs it from one. Empty, as outside the Desktop app, turns Web checks off.
   */
  webCheckCommand: string[]
  /** Seconds a Web check watches the game once it draws frames steadily. */
  webCheckSeconds: number
  /** Milliseconds a Web check waits, from opening the page, for the game to start and draw frames steadily. */
  webCheckStartTimeoutMs: number
  /** Deadline of one Web check, its browser's start and the game's loading included, in milliseconds. */
  webCheckTimeoutMs: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Let plugins finish project setup before the first play or client export imports its files.
     * @param path - absolute project folder.
     * @param signal - cancellation of the operation that will import the project.
     * @mode parallel
     */
    'godot/prepare-project'(path: string, signal: AbortSignal): void | Promise<void>
  }
  interface Context {
    /** Godot game runs, tools, and the Game tab Remote. */
    godot: GodotController
  }
}

const MAX_TIMER_MS = 2 ** 31 - 1

/** A group of headless instances that the plugin refuses before starting any. */
export class GodotInstancesError extends Error {
  override name = 'GodotInstancesError'
}

/** Host owner of Godot runs: tools for the agent, a Remote for the Game tab, and the frame stream. */
export default class GodotController extends TypertRemoteService {
  static inject = ['tools', 'systemPrompt', 'workingDirectory', 'subprocess', 'agents', 'typert']
  static Config: z<Partial<Config> & Pick<Config, 'dataRoot'>, Config> = z.object({
    dataRoot: z.string().required(),
    runtimeVersion: z.string().pattern(/^[0-9A-Za-z][0-9A-Za-z.+-]*$/u).default('4.8-wasd.2'),
    runtimeManifestUrl: z.string().default('https://github.com/WASDEngine/WASD-Engine/releases/download/libgodot-4.8-wasd.2/manifest.json'),
    runtimeManifestSha256: z.string().pattern(/^(?:[0-9a-f]{64})?$/u).default('d4517493703db6a7a36382a384118ab8ee5a140bb057982f2bb09b63c86f00d8'),
    runtimePlatforms: z.array(z.string().pattern(/^[a-z0-9]+-[a-z0-9]+$/u)).default(['darwin-arm64', 'linux-x64', 'win32-x64']),
    libgodotPath: z.string().default(''),
    runnerPath: z.string().default(''),
    streamFps: z.number().min(1).max(60).default(30),
    streamQuality: z.number().min(0.1).max(1).default(0.9),
    streamLossless: z.boolean().default(true),
    streamMaxWidth: z.number().step(1).min(64).max(4096).default(1280),
    importBeforeRun: z.boolean().default(true),
    importTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(180_000),
    startTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(60_000),
    requestTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(15_000),
    busyTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(120_000),
    stopGraceMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(3000),
    processOutputBytes: z.number().step(1).min(1024).default(1024 * 1024),
    maxLogEntries: z.number().step(1).min(1).default(5000),
    maxRuns: z.number().step(1).min(1).default(4),
    runMemoryBytes: z.number().step(1).min(0).default(8 * 1024 ** 3),
    runCores: z.number().step(1).min(0).default(4),
    idleRunStopMs: z.number().step(1).min(0).max(MAX_TIMER_MS).default(60_000),
    runSlotWaitMs: z.number().step(1).min(0).max(MAX_TIMER_MS).default(120_000),
    maxHeadlessProcesses: z.number().step(1).min(1).default(2),
    maxScripts: z.number().step(1).min(1).default(4),
    scriptMemoryBytes: z.number().step(1).min(0).default(2 * 1024 ** 3),
    scriptCores: z.number().step(1).min(0).default(2),
    keptScriptResults: z.number().step(1).min(1).default(20),
    minAvailableMemoryBytes: z.number().step(1).min(0).default(1024 ** 3),
    memoryWaitMs: z.number().step(1).min(0).max(MAX_TIMER_MS).default(60_000),
    memoryRecheckMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(1000),
    hiddenFps: z.number().step(1).min(0).max(60).default(10),
    hiddenDelayMs: z.number().step(1).min(0).max(MAX_TIMER_MS).default(30_000),
    agentRunsMuted: z.boolean().default(true),
    minWindowHeight: z.number().step(1).min(0).max(16_384).default(720),
    recordQuality: z.number().min(0.1).max(1).default(0.92),
    recordBufferBytes: z.number().step(1).min(1024 * 1024).default(1024 ** 3),
    maxVideoBytes: z.number().step(1).min(1024 * 1024).default(4 * 1024 ** 3),
    webTemplateArchiveUrl: z.string().default('https://github.com/WASDEngine/WASD-Engine/releases/download/web-template-4.8-wasd.1/web-template-4.8-wasd.1.tpz'),
    webTemplateEntry: z.string().default('templates/web_nothreads_release.zip'),
    webTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('c8a415636a4d9342260851c6923c649197b75e69ee96bc8835279c7ca6aa4e25'),
    webTemplatePath: z.string().default(''),
    windowsTemplateArchiveUrl: z.string().default('https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz'),
    windowsTemplateEntry: z.string().default('templates/windows_release_x86_64.exe'),
    windowsTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('582330ed96d4981bc408e6db5cf2c46033c5e46c43254f229a6ab1ee1711f9eb'),
    windowsTemplatePath: z.string().default(''),
    macosTemplateArchiveUrl: z.string().default('https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz'),
    macosTemplateEntry: z.string().default('templates/macos.zip'),
    macosTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('f96640cbbf5c126cd32f021459a08635e184aa04a7d98aabf10cbaec97946197'),
    macosTemplatePath: z.string().default(''),
    serverTemplateArchiveUrl: z.string().default('https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz'),
    serverTemplateEntry: z.string().default('templates/linux_release.x86_64'),
    serverTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('b82e14a8372e07ac58abf333459175bbe2c156e2c66258390dcc7adb4900a535'),
    serverTemplatePath: z.string().default(''),
    androidTemplateArchiveUrl: z.string().default('https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz'),
    androidTemplateEntry: z.string().default('templates/android_release.apk'),
    androidTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('6318a9e7dc145a42da13f5223402efc3012dac2bafab33844ffcf4b876e34e48'),
    androidTemplatePath: z.string().default(''),
    iosTemplateArchiveUrl: z.string().default('https://github.com/godotengine/godot/releases/download/4.8-stable/Godot_v4.8-stable_export_templates.tpz'),
    iosTemplateEntry: z.string().default('templates/ios.zip'),
    iosTemplateSha256: z.string().pattern(/^[0-9a-f]{64}$/u).default('03c70ecf0ae27885ca93ce942e74dd4c0d5f7354370f7fa2152ba68c24174d1e'),
    iosTemplatePath: z.string().default(''),
    androidJavaPath: z.string().default(''),
    androidSdkPath: z.string().default(''),
    exportTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(600_000),
    maxInstances: z.number().step(1).min(1).default(4),
    instanceMemoryBytes: z.number().step(1).min(0).default(2 * 1024 ** 3),
    instanceCores: z.number().step(1).min(0).default(1),
    webCheckCommand: z.array(z.string().min(1)).default([]),
    webCheckSeconds: z.number().min(1).max(600).default(20),
    webCheckStartTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(180_000),
    webCheckTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_MS).default(300_000),
  })

  private readonly sequence = new LogSequence()
  private readonly machine: MachineResources = nodeMachine()
  private readonly imports = new ProjectImports()
  private readonly sessions: GodotSessions
  /** Slots of the Godot processes that run without a game: script checks and exports. */
  private readonly headless: ProcessSlots
  /** Slots of the `godot_script` runs. */
  private readonly scriptSlots: ProcessSlots
  private readonly runtime: GodotRuntimeManager
  private readonly templates: ExportTemplateManager
  private readonly desktopTemplates: Readonly<Record<GodotDesktopPlatform, ExportTemplateManager>>
  private readonly mobileTemplates: Readonly<Record<GodotMobilePlatform, ExportTemplateManager>>
  private readonly serverTemplates: ExportTemplateManager
  private readonly runtimeWatchers = new Set<() => void>()
  /** The other engines whose games run in the Game tab. */
  private readonly engines: GameEngines
  private readonly videos: GodotVideoRecorder
  private payload: Promise<{ readonly harness: string; readonly check: string }> | undefined

  /**
   * @param ctx - plugin context with tool, prompt, working-directory, subprocess, and Agent services.
   * @param config - validated configuration; invalid paths fail the plugin load.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'godot', { namespace: 'godot' })
    validateConfig(config)
    const maxRuns = processLimit({ max: config.maxRuns, memoryBytes: config.runMemoryBytes, cores: config.runCores }, this.machine)
    this.sessions = new GodotSessions(ctx, {
      maxRuns,
      memoryShortage: () => this.memoryShortage(),
      idleStopMs: config.idleRunStopMs,
      memoryRecheckMs: config.memoryRecheckMs,
    })
    const scriptLimit = { max: config.maxScripts, memoryBytes: config.scriptMemoryBytes, cores: config.scriptCores }
    const maxScripts = processLimit(scriptLimit, this.machine)
    this.scriptSlots = new ProcessSlots(maxScripts)
    this.headless = new ProcessSlots(config.maxHeadlessProcesses)
    this.videos = new GodotVideoRecorder({
      quality: config.recordQuality,
      bufferBytes: config.recordBufferBytes,
      maxBytes: config.maxVideoBytes,
      windowTimeoutMs: config.requestTimeoutMs,
    })
    const host = createRuntimeHost(ctx.subprocess, { outputBytes: config.processOutputBytes, graceMs: config.stopGraceMs })
    const bundledRoot = bundledRuntimeRoot(resolve(fileURLToPath(new URL('..', import.meta.url))))
    this.runtime = new GodotRuntimeManager({ ...config, bundledRoot }, host, () => {
      for (const watcher of [...this.runtimeWatchers]) watcher()
    })
    this.templates = templateManager(config, 'webTemplate', 'Web', '.zip')
    const platformTemplate = ({ field, platform, extension }: PlatformTemplate) => templateManager(config, field, platform, extension)
    this.desktopTemplates = { windows: platformTemplate(DESKTOP_TEMPLATES.windows), macos: platformTemplate(DESKTOP_TEMPLATES.macos) }
    this.mobileTemplates = { android: platformTemplate(MOBILE_TEMPLATES.android), ios: platformTemplate(MOBILE_TEMPLATES.ios) }
    this.serverTemplates = templateManager(config, 'serverTemplate', 'Linux server', '.x86_64')
    ctx.effect(() => async () => {
      this.runtime.dispose()
      this.headless.close(new Error('The Godot plugin stopped before the check or export could start.'))
      this.scriptSlots.close(new Error('The Godot plugin stopped before the script could start.'))
      await this.sessions.dispose()
    }, 'godot.runs')
    ctx.effect(() => {
      const stop = new AbortController()
      const restored = this.restoreInterruptedExports(stop.signal)
      return async () => {
        stop.abort()
        await restored
      }
    }, 'godot: restore after interrupted exports')
    const toolHost: GodotToolHost = {
      sessions: this.sessions,
      agentRunsMuted: config.agentRunsMuted,
      run: async (agent, request, signal) => {
        const run = await this.startRun(agent, request, 'agent', signal)
        await untilAborted(run.started(), signal)
        return run
      },
      check: (agent, request, signal) => this.check(agent, request, signal),
      script: (agent, request, signal) => this.script(agent, request, signal),
      resolvePath: async (agent, path, signal) => isAbsolute(path) ? path : resolve(await ctx.workingDirectory.ensure(agent, signal), path),
      resolveProject: async (agent, project, signal) => (await this.requestedProject(agent, project, signal)).project,
      record: async (agent, run, request, signal) => {
        // The gateway keeps a request no window answers for a window that connects later; a call made while no window is
        // connected fails at once instead.
        if (ctx.get('typertGateway')?.hasLiveClient() === false) throw new GodotVideoError(NO_RECORDING_WINDOW)
        const workingDirectory = await ctx.workingDirectory.ensure(agent, signal)
        const fixed = fixedFps(run.view().launch.engineArgs ?? [])
        return await this.videos.record({
          sessionId: agent.id,
          run,
          path: videoPath(request.path, workingDirectory, run.project, new Date()),
          replace: request.replace,
          ...request.path === undefined ? { newFile: true } : {},
          ...fixed === undefined ? {} : { fixedFps: fixed },
          encode: (encode, encodeSignal) => ctx.waterfall(
            scopeTarget(agent, agent), 'godot/record', { ...encode, agent, signal: encodeSignal },
            () => Promise.reject(new GodotVideoError(NO_RECORDING_WINDOW)),
          ),
        }, request, signal)
      },
    }
    this.engines = new GameEngines({
      view: signal => this.runtime.view(signal),
      latest: () => this.runtime.latest(),
      watch: listener => this.watchRuntime(listener),
    }, () => this.offered())
    let withdrawTools: (() => void) | undefined
    const offerTools = (): void => {
      if (this.offered() === (withdrawTools !== undefined)) return
      if (withdrawTools === undefined) withdrawTools = this.offerTools(toolHost)
      else {
        withdrawTools()
        withdrawTools = undefined
      }
    }
    const choiceChanged = (): void => {
      // A plugin that stops registers nothing more.
      if (ctx.fiber.state === FiberState.UNLOADING) return
      offerTools()
      this.engines.changed()
    }
    offerTools()
    ctx.on('game-engines/changed', choiceChanged)
    // The choice comes and goes with its plugin, without which agents get the Godot tools.
    ctx.on('internal/service', (name) => { if (name === 'gameEngines') choiceChanged() })
    ctx.inject(['gameEngines'], (inner) => {
      inner.effect(() => inner.gameEngines.provide({
        id: 'godot',
        view: async signal => godotEngineView(await this.runtime.view(signal)),
        install: signal => this.installGodot(signal),
        watch: listener => this.watchRuntime(listener),
      }), 'godot: installation')
    })
    ctx.inject(['connection'], (inner) => {
      inner.effect(() => inner.connection.fetch.register({
        path: '/api/godot.frames',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: request => Promise.resolve(serveFrames(request, (sessionId, runId) => {
          const run = this.sessions.find(brandString<SessionId>(sessionId))?.run
          return run?.id === runId ? run : undefined
        })),
      }), 'godot: /api/godot.frames')
      inner.effect(() => inner.connection.fetch.register({
        path: '/api/godot.recording',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: request => Promise.resolve(this.videos.serve(request)),
      }), 'godot: /api/godot.recording')
      // The video arrives as a stream with no size cap but maxVideoBytes; the frame stream's GET has no body to stream.
      inner.effect(() => inner.connection.fetch.register({
        path: '/api/godot.video',
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: request => this.videos.receive(request),
      }), 'godot: /api/godot.video')
    })
  }

  /** Whether the user builds games with Godot; a Host without the choice of engines always does. */
  private offered(): boolean {
    return this.ctx.get('gameEngines')?.offers('godot') ?? true
  }

  /**
   * Give agents the Godot tools and their guide: the Session's agent, and agents connected through WASD Engine's MCP
   * server, which get the same tools for Sessions of their own.
   * @param toolHost - plugin operations the tools call.
   * @returns the disposer that withdraws them when the user stops building games with Godot.
   */
  private offerTools(toolHost: GodotToolHost): () => void {
    const { ctx } = this
    const release = godotRelease(this.config)
    const withdraw = registerGodotTools(ctx, toolHost)
    const connected = ctx.inject(['gameMcp'], (inner) => {
      inner.effect(() => inner.gameMcp.provide(godotMcpProvider(toolHost, signal => this.runtime.view(signal), release)), 'godot: game MCP tools')
    })
    const unguide = ctx.systemPrompt.section({ name: 'godot', order: ctx.systemPrompt.getSectionOrder('TOOL_COMPUTER_USE'), text: godotPrompt(release) })
    return () => {
      unguide()
      void connected.dispose()
      withdraw()
    }
  }

  private watchRuntime(listener: () => void): () => void {
    this.runtimeWatchers.add(listener)
    return () => { this.runtimeWatchers.delete(listener) }
  }

  /**
   * Install what Godot games need, for the choice of game engines: the runtime, and the Web template that the first
   * share of a game needs, whose download goes on afterwards; that share downloads it when this one fails.
   */
  private async installGodot(signal: AbortSignal): Promise<GameEngineView> {
    const view = await this.runtime.install(signal)
    if (view.state === 'ready') {
      this.templates.resolve(new AbortController().signal).catch((error: unknown) => {
        this.ctx.logger.warn(`Godot plugin: the Web export template is not downloaded yet: ${(error as Error).message}`)
      })
    }
    return godotEngineView(view)
  }

  /**
   * Register another engine, whose games then run in the Game tab as Godot's do. For other Host plugins.
   * @param provider - how the engine finds, starts, and installs.
   * @returns the disposer that withdraws it; its running games go on.
   * @throws {Error} when a provider of the same engine is registered.
   */
  registerEngine(provider: GameEngineProvider): () => void {
    return this.engines.register(provider)
  }

  /**
   * The Session's game, log, and screenshot state, for another engine's own tools.
   * @param agent - the Session's live Agent.
   * @returns the state, whose `run` may be a game of any engine.
   * @throws {GodotSessionError} when the Agent is not live.
   */
  session(agent: Agent): GodotSession {
    return this.sessions.session(agent)
  }

  /**
   * Start or restart the Session's game with another engine, for that engine's own tools, and wait until it runs or
   * has ended.
   * @param agent - the Session's live Agent.
   * @param kind - the engine, which a plugin registered.
   * @param request - project, map, picture size, and arguments; without `muted`, `agentRunsMuted` decides.
   * @param signal - cancellation; it ends the wait, and the game goes on for the Session.
   * @returns the run.
   * @throws {GodotUnavailableError} when no plugin registered the engine.
   * @throws what the engine's `open` throws when it cannot start the game.
   */
  async startGame(agent: Agent, kind: OtherEngineKind, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRun> {
    const muted = request.muted ?? this.config.agentRunsMuted
    const run = await this.startEngineRun(this.registeredEngine(kind), agent, { ...request, muted }, 'agent', signal)
    await untilAborted(run.started(), signal)
    return run
  }

  /**
   * Stop the Session's game, whichever engine runs it, for another engine's own tools.
   * @param agent - the Session's live Agent.
   * @returns after the game ended.
   */
  async stopGame(agent: Agent): Promise<void> {
    await this.sessions.stop(this.sessions.session(agent))
  }

  /**
   * Follow the Session's game for the Game tab, without resuming the Session: a Session without a live Agent
   * reports no run until its Agent starts one. The runtime is that of the engine whose project the Session's folder holds.
   * @param sessionId - followed Session.
   * @param signal - stream cancellation.
   * @returns a snapshot, then run, log, and runtime changes until cancelled or the plugin is disposed.
   */
  @Remote({ mode: 'stream' })
  follow(sessionId: SessionId, signal: AbortSignal): AsyncIterable<GodotFollowItem> {
    const runtime = this.engines.follow({
      folder: folderSignal => this.sessionFolder(sessionId, folderSignal),
      running: () => this.sessions.find(sessionId)?.run?.runtimeKind,
      watch: listener => this.sessions.watch(sessionId, { notify: (change) => { if (change === 'run') listener() } }),
    })
    return followSession({
      run: () => this.sessions.find(sessionId)?.run,
      watch: watcher => this.sessions.watch(sessionId, watcher),
      runtimeView: viewSignal => runtime.view(viewSignal),
      latestRuntime: () => runtime.latest(),
      watchRuntime: listener => runtime.watch(listener),
    }, signal)
  }

  /**
   * Start or restart the Session's game from the Game tab; audio plays unless `muted` is set. A Session without a
   * live Agent is resumed first, as a prompt resumes it.
   * @param sessionId - Session whose game starts.
   * @param request - project, scene, window size, and audio.
   * @param signal - cancellation before launch; a resume or a launched run continues for the Session.
   * @returns the new run, launched; the follow stream reports its progress.
   */
  @Remote
  async run(sessionId: SessionId, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRunView> {
    try {
      // A malformed size fails before it resumes the Session.
      parseWindowSize(request.width, request.height)
      const agent = await this.activate(sessionId, signal)
      const audible = { ...request, muted: request.muted ?? false }
      const engine = await this.engines.engineOf(await this.ctx.workingDirectory.ensure(agent, signal), request.project, signal)
      return (await (engine === undefined
        ? this.startRun(agent, audible, 'user', signal)
        : this.startEngineRun(engine, agent, audible, 'user', signal))).view()
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Stop the Session's game.
   * @param sessionId - Session whose run stops.
   * @param signal - cancellation of the wait; stopping continues.
   * @returns after the game ended; `godot/not-running` when the Session has no run.
   */
  @Remote
  async stop(sessionId: SessionId, signal: AbortSignal): Promise<void> {
    const session = this.sessions.find(sessionId)
    if (session?.run === undefined) throw notRunning()
    await untilAborted(this.sessions.stop(session), signal)
  }

  /**
   * Pause, resume, or step the Session's game.
   * @param sessionId - Session whose run changes.
   * @param request - action and step frames.
   * @param signal - cancellation.
   * @returns the run after the change.
   */
  @Remote
  async control(sessionId: SessionId, request: GodotControlRequest, signal: AbortSignal): Promise<GodotRunView> {
    const frames = request.frames ?? 1
    if (!Number.isInteger(frames) || frames < 1 || frames > 100_000) throw new RemoteError('gateway/bad-request', 'frames must be an integer from 1 to 100000.', {})
    const run = this.sessions.find(sessionId)?.run
    if (run === undefined || !run.connected) throw notRunning()
    try {
      if (request.action === 'step') await run.step(frames, signal)
      else await run.setPaused(request.action === 'pause', signal)
    } catch (error) {
      throw remoteFailure(error)
    }
    return run.view()
  }

  /**
   * Send user input to the Session's game without waiting for the game to apply it.
   * @param sessionId - Session whose run receives the input.
   * @param runId - run the input was meant for.
   * @param events - at most 256 events in game window pixels.
   * @param signal - cancellation.
   */
  @Remote
  input(sessionId: SessionId, runId: string, events: GodotInputEvent[], signal: AbortSignal): void {
    signal.throwIfAborted()
    const run = this.sessions.find(sessionId)?.run
    if (run === undefined) throw notRunning()
    if (run.id !== runId) throw new RemoteError('godot/stale-run', 'The input was meant for a game that is no longer current.', { runId })
    try {
      run.sendUserInput(parseInputEvents(events, MAX_INPUT_EVENTS))
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  /**
   * Count the Session's run as displayed while the stream stays open, so a windowless game keeps its own frame rate and
   * presents its frames; the Game tab holds one while it shows the run's picture. The stream yields one item once the
   * display counts and ends when the run ends.
   * @param sessionId - Session whose run is shown.
   * @param runId - the run the tab shows.
   * @param signal - ends the view.
   * @returns the stream.
   */
  @Remote({ mode: 'stream' })
  async * view(sessionId: SessionId, runId: string, signal: AbortSignal): AsyncIterable<GodotViewItem> {
    const run = this.sessions.find(sessionId)?.run
    if (run === undefined || run.terminal) throw notRunning()
    if (run.id !== runId) throw new RemoteError('godot/stale-run', 'The view was meant for a game that is no longer current.', { runId })
    const hide = run.display()
    try {
      yield { type: 'shown' }
      await untilSettledOrAborted(run.whenEnded(), signal)
    } finally {
      hide()
    }
  }

  /**
   * Install a missing runtime, or join the install already running.
   * @param kind - the runtime that the Game tab reports missing.
   * @param signal - stops this wait; the install continues.
   * @returns the runtime view after the install settled; `godot/runtime-unavailable` when no plugin runs games of `kind`.
   */
  @Remote
  async installRuntime(kind: GodotRuntimeKind, signal: AbortSignal): Promise<GodotRuntimeView> {
    try {
      return await (kind === 'libgodot' ? this.runtime : this.registeredEngine(kind)).install(signal)
    } catch (error) {
      throw remoteFailure(error)
    }
  }

  private registeredEngine(kind: OtherEngineKind): GameEngineProvider {
    const provider = this.engines.find(kind)
    if (provider === undefined) throw new GodotUnavailableError(`No plugin runs games of the engine ${kind} here.`)
    return provider
  }

  /**
   * What every export of a project passes its exporter: this Host's subprocesses and limits, where the export records
   * the project files it restores, and the runtime, template, and folders of this export.
   * @param runtime - the Godot runtime.
   * @param template - the export template.
   * @param projectDir - absolute project folder.
   * @param outputDir - absolute folder the build goes to.
   * @param signal - cancellation.
   * @returns the exporter's options.
   */
  private exportOptions(
    runtime: ResolvedGodotRuntime, template: string, projectDir: string, outputDir: string, signal: AbortSignal,
  ) {
    return {
      subprocess: this.ctx.subprocess,
      restoreDir: this.restoreDir,
      runtime,
      projectDir,
      outputDir,
      template,
      hostPid: process.pid,
      timeoutMs: this.config.exportTimeoutMs,
      graceMs: this.config.stopGraceMs,
      outputBytes: this.config.processOutputBytes,
      signal,
    }
  }

  /**
   * Export a project for the Web with WASD Engine's Godot runtime: a single-threaded build without GDExtensions that any
   * static web server can serve and any page can frame. The first export downloads the Web template, about 10 MB, unless
   * the install for the choice of game engines did. The export, which imports the project, waits until the project's
   * import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
   * @param request - absolute project folder and output folder.
   * @param signal - cancellation; it stops the export process.
   * @returns the exported files.
   * @throws {GodotProjectError} without `project.godot` in the project folder.
   * @throws {GodotTemplateError} when the Web template cannot be downloaded.
   * @throws {GodotExportError} when the export writes no playable build or does not finish within `exportTimeoutMs`.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
   */
  async exportWeb(request: GodotWebExportRequest, signal: AbortSignal): Promise<GodotWebExport> {
    const project = await resolveGodotProject(request.projectDir, '.', signal)
    const runtime = await this.requireRuntime(signal)
    await this.ctx.parallel('godot/prepare-project', project.dir, signal)
    const template = await this.templates.resolve(signal)
    return await this.headless.run(signal, async () => {
      await this.awaitMemory('a Godot Web export', signal)
      return await this.imports.exclusive(
        project.dir, () => exportWeb(this.exportOptions(runtime, template, project.dir, request.outputDir, signal)), signal,
      )
    })
  }

  /**
   * Check a Web export the way players meet it: serve its folder on a loopback port, open its page in the browser that
   * `webCheckCommand` starts, watch the game run without input for `webCheckSeconds` once it draws frames steadily, and
   * report when it started and became playable, its freezes, frame rate, draw calls, the errors and warnings it printed,
   * findings about them, the problems that make the build unfit to publish, and, when the request names a file, a
   * screenshot of the page as the check last saw it. A check takes one of the `maxHeadlessProcesses` slots of script
   * checks and exports. For other plugins on the Host; the Game tab does not call it.
   * @param request - the export folder, its page, and where to save the screenshot.
   * @param signal - cancellation; it stops the browser.
   * @returns what the check saw.
   * @throws {GodotWebCheckError} when `webCheckCommand` is empty, or the browser ends without a result.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the check starts.
   * @throws {Error} when the request names a screenshot path that is not absolute.
   */
  async checkWeb(request: GodotWebCheckRequest, signal: AbortSignal): Promise<GodotWebCheck> {
    if (request.screenshot !== undefined && !isAbsolute(request.screenshot)) {
      throw new Error(`A Web check's screenshot must be an absolute path, not ${JSON.stringify(request.screenshot)}.`)
    }
    if (this.config.webCheckCommand.length === 0) throw new GodotWebCheckError(WEB_CHECK_UNAVAILABLE)
    return await this.headless.run(signal, async () => {
      await this.awaitMemory('a Web check', signal)
      return await checkWebBuild({
        subprocess: this.ctx.subprocess,
        command: this.config.webCheckCommand,
        outputDir: request.outputDir,
        entry: request.entry ?? WEB_EXPORT_ENTRY,
        seconds: this.config.webCheckSeconds,
        startTimeoutMs: this.config.webCheckStartTimeoutMs,
        timeoutMs: this.config.webCheckTimeoutMs,
        graceMs: this.config.stopGraceMs,
        outputBytes: this.config.processOutputBytes,
        ...request.screenshot === undefined ? {} : { screenshot: request.screenshot },
        signal,
      })
    })
  }

  /**
   * Export a project for one desktop platform with WASD Engine's Godot runtime: one ZIP file named after the game,
   * holding the 64-bit x86 Windows executable with the game's pack embedded, or the universal macOS application bundle
   * signed ad hoc. The build opens full screen when the project's stretch mode, `display/window/stretch/mode`, is
   * `canvas_items` or `viewport`, unless the project sets `display/window/size/mode` or makes the window borderless,
   * transparent, or always on top; otherwise it opens the project's window. The first export for a platform downloads its
   * template, about 37 MB for Windows and 118 MB for macOS. While the export runs, the project imports the VRAM
   * compression formats the platform needs. The export, which imports the project, waits until the project's import steps
   * and checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
   * @param request - absolute project folder, platform, and output folder.
   * @param signal - cancellation; it stops the export process.
   * @returns the exported ZIP file.
   * @throws {GodotProjectError} without `project.godot` in the project folder.
   * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
   * @throws {GodotExportError} when the export writes no ZIP file or does not finish within `exportTimeoutMs`.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
   */
  async exportDesktop(request: GodotDesktopExportRequest, signal: AbortSignal): Promise<GodotDesktopExport> {
    const project = await resolveGodotProject(request.projectDir, '.', signal)
    const runtime = await this.requireRuntime(signal)
    await this.ctx.parallel('godot/prepare-project', project.dir, signal)
    const template = await this.desktopTemplates[request.platform].resolve(signal)
    return await this.headless.run(signal, async () => {
      await this.awaitMemory(`a Godot ${DESKTOP_TEMPLATES[request.platform].platform} export`, signal)
      const options = this.exportOptions(runtime, template, project.dir, request.outputDir, signal)
      return await this.imports.exclusive(project.dir, () => exportDesktop({ ...options, platform: request.platform }), signal)
    })
  }

  /**
   * Export a project for one mobile platform with WASD Engine's Godot runtime: for Android, one APK file named after the
   * game for 64-bit ARM phones and tablets, signed with this computer's Android key, which the first Android export
   * generates; for iOS, an Xcode project that builds the app on a Mac, signed for the request's Team ID, else the one
   * team of the Mac's Apple Development certificates, else none, so that Xcode asks. An Android export first finds a
   * JDK and the Android SDK (`androidJavaPath`, `androidSdkPath`). The first export for a platform downloads its
   * template, about 102 MB for Android and 193 MB for iOS. While the export runs, the project imports the ETC2/ASTC
   * textures mobile builds need. The export, which imports the project, waits until the project's import steps and
   * checks in this Host have ended. For other plugins on the Host; the Game tab does not call it.
   * @param request - absolute project folder, platform, output folder, and for iOS the Team ID.
   * @param signal - cancellation; it stops the export process.
   * @returns the build.
   * @throws {Error} when the request's Team ID is not 10 capital letters and digits, before the export starts.
   * @throws {GodotProjectError} without `project.godot` in the project folder.
   * @throws {GodotAndroidToolchainError} when an Android export finds no JDK or Android SDK, or cannot make or read its key.
   * @throws {GodotTemplateError} when the platform's template cannot be downloaded.
   * @throws {GodotExportError} when the export writes no build or does not finish within `exportTimeoutMs`.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
   */
  async exportMobile(request: GodotMobileExportRequest, signal: AbortSignal): Promise<GodotMobileExport> {
    if (request.appleTeamId !== undefined && !APPLE_TEAM_ID.test(request.appleTeamId)) {
      throw new Error(`An Apple Developer Team ID is 10 capital letters and digits, such as ABCDE12345, not ${JSON.stringify(request.appleTeamId)}.`)
    }
    const project = await resolveGodotProject(request.projectDir, '.', signal)
    // A computer that cannot build for Android learns it before the template downloads.
    const toolchain = request.platform === 'android'
      ? await findAndroidToolchain({
        javaPath: this.config.androidJavaPath, sdkPath: this.config.androidSdkPath,
        env: process.env, platform: process.platform, home: homedir(),
      })
      : undefined
    const runtime = await this.requireRuntime(signal)
    await this.ctx.parallel('godot/prepare-project', project.dir, signal)
    const template = await this.mobileTemplates[request.platform].resolve(signal)
    const limits = {
      timeoutMs: this.config.exportTimeoutMs, graceMs: this.config.stopGraceMs, outputBytes: this.config.processOutputBytes, signal,
    }
    return await this.headless.run(signal, async () => {
      await this.awaitMemory(`a Godot ${MOBILE_TEMPLATES[request.platform].platform} export`, signal)
      const common = this.exportOptions(runtime, template, project.dir, request.outputDir, signal)
      if (toolchain === undefined) {
        const appleTeamId = request.appleTeamId ?? await detectAppleTeam({
          ...limits, subprocess: this.ctx.subprocess, platform: process.platform, now: new Date(),
        })
        return await this.imports.exclusive(project.dir, () => exportMobile({ ...common, platform: 'ios', appleTeamId }), signal)
      }
      const keystore = await ensureAndroidKeystore({
        ...limits, subprocess: this.ctx.subprocess, folder: join(this.config.dataRoot, ANDROID_KEY_FOLDER), java: toolchain.java,
        platform: process.platform, env: process.env,
      })
      // Godot keeps editor settings of the export's own here, filled from the environment instead of the user's.
      const home = await mkdtemp(join(tmpdir(), 'wasd-godot-android-'))
      try {
        return await this.imports.exclusive(project.dir, () => exportMobile({
          ...common, platform: 'android', env: androidExportEnvironment(toolchain, keystore, home, process.env), keystore: keystore.path,
          keystoreCreated: keystore.created, now: new Date(),
        }), signal)
      } finally {
        await rm(home, { recursive: true, force: true })
      }
    })
  }

  /**
   * Export a project as a Linux x86_64 dedicated server with WASD Engine's Godot runtime: one executable,
   * `server.x86_64`, with the pack embedded and the visuals of every resource stripped, which a game server host starts
   * with `--headless`. The first export downloads the Linux release template. Like a Web export, the export waits until
   * the project's import steps and checks in this Host have ended. For other plugins on the Host; the Game tab does not
   * call it.
   * @param request - absolute project folder and output folder.
   * @param signal - cancellation; it stops the export process.
   * @returns the executable.
   * @throws {GodotProjectError} without `project.godot` in the project folder.
   * @throws {GodotTemplateError} when the Linux template cannot be downloaded.
   * @throws {GodotExportError} when the export writes no executable or does not finish within `exportTimeoutMs`.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the export starts.
   */
  async exportServer(request: GodotServerExportRequest, signal: AbortSignal): Promise<GodotServerExport> {
    const project = await resolveGodotProject(request.projectDir, '.', signal)
    const runtime = await this.requireRuntime(signal)
    const template = await this.serverTemplates.resolve(signal)
    return await this.headless.run(signal, async () => {
      await this.awaitMemory('a Godot dedicated server export', signal)
      return await this.imports.exclusive(
        project.dir, () => exportServer(this.exportOptions(runtime, template, project.dir, request.outputDir, signal)), signal,
      )
    })
  }

  /**
   * Run a group of headless instances of a project at once, each running the main scene with environment entries of
   * its own, such as a multiplayer game's server and its clients in a local test. The group first imports the project
   * when its import data may be outdated, and holds one of the `maxHeadlessProcesses` slots and the project's import
   * turn while it runs. For other plugins on the Host; the Game tab and the `godot_*` tools do not call it.
   * @param request - absolute project folder, the instances, and the group's deadline.
   * @param signal - cancellation; it stops every instance.
   * @returns how each instance ended, with the end of its output.
   * @throws {GodotProjectError} without `project.godot` in the project folder.
   * @throws {GodotInstancesError} when the group asks for no instance or more than this computer runs at once.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the group starts.
   */
  async runInstances(request: GodotInstancesRequest, signal: AbortSignal): Promise<GodotInstancesReport> {
    const limit = processLimit({
      max: this.config.maxInstances, memoryBytes: this.config.instanceMemoryBytes, cores: this.config.instanceCores,
    }, this.machine)
    if (request.instances.length === 0) throw new GodotInstancesError('A group of instances needs at least one instance.')
    if (request.instances.length > limit) {
      throw new GodotInstancesError(`This computer runs at most ${String(limit)} headless instances of a game at once; ${String(request.instances.length)} were asked for.`)
    }
    if (!Number.isInteger(request.timeoutMs) || request.timeoutMs < 1 || request.timeoutMs > MAX_TIMER_MS) {
      throw new GodotInstancesError('timeoutMs must be a whole number of milliseconds from 1.')
    }
    const project = await resolveGodotProject(request.projectDir, '.', signal)
    const runtime = await this.requireRuntime(signal)
    return await this.headless.run(signal, async () => {
      await this.awaitMemory('a group of headless Godot instances', signal)
      return await this.imports.exclusive(project.dir, async () => {
        const imported = this.config.importBeforeRun && await this.imports.outdated(project.dir, signal)
          ? importReport(await this.importStep(runtime, project.dir, signal), this.config.importTimeoutMs).issues.filter(issue => issue.level !== 'warning')
          : []
        const instances = await runInstanceGroup({
          subprocess: this.ctx.subprocess,
          runtime,
          projectDir: project.dir,
          instances: request.instances,
          timeoutMs: request.timeoutMs,
          hostPid: process.pid,
          graceMs: this.config.stopGraceMs,
          outputBytes: this.config.processOutputBytes,
          signal,
        })
        return {
          projectDir: project.dir,
          instances,
          importIssues: imported.slice(0, LISTED_ENGINE_ISSUES).map(issue => issue.file === undefined ? issue.message : `${issue.file}${issue.line === undefined ? '' : `:${String(issue.line)}`}: ${issue.message}`),
        }
      }, signal)
    })
  }

  /**
   * Record the Session's game for other Host plugins, such as the previews of WASD Engine Plugins: frames at a steady
   * interval for `seconds` of real time while `events` play, and one larger still. When the Session runs no game, or
   * a game of another project, the recording first starts the project's game as `godot_run` does, muted as
   * `agentRunsMuted` says, and lets it run `startSeconds`; the Game tab shows that run like any other. The Game tab's
   * frame stream stays as it is, because every frame is a screenshot request.
   * @param agent - the Session's live Agent.
   * @param request - project, duration, sizes, still, input, and whether to stop a game the recording started.
   * @param signal - cancellation; it cancels the input too, and stops a game the recording started when
   *   `stopStarted` is set.
   * @returns the frames, the still, and whether the recording started the game.
   * @throws {GodotInputError} for a number outside its range, invalid events, or screenshot coordinates without a
   *   screenshot of the running game.
   * @throws {GodotProjectError} when the recording must start a game and finds no project.
   * @throws {GodotRequestError} when the game refuses a screenshot or an input event, or does not answer in time.
   */
  async record(agent: Agent, request: GodotRecordRequest, signal: AbortSignal): Promise<GodotRecording> {
    checkRecordRequest(request)
    const events = request.events === undefined ? undefined : parseInputEvents(request.events, MAX_INPUT_EVENTS)
    const session = this.sessions.session(agent)
    const workingDirectory = await this.ctx.workingDirectory.ensure(agent, signal)
    const project = await resolveGodotProject(workingDirectory, request.project, signal)
    let run = session.game
    const start = run === undefined || run.terminal || run.view().projectDir !== project.dir
    let delivered = events
    if (events !== undefined && request.coordinateSpace !== 'window' && hasPointerEvents(events)) {
      // A game the recording starts has no screenshot yet, so its coordinates fail before it starts.
      const frame = session.screenshot
      if (start || frame === undefined || frame.runId !== run?.id) {
        throw new GodotInputError('Mouse coordinates are screenshot pixels, but this game has no screenshot yet; take one with godot_screenshot first, or pass coordinate_space "window".')
      }
      delivered = screenshotToWindow(events, frame)
    }
    let started = false
    try {
      if (start) {
        run = await this.startRun(agent, { project: project.dir, muted: this.config.agentRunsMuted }, 'agent', signal)
        // Only a run this recording started is its to stop: a start that failed leaves the Session's game alone.
        started = true
        await untilAborted(run.started(), signal)
        if (request.startSeconds > 0) await delay(request.startSeconds * 1000, signal)
      }
      // A run exists here: the Session had one, or the recording started one.
      const recorded = run as GodotRun
      if (recorded.terminal) {
        const view = recorded.view()
        throw new Error(`The game did not keep running (${view.phase}).${view.message === undefined ? '' : `\n${view.message}`}`)
      }
      if (!recorded.connected) throw new Error('The game is starting or stopping; start it with godot_run and record again.')
      const captured = await captureRecording(recorded, {
        durationMs: request.seconds * 1000,
        frameMs: request.frameMs,
        maxWidth: request.maxWidth,
        ...request.frameQuality === undefined ? {} : { frameQuality: request.frameQuality },
        stillWidth: request.stillWidth,
        stillAtMs: request.stillAt * 1000,
        ...delivered === undefined ? {} : { events: delivered },
      }, signal)
      return { ...captured, started }
    } finally {
      if (started && request.stopStarted && session.run === run) await this.sessions.stop(session)
    }
  }

  /**
   * Import a project with the editor's headless import step, which also loads its enabled editor plugins, for other
   * Host plugins such as the game add-ons installer; the Game tab and the `godot_*` tools do not call it. The step
   * waits for an install of the runtime that the user chose, for a process slot, and for the project's other import
   * steps and checks in this Host.
   * @param projectDir - absolute folder that holds `project.godot`.
   * @param signal - cancellation; it stops the import process.
   * @returns the errors and warnings it logged, with a warning when it did not end normally, or undefined when no Godot
   *   runtime is there and none could be installed.
   * @throws {GodotProjectError} without `project.godot` in the folder.
   * @throws {GodotScriptError} when the import cannot start.
   * @throws {LowMemoryError} when the computer has less than `minAvailableMemoryBytes` available for `memoryWaitMs` as the import starts.
   */
  async importProject(projectDir: string, signal: AbortSignal): Promise<GodotImportReport | undefined> {
    const project = await resolveGodotProject(projectDir, '.', signal)
    let runtime: ResolvedGodotRuntime
    try {
      runtime = await this.requireRuntime(signal)
    } catch (error) {
      if (error instanceof GodotUnavailableError) return undefined
      throw error
    }
    return await this.headless.run(signal, async () => {
      await this.awaitMemory('a Godot import', signal)
      return await this.imports.exclusive(project.dir, async () => {
        return importReport(await this.importStep(runtime, project.dir, signal), this.config.importTimeoutMs)
      }, signal)
    })
  }

  /** One import step of a project, within the project's turn in the import order. */
  private async importStep(runtime: ResolvedGodotRuntime, projectDir: string, signal: AbortSignal): Promise<GodotImportOutcome> {
    try {
      return await this.imports.import({
        subprocess: this.ctx.subprocess,
        runtime,
        projectDir,
        hostPid: process.pid,
        timeoutMs: this.config.importTimeoutMs,
        graceMs: this.config.stopGraceMs,
        outputBytes: this.config.processOutputBytes,
        signal,
      })
    } catch (error) {
      signal.throwIfAborted()
      throw new GodotScriptError(`The Godot import step could not start: ${(error as Error).message}`, { cause: error })
    }
  }

  /**
   * The project a request names, or the Session's running game's when it names none, with the Session's working
   * directory, which a request's paths are relative to.
   * @param agent - the calling Agent.
   * @param requested - the project folder the request names.
   * @param signal - cancellation.
   * @returns the working directory and the project.
   * @throws {GodotProjectError} when the named folder holds no `project.godot`.
   */
  private async requestedProject(agent: Agent, requested: string | undefined, signal: AbortSignal) {
    const workingDirectory = await this.ctx.workingDirectory.ensure(agent, signal)
    const current = this.sessions.session(agent).game?.project
    const project = requested === undefined && current !== undefined
      ? current
      : await resolveGodotProject(workingDirectory, requested, signal)
    return { workingDirectory, project }
  }

  /**
   * The Session's live Agent, resumed through the Session controller when the Session has none, as the GUI resumes
   * it for a prompt.
   * @throws the controller's Session failure, such as `session/not-found` or `session/writer-held`.
   */
  private async activate(sessionId: SessionId, signal: AbortSignal): Promise<Agent> {
    const controller = this.ctx.get('sessionController')
    if (controller === undefined) {
      throw new Error('Godot plugin: starting a game from the Game tab needs the sessionController service, which this Host does not compose.')
    }
    // A cancelled call starts no resume; cancellation stops only this wait for a resume that began.
    signal.throwIfAborted()
    const result = await untilAborted(controller.resolveAgent(sessionId), signal)
    if ('error' in result) throw result.error
    return result.agent
  }

  private scripts(): Promise<{ readonly harness: string; readonly check: string }> {
    this.payload ??= Promise.all([
      materializePayload(new URL('../runtime/wasd_harness.gd', import.meta.url), this.config.dataRoot),
      materializePayload(new URL('../runtime/wasd_check.gd', import.meta.url), this.config.dataRoot),
    ]).then(([harness, check]) => ({ harness, check }), (error: unknown) => {
      this.payload = undefined
      throw error
    })
    return this.payload
  }

  /**
   * The folder a Session works in, read without resuming the Session.
   * @param sessionId - the Session.
   * @param signal - cancellation.
   * @returns the absolute folder, or undefined when this Host cannot read the Session.
   */
  private async sessionFolder(sessionId: SessionId, signal: AbortSignal): Promise<string | undefined> {
    const agent = this.ctx.agents.get(sessionId)
    if (agent !== undefined) return await this.ctx.workingDirectory.ensure(agent, signal)
    const query = this.ctx.get('sessionQuery')
    if (query === undefined) return undefined
    try {
      using observation = await query.observeSession(sessionId, { signal })
      return observation.projections?.values.workingDirectory ?? observation.header.cwd ?? this.ctx.workingDirectory.defaultDirectory
    } catch (_unreadable) {
      // A Session that cannot be read, such as one that has no turn yet, has no folder to look at.
      signal.throwIfAborted()
      return undefined
    }
  }

  /**
   * The runtime of a new run or another Godot process. While it is not there, this waits for the install of a user who
   * builds games with Godot, as while Godot downloads after the introduction, or who started it in the Game tab.
   * @throws {GodotUnavailableError} whose message says why there is none.
   */
  private async requireRuntime(signal: AbortSignal): Promise<ResolvedGodotRuntime> {
    const runtime = await this.runtime.resolve(signal)
    if (runtime !== undefined) return runtime
    const wanted = this.ctx.get('gameEngines')?.chosen()?.includes('godot') === true || this.runtime.latest().state === 'installing'
    const view = await (wanted ? this.runtime.install(signal) : this.runtime.view(signal))
    const installed = view.state === 'ready' ? await this.runtime.resolve(signal) : undefined
    if (installed !== undefined) return installed
    const reason = view.message ?? RUNTIME_MISSING_MESSAGE
    throw new GodotUnavailableError(view.state === 'failed' ? `Godot could not be installed: ${reason}` : reason)
  }

  private async startRun(
    agent: Agent,
    request: GodotRunRequest & { readonly muted: boolean },
    startedBy: GodotRunStarter,
    signal: AbortSignal,
  ): Promise<GodotRun> {
    const size = parseWindowSize(request.width, request.height)
    const args = parseGameArgs(request.args ?? [])
    const engineArgs = parseEngineArgs(request.engineArgs ?? [])
    const session = this.sessions.session(agent)
    const workingDirectory = await this.ctx.workingDirectory.ensure(agent, signal)
    const project = await resolveGodotProject(workingDirectory, request.project, signal)
    const scene = request.scene === undefined ? undefined : await resolveScene(project, request.scene)
    // A small project window that scales its content grows when the run names no size.
    const window = size === undefined ? project.window : undefined
    const scaled = window === undefined ? undefined : defaultWindowSize(window, this.config.minWindowHeight)
    // A C# project fails before it stops the Session's game.
    await refuseCSharp(project, signal)
    const runtime = await this.requireRuntime(signal)
    await this.ctx.parallel('godot/prepare-project', project.dir, signal)
    const { harness } = await this.scripts()
    signal.throwIfAborted()
    return await this.launch(session, {
      startedBy,
      project,
      ...scene === undefined ? {} : { scene },
      ...size === undefined ? {} : { size },
      ...scaled === undefined ? {} : { size: { width: scaled.width, height: scaled.height }, scale: scaled.factor },
      args,
      engineArgs,
      muted: request.muted,
      web: request.web === true,
      runtime,
      windowless: this.runtime.windowless(),
      harnessPath: harness,
      importBeforeRun: this.config.importBeforeRun,
      startTimeoutMs: this.config.startTimeoutMs,
      stopGraceMs: this.config.stopGraceMs,
    }, signal)
  }

  /** Start or restart the Session's game with another engine, once its plugin resolved the project. */
  private async startEngineRun(
    provider: GameEngineProvider,
    agent: Agent,
    request: GodotRunRequest & { readonly muted: boolean },
    startedBy: GodotRunStarter,
    signal: AbortSignal,
  ): Promise<GodotRun> {
    const args = parseGameArgs(request.args ?? [])
    const session = this.sessions.session(agent)
    const { project, scene, size, launch, stream, startTimeoutMs, stopGraceMs } = await provider.open(agent, request, signal)
    signal.throwIfAborted()
    return await this.launch(session, {
      startedBy,
      project,
      ...scene === undefined ? {} : { scene },
      ...size === undefined ? {} : { size },
      args,
      engineArgs: [],
      muted: request.muted,
      web: false,
      runtime: launch,
      windowless: true,
      harnessPath: '',
      importBeforeRun: true,
      ...stream === undefined ? {} : { stream },
      startTimeoutMs,
      stopGraceMs,
    }, signal)
  }

  /**
   * Replace the Session's run with a new one. A start by an agent waits for a run slot and for memory.
   * @param session - the Session's state.
   * @param game - what starts; the configuration fills in the limits that every run has, and the stream's settings that
   *   the game names none of.
   * @param signal - cancellation of the wait.
   * @returns the new run, launched.
   */
  private launch(
    session: GodotSession,
    game: Omit<GodotRunSpec, 'runId' | 'hostPid' | 'importTimeoutMs' | 'requestTimeoutMs' | 'busyTimeoutMs' | 'outputBytes' | 'maxLogEntries' | 'stream' | 'hidden'>
      & Pick<GameEngineGame, 'stream'>,
    signal: AbortSignal,
  ): Promise<GodotRun> {
    const { config } = this
    const wait = game.startedBy === 'agent' ? { slotMs: config.runSlotWaitMs, memoryMs: config.memoryWaitMs, signal } : undefined
    return this.sessions.replace(session, () => GodotRun.launch({
      ...game,
      runId: randomUUID(),
      hostPid: process.pid,
      importTimeoutMs: config.importTimeoutMs,
      requestTimeoutMs: config.requestTimeoutMs,
      busyTimeoutMs: config.busyTimeoutMs,
      outputBytes: config.processOutputBytes,
      maxLogEntries: config.maxLogEntries,
      stream: {
        fps: config.streamFps, quality: config.streamQuality, maxWidth: config.streamMaxWidth, lossless: config.streamLossless,
        ...game.stream,
      },
      hidden: { fps: config.hiddenFps, delayMs: config.hiddenDelayMs },
    }, {
      subprocess: this.ctx.subprocess,
      sequence: this.sequence,
      imports: this.imports,
      warn: (message) => { this.ctx.logger.warn(message) },
    }), wait)
  }

  private async check(agent: Agent, request: CheckRequest, signal: AbortSignal): Promise<CheckReport> {
    const { workingDirectory, project } = await this.requestedProject(agent, request.project, signal)
    const selection = await selectScripts(project.dir, workingDirectory, request.paths, signal)
    if (selection.paths.length === 0) return { projectDir: project.dir, scripts: [], total: 0 }
    const runtime = await this.requireRuntime(signal)
    const { check } = await this.scripts()
    const { scripts, importWarning } = await this.headless.run(signal, async () => {
      await this.awaitMemory('a Godot script check', signal)
      return await checkProject({
        imports: this.imports,
        subprocess: this.ctx.subprocess,
        runtime,
        projectDir: project.dir,
        checkScript: check,
        paths: selection.paths,
        hostPid: process.pid,
        timeoutMs: this.config.importTimeoutMs,
        graceMs: this.config.stopGraceMs,
        outputBytes: this.config.processOutputBytes,
        signal,
      })
    })
    return { projectDir: project.dir, scripts, total: selection.total, ...importWarning === undefined ? {} : { importWarning } }
  }

  /** Folder of the restore records that exports write before they change a project's files. */
  private get restoreDir(): string {
    return join(this.config.dataRoot, EXPORT_RESTORE_FOLDER)
  }

  /**
   * Return the files of the projects whose exports the app quit during, each in the project's turn of exports, checks,
   * and imports. A project that cannot be restored keeps its record, which its next export replays, and is logged.
   * @param signal - ends the work when the plugin stops.
   */
  private async restoreInterruptedExports(signal: AbortSignal): Promise<void> {
    let projects: string[]
    try {
      projects = await pendingExportRestores(this.restoreDir)
    } catch (error) {
      this.ctx.logger.warn(`Godot plugin: cannot read the export restore records: ${(error as Error).message}`)
      return
    }
    for (const projectDir of projects) {
      try {
        await this.imports.exclusive(projectDir, () => replayExportRestore(this.restoreDir, projectDir), signal)
      } catch (error) {
        // A plugin that stops ends the work; its next start replays what is left.
        if (signal.aborted) return
        this.ctx.logger.warn(`Godot plugin: cannot restore the files of ${projectDir} after an interrupted export: ${(error as Error).message}`)
      }
    }
  }

  /**
   * The memory that a start lacks.
   * @returns the memory available and needed while the computer has less than `minAvailableMemoryBytes` available, and
   *   undefined otherwise.
   */
  private memoryShortage(): MemoryShortage | undefined {
    return memoryShortage(this.config.minAvailableMemoryBytes, this.machine.availableMemoryBytes)
  }

  /**
   * Wait until the computer has `minAvailableMemoryBytes` available, checking every `memoryRecheckMs`.
   * @param what - what waits to start, as the error names it.
   * @param signal - cancellation.
   * @throws {LowMemoryError} naming `what` when memory is still short after `memoryWaitMs`.
   */
  private async awaitMemory(what: string, signal: AbortSignal): Promise<void> {
    const began = Date.now()
    for (;;) {
      const shortage = this.memoryShortage()
      if (shortage === undefined) return
      const waited = Date.now() - began
      if (waited >= this.config.memoryWaitMs) throw new LowMemoryError(what, shortage, waited)
      await delay(Math.min(this.config.memoryRecheckMs, this.config.memoryWaitMs - waited), signal)
    }
  }

  /**
   * Run a script request: import the project first when its import data may be outdated, then run the script once, or
   * once per entry of `runs`, as many at once as the `godot_script` slots allow, each beside the project's other script
   * runs but never during an import, check, or export of the project.
   */
  private async script(agent: Agent, request: GodotScriptRequest, signal: AbortSignal): Promise<GodotScriptReport | GodotScriptRunsReport> {
    const { workingDirectory, project } = await this.requestedProject(agent, request.project, signal)
    const script = await resolveScript(project.dir, workingDirectory, request.script)
    const seconds = request.timeoutSeconds ?? DEFAULT_SCRIPT_SECONDS
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SCRIPT_SECONDS) {
      throw new GodotScriptError(`timeout_seconds must be an integer from 1 to ${MAX_SCRIPT_SECONDS}.`)
    }
    const { fixedFps } = request
    if (fixedFps !== undefined && (!Number.isInteger(fixedFps) || fixedFps < 1 || fixedFps > MAX_FIXED_FPS)) {
      throw new GodotScriptError(`fixed_fps must be an integer from 1 to ${MAX_FIXED_FPS}.`)
    }
    const requested = request.runs
    if (requested !== undefined && (requested.length === 0 || requested.length > MAX_SCRIPT_RUNS)) {
      throw new GodotScriptError(`runs must hold from 1 to ${MAX_SCRIPT_RUNS} runs.`)
    }
    for (const run of requested ?? []) {
      if (run.name !== undefined && (run.name.trim() === '' || run.name.length > MAX_RUN_NAME_CHARS)) {
        throw new GodotScriptError(`A run's name must have from 1 to ${MAX_RUN_NAME_CHARS} characters.`)
      }
    }
    const runtime = await this.requireRuntime(signal)
    const options = {
      subprocess: this.ctx.subprocess,
      runtime,
      projectDir: project.dir,
      hostPid: process.pid,
      graceMs: this.config.stopGraceMs,
      outputBytes: this.config.processOutputBytes,
      signal,
    }
    // Like a check, a script sees the classes and resources added since the last import only after an import.
    const importIssues: EngineIssue[] = this.config.importBeforeRun && await this.imports.outdated(project.dir, signal)
      ? await this.headless.run(signal, async () => {
        await this.awaitMemory('a Godot import', signal)
        return await this.imports.exclusive(project.dir, async () => await this.imports.outdated(project.dir, signal)
          ? importReport(await this.importStep(runtime, project.dir, signal), this.config.importTimeoutMs).issues.filter(issue => issue.level !== 'warning')
          : [], signal)
      })
      : []
    const resultsDir = await createCallFolder(project.dir, this.config.keptScriptResults, new Date())
    try {
      const turns = this.scriptTurns(project.dir, request.exclusive === true)
      const common = request.args ?? []
      if (requested === undefined) {
        const run: ScriptRun = { args: common, folder: join(resultsDir, '1'), ownUserData: false }
        const report = await turns.turn(() => runScript(options, script, fixedFps, run, seconds * 1000), signal)
        if (importIssues.length === 0) return report
        return {
          ...report,
          issues: [...importIssues, ...report.issues].slice(0, LISTED_ENGINE_ISSUES),
          totalIssues: importIssues.length + report.totalIssues,
        }
      }
      const runs = requested.map((run, index): ScriptRun => {
        const folder = run.name === undefined ? '' : runFolderName(run.name)
        return {
          ...run.name === undefined ? {} : { name: run.name },
          args: [...common, ...run.args ?? []],
          folder: join(resultsDir, folder === '' ? String(index + 1) : `${String(index + 1)}-${folder}`),
          ownUserData: true,
        }
      })
      return await runScriptRuns(options, {
        script,
        ...fixedFps === undefined ? {} : { fixedFps },
        runs,
        timeoutMs: seconds * 1000,
        deadline: Date.now() + MAX_SCRIPT_CALL_SECONDS * 1000,
        resultsDir,
        importIssues: importIssues.slice(0, LISTED_ENGINE_ISSUES),
      }, turns)
    } finally {
      await finishCallFolder(resultsDir)
    }
  }

  /**
   * How the runs of one script call take turns: a `godot_script` slot, or every slot and every slot of checks and
   * exports for a call that runs alone, then the project's shared turn, and enough available memory.
   * @param projectDir - absolute project folder.
   * @param alone - whether each run runs while no other script run, check, or export of the Host runs.
   * @returns the turns.
   */
  private scriptTurns(projectDir: string, alone: boolean): ScriptRunTurns {
    const start = <T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> => this.imports.shared(projectDir, async () => {
      await this.awaitMemory('a Godot script', signal)
      return await task()
    }, signal)
    if (!alone) return { parallel: this.scriptSlots.limit, turn: (task, signal) => this.scriptSlots.run(signal, () => start(task, signal)) }
    return {
      parallel: 1,
      turn: (task, signal) => this.headless.runAlone(signal, () => this.scriptSlots.runAlone(signal, () => start(task, signal))),
    }
  }
}
