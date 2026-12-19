/**
 * Opening a game project: the window opens the Workspace's Session, then the Session's right column expands once the
 * window draws it, polled for up to five seconds; an opening that a later navigation superseded, one that a later
 * opening ends, and one whose column never shows expand nothing, and a refused opening passes its error on.
 */
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { OPEN_POLL_MS, OPEN_WAIT_MS, openGame, type OpenGameServices } from '../src/client/open-game.ts'

const WORKSPACE = brandString<WorkspaceId>('workspace-racer')
const SESSION = brandString<SessionId>('session-racer')

/**
 * Services on a clock that each pause moves forward.
 * @param expanded - the answer of each expansion attempt in turn; later attempts repeat the last.
 * @param shown - the Session the opening names, or null for an opening a later navigation superseded.
 */
function services(expanded: readonly boolean[], shown: SessionId | null = SESSION) {
  let clock = 0
  let attempts = 0
  const pauses: number[] = []
  const expand = vi.fn<(sessionId: SessionId) => boolean>(() => expanded[Math.min(attempts++, expanded.length - 1)] ?? false)
  const open = vi.fn<OpenGameServices['open']>(async (_workspaceId, opened) => {
    if (shown !== null) opened(shown)
  })
  const value: OpenGameServices = {
    open,
    expand,
    now: () => clock,
    pause: async (ms) => {
      pauses.push(ms)
      clock += ms
    },
  }
  return { value, open, expand, pauses }
}

describe('openGame', () => {
  it('expands the column of the Session the window opened once the window draws it', async () => {
    const s = services([false, false, true])
    await openGame(s.value, WORKSPACE, new AbortController().signal)
    expect(s.open).toHaveBeenCalledWith(WORKSPACE, expect.any(Function))
    expect(s.expand.mock.calls).toEqual([[SESSION], [SESSION], [SESSION]])
    expect(s.pauses).toEqual([OPEN_POLL_MS, OPEN_POLL_MS])
  })

  it('stops trying once the wait runs out', async () => {
    const s = services([false])
    await openGame(s.value, WORKSPACE, new AbortController().signal)
    expect(s.pauses).toHaveLength(OPEN_WAIT_MS / OPEN_POLL_MS)
    expect(s.expand).toHaveBeenCalledTimes(OPEN_WAIT_MS / OPEN_POLL_MS + 1)
  })

  it('expands nothing when a later navigation superseded the opening', async () => {
    const s = services([true], null)
    await openGame(s.value, WORKSPACE, new AbortController().signal)
    expect(s.expand).not.toHaveBeenCalled()
  })

  it('stops when a later opening ends this one', async () => {
    const s = services([false])
    const ended = new AbortController()
    // The later opening starts while this one pauses.
    await openGame({ ...s.value, pause: async () => { ended.abort() } }, WORKSPACE, ended.signal)
    expect(s.expand).toHaveBeenCalledTimes(1)
  })

  it('passes a refused opening\'s error on', async () => {
    const s = services([true])
    s.open.mockRejectedValueOnce(new Error('the Host refused the Session'))
    await expect(openGame(s.value, WORKSPACE, new AbortController().signal)).rejects.toThrow('the Host refused the Session')
    expect(s.expand).not.toHaveBeenCalled()
  })
})
