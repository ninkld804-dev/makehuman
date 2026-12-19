/**
 * Types that project history's Host service shares with its browser half: a game project's versions and the files
 * they changed, its backup and sync state, the account's game projects, and the failure codes of the `projectHistory`
 * Remote.
 * @module @deepseek-ai/dsh-project-history/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The folder is not a game project whose history this computer keeps. */
    'projectHistory/not-a-project': { readonly directory: string }
    /** The project has no version with this id. */
    'projectHistory/unknown-version': { readonly version: string }
    /** The project's files cannot change now: an agent turn is running in it. */
    'projectHistory/busy': { readonly directory: string }
    /** No Git runs on this computer, so the project keeps no versions. */
    'projectHistory/git-missing': { readonly directory: string }
    /** Undo stopped: these files changed after the turn in ways that cannot be combined with undoing it. */
    'projectHistory/conflict': { readonly paths: readonly string[] }
    /** The account is signed out, or another account is signed in than the one that owns the project. */
    'projectHistory/signed-out': { readonly directory: string }
    /** The account refused the request; `code` is its error code, such as `storage_full`. */
    'projectHistory/account': { readonly status: number; readonly code: string }
    /** The folder that would receive a downloaded project already holds files. */
    'projectHistory/exists': { readonly path: string }
    /** The disk lacks the space a download needs, in bytes. */
    'projectHistory/no-space': { readonly needed: number; readonly available: number }
    /** The account holds no such project, or no version of it, or its trash period ended. */
    'projectHistory/not-found': { readonly projectId: string }
    /** Combining needs a version this computer and the account share, and they share none. */
    'projectHistory/no-base': { readonly directory: string }
  }
}

/** A version's id: the 40-character hexadecimal id of the Git commit that holds it. */
export type VersionId = Branded<'ProjectVersionId'>

/** A game project's id: the UUID in the project's `.wasdengine/project.json`, which every computer shares. */
export type ProjectId = Branded<'ProjectId'>

/**
 * What saved a version: the start or end of an agent turn, the timer that saves changes made between turns and
 * before a restore, a restore, an undo, or combining another computer's version with this computer's.
 */
export type VersionKind = 'turn-start' | 'turn' | 'timer' | 'restore' | 'undo' | 'sync'

/** One saved version of a game project. */
export interface VersionView {
  /** The version's id. */
  readonly id: VersionId
  /** What saved it. */
  readonly kind: VersionKind
  /** The first line of the turn's prompt, the restored version's label, or empty. */
  readonly label: string
  /** When it was saved, in milliseconds since the epoch. */
  readonly createdAt: number
  /** Files added, changed, or deleted since the version it was based on. */
  readonly filesChanged: number
  /** Name of the computer that saved it. */
  readonly deviceName: string
  /** Whether this computer saved it. */
  readonly here: boolean
  /** For the version that ended a turn, the version saved when the turn started, which Undo this turn returns to. */
  readonly turnStart?: VersionId
  /** Whether the account holds it. */
  readonly backedUp: boolean
  /** Whether it is the account's latest version of the project. */
  readonly latest: boolean
}

/** A file one version changed, or one restore or undo changed. */
export interface ChangedFileView {
  /** Path in the project folder with `/` separators. */
  readonly path: string
  /** How the file changed. */
  readonly change: 'added' | 'modified' | 'deleted'
}

/** One page of a project's versions, newest first. */
export interface HistoryPage {
  /** The versions. */
  readonly versions: readonly VersionView[]
  /** Whether older versions follow; the next page starts before the last version's `createdAt`. */
  readonly more: boolean
}

/**
 * Whether this computer keeps versions of a folder, and if not, why: `read-only-copy` for a read-only copy of a game,
 * which no history is kept of; `no-space` while the disk lacks room for a first version.
 */
export type HistoryState = 'on' | 'not-a-project' | 'read-only-copy' | 'too-large' | 'no-space' | 'git-missing'

/**
 * How a game project's files on this computer stand against the account's latest version:
 * - `checking`: the first sync of the project since the app started has not finished.
 * - `off`: the folder keeps no versions, as its `history` says, so none of it is backed up.
 * - `signed-out`: no account is signed in.
 * - `other-account`: the project belongs to another account than the one signed in.
 * - `uploading`: versions are waiting to upload.
 * - `up-to-date`: the account holds this computer's latest version, and it is the account's latest.
 * - `newer`: another computer saved a newer version, which this computer has not applied.
 * - `diverged`: this computer and another changed the project since they last agreed.
 * - `held-elsewhere`: the project is open on another computer, so this computer's versions do not become the latest.
 * - `error`: the last attempt failed; `error` says why.
 * - `deleted`: the project was deleted from the account, which keeps it in its trash until `purgeAt`; this computer
 *   uploads nothing until the user restores it or, once it is purged, backs it up again.
 */
export type SyncState =
  | 'checking' | 'off' | 'signed-out' | 'other-account' | 'uploading' | 'up-to-date' | 'newer' | 'diverged' | 'held-elsewhere' | 'deleted'
  | 'error'

/**
 * How the user settles a project that this computer and another computer changed since they last agreed: keep this
 * computer's version as the account's latest, use the account's latest here, or add the other computer's changes to
 * this computer's version.
 */
export type SyncChoice = 'keep-mine' | 'use-latest' | 'combine'

/**
 * Why the last attempt to sync failed: the account's storage for game projects is full, this computer's disk lacks
 * room for the backup, the site could not be reached, the site refused a request, the project's identity file is
 * damaged, or another failure.
 */
export type SyncErrorCode = 'storage-full' | 'no-space' | 'offline' | 'refused' | 'damaged' | 'failed'

/** The account's latest version of a project, as another computer saved it. */
export interface LatestVersionView {
  /** The version's id. */
  readonly id: VersionId
  /** Its label. */
  readonly label: string
  /** When it was saved, in milliseconds since the epoch. */
  readonly createdAt: number
  /** Name of the computer that saved it. */
  readonly deviceName: string
}

/** A game project's backup and sync state on this computer. */
export interface SyncView {
  /** The state. */
  readonly state: SyncState
  /** For `held-elsewhere`, the computer that holds the project and when it was last active. */
  readonly holder?: { readonly deviceName: string; readonly activeAt: number }
  /** For `newer` and `diverged`, the account's latest version. */
  readonly latest?: LatestVersionView
  /** For `uploading`, the bytes waiting. */
  readonly waitingBytes?: number
  /** For `error`, what went wrong. */
  readonly error?: SyncErrorCode
  /** Whether the account can combine the two versions: it and this computer share an earlier version. */
  readonly canCombine?: boolean
  /**
   * For `deleted`, when the account purges the project from its trash, in milliseconds since the epoch; absent once
   * it is purged, when backing it up again makes it a new backup.
   */
  readonly purgeAt?: number
}

/** A folder's history and sync state. */
export interface ProjectStatusView {
  /** The folder. */
  readonly directory: string
  /** The project's id, once it has one. */
  readonly projectId: ProjectId | null
  /** The project's name: its folder's name. */
  readonly name: string
  /** Whether this computer keeps its versions. */
  readonly history: HistoryState
  /** Its backup and sync state. */
  readonly sync: SyncView
  /**
   * Counts the changes to the project's versions on this computer, such as a new version or another computer's
   * versions arriving, while the app runs; it changes whenever the version list does, and 0 for a folder without versions.
   */
  readonly revision: number
}

/** What a restore or an undo changed. */
export interface RestoreResultView {
  /** The version the folder now holds. */
  readonly version: VersionId
  /** The files it changed. */
  readonly changed: readonly ChangedFileView[]
  /**
   * The files no version held that stood where the restore wrote, moved into a folder of `.wasdengine/kept/`, or null
   * when none were.
   */
  readonly kept: KeptFilesView | null
}

/** Files no version held that a restore moved out of its way. */
export interface KeptFilesView {
  /** The folder that now holds them, relative to the project folder with `/` separators. */
  readonly folder: string
  /** Their former paths relative to the project folder, with `/` separators; a folder's path stands for all of it. */
  readonly paths: readonly string[]
}

/** The signed-in account's backup storage, as the History tab and Continue a game show it. */
export interface BackupSettingsView {
  /** Whether an account is signed in. */
  readonly signedIn: boolean
  /** Bytes of game projects the account holds. */
  readonly usedBytes: number
  /** Bytes of the uploads that have not finished, from any computer, which take room beside `usedBytes`. */
  readonly pendingBytes: number
  /** Bytes of game projects the account may hold. */
  readonly quotaBytes: number
}

/** A game project the account holds, and where it is on this computer. */
export interface AccountProjectView {
  /** The project's id. */
  readonly id: ProjectId
  /** Its name. */
  readonly name: string
  /** Bytes the account holds for it. */
  readonly bytes: number
  /** The account's latest version, if any. */
  readonly latest: LatestVersionView | null
  /** The folder that holds it on this computer, or null when it is not on this computer. */
  readonly directory: string | null
  /** When it was deleted from the account, in milliseconds since the epoch; it stays in the trash until it is purged. */
  readonly deletedAt: number | null
  /** For a deleted project, when the account purges it, in milliseconds since the epoch. */
  readonly purgeAt: number | null
  /** Other computers with changes that have not uploaded, with the bytes waiting and since when. */
  readonly waiting: readonly { readonly deviceName: string; readonly bytes: number; readonly since: number }[]
}

/** A game project downloaded from the account, registered as a Workspace. */
export interface DownloadedProjectView {
  /** The project folder. */
  readonly directory: string
  /** The Workspace that opens it. */
  readonly workspaceId: WorkspaceId
}

/** The account's game projects. */
export interface AccountProjectsView {
  /** Whether an account is signed in; the list is empty when not. */
  readonly signedIn: boolean
  /** The projects, newest first. */
  readonly projects: readonly AccountProjectView[]
}
