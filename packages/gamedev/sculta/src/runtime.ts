/**
 * The Sculta executable: found at the configured path, or downloaded on first use. The trust anchor is the SHA-256 of
 * each platform's executable that `pin.ts` pins in source: the release manifest supplies only the URL and size of the
 * file, its digest must equal the pinned one, the download is checked against it while it arrives, and the installed
 * file is hashed again before every run. The install is `<dataRoot>/runtime/<version>/<platform>-<arch>/sculta[.exe]`.
 * Processes that install at the same time take a lock file; a download is written to a staging file in the install
 * folder and renamed over the executable, so a running executable is never deleted.
 * @module @deepseek-ai/dsh-sculta/src/runtime
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { downloadFile, downloadManifest, isDownloadUrl, nodeDownloadHost, removeOldDownloads, renameHeld, type DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { ScultaError } from './errors.ts'
import { SCULTA_BINARY_SHA256, SCULTA_UPSTREAM_COMMIT, SCULTA_UPSTREAM_VERSION } from './pin.ts'

/** One build of Sculta in the manifest. */
const Artifact = z.strictObject({
  url: z.string(),
  bytes: z.int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
})

/** Format 1 of the release manifest that `.github/workflows/wasd-sculta-runtime.yml` publishes. */
const Manifest = z.looseObject({
  format: z.literal(1),
  version: z.string().min(1),
  sculta: z.string().min(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  artifacts: z.record(z.string(), Artifact),
})

/** A validated release manifest. */
export type ScultaManifest = z.infer<typeof Manifest>

/** Effects of the runtime install, which tests replace. */
export interface RuntimeHost {
  /** Operating system in Node's names, such as `linux`, `darwin`, or `win32`. */
  readonly platform: NodeJS.Platform
  /** Processor architecture in Node's names, such as `x64` or `arm64`. */
  readonly arch: string
  /** HTTP client, renames, and waits of the downloads. */
  readonly download: DownloadHost
  /** The pinned SHA-256 of each `<platform>-<arch>` executable. */
  readonly pinned: Readonly<Record<string, string | null>>
}

/** The effects in this process. */
export const nodeRuntimeHost: RuntimeHost = {
  platform: process.platform, arch: process.arch, download: nodeDownloadHost, pinned: SCULTA_BINARY_SHA256,
}

/** What the runtime needs from the plugin's configuration. */
export interface RuntimeSettings {
  /** Absolute folder that holds the install. */
  readonly dataRoot: string
  /** Absolute Sculta executable that replaces the managed install and is not checked; empty uses the managed install. */
  readonly binaryPath: string
  /** Runtime version that the manifest must describe. */
  readonly runtimeVersion: string
  /** Release manifest URL: https, or http on this computer. */
  readonly manifestUrl: string
  /** Time limit of one install in milliseconds, whoever starts it. */
  readonly downloadTimeoutMs: number
}

/**
 * Name of an artifact in the manifest and in the pin table.
 * @param host - platform and processor.
 * @returns `<platform>-<arch>`, such as `linux-x64`.
 */
export function artifactKey(host: Pick<RuntimeHost, 'platform' | 'arch'>): string {
  return `${host.platform}-${host.arch}`
}

/**
 * File name of the executable.
 * @param platform - operating system in Node's names.
 * @returns `sculta.exe` on Windows, else `sculta`.
 */
export function executableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'sculta.exe' : 'sculta'
}

/**
 * Whether a URL may serve the manifest or an executable: parsed with `new URL()`, https, or http on this computer.
 * @param url - the URL.
 * @returns true when downloads may use it.
 */
export function isTrustedUrl(url: string): boolean {
  if (!URL.canParse(url)) return false
  const parsed = new URL(url)
  return parsed.protocol === 'https:' || isDownloadUrl(parsed.href)
}

/** Milliseconds between looks at a lock that another process holds. */
const LOCK_POLL_MS = 250

/** Milliseconds after its limit from which a lock file counts as left behind by a process that died. */
const LOCK_STALE_GRACE_MS = 60_000

/**
 * The SHA-256 of a file.
 * @param path - absolute path.
 * @returns lowercase hexadecimal digest, or undefined when the file does not exist.
 */
async function digestOf(path: string): Promise<string | undefined> {
  let bytes: Buffer
  try {
    bytes = await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new ScultaError(`Cannot read the Sculta executable ${path}: ${error instanceof Error ? error.message : String(error)}`, 'SCULTA_DISK_FAILED', { cause: error })
  }
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Wait for a promise, or give up when a signal aborts, without cancelling the promise.
 * @param promise - the shared work.
 * @param signal - the waiting caller's cancellation.
 * @returns what the promise resolves to.
 * @throws the signal's reason when it aborts first.
 */
async function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return await new Promise<T>((resolve, reject) => {
    const abort = (): void => { reject(signal.reason as Error) }
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort) })
  })
}

/** Runs the pinned Sculta executable: finds it, installs it on first use, and checks it before every run. */
export class ScultaRuntime {
  /** The install of this process, once started; calls at the same time wait for it, and a failure is dropped. */
  private ready: Promise<void> | undefined

  /**
   * @param settings - validated plugin configuration.
   * @param host - effects.
   */
  constructor(private readonly settings: RuntimeSettings, private readonly host: RuntimeHost = nodeRuntimeHost) {}

  /** Absolute folder of the managed install of this platform. */
  get installDirectory(): string {
    return join(this.settings.dataRoot, 'runtime', this.settings.runtimeVersion, artifactKey(this.host))
  }

  /**
   * The executable to run: installed first when needed, and hashed against the pin on every call. The hash and the
   * run are two steps, so a process of the same user that replaces the file between them is not caught.
   * @param signal - cancels this caller's wait, not an install that other callers share.
   * @returns the absolute path of the executable.
   * @throws ScultaError for a platform without a pinned build, a manifest that does not match the pins, a failed or
   * damaged download, an installed file that does not match its pin, and a disk failure.
   */
  async executable(signal: AbortSignal): Promise<string> {
    if (this.settings.binaryPath !== '') return this.settings.binaryPath
    const key = artifactKey(this.host)
    const pinned = this.host.pinned[key]
    if (pinned === undefined || pinned === null) {
      throw new ScultaError(`No Sculta build is pinned for ${key} yet; set binaryPath to a Sculta executable built for this computer.`, 'SCULTA_PLATFORM_UNAVAILABLE')
    }
    const file = join(this.installDirectory, executableName(this.host.platform))
    if (await digestOf(file) === undefined) {
      this.ready ??= this.install(pinned, file).finally(() => { this.ready = undefined })
      await waitFor(this.ready, signal)
    }
    const actual = await digestOf(file)
    if (actual !== pinned) {
      throw new ScultaError(`The installed Sculta executable ${file} has SHA-256 ${actual ?? 'none'}, not the pinned ${pinned}; delete the folder ${this.installDirectory} to download it again.`, 'SCULTA_INTEGRITY')
    }
    return file
  }

  /** Install under the lock, with a time limit of its own. */
  private async install(pinned: string, file: string): Promise<void> {
    const signal = AbortSignal.timeout(this.settings.downloadTimeoutMs)
    const lock = join(this.settings.dataRoot, 'runtime', '.install.lock')
    await mkdir(dirname(lock), { recursive: true })
    await this.locked(lock, signal, async () => {
      // Another process may have finished the install while this one waited.
      if (await digestOf(file) === pinned) return
      await this.download(pinned, file, signal)
    })
  }

  /** Run a step while holding the lock file, which `open` creates exclusively. */
  private async locked(lock: string, signal: AbortSignal, step: () => Promise<void>): Promise<void> {
    const staleMs = this.settings.downloadTimeoutMs + LOCK_STALE_GRACE_MS
    for (;;) {
      signal.throwIfAborted()
      try {
        const handle = await open(lock, 'wx')
        await handle.close()
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new ScultaError(`Cannot create the install lock ${lock}: ${error instanceof Error ? error.message : String(error)}`, 'SCULTA_DISK_FAILED', { cause: error })
        }
      }
      const held = await stat(lock).catch((error: unknown) => {
        // The holder finished between the failed create and this look; the next round takes the lock.
        void error
        return undefined
      })
      if (held !== undefined && Date.now() - held.mtimeMs > staleMs) await rm(lock, { force: true })
      else await this.host.download.wait(LOCK_POLL_MS, signal)
    }
    try {
      await step()
    } finally {
      await rm(lock, { force: true })
    }
  }

  private async manifest(signal: AbortSignal): Promise<ScultaManifest> {
    const { manifestUrl } = this.settings
    const raw = await downloadManifest(this.host.download, {
      what: 'the Sculta runtime manifest', url: manifestUrl, sha256: '',
      failed: (message, options) => new ScultaError(message, 'SCULTA_DOWNLOAD_FAILED', options),
      damaged: (message, options) => new ScultaError(message, 'SCULTA_RUNTIME_MANIFEST', options),
    }, signal)
    const parsed = Manifest.safeParse(raw)
    if (!parsed.success) throw new ScultaError(`The Sculta runtime manifest ${manifestUrl} is invalid: ${parsed.error.message}`, 'SCULTA_RUNTIME_MANIFEST')
    return parsed.data
  }

  /** Download the executable into a staging file of the install folder, then rename it over the executable. */
  private async download(pinned: string, file: string, signal: AbortSignal): Promise<void> {
    const { manifestUrl, runtimeVersion } = this.settings
    if (!isTrustedUrl(manifestUrl)) throw new ScultaError(`The Sculta manifest URL ${manifestUrl} is not an https URL.`, 'SCULTA_RUNTIME_MANIFEST')
    const manifest = await this.manifest(signal)
    if (manifest.version !== runtimeVersion) {
      throw new ScultaError(`The Sculta manifest ${manifestUrl} describes version ${manifest.version}, not the configured ${runtimeVersion}.`, 'SCULTA_RUNTIME_MANIFEST')
    }
    if (manifest.commit !== SCULTA_UPSTREAM_COMMIT || manifest.sculta !== SCULTA_UPSTREAM_VERSION) {
      throw new ScultaError(`The Sculta manifest ${manifestUrl} was built from commit ${manifest.commit} (${manifest.sculta}), not the pinned ${SCULTA_UPSTREAM_COMMIT} (${SCULTA_UPSTREAM_VERSION}).`, 'SCULTA_RUNTIME_MANIFEST')
    }
    const key = artifactKey(this.host)
    const artifact = manifest.artifacts[key]
    if (artifact === undefined) {
      throw new ScultaError(`The Sculta runtime ${manifest.version} has no build for ${key}; set binaryPath to a Sculta executable built for this computer.`, 'SCULTA_UNSUPPORTED_PLATFORM')
    }
    if (artifact.sha256 !== pinned) {
      throw new ScultaError(`The Sculta manifest lists SHA-256 ${artifact.sha256} for ${key}, not the pinned ${pinned}; the manifest is not the one this plugin was built for.`, 'SCULTA_RUNTIME_MANIFEST')
    }
    if (!isTrustedUrl(artifact.url)) throw new ScultaError(`The Sculta manifest names the download ${artifact.url}, which is not an https URL.`, 'SCULTA_RUNTIME_MANIFEST')
    const folder = this.installDirectory
    const staging = join(folder, `.download-${randomUUID()}`)
    try {
      await mkdir(folder, { recursive: true })
      // Staging files of an install that died; this process holds the lock, so none is in use.
      for (const name of await readdir(folder)) if (name.startsWith('.download-')) await rm(join(folder, name), { force: true })
      await downloadFile(this.host.download, {
        what: 'the Sculta executable', url: artifact.url, bytes: artifact.bytes, sha256: pinned,
        failed: (message, options) => new ScultaError(message, 'SCULTA_DOWNLOAD_FAILED', options),
        damaged: (message, options) => new ScultaError(message, 'SCULTA_INTEGRITY', options),
      }, staging, signal, () => {})
      await chmod(staging, 0o755)
      await renameHeld(this.host.download, staging, file, signal)
    } catch (error) {
      await rm(staging, { force: true })
      if (error instanceof ScultaError) throw error
      if (signal.aborted) throw new ScultaError(`Installing Sculta took longer than ${this.settings.downloadTimeoutMs} ms.`, 'SCULTA_TIMED_OUT', { cause: error })
      throw new ScultaError(`Cannot install Sculta into ${folder}: ${error instanceof Error ? error.message : String(error)}`, 'SCULTA_DISK_FAILED', { cause: error })
    }
    // Versions that this plugin no longer pins, and never the lock or a staging folder; a failure wastes space only.
    const unneeded = (name: string): Promise<boolean> => Promise.resolve(!name.startsWith('.') && name !== runtimeVersion)
    await removeOldDownloads(this.host.download, join(this.settings.dataRoot, 'runtime'), unneeded).catch((error: unknown) => {
      // An old version that another process runs from stays; the next install looks at it again.
      void error
    })
  }
}
