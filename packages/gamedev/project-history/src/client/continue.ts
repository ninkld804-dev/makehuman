/**
 * The Continue a game dialog's state and actions: the account's game projects with where each is on this computer.
 * Open shows a game this computer holds; Download puts a game this computer lacks into the games folder the Create game
 * project dialog suggests and opens it; Restore brings a deleted game back from the account's trash. One action runs at
 * a time, and it goes on after the dialog closes: the dialog shows it running when it opens again, or why it failed, so
 * a game never downloads twice at once. The Create game project dialog offers the dialog while an account is signed in
 * that backs up games.
 */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AccountProjectsView, BackupSettingsView, DownloadedProjectView } from '../types.ts'
import type { Outcome } from './model.ts'

/** A failed action of the dialog, which the game's row shows. */
export interface ContinueFailure {
  readonly projectId: string
  readonly failure: { readonly code: string; readonly message: string }
}

/** What the Continue a game dialog shows. */
export interface ContinueState {
  readonly open: boolean
  readonly loaded:
    | { readonly state: 'loading' }
    | { readonly state: 'failed'; readonly message: string }
    | { readonly state: 'ready'; readonly view: AccountProjectsView }
  /** The game an action runs on, or undefined; closing the dialog keeps it until the action ends. */
  readonly working: string | undefined
  /** The latest failed action, or undefined; closing the dialog clears it, and an action that fails meanwhile sets it. */
  readonly failed: ContinueFailure | undefined
}

/** What the dialog needs of the Host and the app. */
export interface ContinueDependencies {
  readonly accountProjects: () => Promise<Outcome<AccountProjectsView>>
  readonly backupSettings: () => Promise<Outcome<BackupSettingsView>>
  /** The folder new games go in, or undefined when the Host names none. */
  readonly gamesFolder: () => Promise<string | undefined>
  readonly download: (projectId: string, parent: string) => Promise<Outcome<DownloadedProjectView>>
  readonly restoreBackup: (projectId: string) => Promise<Outcome<null>>
  /** The Workspace of a folder, registering the folder when no Workspace has it; rejects on failure. */
  readonly workspaceOf: (directory: string) => Promise<WorkspaceId>
  /** Show a Workspace's Session; rejects on failure. */
  readonly openWorkspace: (workspaceId: WorkspaceId) => Promise<void>
}

const CLOSED: ContinueState = { open: false, loaded: { state: 'loading' }, working: undefined, failed: undefined }

/** The Continue a game dialog. */
export class ContinueGames {
  /** What the dialog shows. */
  readonly state: SnapshotStore<ContinueState> = createSnapshotStore(CLOSED)
  /** Whether the Create game project dialog offers the dialog. */
  readonly offer: SnapshotStore<boolean> = createSnapshotStore(false)
  /** Counts the list's reads, so that an earlier read never replaces a later one. */
  private reads = 0

  /** @param dependencies - the Host's and the app's operations. */
  constructor(private readonly dependencies: ContinueDependencies) {}

  /** Read whether the account backs up games, which decides the offer. */
  readOffer(): void {
    void this.dependencies.backupSettings().then((answer) => {
      this.offer.set(answer.ok && answer.value.signedIn && answer.value.usedBytes > 0)
    })
  }

  /** Show the dialog and read the account's games, with the action that runs, or why one failed while it was closed. */
  open(): void {
    const { working, failed } = this.state.getSnapshot()
    this.state.set({ ...CLOSED, open: true, working, failed })
    this.reload()
  }

  /** Close the dialog and the failure it showed; a running action goes on, and no other starts until it ends. */
  close(): void {
    this.state.set({ ...CLOSED, working: this.state.getSnapshot().working })
  }

  /** Read the account's games again. */
  reload(): void {
    const read = ++this.reads
    void this.dependencies.accountProjects().then((answer) => {
      if (read !== this.reads || !this.state.getSnapshot().open) return
      this.state.set({
        ...this.state.getSnapshot(),
        loaded: answer.ok ? { state: 'ready', view: answer.value } : { state: 'failed', message: answer.message },
      })
    })
  }

  /**
   * Show a game that this computer holds.
   * @param projectId - the game.
   * @param directory - its folder here.
   */
  openHere(projectId: string, directory: string): void {
    this.run(projectId, async () => {
      await this.dependencies.openWorkspace(await this.dependencies.workspaceOf(directory))
      return { ok: true, value: null }
    })
  }

  /**
   * Download a game into the games folder and show it.
   * @param projectId - the game.
   */
  download(projectId: string): void {
    this.run(projectId, async () => {
      const parent = await this.dependencies.gamesFolder()
      if (parent === undefined) return { ok: false, code: 'projectHistory/no-folder', message: '' }
      const answer = await this.dependencies.download(projectId, parent)
      if (!answer.ok) return answer
      await this.dependencies.openWorkspace(answer.value.workspaceId)
      return { ok: true, value: null }
    })
  }

  /**
   * Restore a deleted game from the account's trash.
   * @param projectId - the game.
   */
  restore(projectId: string): void {
    this.run(projectId, () => this.dependencies.restoreBackup(projectId), false)
  }

  /**
   * Run one action on a game, one at a time, whether or not the dialog shows; a done action that showed a game closes
   * the dialog.
   * @param projectId - the game.
   * @param action - the action.
   * @param closes - whether success closes the dialog; otherwise the list is read again.
   */
  private run(projectId: string, action: () => Promise<Outcome<unknown>>, closes = true): void {
    if (this.state.getSnapshot().working !== undefined) return
    this.state.set({ ...this.state.getSnapshot(), working: projectId, failed: undefined })
    const failed = (error: unknown): Outcome<unknown> => ({ ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) })
    void action().catch(failed).then((answer) => {
      if (answer.ok && closes) {
        this.state.set(CLOSED)
        return
      }
      this.state.set({ ...this.state.getSnapshot(), working: undefined, failed: answer.ok ? undefined : { projectId, failure: answer } })
      if (answer.ok) this.reload()
    })
  }
}
