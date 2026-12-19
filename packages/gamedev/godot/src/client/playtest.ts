/**
 * Playtest of a game project from the projects view, which replaces the conversation while the user builds games with
 * another agent: the window shows the project's Session, the Session's Game tab opens, and the game starts unless one
 * runs, as when the user presses Play in the tab.
 */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { GameFailure } from './actions.ts'
import { ACTIVE_PHASES, type GameSnapshot } from './source.ts'

/** How long Playtest waits for the right column to show the project's Session and for the game's state, in milliseconds. */
export const PLAYTEST_WAIT_MS = 5000

/** Interval between Playtest's checks of the right column and the game's state, in milliseconds. */
export const PLAYTEST_POLL_MS = 50

/** The window operations Playtest uses. */
export interface PlaytestServices {
  /**
   * Show the project's Session: the one a new conversation in the project would use, such as the blank Session of the
   * agent that works in it.
   * @param workspaceId - the project.
   * @returns the Session the window shows.
   * @throws when the window cannot resolve the Session, such as when the Host refuses to create one.
   */
  readonly showProject: (workspaceId: WorkspaceId) => Promise<SessionId>
  /** @returns the Session whose right column the window shows, if any. */
  readonly onScreen: () => SessionId | undefined
  /**
   * Open the Game tab of a Session, or reveal it when open; the right column takes it once it adopted the Session's
   * layout, in the commit that shows the Session.
   * @param sessionId - the Session.
   * @returns whether the Session has the Game tab.
   */
  readonly showTab: (sessionId: SessionId) => boolean
  /**
   * The game state of a Session the window retains.
   * @param sessionId - the Session.
   * @returns its state, or undefined when the window does not retain the Session.
   */
  readonly game: (sessionId: SessionId) => HostObservable<GameSnapshot> | undefined
  /**
   * Start the Session's game with the project's main scene.
   * @param sessionId - the Session.
   * @returns the failure to show, or undefined once the game starts.
   */
  readonly play: (sessionId: SessionId) => Promise<GameFailure | undefined>
  /** @returns milliseconds since the epoch. */
  readonly now: () => number
  /**
   * Wait between checks.
   * @param ms - how long.
   * @returns once the time passed.
   */
  readonly pause: (ms: number) => Promise<void>
}

/**
 * Wait until a check passes, the time runs out, or the wait is abandoned.
 * @param services - the clock and the pause.
 * @param deadline - when to stop, in milliseconds since the epoch.
 * @param passed - the check.
 * @param abandoned - whether to stop before the time runs out.
 * @returns whether the check passed.
 */
async function waitUntil(services: PlaytestServices, deadline: number, passed: () => boolean, abandoned: () => boolean): Promise<boolean> {
  for (;;) {
    if (passed()) return true
    if (services.now() >= deadline || abandoned()) return false
    await services.pause(PLAYTEST_POLL_MS)
  }
}

/**
 * Playtest a project: show its Session with the Game tab, then start the game once its state arrives, unless a game
 * runs or starts, Godot is not ready, or the user moved to another Session meanwhile; the Game tab then shows that state
 * with its own Play button.
 * @param services - the window operations.
 * @param workspaceId - the project.
 * @returns the failure of the start to show, or undefined.
 * @throws when the window cannot show the project's Session, such as when the Host refuses to create one.
 */
export async function playtest(services: PlaytestServices, workspaceId: WorkspaceId): Promise<GameFailure | undefined> {
  const sessionId = await services.showProject(workspaceId)
  const deadline = services.now() + PLAYTEST_WAIT_MS
  // The window may name the Session on screen only once the navigation's stores notify, so only the time ends this wait.
  const shown = (): boolean => services.onScreen() === sessionId && services.showTab(sessionId)
  if (!await waitUntil(services, deadline, shown, () => false)) return undefined
  const game = services.game(sessionId)
  if (game === undefined) return undefined
  // Following the game keeps its stream open until its first state arrives, whether or not the tab drew yet.
  const unsubscribe = game.subscribe(() => {})
  try {
    const left = (): boolean => services.onScreen() !== sessionId
    if (!await waitUntil(services, deadline, () => game.getSnapshot().state !== null, left)) return undefined
  } finally {
    unsubscribe()
  }
  const state = game.getSnapshot().state
  if (state === null || state.runtime.state !== 'ready' || (state.run !== null && ACTIVE_PHASES.has(state.run.phase))) return undefined
  return await services.play(sessionId)
}
