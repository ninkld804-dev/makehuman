/**
 * The History UI's statuses of game projects, one observable per folder: a folder's status is read when something
 * starts to show it, read again every `pollMs` while the page is visible and something shows it, and replaced by the
 * status an action answers with; a read that started before that answer is dropped. A read that fails keeps the last
 * status and records the failure.
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProjectStatusView } from '../types.ts'
import type { Outcome } from './model.ts'

/** What the UI knows of one folder's status. */
export interface StatusEntry {
  /** The latest status, or undefined before the first read answers. */
  readonly status: ProjectStatusView | undefined
  /** The message of the latest read when it failed, or undefined. */
  readonly failed: string | undefined
}

const UNKNOWN: StatusEntry = { status: undefined, failed: undefined }

/** One folder's status and the components that show it. */
class FolderStatus implements HostObservable<StatusEntry> {
  entry: StatusEntry = UNKNOWN
  readonly listeners = new Set<() => void>()
  reading = false
  /** Whether a read was asked for while one ran, so another follows it. */
  again = false
  /** Counts the statuses actions answered with, so that a read that started before one is dropped. */
  answers = 0

  /**
   * @param directory - the folder.
   * @param shown - its first component subscribed.
   * @param hidden - its last component unsubscribed.
   */
  constructor(readonly directory: string, private readonly shown: () => void, private readonly hidden: () => void) {}

  getSnapshot = (): StatusEntry => this.entry

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.shown()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.hidden()
    }
  }

  publish(entry: StatusEntry): void {
    this.entry = entry
    for (const listener of [...this.listeners]) listener()
  }
}

/** The statuses of the folders the History UI shows. */
export class ProjectStatuses {
  private readonly folders = new Map<string, FolderStatus>()
  private readonly showing = new Set<FolderStatus>()
  private timer: ReturnType<typeof setInterval> | undefined
  private disposed = false

  /**
   * @param read - read a folder's status.
   * @param pollMs - milliseconds between reads of a folder that something shows.
   * @param visible - whether the page is visible, so that a hidden page reads nothing.
   * @param warn - report a read that rejected.
   */
  constructor(
    private readonly read: (directory: string) => Promise<Outcome<ProjectStatusView>>,
    private readonly pollMs: number,
    private readonly visible: () => boolean,
    private readonly warn: (message: string, error: unknown) => void,
  ) {}

  /**
   * The observable status of a folder; the same observable for the same folder.
   * @param directory - the folder.
   * @returns its status.
   */
  observe(directory: string): HostObservable<StatusEntry> {
    return this.folder(directory)
  }

  /**
   * Read a folder's status now.
   * @param directory - the folder.
   */
  refresh(directory: string): void {
    const folder = this.folders.get(directory)
    if (folder !== undefined) this.load(folder)
  }

  /**
   * Show the status that an action answered with.
   * @param status - the folder's status.
   */
  set(status: ProjectStatusView): void {
    const folder = this.folder(status.directory)
    folder.answers += 1
    folder.publish({ status, failed: undefined })
  }

  /** Stop reading; observables keep their last status. */
  dispose(): void {
    this.disposed = true
    this.showing.clear()
    this.stopTimer()
  }

  private folder(directory: string): FolderStatus {
    let folder = this.folders.get(directory)
    if (folder === undefined) {
      const created: FolderStatus = new FolderStatus(directory, () => { this.shown(created) }, () => { this.hidden(created) })
      this.folders.set(directory, created)
      folder = created
    }
    return folder
  }

  private shown(folder: FolderStatus): void {
    if (this.disposed) return
    this.showing.add(folder)
    this.load(folder)
    this.timer ??= setInterval(() => { this.poll() }, this.pollMs)
  }

  private hidden(folder: FolderStatus): void {
    this.showing.delete(folder)
    if (this.showing.size === 0) this.stopTimer()
  }

  private poll(): void {
    if (!this.visible()) return
    for (const folder of this.showing) this.load(folder)
  }

  private stopTimer(): void {
    if (this.timer === undefined) return
    clearInterval(this.timer)
    this.timer = undefined
  }

  private load(folder: FolderStatus): void {
    if (this.disposed) return
    if (folder.reading) {
      folder.again = true
      return
    }
    folder.reading = true
    folder.again = false
    const answers = folder.answers
    this.read(folder.directory).then(
      (result) => {
        if (this.disposed || folder.answers !== answers) return
        folder.publish(result.ok ? { status: result.value, failed: undefined } : { status: folder.entry.status, failed: result.message })
      },
      (error: unknown) => { this.warn('project-history: reading a project\'s status failed', error) },
    ).finally(() => {
      folder.reading = false
      if (folder.again) this.load(folder)
    })
  }
}
