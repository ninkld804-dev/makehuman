/**
 * The History UI's requests through the `projectHistory` Remote. Each answers an {@link Outcome}: the Remote's value,
 * or the failure's code and message, also for a call that rejected. An answer that carries a project's status also
 * replaces the status the UI shows of that folder.
 */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AccountProjectsView, BackupSettingsView, ChangedFileView, DownloadedProjectView, HistoryPage, ProjectStatusView, RestoreResultView,
  SyncChoice, VersionId,
} from '../types.ts'
import type { Outcome } from './model.ts'

/** What the History tab, button, and banner do with a game project and the account's backups. */
export interface HistoryOperations {
  /**
   * Read a folder's status again now.
   * @param directory - the folder.
   */
  readonly refresh: (directory: string) => void
  /**
   * One page of a project's versions, newest first.
   * @param directory - the project folder.
   * @param before - only versions saved before this time, or null for the newest.
   * @returns the page.
   */
  readonly versions: (directory: string, before: number | null) => Promise<Outcome<HistoryPage>>
  /**
   * The files a version changed.
   * @param directory - the project folder.
   * @param version - the version.
   * @returns the files.
   */
  readonly changes: (directory: string, version: VersionId) => Promise<Outcome<readonly ChangedFileView[]>>
  /**
   * Bring back a version, or some of its files.
   * @param directory - the project folder.
   * @param version - the version.
   * @param paths - the files, or null for all of them.
   * @returns the version the folder now holds and the files that changed.
   */
  readonly restore: (directory: string, version: VersionId, paths: readonly string[] | null) => Promise<Outcome<RestoreResultView>>
  /**
   * Take back what an agent turn changed, keeping later changes.
   * @param directory - the project folder.
   * @param version - the version that ended the turn.
   * @returns the version the folder now holds and the files that changed.
   */
  readonly undoTurn: (directory: string, version: VersionId) => Promise<Outcome<RestoreResultView>>
  /**
   * The account's backup storage.
   * @returns the settings.
   */
  readonly backupSettings: () => Promise<Outcome<BackupSettingsView>>
  /**
   * Back up a project again whose backup the account deleted for good.
   * @param directory - the project folder.
   * @returns its status.
   */
  readonly backUpAgain: (directory: string) => Promise<Outcome<ProjectStatusView>>
  /**
   * Sync a project now.
   * @param directory - the project folder.
   * @returns its status.
   */
  readonly syncNow: (directory: string) => Promise<Outcome<ProjectStatusView>>
  /**
   * Continue a project on this computer, taking it from the computer that holds it.
   * @param directory - the project folder.
   * @returns its status.
   */
  readonly takeOver: (directory: string) => Promise<Outcome<ProjectStatusView>>
  /**
   * Settle a project that this computer and another changed.
   * @param directory - the project folder.
   * @param choice - how.
   * @returns its status.
   */
  readonly resolve: (directory: string, choice: SyncChoice) => Promise<Outcome<ProjectStatusView>>
  /**
   * Make a project that another account backs up a project of the signed-in account.
   * @param directory - the project folder.
   * @returns its status.
   */
  readonly backUpAsMine: (directory: string) => Promise<Outcome<ProjectStatusView>>
  /**
   * Delete a project from the account, or restore it from the account's trash; the folder's status is read again.
   * @param directory - the project folder.
   * @param projectId - the project's id.
   * @param deleted - whether to delete it or restore it.
   * @returns nothing of note.
   */
  readonly trashBackup: (directory: string, projectId: string, deleted: boolean) => Promise<Outcome<null>>
}

/** The `projectHistory` Remote's methods that the History UI calls. */
export interface ProjectHistoryRemote {
  versions(directory: string, before: number | null): Promise<RemoteResult<HistoryPage>>
  changes(directory: string, version: string): Promise<RemoteResult<ChangedFileView[]>>
  restore(directory: string, version: string, paths: readonly string[] | null): Promise<RemoteResult<RestoreResultView>>
  undoTurn(directory: string, version: string): Promise<RemoteResult<RestoreResultView>>
  backupSettings(): Promise<RemoteResult<BackupSettingsView>>
  backUpAgain(directory: string): Promise<RemoteResult<ProjectStatusView>>
  syncNow(directory: string): Promise<RemoteResult<ProjectStatusView>>
  takeOver(directory: string): Promise<RemoteResult<ProjectStatusView>>
  resolve(
    directory: string, choice: SyncChoice,
  ): Promise<RemoteResult<{ readonly status: ProjectStatusView; readonly changed: readonly ChangedFileView[] }>>
  backUpAsMine(directory: string): Promise<RemoteResult<ProjectStatusView>>
  deleteBackup(projectId: string): Promise<RemoteResult<void>>
  restoreBackup(projectId: string): Promise<RemoteResult<void>>
  status(directory: string): Promise<RemoteResult<ProjectStatusView>>
  accountProjects(): Promise<RemoteResult<AccountProjectsView>>
  download(projectId: string, parent: string): Promise<RemoteResult<DownloadedProjectView>>
  downloadCopy(projectId: string, parent: string): Promise<RemoteResult<DownloadedProjectView>>
}

/**
 * The outcome of one Remote call.
 * @param call - the call.
 * @returns its value, or its failure's code and message.
 */
export async function outcome<T>(call: () => Promise<RemoteResult<T>>): Promise<Outcome<T>> {
  try {
    const result = await call()
    if (result.ok) return { ok: true, value: result.value }
    const details: unknown = result.error.details
    const paths = typeof details === 'object' && details !== null && 'paths' in details && Array.isArray(details.paths)
      ? details.paths.filter((path): path is string => typeof path === 'string')
      : undefined
    return { ok: false, code: result.error.code, message: result.error.message, ...paths === undefined ? {} : { paths } }
  } catch (error) {
    return { ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The History UI's operations over the Remote.
 * @param remote - the `projectHistory` Remote.
 * @param shown - show a status an action answered with.
 * @param refresh - read a folder's status again.
 * @returns the operations.
 */
export function historyOperations(
  remote: ProjectHistoryRemote, shown: (status: ProjectStatusView) => void, refresh: (directory: string) => void,
): HistoryOperations {
  const withStatus = async (call: () => Promise<RemoteResult<ProjectStatusView>>): Promise<Outcome<ProjectStatusView>> => {
    const answer = await outcome(call)
    if (answer.ok) shown(answer.value)
    return answer
  }
  return {
    refresh,
    versions: (directory, before) => outcome(() => remote.versions(directory, before)),
    changes: (directory, version) => outcome(() => remote.changes(directory, version)),
    restore: async (directory, version, paths) => {
      const answer = await outcome(() => remote.restore(directory, version, paths))
      refresh(directory)
      return answer
    },
    undoTurn: async (directory, version) => {
      const answer = await outcome(() => remote.undoTurn(directory, version))
      refresh(directory)
      return answer
    },
    backupSettings: () => outcome(() => remote.backupSettings()),
    backUpAgain: directory => withStatus(() => remote.backUpAgain(directory)),
    syncNow: directory => withStatus(() => remote.syncNow(directory)),
    takeOver: directory => withStatus(() => remote.takeOver(directory)),
    resolve: async (directory, choice) => {
      const answer = await outcome(() => remote.resolve(directory, choice))
      if (!answer.ok) return answer
      shown(answer.value.status)
      return { ok: true, value: answer.value.status }
    },
    backUpAsMine: directory => withStatus(() => remote.backUpAsMine(directory)),
    trashBackup: async (directory, projectId, deleted) => {
      const answer = await outcome(() => (deleted ? remote.deleteBackup(projectId) : remote.restoreBackup(projectId)))
      refresh(directory)
      return answer.ok ? { ok: true, value: null } : answer
    },
  }
}
