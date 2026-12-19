/**
 * The window half of the launch pages' changes: a window follows the Host's count of launch page changes, on which its
 * Launch page tabs read their page again, and shows a Session its Launch page tab once that Session's own agent finished
 * a release while the window followed. A release that ended before the window started following, or before the Host
 * started again, opens nothing.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WasdLaunchPageChanges } from '../types.ts'

/** One item of the followed change stream. */
export interface LaunchPageChangesDelivery {
  /** The changes so far. */
  readonly value: WasdLaunchPageChanges
  /** Mark the item as applied. */
  accept(): void
}

/** The logical stream of launch page changes, which reopens itself across carrier losses. */
export interface LaunchPageChangesStream extends AsyncIterable<LaunchPageChangesDelivery> {
  /** Stop the stream for good. @returns once nothing can still deliver. */
  dispose(): Promise<void>
}

/** What the change follower needs from the window. */
export interface LaunchPageChangesServices {
  /** Open the logical stream of changes. */
  readonly follow: () => LaunchPageChangesStream
  /** Take the latest count of changes, which the Launch page tabs follow. */
  readonly revision: (revision: number) => void
  /** Show a Session its Launch page tab. */
  readonly show: (sessionId: SessionId) => void
  /** Report a failure that no call receives. */
  readonly warn: (message: string, error: unknown) => void
}

/**
 * Follow the launch pages' changes until the returned disposer runs.
 * @param services - the stream, the count's store, the tab opener, and the warning sink.
 * @returns the disposer that stops following.
 */
export function followLaunchPageChanges(services: LaunchPageChangesServices): () => void {
  const lifetime = new AbortController()
  const stream = services.follow()
  // The count and the latest finished release of the previous item; a count that went down is a Host that started
  // again, whose releases the window has not seen begin.
  let known: { readonly revision: number; readonly released: number } | undefined
  void (async () => {
    for await (const delivery of stream) {
      if (lifetime.signal.aborted) return
      delivery.accept()
      const { revision, released } = delivery.value
      services.revision(revision)
      const releasedAt = released?.revision ?? 0
      if (known !== undefined && revision >= known.revision && released !== undefined && releasedAt > known.released) {
        services.show(released.sessionId)
      }
      known = { revision, released: releasedAt }
    }
  })().catch((error: unknown) => {
    if (!lifetime.signal.aborted) services.warn('wasd-plugins: the launch page stream stopped', error)
  })
  return () => {
    lifetime.abort()
    void stream.dispose()
  }
}
