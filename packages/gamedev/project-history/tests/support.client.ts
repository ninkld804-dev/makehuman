/**
 * Stand-ins the History UI specs share: the Session and Workspace lists, the right Sidebar's tab info, a keyed selector
 * hook over folder statuses, scripted operations, and builders of versions and statuses.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, workspaceSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { SidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { KeyedSnapshotSelectorHook, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { vi } from 'vitest'
import type { HistoryOperations } from '../src/client/operations.ts'
import type { StatusEntry } from '../src/client/statuses.ts'
import type { BackupSettingsView, ProjectId, ProjectStatusView, SyncView, VersionId, VersionView } from '../src/types.ts'

export const SESSION = brandString<SessionId>('session-1')
export const DIRECTORY = '/games/cube'
export const PROJECT = brandString<ProjectId>('9b1f6c1e-1d5a-4a51-9a0e-6b9f1c2d3e4f')

/**
 * Bind a keyed selector hook over one observable per key, as the slot renderer does.
 * @param resolve - the observable of a key.
 * @returns the hook.
 */
export function bindKeyedSnapshotSelector<Value>(resolve: (key: string) => ObservableSnapshot<Value>): KeyedSnapshotSelectorHook<Value> {
  const hooks = new WeakMap<object, SnapshotSelectorHook<Value>>()
  return ((key: string, selector?: (value: Value) => unknown, equal?: (left: unknown, right: unknown) => boolean) => {
    const source = resolve(key)
    let useValue = hooks.get(source)
    if (useValue === undefined) {
      useValue = bindSnapshotSelector(source)
      hooks.set(source, useValue)
    }
    return useValue(selector ?? ((value: Value) => value), equal)
  }) as KeyedSnapshotSelectorHook<Value>
}

/**
 * Folder statuses a spec sets by hand.
 * @param initial - the statuses shown first, by folder.
 * @returns each folder's store and the keyed hook over them.
 */
export function statusStores(initial: Readonly<Record<string, StatusEntry>> = {}) {
  const stores = new Map<string, SnapshotStore<StatusEntry>>()
  const store = (directory: string): SnapshotStore<StatusEntry> => {
    let found = stores.get(directory)
    if (found === undefined) {
      found = createSnapshotStore<StatusEntry>(initial[directory] ?? { status: undefined, failed: undefined }, { flush: 'sync' })
      stores.set(directory, found)
    }
    return found
  }
  return { store, useStatus: bindKeyedSnapshotSelector(store) }
}

/**
 * The Session list with one Session in a folder.
 * @param cwd - its folder, or undefined.
 * @returns the bound hook.
 */
export function useSessionsIn(cwd: string | undefined): SnapshotSelectorHook<SessionListState> {
  const state: SessionListState = {
    ids: [SESSION],
    byId: { [SESSION]: { id: SESSION, displayTitle: 'Cube', running: false, blank: false, updatedAt: 0, retainedBy: {}, ...cwd === undefined ? {} : { cwd } } },
    phase: 'ready',
    projectionsBySession: {},
  }
  return bindSnapshotSelector(createSnapshotStore(state))
}

/**
 * The Workspace list, with the Session in a Workspace when a path is given.
 * @param path - the Workspace's folder, or undefined.
 * @returns the bound hook.
 */
export function useWorkspacesAt(path?: string): SnapshotSelectorHook<WorkspaceSnapshot> {
  const empty = workspaceSnapshot()
  const state: WorkspaceSnapshot = path === undefined ? empty : {
    ...empty,
    items: [{ workspaceId: brandString<WorkspaceId>('workspace-1'), path, title: 'Cube', sessionIds: [SESSION], createdAt: '', updatedAt: '' }],
  }
  return bindSnapshotSelector(createSnapshotStore(state))
}

/**
 * The right Sidebar's information about the History tab.
 * @param visible - whether the tab shows.
 * @returns a reader of it.
 */
export function tabInfo(visible: boolean): () => SidebarRightTabInfo {
  const info = { tab: { id: 'history-1', visible, navigation: { address: 'sidebar://history', params: undefined, revision: 0 } } } as SidebarRightTabInfo
  return () => info
}

export const SIGNED_IN: BackupSettingsView = { signedIn: true, usedBytes: 120 * 1024 * 1024, pendingBytes: 0, quotaBytes: 5 * 1024 ** 3 }

/**
 * A version of the project.
 * @param id - its id.
 * @param createdAt - when it was saved.
 * @param overrides - other fields.
 * @returns the version.
 */
export function version(id: string, createdAt: number, overrides: Partial<VersionView> = {}): VersionView {
  return {
    id: brandString<VersionId>(id), kind: 'timer', label: '', createdAt, filesChanged: 1, deviceName: 'Desktop', here: true, backedUp: true,
    latest: false, ...overrides,
  }
}

/**
 * A game project's status.
 * @param sync - its backup state.
 * @param overrides - other fields.
 * @returns the status.
 */
export function projectStatus(sync: SyncView = { state: 'up-to-date' }, overrides: Partial<ProjectStatusView> = {}): ProjectStatusView {
  return { directory: DIRECTORY, projectId: PROJECT, name: 'Cube', history: 'on', sync, revision: 1, ...overrides }
}

/**
 * Operations that answer like a Host that succeeds, each a spy a spec can script.
 * @param versions - the versions the first page lists.
 * @returns the operations.
 */
export function scriptedOperations(versions: readonly VersionView[] = []) {
  const changed = [{ path: 'scripts/player.gd', change: 'modified' as const }]
  return {
    refresh: vi.fn<HistoryOperations['refresh']>(),
    versions: vi.fn<HistoryOperations['versions']>(async () => ({ ok: true, value: { versions, more: false } })),
    changes: vi.fn<HistoryOperations['changes']>(async () => ({ ok: true, value: [...changed, { path: 'old.png', change: 'deleted' as const }] })),
    restore: vi.fn<HistoryOperations['restore']>(async (_directory, version) => ({ ok: true, value: { version, changed, kept: null } })),
    undoTurn: vi.fn<HistoryOperations['undoTurn']>(async (_directory, version) => ({ ok: true, value: { version, changed, kept: null } })),
    backupSettings: vi.fn<HistoryOperations['backupSettings']>(async () => ({ ok: true, value: SIGNED_IN })),
    backUpAgain: vi.fn<HistoryOperations['backUpAgain']>(async () => ({ ok: true, value: projectStatus() })),
    syncNow: vi.fn<HistoryOperations['syncNow']>(async () => ({ ok: true, value: projectStatus() })),
    takeOver: vi.fn<HistoryOperations['takeOver']>(async () => ({ ok: true, value: projectStatus() })),
    resolve: vi.fn<HistoryOperations['resolve']>(async () => ({ ok: true, value: projectStatus() })),
    backUpAsMine: vi.fn<HistoryOperations['backUpAsMine']>(async () => ({ ok: true, value: projectStatus() })),
    trashBackup: vi.fn<HistoryOperations['trashBackup']>(async () => ({ ok: true, value: null })),
  } satisfies HistoryOperations
}
