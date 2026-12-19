/**
 * The game engines that the user builds games with. The app ships none: the user picks Godot, Unreal Engine, or both in
 * the Desktop introduction and later in Settings, and each chosen engine installs then. Engine plugins register through
 * {@link GameEngines.provide} how their engine is installed, and ask {@link GameEngines.offers} whether agents get its
 * tools. The choice is the `engines` setting of this plugin's profile entry. A chosen engine that is missing installs
 * at once, and again at each start of the Host until it is there.
 * @module @deepseek-ai/dsh-game-engines
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
// Type-only: the Loader's `loader/volatile-update` event and `fiber.entry`, and `ctx.settings`.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-settings'
import { stateChanges } from '@deepseek-ai/dsh-game-mcp/kit'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { GameEngineId, GameEnginesView, GameEngineView } from './types.ts'

export type * from './types.ts'

/** A saved choice: one engine, or `both`. */
export type GameEngineChoice = GameEngineId | 'both'

/** Plugin configuration. */
export interface Config {
  /**
   * The engines the user builds games with, which the window writes while the app runs; absent or null before the user
   * chose. Before a choice agents get the Godot tools, as in a Host whose user never sees the introduction, and nothing
   * installs by itself.
   */
  engines: Volatile<GameEngineChoice | null | undefined>
}

/** The configuration as a profile writes it, before the Loader turns `engines` into a reference. */
type ConfigInput = { engines?: GameEngineChoice | null }

/** How an engine plugin installs its engine. */
export interface GameEngineProvider {
  /** The engine. */
  readonly id: GameEngineId
  /**
   * Look at the engine's installation. A rejection shows the engine as `failed` with the error's message.
   * @param signal - cancellation.
   * @returns how far the engine is usable now.
   */
  view(signal: AbortSignal): Promise<GameEngineView>
  /**
   * Install what WASD Engine installs by itself, or join the installation already running. An engine that its own
   * installer must install first stays `missing`.
   * @param signal - ends this wait; the installation continues.
   * @returns the view once the installation settled; a failed one is `failed`, not a rejection.
   */
  install(signal: AbortSignal): Promise<GameEngineView>
  /**
   * Observe changes of the view.
   * @param listener - called after each change.
   * @returns the unsubscriber.
   */
  watch(listener: () => void): () => void
  /**
   * Record that the user accepted the license of {@link GameEngineView.terms}, then install as `install` does. Absent
   * for an engine without such a license.
   * @param version - the version of the license that the user read.
   * @param signal - ends this wait; the installation continues.
   * @returns the view once the installation settled.
   * @throws {Error} for another version than the view's, such as after the license changed.
   */
  accept?(version: string, signal: AbortSignal): Promise<GameEngineView>
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The user's choice of game engines changed.
     * @mode emit
     */
    'game-engines/changed'(): void
  }
  interface Context {
    /** The game engines the user builds games with, and their installation. */
    gameEngines: GameEngines
  }
}

/** Every engine, in display order. */
const ENGINE_IDS: readonly GameEngineId[] = ['godot', 'unreal']

/** The configuration field that holds the choice. */
const ENGINES_FIELD = 'engines'

/** The saved form of a choice, or undefined for a choice of no engine. */
function saved(engines: ReadonlySet<GameEngineId>): GameEngineChoice | undefined {
  if (engines.has('godot')) return engines.has('unreal') ? 'both' : 'godot'
  return engines.has('unreal') ? 'unreal' : undefined
}

/** Look at one engine; a provider that fails to tell shows as a failed installation, so the window still has the others. */
async function look(provider: GameEngineProvider, signal: AbortSignal): Promise<GameEngineView> {
  try {
    return await provider.view(signal)
  } catch (error) {
    signal.throwIfAborted()
    return { id: provider.id, state: 'failed', message: (error as Error).message }
  }
}

/** Host owner of the choice of game engines and of their installation. */
export default class GameEngines extends TypertRemoteService {
  static inject = ['typert']
  static Config: z<ConfigInput, Config> = z.object({
    engines: z.union(['godot', 'unreal', 'both', z.const(null)]).volatile(),
  })

  private readonly providers = new Map<GameEngineId, GameEngineProvider>()
  private readonly watchers = new Set<() => void>()
  /** Ends follow streams and waits for installations when the plugin stops. */
  private readonly lifetime = new AbortController()
  /** Profile entry id whose `engines` a choice writes; undefined when the plugin runs without the Loader. */
  private readonly entryId: string | undefined

  /**
   * @param ctx - plugin context.
   * @param config - validated configuration.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'gameEngines', { namespace: 'gameEngines' })
    this.entryId = ctx.fiber.entry?.options.id
    ctx.effect(() => () => { this.lifetime.abort(new Error('The game engines plugin stopped.')) }, 'game-engines: lifetime')
    ctx.on('loader/volatile-update', (paths) => {
      if (!paths.some(path => path[0] === ENGINES_FIELD)) return
      this.changed()
      ctx.emit('game-engines/changed')
      for (const provider of this.providers.values()) this.installChosen(provider)
    })
  }

  /**
   * Register how an engine installs. A chosen engine that is missing starts to install at once.
   * @param provider - the engine's installation.
   * @returns the disposer that withdraws it.
   * @throws {Error} when a provider of the same engine is registered.
   */
  provide(provider: GameEngineProvider): () => void {
    if (this.providers.has(provider.id)) throw new Error(`Game engines plugin: ${provider.id} already has a provider.`)
    this.providers.set(provider.id, provider)
    const unwatch = provider.watch(() => { this.changed() })
    this.changed()
    this.installChosen(provider)
    return () => {
      unwatch()
      this.providers.delete(provider.id)
      this.changed()
    }
  }

  /**
   * The engines the user chose.
   * @returns them in display order, or undefined before a choice.
   */
  chosen(): readonly GameEngineId[] | undefined {
    const choice = this.config.engines.get()
    if (choice === null || choice === undefined) return undefined
    return choice === 'both' ? ENGINE_IDS : [choice]
  }

  /**
   * Whether agents get the engine's tools: the user chose it, or chose nothing yet and the engine is Godot.
   * @param id - the engine.
   * @returns whether its plugin offers its tools.
   */
  offers(id: GameEngineId): boolean {
    return this.chosen()?.includes(id) ?? id === 'godot'
  }

  /**
   * Follow the choice and the engines for the window.
   * @param signal - stream cancellation.
   * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
   */
  @Remote({ mode: 'stream' })
  async* follow(signal: AbortSignal): AsyncIterable<GameEnginesView> {
    const ended = AbortSignal.any([signal, this.lifetime.signal])
    for await (const _change of stateChanges(this.watchers, ended)) yield await this.view(ended)
  }

  /**
   * Save the engines the user builds games with. Each one that is missing installs at once, and agents get the tools
   * of exactly these engines from their next step on.
   * @param engines - at least one engine.
   * @returns once the choice is saved.
   * @throws {RemoteError} `gateway/bad-request` for no engine, and `game-engines/settings-unavailable` when the Host
   *   runs no Settings service or the plugin has no profile entry.
   */
  @Remote
  async choose(engines: GameEngineId[]): Promise<void> {
    const choice = saved(new Set(engines))
    if (choice === undefined) throw new RemoteError('gateway/bad-request', 'Choose at least one game engine.', {})
    const settings = this.ctx.get('settings')
    if (settings === undefined || this.entryId === undefined) {
      throw new RemoteError('game-engines/settings-unavailable', 'The choice of game engines needs the Settings service and a profile entry.', {})
    }
    await settings.mutate(this.entryId, [{ op: 'set', path: [ENGINES_FIELD], value: choice }])
  }

  /**
   * Install an engine, or join its running installation, such as again after one failed.
   * @param id - the engine.
   * @param signal - ends this wait; the installation continues.
   * @returns the engine once the installation settled.
   * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides.
   */
  @Remote
  async installEngine(id: GameEngineId, signal: AbortSignal): Promise<GameEngineView> {
    const provider = this.providers.get(id)
    if (provider === undefined) throw new RemoteError('gateway/bad-request', `No plugin provides the game engine ${id}.`, {})
    return await provider.install(signal)
  }

  /**
   * Record that the user accepted the license of an engine that WASD Engine installs itself, and install the engine.
   * @param id - the engine.
   * @param version - the version of the license that the user read, from the engine's view.
   * @param signal - ends this wait; the installation continues.
   * @returns the engine once the installation settled.
   * @throws {RemoteError} `gateway/bad-request` for an engine that no plugin provides, one without a license to
   *   accept, and another version than the engine's current license.
   */
  @Remote
  async acceptTerms(id: GameEngineId, version: string, signal: AbortSignal): Promise<GameEngineView> {
    const provider = this.providers.get(id)
    if (provider?.accept === undefined) throw new RemoteError('gateway/bad-request', `The game engine ${id} has no license to accept.`, {})
    try {
      return await provider.accept(version, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw new RemoteError('gateway/bad-request', (error as Error).message, {})
    }
  }

  private async view(signal: AbortSignal): Promise<GameEnginesView> {
    const providers = ENGINE_IDS.flatMap(id => this.providers.get(id) ?? [])
    return { chosen: this.chosen() ?? null, engines: await Promise.all(providers.map(async provider => await look(provider, signal))) }
  }

  private changed(): void {
    for (const watcher of [...this.watchers]) watcher()
  }

  /** Install an engine that the user chose and that is not there; its view reports how the installation goes. */
  private installChosen(provider: GameEngineProvider): void {
    if (this.chosen()?.includes(provider.id) !== true) return
    const { signal } = this.lifetime
    provider.view(signal).then(async ({ state }) => {
      if (state === 'missing' || state === 'failed') await provider.install(signal)
    }).catch((error: unknown) => {
      if (signal.aborted) return
      this.ctx.logger.warn(`game-engines: installing ${provider.id} failed: ${(error as Error).message}`)
    })
  }
}
