/**
 * WASD Engine's automatic update restart (fork-owned; `wasdengine/FORK.md` lists the fork changes). Upstream installs a
 * downloaded update only once the user confirms Restart to Update. WASD Engine also restarts into it on its own, without
 * a dialog, once nobody has used the app or its tools for a while: while an update is ready, {@link WasdengineIdleRestart}
 * checks every `checkMs` whether
 *
 * - no keyboard or mouse input has reached the computer for `idleMs`, or the screen is locked;
 * - no page of the app plays sound, such as a game on the Play page, a video in a Browser tab, or a reply read aloud;
 * - the shell may restart now: it is not starting, recovering, or quitting, no mandatory update policy blocks, and it
 *   shows no dialog or launch update window;
 * - the Host reports no running agent, queued message, or live job, and no agent has started or finished running for
 *   `idleMs`; and
 * - no entry of the game tools' `game-mcp/activity` waterfall is busy or was busy within `idleMs`: no tool call of an
 *   agent connected through WASD Engine's MCP server, such as Claude Code or Codex, and no download, unpacking, or game
 *   of the game library.
 *
 * Then it installs the update in the `automatic` mode, whose preparation asks no one, gives up at once when a task
 * started since the check, and otherwise stops the Host as a confirmed installation does. Before the app quits to
 * install, {@link writeRestartMarker} records whether the main window was shown, so the next launch restores that state
 * without taking the focus ({@link takeRestartMarker}). A check that finds activity waits for the next one; an
 * installation that fails ends the automatic restarts of its version for this run, so a failure is reported once, and
 * Restart to Update still installs it.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDurationMs } from './duration-env.ts'
import type { DesktopIdleInspection } from './host-process.ts'
import type { DesktopUpdateState } from './ipc.ts'
import type { DesktopUpdateCoordinator } from './update-coordinator.ts'

/** Validated timing of the automatic restart. */
export interface WasdengineIdleRestartConfig {
  /** How long the computer's input, the agents, and the game tools must have been quiet, in milliseconds. */
  readonly idleMs: number
  /** How often a waiting update checks whether the app is idle, in milliseconds. */
  readonly checkMs: number
}

/**
 * Resolve the automatic restart's timing from the Desktop process environment.
 * @param env - Desktop process environment: `WASD_DESKTOP_UPDATE_IDLE_MS` (default ten minutes) and
 *   `WASD_DESKTOP_UPDATE_IDLE_CHECK_MS` (default one minute).
 * @returns Validated durations.
 * @throws when a variable is not an integer from 1000 through 2147483647.
 */
export function resolveWasdengineIdleRestartConfig(env: NodeJS.ProcessEnv): WasdengineIdleRestartConfig {
  return {
    idleMs: resolveDurationMs(env, 'WASD_DESKTOP_UPDATE_IDLE_MS', 600_000),
    checkMs: resolveDurationMs(env, 'WASD_DESKTOP_UPDATE_IDLE_CHECK_MS', 60_000),
  }
}

/**
 * What keeps a ready update from installing now: the shell's own state (`shell`), recent input (`input`), sound
 * (`sound`), a Host that cannot answer (`host`), running tasks (`tasks`), recent agent runs (`agents`), or a game tool's
 * activity, named by its `game-mcp/activity` source (`game:<source>`).
 */
export type WasdengineIdleBlocker = 'shell' | 'input' | 'sound' | 'host' | 'tasks' | 'agents' | `game:${string}`

/** What the automatic restart reads and does in the shell. */
export interface WasdengineIdleRestartOptions {
  /**
   * Reads the coordinator that owns the downloaded update; read at each check, so the shell can build the coordinator
   * after this object, whose `published` its publication callback calls.
   */
  readonly updates: () => Pick<DesktopUpdateCoordinator, 'state' | 'revision' | 'install'>
  /** Validated timing. */
  readonly config: WasdengineIdleRestartConfig
  /** Whether the shell may restart now, apart from the activity checks. */
  readonly allowed: () => boolean
  /** Milliseconds since the computer's last keyboard or mouse input; `Infinity` while the screen is locked. */
  readonly inputIdleMs: () => number
  /** Whether a page of the app plays sound now. */
  readonly audible: () => boolean
  /** Start one Host inspection; undefined while no Host runs, when nothing restarts. */
  readonly inspect: () => Promise<DesktopIdleInspection> | undefined
  /** Receives one line per automatic installation and per failed check. */
  readonly log: (message: string) => void
}

/**
 * Installs a ready update once the app has been idle, as the module describes. The shell passes each published state
 * to {@link published}; a ready update arms the next check, and every other state disarms it.
 */
export class WasdengineIdleRestart {
  private timer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  /** A version whose installation failed in this run; it installs only through Restart to Update. */
  private failedVersion: string | undefined

  /** @param options - The shell's reads and the coordinator. */
  constructor(private readonly options: WasdengineIdleRestartOptions) {}

  /**
   * React to one published state: a ready update whose installation has not failed in this run arms a check after
   * `checkMs`, unless one is armed; a failed installation records its version; every other state disarms the check.
   * @param state - State that the coordinator just published.
   */
  published(state: DesktopUpdateState): void {
    if (this.disposed) return
    if (state.phase === 'ready' && state.version !== undefined && state.version !== this.failedVersion) {
      this.timer ??= setTimeout(() => { void this.check() }, this.options.config.checkMs)
      return
    }
    if (state.phase === 'error' && state.failedOperation === 'install' && state.version !== undefined) this.failedVersion = state.version
    this.clear()
  }

  /**
   * Find what keeps a ready update from installing now. The shell's own reads come first; the Host, which reads the
   * system's processes for the game library, is asked only when they all pass, and they are read again after its answer.
   * @returns the first blocker found, or undefined when the app is idle.
   */
  async blocker(): Promise<WasdengineIdleBlocker | undefined> {
    const local = this.localBlocker()
    if (local !== undefined) return local
    const inspection = this.options.inspect()
    if (inspection === undefined) return 'host'
    let host: DesktopIdleInspection
    try {
      host = await inspection
    } catch (error) {
      this.options.log(`desktop update: the automatic restart waits, because the Host could not report its activity: ${error instanceof Error ? error.message : String(error)}`)
      return 'host'
    }
    const { idleMs } = this.options.config
    if (host.activeTasks) return 'tasks'
    if (host.agentsQuietMs < idleMs) return 'agents'
    const game = host.games.find(entry => entry.busy || (entry.quietMs !== undefined && entry.quietMs < idleMs))
    if (game !== undefined) return `game:${game.source}`
    return this.localBlocker()
  }

  /** Stop checking; an installation already running stays with the coordinator. */
  dispose(): void {
    this.disposed = true
    this.clear()
  }

  private localBlocker(): WasdengineIdleBlocker | undefined {
    if (!this.options.allowed()) return 'shell'
    if (this.options.inputIdleMs() < this.options.config.idleMs) return 'input'
    if (this.options.audible()) return 'sound'
    return undefined
  }

  private clear(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Whether {@link dispose} ran; a method, so a read after an `await` sees a disposal during it. */
  private stopped(): boolean { return this.disposed }

  private async check(): Promise<void> {
    const armed = this.timer
    const release = (): void => { if (this.timer === armed) this.timer = undefined }
    const updates = this.options.updates()
    const { state, revision } = updates
    if (this.disposed || state.phase !== 'ready' || state.version === undefined || state.version === this.failedVersion) {
      release()
      return
    }
    const version = state.version
    let blocker: WasdengineIdleBlocker | undefined
    try {
      blocker = await this.blocker()
    } catch (error) {
      this.options.log(`desktop update: the automatic restart waits, because the app's activity could not be read: ${error instanceof Error ? error.message : String(error)}`)
      blocker = 'shell'
    }
    release()
    if (this.stopped()) return
    // A blocked update waits for the next check; a state published during the check, such as another channel's update,
    // gets the check that the running one kept it from arming.
    if (blocker !== undefined || updates.revision !== revision || updates.state.phase !== 'ready' || updates.state.version !== version) {
      this.published(updates.state)
      return
    }
    this.options.log(`desktop update: installing ${version} automatically, because nothing has used the app for ${String(Math.round(this.options.config.idleMs / 60_000))} minutes`)
    try {
      // A task that started since the check returns the update to ready, which arms the next check; a failure records
      // the version through the published error.
      await updates.install(version, revision, 'automatic')
    } catch (error) {
      this.options.log(`desktop update: the automatic installation did not start: ${error instanceof Error ? error.message : String(error)}`)
      this.published(updates.state)
    }
  }
}

/** File in Electron's userData folder that tells the next launch that an automatic restart started it. */
export const RESTART_MARKER_FILE = 'wasdengine-update-restart.json'

/** How long after an automatic restart its marker counts, in milliseconds; an older marker belongs to a failed install. */
export const RESTART_MARKER_MS = 15 * 60_000

/** What an automatic restart tells the launch that follows it. */
export interface WasdengineRestartMarker {
  /** The version the restart installs. */
  readonly version: string
  /** Whether the main window was shown, neither hidden nor minimized, when the app quit to install. */
  readonly visible: boolean
  /** When the app quit to install, in milliseconds since the epoch. */
  readonly at: number
}

/**
 * Record an automatic restart for the next launch.
 * @param userData - Electron's userData folder.
 * @param marker - The restart.
 */
export function writeRestartMarker(userData: string, marker: WasdengineRestartMarker): void {
  writeFileSync(join(userData, RESTART_MARKER_FILE), `${JSON.stringify(marker)}\n`, { mode: 0o600 })
}

/**
 * Delete the marker of an automatic restart whose installation failed, so a later launch does not read it. A marker
 * that cannot be deleted stays until it expires.
 * @param userData - Electron's userData folder.
 */
export function discardRestartMarker(userData: string): void {
  try {
    rmSync(join(userData, RESTART_MARKER_FILE), { force: true })
  } catch (error) {
    // A marker older than RESTART_MARKER_MS counts as none, so one left behind changes no launch after that.
    console.error('desktop update: could not delete the restart marker', error)
  }
}

/**
 * Read and delete the marker of the automatic restart that started this launch.
 * @param userData - Electron's userData folder.
 * @param currentVersion - The version this launch runs; a marker of another version belongs to an installation that
 *   did not happen, so a launch that the user starts afterwards opens as any launch does.
 * @param now - Milliseconds since the epoch.
 * @returns the marker, or undefined when there is none, it cannot be read, it names another version, or it is older
 *   than {@link RESTART_MARKER_MS} or from the future.
 */
export function takeRestartMarker(userData: string, currentVersion: string, now: number = Date.now()): WasdengineRestartMarker | undefined {
  const path = join(userData, RESTART_MARKER_FILE)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    // A launch that no automatic restart started finds no marker.
    return undefined
  }
  discardRestartMarker(userData)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // A marker cut off by a crash counts as none.
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const marker = value as Record<string, unknown>
  if (typeof marker.version !== 'string' || typeof marker.visible !== 'boolean' || typeof marker.at !== 'number') return undefined
  if (marker.version !== currentVersion) return undefined
  if (!Number.isFinite(marker.at) || marker.at > now || now - marker.at > RESTART_MARKER_MS) return undefined
  return { version: marker.version, visible: marker.visible, at: marker.at }
}
