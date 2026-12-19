/**
 * Godot runtime resolution and the managed LibGodot install, which downloads Godot once the user wants it: the
 * application itself carries none.
 *
 * Resolution order: the configured LibGodot runner and library, a runtime in `<bundledRoot>/<platform>-<arch>/`, where
 * a source checkout or an application's packaging may put one, the managed runtime under
 * `<dataRoot>/runtime/<runtimeVersion>/` (each valid only with a `runtime.json` that names `runtimeVersion` and this
 * Host's platform and architecture), else nothing. An installed Godot editor is never used, because it would run the
 * game in a window. A configured path that is not a usable file is a configuration failure, never skipped.
 *
 * The install downloads the release manifest, picks the `<platform>-<arch>` artifact, verifies its size and
 * SHA-256 while streaming, extracts it with `tar` into a staging folder, writes `runtime.json`, and renames the
 * folder into place under a file lock, so concurrent Hosts never publish a partial runtime. A download that the network
 * or the server fails runs once more. Then the runtimes of older versions that earlier installs downloaded are deleted.
 * @module @deepseek-ai/dsh-godot/src/runtime
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Transform } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SubprocessOutputReader, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { z } from 'zod'
import { untilAborted } from './abort.ts'
import { download, MOVE_LOCK_WAIT_MS, nodeDownloadHost, removeUnneeded, renameHeld, type DownloadHost, type Transfer } from './download.ts'
import { describeExit } from './output.ts'
import type { GodotRuntimeInstallProgress, GodotRuntimeView } from './types.ts'
import { unpackedFolder } from '@deepseek-ai/dsh-app-mcp'

/** Runtime fields of the plugin configuration. */
export interface RuntimeSettings {
  /** Absolute plugin data folder; the managed runtime lives in its `runtime/` folder. */
  readonly dataRoot: string
  /** Folder where a source checkout or an application's packaging may put runtimes, one `<platform>-<arch>` folder each. */
  readonly bundledRoot: string
  /** Managed runtime version, the folder name under `runtime/`. */
  readonly runtimeVersion: string
  /** Release manifest URL for {@link GodotRuntimeManager.install}. */
  readonly runtimeManifestUrl: string
  /** SHA-256 that the release manifest's bytes must have; empty accepts any manifest. */
  readonly runtimeManifestSha256: string
  /** The `<platform>-<arch>` names of the computers that the release has a build for; every other one is unsupported. */
  readonly runtimePlatforms: readonly string[]
  /** Configured LibGodot library; empty when unset. */
  readonly libgodotPath: string
  /** Configured runner executable; empty when unset. */
  readonly runnerPath: string
}

/**
 * Whether the plugin downloads from a URL: HTTPS, or plain HTTP from this computer, where a test or a developer serves files.
 * @param url - the configured URL.
 * @returns true for an https URL or an http URL of a loopback host.
 */
export function isDownloadUrl(url: string): boolean {
  if (!URL.canParse(url)) return false
  const parsed = new URL(url)
  if (parsed.protocol === 'https:') return true
  return parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
}

/** A Godot runtime a run can launch: the patched LibGodot runner and its library. */
export interface ResolvedGodotRuntime {
  readonly kind: 'libgodot'
  /** Absolute `godot_runner` executable. */
  readonly runner: string
  /** Absolute LibGodot shared library. */
  readonly library: string
  /** Godot version from `runtime.json`; unknown for configured paths. */
  readonly version?: string
}

/**
 * Prefix a Godot command line with its launcher.
 * @param runtime - resolved runtime.
 * @param hostPid - Host process id for the runner's parent watch.
 * @param godotArgs - Godot command line arguments.
 * @returns the complete argv.
 */
export function launcherArgv(runtime: ResolvedGodotRuntime, hostPid: number, godotArgs: readonly string[]): string[] {
  return [runtime.runner, '--libgodot', runtime.library, '--parent-pid', String(hostPid), '--', ...godotArgs]
}

/** Platform facts and effects the runtime manager uses. */
export interface RuntimeHost extends DownloadHost {
  /** Node platform name. */
  readonly platform: NodeJS.Platform
  /** Node architecture name. */
  readonly arch: string
  /**
   * Extract a gzip-compressed tar archive into an existing folder.
   * @param archive - absolute archive path.
   * @param destination - absolute empty folder.
   * @param signal - cancellation.
   */
  extract(archive: string, destination: string, signal: AbortSignal): Promise<void>
}

/** Stable runtime failure codes. */
export type GodotRuntimeErrorCode = 'RUNTIME_CONFIG' | 'RUNTIME_MANIFEST' | 'RUNTIME_PLATFORM' | 'RUNTIME_DOWNLOAD' | 'RUNTIME_INTEGRITY' | 'RUNTIME_ARCHIVE'

/** A runtime configuration or install failure with an actionable message and one of the `RUNTIME_*` codes. */
export class GodotRuntimeError extends HarnessError {
  override name = 'GodotRuntimeError'
  declare readonly code: GodotRuntimeErrorCode

  /**
   * @param code - stable failure code.
   * @param message - actionable explanation.
   * @param options - standard Error options.
   */
  constructor(code: GodotRuntimeErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

/** Age from which the files of an install that another Host started belong to one that was cut off. */
const CUT_OFF_MS = 24 * 60 * 60 * 1000

/** Order of runtime versions, whose numbers compare as numbers: `4.8-wasd.9`, `4.8-wasd.10`, `4.9-wasd.1`. */
const VERSION_ORDER = new Intl.Collator('en', { numeric: true })

/**
 * Locate the runtimes that a source checkout or an application's packaging put inside this package. A package inside an
 * Electron `app.asar` archive reads them from the sibling `app.asar.unpacked`, where native files are on disk.
 * @param packageRoot - folder holding the package manifest.
 * @returns the package's `libgodot` folder.
 */
export function bundledRuntimeRoot(packageRoot: string): string {
  return unpackedFolder(packageRoot, 'libgodot')
}

/** Message for a Host where nothing resolves. */
export const RUNTIME_MISSING_MESSAGE = 'No Godot runtime is installed. Install the WASD Engine Godot runtime from the Game panel, or set libgodotPath and runnerPath in the Godot plugin configuration.'

const FileName = z.string().regex(/^[^/\\]+$/u).refine(name => name !== '.' && name !== '..')

const RuntimeRecord = z.object({
  format: z.literal(1),
  version: z.string(),
  godot: z.string(),
  platform: z.string(),
  arch: z.string(),
  runner: FileName,
  library: FileName,
  /** The archive that the managed install downloaded; a runtime that came another way, such as a local build, names none. */
  source: z.string().optional(),
})

type RuntimeRecord = z.infer<typeof RuntimeRecord>

const RuntimeArtifact = z.object({
  url: z.string().min(1),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  runner: FileName,
  library: FileName,
})

type RuntimeArtifact = z.infer<typeof RuntimeArtifact>

const RuntimeManifest = z.object({
  format: z.literal(1),
  version: z.string(),
  godot: z.string(),
  artifacts: z.record(z.string(), RuntimeArtifact),
})

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

async function isExecutableFile(path: string, platform: NodeJS.Platform): Promise<boolean> {
  if (!await isFile(path)) return false
  if (platform === 'win32') return true
  try {
    await access(path, constants.X_OK)
  } catch {
    // access() rejects a regular file without execute permission; such a file cannot be launched.
    return false
  }
  return true
}

/** The `runtime.json` of a folder; undefined when it is missing or describes no runtime. */
async function readRecord(directory: string): Promise<RuntimeRecord | undefined> {
  try {
    return RuntimeRecord.safeParse(JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))).data
  } catch (error) {
    // Without a readable record the folder holds no runtime; an install replaces the managed folder.
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Owns runtime resolution, the shared install operation, and the published runtime view.
 */
export class GodotRuntimeManager {
  private installation: Promise<GodotRuntimeView> | undefined
  private progress: GodotRuntimeInstallProgress | undefined
  private failure: string | undefined
  private published: GodotRuntimeView
  private readonly lifetime = new AbortController()

  /**
   * @param settings - runtime configuration; configured paths must be absolute and LibGodot paths come in pairs.
   * @param host - platform facts and effects.
   * @param publish - receives every changed view, in order.
   */
  constructor(
    private readonly settings: RuntimeSettings,
    private readonly host: RuntimeHost,
    private readonly publish: (view: GodotRuntimeView) => void,
  ) {
    this.published = this.absentView()
  }

  /**
   * Read the published view without resolving again.
   * @returns the most recently published view.
   */
  latest(): GodotRuntimeView {
    return this.published
  }

  /**
   * Name this Host's manifest artifact.
   * @returns the `<platform>-<arch>` key.
   */
  platformKey(): string {
    return `${this.host.platform}-${this.host.arch}`
  }

  /**
   * Locate the managed runtime.
   * @returns the folder for the configured version.
   */
  managedDirectory(): string {
    return join(this.settings.dataRoot, 'runtime', this.settings.runtimeVersion)
  }

  /**
   * Locate the runtime that a source checkout or an application's packaging may hold for this Host.
   * @returns the `<platform>-<arch>` folder under `bundledRoot`.
   */
  bundledDirectory(): string {
    return join(this.settings.bundledRoot, this.platformKey())
  }

  /**
   * Resolve the runtime a new run would use.
   * @param signal - cancellation.
   * @returns the runtime, or undefined when nothing resolves.
   * @throws {GodotRuntimeError} `RUNTIME_CONFIG` when a configured path is not a usable file.
   */
  async resolve(signal: AbortSignal): Promise<ResolvedGodotRuntime | undefined> {
    const { runnerPath, libgodotPath } = this.settings
    if (runnerPath !== '') {
      await this.requireFile(runnerPath, 'runnerPath', true)
      await this.requireFile(libgodotPath, 'libgodotPath', false)
      return { kind: 'libgodot', runner: runnerPath, library: libgodotPath }
    }
    const runtime = await this.recorded(this.bundledDirectory()) ?? await this.managed()
    signal.throwIfAborted()
    return runtime
  }

  /**
   * Whether runs render without a window: LibGodot runs embedded on macOS, the one platform the fork's patch covers.
   * @returns true on macOS.
   */
  windowless(): boolean {
    return this.host.platform === 'darwin'
  }

  /**
   * Resolve and publish the current view.
   * @param signal - cancellation.
   * @returns the view: installing while an install runs, else ready, failed, missing, or unsupported.
   */
  async view(signal: AbortSignal): Promise<GodotRuntimeView> {
    if (this.installing()) return this.installingView()
    let view: GodotRuntimeView
    try {
      const runtime = await this.resolve(signal)
      view = runtime === undefined ? this.absentView() : this.readyView(runtime)
    } catch (error) {
      if (!(error instanceof GodotRuntimeError)) throw error
      view = { state: 'failed', message: error.message }
    }
    // An install that started while this resolution ran owns the published state.
    if (this.installing()) return this.installingView()
    this.update(view)
    return view
  }

  /**
   * Install the managed runtime, or join the install already running. A computer that the release has no build for
   * downloads nothing.
   * @param signal - stops this caller's wait; the install itself runs until it settles or the manager is disposed.
   * @returns the view after the install settles; a failed install yields `failed` with its message.
   */
  install(signal: AbortSignal): Promise<GodotRuntimeView> {
    this.lifetime.signal.throwIfAborted()
    if (!this.supported()) return this.view(signal)
    if (this.installation === undefined) {
      this.progress = undefined
      const installation = this.runInstall(this.lifetime.signal).then(
        () => { this.failure = undefined },
        (error: unknown) => {
          // Install steps fail with Errors: file system, fetch, and GodotRuntimeError.
          this.failure = (error as Error).message
        },
      ).then(async (): Promise<GodotRuntimeView> => {
        this.installation = undefined
        this.progress = undefined
        // A disposed manager resolves nothing more.
        if (this.lifetime.signal.aborted) return { state: 'failed', message: 'The Godot runtime install was cancelled.' }
        return this.view(this.lifetime.signal)
      })
      this.installation = installation
      this.update(this.installingView())
    }
    return untilAborted(this.installation, signal)
  }

  /** Abort a running install; its partial files are removed. */
  dispose(): void {
    this.lifetime.abort(new Error('Godot runtime manager disposed'))
  }

  private installing(): boolean {
    return this.installation !== undefined
  }

  /** Whether the release has a build for this computer. */
  private supported(): boolean {
    return this.settings.runtimePlatforms.includes(this.platformKey())
  }

  /** The view while nothing resolves: no build to install, the last install's failure, or a runtime to install. */
  private absentView(): GodotRuntimeView {
    if (!this.supported()) {
      const { runtimeVersion, runtimePlatforms } = this.settings
      return {
        state: 'unsupported',
        message: `The Godot runtime ${runtimeVersion} has no build for this computer (${this.platformKey()}), only for ${runtimePlatforms.join(', ')}. To use a LibGodot build of your own, set libgodotPath and runnerPath in the Godot plugin configuration.`,
      }
    }
    return this.failure === undefined ? { state: 'missing', message: RUNTIME_MISSING_MESSAGE } : { state: 'failed', message: this.failure }
  }

  private installingView(): GodotRuntimeView {
    return this.progress === undefined ? { state: 'installing' } : { state: 'installing', progress: this.progress }
  }

  private readyView(runtime: ResolvedGodotRuntime): GodotRuntimeView {
    return {
      state: 'ready',
      kind: runtime.kind,
      ...runtime.version !== undefined ? { version: runtime.version } : {},
      windowless: this.windowless(),
      commandModifier: this.host.platform === 'darwin' ? 'meta' : 'ctrl',
    }
  }

  private update(view: GodotRuntimeView): void {
    if (JSON.stringify(view) === JSON.stringify(this.published)) return
    this.published = view
    this.publish(view)
  }

  private report(progress: GodotRuntimeInstallProgress): void {
    const previous = this.progress
    const percent = (value: GodotRuntimeInstallProgress): number => Math.floor(value.completedBytes * 100 / value.totalBytes)
    if (previous !== undefined && previous.phase === progress.phase && percent(previous) === percent(progress)) return
    this.progress = progress
    this.update(this.installingView())
  }

  private async requireFile(path: string, field: string, executable: boolean): Promise<void> {
    if (await (executable ? isExecutableFile(path, this.host.platform) : isFile(path))) return
    throw new GodotRuntimeError('RUNTIME_CONFIG', `The Godot plugin's ${field} ${path} is not ${executable ? 'an executable file' : 'a file'}; fix or clear it in the plugin configuration.`)
  }

  private managed(): Promise<ResolvedGodotRuntime | undefined> {
    return this.recorded(this.managedDirectory())
  }

  /** The runtime a folder holds when its `runtime.json` names the configured version and this Host, else undefined. */
  private async recorded(directory: string): Promise<ResolvedGodotRuntime | undefined> {
    const record = await readRecord(directory)
    if (record?.version !== this.settings.runtimeVersion || record.platform !== this.host.platform || record.arch !== this.host.arch) {
      return undefined
    }
    const runner = join(directory, record.runner)
    const library = join(directory, record.library)
    if (!await isExecutableFile(runner, this.host.platform) || !await isFile(library)) return undefined
    return { kind: 'libgodot', runner, library, version: record.godot }
  }

  private async runInstall(signal: AbortSignal): Promise<void> {
    const root = join(this.settings.dataRoot, 'runtime')
    await mkdir(root, { recursive: true })
    if (await this.managed() !== undefined) return
    const manifest = await this.fetchManifest(signal)
    const artifact = manifest.artifacts[this.platformKey()]
    if (artifact === undefined) {
      throw new GodotRuntimeError('RUNTIME_PLATFORM', `The Godot runtime ${manifest.version} has no build for ${this.platformKey()}; set libgodotPath and runnerPath to a LibGodot build for this platform.`)
    }
    const id = randomUUID()
    const archive = join(root, `.download-${id}.tar.gz`)
    const staging = join(root, `.staging-${id}`)
    try {
      const url = new URL(artifact.url, this.settings.runtimeManifestUrl).href
      if (!isDownloadUrl(url)) throw new GodotRuntimeError('RUNTIME_MANIFEST', `The Godot runtime manifest names the archive ${url}, which is not an https URL.`)
      await this.fetchArchive(url, archive, artifact, signal)
      this.report({ phase: 'extracting', completedBytes: artifact.bytes, totalBytes: artifact.bytes })
      await mkdir(staging)
      await this.host.extract(archive, staging, signal)
      const runner = join(staging, artifact.runner)
      if (!await isFile(runner) || !await isFile(join(staging, artifact.library))) {
        throw new GodotRuntimeError('RUNTIME_ARCHIVE', `The Godot runtime archive does not contain ${artifact.runner} and ${artifact.library}.`)
      }
      if (this.host.platform !== 'win32') await chmod(runner, 0o755)
      const record: RuntimeRecord = {
        format: 1, version: manifest.version, godot: manifest.godot, platform: this.host.platform, arch: this.host.arch,
        runner: artifact.runner, library: artifact.library, source: url,
      }
      await writeFile(join(staging, 'runtime.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o644 })
      signal.throwIfAborted()
      const destination = this.managedDirectory()
      await withFileLock(destination, async () => {
        // Another Host may have published a complete runtime while this one downloaded.
        if (await this.managed() !== undefined) return
        await rm(destination, { recursive: true, force: true })
        await renameHeld(this.host, staging, destination, signal)
      }, { signal, waitMs: MOVE_LOCK_WAIT_MS })
    } finally {
      await removeUnneeded(archive)
      await removeUnneeded(staging)
    }
    await this.removeOlder(root)
  }

  /**
   * Delete what earlier installs left beside the new runtime, as far as the system lets it: the older runtimes that they
   * downloaded, and the files of an install that was cut off, as when the app was ended. A newer runtime stays, which
   * another copy of the app may use, and so does one that names no download, such as a local build.
   * @param root - the folder of the managed runtimes.
   */
  private async removeOlder(root: string): Promise<void> {
    const cutOff = Date.now() - CUT_OFF_MS
    for (const name of await readdir(root)) {
      const path = join(root, name)
      try {
        if (/^\.(?:download|staging|older)-/u.test(name)) {
          if ((await stat(path)).mtimeMs < cutOff) await removeUnneeded(path)
        } else if (await this.isOlderDownload(path, name)) {
          const older = join(root, `.older-${randomUUID()}`)
          // Windows refuses to rename the folder of a runtime that a game runs on; elsewhere the game keeps its open files.
          await this.host.rename(path, older)
          await removeUnneeded(older)
        }
      } catch (error) {
        // In use, or deleted by another Host meanwhile: the next install looks at it again.
        void error
      }
    }
  }

  /** Whether a folder holds a runtime that the managed install downloaded, of a version older than this one. */
  private async isOlderDownload(directory: string, name: string): Promise<boolean> {
    const record = await readRecord(directory)
    return record?.source !== undefined && record.version === name && VERSION_ORDER.compare(name, this.settings.runtimeVersion) < 0
  }

  private async fetchManifest(signal: AbortSignal): Promise<z.infer<typeof RuntimeManifest>> {
    const url = this.settings.runtimeManifestUrl
    const bytes = await this.download('the Godot runtime manifest', url, signal, ({ chunks }) => buffer(chunks))
    const pinned = this.settings.runtimeManifestSha256
    if (pinned !== '') {
      const actual = createHash('sha256').update(bytes).digest('hex')
      if (actual !== pinned) {
        throw new GodotRuntimeError('RUNTIME_MANIFEST', `The Godot runtime manifest ${url} has SHA-256 ${actual}, not the pinned ${pinned}.`)
      }
    }
    let value: unknown
    try {
      value = JSON.parse(bytes.toString('utf8'))
    } catch (error) {
      throw new GodotRuntimeError('RUNTIME_MANIFEST', `The Godot runtime manifest ${url} is not JSON.`, { cause: error })
    }
    const parsed = RuntimeManifest.safeParse(value)
    if (!parsed.success) throw new GodotRuntimeError('RUNTIME_MANIFEST', `The Godot runtime manifest ${url} is invalid: ${parsed.error.message}`)
    if (parsed.data.version !== this.settings.runtimeVersion) {
      throw new GodotRuntimeError('RUNTIME_MANIFEST', `The Godot runtime manifest ${url} describes version ${parsed.data.version}, not the configured ${this.settings.runtimeVersion}.`)
    }
    return parsed.data
  }

  private async download<T>(what: string, url: string, signal: AbortSignal, receive: (transfer: Transfer) => Promise<T>): Promise<T> {
    const failed = (message: string, options?: ErrorOptions): GodotRuntimeError => new GodotRuntimeError('RUNTIME_DOWNLOAD', message, options)
    return await download(this.host, { what, url, failed }, signal, receive)
  }

  private async fetchArchive(url: string, destination: string, artifact: RuntimeArtifact, signal: AbortSignal): Promise<void> {
    await this.download('the Godot runtime', url, signal, async (transfer) => {
      const digest = createHash('sha256')
      let completedBytes = 0
      this.report({ phase: 'downloading', completedBytes, totalBytes: artifact.bytes })
      const report = (completed: number): void => { this.report({ phase: 'downloading', completedBytes: completed, totalBytes: artifact.bytes }) }
      const hashing = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          completedBytes += chunk.length
          if (completedBytes > artifact.bytes) {
            callback(new GodotRuntimeError('RUNTIME_INTEGRITY', `The Godot runtime download is larger than the ${artifact.bytes} bytes its manifest declares.`))
            return
          }
          digest.update(chunk)
          report(completedBytes)
          callback(null, chunk)
        },
      })
      // A second attempt writes over what the first one received.
      await pipeline(transfer.chunks, hashing, createWriteStream(destination, { mode: 0o600 }), { signal: transfer.signal })
      this.report({ phase: 'verifying', completedBytes, totalBytes: artifact.bytes })
      if (completedBytes !== artifact.bytes) {
        throw new GodotRuntimeError('RUNTIME_INTEGRITY', `The Godot runtime download has ${completedBytes} bytes; its manifest declares ${artifact.bytes}.`)
      }
      if (digest.digest('hex') !== artifact.sha256) {
        throw new GodotRuntimeError('RUNTIME_INTEGRITY', 'The Godot runtime download does not match the SHA-256 its manifest declares.')
      }
    })
  }
}

/**
 * Build the runtime host of a Host process, with `tar` extraction through the subprocess service. `tar` runs in the
 * destination and names the archive by its `/`-separated path relative to it, because Windows' `tar.exe` reads its
 * arguments in the ANSI code page, which cannot hold every character of a user's profile folder; the managed install
 * downloads the archive beside the destination, so that path is `../<archive name>`.
 * @param subprocess - Host subprocess service.
 * @param options - collected output cap and termination grace for `tar`.
 * @returns the runtime host.
 */
export function createRuntimeHost(
  subprocess: SubprocessRuntime,
  options: { readonly outputBytes: number; readonly graceMs: number },
): RuntimeHost {
  return {
    ...nodeDownloadHost,
    platform: process.platform,
    arch: process.arch,
    async extract(archive, destination, signal) {
      const tar = await subprocess.resolveExecutable('tar', undefined, signal)
      const handle = subprocess.spawn({
        argv: [tar, '-xzf', relative(destination, archive).split(sep).join('/')],
        cwd: destination,
        stdio: { stdin: 'ignore', stdout: { maxBytes: options.outputBytes }, stderr: { maxBytes: options.outputBytes } },
        graceMs: options.graceMs,
        signal,
      })
      const outcome = await handle.done
      signal.throwIfAborted()
      if (outcome.exitCode !== 0) {
        const detail = (handle.collected.stderr as SubprocessOutputReader).readFrom(0).text.trim()
        throw new GodotRuntimeError('RUNTIME_ARCHIVE', `Extracting the Godot runtime failed (tar ${describeExit(outcome)}): ${detail}`)
      }
    },
  }
}
