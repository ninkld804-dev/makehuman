/**
 * Opening a game project while the user builds games with another agent, from its tile in the projects view or its
 * button in the sidebar's game list: the window shows the project's Session, the one a new conversation in the project
 * would use, such as the blank Session of the agent that works in it, and expands that Session's right column once the
 * window draws it. The projects view shadows the conversation header, whose button opens a collapsed column, so opening
 * a project is how the column, with the project's Game tab and the previews of its files, comes back into view.
 */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** How long an opening waits for the window to draw the project's Session with its right column, in milliseconds. */
export const OPEN_WAIT_MS = 5000

/** Interval between an opening's checks of the right column, in milliseconds. */
export const OPEN_POLL_MS = 50

/** The window operations an opening uses. */
export interface OpenGameServices {
  /**
   * Show the project's Session.
   * @param workspaceId - the project.
   * @param opened - receives the Session just before the window shows it; not called when a later navigation supersedes
   * the opening.
   * @returns once the window shows the Session or a later navigation superseded the opening.
   * @throws when the window cannot resolve the Session, such as when the Host refuses to create one.
   */
  readonly open: (workspaceId: WorkspaceId, opened: (sessionId: SessionId) => void) => Promise<void>
  /**
   * Expand a Session's right column while the window shows the Session, leaving the focus where it is.
   * @param sessionId - the opened Session.
   * @returns whether the column is expanded, or the window has none; false while the window does not show the Session or
   * has not drawn its column yet.
   */
  readonly expand: (sessionId: SessionId) => boolean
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
 * Open a game project: show its Session, then expand the Session's right column once the window draws it, checking
 * every {@link OPEN_POLL_MS} for up to {@link OPEN_WAIT_MS}.
 * @param services - the window operations.
 * @param workspaceId - the project.
 * @param signal - ends the wait for the column, as a later opening does.
 * @returns once the column expanded, the wait ended, or a later navigation superseded the opening.
 * @throws when the window cannot show the project's Session.
 */
export async function openGame(services: OpenGameServices, workspaceId: WorkspaceId, signal: AbortSignal): Promise<void> {
  const opening: { sessionId?: SessionId } = {}
  await services.open(workspaceId, (sessionId) => { opening.sessionId = sessionId })
  const { sessionId } = opening
  if (sessionId === undefined) return
  const deadline = services.now() + OPEN_WAIT_MS
  // The window draws the Session's column, and with it the column's state, in a render after the Session shows.
  while (!signal.aborted && !services.expand(sessionId)) {
    if (services.now() >= deadline) return
    await services.pause(OPEN_POLL_MS)
  }
}
