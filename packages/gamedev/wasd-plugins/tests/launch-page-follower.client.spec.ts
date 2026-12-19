/**
 * A window passes each count of launch page changes to its Launch page tabs, and shows a Session its tab only for a
 * release that Session's own agent finished while the window followed the changes.
 */
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { followLaunchPageChanges, type LaunchPageChangesDelivery, type LaunchPageChangesStream } from '../src/client/launch-page.ts'
import type { WasdLaunchPageChanges } from '../src/types.ts'

const FIRST = brandString<SessionId>('session-1')
const SECOND = brandString<SessionId>('session-2')

/** A stream that delivers the changes a spec pushes. */
function stream() {
  const queue: WasdLaunchPageChanges[] = []
  let wake: (() => void) | undefined
  let disposed = false
  const follow: LaunchPageChangesStream = {
    async * [Symbol.asyncIterator](): AsyncIterator<LaunchPageChangesDelivery> {
      while (!disposed) {
        const value = queue.shift()
        if (value === undefined) {
          await new Promise<void>((resolve) => { wake = resolve })
          continue
        }
        yield { value, accept: () => {} }
      }
    },
    dispose: () => {
      disposed = true
      wake?.()
      return Promise.resolve()
    },
  }
  return { follow, disposed: () => disposed, push: (value: WasdLaunchPageChanges) => { queue.push(value); wake?.() } }
}

/** Follow a stream with spies for the count and the tab opener. */
function follower() {
  const changes = stream()
  const revision = vi.fn<(revision: number) => void>()
  const show = vi.fn<(sessionId: SessionId) => void>()
  const stop = followLaunchPageChanges({ follow: () => changes.follow, revision, show, warn: () => {} })
  return { ...changes, revision, show, stop }
}

describe('followLaunchPageChanges', () => {
  it('passes on every count and shows a Session its tab for each release its agent finished meanwhile', async () => {
    const { push, revision, show, stop } = follower()
    push({ revision: 4, released: { revision: 3, sessionId: FIRST } })
    push({ revision: 5, released: { revision: 3, sessionId: FIRST } })
    push({ revision: 6, released: { revision: 6, sessionId: SECOND } })
    push({ revision: 7, released: { revision: 6, sessionId: SECOND } })
    push({ revision: 9, released: { revision: 9, sessionId: FIRST } })
    await vi.waitFor(() => { expect(revision).toHaveBeenCalledTimes(5) })
    expect(revision.mock.calls.map(([value]) => value)).toEqual([4, 5, 6, 7, 9])
    // The release that finished before the window followed opens nothing.
    expect(show.mock.calls.map(([sessionId]) => sessionId)).toEqual([SECOND, FIRST])
    stop()
  })

  it('opens nothing for the releases of a Host that started again', async () => {
    const { push, revision, show, stop } = follower()
    push({ revision: 8, released: { revision: 8, sessionId: FIRST } })
    push({ revision: 2, released: { revision: 1, sessionId: SECOND } })
    push({ revision: 3, released: { revision: 3, sessionId: SECOND } })
    await vi.waitFor(() => { expect(revision).toHaveBeenCalledTimes(3) })
    expect(show.mock.calls.map(([sessionId]) => sessionId)).toEqual([SECOND])
    stop()
  })

  it('stops the stream when the window stops following', async () => {
    const { push, revision, disposed, stop } = follower()
    push({ revision: 1 })
    await vi.waitFor(() => { expect(revision).toHaveBeenCalledTimes(1) })
    stop()
    expect(disposed()).toBe(true)
  })
})
