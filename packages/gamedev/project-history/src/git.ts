/**
 * Runs the Git of one version store in a fixed environment: the store's own Git folder, index, and configuration, no
 * configuration of the computer or the account, no prompts, and the C locale, so the user's Git settings, hooks,
 * filters, and line-ending conversion never change what a version holds.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { devNull, homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/** Bounds of every Git command a store runs. */
export interface GitLimits {
  /** Milliseconds one command may run. */
  readonly timeoutMs: number
  /** Bytes of standard output one command may return; a pack written to a file is not bound by it. */
  readonly outputMaxBytes: number
  /**
   * Bytes from which Git keeps a file whole: written straight into a pack and never delta-compressed
   * (`core.bigFileThreshold`), which bounds the time and memory that versions and packs of large files take.
   */
  readonly bigFileBytes: number
}

/** One Git command. */
export interface GitRequest {
  /** Arguments after `git`. */
  readonly args: readonly string[]
  /** Text or bytes written to the command's standard input. */
  readonly input?: string | Buffer
  /** A file whose bytes are written to the command's standard input. */
  readonly inputFile?: string
  /** Variables added to the store's environment, such as a commit's dates. */
  readonly env?: Readonly<Record<string, string>>
  /** Exit statuses other than 0 that are not failures. */
  readonly allowExit?: readonly number[]
  /**
   * Ends the command and the processes it started. A command that writes refs, configuration, or the project's files
   * takes none: Windows ends a process without its cleanup, which would leave a lock file or half of the files.
   */
  readonly signal?: AbortSignal
  /** Run without the store's Git folder, work tree, and index, as `git init` of the store does. */
  readonly outsideStore?: boolean
}

/** What a finished command printed and how it exited. */
export interface GitResult {
  /** Standard output. */
  readonly stdout: Buffer
  /** Standard error, cut to its first 64 KiB. */
  readonly stderr: string
  /** Exit status. */
  readonly exitCode: number
}

/** A Git command that could not start, ran too long, printed too much, or exited with a status it may not. */
export class GitCommandError extends Error {
  override name = 'GitCommandError'

  /**
   * @param message - what failed.
   * @param exitCode - the exit status, or null when the command did not exit by itself.
   * @param stderr - what the command printed on standard error.
   * @param options - the cause.
   */
  constructor(message: string, readonly exitCode: number | null, readonly stderr: string, options?: ErrorOptions) {
    super(message, options)
  }
}

/** The author and committer of every version. */
export const VERSION_IDENTITY = { name: 'WASD Engine', email: 'noreply@wasdengine.com' } as const

/** Variables of this process that a store's Git keeps: where programs and temporary files are. */
const KEPT_VARIABLES = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'ComSpec', 'COMSPEC']

const STDERR_MAX_BYTES = 64 * 1024

/**
 * Every command maps pack files into memory 32 MiB at a time and at most 256 MiB at once, as Git does on 32-bit
 * platforms, so packing or compacting a store of many gigabytes keeps the process that small.
 */
const PACK_WINDOWS = ['-c', 'core.packedGitWindowSize=32m', '-c', 'core.packedGitLimit=256m'] as const

/** The Git of one version store: its Git folder, and the project folder as its work tree. */
export class StoreGit {
  private readonly env: Readonly<Record<string, string>>

  /**
   * @param executable - absolute path of the Git program.
   * @param gitDir - the store's Git folder.
   * @param workTree - the project folder.
   * @param limits - bounds of every command.
   * @param stop - once aborted, no command starts; one that runs then ends early only through its own signal.
   */
  constructor(
    readonly executable: string, readonly gitDir: string, readonly workTree: string, readonly limits: GitLimits, readonly stop: AbortSignal,
  ) {
    this.env = storeEnvironment(gitDir, workTree)
  }

  /**
   * Run one command and collect its output.
   * @param request - the command.
   * @returns its output and exit status.
   * @throws {@link GitCommandError} when it cannot start, is ended by its signal, runs past the time limit, prints more
   * than the output limit, or exits with a status that is neither 0 nor allowed.
   */
  async run(request: GitRequest): Promise<GitResult> {
    const result = await this.spawn(request, undefined)
    return result
  }

  /**
   * Run one command and return its standard output as UTF-8 text.
   * @param args - arguments after `git`.
   * @param request - the rest of the command.
   * @returns standard output.
   * @throws {@link GitCommandError} as {@link run} does.
   */
  async text(args: readonly string[], request: Omit<GitRequest, 'args'> = {}): Promise<string> {
    return (await this.run({ ...request, args })).stdout.toString('utf8')
  }

  /**
   * Run one command whose standard output goes to a file, such as a pack, and hash it on the way.
   * @param request - the command.
   * @param file - the file to write, which must not exist; a command that fails leaves none.
   * @returns the SHA-256 of the bytes written and their count.
   * @throws {@link GitCommandError} as {@link run} does, except for the output limit.
   */
  async toFile(request: GitRequest, file: string): Promise<{ readonly sha256: string; readonly bytes: number }> {
    const hash = createHash('sha256')
    let bytes = 0
    try {
      await this.spawn(request, async (stdout) => {
        const sink = createWriteStream(file, { flags: 'wx' })
        stdout.on('data', (chunk: Buffer) => {
          hash.update(chunk)
          bytes += chunk.length
        })
        await pipeline(stdout, sink)
      })
    } catch (error) {
      await rm(file, { force: true })
      throw error
    }
    return { sha256: hash.digest('hex'), bytes }
  }

  private spawn(request: GitRequest, consume: ((stdout: Readable) => Promise<void>) | undefined): Promise<GitResult> {
    const timeout = AbortSignal.timeout(this.limits.timeoutMs)
    const signals = request.signal === undefined ? [timeout] : [timeout, request.signal]
    return new Promise<GitResult>((settle, fail) => {
      const cancelled = [this.stop, ...signals].find(signal => signal.aborted)
      if (cancelled !== undefined) {
        fail(new GitCommandError(`git ${request.args[0] ?? ''} was cancelled`, null, '', { cause: cancelled.reason }))
        return
      }
      const base = request.outsideStore === true ? withoutRepository(this.env) : this.env
      const child = spawn(this.executable, ['-c', `core.bigFileThreshold=${String(this.limits.bigFileBytes)}`, ...PACK_WINDOWS, ...request.args], {
        cwd: request.outsideStore === true ? this.gitDir : this.workTree, env: { ...base, ...request.env },
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
      })
      const stdout: Buffer[] = []
      let stdoutBytes = 0
      let stderr = ''
      let failure: GitCommandError | undefined
      const stop = (error: GitCommandError): void => {
        if (failure !== undefined) return
        failure = error
        endCommand(child)
      }
      const onAbort = (): void => {
        const message = timeout.aborted ? `ran longer than ${String(this.limits.timeoutMs)} ms` : 'was cancelled'
        const cause: unknown = timeout.aborted ? timeout.reason : request.signal?.reason
        stop(new GitCommandError(`git ${request.args[0] ?? ''} ${message}`, null, stderr, { cause }))
      }
      // Two listeners rather than one joined signal, which would stay in memory as long as the time limit runs.
      for (const signal of signals) signal.addEventListener('abort', onAbort, { once: true })
      const consumed = consume === undefined ? undefined : consume(child.stdout).catch((error: unknown) => {
        stop(new GitCommandError(`git ${request.args[0] ?? ''} output could not be written`, null, stderr, { cause: error }))
      })
      if (consume === undefined) {
        child.stdout.on('data', (chunk: Buffer) => {
          stdoutBytes += chunk.length
          if (stdoutBytes > this.limits.outputMaxBytes) {
            stop(new GitCommandError(`git ${request.args[0] ?? ''} printed more than ${String(this.limits.outputMaxBytes)} bytes`, null, stderr))
            return
          }
          stdout.push(chunk)
        })
      }
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < STDERR_MAX_BYTES) stderr += chunk.toString('utf8').slice(0, STDERR_MAX_BYTES - stderr.length)
      })
      child.stdin.on('error', () => {
        // EPIPE: the command exited before reading all of its input; its exit status reports why.
      })
      if (request.inputFile !== undefined) {
        createReadStream(request.inputFile).on('error', (error) => {
          stop(new GitCommandError(`git ${request.args[0] ?? ''} input could not be read`, null, stderr, { cause: error }))
        }).pipe(child.stdin)
      } else {
        child.stdin.end(request.input)
      }
      child.once('error', (error) => {
        stop(new GitCommandError(`git could not start: ${error.message}`, null, stderr, { cause: error }))
      })
      child.once('close', (code) => {
        for (const signal of signals) signal.removeEventListener('abort', onAbort)
        void Promise.resolve(consumed).then(() => {
          if (failure !== undefined) {
            fail(failure)
            return
          }
          const exitCode = code ?? -1
          if (exitCode !== 0 && !(request.allowExit ?? []).includes(exitCode)) {
            fail(new GitCommandError(`git ${request.args[0] ?? ''} exited with ${String(exitCode)}: ${firstLine(stderr)}`, exitCode, stderr))
            return
          }
          settle({ stdout: Buffer.concat(stdout), stderr, exitCode })
        })
      })
    })
  }
}

/**
 * End a command and the processes it started, which would otherwise run on and keep the command's output open: `git gc`
 * starts others, and on Windows the `git.exe` of an installation starts the real one. A Git that a signal ends removes
 * its temporary files and locks; on Windows it leaves them.
 * @param child - the command, which leads its own process group on POSIX.
 */
function endCommand(child: ChildProcess): void {
  if (child.pid === undefined) return
  /* v8 ignore start -- Windows has no process groups, and the coverage lanes run on POSIX */
  if (process.platform === 'win32') {
    // By its full path: a bare name would run a taskkill.exe that the working folder or PATH holds first.
    const program = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    execFile(program, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => {
      if (error !== null) child.kill()
    })
    return
  }
  /* v8 ignore stop */
  try {
    process.kill(-child.pid)
  } catch (_ended) {
    // ESRCH, or on macOS EPERM: every process of the group ended already.
  }
}

/**
 * The environment of a store's Git: this process's program and temporary folders, the store as Git folder and
 * configuration home, its own index, no system or global configuration, no prompts, the C locale, and the version
 * identity.
 * @param gitDir - the store's Git folder.
 * @param workTree - the project folder.
 * @returns the variables.
 */
export function storeEnvironment(gitDir: string, workTree: string): Readonly<Record<string, string>> {
  const env: Record<string, string> = {}
  for (const key of KEPT_VARIABLES) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  return {
    ...env,
    GIT_DIR: gitDir,
    GIT_WORK_TREE: workTree,
    GIT_INDEX_FILE: join(gitDir, 'index'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    // Git before 2.32 ignores GIT_CONFIG_GLOBAL and reads the configuration of HOME and XDG_CONFIG_HOME instead.
    HOME: gitDir,
    XDG_CONFIG_HOME: gitDir,
    // Paths a store's commands name are file paths, never patterns.
    GIT_LITERAL_PATHSPECS: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GCM_INTERACTIVE: 'never',
    LC_ALL: 'C',
    LANGUAGE: 'C',
    GIT_AUTHOR_NAME: VERSION_IDENTITY.name,
    GIT_AUTHOR_EMAIL: VERSION_IDENTITY.email,
    GIT_COMMITTER_NAME: VERSION_IDENTITY.name,
    GIT_COMMITTER_EMAIL: VERSION_IDENTITY.email,
  }
}

/** The environment without the variables that select a repository. */
function withoutRepository(env: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _workTree, GIT_INDEX_FILE: _index, ...rest } = env
  return rest
}

function firstLine(text: string): string {
  return text.trim().split('\n', 1)[0] ?? ''
}

/**
 * Whether a Git program is at least a version: the version store needs Git 2.26 or later, for `git restore` with
 * `--pathspec-from-file`.
 * @param executable - absolute path of the program.
 * @param minimum - the version, such as `2.26`.
 * @param timeoutMs - milliseconds `git --version` may run.
 * @returns whether it runs and reports that version or a later one.
 */
export async function gitAtLeast(executable: string, minimum: string, timeoutMs: number): Promise<boolean> {
  const output = await new Promise<string>((settle) => {
    const child = spawn(executable, ['--version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs })
    let text = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { text += chunk })
    child.on('error', () => { settle('') })
    child.on('close', (code) => { settle(code === 0 ? text : '') })
  })
  const found = /git version (\d+)\.(\d+)/u.exec(output)
  if (found === null) return false
  const [major = 0, minor = 0] = minimum.split('.').map(Number)
  const [foundMajor, foundMinor] = [Number(found[1]), Number(found[2])]
  return foundMajor > major || (foundMajor === major && foundMinor >= minor)
}

/**
 * A lookup that keeps what it found and repeats a search that found nothing once `retryMs` passed since that search
 * ended, so a program installed meanwhile is found without a restart. Callers during a search share it.
 * @param find - the search, which answers undefined when it finds nothing.
 * @param retryMs - milliseconds after a search that found nothing before the next search.
 * @param now - the current time, in milliseconds.
 * @returns the lookup.
 */
export function retryingLookup(
  find: () => Promise<string | undefined>, retryMs: number, now: () => number = Date.now,
): () => Promise<string | undefined> {
  let found: Promise<string | undefined> | undefined
  let missedAt: number | undefined
  return () => {
    if (found === undefined || (missedAt !== undefined && now() - missedAt >= retryMs)) {
      missedAt = undefined
      found = find().then((path) => {
        if (path === undefined) missedAt = now()
        return path
      })
    }
    return found
  }
}

/**
 * The user's global Git ignore file: `core.excludesFile` of the user's global Git configuration, read in this process's
 * environment, or Git's default when it is unset, `$XDG_CONFIG_HOME/git/ignore` or `~/.config/git/ignore`.
 * @param executable - absolute path of the Git program.
 * @param timeoutMs - milliseconds the lookup may run.
 * @returns the file's path, absolute or relative to the project folder, or undefined when Git cannot tell or the
 * setting is empty.
 */
export async function userExcludesFile(executable: string, timeoutMs: number): Promise<string | undefined> {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _workTree, GIT_INDEX_FILE: _index, ...env } = process.env
  const answer = await new Promise<{ readonly code: number | null; readonly text: string }>((settle) => {
    const child = spawn(executable, ['config', '--global', '--includes', '--path', '--get', 'core.excludesFile'], {
      cwd: tmpdir(), env: { ...env, GIT_TERMINAL_PROMPT: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: timeoutMs,
    })
    let text = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { text += chunk })
    child.on('error', () => { settle({ code: null, text: '' }) })
    child.on('close', (code) => { settle({ code, text }) })
  })
  // Exit status 1: the setting is unset.
  if (answer.code === 1) {
    const config = process.env['XDG_CONFIG_HOME']
    return join(config !== undefined && config !== '' ? config : join(homedir(), '.config'), 'git', 'ignore')
  }
  const file = answer.text.replace(/\r?\n$/u, '')
  return answer.code === 0 && file !== '' ? file : undefined
}
