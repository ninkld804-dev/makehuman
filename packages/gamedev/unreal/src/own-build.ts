/**
 * WASD Engine's own build of Unreal Engine: the parts of Epic's engine that Blueprint games need to be made, played,
 * and packaged, a game program compiled once for them, the answers to Unreal's questions about Xcode, and WASD Engine's
 * plugin compiled for the build, so that the user installs neither Unreal Engine nor a compiler. WASD Engine downloads
 * it into its data folder once the user picked Unreal Engine and accepted Epic's license; a source checkout may hold
 * one that `wasdengine/unreal/build.sh --install` made. `wasdengine/unreal/BUILD.md` describes its folder and manifest.
 * @module @deepseek-ai/dsh-unreal/src/own-build
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import {
  downloadFile, downloadManifest, isDownloadUrl, isOlderVersion, MOVE_LOCK_WAIT_MS, removeOldDownloads, renameHeld,
  type CheckedRequest, type DownloadHost,
} from '@deepseek-ai/dsh-game-mcp/kit'
import { z } from 'zod'
import { buildFailure, runCommand, type CommandHost } from './command.ts'
import type { UnrealEngine } from './engine.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, listFolder, parseJson, removeUnneeded } from './files.ts'
import type { OwnBuildPlatform, UnrealPlatform } from './platform.ts'

/** The license that the user accepts before WASD Engine downloads its own build: Epic's agreement of December 10, 2026. */
export const EPIC_TERMS = { version: '2026-12-10', url: 'https://www.unrealengine.com/en-US/eula/unreal' } as const

/** The file of WASD Engine's plugin in its compiled folder. */
export const PLUGIN_FILE = 'WasdEngine.uplugin'

/** A build names the folder of WASD Engine's plugin compiled from one source by this and the source's 16 digits. */
const PLUGIN_FOLDER = 'WasdEngine-'

/** The file that describes a build, at the top of its folder. */
const RUNTIME_FILE = 'runtime.json'

/** The version of the build's files that `wasdengine/runtime_archive.py` writes. */
const FORMAT = 1

/** Free space that an installation leaves beyond the build and its downloads, for the logs and shaders that Unreal writes. */
const SPARE_BYTES = 2_000_000_000

/** Archives that unpack at once. */
const UNPACKING = 4

/** Bytes in the gigabyte that messages name sizes in. */
const GIGABYTE = 1e9

const Download = z.object({
  url: z.string().refine(isDownloadUrl, 'must be an https URL'),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
})

/** The manifest of the build's downloads, which `wasdengine/unreal/runtime.py package` writes. */
const Manifest = z.object({
  format: z.literal(FORMAT),
  version: z.string(),
  unreal: z.string(),
  artifacts: z.record(z.string(), z.object({
    build: z.string(),
    files: z.number().int().positive(),
    bytes: z.number().int().positive(),
    parts: z.array(Download).min(1),
    plugin: Download.extend({ source: z.string().regex(/^[0-9a-f]{16}$/u) }),
  })),
})

type Artifact = z.infer<typeof Manifest>['artifacts'][string]
type DownloadEntry = z.infer<typeof Download>

/** The build's `runtime.json`, which `wasdengine/unreal/runtime.py stage` writes. */
const Runtime = z.object({
  format: z.literal(FORMAT),
  version: z.string(),
  unreal: z.string(),
  build: z.string(),
  platform: z.string(),
  arch: z.string(),
  plugins: z.array(z.string()),
  runtimePlugins: z.array(z.string()),
  gamePlugins: z.array(z.string()),
  shaderPlugins: z.array(z.string()),
})

/** Where the build comes from, and what it must be. */
export interface OwnBuildOptions {
  /** Unreal on this computer. */
  readonly platform: UnrealPlatform
  /** How the build runs on this computer. */
  readonly own: OwnBuildPlatform
  /** The build's version, such as `5.9.0-wasd.1`, which names its folder. */
  readonly version: string
  /** The manifest of the build's downloads; empty while none is published. */
  readonly manifestUrl: string
  /** SHA-256 of the manifest in lowercase hex; empty takes any manifest. */
  readonly manifestSha256: string
  /** Absolute folder of the downloaded builds. */
  readonly root: string
  /** Absolute folder of a build that a source checkout holds, used before a download; undefined for none. */
  readonly local: string | undefined
  /** Network, renames, and waits. */
  readonly download: DownloadHost
  /**
   * Unpack an archive.
   * @param archive - absolute archive.
   * @param folder - absolute folder that exists and receives the files.
   * @param signal - cancellation.
   */
  readonly unpack: (archive: string, folder: string, signal: AbortSignal) => Promise<void>
  /**
   * Find the bytes free on a folder's disk.
   * @param folder - absolute folder that exists.
   * @returns the bytes that the user may still write.
   */
  readonly freeBytes: (folder: string) => Promise<number>
}

/** What a look at the build found. */
export type OwnBuildFound =
  /** The build and WASD Engine's plugin for it. */
  | { readonly state: 'installed'; readonly engine: UnrealEngine; readonly plugin: string }
  /** What is missing can be downloaded; `bytes` is the download's size once the manifest was read. */
  | { readonly state: 'downloadable'; readonly bytes?: number }
  /** A source checkout's build lacks the plugin compiled from this source. */
  | { readonly state: 'failed'; readonly message: string }
  /** No build is published. */
  | { readonly state: 'unavailable' }

/** How far an installation is. */
export interface OwnBuildProgress {
  /** What it does. */
  readonly phase: 'downloading' | 'extracting'
  /** Bytes received, while it downloads. */
  readonly receivedBytes?: number
  /** Bytes of all downloads, while it downloads. */
  readonly totalBytes?: number
}

/**
 * Say which engine runs a game: the name that an installed engine reports, and for WASD Engine's own build that it is
 * a fork of Unreal Engine, which Epic's license asks for where a tool tells the version.
 * @param engine - the engine.
 * @param reported - the name and version that the game reported.
 * @returns the name with its version.
 */
export function runEngineName(engine: UnrealEngine, reported: string): string {
  if (engine.own === undefined) return reported
  return `Unreal Engine ${engine.version} in WASD Engine's own build, a fork of Unreal Engine maintained independently of Epic Games`
}

/**
 * The unpacking of a Host process: the system's own `tar`, which reads xz-compressed archives.
 * @param commands - runs the process.
 * @param tar - absolute path of `tar`.
 * @param timeoutMs - deadline of one archive, in milliseconds.
 * @returns the unpack operation of {@link OwnBuildOptions}.
 */
export function systemTar(commands: CommandHost, tar: string, timeoutMs: number): OwnBuildOptions['unpack'] {
  return async (archive, folder, signal) => {
    const result = await runCommand(commands, { argv: [tar, '-xf', archive, '-C', folder], cwd: folder, timeoutMs, signal })
    if (result.exitCode !== 0 || result.timedOut) {
      throw new UnrealError(`Unpacking Unreal Engine failed: ${buildFailure(result)}`, UNREAL_ERROR.unavailable)
    }
  }
}

/**
 * Find the bytes free on a folder's disk.
 * @param folder - absolute folder that exists.
 * @returns the bytes that the user may still write.
 */
export async function freeBytes(folder: string): Promise<number> {
  const { bavail, bsize } = await statfs(folder)
  return bavail * bsize
}

/** Say a size in whole gigabytes, rounded up. */
function gigabytes(bytes: number): number {
  return Math.ceil(bytes / GIGABYTE)
}

/** The file that holds a finished download, named by its content, so a later attempt finds it. */
function downloaded(root: string, file: DownloadEntry): string {
  return join(root, `.part-${file.sha256}`)
}

/**
 * Whether a finished download is there; it was checked against its SHA-256 before it got its name. One that cannot be
 * read downloads again, which replaces it or reports why it cannot.
 */
async function isDownloaded(path: string, bytes: number): Promise<boolean> {
  return await stat(path).then(({ size }) => size === bytes, () => false)
}

/** Unpack archives into one folder, a few at once; a failure stops the others before it is thrown. */
async function unpackAll(unpack: OwnBuildOptions['unpack'], archives: readonly string[], folder: string, signal: AbortSignal): Promise<void> {
  const stop = new AbortController()
  const ended = AbortSignal.any([signal, stop.signal])
  const queue = [...archives]
  const worker = async (): Promise<void> => {
    for (let archive = queue.shift(); archive !== undefined; archive = queue.shift()) {
      try {
        await unpack(archive, folder, ended)
      } catch (error) {
        stop.abort(error)
        throw error
      }
    }
  }
  await Promise.allSettled(Array.from({ length: Math.min(UNPACKING, queue.length) }, worker))
  if (stop.signal.aborted) throw stop.signal.reason
}

/** WASD Engine's own build of Unreal Engine on this computer. */
export class OwnBuildInstaller {
  /** The manifest once read; a failed read leaves it for the next one. */
  private manifest: Promise<z.infer<typeof Manifest>> | undefined
  /** The artifact of this computer, once the manifest was read. */
  private artifact: Artifact | undefined

  /** @param options - where the build comes from, and what it must be. */
  constructor(private readonly options: OwnBuildOptions) {}

  /**
   * Look for the build and for the plugin compiled from a source.
   * @param source - the 16 digits that name the plugin's source.
   * @returns what is there.
   * @throws {UnrealError} `UNREAL_UNAVAILABLE` for a build folder whose `runtime.json` is not a build's of this computer.
   */
  async find(source: string): Promise<OwnBuildFound> {
    const { local, root, version, manifestUrl } = this.options
    const plugin = (folder: string): string => join(folder, `${PLUGIN_FOLDER}${source}`, PLUGIN_FILE)
    if (local !== undefined && await exists(join(local, RUNTIME_FILE), 'file')) {
      const engine = await this.read(local)
      if (await exists(plugin(local), 'file')) return { state: 'installed', engine, plugin: plugin(local) }
      return {
        state: 'failed',
        message: `The Unreal Engine build in ${local} holds no WASD Engine plugin compiled from this source. Run wasdengine/unreal/build.sh --out <folder> --plugin-only --install packages/gamedev/unreal/runtime.`,
      }
    }
    const folder = join(root, version)
    const hasBuild = await exists(join(folder, RUNTIME_FILE), 'file')
    if (hasBuild) {
      const engine = await this.read(folder)
      if (await exists(plugin(folder), 'file')) return { state: 'installed', engine, plugin: plugin(folder) }
    }
    if (manifestUrl === '') return { state: 'unavailable' }
    const { artifact } = this
    if (artifact === undefined) return { state: 'downloadable' }
    return { state: 'downloadable', bytes: (hasBuild ? 0 : artifact.parts.reduce((sum, part) => sum + part.bytes, 0)) + artifact.plugin.bytes }
  }

  /**
   * Read the manifest, so that later looks tell the download's size.
   * @param signal - cancellation.
   * @returns once it was read.
   * @throws the errors of {@link install} about the manifest.
   */
  async readManifest(signal: AbortSignal): Promise<void> {
    await this.load(signal)
  }

  /**
   * Download and install what is missing of the build and of the plugin compiled from a source. Downloads that finished
   * stay for the next attempt after a failure; a successful installation deletes them and older builds.
   * @param source - the 16 digits that name the plugin's source.
   * @param progress - told how the installation goes.
   * @param signal - cancellation.
   * @throws {UnrealError} `UNREAL_UNAVAILABLE` when the manifest is damaged, lists no build for this computer, another
   *   version, or a plugin from another source, when the disk lacks space, and when a download or an archive fails.
   */
  async install(source: string, progress: (progress: OwnBuildProgress) => void, signal: AbortSignal): Promise<void> {
    const { root, version, download, unpack } = this.options
    const artifact = await this.load(signal)
    if (artifact.plugin.source !== source) {
      throw new UnrealError(`The published build of Unreal Engine ${version} holds WASD Engine's plugin of another version of WASD Engine. Update WASD Engine.`, UNREAL_ERROR.unavailable)
    }
    await mkdir(root, { recursive: true })
    const folder = join(root, version)
    const pluginFolder = `${PLUGIN_FOLDER}${source}`
    const hasBuild = await exists(join(folder, RUNTIME_FILE), 'file')
    const parts = hasBuild ? [] : artifact.parts
    const there = await Promise.all([...parts, artifact.plugin].map(async file => await isDownloaded(downloaded(root, file), file.bytes)))
    const missing = [...parts, artifact.plugin].filter((_file, index) => there[index] !== true)
    const total = missing.reduce((sum, file) => sum + file.bytes, 0)
    await this.checkSpace(total + (hasBuild ? 0 : artifact.bytes))
    let done = 0
    progress({ phase: 'downloading', receivedBytes: 0, totalBytes: total })
    for (const file of missing) {
      await this.fetch(file, (bytes) => { progress({ phase: 'downloading', receivedBytes: done + bytes, totalBytes: total }) }, signal)
      done += file.bytes
    }
    progress({ phase: 'extracting' })
    const staging = join(root, `.staging-${randomUUID()}`)
    try {
      await mkdir(join(staging, pluginFolder), { recursive: true })
      await unpack(downloaded(root, artifact.plugin), join(staging, pluginFolder), signal)
      if (!hasBuild) {
        await unpackAll(unpack, parts.map(part => downloaded(root, part)), staging, signal)
        const unpacked = await this.read(staging)
        if (unpacked.own?.release !== version) {
          throw new UnrealError(`The downloaded build of Unreal Engine is version ${unpacked.own?.release}, not ${version}.`, UNREAL_ERROR.unavailable)
        }
      }
      signal.throwIfAborted()
      await withFileLock(folder, async () => {
        if (!hasBuild && !await exists(join(folder, RUNTIME_FILE), 'file')) {
          await removeUnneeded(folder)
          await renameHeld(download, staging, folder, signal)
        } else {
          // The build that was there, or that another Host installed meanwhile, stays; the plugin of this source joins it.
          await removeUnneeded(join(folder, pluginFolder))
          await renameHeld(download, join(staging, pluginFolder), join(folder, pluginFolder), signal)
        }
      }, { signal, waitMs: MOVE_LOCK_WAIT_MS })
    } finally {
      await removeUnneeded(staging)
    }
    for (const { name } of await listFolder(folder)) {
      if (name.startsWith(PLUGIN_FOLDER) && name !== pluginFolder) await removeUnneeded(join(folder, name))
    }
    // A newer build stays, which another copy of the app may use.
    await removeOldDownloads(download, root, name => Promise.resolve(name.startsWith('.part-') || (!name.startsWith('.') && isOlderVersion(name, version))))
  }

  /** Read the manifest once, and the artifact of this computer from it. */
  private async load(signal: AbortSignal): Promise<Artifact> {
    const { manifestUrl, manifestSha256, version, own, download } = this.options
    this.manifest ??= (async () => {
      const value = await downloadManifest(download, {
        what: 'the manifest of Unreal Engine', url: manifestUrl, sha256: manifestSha256, failed: unavailable, damaged: unavailable,
      }, signal)
      const parsed = Manifest.safeParse(value)
      if (!parsed.success) throw unavailable(`The manifest of Unreal Engine at ${manifestUrl} is damaged: ${z.prettifyError(parsed.error)}`)
      return parsed.data
    })()
    try {
      const manifest = await this.manifest
      const artifact = manifest.artifacts[own.key]
      if (manifest.version !== version) throw unavailable(`The manifest of Unreal Engine at ${manifestUrl} lists version ${manifest.version}, not ${version}.`)
      if (artifact === undefined) throw unavailable(`WASD Engine's build of Unreal Engine ${version} is not made for this computer yet.`)
      this.artifact = artifact
      return artifact
    } catch (error) {
      // The next attempt reads the manifest again, such as once the network is back.
      this.manifest = undefined
      throw error
    }
  }

  /** Download one file under the name of its content. */
  private async fetch(file: DownloadEntry, received: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const { root, download } = this.options
    const partial = join(root, `.download-${randomUUID()}`)
    const request: CheckedRequest & { readonly bytes: number } = {
      what: 'Unreal Engine', url: file.url, sha256: file.sha256, bytes: file.bytes, failed: unavailable, damaged: unavailable,
    }
    try {
      await downloadFile(download, request, partial, signal, received)
      await renameHeld(download, partial, downloaded(root, file), signal)
    } finally {
      await removeUnneeded(partial)
    }
  }

  private async checkSpace(needed: number): Promise<void> {
    const { root, freeBytes: free } = this.options
    const have = await free(root)
    if (have >= needed + SPARE_BYTES) return
    throw unavailable(`Installing Unreal Engine needs ${gigabytes(needed + SPARE_BYTES)} GB free on the disk of ${root}, which has ${gigabytes(have)} GB free. `
      + 'Free up space, then try again.')
  }

  /** Read the description of a build's folder. */
  private async read(folder: string): Promise<UnrealEngine> {
    const path = join(folder, RUNTIME_FILE)
    const parsed = Runtime.safeParse(parseJson(await readFile(path, 'utf8')))
    const { platform, own } = this.options
    if (!parsed.success || `${parsed.data.platform}-${parsed.data.arch}` !== own.key) {
      throw unavailable(`${path} does not describe a build of Unreal Engine for this computer. Delete ${folder}, and WASD Engine installs the build again.`)
    }
    const { version, unreal, build, plugins, runtimePlugins, gamePlugins, shaderPlugins } = parsed.data
    const standIn = (name: string): string => join(folder, 'XcodeStandIn', `${name}.app`, 'Contents', 'Developer')
    return {
      platform,
      root: folder,
      version: unreal,
      build,
      own: {
        release: version,
        plugins: new Set(plugins),
        runtimePlugins: new Set(runtimePlugins),
        gamePlugins: new Set(gamePlugins),
        shaderPlugins,
        developerDirs: { Libraries: standIn('Libraries'), Source: standIn('Source') },
      },
    }
  }
}

/** The error of a build that cannot be installed now. */
function unavailable(message: string, options?: ErrorOptions): UnrealError {
  return new UnrealError(message, UNREAL_ERROR.unavailable, options)
}
