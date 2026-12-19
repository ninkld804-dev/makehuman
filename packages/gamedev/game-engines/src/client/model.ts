/**
 * What the choice of game engines shows: the Host's view, followed from its `gameEngines.follow` stream while something
 * reads it, and the user's own picks, which show at once and are saved in order. The first subscriber opens the stream
 * and the last one closes it; the view stays readable for the next subscriber. A stream that ends after it delivered
 * reopens at once; one that stops before its first view reopens after {@link FOLLOW_RETRY_INITIAL_MS}, doubling up to
 * {@link FOLLOW_RETRY_MAX_MS}, for as long as anything subscribes.
 */
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameEngineId, GameEnginesView } from '../types.ts'

/** Delay before a stream reopens after an attempt that delivered nothing. */
export const FOLLOW_RETRY_INITIAL_MS = 1000

/** Ceiling of the reopen delay. */
export const FOLLOW_RETRY_MAX_MS = 30_000

/** The engines in display order. */
const ENGINE_ORDER: readonly GameEngineId[] = ['godot', 'unreal']

/** What the introduction's step and the Settings row read. */
export interface EnginesSnapshot {
  /** The latest view, or null before the first one. */
  readonly view: GameEnginesView | null
  /** The user's picks until the Host's view shows them; null shows the Host's choice. */
  readonly picked: readonly GameEngineId[] | null
  /** Whether the last picks could not be saved. */
  readonly saveFailed: boolean
  /** Whether an attempt to read the engines ended and none has delivered a view yet. */
  readonly unavailable: boolean
}

/** One item of a {@link ViewStream}. */
export interface ViewDelivery {
  /** The view. */
  readonly value: GameEnginesView
  /** Mark the item as applied. */
  accept(): void
}

/** One logical follow stream that reopens itself across carrier losses (the Gateway's `RemoteStream`). */
export interface ViewStream extends AsyncIterable<ViewDelivery> {
  /** Stop the stream for good. @returns once nothing can still deliver. */
  dispose(): Promise<void>
}

/** Host operations of the model. */
export interface EnginesModelOptions {
  /** Open the follow stream. @returns a stream nobody iterates yet. */
  readonly open: () => ViewStream
  /** Save at least one engine as the user's choice. @param engines - the choice. @returns whether the Host saved it. */
  readonly choose: (engines: readonly GameEngineId[]) => Promise<boolean>
}

/** The choice of game engines. */
export interface EnginesModel {
  /** Snapshot observable; the renderer binds it as `useEngines`. */
  readonly observable: HostObservable<EnginesSnapshot>
  /** Turn one engine on or off. A choice without any engine shows but is not saved, so the Host keeps the last one. */
  readonly toggle: (engine: GameEngineId) => void
  /** Stop following and drop every subscriber. */
  readonly close: () => void
}

/**
 * The engines that a snapshot shows as chosen.
 * @param snapshot - the model's snapshot.
 * @returns the user's picks, else the Host's choice, in display order.
 */
export function chosenEngines(snapshot: EnginesSnapshot): readonly GameEngineId[] {
  return snapshot.picked ?? snapshot.view?.chosen ?? []
}

function same(left: readonly GameEngineId[], right: readonly GameEngineId[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Create the model of the choice of game engines.
 * @param options - the Host operations.
 * @returns the model, which follows the Host while it has subscribers.
 */
export function createEnginesModel(options: EnginesModelOptions): EnginesModel {
  const { open, choose } = options
  let current: EnginesSnapshot = { view: null, picked: null, saveFailed: false, unavailable: false }
  const subscribers = new Set<() => void>()
  let stream: ViewStream | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  /** Saves run in the order of the picks. */
  let saves: Promise<void> = Promise.resolve()
  const publish = (next: EnginesSnapshot): void => {
    current = next
    notifySubscribers(subscribers, '[game-engines] choice')
  }
  const receive = (view: GameEnginesView): void => {
    const shown = current.picked !== null && same(current.picked, view.chosen ?? [])
    publish({ ...current, view, picked: shown ? null : current.picked, unavailable: false })
  }
  const stop = (): void => {
    clearTimeout(retry)
    retry = undefined
    const stopped = stream
    stream = undefined
    void stopped?.dispose()
  }
  const follow = (): void => {
    retry = undefined
    const opened = open()
    stream = opened
    void (async () => {
      let delivered = false
      try {
        for await (const delivery of opened) {
          if (stream !== opened) return
          delivery.accept()
          delivered = true
          failures = 0
          receive(delivery.value)
        }
      } catch (_streamFailed) {
        // A terminal stream failure stops the stream as an end does; both reopen it below.
      }
      if (stream !== opened) return
      stream = undefined
      if (delivered) {
        follow()
        return
      }
      if (current.view === null) publish({ ...current, unavailable: true })
      failures += 1
      retry = setTimeout(follow, Math.min(FOLLOW_RETRY_MAX_MS, FOLLOW_RETRY_INITIAL_MS * 2 ** (failures - 1)))
    })()
  }
  return {
    observable: {
      getSnapshot: () => current,
      subscribe: (listener) => {
        subscribers.add(listener)
        if (subscribers.size === 1) {
          failures = 0
          follow()
        }
        return () => {
          subscribers.delete(listener)
          if (subscribers.size === 0) stop()
        }
      },
    },
    toggle: (engine) => {
      const before = chosenEngines(current)
      const picked = ENGINE_ORDER.filter(id => (id === engine) !== before.includes(id))
      publish({ ...current, picked, saveFailed: false })
      if (picked.length === 0) return
      saves = saves.then(async () => {
        const accepted = await choose(picked)
        // A refused pick shows the Host's choice again, unless the user picked anew meanwhile.
        if (!accepted && current.picked === picked) publish({ ...current, picked: null, saveFailed: true })
      })
    },
    close: () => {
      subscribers.clear()
      stop()
    },
  }
}
