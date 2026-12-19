/**
 * The add-on catalog that the pages on each part of a game name their add-ons from, with their icons: read through the
 * `gameAddons` Remote's `catalog` when the first page subscribes, and kept for every later page. A failed read leaves
 * the pages without their add-ons' names and is tried again when a page next subscribes.
 */
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameAddonsCatalogView } from '../types.ts'

/** What the pages read of the catalog. */
export type AreaCatalogState =
  /** The read has not finished, or has not started. */
  | { readonly status: 'loading' }
  /** The catalog, which no later read replaces. */
  | { readonly status: 'ready'; readonly view: GameAddonsCatalogView }
  /** The read failed; the next subscriber reads again. */
  | { readonly status: 'failed' }

/**
 * Create the catalog source.
 * @param read - reads the catalog; undefined when the read failed, which the reader reports.
 * @returns the observable that the renderer binds as `useCatalog`.
 */
export function createAreaCatalog(read: () => Promise<GameAddonsCatalogView | undefined>): HostObservable<AreaCatalogState> {
  let current: AreaCatalogState = { status: 'loading' }
  let reading = false
  const subscribers = new Set<() => void>()
  const publish = (next: AreaCatalogState): void => {
    current = next
    notifySubscribers(subscribers, '[game-addons] area catalog')
  }
  const load = (): void => {
    if (reading || current.status === 'ready') return
    reading = true
    // React reads the snapshot again after it subscribes, so the change needs no notification.
    current = { status: 'loading' }
    void read().then((view) => {
      reading = false
      publish(view === undefined ? { status: 'failed' } : { status: 'ready', view })
    })
  }
  return {
    getSnapshot: () => current,
    subscribe: (fn) => {
      subscribers.add(fn)
      load()
      return () => { subscribers.delete(fn) }
    },
  }
}
