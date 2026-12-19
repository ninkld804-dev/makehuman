/**
 * WASD Engine game projects (fork-owned; `wasdengine/FORK.md` lists the fork changes): the
 * Host half of the Create game project dialog. A game project is a Workspace over a folder
 * this controller creates, by default under `<Documents>/WASD Engine`, holding a Git
 * repository with one empty commit, so that a Session in it can start in its own worktree.
 * The repository is made with the computer's own Git when one runs, and otherwise with the
 * Git that the Desktop app ships (`@deepseek-ai/dsh-git-runtime`); macOS's `/usr/bin/git`
 * without developer tools, which opens Apple's installer instead, never runs.
 */

import { execFile } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { resolveGit } from '@deepseek-ai/dsh-git-runtime'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defaultWorkspaceDirectory } from './default-directory.ts'
import { workspaceView } from './feed.ts'
import type { GameProjectCreateRequest, GameProjectCreateValue, GameProjectDefaults, GameProjectNameProblem } from './types.ts'

/** Folder under the Host account's Documents directory that holds new game projects. */
export const GAME_PROJECTS_DIRECTORY = 'WASD Engine'

/** Upper bound of each Git command, which runs without a terminal to answer prompts. */
const GIT_TIMEOUT_MS = 30_000

/** Author of the first commit when Git finds no identity of its own. */
const FALLBACK_IDENTITY = ['-c', 'user.name=WASD Engine', '-c', 'user.email=noreply@wasdengine.com'] as const

/** Characters that Windows, macOS, or Linux refuse in a folder name, and control characters. */
const RESERVED_NAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001f]/u

/**
 * A character that shows: a letter, digit, punctuation mark, symbol, or spacing mark other than a default-ignorable code
 * point, such as U+3164 HANGUL FILLER, and the blank Braille pattern U+2800. The Create game project dialog keeps a copy
 * in `game-project.tsx`, so that it waits for such a character before it offers Create game project.
 */
const VISIBLE_CHARACTER = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}\p{Mc}]/u

/**
 * A device name that Windows reserves, in any case, alone or followed by spaces and an extension, which Windows reads as
 * the same device, such as `NUL.txt` or `aux .png`.
 */
const WINDOWS_DEVICE_NAME = /^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3]) *(?:\..*)?$/iu

/** The name of Git's own folder, which a folder name on a case-insensitive file system matches in any case. */
const GIT_FOLDER = '.git'

/** Longest folder name, in UTF-8 bytes, that common file systems store. */
const MAX_NAME_BYTES = 255

/** Variables that would point Git at a repository other than the new folder's own. */
const GIT_SELECTORS: ReadonlySet<string> = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM',
])

/** Documents policy of the owning Workspace controller, and whether first use waits for a game project. */
export interface GameProjectConfig {
  /** Fully qualified override of the system Documents directory. */
  readonly documentsDirectory?: string | undefined
  /** Positive maximum duration of the operating system's Documents lookup, in milliseconds. */
  readonly documentsLookupTimeoutMs: number
  /** Whether the first-use default Workspace is off, so the Client asks for a game project. */
  readonly required: boolean
}

/**
 * Run one Git command in a directory.
 * @param args - Git arguments, never a shell string.
 * @param cwd - working directory of the command.
 * @param signal - abort terminates the command.
 * @returns standard output; rejects on a missing executable or a nonzero exit.
 */
export type GitRunner = (args: readonly string[], cwd: string, signal: AbortSignal) => Promise<string>

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Let game plugins initialize a newly registered folder before its first Session starts. The creation waits for
     * every listener; when one fails, the Host logs a warning and keeps the registered folder. Opening an existing
     * folder emits nothing.
     * @param path - absolute project folder.
     * @mode parallel
     */
    'workspace/game-project-created'(path: string): void | Promise<void>
  }
  interface Context {
    /** Host owner of the `gameProject` Remote namespace. */
    gameProjectController: GameProjectController
  }
}

/** Host service backing the generated `ctx.remote.gameProject` namespace. */
export class GameProjectController extends TypertRemoteService {
  static inject = ['workspaceRegistry']

  private readonly config: GameProjectConfig
  private readonly git: GitRunner

  /**
   * @param ctx - Host context carrying the Workspace registry.
   * @param config - Documents policy and whether first use waits for a game project.
   * @param git - Git command runner; tests replace it to observe a missing or failing Git.
   */
  constructor(ctx: Context, config: GameProjectConfig, git: GitRunner = runGit) {
    super(ctx, 'gameProjectController', { namespace: 'gameProject' })
    this.config = config
    this.git = git
  }

  /**
   * Read where the Create game project dialog starts.
   * @param signal - caller lifetime; cancels the Documents lookup.
   * @returns the suggested parent folder, null when the Documents lookup fails, and whether first use waits for a game project.
   */
  @Remote('defaults')
  async defaults(signal: AbortSignal): Promise<GameProjectDefaults> {
    return { directory: await this.suggestedDirectory(signal), required: this.config.required }
  }

  /**
   * Create a game project folder, give it a Git repository with one empty commit when Git
   * is available, and register it as a Workspace titled with the folder name. A Git failure
   * leaves the folder without a repository instead of failing the creation. Cancellation
   * stops a running Git command; a created folder is still registered.
   * @param request - folder name and fully qualified parent folder.
   * @param signal - caller lifetime.
   * @returns the registered Workspace and whether it holds a repository.
   * @throws `gameProject/invalid-name` for a name that is not one portable folder name;
   * `gameProject/invalid-directory` for a parent that is not fully qualified;
   * `gameProject/exists` when the path is taken; `gameProject/create-failed` when the Host
   * cannot create the parent or the folder, or cannot register it.
   */
  @Remote('create')
  async create(request: GameProjectCreateRequest, signal: AbortSignal): Promise<GameProjectCreateValue> {
    signal.throwIfAborted()
    const paths = process.platform === 'win32' ? win32 : posix
    const name = projectName(request.name)
    const parent = projectDirectory(request.directory, paths)
    const path = paths.join(parent, name)
    try {
      await mkdir(parent, { recursive: true })
    } catch (error: unknown) {
      throw new RemoteError('gameProject/create-failed', `cannot create "${parent}": ${messageOf(error)}`, { path: parent }, { cause: error })
    }
    try {
      await mkdir(path)
    } catch (error: unknown) {
      if (codeOf(error) === 'EEXIST') throw new RemoteError('gameProject/exists', `"${path}" already exists`, { path }, { cause: error })
      throw new RemoteError('gameProject/create-failed', `cannot create "${path}": ${messageOf(error)}`, { path }, { cause: error })
    }
    const git = await this.initializeRepository(path, name, paths, signal)
    let workspace
    try {
      workspace = await this.ctx.workspaceRegistry.create(path)
    } catch (error: unknown) {
      throw new RemoteError('gameProject/create-failed', `cannot register "${path}": ${messageOf(error)}`, { path }, { cause: error })
    }
    try {
      await this.ctx.parallel('workspace/game-project-created', path)
    } catch (error) {
      // Registration is durable. Optional starter files must not turn success into a retry of the same name.
      this.ctx.logger.warn(`Game project created without all its defaults: ${messageOf(error)}`)
    }
    return { workspace: workspaceView(workspace), git }
  }

  /** `<Documents>/WASD Engine`, or null when the Host cannot find its Documents directory. */
  private async suggestedDirectory(signal: AbortSignal): Promise<string | null> {
    const paths = process.platform === 'win32' ? win32 : posix
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(this.config.documentsLookupTimeoutMs)])
    let firstUse: string
    try {
      firstUse = await defaultWorkspaceDirectory(this.config.documentsDirectory, lookup)
    } catch (error: unknown) {
      if (signal.aborted) throw error
      return null
    }
    // The first-use directory is `<Documents>/deepseek-harness/default-workspace`.
    return paths.join(paths.dirname(paths.dirname(firstUse)), GAME_PROJECTS_DIRECTORY)
  }

  /** @returns whether the new folder now holds a repository with one commit. */
  private async initializeRepository(path: string, name: string, paths: typeof posix, signal: AbortSignal): Promise<boolean> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(GIT_TIMEOUT_MS)])
    try {
      // An empty template copies no hooks from the account's Git configuration.
      await this.git(['init', '--quiet', '--template='], path, deadline)
    } catch (_missing: unknown) {
      // Without a usable Git the project still works; its Sessions share one folder.
      return false
    }
    const commit = (identity: readonly string[]): Promise<string> => this.git([
      '-c', 'core.hooksPath=.git/hooks', '-c', 'commit.gpgSign=false', ...identity,
      'commit', '--allow-empty', '--no-verify', '--quiet', '-m', `Create ${name}`,
    ], path, deadline)
    if (await succeeds(commit([])) || await succeeds(commit(FALLBACK_IDENTITY))) return true
    // A repository without a commit cannot start a worktree, so the folder keeps none.
    await rm(paths.join(path, '.git'), { recursive: true, force: true })
    return false
  }
}

/** Whether `operation` fulfills. */
async function succeeds(operation: Promise<unknown>): Promise<boolean> {
  try {
    await operation
  } catch (_failure: unknown) {
    // The caller tries the next way or gives the repository up.
    return false
  }
  return true
}

/** The diagnostic of each name problem, for the name as the request gave it. */
const NAME_PROBLEM_MESSAGES: Readonly<Record<GameProjectNameProblem, (raw: string) => string>> = {
  invisible: raw => `"${raw}" has no visible characters`,
  unportable: raw => `"${raw}" is not a valid folder name`,
  device: raw => `"${raw}" is a device name that Windows reserves`,
  git: raw => `"${raw}" is the name of Git's own folder`,
}

/** The trimmed name, or `gameProject/invalid-name` with its problem when it is not one portable folder name. */
function projectName(raw: string): string {
  const name = raw.trim()
  const problem = nameProblem(name)
  if (problem !== undefined) throw new RemoteError('gameProject/invalid-name', NAME_PROBLEM_MESSAGES[problem](raw), { name: raw, problem })
  return name
}

/** Why a trimmed name is not one portable folder name, or undefined when it is one. */
function nameProblem(name: string): GameProjectNameProblem | undefined {
  if (!VISIBLE_CHARACTER.test(name)) return 'invisible'
  if (name === '.' || name === '..' || name.endsWith('.')
    || RESERVED_NAME_CHARACTERS.test(name) || Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) {
    return 'unportable'
  }
  if (name.toLowerCase() === GIT_FOLDER) return 'git'
  if (WINDOWS_DEVICE_NAME.test(name)) return 'device'
  return undefined
}

/** The normalized parent, or `gameProject/invalid-directory` when it is not fully qualified. */
function projectDirectory(directory: string, paths: typeof posix): string {
  const root = paths.parse(directory).root
  if (!paths.isAbsolute(directory) || (paths === win32 && (root === '\\' || root === '/'))) {
    throw new RemoteError('gameProject/invalid-directory', `"${directory}" is not a fully qualified folder path`, { path: directory })
  }
  return paths.normalize(directory)
}

const runGit: GitRunner = async (args, cwd, signal) => {
  const git = await resolveGit(['system', 'shipped'], { signal })
  if (git === undefined) throw new Error('no Git runs on this computer')
  return await runGitAt(git.path, args, cwd, signal)
}

/** Run the Git at `executable` without the variables that point Git at another repository. */
function runGitAt(executable: string, args: readonly string[], cwd: string, signal: AbortSignal): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_SELECTORS.has(key)))
  return new Promise((resolve, reject) => {
    execFile(executable, [...args], { cwd, env, encoding: 'utf8', signal, windowsHide: true }, (error: Error | null, stdout) => {
      if (error !== null) {
        reject(error)
        return
      }
      resolve(stdout)
    })
  })
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
