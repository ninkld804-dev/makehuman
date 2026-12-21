/**
 * Download of the bpy runtime on first use. The Windows Desktop app ships no Blender: on the first tool call the server
 * unpacks nothing it already holds, otherwise reads the runtime release's manifest, which `runtimeManifestSha256` pins,
 * downloads the archive of this platform into `<dataRoot>/downloads/`, checks its size and SHA-256 while it arrives,
 * moves it into place, and hands it to the caller's unpack. A lock file in that folder serializes the servers of one
 * `dataRoot`, so two servers neither download nor unpack the same archive at once. A download runs once per server and
 * platform, in the background of the call that started it: a call that is cancelled leaves it running and the next call
 * joins it, and a call that has waited longer than the first-start budget ends with `BLENDER_DOWNLOAD_PENDING` while the
 * download goes on.
 * @module @deepseek-ai/dsh-blender/src/runtime-download
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { untilTurn } from '@deepseek-ai/dsh-app-mcp'
import type { PackedRuntime } from '@deepseek-ai/dsh-app-mcp'
import { downloadFile, downloadManifest, nodeDownloadHost, renameHeld } from '@deepseek-ai/dsh-game-mcp/kit'
import type { DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { z } from 'zod'
import { downloadSourceProblem, manifestSourceProblem } from './runtime-pin.ts'
import type { BlenderServerOptions } from './types.ts'

/**
 * The `<platform>-<arch>` runtimes that a server downloads, with the `/`-separated path of the Python program in each.
 * The macOS app ships its runtime as files, and other platforms install bpy with uv.
 */
export const DOWNLOADED_RUNTIMES: ReadonlyMap<string, string> = new Map([['win32-x64', 'python/python.exe']])

/** Name of the folder under `dataRoot` that holds archives while they download and until they are unpacked. */
export const DOWNLOADS_FOLDER = 'downloads'

/** Age after which a `.partial-` file in the downloads folder is deleted by the next download: a killed server left it. */
const STALE_PARTIAL_MS = 24 * 60 * 60 * 1000

/** Milliseconds between the touches with which the holder of the lock shows that it lives. */
const LOCK_HEARTBEAT_MS = 15_000

/** Milliseconds without a touch after which a lock is a killed server's and may be taken. */
const LOCK_STALE_MS = 120_000

/** Milliseconds between the attempts to take a lock that another server holds. */
const LOCK_POLL_MS = 500

/**
 * Free bytes required, as a multiple of the archive's size: the archive, the runtime unpacked from it, which is about
 * 2.1 times as large (780 MB from 377 MB), and room beside them.
 */
const SPACE_FACTOR = 3.5

/** Why the runtime could not be installed from its download. */
export type RuntimeDownloadCode =
  | 'BLENDER_DOWNLOAD_FAILED' | 'BLENDER_DOWNLOAD_INVALID' | 'BLENDER_UNPACK_FAILED' | 'BLENDER_DOWNLOAD_PENDING' | 'BLENDER_NO_SPACE'

/** A failed install of the downloaded runtime; `environment.ts` reports it as a setup error with the same code. */
export class RuntimeDownloadError extends Error {
  override readonly name = 'RuntimeDownloadError'

  /**
   * @param code - `BLENDER_DOWNLOAD_FAILED` when the network or the server failed the download, which a later call may
   *   see succeed; `BLENDER_DOWNLOAD_INVALID` when what arrived is not the pinned runtime; `BLENDER_UNPACK_FAILED` when
   *   the checked archive could not be unpacked; `BLENDER_DOWNLOAD_PENDING` when the download still runs after the
   *   first-start budget; `BLENDER_NO_SPACE` when the disk is too full.
   * @param message - what failed and what to do.
   * @param options - the failure that caused it.
   */
  constructor(readonly code: RuntimeDownloadCode, message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

/** What a tool result says to do about a runtime that cannot be downloaded. */
const OFFLINE_ADVICE = 'Connect to the internet and call the tool again, which downloads the runtime once, or install Blender (https://www.blender.org/download/) or uv.'

/** Fields of a downloaded runtime's record that the archive's `runtime.json` must have. */
export interface DownloadedRecord {
  readonly format: 1
  readonly version: string
  readonly bpy: string
  readonly platform: string
  readonly arch: string
  readonly executable: string
}

const Manifest = z.object({
  format: z.literal(1),
  version: z.string(),
  bpy: z.string(),
  artifacts: z.record(z.string(), z.object({ url: z.string(), bytes: z.int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/u) })),
})

/** The record that is kept beside a checked archive, so that a later call reuses it without the network. */
const ArchiveNote = z.object({
  format: z.literal(1), version: z.string(), bpy: z.string(), manifestSha256: z.string(), bytes: z.int().positive(), sha256: z.string(),
})

/** The options that select the download. */
export type RuntimeDownloadOptions = Pick<BlenderServerOptions,
  'dataRoot' | 'bpyVersion' | 'runtimeDownload' | 'runtimeVersion' | 'runtimeManifestUrl' | 'runtimeManifestSha256'
  | 'startupTimeoutMs' | 'firstStartupTimeoutMs'>

/** Effects of the downloader besides HTTP, which tests replace. */
export interface RuntimeDownloadEffects {
  /** HTTP client, renames, and waits. */
  readonly host?: DownloadHost
  /** The platforms to download for; the default is {@link DOWNLOADED_RUNTIMES}. */
  readonly runtimes?: ReadonlyMap<string, string>
  /**
   * Free bytes of the disk that holds a folder.
   * @param folder - an existing absolute folder.
   * @returns the bytes available to this process.
   */
  readonly freeBytes?: (folder: string) => Promise<number>
  /** Milliseconds without a touch after which a lock is taken over; the default is 120 s. */
  readonly lockStaleMs?: number
}

/** The SHA-256 of a file. */
async function fileDigest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Megabytes with no decimals, as messages say sizes. */
function megabytes(bytes: number): string {
  return `${String(Math.round(bytes / 1_000_000))} MB`
}

/** The disk space that a process may use below a folder. */
async function diskFreeBytes(folder: string): Promise<number> {
  const stats = await statfs(folder)
  return stats.bavail * stats.bsize
}

/** What a finished install gives its caller. */
export interface RuntimeInstall<T> {
  /** What the unpack, or the check for an installed runtime, returned. */
  readonly value: T
  /** The archive that this install downloaded; undefined when the runtime or the archive was already on disk. */
  readonly downloaded: PackedRuntime<DownloadedRecord> | undefined
}

/**
 * Downloads and installs the bpy runtime of this platform once, however many calls and servers ask for it.
 */
export class BpyRuntimeDownloader {
  /** The installs that run, by `<platform>-<arch>`. */
  private readonly running = new Map<string, Promise<RuntimeInstall<unknown>>>()
  private readonly progress = new Map<string, { received: number; bytes: number }>()
  private readonly lifetime = new AbortController()
  private readonly host: DownloadHost
  private readonly runtimes: ReadonlyMap<string, string>
  private readonly freeBytes: (folder: string) => Promise<number>
  private readonly lockStaleMs: number

  /**
   * @param options - the plugin options that select the manifest and the data folder.
   * @param effects - replacements for the effects, for tests.
   */
  constructor(private readonly options: RuntimeDownloadOptions, effects: RuntimeDownloadEffects = {}) {
    this.host = effects.host ?? nodeDownloadHost
    this.runtimes = effects.runtimes ?? DOWNLOADED_RUNTIMES
    this.freeBytes = effects.freeBytes ?? diskFreeBytes
    this.lockStaleMs = effects.lockStaleMs ?? LOCK_STALE_MS
  }

  /**
   * Whether this platform downloads its runtime: the option is on, and the app ships none for the platform.
   * @param platform - Node's platform name.
   * @param arch - Node's architecture name.
   * @returns true when {@link install} downloads.
   */
  wanted(platform: string, arch: string): boolean {
    return this.options.runtimeDownload && this.runtimes.has(`${platform}-${arch}`)
  }

  /**
   * The fields that the unpacked runtime's `runtime.json` has.
   * @param platform - Node's platform name.
   * @param arch - Node's architecture name.
   * @returns the record, which names the Python program of the platform.
   * @throws Error for a platform that is not downloaded.
   */
  record(platform: string, arch: string): DownloadedRecord {
    const executable = this.runtimes.get(`${platform}-${arch}`)
    if (executable === undefined) throw new Error(`The Blender runtime is not downloaded for ${platform}-${arch}.`)
    return { format: 1, version: this.options.runtimeVersion, bpy: this.options.bpyVersion, platform, arch, executable }
  }

  /**
   * Stop the running installs, deleting what arrived of them and releasing their lock; later calls fail.
   */
  close(): void {
    this.lifetime.abort(new Error('The Blender plugin stopped.'))
  }

  /**
   * Install the runtime, or join the install that runs for the platform, and wait for it for as long as the first-start
   * budget allows. The install returns what it finds installed, or else downloads the archive, checks it, and unpacks it.
   * @param platform - Node's platform name.
   * @param arch - Node's architecture name.
   * @param signal - stops this caller's wait; the install itself runs on.
   * @param unpack - unpacks a checked archive and returns the installed runtime; its error is reported as `BLENDER_UNPACK_FAILED`, and the archive is deleted.
   * @param installed - returns the runtime when it is already unpacked, which needs no network.
   * @returns the installed runtime.
   * @throws RuntimeDownloadError for a failed or invalid download or unpack, a full disk, and a download that outlasts the budget.
   */
  async install<T>(
    platform: string, arch: string, signal: AbortSignal,
    unpack: (packed: PackedRuntime<DownloadedRecord>, signal: AbortSignal) => Promise<T>,
    installed: (record: DownloadedRecord) => Promise<T | undefined>,
  ): Promise<RuntimeInstall<T>> {
    const key = `${platform}-${arch}`
    const existing = this.running.get(key)
    const running = existing ?? this.run(key, platform, arch, unpack, installed).finally(() => {
      this.running.delete(key)
      this.progress.delete(key)
    })
    this.running.set(key, running)
    const budget = AbortSignal.timeout(Math.max(this.options.firstStartupTimeoutMs, this.options.startupTimeoutMs))
    try {
      await untilTurn(running.then(() => undefined, () => undefined), AbortSignal.any([signal, budget]))
    } catch (error) {
      if (signal.aborted || !budget.aborted) throw error
      const now = this.progress.get(key)
      const state = now === undefined ? 'It is starting' : `${megabytes(now.received)} of ${megabytes(now.bytes)} have arrived`
      throw new RuntimeDownloadError('BLENDER_DOWNLOAD_PENDING',
        `Blender is downloading its runtime on first use. ${state}; the download continues in the background. Call the tool again in a few minutes.`)
    }
    return await running as RuntimeInstall<T>
  }

  private async run<T>(
    key: string, platform: string, arch: string, unpack: (packed: PackedRuntime<DownloadedRecord>, signal: AbortSignal) => Promise<T>,
    installed: (record: DownloadedRecord) => Promise<T | undefined>,
  ): Promise<RuntimeInstall<T>> {
    const signal = this.lifetime.signal
    const record = this.record(platform, arch)
    const found = await installed(record)
    if (found !== undefined) return { value: found, downloaded: undefined }
    const directory = path.join(this.options.dataRoot, DOWNLOADS_FOLDER)
    await mkdir(directory, { recursive: true })
    const release = await this.lock(path.join(directory, 'install.lock'), signal)
    try {
      // Another server may have installed the runtime while this one waited for the lock.
      const meanwhile = await installed(record)
      if (meanwhile !== undefined) return { value: meanwhile, downloaded: undefined }
      await this.removeStalePartials(directory)
      const packed = await this.archive(key, record, directory, signal)
      let value: T
      try {
        value = await unpack(packed, signal)
      } catch (error) {
        await this.discard(packed.archive)
        const reason = error instanceof Error ? error.message : String(error)
        throw new RuntimeDownloadError('BLENDER_UNPACK_FAILED',
          `The downloaded Blender runtime could not be unpacked: ${reason} The archive was deleted, so the next call downloads it afresh.`, { cause: error })
      }
      await this.discard(packed.archive)
      return { value, downloaded: packed }
    } finally {
      await release()
    }
  }

  /** The checked archive: the one on disk that an earlier call checked, else a fresh download. */
  private async archive(key: string, record: DownloadedRecord, directory: string, signal: AbortSignal): Promise<PackedRuntime<DownloadedRecord>> {
    const { options } = this
    const archive = path.join(directory, `blender-${record.version}-${key}.tar.gz`)
    const kept = await this.keptArchive(archive, record)
    if (kept !== undefined) return { directory, archive, bytes: kept.bytes, sha256: kept.sha256, record }
    const failed = (message: string, errorOptions?: ErrorOptions): Error =>
      new RuntimeDownloadError('BLENDER_DOWNLOAD_FAILED', `${message} ${OFFLINE_ADVICE}`, errorOptions)
    const damaged = (message: string, errorOptions?: ErrorOptions): Error =>
      new RuntimeDownloadError('BLENDER_DOWNLOAD_INVALID', `${message} Nothing was installed; call the tool again to download it afresh.`, errorOptions)
    const problem = manifestSourceProblem(options.runtimeManifestUrl, options.runtimeManifestSha256)
    if (problem !== undefined) throw damaged(`The Blender plugin settings runtimeManifestUrl and runtimeManifestSha256 are unusable: ${problem}.`)
    const raw = await downloadManifest(this.host, {
      what: 'the Blender runtime manifest', url: options.runtimeManifestUrl, sha256: options.runtimeManifestSha256, failed, damaged,
    }, signal)
    const parsed = Manifest.safeParse(raw)
    if (!parsed.success) throw damaged(`The Blender runtime manifest ${options.runtimeManifestUrl} is not a format 1 runtime manifest.`)
    const manifest = parsed.data
    if (manifest.version !== record.version || manifest.bpy !== record.bpy) {
      throw damaged(`The Blender runtime manifest ${options.runtimeManifestUrl} lists runtime ${manifest.version} with bpy ${manifest.bpy}, not the ${record.version} with bpy ${record.bpy} that the plugin settings name.`)
    }
    const artifact = manifest.artifacts[key]
    if (artifact === undefined) throw damaged(`The Blender runtime ${manifest.version} has no ${key} build.`)
    const artifactProblem = downloadSourceProblem(artifact.url)
    if (artifactProblem !== undefined) throw damaged(`The Blender runtime manifest lists an archive that cannot be downloaded: ${artifactProblem}.`)
    const needed = Math.ceil(artifact.bytes * SPACE_FACTOR)
    const free = await this.freeBytes(directory)
    if (free < needed) {
      throw new RuntimeDownloadError('BLENDER_NO_SPACE',
        `Downloading and unpacking the Blender runtime needs about ${megabytes(needed)} free below ${options.dataRoot}, which has ${megabytes(free)}. Free some disk space and call the tool again.`)
    }
    const partial = `${archive}.partial-${randomUUID().slice(0, 8)}`
    try {
      this.progress.set(key, { received: 0, bytes: artifact.bytes })
      await downloadFile(this.host, {
        what: `the Blender runtime (${megabytes(artifact.bytes)})`, url: artifact.url, sha256: artifact.sha256, bytes: artifact.bytes, failed, damaged,
      }, partial, signal, received => { this.progress.set(key, { received, bytes: artifact.bytes }) })
      await renameHeld(this.host, partial, archive, signal)
    } finally {
      await rm(partial, { force: true })
    }
    const note: z.infer<typeof ArchiveNote> = {
      format: 1, version: record.version, bpy: record.bpy, manifestSha256: options.runtimeManifestSha256, bytes: artifact.bytes, sha256: artifact.sha256,
    }
    await writeFile(`${archive}.json`, JSON.stringify(note))
    return { directory, archive, bytes: artifact.bytes, sha256: artifact.sha256, record }
  }

  /** The note of an archive on disk that this configuration checked before and whose bytes still match it. */
  private async keptArchive(archive: string, record: DownloadedRecord): Promise<z.infer<typeof ArchiveNote> | undefined> {
    let text: string
    try {
      text = await readFile(`${archive}.json`, 'utf8')
    } catch (error) {
      // ENOENT: no earlier call checked an archive, so this one downloads.
      void error
      return undefined
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch (error) {
      // SyntaxError: a note that a crash cut off describes no archive, so this call downloads.
      void error
      return undefined
    }
    const note = ArchiveNote.safeParse(json)
    if (!note.success || note.data.version !== record.version || note.data.bpy !== record.bpy
      || note.data.manifestSha256 !== this.options.runtimeManifestSha256) return undefined
    try {
      return (await stat(archive)).size === note.data.bytes && await fileDigest(archive) === note.data.sha256 ? note.data : undefined
    } catch (error) {
      // ENOENT or a read error: the archive is gone or unreadable, so this call downloads.
      void error
      return undefined
    }
  }

  /** Delete an archive and its note, as far as the system lets it. */
  private async discard(archive: string): Promise<void> {
    for (const file of [archive, `${archive}.json`]) {
      try {
        await rm(file, { force: true })
      } catch (error) {
        // EBUSY or EPERM from a program that reads the file: a later install checks it again and deletes it.
        void error
      }
    }
  }

  /**
   * Take the lock that serializes the servers of one data folder: a file made with exclusive creation, which its holder
   * touches while it lives. A file untouched for `lockStaleMs` belongs to a killed server and is renamed away, which only
   * one waiter can do.
   * @returns the release, which deletes the file and stops the touches.
   */
  private async lock(file: string, signal: AbortSignal): Promise<() => Promise<void>> {
    for (;;) {
      signal.throwIfAborted()
      try {
        const handle = await open(file, 'wx')
        await handle.writeFile(String(process.pid))
        await handle.close()
        const timer = setInterval(() => {
          const now = new Date()
          // A touch that fails, such as after the file was taken over, only lets this lock look stale.
          utimes(file, now, now).catch((error: unknown) => { void error })
        }, LOCK_HEARTBEAT_MS)
        timer.unref()
        return async () => {
          clearInterval(timer)
          await rm(file, { force: true })
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      try {
        if (Date.now() - (await stat(file)).mtimeMs > this.lockStaleMs) {
          const taken = `${file}.stale-${randomUUID().slice(0, 8)}`
          await rename(file, taken)
          await rm(taken, { force: true })
          continue
        }
      } catch (error) {
        // ENOENT: the holder released, or another waiter took the stale lock first; the next attempt decides.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        continue
      }
      await this.host.wait(LOCK_POLL_MS, signal)
    }
  }

  /** Delete `.partial-` files that a killed server left a day ago, as far as they can be. */
  private async removeStalePartials(directory: string): Promise<void> {
    try {
      for (const name of await readdir(directory)) {
        if (!name.includes('.partial-')) continue
        const file = path.join(directory, name)
        if (Date.now() - (await stat(file)).mtimeMs > STALE_PARTIAL_MS) await rm(file, { force: true })
      }
    } catch (error) {
      // Leftovers waste space and break nothing; a later download removes them.
      void error
    }
  }
}

/**
 * The text of a finished download for the next tool result.
 * @param packed - the downloaded archive.
 * @returns a sentence naming the size and the verification.
 */
export function downloadedNote(packed: PackedRuntime<DownloadedRecord>): string {
  return `Downloaded the bpy runtime ${packed.record.version} (${megabytes(packed.bytes)}) on first use and checked its SHA-256.`
}
