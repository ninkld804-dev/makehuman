/**
 * Other engines whose games run in the Game tab beside Godot's, such as Unreal Engine. An engine's plugin registers on
 * `ctx.godot` how it finds its projects, starts its game, and how ready it is. Its game runs as a `GodotRun` whose
 * process speaks the harness protocol (`protocol.ts`), so the Game tab shows, plays, pauses, and stops it as it does a
 * Godot game, and the run limits count it.
 * @module @deepseek-ai/dsh-godot/src/engines
 */
import { resolve } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { EngineOutputLine } from './output.ts'
import { GodotProjectError, resolveGodotProject, type GodotProject } from './project.ts'
import type { GodotRunRequest, GodotRuntimeKind, GodotRuntimeView } from './types.ts'

/** The runtime kinds of the engines beside Godot. */
export type OtherEngineKind = Exclude<GodotRuntimeKind, 'libgodot'>

/** How a run starts another engine's game, in place of the Godot runtime. */
export interface GameEngineLaunch {
  /** The engine. */
  readonly kind: OtherEngineKind
  /** The engine's name in messages, such as `Unreal`. */
  readonly title: string
  /** The tool that starts its game, which messages tell the agent to call. */
  readonly runTool: string
  /** What game code calls to quit, which the message of a game that quit by itself names. */
  readonly quitCall: string
  /** Environment variables of the process, over the Host's; undefined removes one. */
  readonly env: Readonly<Record<string, string | undefined>>
  /**
   * Get the game ready to start, such as building its code; the run is `importing` meanwhile.
   * @param signal - cancellation; it ends every process this started.
   * @returns the messages to log, oldest first.
   * @throws {Error} whose message says why the game cannot start.
   */
  prepare(signal: AbortSignal): Promise<readonly EngineOutputLine[]>
  /**
   * The command that starts the game.
   * @param port - loopback port of the run's server, which the game's harness connects to.
   * @param token - token that the harness presents.
   * @returns the argv.
   */
  argv(port: number, token: string): readonly string[]
  /**
   * Read the process output that the harness did not send as log entries.
   * @param text - output text of one stream.
   * @param stream - the stream.
   * @returns the messages to log.
   */
  parseOutput(text: string, stream: 'stdout' | 'stderr'): readonly EngineOutputLine[]
  /**
   * Quote the part of the process output that says why a start failed or the game crashed, for the run's message.
   * @param text - the collected output of one stream.
   * @param lines - most lines to quote.
   * @returns the lines, or an empty string when the output has none.
   */
  failureOutput(text: string, lines: number): string
}

/** A game that another engine's plugin resolved for a start. */
export interface GameEngineGame {
  /** The project: its folder, its name, and the map it opens by default. */
  readonly project: GodotProject
  /** The map to open instead of the project's own. */
  readonly scene?: string
  /** Size of the picture in pixels. */
  readonly size?: { readonly width: number; readonly height: number }
  /** How the game starts. */
  readonly launch: GameEngineLaunch
  /**
   * Frames per second and the largest width in pixels of the picture that a window gets which cannot show the game's
   * own; the plugin's configured `streamFps` and `streamMaxWidth` without it.
   */
  readonly stream?: { readonly fps: number; readonly maxWidth: number }
  /** Deadline from launch to the harness handshake, in milliseconds. */
  readonly startTimeoutMs: number
  /** Grace between asking the game to quit and terminating it, in milliseconds. */
  readonly stopGraceMs: number
}

/** How ready an engine is, as the Game tab shows it. */
export interface EngineReadiness {
  /**
   * Resolve the current view.
   * @param signal - cancellation.
   * @returns the view.
   */
  view(signal: AbortSignal): Promise<GodotRuntimeView>
  /** @returns the latest view without resolving it again. */
  latest(): GodotRuntimeView
  /**
   * Observe changes of the view.
   * @param listener - called after each change.
   * @returns the unsubscriber.
   */
  watch(listener: () => void): () => void
}

/** An engine whose games run in the Game tab, as its plugin registers it. */
export interface GameEngineProvider extends EngineReadiness {
  /** The engine; its views name it as their `kind` in every state. */
  readonly kind: OtherEngineKind
  /** @returns whether the user builds games with it, so that a folder without a project counts as this engine's. */
  offered(): boolean
  /**
   * Look for this engine's project.
   * @param directory - absolute folder.
   * @param signal - cancellation.
   * @returns whether the folder holds one.
   */
  holdsProject(directory: string, signal: AbortSignal): Promise<boolean>
  /**
   * Resolve the game that a request starts.
   * @param agent - the Session's live Agent.
   * @param request - project, map, picture size, and arguments.
   * @param signal - cancellation.
   * @returns the game.
   * @throws {Error} whose message says why the game cannot start.
   */
  open(agent: Agent, request: GodotRunRequest, signal: AbortSignal): Promise<GameEngineGame>
  /**
   * Install what is missing, or join the running installation.
   * @param signal - ends this wait; the installation continues.
   * @returns the view once the installation settled.
   */
  install(signal: AbortSignal): Promise<GodotRuntimeView>
}

/** The Session whose engine a follow stream reports. */
export interface FollowedSession {
  /**
   * Find the folder the Session works in, without resuming the Session.
   * @param signal - cancellation.
   * @returns the absolute folder, or undefined when the Session cannot be read.
   */
  folder(signal: AbortSignal): Promise<string | undefined>
  /** @returns the runtime of the Session's current or most recent game. */
  running(): GodotRuntimeKind | undefined
  /**
   * Observe changes of the Session's game.
   * @param listener - called after each change.
   * @returns the unsubscriber.
   */
  watch(listener: () => void): () => void
}

/** What the engines tell a follow stream. */
interface Follower {
  /** The readiness of an engine changed. */
  readiness(): void
  /** An engine came or went, or the user builds games with other engines than before. */
  engines(): void
}

/** The registered engines beside Godot, and which engine a folder or a Session belongs to. */
export class GameEngines {
  private readonly providers = new Map<OtherEngineKind, GameEngineProvider>()
  private readonly followers = new Set<Follower>()

  /**
   * @param godot - Godot's own readiness.
   * @param offersGodot - tells whether the user builds games with Godot.
   */
  constructor(private readonly godot: EngineReadiness, private readonly offersGodot: () => boolean) {}

  /**
   * Register an engine.
   * @param provider - the engine.
   * @returns the disposer that withdraws it.
   * @throws {Error} when a provider of the same engine is registered.
   */
  register(provider: GameEngineProvider): () => void {
    if (this.providers.has(provider.kind)) throw new Error(`Godot plugin: the engine ${provider.kind} is already registered.`)
    this.providers.set(provider.kind, provider)
    const unwatch = provider.watch(() => { for (const follower of [...this.followers]) follower.readiness() })
    this.changed()
    return () => {
      unwatch()
      this.providers.delete(provider.kind)
      this.changed()
    }
  }

  /**
   * Find a registered engine.
   * @param kind - the engine.
   * @returns its provider, or undefined for Godot and for an engine that no plugin registered.
   */
  find(kind: GodotRuntimeKind): GameEngineProvider | undefined {
    return kind === 'libgodot' ? undefined : this.providers.get(kind)
  }

  /**
   * Find the other engine whose project a request names. Godot's project comes first in a folder that holds both.
   * @param workingDirectory - absolute folder that the requested one is relative to.
   * @param requested - project folder the request names.
   * @param signal - cancellation.
   * @returns the engine, or undefined when the project is Godot's or there is none.
   */
  async engineOf(workingDirectory: string, requested: string | undefined, signal: AbortSignal): Promise<GameEngineProvider | undefined> {
    if (this.providers.size === 0) return undefined
    const owner = await this.projectOwner(workingDirectory, requested, signal)
    return owner === 'godot' ? undefined : owner
  }

  /** Whose project a request names: Godot's, that of another engine, or, as undefined, no known engine's. */
  private async projectOwner(
    workingDirectory: string, requested: string | undefined, signal: AbortSignal,
  ): Promise<'godot' | GameEngineProvider | undefined> {
    try {
      await resolveGodotProject(workingDirectory, requested, signal)
      return 'godot'
    } catch (error) {
      if (!(error instanceof GodotProjectError)) throw error
    }
    const directory = requested === undefined ? workingDirectory : resolve(workingDirectory, requested)
    for (const provider of this.providers.values()) if (await provider.holdsProject(directory, signal)) return provider
    return undefined
  }

  /** The other engine that the user builds games with instead of Godot. */
  private chosenInstead(): GameEngineProvider | undefined {
    return this.offersGodot() ? undefined : [...this.providers.values()].find(provider => provider.offered())
  }

  /**
   * The readiness that a Session's follow stream reports: the engine's whose game the Session runs or ran, else whose
   * project its folder holds, else, for a folder without a project, the engine's the user builds games with. Its
   * `view` looks at the folder, as a watched one does again after the engines {@link changed}.
   * @param session - the followed Session.
   * @returns the readiness.
   */
  follow(session: FollowedSession): EngineReadiness {
    let found: GameEngineProvider | undefined
    const current = (): EngineReadiness => {
      const running = session.running()
      return (running === undefined ? found : this.find(running)) ?? this.godot
    }
    const view = async (signal: AbortSignal): Promise<GodotRuntimeView> => {
      const folder = this.providers.size === 0 ? undefined : await session.folder(signal)
      const owner = folder === undefined ? undefined : await this.projectOwner(folder, undefined, signal)
      found = owner === 'godot' ? undefined : owner ?? this.chosenInstead()
      return await current().view(signal)
    }
    return {
      view,
      latest: () => current().latest(),
      watch: (listener) => {
        let running = session.running()
        const unwatchSession = session.watch(() => {
          const next = session.running()
          if (next === running) return
          running = next
          listener()
        })
        const unwatchGodot = this.godot.watch(listener)
        const stop = new AbortController()
        const follower: Follower = {
          readiness: listener,
          engines: () => {
            view(stop.signal).then(listener, (error: unknown) => {
              // The stream ended, or the folder cannot be read: the stream keeps the engine that it shows.
              void error
            })
          },
        }
        this.followers.add(follower)
        return () => {
          stop.abort()
          unwatchSession()
          unwatchGodot()
          this.followers.delete(follower)
        }
      },
    }
  }

  /**
   * Make the follow streams look again whose project their folder holds: an engine came or went, or the user's choice of
   * engines changed.
   */
  changed(): void {
    for (const follower of [...this.followers]) follower.engines()
  }
}
