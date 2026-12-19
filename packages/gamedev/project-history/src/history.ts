/**
 * Project history's core on this computer: which folders are game projects, their ids and version stores, the work
 * on each store in order, the versions saved around agent turns, and restores and undos. A store lives under
 * `<dataRoot>/stores/<project id>/` and records the folder it serves; a second folder with the same id while the
 * first still holds it is a copy, which gets an id of its own, and a folder whose first holder is gone moved. A copy
 * inside a Git work tree, such as a clone or worktree of the user's repository, keeps the identity file the user's Git
 * tracks, and its store records which project it copies instead. A restore, an undo, or another computer's version
 * keeps the folder's identity file as it was. A restore of another computer's version writes `applying.json` first:
 * one that fails puts the files back, and one that a crash cut short finishes when the store opens again, after the
 * folder's files are saved, unless they changed in other ways since.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, statfs, unlink } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import {
  isGameProject, isNewProjectFolder, isReadOnlyCopy, newProjectId, PROJECT_FILE, readProjectFile, STATE_DIR, writeProjectFile,
} from './project-file.ts'
import {
  VersionStore, writeAtomic, type RestoreOutcome, type RetentionPolicy, type StoreExcludes, type StoredVersion, type VersionMeta,
} from './store.ts'
import type { GitLimits } from './git.ts'
import type { HistoryState, ProjectId, VersionId } from './types.ts'

/** The mark of a downloaded project in its store, until its first conversation is told where its work came from. */
const HANDOFF_FILE = 'handoff.json'

/** This computer as versions and the account name it. */
export interface Device {
  /** A random id, made once per computer and kept in `<dataRoot>/device.json`. */
  readonly id: string
  /** The computer's name. */
  readonly name: string
}

/** What a history needs. */
export interface HistoryOptions {
  /** The folder of the stores, `device.json`, and temporary pack files. */
  readonly dataRoot: string
  /** Find the Git program, or undefined when none runs. */
  readonly git: () => Promise<string | undefined>
  /** What stays out of versions. */
  readonly excludes: StoreExcludes
  /** Bounds of every Git command. */
  readonly limits: GitLimits
  /** The most files a project may hold when its first version is saved. */
  readonly maxProjectFiles: number
  /** The most bytes a project may hold when its first version is saved. */
  readonly maxProjectBytes: number
  /** Bytes of free space that the stores' large writes leave on their disk: a first version, a pack, a compaction. */
  readonly minFreeBytes: number
  /**
   * Milliseconds after a count of a folder's files found it too large, or too large for its disk's free space, before
   * the files are counted again; the free space is read each time the folder opens.
   */
  readonly recountMs: number
  /** Milliseconds a turn waits for the version that starts it, after which the turn keeps no starting version. */
  readonly turnStartWaitMs: number
  /** How long versions are kept. */
  readonly retention: RetentionPolicy
  /** The fingerprint of the signed-in account, which a new identity file records, or undefined when signed out. */
  readonly account: () => Promise<string | undefined>
  /** Report a failure that nothing waits for. */
  readonly warn: (message: string) => void
  /** The work of the plugin's lifetime, which counts each store's work and each opening of a project, and ends it. */
  readonly work: Work
}

/**
 * How long {@link Work.close} waits for work before it ends the stores' Git commands: not at all, as for a version
 * saved between turns; at most its `waitMs`, as for the version that ends a turn; or until the work ends, as for a
 * restore that writes the project's files.
 */
export type ClosingWait = 'none' | 'bounded' | 'whole'

/**
 * The work that project history started and that writes to the stores, the projects, or the sync records, and the end of
 * that work: the plugin's disposal ends it and waits until none runs, so nothing writes once it settles.
 */
export class Work {
  private readonly running = new Map<Promise<void>, ClosingWait>()
  private readonly closingController = new AbortController()
  private readonly stoppedController = new AbortController()

  /**
   * Aborted as soon as the work must end: no turn, restore, or sync starts then, and backups, downloads, and
   * compactions, which a later run starts again or goes on with, end at once.
   */
  readonly closing: AbortSignal = this.closingController.signal

  /** Aborted once the work that {@link close} waits for had its time: no Git command of a store starts then. */
  readonly stopped: AbortSignal = this.stoppedController.signal

  /**
   * Count work until it settles.
   * @param work - the work.
   * @param wait - how long {@link close} waits for it.
   * @returns the same work.
   */
  track<T>(work: Promise<T>, wait: ClosingWait = 'none'): Promise<T> {
    const settled = work.then(() => undefined, () => undefined)
    this.running.set(settled, wait)
    void settled.then(() => { this.running.delete(settled) })
    return work
  }

  /** Whether counted work runs now. */
  get busy(): boolean {
    return this.running.size > 0
  }

  /**
   * Wait for work that is not counted, such as the notes to the agents, so {@link close} does not wait for it.
   * @param work - the work, which goes on when the wait ends first.
   * @param waitMs - the most milliseconds to wait.
   * @returns a promise that settles once the work does, `waitMs` passed, or {@link closing} aborted.
   */
  async waitFor(work: Promise<unknown>, waitMs: number): Promise<void> {
    if (this.closing.aborted) return
    const over = Promise.withResolvers<void>()
    const end = (): void => { over.resolve() }
    const timer = setTimeout(end, waitMs)
    this.closing.addEventListener('abort', end, { once: true })
    try {
      await Promise.race([work, over.promise])
    } finally {
      clearTimeout(timer)
      this.closing.removeEventListener('abort', end)
    }
  }

  /**
   * Wait until no counted work runs, including work that the work running now starts.
   * @returns a promise that settles once none runs.
   */
  async idle(): Promise<void> {
    await this.settled(['none', 'bounded', 'whole'])
  }

  /**
   * End the counted work and wait until none runs.
   * @param waitMs - the most milliseconds to wait for `bounded` work before its Git commands end.
   * @returns a promise that settles once no counted work runs.
   */
  async close(waitMs: number): Promise<void> {
    this.closingController.abort()
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<void>((settle) => { timer = setTimeout(settle, waitMs) })
    await Promise.race([this.settled(['bounded']), late])
    clearTimeout(timer)
    await this.settled(['whole'])
    this.stoppedController.abort()
    await this.idle()
  }

  private async settled(waits: readonly ClosingWait[]): Promise<void> {
    for (;;) {
      const running = [...this.running].flatMap(([work, wait]) => waits.includes(wait) ? [work] : [])
      if (running.length === 0) return
      await Promise.all(running)
    }
  }
}

/** A Session's open turn in a project. */
interface OpenTurn {
  readonly turn: number
  /** The version saved when it started, once saved. */
  start: StoredVersion | undefined
  /** The first line of its prompt, once logged. */
  label: string
}

/** A game project whose versions this computer keeps. */
export class Project {
  private queue: Promise<unknown> = Promise.resolve()
  /** The queued work running now that writes the project's files, settled once it ends. */
  private writes: Promise<void> | undefined
  /** Open turns by Session id. */
  readonly turns = new Map<string, OpenTurn>()
  /**
   * When a turn, a version, or a connected agent's game tool call last happened in it, in milliseconds since the epoch.
   */
  lastActivity = 0
  /** When the app last showed its history or status. */
  lastViewed = 0
  /** When its old versions were last pruned. */
  lastPrune = 0

  /**
   * @param directory - the project folder, with links resolved.
   * @param id - the project's id.
   * @param store - its version store.
   * @param work - the work of the plugin's lifetime, which counts the store's work and ends it.
   */
  constructor(readonly directory: string, readonly id: ProjectId, readonly store: VersionStore, private readonly work: Work) {}

  /** Whether an agent turn is running in it. */
  get busy(): boolean {
    return this.turns.size > 0
  }

  /**
   * Run work on the project's store after the work queued before it.
   * @param operation - the work.
   * @returns its result.
   */
  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.work.track(this.queue.then(operation))
    this.queue = result.catch(() => undefined)
    return result
  }

  /**
   * Run work on the project's store that writes the project's files, such as a restore, after the work queued before
   * it; a turn whose starting version took too long waits for it ({@link writing}). Work that began is never cut short
   * as the app closes, which would leave half of the files, and work that did not begin by then never does.
   * @param operation - the work.
   * @returns its result.
   */
  write<T>(operation: () => Promise<T>): Promise<T> {
    return this.run(async () => {
      this.work.closing.throwIfAborted()
      const running = this.work.track(operation(), 'whole')
      const writes = running.then(() => undefined, () => undefined)
      this.writes = writes
      try {
        return await running
      } finally {
        if (this.writes === writes) this.writes = undefined
      }
    })
  }

  /**
   * The end of the work that writes the project's files now; queued work that writes them refuses to start while a turn
   * runs.
   * @returns a promise that settles once none runs.
   */
  writing(): Promise<void> {
    return this.writes ?? Promise.resolve()
  }
}

/** A folder whose versions this computer does not keep, and why. */
export interface Unavailable {
  readonly state: Exclude<HistoryState, 'on'>
}

/** What a restore, an undo, or an applied version did: the version restored, the version saved after it, and the files. */
export interface RestoreResult extends RestoreOutcome {
  /** The version restored, or the version that ended the undone turn. */
  readonly target: StoredVersion
  /** The newest version afterwards. */
  readonly version: StoredVersion
}

/** A store's record of the folder it serves. */
interface FolderBinding {
  readonly id: ProjectId
  readonly directory: string
  /** For a copy that keeps the identity file of the project it copies, that project's id. */
  readonly copyOf: ProjectId | undefined
}

/**
 * A folder that keeps no versions because a count of its files found it too large, or too large for its disk's free
 * space, as of that count.
 */
interface Counted {
  readonly state: 'too-large' | 'no-space'
  /** When the files were counted, in milliseconds since the epoch. */
  readonly at: number
  /** The id of the folder's project. */
  readonly id: ProjectId
  /** The bytes of the files its first version would hold. */
  readonly bytes: number
}

/** Files of a store's newest version looked for in a folder without an identity file, to tell whether it still serves it. */
const FOLDER_CHECK_FILES = 200

const COMMIT = /^[0-9a-f]{40}$/u
const DeviceFile = z.object({ format: z.literal(1), id: z.uuid(), name: z.string().min(1) })
const FolderFile = z.object({ format: z.literal(1), path: z.string().min(1), copyOf: z.uuid().optional() })
const ApplyingFile = z.discriminatedUnion('format', [
  z.object({ format: z.literal(1), version: z.string().regex(COMMIT) }),
  // `from`: the store's newest version when the apply began, absent when it had none.
  z.object({ format: z.literal(2), version: z.string().regex(COMMIT), from: z.string().regex(COMMIT).optional() }),
])

/** The game projects this computer keeps versions of. */
export class ProjectHistory {
  private readonly projects = new Map<string, Promise<Project | Unavailable>>()
  /** The folders whose last count kept them from versions, by folder. */
  private readonly counted = new Map<string, Counted>()
  /** The listing of a folder's files through the scratch store, which lists one folder at a time. */
  private scanning: Promise<unknown> = Promise.resolve()
  private devicePromise: Promise<Device> | undefined

  /** @param options - what the history needs. */
  constructor(readonly options: HistoryOptions) {}

  /**
   * This computer's id and name, made on first use.
   * @returns the device.
   */
  device(): Promise<Device> {
    this.devicePromise ??= this.loadDevice()
    return this.devicePromise
  }

  /**
   * Open a folder's project: give it an id when it has none, open its store, and finish a restore a crash cut short. A
   * folder whose files a count found too many or too large, or too large for the disk's free space, answers as that
   * count found until `recountMs` passed, unless the disk has room for them now.
   * @param directory - an absolute folder.
   * @returns the project, or why the folder has no history.
   */
  async open(directory: string): Promise<Project | Unavailable> {
    let real: string
    try {
      real = await realpath(directory)
    } catch {
      // The folder is gone: it has no history to open.
      return { state: 'not-a-project' }
    }
    const counted = this.counted.get(real)
    if (counted !== undefined && Date.now() - counted.at < this.options.recountMs) {
      // Counting a folder's files takes long, so a folder that the last count kept from versions is counted again only
      // later; its disk's free space is read now. A disk that cannot be read counts the files again.
      if (counted.state === 'too-large' || !await this.hasRoom(counted.id, counted.bytes).catch(() => true)) return { state: counted.state }
    }
    let opened = this.projects.get(real)
    if (opened === undefined) {
      opened = this.options.work.track(this.load(real))
      this.projects.set(real, opened)
      // A folder that is not a project now may become one, and a failed open may succeed later.
      void opened.then((result) => {
        if (!(result instanceof Project)) this.projects.delete(real)
      }, () => this.projects.delete(real))
    }
    return await opened
  }

  /**
   * The projects opened so far.
   * @returns them.
   */
  async opened(): Promise<Project[]> {
    const results = await Promise.allSettled([...this.projects.values()])
    return results.flatMap(result => result.status === 'fulfilled' && result.value instanceof Project ? [result.value] : [])
  }

  /**
   * Save a version of a project's files now, unless they equal its newest version's.
   * @param project - the project.
   * @param meta - what the version records besides the computer.
   * @param options - `force` saves a version even when the files are unchanged; `signal` ends the Git commands that
   * read the files and write the version.
   * @returns the newest version afterwards and whether this call saved it, or undefined when it failed.
   */
  async snapshot(
    project: Project, meta: Omit<VersionMeta, 'deviceId' | 'deviceName' | 'head'>,
    options: { readonly force?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<{ readonly version: StoredVersion; readonly created: boolean }> {
    const device = await this.device()
    const head = await project.store.projectHead()
    const fields = { ...meta, deviceId: device.id, deviceName: device.name, ...(head === undefined ? {} : { head }) }
    const result = await project.store.snapshot(fields, options)
    if (result.created) project.lastActivity = Date.now()
    return result
  }

  /**
   * Record that a Session's turn started in a project and queue its starting version, waiting at most
   * `turnStartWaitMs` for it, as behind other work on the store or a Git that does not finish. Past that wait, the
   * version is cancelled, or skipped once its turn in the queue comes, and the turn keeps no starting version, so it
   * cannot be undone; work that writes the project's files and already runs is still waited for.
   * @param project - the project.
   * @param sessionId - the Session.
   * @param turn - the turn's number.
   * @returns a promise that settles once the version is saved, failed, or given up.
   */
  async turnStarted(project: Project, sessionId: string, turn: number): Promise<void> {
    const open: OpenTurn = { turn, start: undefined, label: '' }
    project.turns.set(sessionId, open)
    project.lastActivity = Date.now()
    const late = new AbortController()
    const saved = project.run(async () => {
      late.signal.throwIfAborted()
      const { version } = await this.snapshot(project, { kind: 'turn-start', label: '', sessionId, turn }, { signal: late.signal })
      // A version that finished once the wait was over may hold changes of the turn's tools, so it does not start it.
      if (!late.signal.aborted) open.start = version
    }).catch((error: unknown) => {
      // A version given up was reported when the wait ended, and one that the app closed during is no failure.
      if (!late.signal.aborted && !this.options.work.stopped.aborted) this.options.warn(`project-history: the version at the start of turn ${String(turn)} in ${project.directory} was not saved: ${messageOf(error)}`)
    })
    let timer: NodeJS.Timeout | undefined
    const waited = new Promise<'late'>((settle) => { timer = setTimeout(() => { settle('late') }, this.options.turnStartWaitMs) })
    try {
      if (await Promise.race([saved, waited]) !== 'late' || open.start !== undefined) return
    } finally {
      clearTimeout(timer)
    }
    late.abort()
    this.options.warn(`project-history: the version at the start of turn ${String(turn)} in ${project.directory} took longer than ${String(this.options.turnStartWaitMs)} ms, so the turn runs without one and cannot be undone`)
    // A restore or another computer's version that writes the files now ends before the turn's tools run.
    await project.writing()
  }

  /**
   * Record the first line of a turn's prompt as its label.
   * @param project - the project.
   * @param sessionId - the Session.
   * @param text - the prompt's text.
   */
  prompted(project: Project, sessionId: string, text: string): void {
    const open = project.turns.get(sessionId)
    if (open !== undefined && open.label === '') open.label = firstLine(text)
  }

  /**
   * Record that a Session's turn ended and queue its ending version.
   * @param project - the project.
   * @param sessionId - the Session.
   * @param turn - the turn's number.
   * @returns the version saved, or undefined when the turn was unknown or saving failed.
   */
  async turnEnded(project: Project, sessionId: string, turn: number): Promise<StoredVersion | undefined> {
    const open = project.turns.get(sessionId)
    if (open === undefined || open.turn !== turn) return undefined
    project.lastActivity = Date.now()
    // The Session's next turn may start before this queued work runs; only this turn's entry goes.
    const close = (): void => {
      if (project.turns.get(sessionId) === open) project.turns.delete(sessionId)
    }
    try {
      return await project.run(async () => {
        close()
        const start = open.start
        // A version that another Session's turn saved meanwhile may hold this turn's changes; the turn still gets a
        // version of its own, so an undo of either turn sees that both ran at once.
        const latest = await project.store.latest()
        const force = start !== undefined && latest !== undefined && latest.id !== start.id
        return (await this.snapshot(project, {
          kind: 'turn', label: open.label, sessionId, turn, ...(start === undefined ? {} : { turnStart: start.id }),
        }, { force })).version
      })
    } catch (error) {
      close()
      this.options.warn(`project-history: the version at the end of turn ${String(turn)} in ${project.directory} was not saved: ${messageOf(error)}`)
      return undefined
    }
  }

  /**
   * Put a version's files, or some of them, into the project folder, after saving the current files as a version. The
   * folder's identity file stays as it is.
   * @param project - the project.
   * @param id - the version to restore.
   * @param paths - the files to restore; all when omitted.
   * @returns the restored version, the version saved after the restore, the files that changed, and the files no
   * version held that were moved out of the way.
   * @throws Error `busy` while a turn runs in the project; `unknown-version` when the store lacks the version.
   */
  async restore(project: Project, id: string, paths?: readonly string[]): Promise<RestoreResult> {
    return await project.write(async () => {
      if (project.busy) throw new HistoryError('busy')
      const target = await project.store.get(id)
      if (target === undefined) throw new HistoryError('unknown-version')
      await this.snapshot(project, { kind: 'timer', label: '' })
      const outcome = await this.keepingIdentity(project, () => project.store.restore(target, paths))
      const { version } = await this.snapshot(project, { kind: 'restore', label: target.label }, { force: outcome.changed.length > 0 })
      return { target, version, ...outcome }
    })
  }

  /**
   * Undo the changes of the turn a version ended, after saving the current files as a version. A file that a turn of
   * another Session changed while this turn ran is a conflict, since the turn's versions hold that turn's changes too.
   * The folder's identity file stays as it is.
   * @param project - the project.
   * @param id - the version that ended the turn.
   * @returns the turn's version, the version saved after the undo, the files that changed, and the files no version
   * held that were moved out of the way.
   * @throws Error `busy` while a turn runs in the project; `unknown-version` when the store lacks the turn's
   * versions; {@link UndoConflictError} when files changed after the turn in ways the undo cannot combine.
   */
  async undoTurn(project: Project, id: string): Promise<RestoreResult> {
    return await project.write(async () => {
      if (project.busy) throw new HistoryError('busy')
      const end = await project.store.get(id)
      const start = end?.turnStart === undefined ? undefined : await project.store.get(end.turnStart)
      if (end === undefined || start === undefined) throw new HistoryError('unknown-version')
      await this.snapshot(project, { kind: 'timer', label: '' })
      const refused = await this.otherTurnsFiles(project, start, end)
      const outcome = await this.keepingIdentity(project, () => project.store.applyChange(end, start, refused))
      const { version } = outcome.changed.length === 0
        ? { version: await project.store.latest() ?? end }
        : await this.snapshot(project, { kind: 'undo', label: end.label })
      return { target: end, version, ...outcome }
    })
  }

  /**
   * Put another computer's version into the project folder and make it the store's newest. The caller saves the
   * current files as a version first, inside the same queued work. When the restore fails, the folder's files go back
   * to that version; a crash leaves `applying.json`, which {@link resumeApplying} reads. The folder's identity file
   * stays as it is.
   * @param project - the project.
   * @param version - the version, whose objects the store holds.
   * @returns the files that changed and the files no version held that were moved out of the way.
   */
  async apply(project: Project, version: StoredVersion): Promise<RestoreOutcome> {
    const marker = join(project.store.git.gitDir, 'applying.json')
    const before = await project.store.latest()
    await writeAtomic(marker, `${JSON.stringify({ format: 2, version: version.id, ...(before === undefined ? {} : { from: before.id }) })}\n`)
    let outcome: RestoreOutcome
    try {
      outcome = await this.keepingIdentity(project, () => project.store.restore(version))
    } catch (error) {
      if (before !== undefined) {
        try {
          await this.keepingIdentity(project, () => project.store.restore(before))
        } catch (rollback) {
          // The marker stays, so the next opening finishes or drops the apply after saving the files.
          this.options.warn(`project-history: ${project.directory} holds part of version ${version.id}, and putting the files back failed: ${messageOf(rollback)}`)
          throw error
        }
      }
      await rm(marker, { force: true })
      throw error
    }
    await project.store.setLatest(version)
    await rm(marker, { force: true })
    project.lastActivity = Date.now()
    return outcome
  }

  /**
   * Apply the change from one version to another onto the project folder's current files, as combining another
   * computer's version does, keeping the folder's identity file as it is. The caller saves the current files as a
   * version first, inside the same queued work.
   * @param project - the project.
   * @param from - the version the change starts from.
   * @param to - the version the change leads to.
   * @returns the files that changed and the files no version held that were moved out of the way.
   * @throws {@link UndoConflictError} when a file differs in a way that cannot be combined with the change.
   */
  async applyChange(project: Project, from: StoredVersion, to: StoredVersion): Promise<RestoreOutcome> {
    return await this.keepingIdentity(project, () => project.store.applyChange(from, to))
  }

  /**
   * Finish or drop an apply of another computer's version that a crash cut short, as `applying.json` records it. The
   * folder's files are saved as a version first; the apply finishes only when the store's newest version is still the
   * one the apply began from and every file that differs from it already is as the applied version holds it.
   * @param project - the project.
   */
  async resumeApplying(project: Project): Promise<void> {
    const marker = join(project.store.git.gitDir, 'applying.json')
    const text = await readFile(marker, 'utf8').catch(() => undefined)
    if (text === undefined) return
    await project.write(async () => {
      const parsed = ApplyingFile.safeParse(safeJson(text))
      const target = parsed.success ? await project.store.get(parsed.data.version) : undefined
      const from = await project.store.latest()
      const began = parsed.success && parsed.data.format === 2 ? parsed.data.from : from?.id
      if (target === undefined || from === undefined || from.id !== began) {
        await rm(marker, { force: true })
        return
      }
      const { version: now } = await this.snapshot(project, { kind: 'timer', label: '' })
      if (now.id !== from.id && !await project.store.changedToward(from, now, target)) {
        this.options.warn(`project-history: an apply of version ${target.id} to ${project.directory} was cut short, and the files changed since; they stay as they are`)
        await rm(marker, { force: true })
        return
      }
      await this.keepingIdentity(project, () => project.store.restore(target))
      await project.store.setLatest(target)
      await rm(marker, { force: true })
    })
  }

  /**
   * Prune and compact a project's store once a day and at its first sync of each run; a compaction that the disk lacked
   * room for, or that the app closed during, stays due.
   * @param project - the project.
   * @param keep - versions to keep regardless, such as the one this computer last synced.
   * @param now - the current time.
   */
  async maintain(project: Project, keep: ReadonlySet<string>, now: number): Promise<void> {
    const { closing } = this.options.work
    if (closing.aborted || now - project.lastPrune < 24 * 60 * 60 * 1000) return
    project.lastPrune = now
    await project.run(async () => {
      await project.store.prune(this.options.retention, keep, now)
      if (!await project.store.compactDue()) return
      // Compacting writes the store's files again before it deletes the old ones.
      if (await this.hasRoom(project.id, await project.store.objectBytes())) await project.store.compact(closing)
    })
  }

  /**
   * Whether the disk of a project's store has room for more bytes and keeps `minFreeBytes` free after them.
   * @param id - the project's id; its store's folder exists.
   * @param bytes - the bytes to write.
   * @returns whether they fit.
   */
  async hasRoom(id: ProjectId, bytes: number): Promise<boolean> {
    const disk = await statfs(this.storeDir(id))
    return bytes + this.options.minFreeBytes <= disk.bavail * disk.bsize
  }

  /**
   * Bind a project folder that a download made to its store.
   * @param directory - the folder.
   * @param id - the project's id.
   * @returns the project.
   */
  async adoptFolder(directory: string, id: ProjectId): Promise<Project> {
    const real = await realpath(directory)
    await this.writeFolder(id, real, undefined)
    this.projects.delete(real)
    this.counted.delete(real)
    const opened = await this.open(real)
    if (!(opened instanceof Project)) throw new Error(`${directory} did not open as a game project: ${opened.state}`)
    return opened
  }

  /**
   * The projects whose stores this computer holds, with the folders they last served.
   * @returns each project's id and folder and, for a copy that keeps the identity file of the project it copies, that
   * project's id.
   */
  async known(): Promise<FolderBinding[]> {
    let entries: string[]
    try {
      entries = await readdir(join(this.options.dataRoot, 'stores'))
    } catch {
      // No stores folder yet: no project has a store.
      return []
    }
    const known: FolderBinding[] = []
    for (const entry of entries) {
      if (!/^[0-9a-f-]{36}$/u.test(entry)) continue
      const binding = await this.bindingOf(brandString<ProjectId>(entry))
      if (binding !== undefined) known.push(binding)
    }
    return known
  }

  /**
   * Whether a game project folder holds a file that a version would keep, listed without writing into the folder or
   * making a store for its project: an empty folder, or one whose entries `excludes` and the ignore rules all leave out,
   * holds none, and neither does a folder that is no game project or is a read-only copy; a file over `maxFileBytes`
   * counts. Git lists the files through the scratch store `<dataRoot>/scan/`, which has no index, one folder at a time.
   * @param directory - an absolute folder.
   * @returns whether it holds such a file; false while Git is missing.
   */
  async holdsFiles(directory: string): Promise<boolean> {
    if (await isReadOnlyCopy(directory) || !await isGameProject(directory)) return false
    // An unreadable folder holds nothing a version may keep.
    if ((await readdir(directory).catch(() => [])).length === 0) return false
    const git = await this.options.git()
    if (git === undefined) return false
    const listing = this.scanning.then(async () => {
      const store = await this.storeOf(git, join(this.options.dataRoot, 'scan'), directory)
      return await store.holdsNewFiles()
    })
    this.scanning = listing.catch(() => undefined)
    return await this.options.work.track(listing)
  }

  /**
   * Give a project a new id and another account's fingerprint, keeping its versions: the store moves to the new id,
   * and its sync record, which belongs to the old id, is deleted.
   * @param project - the project; no turn may run in it.
   * @param account - the fingerprint of the account it now belongs to.
   * @returns the project under its new id.
   * @throws {@link HistoryError} `busy` while a turn runs in the project.
   */
  async rekey(project: Project, account: string): Promise<Project> {
    const id = newProjectId()
    await project.write(async () => {
      if (project.busy) throw new HistoryError('busy')
      await writeProjectFile(project.directory, { id, account })
      await rm(join(this.storeDir(project.id), 'sync.json'), { force: true })
      await mkdir(join(this.options.dataRoot, 'stores'), { recursive: true })
      await rename(this.storeDir(project.id), this.storeDir(id))
      // A copy that kept the identity file of the project it copies holds its own now.
      const binding = await this.bindingOf(id)
      if (binding?.copyOf !== undefined) await this.writeFolder(id, binding.directory, undefined)
    })
    this.projects.delete(project.directory)
    const opened = await this.open(project.directory)
    if (!(opened instanceof Project)) throw new Error(`${project.directory} did not open as a game project: ${opened.state}`)
    // The version the account gets first holds the new identity file.
    await opened.run(() => this.snapshot(opened, { kind: 'timer', label: '' }))
    return opened
  }

  /**
   * Mark a downloaded project, whose first conversation gets the hand-off note.
   * @param project - the project.
   */
  async markHandoff(project: Project): Promise<void> {
    await writeAtomic(join(this.storeDir(project.id), HANDOFF_FILE), `${JSON.stringify({ format: 1, at: Date.now() })}\n`)
  }

  /**
   * Take a downloaded project's hand-off mark: true for exactly one caller, which then tells its conversation.
   * @param project - the project.
   * @returns whether the project held the mark.
   */
  async takeHandoff(project: Project): Promise<boolean> {
    try {
      await unlink(join(this.storeDir(project.id), HANDOFF_FILE))
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  /**
   * The folder of a project's version store and sync record.
   * @param id - the project's id.
   * @returns the folder under the data root, which need not exist.
   */
  storeDir(id: ProjectId): string {
    return join(this.options.dataRoot, 'stores', id)
  }

  /**
   * Open a project's store over another folder, as a download fills a temporary folder.
   * @param id - the project's id.
   * @param workTree - the folder.
   * @returns the store.
   */
  async openStore(id: ProjectId, workTree: string): Promise<VersionStore> {
    return await this.openStoreIn(this.storeDir(id), workTree)
  }

  /**
   * Open a store in a folder of the caller's over another folder, as a read-only copy of a game fills a temporary
   * folder from a store that is deleted afterwards.
   * @param storeDir - the store's Git folder.
   * @param workTree - the folder.
   * @returns the store.
   */
  async openStoreIn(storeDir: string, workTree: string): Promise<VersionStore> {
    const git = await this.options.git()
    if (git === undefined) throw new HistoryError('git-missing')
    return await this.storeOf(git, storeDir, workTree)
  }

  /** Open a store with this history's excludes and limits, whose Git commands end as the app closes. */
  private async storeOf(git: string, storeDir: string, workTree: string): Promise<VersionStore> {
    return await VersionStore.open(git, storeDir, workTree, this.options.excludes, this.options.limits, this.options.work.stopped)
  }

  private async load(directory: string): Promise<Project | Unavailable> {
    if (await isReadOnlyCopy(directory)) return { state: 'read-only-copy' }
    if (!await isGameProject(directory)) return { state: 'not-a-project' }
    const git = await this.options.git()
    if (git === undefined) return { state: 'git-missing' }
    const file = await readProjectFile(directory)
    const bound = await this.bindingsOf(directory)
    let id: ProjectId
    let copyOf: ProjectId | undefined
    let ownFile = false
    const kept = file === undefined ? undefined : bound.find(binding => binding.id === file.id || binding.copyOf === file.id)
    if (file === undefined) {
      // A folder whose identity file is gone, as the user's own Git or a cleanup leaves it, keeps the id of the store
      // that last served it while it still holds that store's files; a new game where a deleted one was gets its own.
      const served = await this.stillServed(bound, directory, git)
      id = served?.id ?? newProjectId()
      copyOf = served?.copyOf
      ownFile = copyOf === undefined
    } else if (kept !== undefined) {
      id = kept.id
      copyOf = kept.copyOf
    } else {
      const holder = await this.folderOf(file.id)
      if (holder !== undefined && !await sameFolder(holder, directory) && await this.holds(holder, file.id)) {
        // A copy of a project folder that is still here: the copy becomes a project of its own. Inside a Git work tree
        // the identity file belongs to the user's repository, so the copy's store records whose copy it is instead.
        id = newProjectId()
        if (await inGitWorkTree(directory)) copyOf = file.id
        else ownFile = true
      } else {
        id = file.id
      }
    }
    if (ownFile) {
      const account = await this.options.account().catch(() => undefined)
      await writeProjectFile(directory, { id, ...(account === undefined ? {} : { account }) })
    }
    // The binding comes before the store and the count, so a folder that keeps no versions yet, as one too large or
    // too large for its disk, keeps its id and its one store each time it opens, also a copy whose identity file stays.
    await this.writeFolder(id, directory, copyOf)
    const store = await this.storeOf(git, this.storeDir(id), directory)
    if (await store.latest() === undefined) {
      const pending = await store.pendingFiles(this.options.maxProjectFiles, this.options.maxProjectBytes)
      let state: Counted['state'] | undefined
      if (pending.count > this.options.maxProjectFiles || pending.bytes > this.options.maxProjectBytes) state = 'too-large'
      else if (!await this.hasRoom(id, pending.bytes)) state = 'no-space'
      if (state !== undefined) {
        this.counted.set(directory, { state, at: Date.now(), id, bytes: pending.bytes })
        return { state }
      }
    }
    this.counted.delete(directory)
    const project = new Project(directory, id, store, this.options.work)
    try {
      await this.resumeApplying(project)
    } catch (error) {
      this.options.warn(`project-history: finishing an apply that was cut short in ${directory} failed: ${messageOf(error)}`)
    }
    return project
  }

  /**
   * Run a restore of the project folder's files and put its identity file back as it was, since a version may hold
   * another identity, such as the one a project had before it was backed up to another account.
   */
  private async keepingIdentity(project: Project, restore: () => Promise<RestoreOutcome>): Promise<RestoreOutcome> {
    const file = join(project.directory, ...PROJECT_FILE.split('/'))
    const before = await readFile(file, 'utf8').catch(() => undefined)
    const outcome = await restore()
    const after = await readFile(file, 'utf8').catch(() => undefined)
    if (after === before) return outcome
    if (before === undefined) {
      await rm(file, { force: true })
    } else {
      await mkdir(join(project.directory, STATE_DIR), { recursive: true })
      await writeAtomic(file, before)
    }
    return { ...outcome, changed: outcome.changed.filter(change => change.path !== PROJECT_FILE) }
  }

  /**
   * The files that turns of other Sessions changed while a turn ran, from the versions that started and ended them.
   * @param project - the project.
   * @param start - the version that started the turn.
   * @param end - the version that ended it.
   * @returns their paths.
   */
  private async otherTurnsFiles(project: Project, start: StoredVersion, end: StoredVersion): Promise<Set<string>> {
    const versions = await project.store.list()
    const byId = new Map(versions.map(version => [version.id, version]))
    const files = new Set<string>()
    for (const other of versions) {
      if (other.kind !== 'turn' || other.turnStart === undefined || other.sessionId === end.sessionId) continue
      const otherStart = byId.get(other.turnStart)
      if (otherStart === undefined || otherStart.createdAt >= end.createdAt || other.createdAt <= start.createdAt) continue
      for (const path of await project.store.changedPaths(otherStart, other)) files.add(path)
    }
    return files
  }

  /** The stores that last served a folder, by its identity on disk rather than its spelling. */
  private async bindingsOf(directory: string): Promise<FolderBinding[]> {
    const bound: FolderBinding[] = []
    for (const binding of await this.known()) if (await sameFolder(binding.directory, directory)) bound.push(binding)
    return bound
  }

  /**
   * Of the stores that last served a folder without an identity file, the one whose files it still holds: at least half
   * of a sample of its newest version's files, unless the store has no version. A folder that holds no game file yet, as
   * the Create game project dialog leaves it, is served by none.
   */
  private async stillServed(bound: readonly FolderBinding[], directory: string, git: string): Promise<FolderBinding | undefined> {
    if (bound.length === 0 || await isNewProjectFolder(directory)) return undefined
    for (const binding of bound) {
      const store = await this.storeOf(git, this.storeDir(binding.id), directory)
      const latest = await store.latest()
      if (latest === undefined) return binding
      const { checked, found } = await store.filesPresent(latest, FOLDER_CHECK_FILES)
      if (found * 2 >= checked) return binding
    }
    return undefined
  }

  private async folderOf(id: ProjectId): Promise<string | undefined> {
    return (await this.bindingOf(id))?.directory
  }

  private async bindingOf(id: ProjectId): Promise<FolderBinding | undefined> {
    const text = await readFile(join(this.storeDir(id), 'folder.json'), 'utf8').catch(() => undefined)
    if (text === undefined) return undefined
    const parsed = FolderFile.safeParse(safeJson(text))
    if (!parsed.success) return undefined
    const copyOf = parsed.data.copyOf === undefined ? undefined : brandString<ProjectId>(parsed.data.copyOf)
    return { id, directory: parsed.data.path, copyOf }
  }

  private async writeFolder(id: ProjectId, directory: string, copyOf: ProjectId | undefined): Promise<void> {
    await mkdir(this.storeDir(id), { recursive: true })
    const current = await this.bindingOf(id)
    if (current?.directory === directory && current.copyOf === copyOf) return
    const value = { format: 1, path: directory, ...(copyOf === undefined ? {} : { copyOf }) }
    await writeAtomic(join(this.storeDir(id), 'folder.json'), `${JSON.stringify(value)}\n`)
  }

  /** Whether a folder still holds the project with this id. */
  private async holds(directory: string, id: ProjectId): Promise<boolean> {
    try {
      return (await readProjectFile(directory))?.id === id
    } catch {
      // A damaged identity file in the other folder: it no longer holds the project.
      return false
    }
  }

  private async loadDevice(): Promise<Device> {
    const file = join(this.options.dataRoot, 'device.json')
    const text = await readFile(file, 'utf8').catch(() => undefined)
    const parsed = text === undefined ? undefined : DeviceFile.safeParse(safeJson(text))
    if (parsed?.success === true) return { id: parsed.data.id, name: parsed.data.name }
    const device = { id: randomUUID(), name: await computerName() }
    await mkdir(this.options.dataRoot, { recursive: true })
    await writeAtomic(file, `${JSON.stringify({ format: 1, ...device })}\n`)
    return device
  }
}

/** The message of each {@link HistoryError} code. */
const HISTORY_ERROR_MESSAGES = {
  'busy': 'An agent turn is running in this project; try again when it ends.',
  'unknown-version': 'This project has no such version.',
  'git-missing': 'No Git runs on this computer.',
} as const

/** A failure of a history operation that the Remote reports with its own code. */
export class HistoryError extends Error {
  override name = 'HistoryError'

  /** @param code - what failed. */
  constructor(readonly code: keyof typeof HISTORY_ERROR_MESSAGES) {
    super(HISTORY_ERROR_MESSAGES[code])
  }
}

/**
 * The version id type from a string the store checked.
 * @param id - a 40-character hexadecimal commit id.
 * @returns the branded id.
 */
export function versionId(id: string): VersionId {
  return brandString<VersionId>(id)
}

/** The computer's name: macOS's Computer Name, else the host name without its `.local` suffix. */
async function computerName(): Promise<string> {
  if (process.platform === 'darwin') {
    const name = await new Promise<string>((settle) => {
      execFile('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 2_000, encoding: 'utf8' }, (error, stdout) => {
        settle(error === null ? stdout.trim() : '')
      })
    })
    if (name !== '') return name
  }
  return hostname().replace(/\.local$/u, '') || 'This computer'
}

/** Whether two paths name one folder, as a folder renamed only in letter case or reached through a link is. */
async function sameFolder(first: string, second: string): Promise<boolean> {
  if (first === second) return true
  const [a, b] = await Promise.all([first, second].map(folder => stat(folder, { bigint: true }).catch(() => undefined)))
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino
}

/** Whether a folder is in a Git work tree: it or a folder above it holds `.git`. */
async function inGitWorkTree(directory: string): Promise<boolean> {
  for (let folder = directory; ; folder = dirname(folder)) {
    if (await lstat(join(folder, '.git')).then(() => true, () => false)) return true
    if (dirname(folder) === folder) return false
  }
}

function firstLine(text: string): string {
  return text.trim().split('\n', 1)[0]?.trim() ?? ''
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // Invalid JSON reads as a value no schema accepts.
    return undefined
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
