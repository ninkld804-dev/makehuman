/**
 * The read-only copy links the Desktop app was asked to open (`dshDesktop.wasdLinks.takePlaytests`), each of which asks
 * to download a read-only copy of a game project and open it. A dialog asks first; then the copy downloads into the
 * folder new games go in, and its Workspace opens. One link shows at a time, and links that arrive meanwhile wait, each
 * project once.
 */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DownloadedProjectView } from '../types.ts'
import type { Outcome } from './model.ts'

/** The part of the Desktop app's `dshDesktop.wasdLinks` that hands over read-only copy links. */
export interface DesktopCopyLinks {
  /** @returns the read-only copy links that waited, oldest first; each is handed out once. */
  takePlaytests(): Promise<string[]>
  /**
   * Hear about new links.
   * @param listener - called after links arrive.
   * @returns the function that stops listening.
   */
  subscribe(listener: () => void): () => void
}

/** What the copy dialog shows. */
export interface CopyState {
  /** The project a link asks to copy, or undefined while the dialog is closed. */
  readonly projectId: string | undefined
  /** Whether the copy downloads. */
  readonly working: boolean
  /** The failure of the last try, or undefined. */
  readonly failed: { readonly code: string; readonly message: string } | undefined
}

/** What the dialog needs of the Host and the app. */
export interface CopyDependencies {
  /** The folder new games go in, or undefined when the Host names none. */
  readonly gamesFolder: () => Promise<string | undefined>
  readonly downloadCopy: (projectId: string, parent: string) => Promise<Outcome<DownloadedProjectView>>
  /** Show a Workspace's Session; rejects on failure. */
  readonly openWorkspace: (workspaceId: WorkspaceId) => Promise<void>
  /** Report a failure that the dialog does not show. */
  readonly warn: (message: string, error: unknown) => void
}

const CLOSED: CopyState = { projectId: undefined, working: false, failed: undefined }

/** A project id: a UUID in lowercase. */
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/**
 * The project a read-only copy link names.
 * @param link - a link the Desktop app handed over, `<scheme>://playtest/<project id>`.
 * @returns the project's id, or undefined for any other link.
 */
export function copyLinkProject(link: string): string | undefined {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    // Not a URL: no project.
    return undefined
  }
  const id = url.pathname.replace(/^\/+/u, '')
  return url.hostname === 'playtest' && PROJECT_ID.test(id) ? id : undefined
}

/** The dialog that opens read-only copies of games from links. */
export class CopyLinks {
  /** What the dialog shows. */
  readonly state: SnapshotStore<CopyState> = createSnapshotStore(CLOSED)
  /** Projects whose links wait for the dialog, oldest first. */
  private readonly waiting: string[] = []

  /** @param dependencies - the Host's and the app's operations. */
  constructor(private readonly dependencies: CopyDependencies) {}

  /**
   * Take the Desktop app's read-only copy links as they arrive, in order, until the returned function runs.
   * @param links - the app's links; undefined outside the Desktop app.
   * @returns the function that stops taking them.
   */
  follow(links: DesktopCopyLinks | undefined): () => void {
    if (links === undefined) return () => {}
    let stopped = false
    let taking: Promise<void> = Promise.resolve()
    const take = async (): Promise<void> => {
      if (stopped) return
      // Links taken as following stops still wait here, for the dialog to show once it is registered again.
      for (const link of await links.takePlaytests()) {
        const projectId = copyLinkProject(link)
        if (projectId !== undefined) this.ask(projectId)
      }
    }
    const run = (): void => {
      taking = taking.then(take).catch((error: unknown) => {
        if (!stopped) this.dependencies.warn('project-history: read-only copy links could not be taken', error)
      })
    }
    const unsubscribe = links.subscribe(run)
    run()
    return () => {
      stopped = true
      unsubscribe()
    }
  }

  /** Download the copy the dialog asks about, then show it and close the dialog, or show why it failed. */
  open(): void {
    const { projectId, working } = this.state.getSnapshot()
    if (projectId === undefined || working) return
    this.state.set({ projectId, working: true, failed: undefined })
    const failed = (error: unknown): Outcome<null> => ({ ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) })
    void this.copy(projectId).catch(failed).then((answer) => {
      if (answer.ok) this.next()
      else this.state.set({ projectId, working: false, failed: { code: answer.code, message: answer.message } })
    })
  }

  /** Close the dialog, unless a copy downloads; the next waiting link shows. */
  close(): void {
    if (!this.state.getSnapshot().working) this.next()
  }

  private ask(projectId: string): void {
    const shown = this.state.getSnapshot().projectId
    if (shown === projectId || this.waiting.includes(projectId)) return
    if (shown === undefined) this.state.set({ ...CLOSED, projectId })
    else this.waiting.push(projectId)
  }

  private next(): void {
    const projectId = this.waiting.shift()
    this.state.set(projectId === undefined ? CLOSED : { ...CLOSED, projectId })
  }

  private async copy(projectId: string): Promise<Outcome<null>> {
    const parent = await this.dependencies.gamesFolder()
    if (parent === undefined) return { ok: false, code: 'projectHistory/no-folder', message: '' }
    const answer = await this.dependencies.downloadCopy(projectId, parent)
    if (!answer.ok) return answer
    await this.dependencies.openWorkspace(answer.value.workspaceId)
    return { ok: true, value: null }
  }
}
