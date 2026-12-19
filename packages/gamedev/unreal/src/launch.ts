/**
 * The commands that start Unreal without a window: a project's game for the Game tab, and the project's editor for the
 * editor tools. WASD Engine's plugin comes from its data folder for the one process, so no project names it.
 * @module @deepseek-ai/dsh-unreal/src/launch
 */
import { join } from 'node:path'
import type { GameEngineLaunch } from '@deepseek-ai/dsh-godot'
import type { UnrealEngine } from './engine.ts'
import type { ReadyUnreal } from './installation.ts'
import { failureLines, parseErrors } from './log.ts'
import type { UnrealProject } from './project.ts'

/** The environment of every Unreal process. */
export const UNREAL_ENV: Readonly<Record<string, string | undefined>> = {
  // The Desktop Host runs as Node inside Electron, which no program of Unreal's may take over.
  ELECTRON_RUN_AS_NODE: undefined,
  // Unreal runs its own Python with its own modules, which writes no compiled files into the engine's folder.
  PYTHONHOME: undefined,
  PYTHONPATH: undefined,
  PYTHONDONTWRITEBYTECODE: '1',
}

/**
 * The environment of the Unreal processes of an engine. WASD Engine's own build also names the answers to Unreal's
 * questions about Xcode: for the shaders that this computer runs, and for a cook always Metal libraries, which every
 * Mac that runs a packaged game takes.
 * @param engine - the engine.
 * @param use - `run` for a game or an editor, `cook` for packaging.
 * @returns the changes to the Host's environment.
 */
export function unrealEnv(engine: UnrealEngine, use: 'run' | 'cook'): Readonly<Record<string, string | undefined>> {
  const { own } = engine
  if (own === undefined) return UNREAL_ENV
  return { ...UNREAL_ENV, DEVELOPER_DIR: own.developerDirs[use === 'run' && engine.platform.ownBuild?.shaders === 'Source' ? 'Source' : 'Libraries'] }
}

/** Unreal's option for shader model 5 where WASD Engine's own build hands Metal source code to the graphics processor. */
function shaderArgs({ own, platform }: UnrealEngine): string[] {
  return own !== undefined && platform.ownBuild?.shaders === 'Source' ? ['-sm5'] : []
}

/** What every Unreal process of WASD Engine starts with. */
export interface UnrealStart {
  /** The engine and the compiled plugin. */
  readonly ready: ReadyUnreal
  /** The project. */
  readonly project: UnrealProject
  /** More command-line options, from the plugin's configuration. */
  readonly engineArgs: readonly string[]
}

/** The game of one run. */
export interface GameStart extends UnrealStart {
  /** The map to open instead of the project's own. */
  readonly map: string | undefined
  /** Size of the picture in pixels. */
  readonly size: { readonly width: number; readonly height: number }
  /** Whether the game makes no sound. */
  readonly muted: boolean
  /** Most frames per second. */
  readonly maxFps: number
  /** The project's own log categories, whose messages belong to the game's log. */
  readonly logCategories: readonly string[]
  /** Arguments for the game itself. */
  readonly args: readonly string[]
  /** Deadline of the start, in milliseconds; the game stands still while it compiles its shaders. */
  readonly startTimeoutMs: number
}

/** The options of both the game and the editor. */
function sharedArgs(start: UnrealStart, port: number, token: string): string[] {
  return [
    `-PLUGIN=${start.ready.plugin}`, `-WasdPort=${port}`, `-WasdToken=${token}`, ...shaderArgs(start.ready.engine),
    // No window, no splash screen, no dialog, also after a crash, and the log on stdout.
    '-AgentMode', '-unattended', '-AgentModeTextStdOut', '-NoTraceServer',
    // The editor's own server for AI agents answers anyone on this computer, and its statistics go to Epic Games.
    '-ini:EditorPerProjectUserSettings:[/Script/ModelContextProtocol.ModelContextProtocolSettings]:bAutoStartServer=False',
    '-ini:EditorSettings:[/Script/UnrealEd.AnalyticsPrivacySettings]:bSendUsageData=False',
    ...start.engineArgs,
  ]
}

function program({ ready: { engine } }: UnrealStart): string {
  return join(engine.root, 'Engine', 'Binaries', engine.platform.name, engine.platform.editor)
}

/**
 * The command that starts a project's game.
 * @param start - the engine, the project, and the run's options.
 * @param port - loopback port that WASD Engine's plugin connects to.
 * @param token - token that the plugin presents.
 * @returns the argv.
 */
export function gameArgv(start: GameStart, port: number, token: string): string[] {
  const { map, size, muted, maxFps, logCategories, args } = start
  return [
    program(start), start.project.file, ...map === undefined ? [] : [map], '-game', `-ResX=${size.width}`, `-ResY=${size.height}`,
    ...muted ? ['-nosound'] : [],
    // The picture goes to the Game tab and to agents, which show no wider range of brightness.
    '-nohdr',
    ...sharedArgs(start, port, token),
    // Unreal's GameInput plugin reads no gamepads in a game that shows no dialogs, unless the game takes input nevertheless.
    '-UnattendedInput',
    // Unreal would end a game that stands still for five minutes; WASD Engine itself ends one that does not start.
    `-HangTimeout=${Math.ceil(start.startTimeoutMs / 1000)}`,
    `-WasdMaxFps=${maxFps}`, ...logCategories.length === 0 ? [] : [`-WasdLogs=${logCategories.join(',')}`],
    ...args,
  ]
}

/**
 * The command that starts a project's editor without a window.
 * @param start - the engine and the project.
 * @param port - loopback port that WASD Engine's plugin connects to.
 * @param token - token that the plugin presents.
 * @returns the argv.
 */
export function editorArgv(start: UnrealStart, port: number, token: string): string[] {
  return [
    program(start), start.project.file, '-nosound',
    // The whole level opens, with every object of one that the game loads piece by piece, and objects that are new stay in it.
    '-ini:EditorSettings:[/Script/WorldPartitionEditor.WorldPartitionEditorSettings]:bEnableLoadingInEditor=False',
    // The editor would look for other Unreal programs on the network, about which Windows' firewall asks the user.
    '-UDPMESSAGING_TRANSPORT_ENABLE=False',
    ...sharedArgs(start, port, token),
  ]
}

/**
 * How the Game tab's runs start a project's game.
 * @param start - the engine, the project, and the run's options.
 * @param prepare - compiles the project's code; its failure says why the game cannot start.
 * @returns the launch.
 */
export function gameLaunch(start: GameStart, prepare: (signal: AbortSignal) => Promise<void>): GameEngineLaunch {
  return {
    kind: 'unreal',
    title: 'Unreal',
    runTool: 'unreal_run',
    quitCall: 'the Quit Game node or UKismetSystemLibrary::QuitGame',
    env: unrealEnv(start.ready.engine, 'run'),
    prepare: async (signal) => {
      await prepare(signal)
      return []
    },
    argv: (port, token) => gameArgv(start, port, token),
    // Unreal prints its whole log to stdout, which tells of errors that WASD Engine's plugin could not send.
    parseOutput: (text, stream) => stream === 'stdout' ? parseErrors(text) : [],
    failureOutput: failureLines,
  }
}
