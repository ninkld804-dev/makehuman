/**
 * How far Unreal Engine is usable on this computer, and what WASD Engine itself installs for it. Where the user installed
 * Unreal Engine from Epic Games and the compilers of the computer's system, Xcode or Visual Studio, WASD Engine compiles
 * its own plugin for that build of the engine into its data folder, so nothing changes in the engine or in the user's
 * projects, and games may have C++ code. Elsewhere, on a computer for which WASD Engine makes its own build of Unreal
 * Engine (`own-build.ts`), WASD Engine downloads that build once the user accepted Epic's license, and games are made
 * with Blueprints alone.
 * @module @deepseek-ai/dsh-unreal/src/installation
 */
import { cp, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { buildToolFailure, runBuildTool } from './build-tools.ts'
import { runCommand, untilAborted, type CommandHost, type CommandResult } from './command.ts'
import { INSTALL_HELP, type DeveloperTools } from './developer-tools.ts'
import { findEngine, type EngineSearch, type UnrealEngine } from './engine.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, listFolder, moveFolder, parseJson, removeUnneeded } from './files.ts'
import { EPIC_TERMS, PLUGIN_FILE, type OwnBuildInstaller, type OwnBuildProgress } from './own-build.ts'
import type { UnrealPlatform } from './platform.ts'

/** An Unreal Engine that is ready to run games and the editor. */
export interface ReadyUnreal {
  /** The engine. */
  readonly engine: UnrealEngine
  /** The `.uplugin` file of WASD Engine's plugin, compiled for this build of the engine. */
  readonly plugin: string
}

/** How far Unreal Engine is usable. */
export type UnrealStatus =
  /** WASD Engine does not run Unreal on this kind of computer. */
  | { readonly state: 'unsupported' }
  /** The user must install the engine or the compilers that it needs. */
  | { readonly state: 'missing'; readonly needs: 'engine' | DeveloperTools['need'] }
  /**
   * The user must accept Epic's license, {@link EPIC_TERMS}, before WASD Engine downloads or uses its own build; `bytes`
   * is the download's size once WASD Engine read the manifest.
   */
  | { readonly state: 'missing'; readonly needs: 'agreement'; readonly bytes?: number }
  /** Epic's launcher installs the engine, or WASD Engine compiles its plugin. */
  | { readonly state: 'installing'; readonly phase: 'external' | 'preparing' }
  /** WASD Engine downloads or unpacks its own build. */
  | { readonly state: 'installing' } & OwnBuildProgress
  /** Both are there, and WASD Engine's plugin is not compiled for this build of the engine yet. */
  | { readonly state: 'uncompiled'; readonly engine: UnrealEngine }
  /** The user accepted Epic's license, and WASD Engine's own build or its plugin is not downloaded yet. */
  | { readonly state: 'downloadable' }
  | { readonly state: 'ready' } & ReadyUnreal
  /** Compiling the plugin failed, or the look at the installation, such as on a full disk. */
  | { readonly state: 'failed'; readonly message: string }

/** What an installation needs from its plugin. */
export interface InstallationOptions {
  /** Unreal on this kind of computer; undefined where WASD Engine does not run it. */
  readonly platform: UnrealPlatform | undefined
  /** Which engine to look for. */
  readonly search: EngineSearch
  /** The folder that holds the compiled plugin. */
  readonly dataRoot: string
  /** Copies the plugin's source out of the app, to a folder whose parent is named by its content. */
  readonly source: () => Promise<string>
  /** Runs the developer tools. */
  readonly commands: CommandHost
  /** Deadline of compiling the plugin, and of a download of Apple's Metal compiler, in milliseconds. */
  readonly buildTimeoutMs: number
  /** Milliseconds between two looks for an engine or compilers that the user installs. */
  readonly checkIntervalMs: number
  /** Whether the user builds games with Unreal, so that WASD Engine watches for the engine. */
  readonly wanted: () => boolean
  /** WASD Engine's own build, where this kind of computer has one; undefined elsewhere. */
  readonly ownBuild: OwnBuildSource | undefined
}

/** What the installation uses of WASD Engine's own build. */
export type OwnBuildSource = Pick<OwnBuildInstaller, 'find' | 'readManifest' | 'install'>

/** Why Unreal cannot run while the plugin compiles. */
const PREPARING = 'WASD Engine is still preparing its plugin for Unreal Engine; try again in a minute.'

/** Why Unreal cannot run during each phase of an installation. */
const INSTALLING = {
  external: 'The Epic Games Launcher is still installing Unreal Engine {version}; try again once it has finished.',
  preparing: PREPARING,
  downloading: 'WASD Engine is still downloading Unreal Engine; try again in a few minutes.',
  extracting: 'WASD Engine is still unpacking Unreal Engine; try again in a minute.',
} as const

/** The file in the data folder that records the user's acceptance of Epic's license. */
const AGREEMENT_FILE = 'agreement.json'

const Agreement = z.object({ version: z.string() })

/** The 16 digits that name the plugin's source: the name of the folder that holds the source's copy. */
function sourceDigits(source: string): string {
  return basename(dirname(source))
}

/** The installation of Unreal Engine as this computer has it. */
export class UnrealInstallation {
  private readonly watchers = new Set<() => void>()
  /** Ends the compilation and the watch for the engine when the plugin stops. */
  private readonly lifetime = new AbortController()
  private status: UnrealStatus = { state: 'missing', needs: 'engine' }
  /** The running compilation, which reports its own status. */
  private building: Promise<void> | undefined
  /** Why the last compilation failed, until the next one: the same source and engine would fail again. */
  private failure: UnrealStatus | undefined
  /** Whether the watch for an engine or compilers runs. */
  private watching = false
  /** The folder of the compilers, once found. */
  private compilers: string | undefined
  /** Whether the user accepted the current version of Epic's license, once read. */
  private agreed: Promise<boolean> | undefined
  /** Whether a look for the size of the own build's download ran. */
  private sized = false

  /** @param options - the computer, the folders, and the limits. */
  constructor(private readonly options: InstallationOptions) {}

  /**
   * The status without a new look.
   * @returns what the last look found.
   */
  latest(): UnrealStatus {
    return this.status
  }

  /**
   * Look at the installation.
   * @returns how far Unreal is usable now.
   */
  async view(): Promise<UnrealStatus> {
    const found = await this.look()
    if (this.building === undefined) this.set(found.state === 'uncompiled' || found.state === 'downloadable' ? this.failure ?? found : found)
    this.watchForUser()
    const { ownBuild } = this.options
    if (found.state === 'missing' && found.needs === 'agreement' && found.bytes === undefined && ownBuild !== undefined) this.sizeDownload(ownBuild)
    return this.status
  }

  /**
   * Compile the plugin, or join the running compilation. An engine or compilers that the user must install first stay
   * `missing`.
   * @param signal - ends this wait; the compilation goes on.
   * @returns the status once the compilation settled.
   */
  async install(signal: AbortSignal): Promise<UnrealStatus> {
    const found = await this.look()
    const { ownBuild } = this.options
    if (this.building === undefined) {
      if (found.state === 'uncompiled') {
        this.building = this.settle(async () => { await this.compile(found.engine) })
        this.set({ state: 'installing', phase: 'preparing' })
      } else if (found.state === 'downloadable' && ownBuild !== undefined) {
        this.building = this.settle(async () => { await this.download(ownBuild) })
        this.set({ state: 'installing', phase: 'downloading' })
      } else this.set(found)
    }
    this.watchForUser()
    await untilAborted(this.building ?? Promise.resolve(), signal)
    return this.status
  }

  /**
   * Record that the user accepted Epic's license, then install as {@link install} does.
   * @param version - the version of the license that the user read.
   * @param signal - ends this wait; the installation goes on.
   * @returns the status once the installation settled.
   * @throws {UnrealError} `UNREAL_ARGUMENT` for another version than {@link EPIC_TERMS}, and `UNREAL_UNAVAILABLE` on a
   *   computer for which WASD Engine makes no build of its own.
   */
  async accept(version: string, signal: AbortSignal): Promise<UnrealStatus> {
    if (this.options.ownBuild === undefined) throw new UnrealError('WASD Engine has no build of Unreal Engine of its own for this computer.', UNREAL_ERROR.unavailable)
    if (version !== EPIC_TERMS.version) {
      throw new UnrealError(`WASD Engine asks to accept the version of Epic's license of ${EPIC_TERMS.version}, not ${version}. Read it again.`, UNREAL_ERROR.argument)
    }
    await writeFileAtomic(join(this.options.dataRoot, AGREEMENT_FILE), `${JSON.stringify({ version, acceptedAt: new Date().toISOString() })}\n`, { mode: 0o644 })
    this.agreed = Promise.resolve(true)
    return await this.install(signal)
  }

  /**
   * The engine and the plugin for a run. A plugin that is not compiled yet is compiled first.
   * @param signal - ends this wait; the compilation goes on.
   * @returns both.
   * @throws {UnrealError} `UNREAL_UNAVAILABLE` whose message says what is missing.
   */
  async require(signal: AbortSignal): Promise<ReadyUnreal> {
    const status = await this.install(signal)
    if (status.state === 'ready') return status
    throw new UnrealError(statusMessage(status, this.options.search.version), UNREAL_ERROR.unavailable)
  }

  /**
   * Observe changes of the status.
   * @param listener - called after each change.
   * @returns the unsubscriber.
   */
  watch(listener: () => void): () => void {
    this.watchers.add(listener)
    return () => { this.watchers.delete(listener) }
  }

  /** End the compilation and the watch for the engine, and tell the watchers of no change that follows. */
  dispose(): void {
    this.watchers.clear()
    this.lifetime.abort(new Error('The Unreal plugin stopped.'))
  }

  private set(status: UnrealStatus): void {
    const before = JSON.stringify(this.status)
    this.status = status
    if (JSON.stringify(status) !== before) for (const watcher of [...this.watchers]) watcher()
  }

  /** Look at the installation; what keeps it from looking, such as a full disk, is a status too. */
  private async look(): Promise<UnrealStatus> {
    try {
      return await this.find()
    } catch (error) {
      return { state: 'failed', message: `WASD Engine could not look for Unreal Engine: ${(error as Error).message}` }
    }
  }

  /**
   * Look for, in turn: the user's engine with the compilers, which also compiles C++ code; WASD Engine's own build,
   * unless the configuration names an engine; and what the user installs.
   */
  private async find(): Promise<UnrealStatus> {
    const { platform, search, ownBuild } = this.options
    if (platform === undefined) return { state: 'unsupported' }
    const found = await findEngine(search, platform)
    if (typeof found === 'object' && await this.hasCompilers(platform.developerTools)) {
      const { engine } = found
      const plugin = join(this.pluginFolder(engine, await this.options.source()), PLUGIN_FILE)
      return await exists(plugin, 'file') ? { state: 'ready', engine, plugin } : { state: 'uncompiled', engine }
    }
    const own = ownBuild === undefined || search.root !== '' ? undefined : await ownBuild.find(sourceDigits(await this.options.source()))
    switch (own?.state) {
      case 'installed': return await this.accepted() ? { state: 'ready', engine: own.engine, plugin: own.plugin } : { state: 'missing', needs: 'agreement' }
      case 'downloadable':
        if (await this.accepted()) return { state: 'downloadable' }
        return { state: 'missing', needs: 'agreement', ...own.bytes === undefined ? {} : { bytes: own.bytes } }
      case 'failed': return { state: 'failed', message: own.message }
      case 'unavailable':
      case undefined:
        break
    }
    if (found === undefined) return { state: 'missing', needs: 'engine' }
    if (found === 'installing') return { state: 'installing', phase: 'external' }
    return { state: 'missing', needs: platform.developerTools.need }
  }

  /**
   * Whether the user accepted the current version of Epic's license. A record that is missing or cannot be read asks
   * the user again, whose acceptance writes it anew.
   */
  private async accepted(): Promise<boolean> {
    this.agreed ??= readFile(join(this.options.dataRoot, AGREEMENT_FILE), 'utf8').then(
      text => Agreement.safeParse(parseJson(text)).data?.version === EPIC_TERMS.version,
      (_unread: unknown) => false,
    )
    return await this.agreed
  }

  /** Read the own build's manifest once, in the background, so that the view tells the download's size. */
  private sizeDownload(ownBuild: OwnBuildSource): void {
    if (this.sized) return
    this.sized = true
    ownBuild.readManifest(this.lifetime.signal).then(async () => { await this.view() }, (_unread: unknown) => {
      // Without the manifest the view tells no size; the download reads it again and reports its failure.
    })
  }

  /** Where the plugin compiled for an engine goes: an update of either compiles it again. */
  private pluginFolder(engine: UnrealEngine, source: string): string {
    return join(this.options.dataRoot, 'plugin', `${engine.build}-${basename(dirname(source))}`)
  }

  /** Whether the compilers are there; the folder found last is asked first, since asking the system takes a program. */
  private async hasCompilers(tools: DeveloperTools): Promise<boolean> {
    if (this.compilers === undefined || !await exists(this.compilers, 'folder')) this.compilers = await tools.find(this.run)
    return this.compilers !== undefined
  }

  private readonly run = async (argv: readonly string[], timeoutMs: number): Promise<CommandResult> =>
    await runCommand(this.options.commands, { argv, cwd: homedir(), timeoutMs, signal: this.lifetime.signal })

  /** Look again and again while the user installs the engine or the compilers, and compile the plugin once both are there. */
  private watchForUser(): void {
    if (this.watching || !this.waitsForUser()) return
    this.watching = true
    const { signal } = this.lifetime
    const watch = async (): Promise<void> => {
      while (this.waitsForUser()) {
        await delay(this.options.checkIntervalMs, undefined, { signal })
        this.set(await this.look())
      }
      this.watching = false
      if (this.options.wanted()) await this.install(signal)
    }
    watch().catch((_stopped: unknown) => {
      // Only the plugin's end rejects the watch; every other failure is a status.
    })
  }

  private waitsForUser(): boolean {
    const { status } = this
    const installs = status.state === 'missing' ? status.needs !== 'agreement' : status.state === 'installing' && status.phase === 'external'
    return installs && this.options.wanted()
  }

  /** Compile the plugin or download the own build, and publish how it went; a failure becomes the status. */
  private async settle(work: () => Promise<void>): Promise<void> {
    this.failure = undefined
    try {
      await work()
    } catch (error) {
      this.failure = { state: 'failed', message: (error as Error).message }
    }
    const status = this.failure ?? await this.look()
    this.building = undefined
    this.set(status)
  }

  /** Download the own build, and publish its progress once per percent. */
  private async download(ownBuild: OwnBuildSource): Promise<void> {
    let shown = ''
    await ownBuild.install(sourceDigits(await this.options.source()), (progress) => {
      const { phase, receivedBytes = 0, totalBytes = 0 } = progress
      const step = `${phase}:${totalBytes === 0 ? 0 : Math.floor(receivedBytes / totalBytes * 100)}`
      if (step === shown) return
      shown = step
      this.set({ state: 'installing', ...progress })
    }, this.lifetime.signal)
  }

  private async compile(engine: UnrealEngine): Promise<void> {
    const { commands, dataRoot, buildTimeoutMs: timeoutMs } = this.options
    const { platform } = engine
    await platform.developerTools.prepare(this.run, timeoutMs)
    const source = await this.options.source()
    const root = join(dataRoot, 'plugin')
    await mkdir(root, { recursive: true })
    const work = await mkdtemp(join(root, '.build-'))
    // The build tool writes beside the source, so it gets a copy of its own.
    await cp(source, join(work, 'source'), { recursive: true })
    const result = await runBuildTool(commands, engine, {
      tool: 'AutomationTool',
      args: [
        'BuildPlugin', `-Plugin=${join(work, 'source', PLUGIN_FILE)}`, `-Package=${join(work, 'out')}`,
        `-HostPlatforms=${platform.name}`, '-NoTargetPlatforms', ...platform.pluginOptions, '-unattended', '-utf8output', '-nop4', '-WaitForUATMutex',
      ],
      cwd: homedir(),
      logs: join(work, 'logs'),
      timeoutMs,
      signal: this.lifetime.signal,
    })
    if (result.timedOut) throw new Error(`Compiling WASD Engine's plugin for Unreal Engine took longer than ${Math.round(timeoutMs / 60_000)} minutes.`)
    if (result.exitCode !== 0) throw new Error(`WASD Engine's plugin for Unreal Engine ${engine.version} did not compile:\n${buildToolFailure(engine, result)}`)
    const folder = this.pluginFolder(engine, source)
    await removeUnneeded(join(work, 'out', 'Intermediate'))
    await removeUnneeded(folder)
    await moveFolder(join(work, 'out'), folder)
    // What is left are the compiler's own files and plugins for earlier engines and sources.
    for (const { name } of await listFolder(root)) {
      if (name !== basename(folder)) await removeUnneeded(join(root, name))
    }
  }
}

/**
 * Say in a sentence why Unreal Engine cannot run now and what the user can do.
 * @param status - a status other than `ready`.
 * @param version - the release WASD Engine uses, `major.minor`.
 * @returns the message.
 */
export function statusMessage(status: Exclude<UnrealStatus, { readonly state: 'ready' }>, version: string): string {
  switch (status.state) {
    case 'unsupported': return 'WASD Engine runs Unreal Engine on Macs with Apple silicon and on Windows PCs with an Intel or AMD processor.'
    case 'installing': return INSTALLING[status.phase].replace('{version}', version)
    case 'uncompiled': return PREPARING
    case 'downloadable': return 'WASD Engine is about to download Unreal Engine; try again in a few minutes.'
    case 'missing':
      switch (status.needs) {
        case 'engine': return `Unreal Engine ${version} is not installed. The user installs it with the Epic Games Launcher from https://www.unrealengine.com/download.`
        case 'agreement':
          return 'Before WASD Engine installs Unreal Engine, the user accepts Epic\'s license for it in Settings › General, under Game engines. '
            + 'Only the user can accept it.'
        default: return INSTALL_HELP[status.needs]
      }
    case 'failed': return status.message
  }
}
