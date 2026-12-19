/**
 * What the Godot controller builds from its configuration before it serves: the runtime release and the guide in the
 * system prompt, the checks of the configured paths, the export templates of each platform, and the failures it
 * reports for a game that is not running or a Remote call that failed.
 */
import { isAbsolute } from 'node:path'
import type { GameEngineView } from '@deepseek-ai/dsh-game-engines'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { nodeDownloadHost } from './download.ts'
import { GODOT_ERROR } from './errors.ts'
import { ExportTemplateManager } from './export-template.ts'
import type { Config } from './index.ts'
import { GodotInputError } from './input.ts'
import { GodotProjectError } from './project.ts'
import { GodotRunStateError } from './run.ts'
import { GodotSessionError, LowMemoryError, TooManyRunsError } from './runs.ts'
import { GodotRuntimeError, isDownloadUrl } from './runtime.ts'
import type { GodotDesktopPlatform, GodotMobilePlatform, GodotRuntimeView } from './types.ts'

/**
 * The Godot release, `major.minor`, of the runtime that the plugin installs: the start of `runtimeVersion`, such as
 * `4.8` for `4.8-wasd.2`.
 * @param config - the plugin configuration.
 * @returns the release, or undefined when `libgodotPath` and `runnerPath` name another runtime or `runtimeVersion` does not start with one.
 */
export function godotRelease(config: Pick<Config, 'runtimeVersion' | 'libgodotPath'>): string | undefined {
  if (config.libgodotPath !== '') return undefined
  return /^(\d+\.\d+)(?=[.+-]|$)/u.exec(config.runtimeVersion)?.[1]
}

/**
 * Renderer selection for both the Session and connected agents. Every new 3D game raises the Compatibility renderer's
 * light limit, whichever renderer it uses, because its Web builds draw with that one.
 */
export const RENDERING_GUIDANCE = 'Default new 3D games to desktop Forward+ with renderer/rendering_method="forward_plus" under [rendering] and "Forward Plus" in config/features. Whichever renderer a new 3D game uses, also set limits/opengl/max_renderable_lights=128 under [rendering]: Web builds draw with the Compatibility renderer, whose default limit of 32 lights can turn whole views black. Preserve existing renderers. In a new WASD project with wasd-look allowed, the first run supplies lighting for an unlit 3D world. Set visuals/style="natural" or "cinematic" under [wasd], or visuals/enabled=false for custom lighting or 2D. Test the desktop player camera first. Only for a requested Web target, check Compatibility with godot_run web: true and verify the Web export. When the user asks to release, export, or share the game, do only that, without changing the game, and tell them what the check found.'

/**
 * The `godot` system prompt section.
 * @param release - the Godot release that the tools run, when known.
 * @returns the section text.
 */
export function godotPrompt(release: string | undefined): string {
  const builtIn = release === undefined
    ? 'Godot is built in: the godot_* tools run it, so making, checking, and running a game need no Godot editor or godot command. '
      + 'Do not look for one or download one. For a new game, first write project.godot, whose [physics] section sets '
      + '3d/physics_engine="Jolt Physics", a main scene, and its scripts.'
    : `Godot ${release} is built in: the godot_* tools run it, so making, checking, and running a game need no Godot editor or godot command. `
      + `Do not look for one or download one. Write code for Godot ${release}. For a new game, first write project.godot, whose `
      + `config/features starts with "${release}" and whose [physics] section sets 3d/physics_engine="Jolt Physics", a main scene, `
      + 'and its scripts.'
  return `# Godot games

${builtIn}

Test a Godot project with the godot_* tools:
1. Each message you send re-reads your whole context, so send few. Write several files per message. Read a file you wrote again only once your context was summarized: whole, with the others you need, in one message.
2. godot_run starts the game and reports import and startup errors. Later restarts keep its launch options (scene, args, engine_args, web).
3. godot_play tests in one call: it restarts the game when a project file changed, runs your steps in order (code, events, click, wait, shot), and returns their values and printed lines, the new errors and warnings, and one image of all shots. Test a whole feature per call: enter the game, set up a state with code, act, wait, take a shot, then the next state.
4. Send a step's edits and the godot_play that tests them in one message: your calls run in the order you wrote them. For the game's graphics review, save a shot with save and pass that file to graphics_review in the same message.
5. Fix everything a result shows before you test again. "No new errors or warnings." at its end means the log is clean: do not call godot_logs to check.
6. godot_eval, godot_input, godot_wait, and godot_screenshot do one action each. godot_view draws any camera or a model alone, godot_record saves a video while its code plays the game, and godot_check checks scripts the game has not loaded.
The user can watch and play the running game in the Game panel.

${RENDERING_GUIDANCE}`
}

/**
 * Godot's installation as the choice of game engines shows it.
 * @param view - the runtime view.
 * @returns the engine's view.
 */
export function godotEngineView(view: GodotRuntimeView): GameEngineView {
  return {
    id: 'godot',
    state: view.state,
    ...view.version === undefined ? {} : { version: view.version.replace(/-stable$/u, '') },
    ...view.progress === undefined ? {} : {
      progress: { phase: view.progress.phase, receivedBytes: view.progress.completedBytes, totalBytes: view.progress.totalBytes },
    },
    ...view.message === undefined ? {} : { message: view.message },
  }
}

/** Why `godot_record` cannot record: no WASD Engine window encodes the video. */
export const NO_RECORDING_WINDOW = 'godot_record needs the WASD Engine window open, which encodes the video; it records once the window is connected.'

/** A Godot runtime does not resolve. Its code is `GODOT_UNAVAILABLE`. */
export class GodotUnavailableError extends HarnessError {
  override name = 'GodotUnavailableError'

  /**
   * @param message - why, for the model.
   * @param options - the failure that caused it.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, GODOT_ERROR.unavailable, options)
  }
}

/**
 * Refuse a configuration whose paths and download URLs the plugin cannot use: a relative `dataRoot`, `libgodotPath` and
 * `runnerPath` set apart or relative, and download URLs that are not https or of this computer.
 * @param config - validated configuration.
 * @throws {Error} naming the field to fix.
 */
export function validateConfig(config: Config): void {
  if (!isAbsolute(config.dataRoot)) throw new Error(`Godot plugin: dataRoot must be an absolute path, got ${JSON.stringify(config.dataRoot)}.`)
  if ((config.libgodotPath === '') !== (config.runnerPath === '')) throw new Error('Godot plugin: set libgodotPath and runnerPath together.')
  for (const [field, value] of [['libgodotPath', config.libgodotPath], ['runnerPath', config.runnerPath]] as const) {
    if (value !== '' && !isAbsolute(value)) throw new Error(`Godot plugin: ${field} must be an absolute path, got ${JSON.stringify(value)}.`)
  }
  if (!isDownloadUrl(config.runtimeManifestUrl)) {
    throw new Error(`Godot plugin: runtimeManifestUrl must be an https URL, or an http URL of this computer, got ${JSON.stringify(config.runtimeManifestUrl)}.`)
  }
  for (const field of TEMPLATE_FIELDS) {
    const archive = config[`${field}ArchiveUrl`]
    if (!isDownloadUrl(archive)) {
      throw new Error(`Godot plugin: ${field}ArchiveUrl must be an https URL, or an http URL of this computer, got ${JSON.stringify(archive)}.`)
    }
    const path = config[`${field}Path`]
    if (path !== '' && !isAbsolute(path)) throw new Error(`Godot plugin: ${field}Path must be an absolute path, got ${JSON.stringify(path)}.`)
  }
  for (const field of ['androidJavaPath', 'androidSdkPath'] as const) {
    const path = config[field]
    if (path !== '' && !isAbsolute(path)) throw new Error(`Godot plugin: ${field} must be an absolute path, got ${JSON.stringify(path)}.`)
  }
}

/** The export templates the configuration names, by the prefix of their fields. */
const TEMPLATE_FIELDS = ['webTemplate', 'windowsTemplate', 'macosTemplate', 'serverTemplate', 'androidTemplate', 'iosTemplate'] as const

/** A platform's template: the prefix of its configuration fields, the name messages use, and its file extension. */
export interface PlatformTemplate {
  readonly field: typeof TEMPLATE_FIELDS[number]
  readonly platform: string
  readonly extension: string
}

/** Each desktop platform's template. */
export const DESKTOP_TEMPLATES: Readonly<Record<GodotDesktopPlatform, PlatformTemplate>> = {
  windows: { field: 'windowsTemplate', platform: 'Windows', extension: '.exe' },
  macos: { field: 'macosTemplate', platform: 'macOS', extension: '.zip' },
}

/** Each mobile platform's template. */
export const MOBILE_TEMPLATES: Readonly<Record<GodotMobilePlatform, PlatformTemplate>> = {
  android: { field: 'androidTemplate', platform: 'Android', extension: '.apk' },
  ios: { field: 'iosTemplate', platform: 'iOS', extension: '.zip' },
}

/**
 * One export template's manager from the plugin configuration.
 * @param config - validated configuration.
 * @param field - the prefix of the template's fields.
 * @param platform - the platform as messages name it.
 * @param extension - the downloaded file's extension.
 * @returns the manager.
 */
export function templateManager(
  config: Config, field: typeof TEMPLATE_FIELDS[number], platform: string, extension: string,
): ExportTemplateManager {
  return new ExportTemplateManager({
    dataRoot: config.dataRoot,
    platform,
    field,
    archiveUrl: config[`${field}ArchiveUrl`],
    entry: config[`${field}Entry`],
    sha256: config[`${field}Sha256`],
    path: config[`${field}Path`],
    extension,
  }, nodeDownloadHost)
}

/**
 * The refusal of a request for a run that the Session does not have, or that does not accept requests.
 * @returns the Remote failure.
 */
export function notRunning(): RemoteError<'godot/not-running'> {
  return new RemoteError('godot/not-running', 'The game is not running.', {})
}

/**
 * Map a failure to the Remote failure the Game tab shows.
 * @param error - what the operation threw.
 * @returns the Remote failure of a coded error, such as one that another engine's plugin throws, which keeps its message;
 *   and the error itself when it is a Remote failure already, or has no code, such as a cancellation.
 */
export function remoteFailure(error: unknown): unknown {
  if (error instanceof RemoteError) return error
  if (error instanceof GodotProjectError) return new RemoteError('godot/no-project', error.message, { directory: error.directory }, { cause: error })
  if (error instanceof GodotRuntimeError || error instanceof GodotUnavailableError) {
    return new RemoteError('godot/runtime-unavailable', error.message, { message: error.message }, { cause: error })
  }
  if (error instanceof TooManyRunsError) return new RemoteError('godot/too-many-runs', error.message, { limit: error.limit }, { cause: error })
  if (error instanceof LowMemoryError) {
    const { availableBytes, requiredBytes } = error.shortage
    return new RemoteError('godot/low-memory', error.message, { availableBytes, requiredBytes }, { cause: error })
  }
  if (error instanceof GodotRunStateError || error instanceof GodotSessionError) return new RemoteError('godot/not-running', error.message, {}, { cause: error })
  if (error instanceof GodotInputError) return new RemoteError('gateway/bad-request', error.message, {}, { cause: error })
  if (error instanceof HarnessError) return new RemoteError('godot/request-failed', error.message, { message: error.message }, { cause: error })
  return error
}
