/**
 * Unreal's own build tools: AutomationTool, which compiles plugins and packages games, and UnrealBuildTool, which
 * compiles a project's code. Both start with the .NET that comes with the engine, in the environment that Epic's
 * scripts set for them, so they run alike on every system.
 * @module @deepseek-ai/dsh-unreal/src/build-tools
 */
import { dirname, join } from 'node:path'
import { buildFailure, runCommand, type CommandHost, type CommandResult } from './command.ts'
import type { UnrealEngine } from './engine.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, listFolder } from './files.ts'

/** One run of a build tool. */
export interface BuildToolRun {
  /** The tool. */
  readonly tool: 'AutomationTool' | 'UnrealBuildTool'
  /** Its arguments. */
  readonly args: readonly string[]
  /** Working directory. */
  readonly cwd: string
  /** Folder for the logs of AutomationTool, which fills the engine's own folder otherwise. */
  readonly logs?: string
  /** More changes to the Host's environment, such as those of WASD Engine's own build. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Deadline, in milliseconds. */
  readonly timeoutMs: number
  /** Cancellation; it ends the tool and the compilers that it started. */
  readonly signal: AbortSignal
}

/**
 * Options for every UnrealBuildTool, also those that AutomationTool starts: compile on this computer alone, instead of
 * waiting on the network for others that help, and beside an Unreal Editor that the user has open.
 */
const UBT_OPTIONS = '-UBADisableRemote -NoHotReloadFromIDE'

/** The .NET in the engine, in the folder of the release that its tools are built for. */
async function findDotnet(engine: UnrealEngine): Promise<string> {
  const releases = join(engine.root, 'Engine', 'Binaries', 'ThirdParty', 'DotNet')
  for (const { name } of await listFolder(releases)) {
    const program = join(releases, name, engine.platform.dotnet)
    if (await exists(program, 'file')) return program
  }
  throw new UnrealError(`The Unreal Engine in ${engine.root} lacks the .NET that its build tools run on. Verify the installation in the Epic Games Launcher.`, UNREAL_ERROR.unavailable)
}

/**
 * Run a build tool to its end.
 * @param commands - runs the process.
 * @param engine - the engine that the tool belongs to.
 * @param run - the tool, its arguments, and the limits.
 * @returns how it ended and what it printed.
 * @throws {UnrealError} `UNREAL_UNAVAILABLE` for an incomplete engine.
 */
export async function runBuildTool(commands: CommandHost, engine: UnrealEngine, run: BuildToolRun): Promise<CommandResult> {
  const { tool, args, cwd, logs, env, timeoutMs, signal } = run
  const dotnet = await findDotnet(engine)
  return await runCommand(commands, {
    argv: [dotnet, join(engine.root, 'Engine', 'Binaries', 'DotNET', tool, `${tool}.dll`), ...args],
    cwd,
    env: {
      DOTNET_ROOT: dirname(dotnet),
      DOTNET_ROLL_FORWARD: 'Major',
      DOTNET_gcServer: '0',
      UBT_EXTRA_ARGS: UBT_OPTIONS,
      uebp_LOCAL_ROOT: engine.root,
      ...engine.platform.developerTools.env,
      ...logs === undefined ? {} : { uebp_LogFolder: logs, uebp_FinalLogFolder: logs },
      ...env,
    },
    timeoutMs,
    signal,
  })
}

/**
 * Say why a build tool failed, and what ends a failure that its output names but does not explain.
 * @param engine - the engine that the tool belongs to.
 * @param result - the tool's result.
 * @returns the lines.
 */
export function buildToolFailure(engine: UnrealEngine, result: CommandResult): string {
  const help = engine.platform.developerTools.help(`${result.stdout}\n${result.stderr}`)
  return [buildFailure(result), ...help === undefined ? [] : [help]].join('\n')
}
