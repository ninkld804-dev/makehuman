/**
 * Download of the bpy runtime on first use. The Windows Desktop app ships no Blender: on the first tool call the server
 * reads the runtime release's manifest, which `runtimeManifestSha256` pins, downloads the archive of this platform
 * into `<dataRoot>/downloads/`, checks its size and SHA-256 while it arrives, and moves it into place, where
 * `unpackPackedRuntime` unpacks it like the archive that an earlier app shipped. A download runs once per server, in
 * the background of the call that started it: a call that is cancelled or times out leaves it running, and the next call
 * joins it.
 * @module @deepseek-ai/dsh-blender/src/runtime-download
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { untilTurn } from '@deepseek-ai/dsh-app-mcp'
import type { PackedRuntime } from '@deepseek-ai/dsh-app-mcp'
import { downloadFile, downloadManifest, isDownloadUrl, nodeDownloadHost, renameHeld } from '@deepseek-ai/dsh-game-mcp/kit'
import type { DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { z } from 'zod'
import type { BlenderServerOptions } from './types.ts'

/** The pinned runtime release: its version, which `apps/desktop/scripts/wasdengine-blender.ts` keeps equal to the app's pin. */
export const DEFAULT_RUNTIME_VERSION = '5.3.1-wasd.1'

/** The manifest of {@link DEFAULT_RUNTIME_VERSION}'s release. */
export const DEFAULT_RUNTIME_MANIFEST_URL = `https://github.com/WASDEngine/WASD-Engine/releases/download/blender-${DEFAULT_RUNTIME_VERSION}/manifest.json`

/** SHA-256 of the default manifest's bytes, which pins the manifest and through it every archive that it lists. */
export const DEFAULT_RUNTIME_MANIFEST_SHA256 = '217e91216fe01908fda4f6b359b7a3f5c48ce73b412f6e60cb1b300137bc37b7'

/**
 * The `<platform>-<arch>` runtimes that a server downloads, with the `/`-separated path of the Python program in each.
 * The macOS app ships its runtime as files, and other platforms install bpy with uv.
 */
export const DOWNLOADED_RUNTIMES: ReadonlyMap<string, string> = new Map([['win32-x64', 'python/python.exe']])

/** Name of the folder under `dataRoot` that holds archives while they download and until they are unpacked. */
export const DOWNLOADS_FOLDER = 'downloads'

/** Age after which a `.partial-` file that no live download owns is deleted: a server that was killed left it. */
const STALE_PARTIAL_MS = 24 * 60 * 60 * 1000

/** Why the runtime could not be downloaded; the setup error that the server reports carries these codes. */
export type RuntimeDownloadCode = 'BLENDER_DOWNLOAD_FAILED' | 'BLENDER_DOWNLOAD_INVALID'

/** A failed download, in the plugin's setup error class by `environment.ts`. */
export class RuntimeDownloadError extends Error {
  override readonly name = 'RuntimeDownloadError'

  /**
   * @param code - `BLENDER_DOWNLOAD_FAILED` when the network or the server failed the download, which a later call may
   *   see succeed; `BLENDER_DOWNLOAD_INVALID` when what arrived is not the pinned runtime.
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

/** The options that select the download. */
export type RuntimeDownloadOptions = Pick<BlenderServerOptions,
  'dataRoot' | 'bpyVersion' | 'runtimeDownload' | 'runtimeVersion' | 'runtimeManifestUrl' | 'runtimeManifestSha256'>

/** Progress of the running download, for a message that says how far it is. */
export interface RuntimeDownloadProgress {
  /** Bytes of the archive that arrived. */
  readonly received: number
  /** Bytes that its manifest declares. */
  readonly bytes: number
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

/**
 * Downloads the bpy runtime of this platform once, however many calls ask for it.
 */
export class BpyRuntimeDownloader {
  private running: Promise<PackedRuntime<DownloadedRecord>> | undefined
  private progressNow: RuntimeDownloadProgress | undefined
  private readonly lifetime = new AbortController()

  /**
   * @param options - the plugin options that select the manifest and the data folder.
   * @param host - HTTP client, renames, and waits; tests replace it.
   */
  constructor(private readonly options: RuntimeDownloadOptions, private readonly host: DownloadHost = nodeDownloadHost) {}

  /**
   * Whether this platform downloads its runtime: the option is on, and the release has a build for the platform that
   * the app does not ship.
   * @param platform - Node's platform name.
   * @param arch - Node's architecture name.
   * @returns true when {@link fetch} downloads.
   */
  wanted(platform: string, arch: string): boolean {
    return this.options.runtimeDownload && this.options.bpyVersion !== '' && DOWNLOADED_RUNTIMES.has(`${platform}-${arch}`)
  }

  /**
   * How far the running download is.
   * @returns the progress, or undefined while none runs.
   */
  progress(): RuntimeDownloadProgress | undefined {
    return this.progressNow
  }

  /**
   * Stop the running download and delete what arrived of it; later calls fail.
   */
  close(): void {
    this.lifetime.abort(new Error('The Blender plugin stopped.'))
  }

  /**
   * Download the runtime, or join the download that runs, and wait for it as long as `signal` allows.
   * @param platform - Node's platform name.
   * @param arch - Node's architecture name.
   * @param signal - stops this caller's wait; the download itself runs on.
   * @returns the archive in `<dataRoot>/downloads/`, checked against its manifest, with the fields its `runtime.json` must have.
   * @throws RuntimeDownloadError when the manifest or the archive cannot be fetched, or is not what the pin names.
   */
  async fetch(platform: string, arch: string, signal: AbortSignal): Promise<PackedRuntime<DownloadedRecord>> {
    this.running ??= this.run(platform, arch).finally(() => {
      this.running = undefined
      this.progressNow = undefined
    })
    const running = this.running
    const settled = running.then(() => undefined, () => undefined)
    await untilTurn(settled, signal)
    return await running
  }

  private async run(platform: string, arch: string): Promise<PackedRuntime<DownloadedRecord>> {
    const { options } = this
    const signal = this.lifetime.signal
    const key = `${platform}-${arch}`
    const executable = DOWNLOADED_RUNTIMES.get(key)
    if (executable === undefined) throw new RuntimeDownloadError('BLENDER_DOWNLOAD_INVALID', `The Blender runtime is not downloaded for ${key}.`)
    const failed = (message: string, errorOptions?: ErrorOptions): Error =>
      new RuntimeDownloadError('BLENDER_DOWNLOAD_FAILED', `${message} ${OFFLINE_ADVICE}`, errorOptions)
    const damaged = (message: string, errorOptions?: ErrorOptions): Error =>
      new RuntimeDownloadError('BLENDER_DOWNLOAD_INVALID', `${message} Nothing was installed; call the tool again to download it afresh.`, errorOptions)
    if (!isDownloadUrl(options.runtimeManifestUrl)) {
      throw damaged(`The Blender plugin setting runtimeManifestUrl (${options.runtimeManifestUrl}) is not an https URL.`)
    }
    const raw = await downloadManifest(this.host, {
      what: 'the Blender runtime manifest', url: options.runtimeManifestUrl, sha256: options.runtimeManifestSha256, failed, damaged,
    }, signal)
    const parsed = Manifest.safeParse(raw)
    if (!parsed.success) throw damaged(`The Blender runtime manifest ${options.runtimeManifestUrl} is not a format 1 runtime manifest.`)
    const manifest = parsed.data
    if (manifest.version !== options.runtimeVersion || manifest.bpy !== options.bpyVersion) {
      throw damaged(`The Blender runtime manifest ${options.runtimeManifestUrl} lists runtime ${manifest.version} with bpy ${manifest.bpy}, not the ${options.runtimeVersion} with bpy ${options.bpyVersion} that the plugin settings name.`)
    }
    const artifact = manifest.artifacts[key]
    if (artifact === undefined) throw damaged(`The Blender runtime ${manifest.version} has no ${key} build.`)
    if (!isDownloadUrl(artifact.url)) throw damaged(`The Blender runtime manifest lists ${artifact.url}, which is not an https URL.`)
    const directory = path.join(options.dataRoot, DOWNLOADS_FOLDER)
    await mkdir(directory, { recursive: true })
    await this.removeStalePartials(directory)
    const archive = path.join(directory, `blender-${manifest.version}-${key}.tar.gz`)
    const packed: PackedRuntime<DownloadedRecord> = {
      directory, archive, bytes: artifact.bytes, sha256: artifact.sha256,
      record: { format: 1, version: manifest.version, bpy: manifest.bpy, platform, arch, executable },
    }
    // An archive that an earlier call downloaded and checked, but could not unpack, needs no second download.
    if (await this.holds(archive, artifact)) return packed
    const partial = `${archive}.partial-${randomUUID().slice(0, 8)}`
    try {
      this.progressNow = { received: 0, bytes: artifact.bytes }
      await downloadFile(this.host, {
        what: `the Blender runtime (${megabytes(artifact.bytes)})`, url: artifact.url, sha256: artifact.sha256, bytes: artifact.bytes, failed, damaged,
      }, partial, signal, received => { this.progressNow = { received, bytes: artifact.bytes } })
      await rm(archive, { force: true })
      await renameHeld(this.host, partial, archive, signal)
    } finally {
      await rm(partial, { force: true })
    }
    return packed
  }

  /** Whether a file is the archive that a manifest entry describes. */
  private async holds(file: string, artifact: { readonly bytes: number; readonly sha256: string }): Promise<boolean> {
    try {
      return (await stat(file)).size === artifact.bytes && await fileDigest(file) === artifact.sha256
    } catch (error) {
      // A missing or unreadable file is not the archive, so it downloads again.
      void error
      return false
    }
  }

  /** Delete `.partial-` files that a killed server left, as far as they can be. */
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
