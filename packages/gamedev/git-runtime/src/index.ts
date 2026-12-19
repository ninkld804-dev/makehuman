/**
 * Where WASD Engine finds Git (fork-owned; `wasdengine/FORK.md` lists the fork changes). The Desktop app ships a Git
 * runtime in this package's `runtime/<platform>-<arch>/` folder, which `apps/desktop/scripts/wasdengine-git.ts` stages
 * and keeps outside `app.asar`; a source checkout installs one there with `wasdengine/git/build.sh --install`.
 * {@link findShippedGit} reads that runtime, {@link findSystemGit} finds a Git on `PATH` that runs without opening an
 * installer, and {@link resolveGit} tries both in the order a caller names.
 * @module @deepseek-ai/dsh-git-runtime
 */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where a Git executable comes from. */
export type GitSource = 'shipped' | 'system'

/** A Git executable that runs. */
export interface GitExecutable {
  /** Absolute path of the program to start. */
  readonly path: string
  /** Whether the Desktop app ships it or the computer has it. */
  readonly source: GitSource
  /** Git's own version, such as `2.52.0`, for a shipped runtime; a system Git is not asked. */
  readonly version?: string
}

/** The computer facts a lookup reads; each defaults to this process's. */
export interface GitLookupOptions {
  /** Folder holding one `<platform>-<arch>` folder per shipped runtime; defaults to {@link shippedGitRuntimeRoot}. */
  readonly runtimeRoot?: string
  /** Operating system, in Node's names. */
  readonly platform?: NodeJS.Platform
  /** Processor architecture, in Node's names. */
  readonly arch?: string
  /** Environment whose `PATH` a system lookup searches. */
  readonly env?: NodeJS.ProcessEnv
  /** Ends a running developer tools probe. */
  readonly signal?: AbortSignal
}

/** The `runtime.json` fields that a shipped Git runtime's build writes and a lookup reads. */
interface GitRuntimeRecord {
  readonly version: string
  readonly git: string
  readonly executable: string
}

/** The macOS program that runs the Xcode installer instead of Git until developer tools are installed. */
const MACOS_GIT_STUB = '/usr/bin/git'

/** Milliseconds the developer tools probe may run. */
const PROBE_TIMEOUT_MS = 5_000

/**
 * The folder that holds the Git runtimes the Desktop app ships: this package's `runtime` folder, read from
 * `app.asar.unpacked` when the package sits inside an Electron `app.asar` archive.
 * @returns the absolute folder, which need not exist.
 */
export function shippedGitRuntimeRoot(): string {
  const packageRoot = fileURLToPath(new URL('..', import.meta.url))
  return join(packageRoot.replace(/([\\/])app\.asar(?=[\\/])/u, '$1app.asar.unpacked'), 'runtime')
}

/**
 * Read the shipped Git runtime of this platform and architecture.
 * @param options - computer facts; defaults to this process's.
 * @returns the runtime's Git, or undefined when no runtime is shipped for this platform.
 * @throws Error when the runtime's `runtime.json` is unreadable, describes another platform, or names a program that
 * is not in the runtime.
 */
export async function findShippedGit(options: GitLookupOptions = {}): Promise<GitExecutable | undefined> {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const directory = join(options.runtimeRoot ?? shippedGitRuntimeRoot(), `${platform}-${arch}`)
  let text: string
  try {
    text = await readFile(join(directory, 'runtime.json'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined
    throw new Error(`The shipped Git runtime in ${directory} has no readable runtime.json.`, { cause: error })
  }
  const record = parseRecord(text, platform, arch, directory)
  const path = join(directory, ...record.executable.split('/'))
  try {
    const file = await stat(path)
    if (!file.isFile()) throw new Error(`${path} is not a file`)
  } catch (error) {
    throw new Error(`The shipped Git runtime in ${directory} names ${record.executable}, which it does not hold.`, { cause: error })
  }
  return { path, source: 'shipped', version: record.git }
}

/**
 * Find a Git on `PATH` that runs. On macOS, `/usr/bin/git` counts only while `xcode-select -p` finds developer tools,
 * because without them it opens Apple's installer dialog instead of running; the search then goes on along `PATH`.
 * @param options - computer facts; defaults to this process's.
 * @returns the first working Git on `PATH`, or undefined when there is none.
 */
export async function findSystemGit(options: GitLookupOptions = {}): Promise<GitExecutable | undefined> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const paths = platform === 'win32' ? win32 : posix
  const listDelimiter = platform === 'win32' ? ';' : ':'
  const pathValue = platform === 'win32' ? env.Path ?? env.PATH ?? env.path : env.PATH
  const names = platform === 'win32' ? ['git.exe'] : ['git']
  const shipped = options.runtimeRoot ?? shippedGitRuntimeRoot()
  for (const entry of (pathValue ?? '').split(listDelimiter)) {
    if (entry === '' || !paths.isAbsolute(entry)) continue
    // A PATH entry inside the shipped runtime is the app's own Git, which findShippedGit reports.
    if (isInside(paths, shipped, entry)) continue
    for (const name of names) {
      const candidate = paths.join(entry, name)
      if (!await isExecutable(candidate, platform)) continue
      if (platform === 'darwin' && candidate === MACOS_GIT_STUB && !await developerToolsInstalled(options.signal)) continue
      return { path: candidate, source: 'system' }
    }
  }
  return undefined
}

/**
 * Find a Git that runs, trying each source in order.
 * @param order - the sources to try, such as `['shipped', 'system']`.
 * @param options - computer facts; defaults to this process's.
 * @returns the first Git found, or undefined when no source has one.
 * @throws Error when the shipped runtime is damaged ({@link findShippedGit}).
 */
export async function resolveGit(order: readonly GitSource[], options: GitLookupOptions = {}): Promise<GitExecutable | undefined> {
  for (const source of order) {
    const found = source === 'shipped' ? await findShippedGit(options) : await findSystemGit(options)
    if (found !== undefined) return found
  }
  return undefined
}

/** Validate a shipped runtime's `runtime.json` text for this platform. */
function parseRecord(text: string, platform: string, arch: string, directory: string): GitRuntimeRecord {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new Error(`The shipped Git runtime in ${directory} has a runtime.json that is not JSON.`, { cause: error })
  }
  if (typeof value !== 'object' || value === null) throw new Error(`The shipped Git runtime in ${directory} has a runtime.json that is not an object.`)
  const record = value as Record<string, unknown>
  const { format, version, git, executable } = record
  if (format !== 1 || typeof version !== 'string' || version === '' || typeof git !== 'string' || git === ''
    || record.platform !== platform || record.arch !== arch || typeof executable !== 'string' || !isRelativeRuntimePath(executable)) {
    throw new Error(`The shipped Git runtime in ${directory} has a runtime.json that does not describe a format 1 Git runtime for ${platform}-${arch}.`)
  }
  return { version, git, executable }
}

/** Whether a runtime.json path is relative, uses `/` separators, and has no empty, `.`, or `..` part. */
function isRelativeRuntimePath(value: string): boolean {
  return value !== '' && !value.startsWith('/') && !value.includes('\\')
    && value.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/** Whether `entry` is `root` or a folder inside it. */
function isInside(paths: typeof posix, root: string, entry: string): boolean {
  if (!paths.isAbsolute(root)) return false
  const relative = paths.relative(paths.resolve(root), paths.resolve(entry))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative))
}

/** Whether `file` is a regular file this process may run; on Windows, whether it is a regular file. */
async function isExecutable(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const info = await stat(file)
    if (!info.isFile()) return false
    if (platform !== 'win32') await access(file, constants.X_OK)
    return true
  } catch {
    // ENOENT, EACCES, or a broken link: this PATH entry holds no Git that runs.
    return false
  }
}

/**
 * Whether macOS has developer tools, which make `/usr/bin/git` run Git instead of the installer.
 * @param signal - ends the probe.
 * @returns true when `xcode-select -p` exits with 0.
 */
function developerToolsInstalled(signal: AbortSignal | undefined): Promise<boolean> {
  return new Promise((settle) => {
    execFile('/usr/bin/xcode-select', ['-p'], { timeout: PROBE_TIMEOUT_MS, windowsHide: true, ...(signal === undefined ? {} : { signal }) }, (error) => {
      settle(error === null)
    })
  })
}
