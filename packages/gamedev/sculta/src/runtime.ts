/**
 * The Sculta executable: found at the configured path, or downloaded on first use from the release manifest of the
 * pinned runtime version, checked against the SHA-256 and size that the manifest declares, and kept under the plugin's
 * data folder as `runtime/<version>/<platform>-<arch>/sculta[.exe]` beside a `runtime.json` that records what was
 * installed. Every use in a process re-reads the installed file once and compares its SHA-256, so a changed or damaged
 * executable fails loud instead of running.
 * @module @deepseek-ai/dsh-sculta/src/runtime
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { downloadFile, downloadManifest, isDownloadUrl, nodeDownloadHost, removeOldDownloads, renameHeld, type DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { ScultaError } from './errors.ts'
import { SCULTA_UPSTREAM_COMMIT } from './pin.ts'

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

/** What an install records beside the executable. */
const InstallRecord = z.strictObject({
  format: z.literal(1),
  version: z.string(),
  commit: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  bytes: z.int().positive(),
})

/** Effects of the runtime install, which tests replace. */
export interface RuntimeHost {
  /** Operating system in Node's names, such as `linux`, `darwin`, or `win32`. */
  readonly platform: NodeJS.Platform
  /** Processor architecture in Node's names, such as `x64` or `arm64`. */
  readonly arch: string
  /** HTTP client, renames, and waits of the downloads. */
  readonly download: DownloadHost
}

/** The effects in this process. */
export const nodeRuntimeHost: RuntimeHost = { platform: process.platform, arch: process.arch, download: nodeDownloadHost }

/** What the runtime needs from the plugin's configuration. */
export interface RuntimeSettings {
  /** Absolute folder that holds the install. */
  readonly dataRoot: string
  /** Absolute Sculta executable that replaces the managed install; empty uses the managed install. */
  readonly binaryPath: string
  /** Runtime version that the manifest must describe. */
  readonly runtimeVersion: string
  /** Release manifest URL. */
  readonly manifestUrl: string
  /** SHA-256 that the manifest's bytes must have; empty accepts any manifest, whose artifacts are still checked. */
  readonly manifestSha256: string
  /** Time limit of one install in milliseconds. */
  readonly downloadTimeoutMs: number
}

/**
 * Name of an artifact in the manifest.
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

/** Runs the pinned Sculta executable: finds it, installs it on first use, and checks it. */
export class ScultaRuntime {
  /** The install of this process, once started; a failure is dropped so the next call tries again. */
  private ready: Promise<string> | undefined
  /** Absolute paths of executables whose SHA-256 this process has compared. */
  private readonly checked = new Set<string>()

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
   * The executable to run, installed first when needed. Calls at the same time share one install.
   * @param signal - cancellation.
   * @returns the absolute path of the executable.
   * @throws ScultaError for an unsupported platform, a manifest that is not the pinned one, a failed or damaged
   * download, and a disk failure.
   */
  async executable(signal: AbortSignal): Promise<string> {
    if (this.settings.binaryPath !== '') return this.settings.binaryPath
    this.ready ??= this.install(signal).catch((error: unknown) => {
      this.ready = undefined
      throw error
    })
    return await this.ready
  }

  /** Read the installed executable's digest once per process and compare it with the install record. */
  private async installed(): Promise<string | undefined> {
    const file = join(this.installDirectory, executableName(this.host.platform))
    let record: z.infer<typeof InstallRecord>
    try {
      record = InstallRecord.parse(JSON.parse(await readFile(join(this.installDirectory, 'runtime.json'), 'utf8')))
    } catch (error) {
      // No record, or one that is not ours: the executable is installed again.
      void error
      return undefined
    }
    if (record.version !== this.settings.runtimeVersion || record.commit !== SCULTA_UPSTREAM_COMMIT) return undefined
    if (this.checked.has(file)) return file
    let bytes: Buffer
    try {
      bytes = await readFile(file)
    } catch (error) {
      // A record without its executable: installed again.
      void error
      return undefined
    }
    if (bytes.length !== record.bytes || createHash('sha256').update(bytes).digest('hex') !== record.sha256) {
      throw new ScultaError(`The installed Sculta executable ${file} does not match the SHA-256 recorded when it was installed; delete the folder ${this.installDirectory} to download it again.`, 'SCULTA_INTEGRITY')
    }
    this.checked.add(file)
    return file
  }

  private async install(signal: AbortSignal): Promise<string> {
    const present = await this.installed()
    if (present !== undefined) return present
    const { manifestUrl, runtimeVersion } = this.settings
    if (!isDownloadUrl(manifestUrl)) throw new ScultaError(`The Sculta manifest URL ${manifestUrl} is not an https URL.`, 'SCULTA_RUNTIME_MANIFEST')
    const manifest = await this.manifest(signal)
    if (manifest.version !== runtimeVersion) {
      throw new ScultaError(`The Sculta manifest ${manifestUrl} describes version ${manifest.version}, not the configured ${runtimeVersion}.`, 'SCULTA_RUNTIME_MANIFEST')
    }
    if (manifest.commit !== SCULTA_UPSTREAM_COMMIT) {
      throw new ScultaError(`The Sculta manifest ${manifestUrl} was built from commit ${manifest.commit}, not the pinned ${SCULTA_UPSTREAM_COMMIT}.`, 'SCULTA_RUNTIME_MANIFEST')
    }
    const key = artifactKey(this.host)
    const artifact = manifest.artifacts[key]
    if (artifact === undefined) {
      throw new ScultaError(`The Sculta runtime ${manifest.version} has no build for ${key}; set binaryPath to a Sculta executable built for this computer.`, 'SCULTA_UNSUPPORTED_PLATFORM')
    }
    if (!isDownloadUrl(artifact.url)) throw new ScultaError(`The Sculta manifest names the download ${artifact.url}, which is not an https URL.`, 'SCULTA_RUNTIME_MANIFEST')
    await this.write(artifact, manifest, signal)
    const installed = await this.installed()
    if (installed === undefined) throw new ScultaError(`The Sculta install in ${this.installDirectory} is missing after it finished.`, 'SCULTA_DISK_FAILED')
    return installed
  }

  private async manifest(signal: AbortSignal): Promise<ScultaManifest> {
    const { manifestUrl, manifestSha256 } = this.settings
    const raw = await downloadManifest(this.host.download, {
      what: 'the Sculta runtime manifest', url: manifestUrl, sha256: manifestSha256,
      failed: (message, options) => new ScultaError(message, 'SCULTA_DOWNLOAD_FAILED', options),
      damaged: (message, options) => new ScultaError(message, 'SCULTA_RUNTIME_MANIFEST', options),
    }, signal)
    const parsed = Manifest.safeParse(raw)
    if (!parsed.success) throw new ScultaError(`The Sculta runtime manifest ${manifestUrl} is invalid: ${parsed.error.message}`, 'SCULTA_RUNTIME_MANIFEST')
    return parsed.data
  }

  /** Download the executable next to its place, then move it and its record in. */
  private async write(artifact: z.infer<typeof Artifact>, manifest: ScultaManifest, signal: AbortSignal): Promise<void> {
    const { dataRoot, runtimeVersion } = this.settings
    const versions = join(dataRoot, 'runtime')
    const staging = join(versions, `.download-${randomUUID()}`)
    const name = executableName(this.host.platform)
    const target = this.installDirectory
    try {
      await mkdir(staging, { recursive: true })
      const file = join(staging, name)
      await downloadFile(this.host.download, {
        what: 'the Sculta executable', url: artifact.url, bytes: artifact.bytes, sha256: artifact.sha256,
        failed: (message, options) => new ScultaError(message, 'SCULTA_DOWNLOAD_FAILED', options),
        damaged: (message, options) => new ScultaError(message, 'SCULTA_INTEGRITY', options),
      }, file, signal, () => {})
      await chmod(file, 0o755)
      const record: z.infer<typeof InstallRecord> = {
        format: 1, version: runtimeVersion, commit: manifest.commit, sha256: artifact.sha256, bytes: artifact.bytes,
      }
      await writeFile(join(staging, 'runtime.json'), `${JSON.stringify(record, null, 2)}\n`)
      await mkdir(join(versions, runtimeVersion), { recursive: true })
      await rm(target, { recursive: true, force: true })
      await renameHeld(this.host.download, staging, target, signal)
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      if (error instanceof ScultaError) throw error
      if (signal.aborted) throw signal.reason
      throw new ScultaError(`Cannot install Sculta into ${target}: ${error instanceof Error ? error.message : String(error)}`, 'SCULTA_DISK_FAILED', { cause: error })
    }
    // Versions that this plugin no longer pins; a failure here wastes space and breaks nothing.
    const unneeded = (name: string): Promise<boolean> => Promise.resolve(name !== runtimeVersion)
    await removeOldDownloads(this.host.download, versions, unneeded).catch((error: unknown) => { void error })
  }
}
