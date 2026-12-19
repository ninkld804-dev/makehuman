/**
 * Building with Unreal's own tools: a project's C++ code for the editor, before its game or editor starts, and the
 * packaged game that players get. WASD Engine's own build of Unreal Engine packages without compilers: Unreal's
 * packaging takes the game program that the build holds, and WASD Engine puts the game's app together from the build's
 * `GameApp` folder, which a Mac's own `codesign` signs.
 * @module @deepseek-ai/dsh-unreal/src/build
 */
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { buildToolFailure, runBuildTool, type BuildToolRun } from './build-tools.ts'
import { buildFailure, runCommand, type CommandHost, type CommandResult } from './command.ts'
import type { OwnBuild, UnrealEngine } from './engine.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, isNodeErrno, listFolder, moveFolder, removeUnneeded } from './files.ts'
import { unrealEnv } from './launch.ts'
import { checkOwnBuildProject } from './own-project.ts'
import type { UnrealProject } from './project.ts'

/** What a build needs. */
export interface BuildHost {
  /** Runs the tools. */
  readonly commands: CommandHost
  /** Deadline of one build, in milliseconds. */
  readonly timeoutMs: number
}

/** Run a build to its end; a failure carries the errors that the tool printed. */
async function build(host: BuildHost, engine: UnrealEngine, what: string, run: Omit<BuildToolRun, 'timeoutMs'>): Promise<CommandResult> {
  const { timeoutMs } = host
  const result = await runBuildTool(host.commands, engine, { ...run, timeoutMs })
  if (result.timedOut) throw new UnrealError(`${what} took longer than ${Math.round(timeoutMs / 60_000)} minutes.`, UNREAL_ERROR.build)
  if (result.exitCode !== 0) throw new UnrealError(`${what} failed:\n${buildToolFailure(engine, result)}`, UNREAL_ERROR.build)
  return result
}

/**
 * Compile a project's C++ code, which takes a moment when nothing changed; a project without C++ code has none.
 * @param host - the tools and the deadline.
 * @param engine - the engine.
 * @param project - the project.
 * @param signal - cancellation; it ends the build.
 * @throws {UnrealError} `UNREAL_BUILD` with the compiler's errors.
 */
export async function compileProject(host: BuildHost, engine: UnrealEngine, project: UnrealProject, signal: AbortSignal): Promise<void> {
  if (project.editorTarget === undefined) return
  await build(host, engine, `Compiling the C++ code of ${project.name}`, {
    tool: 'UnrealBuildTool',
    args: [project.editorTarget, engine.platform.name, 'Development', `-project=${project.file}`, '-WaitMutex', '-NoHotReload'],
    cwd: project.dir,
    signal,
  })
}

/**
 * Get a project ready for an editor or a game: an installed engine compiles its C++ code, and WASD Engine's own build,
 * which compiles nothing, refuses what it cannot run before Unreal waits for it forever.
 * @param host - the tools and the deadline.
 * @param engine - the engine.
 * @param project - the project.
 * @param signal - cancellation; it ends the build.
 * @throws {UnrealError} `UNREAL_BUILD` with the compiler's errors, and `UNREAL_PROJECT` for what the own build lacks.
 */
export async function prepareProject(host: BuildHost, engine: UnrealEngine, project: UnrealProject, signal: AbortSignal): Promise<void> {
  if (engine.own === undefined) await compileProject(host, engine, project, signal)
  else await checkOwnBuildProject(engine, engine.own, project, 'edit')
}

/** The settings of a project that name its app on a Mac. */
const MAC_APP_SECTION = '[/script/mactargetplatform.xcodeprojectsettings]'

/** Deadline of signing a game's app, in milliseconds. */
const SIGN_TIMEOUT_MS = 10 * 60_000

/** How a game is packaged. */
export interface PackageOptions {
  /** `shipping` is what players get; `development` keeps the console and the log. */
  readonly configuration: 'shipping' | 'development'
  /** The absolute folder that receives the game. */
  readonly folder: string
}

/**
 * Package a project's game: as an app on a Mac, and as a folder with a program on Windows.
 * @param host - the tools and the deadline.
 * @param engine - the engine.
 * @param project - the project.
 * @param options - the configuration and the folder.
 * @param signal - cancellation; it ends the build.
 * @returns the absolute app or program that starts the game.
 * @throws {UnrealError} `UNREAL_BUILD` with the errors of the failed step, and `UNREAL_PROJECT` for what WASD Engine's
 *   own build cannot package.
 */
export async function packageGame(
  host: BuildHost, engine: UnrealEngine, project: UnrealProject, options: PackageOptions, signal: AbortSignal,
): Promise<string> {
  const { platform, own } = engine
  if (own !== undefined) await checkOwnBuildProject(engine, own, project, 'package')
  await mkdir(options.folder, { recursive: true })
  // The tool writes the game beside its place, so a failed build leaves an earlier game as it was.
  const work = await mkdtemp(join(options.folder, '.package-'))
  try {
    const staged = join(work, 'out')
    const result = await build(host, engine, `Packaging ${project.name}`, {
      tool: 'AutomationTool',
      args: [
        'BuildCookRun', `-project=${own === undefined ? project.file : await linkProject(work, project)}`, `-platform=${platform.name}`,
        `-clientconfig=${options.configuration === 'shipping' ? 'Shipping' : 'Development'}`, ...own === undefined ? ['-build'] : [], '-cook', '-stage', '-pak',
        // A Windows game brings the installer of the Microsoft libraries that it needs, and starts it where they are missing.
        '-prereqs', '-nodebuginfo',
        // The tool's -archive option finds no app of a project without C++ code and reports success; the staged game is complete.
        `-stagingdirectory=${staged}`, '-unattended', '-utf8output', '-nop4', '-WaitForUATMutex',
        ...own === undefined ? [] : [cookerOptions(own)],
      ],
      cwd: project.dir,
      logs: join(work, 'logs'),
      ...own === undefined ? {} : { env: unrealEnv(engine, 'cook') },
      signal,
    })
    const program = await (own === undefined
      ? findProgram(staged, platform.gameProgram)
      : assembleApp(host, engine, project, { staged: join(staged, platform.name), work, shipping: options.configuration === 'shipping' }, signal))
    if (program === undefined) throw new UnrealError(`Packaging ${project.name} made no game:\n${buildToolFailure(engine, result)}`, UNREAL_ERROR.build)
    // The tool names an app after its configuration, such as Race-Mac-Shipping.app, and a folder after the system.
    const alone = platform.gameProgram === '.app'
    const game = join(options.folder, alone ? `${project.name}.app` : project.name)
    if (await exists(game, 'folder')) await setAside(game, join(work, 'previous'))
    await moveFolder(alone ? program : dirname(program), game)
    return alone ? game : join(game, basename(program))
  } finally {
    await removeUnneeded(work)
  }
}

/**
 * Where WASD Engine's own build packages a project: a link to its folder below a folder named `Templates`, for which
 * Unreal's packaging takes the game program that the engine holds, instead of compiling one for a project whose
 * plugins differ from the engine's.
 */
async function linkProject(work: string, project: UnrealProject): Promise<string> {
  const link = join(work, 'Templates', project.name)
  await mkdir(dirname(link))
  await symlink(project.dir, link, 'dir')
  return join(link, basename(project.file))
}

/**
 * The cook's options for WASD Engine's own build: the plugins whose shaders the game program needs, which a game whose
 * project leaves them off would otherwise lack at its start, and no trace server, which would outlive the cook.
 */
function cookerOptions(own: OwnBuild): string {
  const plugins = own.shaderPlugins.length === 0 ? '' : `-EnablePlugins=${own.shaderPlugins.join(',')} `
  return `-AdditionalCookerOptions=${plugins}-NoTraceServer`
}

/** Write text where it goes into a property list. */
function plistText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** The identifier of a project's app: the project's setting, as Unreal fills it in, or the one that Unreal gives a project without it. */
async function bundleIdentifier(project: UnrealProject): Promise<string> {
  let section = ''
  let identifier: string | undefined
  for (const line of (await readFile(join(project.dir, 'Config', 'DefaultEngine.ini'), 'utf8').catch(() => '')).split(/\r?\n/u)) {
    const text = line.trim()
    if (text.startsWith('[')) section = text.toLowerCase()
    else if (section === MAC_APP_SECTION) identifier = /^BundleIdentifier=(.+)$/u.exec(text)?.[1] ?? identifier
  }
  return (identifier ?? `com.YourCompany.${project.name}Game`).replaceAll(/\$\(UE_PRODUCT_NAME(?:_STRIPPED)?\)/gu, project.name)
}

/**
 * Put a game's app together from what Unreal's packaging staged, as Xcode does for an installed Unreal Engine: the
 * build's `GameApp` files with the project's name and identifier, the game program, the staged files, and an ad hoc
 * signature with the entitlements that Unreal gives each configuration.
 */
async function assembleApp(
  host: BuildHost, engine: UnrealEngine, project: UnrealProject,
  made: { readonly staged: string; readonly work: string; readonly shipping: boolean }, signal: AbortSignal,
): Promise<string> {
  const app = join(made.work, `${project.name}.app`)
  const contents = join(app, 'Contents')
  await cp(join(engine.root, 'GameApp'), contents, { recursive: true })
  const plist = join(contents, 'Info.plist')
  const identifier = plistText(await bundleIdentifier(project))
  await writeFile(plist, (await readFile(plist, 'utf8')).replaceAll('@NAME@', plistText(project.name)).replaceAll('@IDENTIFIER@', identifier))
  const program = join(contents, 'MacOS', project.name)
  await mkdir(dirname(program))
  await copyFile(join(engine.root, 'Engine', 'Binaries', engine.platform.name, made.shipping ? 'UnrealGame-Mac-Shipping' : 'UnrealGame'), program)
  await chmod(program, 0o755)
  const files = join(contents, 'UE')
  await rename(made.staged, files)
  // Lists of the staged files, and what Unreal stages for an app that Xcode would make.
  for (const { name } of await listFolder(files)) {
    if (name.startsWith('Manifest_') || name.endsWith('.app') || name === 'Info.plist') await removeUnneeded(join(files, name))
  }
  const entitlements = join(engine.root, 'Engine', 'Build', 'Mac', 'Resources', made.shipping ? 'Sandbox.NoNet.entitlements' : 'Sandbox.Server.entitlements')
  const signed = await runCommand(host.commands, {
    argv: ['/usr/bin/codesign', '--force', '--sign', '-', '--entitlements', entitlements, app], cwd: made.work, timeoutMs: SIGN_TIMEOUT_MS, signal,
  })
  if (signed.exitCode !== 0 || signed.timedOut) throw new UnrealError(`Signing the app of ${project.name} failed:\n${buildFailure(signed)}`, UNREAL_ERROR.build)
  return app
}

/** Move an earlier game out of the way of the new one. */
async function setAside(game: string, to: string): Promise<void> {
  try {
    await moveFolder(game, to)
  } catch (error) {
    if (!isNodeErrno(error, 'EPERM', 'EACCES', 'EBUSY')) throw error
    throw new UnrealError(`The game packaged earlier in ${game} is in use, so it cannot be replaced. Close it, then package again, which takes less time now, or pass another output folder.`, UNREAL_ERROR.build)
  }
}

/** What starts the game in the folder that the build tool filled; programs that the game brings along lie deeper. */
async function findProgram(folder: string, ending: string): Promise<string | undefined> {
  const entries = await listFolder(folder)
  const program = entries.find(entry => entry.name.endsWith(ending))
  if (program !== undefined) return join(folder, program.name)
  for (const entry of entries) {
    const found = entry.isDirectory() ? await findProgram(join(folder, entry.name), ending) : undefined
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Where a packaged game goes when the call names no folder.
 * @param project - the project.
 * @returns a folder beside the project's, which Unreal neither loads nor packages.
 */
export function defaultPackageFolder(project: UnrealProject): string {
  return join(dirname(project.dir), `${basename(project.dir)} builds`)
}
