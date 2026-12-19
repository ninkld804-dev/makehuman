/**
 * Static GDScript check: one headless Godot process loads each script through `runtime/wasd_check.gd` and
 * reports the errors logged while it loaded, without running the game. Scripts resolve `class_name` classes,
 * `uid://` paths, and imported assets through the project's import data, so a check first imports a project whose
 * import data may be older than its files. Before the first script of an add-on folder the process loads the
 * add-on's editor plugin, and each error of that load counts against the checked script it is in, else against the
 * plugin script.
 * @module @deepseek-ai/dsh-godot/src/check
 */
import { randomUUID } from 'node:crypto'
import { rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { z } from 'zod'
import { runGodotCommand } from './command.ts'
import { GODOT_ERROR } from './errors.ts'
import { importFailure, type GodotImportOutcome, type ProjectImports } from './imports.ts'
import { consoleLines, describeExit, formatSeconds, lastLines } from './output.ts'
import { listProjectFiles, resolveProjectPath, toResPath } from './project.ts'
import { parseGodotJson } from './protocol.ts'
import { FAILURE_OUTPUT_LINES } from './run.ts'
import { launcherArgv, type ResolvedGodotRuntime } from './runtime.ts'

/** Most scripts one check loads. */
export const CHECK_SCRIPT_LIMIT = 400

/**
 * Most characters of the scripts' paths on the check's command line. Windows limits a command line to 32,767
 * characters, so a longer list goes to the check in a file, which `wasd_check.gd` reads after `--paths-file`.
 */
export const CHECK_ARGV_PATH_CHARS = 8000

const MARKER = 'WASD_CHECK '

const CheckLine = z.object({
  path: z.string(),
  loaded: z.boolean(),
  /** Set on the line of an add-on plugin script that the process loaded before a checked script of its add-on. */
  plugin: z.literal(true).optional(),
  errors: z.array(z.object({
    level: z.enum(['warning', 'error', 'script_error', 'shader_error']),
    message: z.string(),
    file: z.string(),
    line: z.number().int(),
    function: z.string(),
  })),
})

type CheckLine = z.infer<typeof CheckLine>

/** One problem found in a script. */
export interface CheckIssue {
  /** Severity. */
  readonly level: 'warning' | 'error' | 'script_error' | 'shader_error'
  /** `res://` file the problem is in. */
  readonly file: string
  /** 1-based line, when known. */
  readonly line?: number
  /** Engine message. */
  readonly message: string
}

/** The problems of one checked script. */
export interface CheckedScript {
  /** `res://` path of the checked script. */
  readonly path: string
  /** Problems found while loading it; empty when it loaded cleanly. */
  readonly issues: readonly CheckIssue[]
}

/** Parameters of one check process. */
export interface CheckOptions {
  /** Host subprocess service. */
  readonly subprocess: SubprocessRuntime
  /** Runtime to launch. */
  readonly runtime: ResolvedGodotRuntime
  /** Absolute project folder. */
  readonly projectDir: string
  /** Real path of `wasd_check.gd`. */
  readonly checkScript: string
  /** `res://` paths to check. */
  readonly paths: readonly string[]
  /** Host process id for the runner's parent watch. */
  readonly hostPid: number
  /** Deadline of the check process, and of the import step that {@link checkProject} may run before it. */
  readonly timeoutMs: number
  /** Subprocess termination grace. */
  readonly graceMs: number
  /** Collected bytes kept per output stream. */
  readonly outputBytes: number
  /** Cancellation. */
  readonly signal: AbortSignal
}

/** A static check request as the model gave it. */
export interface CheckRequest {
  /** Project folder relative to the working directory; the running game's project or the nearest one when omitted. */
  readonly project?: string
  /** Files or folders to check; the whole project when omitted. */
  readonly paths?: readonly string[]
}

/** Parameters of a check of a project's scripts. */
export interface ProjectCheckOptions extends CheckOptions {
  /** The plugin's import steps. */
  readonly imports: ProjectImports
}

/** The scripts that {@link checkProject} checked. */
export interface ProjectCheck {
  /**
   * Checked scripts in request order, then each add-on plugin script outside the request that the check loaded before
   * a script of its add-on and whose load reported a problem.
   */
  readonly scripts: readonly CheckedScript[]
  /**
   * Set when the import step before the check did not end normally, so that errors about `class_name` classes or
   * imported assets may be false, or when it first turned off Godot's Blender importer.
   */
  readonly importWarning?: string
}

/** A finished static check. */
export interface CheckReport {
  /** Checked project folder. */
  readonly projectDir: string
  /** Checked scripts as {@link ProjectCheck} orders them. */
  readonly scripts: readonly CheckedScript[]
  /** Scripts the request named, including those beyond {@link CHECK_SCRIPT_LIMIT}. */
  readonly total: number
  /** The import warning of {@link ProjectCheck}. */
  readonly importWarning?: string
}

/** The `res://` scripts a check request selects. */
export interface ScriptSelection {
  /** Up to {@link CHECK_SCRIPT_LIMIT} distinct paths in request order. */
  readonly paths: readonly string[]
  /** Scripts the request names. */
  readonly total: number
}

/** The check could not run or ended before reporting every script. Its code is `GODOT_CHECK_FAILED`. */
export class GodotCheckError extends HarnessError {
  override name = 'GodotCheckError'

  /**
   * @param message - why, for the model.
   * @param options - the failure that caused it.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, GODOT_ERROR.checkFailed, options)
  }
}

/**
 * Select the scripts a check request names.
 * @param projectDir - absolute project folder.
 * @param workingDirectory - absolute Session working directory, the base of relative paths.
 * @param paths - files or folders as `res://`, absolute, or relative paths; undefined selects the whole project.
 * @param signal - cancellation.
 * @returns the selected `res://` paths and how many scripts the request names.
 * @throws {GodotCheckError} for a path outside the project, a missing path, or a file that is not a `.gd` script.
 */
export async function selectScripts(
  projectDir: string,
  workingDirectory: string,
  paths: readonly string[] | undefined,
  signal: AbortSignal,
): Promise<ScriptSelection> {
  if (paths === undefined) {
    const listed = await listProjectFiles(projectDir, '.gd', CHECK_SCRIPT_LIMIT, signal)
    return { paths: listed.files.map(file => toResPath(projectDir, file)), total: listed.total }
  }
  const selected = new Set<string>()
  let total = 0
  for (const path of paths) {
    const absolute = resolveProjectPath(projectDir, workingDirectory, path)
    if (absolute === undefined) throw new GodotCheckError(`${path} is outside the project ${projectDir}.`)
    let directory: boolean
    try {
      directory = (await stat(absolute)).isDirectory()
    } catch (error) {
      throw new GodotCheckError(`${path} does not exist in the project ${projectDir}.`, { cause: error })
    }
    if (directory) {
      const listed = await listProjectFiles(absolute, '.gd', CHECK_SCRIPT_LIMIT, signal)
      total += listed.total
      for (const file of listed.files) selected.add(toResPath(projectDir, file))
    } else {
      if (!absolute.endsWith('.gd')) throw new GodotCheckError(`${path} is not a .gd script.`)
      total += 1
      selected.add(toResPath(projectDir, absolute))
    }
  }
  return { paths: [...selected].slice(0, CHECK_SCRIPT_LIMIT), total }
}

/**
 * Select the problems a script's author can act on: those located in `res://` files, each once, else the first
 * engine error (for example a missing file), attributed to the script. A located problem can arrive twice when the
 * add-on plugin script that the check loads first compiles the checked script before the checked script's own load.
 * @param path - checked script.
 * @param errors - errors logged while it loaded, and the errors of plugin loads that belong to it.
 * @returns the issues.
 */
function issuesOf(path: string, errors: CheckLine['errors']): CheckIssue[] {
  const located = errors.filter(error => error.file.startsWith('res://'))
  if (located.length > 0) {
    const distinct = new Map(located.map(error => [JSON.stringify([error.level, error.file, error.line, error.message]), error]))
    return [...distinct.values()].map(error => ({
      level: error.level, file: error.file, ...error.line > 0 ? { line: error.line } : {}, message: error.message,
    }))
  }
  const first = errors.find(error => error.level !== 'warning')
  return first === undefined ? [] : [{ level: first.level, file: path, message: first.message }]
}

function parseLine(text: string): CheckLine | undefined {
  let value: unknown
  try {
    value = parseGodotJson(text)
  } catch {
    // Output cut by a crash or by the collection limit cannot be a complete report line; its script counts as unchecked.
    return undefined
  }
  const parsed = CheckLine.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/**
 * The errors of one load that its scripts' authors can act on: those located in `res://` files, else the first engine
 * error, which a failed load of a located problem elsewhere would otherwise repeat.
 * @param errors - errors logged during the load.
 * @returns the located errors, else the first error that is not a warning, else none.
 */
function actionable(errors: CheckLine['errors']): CheckLine['errors'] {
  const located = errors.filter(error => error.file.startsWith('res://'))
  if (located.length > 0) return located
  const first = errors.find(error => error.level !== 'warning')
  return first === undefined ? [] : [first]
}

/**
 * Give each error to the script it counts against. Of a plugin's load, a located error in a checked script counts
 * against that script, and every other error against the plugin script; of a checked script's own load, a located
 * error in a plugin script that the check loaded first counts against that plugin script, and every other error
 * against the script. A load counts only its {@link actionable} errors, so a clean script never carries its plugin's
 * problems, and a problem that several loads log shows once.
 * @param paths - checked scripts in request order.
 * @param own - errors of each checked script's own load.
 * @param pluginLoads - the plugin loads that the process reported.
 * @returns every checked script in request order, then each plugin script outside the request whose load reported a
 *   problem.
 */
function attribute(paths: readonly string[], own: ReadonlyMap<string, CheckLine['errors']>, pluginLoads: readonly CheckLine[]): CheckedScript[] {
  const requested = new Set(paths)
  const plugins = new Set(pluginLoads.map(load => load.path))
  const owned = new Map<string, CheckLine['errors']>()
  const give = (owner: string, error: CheckLine['errors'][number]): void => {
    owned.set(owner, [...owned.get(owner) ?? [], error])
  }
  for (const load of pluginLoads) {
    for (const error of actionable(load.errors)) give(requested.has(error.file) ? error.file : load.path, error)
  }
  for (const path of paths) {
    for (const error of actionable(own.get(path) ?? [])) give(plugins.has(error.file) ? error.file : path, error)
  }
  const checked = paths.map(path => ({ path, issues: issuesOf(path, owned.get(path) ?? []) }))
  const outside = [...plugins]
    .filter(path => !requested.has(path))
    .map(path => ({ path, issues: issuesOf(path, owned.get(path) ?? []) }))
    .filter(script => script.issues.length > 0)
  return [...checked, ...outside]
}

/**
 * Check scripts in one headless process.
 * @param options - process parameters and scripts.
 * @returns every checked script in request order, then each add-on plugin script outside the request whose load before
 *   a script of its add-on reported a problem.
 * @throws {GodotCheckError} when the process ends or times out before reporting a script.
 */
export async function checkScripts(options: CheckOptions): Promise<CheckedScript[]> {
  const listed = options.paths.reduce((sum, path) => sum + path.length + 1, 0) > CHECK_ARGV_PATH_CHARS
    ? join(tmpdir(), `wasd-check-${randomUUID()}.txt`)
    : undefined
  let outcome
  try {
    if (listed !== undefined) await writeFile(listed, options.paths.join('\n'), { flag: 'wx', mode: 0o600 })
    const paths = listed === undefined ? options.paths : ['--paths-file', listed]
    outcome = await runGodotCommand({
      ...options,
      argv: launcherArgv(options.runtime, options.hostPid, ['--headless', '--path', options.projectDir, '--script', options.checkScript, '--', ...paths]),
      cwd: options.projectDir,
    })
  } finally {
    if (listed !== undefined) await rm(listed, { force: true })
  }
  const { exit, timedOut, stdout, stderr } = outcome
  options.signal.throwIfAborted()
  const own = new Map<string, CheckLine['errors']>()
  const pluginLoads: CheckLine[] = []
  for (const line of consoleLines(stdout)) {
    const parsed = line.startsWith(MARKER) ? parseLine(line.slice(MARKER.length)) : undefined
    if (parsed === undefined) continue
    if (parsed.plugin === true) pluginLoads.push(parsed)
    else own.set(parsed.path, parsed.errors)
  }
  const missing = options.paths.filter(path => !own.has(path))
  if (missing.length > 0) {
    const cause = timedOut ? `did not finish within ${formatSeconds(options.timeoutMs)}` : `ended (${describeExit(exit)})`
    const others = missing.length > 1 ? ` and ${missing.length - 1} more scripts` : ''
    const tail = lastLines(stderr, FAILURE_OUTPUT_LINES) || lastLines(stdout, FAILURE_OUTPUT_LINES)
    throw new GodotCheckError(`The Godot check ${cause} before checking ${missing[0] as string}${others}.${tail === '' ? '' : `\nLast output:\n${tail}`}`)
  }
  return attribute(options.paths, own, pluginLoads)
}

/**
 * Import a project before its check.
 * @param options - check parameters.
 * @returns the import warning, or undefined when the import exited with code 0 in time.
 * @throws {GodotCheckError} when the import process cannot start.
 */
async function importBeforeCheck(options: ProjectCheckOptions): Promise<string | undefined> {
  let outcome: GodotImportOutcome
  try {
    outcome = await options.imports.import(options)
  } catch (error) {
    options.signal.throwIfAborted()
    throw new GodotCheckError(`The Godot import step could not start: ${(error as Error).message}`, { cause: error })
  }
  options.signal.throwIfAborted()
  const failure = importFailure(outcome, options.timeoutMs)
  const warnings = [
    ...outcome.blenderNote === undefined ? [] : [outcome.blenderNote],
    ...failure === undefined ? [] : [`The Godot import step before the check ${failure}, so errors about class_name classes or imported assets may be false.`],
  ]
  return warnings.length === 0 ? undefined : warnings.join(' ')
}

/**
 * Check scripts as they load in the game: import the project first when its import data may be older than its files,
 * then load the scripts in one headless process. The project's import steps and checks run one at a time.
 * @param options - process parameters, scripts, and the plugin's import steps.
 * @returns the checked scripts as {@link checkScripts} orders them, and a warning when the import did not end normally.
 * @throws {GodotCheckError} when the import cannot start, or when the check process ends or times out before reporting a script.
 */
export async function checkProject(options: ProjectCheckOptions): Promise<ProjectCheck> {
  return await options.imports.exclusive(options.projectDir, async () => {
    const importWarning = await options.imports.outdated(options.projectDir, options.signal) ? await importBeforeCheck(options) : undefined
    const scripts = await checkScripts(options)
    return { scripts, ...importWarning === undefined ? {} : { importWarning } }
  }, options.signal)
}
