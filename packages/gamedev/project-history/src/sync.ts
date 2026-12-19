/**
 * Backup and sync of game projects through the signed-in account, which backs up every game project of this computer
 * while it is signed in, with no choice to turn backups off: a pass over all projects covers the projects with versions
 * here, the projects opened this run, and, while an account is signed in, the game projects of the app's Workspaces,
 * so a game that keeps no versions yet gets its first; a Workspace folder that has no identity file and holds no file
 * to keep, such as an empty one, gets nothing. A run's first pass over a project saves the files changed since its
 * newest version, as work done while the app was closed or outside its turns. A pass over a project uploads, as one
 * self-contained pack, the versions this computer saved that the account lacks, and then compares the version this
 * computer and the account last agreed on (the base) with this computer's newest version and the account's latest:
 * - when only this computer changed, its newest version becomes the account's latest while this computer holds the
 *   project;
 * - when only the account changed, its latest version is downloaded and put into the folder, after the current files
 *   are saved as a version, once no turn runs there;
 * - when both changed, the user chooses: keep this computer's version, use the account's, or combine them.
 * Versions saved while another computer holds the project upload as history and do not become the latest. Before a
 * turn, a catch-up reads the account and applies only the second case, packing and uploading nothing. A pack the site
 * refuses for the account's full storage or its size is deleted, and no pack is written again until one may fit. A
 * version that holds secrets, as an app saved before it kept them out of versions, never uploads: its files do, without
 * the secrets, as a new version. Each project's store keeps its sync record in `sync.json`; a project belongs to the
 * account whose fingerprint its identity file holds. All work on one project's sync runs in order, and so do passes
 * over all projects.
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import {
  AccountApiError, ProjectsApi,
  type AccountAccess, type AccountProject, type AccountSettings, type AccountVersion, type LeaseAnswer, type NewVersion,
  type PackUpload, type PlaytestCopy, type UploadedPart,
} from './account-api.ts'
import { HistoryError, Project, type ProjectHistory, type Work } from './history.ts'
import type { NoteCause } from './notes.ts'
import { DamagedProjectFile, markReadOnlyCopy, projectName, readProjectFile, writeProjectFile } from './project-file.ts'
import { writeAtomic, type RestoreOutcome, type StoredVersion, type VersionStore } from './store.ts'
import type {
  AccountProjectView, AccountProjectsView, BackupSettingsView, ChangedFileView, LatestVersionView, ProjectId,
  SyncChoice, SyncErrorCode, SyncView, VersionId,
} from './types.ts'

/** What the sync engine needs. */
export interface SyncOptions {
  /** The projects of this computer. */
  readonly history: ProjectHistory
  /** The folder of the temporary pack files. */
  readonly dataRoot: string
  /** The signed-in site, or undefined when no account is signed in or its ID is unknown. */
  readonly access: () => Promise<AccountAccess | undefined>
  /**
   * The folders of the app's Workspaces, which a pass over all projects opens while an account is signed in; reading
   * them never throws.
   */
  readonly folders: () => readonly string[]
  /** Milliseconds one API request may take. */
  readonly requestTimeoutMs: number
  /** Milliseconds the account's list of projects is reused before a pass reads it again. */
  readonly accountRefreshMs: number
  /**
   * Milliseconds after a project's last turn, version, or connected agent's game tool call, or its last view in the app,
   * during which this computer keeps holding it, so other computers show it open here.
   */
  readonly holdMs: number
  /** Most of the account's newest versions a download lists in History. */
  readonly downloadVersions: number
  /** The `fetch` to use. */
  readonly fetcher?: typeof fetch
  /** Report a failure that nothing waits for. */
  readonly warn: (message: string) => void
  /**
   * Tell the project's agents that its files changed because of a sync, which goes on once this settles; `outcome` also
   * names the files moved out of the way.
   */
  readonly filesChanged: (project: Project, cause: NoteCause, outcome: RestoreOutcome) => Promise<void>
  /** The work of the plugin's lifetime, which counts each project's sync work and downloads, and ends them. */
  readonly work: Work
}

/** Why a sync request failed, with the code the Remote reports. */
export class SyncError extends Error {
  override name = 'SyncError'

  /**
   * @param code - what failed.
   * @param message - what went wrong.
   * @param details - for `exists`, the folder; for `no-space`, the bytes needed, and for a download those available.
   * @param options - the cause.
   */
  constructor(
    readonly code: 'signed-out' | 'not-found' | 'no-base' | 'exists' | 'no-space',
    message: string,
    readonly details: { readonly path?: string; readonly needed?: number; readonly available?: number } = {},
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

const COMMIT = /^[0-9a-f]{40}$/u
const SHA256 = /^[0-9a-f]{64}$/u

/**
 * Milliseconds after which pack links are asked for again before the next pack downloads: the site signs them for an
 * hour.
 */
const LINK_REFRESH_MS = 45 * 60 * 1000

const RecordFile = z.object({
  format: z.literal(1),
  account: z.string(),
  base: z.string().regex(COMMIT).nullable(),
  since: z.number().int().nonnegative(),
  held: z.array(z.string().regex(COMMIT)),
  packs: z.array(z.string().regex(SHA256)),
  trashed: z.boolean().default(false),
  reported: z.string().optional(),
  named: z.string().optional(),
  restart: z.string().regex(SHA256).optional(),
  uploading: z.object({
    sha256: z.string().regex(SHA256),
    bytes: z.number().int().positive(),
    versions: z.array(z.string().regex(COMMIT)).min(1),
  }).optional(),
  refused: z.object({
    bytes: z.number().int().positive(),
    needed: z.number().int().nonnegative().optional(),
    status: z.number().int(),
    code: z.string(),
  }).optional(),
})

/**
 * A pack the site refused, as it would refuse the next: for the account's full storage (`storage_full`), until the
 * account has room for its bytes, and for its size, until the objects to pack hold fewer bytes than its own did.
 */
interface RefusedPack {
  readonly bytes: number
  /** The bytes of the objects in the pack before compression, when known. */
  readonly needed?: number | undefined
  /** The site's HTTP status and error code. */
  readonly status: number
  readonly code: string
}

/** A pack whose upload a pass began and did not finish: the next pass goes on with it before it packs newer versions. */
interface PendingPack {
  readonly sha256: string
  readonly bytes: number
  /** Its versions, oldest first. */
  readonly versions: readonly string[]
}

/** A project's sync record: what this computer knows the account holds of it. */
interface SyncRecord {
  /** The fingerprint of the account the record is for. */
  account: string
  /** The version this computer and the account last agreed on. */
  base: string | null
  /** Versions this computer saved before this time stay local. */
  since: number
  /** Versions in this store that the account holds. */
  held: Set<string>
  /** Packs whose objects this store holds: the ones it uploaded or downloaded. */
  packs: Set<string>
  /**
   * The account deleted the project: nothing uploads until the user restores it or backs it up again, so a project
   * deleted on another computer does not return once the account purges it.
   */
  trashed: boolean
  /** The status last reported to the account, as JSON. */
  reported: string | undefined
  /** The folder name this computer last gave the account as the project's name. */
  named: string | undefined
  /**
   * A pack whose multipart upload may hold parts that differ from it, read from its file while the file changed: its
   * next upload starts over.
   */
  restart: string | undefined
  /** The pack whose upload has not finished, kept in its file until it uploads. */
  uploading: PendingPack | undefined
  /** The last pack the site refused, whose file is deleted; no pack is written while it would be refused again. */
  refused: RefusedPack | undefined
}

/** The account's settings and projects, as one pass reads them. */
interface AccountState {
  readonly token: string
  readonly readAt: number
  readonly settings: AccountSettings
  readonly projects: Map<string, AccountProject>
}

/** A pack the account holds, with a link the site signed. */
interface PackLink {
  readonly sha256: string
  readonly bytes: number
  readonly url: string
}

/** The signed-in account: its access, its API, and its state. */
interface AccountContext {
  readonly access: AccountAccess & { readonly account: string }
  readonly api: ProjectsApi
  readonly state: AccountState
}

/** Backup and sync of this computer's game projects through the signed-in account. */
export class SyncEngine {
  private readonly views = new Map<string, SyncView>()
  private readonly queues = new Map<string, Promise<unknown>>()
  /** Aborted as the app closes: requests, packing, uploads, downloads, and passes end, and the next run goes on. */
  private readonly closing: AbortSignal
  private state: AccountState | undefined
  private registered: string | undefined
  private passing: Promise<void> | undefined
  /** The projects whose files a pass of this run saved, as work done while the app was closed or outside its turns. */
  private readonly checked = new Set<string>()
  /** The projects whose pack is written or sent now, by id. */
  private readonly uploading = new Set<string>()
  /** For each project, by id, what ends the waits of the catch-ups before turns, which end once a pack uploads. */
  private readonly catchingUp = new Map<string, Set<() => void>>()
  private readonly downloads = new Map<string, Promise<string>>()
  /** For each project, by id, the failure the log named last, which it names again only after a pass ended well. */
  private readonly logged = new Map<string, string>()

  /** @param options - what the engine needs. */
  constructor(private readonly options: SyncOptions) {
    this.closing = options.work.closing
  }

  /**
   * A project's sync state from its last pass.
   * @param project - the project.
   * @returns the state, or undefined before its first pass.
   */
  view(project: Project): SyncView | undefined {
    return this.views.get(project.id)
  }

  /**
   * Which of a project's versions the account holds, and its latest, as this computer last learned them.
   * @param project - the project.
   * @returns the versions the account holds and the id of its latest; empty while no account is signed in.
   */
  async backup(project: Project): Promise<{ readonly held: ReadonlySet<string>; readonly current: string | null }> {
    const access = await this.options.access()
    if (access?.account === undefined) return { held: new Set(), current: null }
    const record = await this.record(project.id, access.account)
    const current = this.state?.token === access.token ? this.state.projects.get(project.id)?.current?.id ?? null : null
    return { held: record.held, current }
  }

  /**
   * Sync every project of this computer once, one after another; a call during a pass returns that pass.
   * @returns a promise that settles when the pass ends.
   */
  passAll(): Promise<void> {
    this.passing ??= this.passAllNow().finally(() => { this.passing = undefined })
    return this.passing
  }

  /**
   * Sync one project now, after the sync work queued for it.
   * @param project - the project.
   * @returns its state afterwards.
   */
  sync(project: Project): Promise<SyncView> {
    return this.queue(project, () => this.pass(project, false))
  }

  /**
   * Hold a project because work started on it here: the user's own prompt takes it from a computer that is active in
   * it, while other turns, such as scheduled ones, leave it to that computer.
   * @param project - the project.
   * @param take - whether to take it from an active computer.
   */
  claim(project: Project, take: boolean): void {
    void this.queue(project, async () => {
      const context = await this.context(false)
      if (context === undefined) return
      const record = await this.record(project.id, context.access.account)
      const remote = context.state.projects.get(project.id)
      if (record.trashed || remote === undefined || remote.deleted_at !== null) return
      const device = await this.options.history.device()
      const answer = await this.lease(context.api, project.id, device.id, take)
      if (!answer.granted) this.views.set(project.id, heldElsewhere(answer.holder))
      else if (this.views.get(project.id)?.state === 'held-elsewhere') this.views.set(project.id, { state: 'up-to-date' })
    }).catch((error: unknown) => {
      if (!this.closing.aborted) this.options.warn(`project-history: holding ${project.directory} failed: ${messageOf(error)}`)
    })
  }

  /**
   * Before a turn starts in a project, read the account and, when only the account changed since this computer and the
   * account last agreed, put its latest version in the files the turn works on, after the sync work queued for the
   * project; packs and uploads nothing, which later passes do. Waits at most `waitMs`, and not at all while the
   * project's pack is written or sent, as that may take long: once the wait ends, the files stay as they are, and a
   * later pass brings the newer version.
   * @param project - the project.
   * @param waitMs - the most milliseconds to wait.
   */
  async catchUp(project: Project, waitMs: number): Promise<void> {
    if (this.uploading.has(project.id)) return
    const over = new AbortController()
    let stop = (): void => undefined
    const waited = new Promise<void>((settle) => { stop = () => { settle() } })
    const timer = setTimeout(stop, waitMs)
    let stops = this.catchingUp.get(project.id)
    if (stops === undefined) {
      stops = new Set()
      this.catchingUp.set(project.id, stops)
    }
    stops.add(stop)
    try {
      await Promise.race([this.queue(project, () => this.catchUpNow(project, over.signal)), waited])
    } finally {
      clearTimeout(timer)
      over.abort()
      stops.delete(stop)
      if (stops.size === 0) this.catchingUp.delete(project.id)
    }
  }

  /**
   * Take a project from the computer that holds it, then sync it.
   * @param project - the project.
   * @returns its state afterwards.
   */
  takeOver(project: Project): Promise<SyncView> {
    return this.queue(project, async () => {
      const context = await this.requireContext()
      const device = await this.options.history.device()
      await this.lease(context.api, project.id, device.id, true)
      return await this.pass(project, true)
    })
  }

  /**
   * Settle a project that this computer and another changed since they last agreed.
   * @param project - the project.
   * @param choice - keep this computer's version, use the account's, or combine them.
   * @returns the state afterwards and the files that changed here.
   * @throws {@link SyncError} `no-base` to combine without a shared earlier version; {@link HistoryError} `busy`
   * while a turn runs in the project; `UndoConflictError` when the versions cannot be combined.
   */
  resolve(project: Project, choice: SyncChoice): Promise<{ readonly view: SyncView; readonly changed: readonly ChangedFileView[] }> {
    return this.queue(project, async () => {
      const context = await this.requireContext(true)
      const record = await this.record(project.id, context.access.account)
      const current = context.state.projects.get(project.id)?.current ?? null
      const device = await this.options.history.device()
      let outcome: RestoreOutcome = { changed: [], kept: undefined }
      if (current !== null) {
        switch (choice) {
          case 'keep-mine': {
            await this.lease(context.api, project.id, device.id, true)
            // The next pass makes this computer's newest version the latest in place of the account's.
            record.base = current.id
            await this.save(project.id, record)
            break
          }
          case 'use-latest': {
            const target = await this.fetchVersion(project.store, project.id, record, context.api, current)
            outcome = await project.write(async () => {
              if (project.busy) throw new HistoryError('busy')
              await this.options.history.snapshot(project, { kind: 'timer', label: '' })
              return await this.options.history.apply(project, target)
            })
            record.base = target.id
            await this.save(project.id, record)
            if (outcome.changed.length > 0 || outcome.kept !== undefined) {
              await this.options.filesChanged(project, syncCause(target), outcome)
            }
            break
          }
          case 'combine': {
            const base = record.base === null ? undefined : await project.store.get(record.base)
            if (base === undefined) throw new SyncError('no-base', 'This computer and the account share no earlier version to combine from.')
            const target = await this.fetchVersion(project.store, project.id, record, context.api, current)
            outcome = await project.write(async () => {
              if (project.busy) throw new HistoryError('busy')
              await this.options.history.snapshot(project, { kind: 'timer', label: '' })
              const combined = await this.options.history.applyChange(project, base, target)
              if (combined.changed.length > 0) await this.options.history.snapshot(project, { kind: 'sync', label: target.label })
              return combined
            })
            record.base = target.id
            await this.save(project.id, record)
            if (outcome.changed.length > 0 || outcome.kept !== undefined) {
              await this.options.filesChanged(project, syncCause(target), outcome)
            }
            break
          }
        }
      }
      return { view: await this.pass(project, true), changed: outcome.changed }
    })
  }

  /**
   * Back up a project again whose backup the account deleted for good, as a new project of the account; a project
   * whose backup is still in the account's trash stays deleted until it is restored.
   * @param project - the project.
   * @returns its state afterwards.
   */
  backUpAgain(project: Project): Promise<SyncView> {
    return this.queue(project, async () => {
      const context = await this.context(true)
      if (context === undefined) return { state: 'signed-out' }
      const record = await this.record(project.id, context.access.account)
      if (record.trashed && !context.state.projects.has(project.id)) {
        Object.assign(record, { trashed: false, base: null, since: 0, reported: undefined, refused: undefined })
        record.held.clear()
        record.packs.clear()
        await this.dropUpload(project.id, record)
        await this.save(project.id, record)
      }
      return await this.pass(project, false)
    })
  }

  /**
   * Delete a project from the account, which keeps it in its trash until the purge, or restore it from the trash. A
   * deleted project uploads nothing from any computer, and this computer keeps its copy and its versions.
   * @param id - the project's id.
   * @param deleted - whether to delete it or restore it.
   * @throws {@link SyncError} `signed-out`; `not-found` when the account lacks the project, or its trash period ended.
   */
  async trash(id: ProjectId, deleted: boolean): Promise<void> {
    const context = await this.requireContext(true)
    if (!context.state.projects.has(id)) throw new SyncError('not-found', 'The account holds no such game.')
    let updated: AccountProject
    try {
      updated = deleted ? await context.api.trash(id) : await context.api.restore(id)
    } catch (error) {
      if (error instanceof AccountApiError && error.status === 404) throw new SyncError('not-found', 'The account no longer holds this game.', {}, { cause: error })
      throw error
    }
    context.state.projects.set(id, updated)
    const directory = (await this.localFolders()).get(id)
    const project = directory === undefined ? undefined : await this.options.history.open(directory)
    if (!(project instanceof Project)) return
    await this.queue(project, async () => {
      const record = await this.record(id, context.access.account)
      record.trashed = deleted
      if (deleted) await this.dropUpload(id, record)
      await this.save(id, record)
      this.views.set(id, deleted ? deletedView(updated) : await this.pass(project, false))
    })
  }

  /**
   * Make a project that belongs to another account a project of the signed-in account: a new id, so the other
   * account's copy stays its own, and the signed-in account's fingerprint.
   * @param project - the project.
   * @returns the project under its new id.
   */
  adoptCopy(project: Project): Promise<Project> {
    return this.options.work.track(this.adoptCopyNow(project))
  }

  private async adoptCopyNow(project: Project): Promise<Project> {
    const access = await this.options.access()
    if (access?.account === undefined) throw new SyncError('signed-out', 'Sign in to back up this game.')
    const copy = await this.options.history.rekey(project, access.account)
    this.views.delete(project.id)
    void this.sync(copy)
    return copy
  }

  /**
   * The signed-in account's backup storage.
   * @returns it; `signedIn` false when no account is signed in.
   */
  async settings(): Promise<BackupSettingsView> {
    const context = await this.context(true)
    if (context === undefined) return { signedIn: false, usedBytes: 0, pendingBytes: 0, quotaBytes: 0 }
    const { settings } = context.state
    return { signedIn: true, usedBytes: settings.used_bytes, pendingBytes: settings.pending_bytes, quotaBytes: settings.quota_bytes }
  }

  /**
   * The account's game projects, with where each is on this computer.
   * @returns them, newest first.
   */
  async accountProjects(): Promise<AccountProjectsView> {
    const context = await this.context(true)
    if (context === undefined) return { signedIn: false, projects: [] }
    const device = await this.options.history.device()
    const local = await this.localFolders()
    const projects: AccountProjectView[] = [...context.state.projects.values()]
      .sort((a, b) => b.updated_at - a.updated_at)
      .map(project => ({
        id: brandString<ProjectId>(project.id),
        name: project.name,
        bytes: project.bytes,
        latest: project.current === null ? null : latestView(project.current),
        directory: local.get(project.id) ?? null,
        deletedAt: project.deleted_at,
        purgeAt: project.purge_at,
        waiting: project.devices
          .filter(entry => entry.device_id !== device.id && entry.changed_since !== null)
          .map(entry => ({ deviceName: entry.device_name, bytes: entry.waiting_bytes, since: entry.changed_since ?? project.updated_at })),
      }))
    return { signedIn: true, projects }
  }

  /**
   * Download one of the account's projects into a new folder: `<parent>/<name>`, or `<name> 2` and so on when that
   * folder exists. The files arrive in a hidden folder beside it, which one rename makes the project.
   * @param id - the project's id.
   * @param parent - the folder that receives it.
   * @returns the project folder.
   * @throws {@link SyncError} `not-found` when the account lacks the project or a version of it; `exists` when this
   * computer already holds it; `no-space` when the disk lacks the space.
   */
  download(id: ProjectId, parent: string): Promise<string> {
    // One download of a project at a time: a second request while one runs gets its folder.
    let running = this.downloads.get(id)
    if (running === undefined) {
      running = this.options.work.track(this.downloadNow(id, parent)).finally(() => { this.downloads.delete(id) })
      this.downloads.set(id, running)
    }
    return running
  }

  private async downloadNow(id: ProjectId, parent: string): Promise<string> {
    const context = await this.requireContext(true)
    const remote = context.state.projects.get(id)
    if (remote === undefined || remote.deleted_at !== null || remote.current === null) {
      throw new SyncError('not-found', 'The account holds no version of this game.')
    }
    const here = (await this.localFolders()).get(id)
    if (here !== undefined) throw new SyncError('exists', `This game is already at ${here}.`, { path: here })
    await mkdir(parent, { recursive: true })
    // Packs and their unpacked files take about twice the account's bytes.
    const needed = remote.bytes * 2 + 64 * 1024 * 1024
    const disk = await statfs(parent)
    const available = disk.bavail * disk.bsize
    if (available < needed) throw new SyncError('no-space', 'The disk lacks the space this game needs.', { needed, available })
    const name = folderName(remote.name)
    const temporary = join(parent, `.${name}.download-${randomUUID().slice(0, 8)}`)
    await mkdir(temporary)
    const record = await this.record(id, context.access.account)
    let target: string
    try {
      const store = await this.options.history.openStore(id, temporary)
      const version = await this.fetchVersion(store, id, record, context.api, remote.current)
      await store.restore(version, undefined, this.closing)
      await store.setLatest(version)
      // The folder holds this project of this account, whichever identity the version's files hold.
      await writeProjectFile(temporary, { id, account: context.access.account })
      record.base = version.id
      record.since = Date.now()
      target = await this.moveToFreeName(temporary, parent, name)
      record.named = projectName(target)
    } catch (error) {
      await rm(temporary, { recursive: true, force: true })
      throw error
    }
    const project = await this.options.history.adoptFolder(target, id)
    await this.save(project.id, record)
    await this.options.history.markHandoff(project)
    this.views.set(id, { state: 'up-to-date' })
    return project.directory
  }

  /**
   * Download a read-only copy of a game project that the site lets this account open, also another account's, into a
   * new folder: `<parent>/<name>`, or `<name> 2` and so on when that folder exists. The project's current version
   * arrives in a hidden folder beside it through a store of its own, which is deleted afterwards, so the copy keeps no
   * history, belongs to no account, and is never backed up; its files are read-only ({@link markReadOnlyCopy}). Nothing
   * of the project changes on the site.
   * @param id - the project's id.
   * @param parent - the folder that receives it.
   * @returns the copy's folder.
   * @throws {@link SyncError} `signed-out` while no account is signed in; `not-found` when the site lets this account
   * open no copy of the project, or the project has no version; `no-space` when the disk lacks the space.
   */
  playtest(id: ProjectId, parent: string): Promise<string> {
    return this.options.work.track(this.playtestNow(id, parent))
  }

  private async playtestNow(id: ProjectId, parent: string): Promise<string> {
    const access = await this.options.access()
    if (access === undefined) throw new SyncError('signed-out', 'Sign in to WASD Engine to open a copy of a game.')
    const api = new ProjectsApi(access, this.options.requestTimeoutMs, this.closing, this.options.fetcher)
    let copy: PlaytestCopy
    try {
      copy = await api.playtest(id)
    } catch (error) {
      if (error instanceof AccountApiError && (error.status === 404 || error.status === 409)) {
        throw new SyncError('not-found', error.message, {}, { cause: error })
      }
      throw error
    }
    await mkdir(parent, { recursive: true })
    // Packs and their unpacked files take about twice the packs' bytes.
    const needed = copy.packs.reduce((sum, pack) => sum + pack.bytes, 0) * 2 + 64 * 1024 * 1024
    const disk = await statfs(parent)
    const available = disk.bavail * disk.bsize
    if (available < needed) throw new SyncError('no-space', 'The disk lacks the space this game needs.', { needed, available })
    const name = folderName(copy.project.name)
    const temporary = join(parent, `.${name}.copy-${randomUUID().slice(0, 8)}`)
    const storeDir = join(this.temporaryDir(), `copy-${randomUUID()}`)
    await mkdir(this.temporaryDir(), { recursive: true })
    await mkdir(temporary)
    try {
      const store = await this.options.history.openStoreIn(storeDir, temporary)
      const read = new Set<string>()
      await this.readPacks(store, api, copy.packs, async () => (await api.playtest(id)).packs, read, () => Promise.resolve())
      const present = await store.present([copy.version.id])
      if (present.length === 0 || !await store.complete(present, this.closing)) throw new Error(`The account's packs of this game lack its version ${copy.version.id}.`)
      await store.adopt(present)
      const version = await store.get(copy.version.id)
      if (version === undefined) throw new Error(`The account's packs of this game lack its version ${copy.version.id}.`)
      await store.restore(version, undefined, this.closing)
      await markReadOnlyCopy(temporary)
      return await realpath(await this.moveToFreeName(temporary, parent, name))
    } catch (error) {
      await rm(temporary, { recursive: true, force: true })
      throw error
    } finally {
      await rm(storeDir, { recursive: true, force: true })
    }
  }

  private async passAllNow(): Promise<void> {
    const projects = new Map<string, Project>()
    const known = (await this.options.history.known()).map(binding => binding.directory)
    // The Workspaces list the games worked on before this computer kept their versions, which back up while an account
    // is signed in; a pass while none is writes into no Workspace folder.
    const listed = await this.signedIn() === undefined ? [] : this.options.folders()
    for (const directory of [...known, ...listed]) {
      if (this.closing.aborted) return
      if (!known.includes(directory) && !await this.listedGame(directory)) continue
      const opened = await this.options.history.open(directory).catch(() => undefined)
      if (opened instanceof Project) projects.set(opened.id, opened)
    }
    for (const project of await this.options.history.opened()) projects.set(project.id, project)
    let refresh = true
    for (const project of projects.values()) {
      if (this.closing.aborted) return
      await this.queue(project, () => this.pass(project, refresh))
      refresh = false
    }
  }

  /**
   * Whether a pass opens a Workspace folder that no store here serves: one with an identity file, or a game project
   * that holds a file its first version would keep. An empty folder, as a new Workspace starts, gets no identity file or
   * store from a pass; a damaged identity file is reported when the folder opens.
   * @param directory - the folder.
   * @returns whether to open it.
   */
  private async listedGame(directory: string): Promise<boolean> {
    if (await readProjectFile(directory).then(file => file !== undefined, () => true)) return true
    return await this.options.history.holdsFiles(directory).catch((error: unknown) => {
      if (!this.closing.aborted) this.options.warn(`project-history: the files of ${directory} were not listed for the sync: ${messageOf(error)}`)
      return false
    })
  }

  /**
   * One pass over a project, then its daily pruning; the view it reaches is kept for {@link view}. A pass that the app
   * closes during ends where it is, with the view it had, and the next run's first pass goes on.
   */
  private async pass(project: Project, refresh: boolean): Promise<SyncView> {
    let view: SyncView
    let keep = new Set<string>()
    try {
      let result: { readonly view: SyncView; readonly keep: Set<string> }
      try {
        result = await this.passView(project, refresh)
      } catch (error) {
        // The account forgot this computer, as after the computer was removed from it: it registers again, once.
        if (!(error instanceof AccountApiError && error.code === 'device_not_found')) throw error
        this.registered = undefined
        result = await this.passView(project, true)
      }
      view = result.view
      keep = result.keep
      this.logged.delete(project.id)
    } catch (error) {
      if (this.closing.aborted) return this.views.get(project.id) ?? { state: 'checking' }
      view = this.failed(project, `syncing ${project.directory} failed`, error)
      // The version this computer last agreed on stays for the next pass, which compares with it.
      keep = await this.recordedBase(project).catch(() => new Set<string>())
    }
    this.views.set(project.id, view)
    await this.options.history.maintain(project, keep, Date.now()).catch((error: unknown) => {
      if (!this.closing.aborted) this.options.warn(`project-history: pruning the versions of ${project.directory} failed: ${messageOf(error)}`)
    })
    return view
  }

  /**
   * The work of a catch-up before a turn, which ends at once when the turn stopped waiting for it; its failures, which
   * the turn does not wait for, reach the project's state.
   * @param project - the project.
   * @param over - aborted once the turn stopped waiting.
   */
  private async catchUpNow(project: Project, over: AbortSignal): Promise<void> {
    if (over.aborted) return
    try {
      const context = await this.context(true)
      if (context === undefined) return
      const record = await this.record(project.id, context.access.account)
      const remote = context.state.projects.get(project.id)
      const current = remote?.current ?? null
      // Only a newer version of the account, with no change here since the two last agreed, replaces the files.
      if (remote === undefined || remote.deleted_at !== null || record.trashed) return
      if (current === null || record.base === null || current.id === record.base) return
      const file = await readProjectFile(project.directory)
      if (file?.account !== undefined && file.account !== context.access.account) return
      const local = await project.store.latest()
      if (local?.id !== record.base) return
      const device = await this.options.history.device()
      this.views.set(project.id, await this.takeLatest(project, context, record, local, current, otherHolder(remote, device.id), over))
    } catch (error) {
      if (this.closing.aborted) return
      this.views.set(project.id, this.failed(project, `catching up ${project.directory} before a turn failed`, error))
    }
  }

  /**
   * The state a failure leaves a project in. The log gets the cause of one that the state does not name, such as what
   * the site or storage answered to a request it refused, once while the passes keep failing that way.
   * @param project - the project.
   * @param what - what failed, for the log.
   * @param error - the failure.
   */
  private failed(project: Project, what: string, error: unknown): SyncView {
    const view = failureView(error)
    const message = `project-history: ${what}: ${messageOf(error)}`
    if (view.state === 'error' && (view.error === 'failed' || view.error === 'refused') && this.logged.get(project.id) !== message) {
      this.logged.set(project.id, message)
      this.options.warn(message)
    }
    return view
  }

  private async passView(project: Project, refresh: boolean): Promise<{ readonly view: SyncView; readonly keep: Set<string> }> {
    const keep = new Set<string>()
    const context = await this.context(refresh)
    if (context === undefined) return { view: { state: 'signed-out' }, keep }
    const { api, access } = context
    const record = await this.record(project.id, access.account)
    if (record.base !== null) keep.add(record.base)
    const file = await readProjectFile(project.directory)
    if (file?.account !== undefined && file.account !== access.account) return { view: { state: 'other-account' }, keep }
    let remote = context.state.projects.get(project.id)
    if (remote !== undefined && remote.deleted_at !== null) {
      if (!record.trashed) {
        record.trashed = true
        await this.save(project.id, record)
      }
      return { view: deletedView(remote), keep }
    }
    if (remote === undefined && (record.trashed || record.base !== null || record.held.size > 0)) {
      // The account purged a project it held, though this computer may not have seen it deleted: nothing uploads
      // until the user backs it up again.
      if (!record.trashed) {
        record.trashed = true
        await this.save(project.id, record)
      }
      return { view: { state: 'deleted' }, keep }
    }
    if (record.trashed) {
      // Restored, here or on another computer.
      record.trashed = false
      await this.save(project.id, record)
    }
    const name = projectName(project.directory)
    // The account's name changes only when this computer's folder was renamed, so computers whose folders are named
    // apart do not rename the project back and forth.
    if (remote === undefined || (record.named !== undefined && record.named !== name)) {
      try {
        remote = await api.register(project.id, name)
      } catch (error) {
        if (error instanceof AccountApiError && error.code === 'project_owned_elsewhere') return { view: { state: 'other-account' }, keep }
        throw error
      }
      context.state.projects.set(project.id, remote)
    }
    if (record.named !== name) {
      record.named = name
      await this.save(project.id, record)
    }
    if (remote.current !== null) keep.add(remote.current.id)
    const device = await this.options.history.device()
    // A copy that keeps the identity file of the project it copies leaves that file as it is.
    const claim = file !== undefined && file.id === project.id && file.account === undefined
    let local = await project.store.latest()
    // A newest version that holds secrets and that the account lacks makes way for one without them, once no turn runs
    // in the project.
    const secret = local !== undefined && !record.held.has(local.id) && await project.store.holdsSecrets(local)
    if (secret && project.busy) return { view: { state: 'uploading' }, keep }
    if ((claim || local === undefined || secret || !this.checked.has(project.id)) && !project.busy) {
      // The account's fingerprint joins the identity file in a version of its own, before anything uploads; the run's
      // first pass also saves the files that changed since the newest version.
      local = (await project.run(async () => {
        if (claim) await writeProjectFile(project.directory, { id: project.id, account: access.account })
        return await this.options.history.snapshot(project, { kind: 'timer', label: '' }, { force: secret })
      })).version
      this.checked.add(project.id)
    }
    try {
      await this.upload(project, context, record, device.id, local)
    } catch (error) {
      // Other computers learn of changes here also while they cannot upload, as when the account's storage is full; a
      // computer the account forgot reports once it registers again, and an app that closes in its next run.
      if (!this.closing.aborted && !(error instanceof AccountApiError && error.code === 'device_not_found')) {
        await this.report(project, api, record, device.id).catch((failure: unknown) => {
          this.options.warn(`project-history: reporting the state of ${project.directory} failed: ${messageOf(failure)}`)
        })
      }
      throw error
    }
    let view = await this.settle(project, context, record, remote, local, device.id)
    if (view.state === 'up-to-date' && Date.now() - Math.max(project.lastActivity, project.lastViewed) < this.options.holdMs) {
      // A project in use here stays held, so that other computers show it open here.
      const lease = await this.lease(api, project.id, device.id, false)
      if (!lease.granted) view = heldElsewhere(lease.holder)
    }
    await this.report(project, api, record, device.id)
    return { view, keep }
  }

  /** Compare the base, this computer's newest version, and the account's latest, and act on what changed. */
  private async settle(
    project: Project, context: AccountContext, record: SyncRecord, remote: AccountProject,
    local: StoredVersion | undefined, deviceId: string,
  ): Promise<SyncView> {
    const { api } = context
    const current = remote.current
    const holder = otherHolder(remote, deviceId)
    // Before the project's first version there is nothing to compare.
    if (local === undefined) return holder === null ? { state: 'up-to-date' } : heldElsewhere(holder)
    if (current?.id === local.id) {
      if (record.base !== current.id) {
        record.base = current.id
        await this.save(project.id, record)
      }
      return holder === null ? { state: 'up-to-date' } : heldElsewhere(holder)
    }
    if (current === null || current.id === record.base) {
      // Only this computer changed: its newest version becomes the latest while it holds the project.
      if (holder !== null) return heldElsewhere(holder)
      const lease = await this.lease(api, project.id, deviceId, false)
      if (!lease.granted) return heldElsewhere(lease.holder)
      const answer = await api.addVersion(project.id, { ...newVersion(local, deviceId, []), expectedCurrent: current?.id ?? null })
      // The account's latest as it answered, so that work before the next read of the account compares with it.
      context.state.projects.set(project.id, { ...remote, current: answer.current })
      if (answer.moved) {
        record.base = local.id
        await this.save(project.id, record)
        return { state: 'up-to-date' }
      }
      if (answer.reason === 'held_elsewhere') return heldElsewhere(null)
      return answer.current === null ? { state: 'up-to-date' } : await this.diverged(project, context, record, local, answer.current)
    }
    if (record.base !== null && local.id === record.base) return await this.takeLatest(project, context, record, local, current, holder)
    return await this.diverged(project, context, record, local, current)
  }

  /**
   * Put the account's latest version in the files of a project that only the account changed since this computer and
   * the account last agreed, once no turn runs here, after saving the files as a version: files that changed since this
   * computer's newest version make the project one that both changed.
   * @param project - the project.
   * @param context - the signed-in account.
   * @param record - its sync record.
   * @param local - this computer's newest version, the base.
   * @param current - the account's latest version.
   * @param holder - the other computer that holds the project and is active in it, or null.
   * @param over - when aborted, the files stay as they are, as for a turn that runs.
   * @returns the project's state afterwards.
   */
  private async takeLatest(
    project: Project, context: AccountContext, record: SyncRecord, local: StoredVersion, current: AccountVersion,
    holder: AccountProject['holder'], over?: AbortSignal,
  ): Promise<SyncView> {
    if (project.busy || over?.aborted === true) return { state: 'newer', latest: latestView(current) }
    const target = await this.fetchVersion(project.store, project.id, record, context.api, current)
    const changed = await project.write(async () => {
      if (project.busy || over?.aborted === true) return undefined
      const { version } = await this.options.history.snapshot(project, { kind: 'timer', label: '' })
      if (version.id !== record.base) return null
      return await this.options.history.apply(project, target)
    })
    if (changed === undefined) return { state: 'newer', latest: latestView(current) }
    if (changed === null) return await this.diverged(project, context, record, await project.store.latest() ?? local, current)
    record.base = target.id
    await this.save(project.id, record)
    if (changed.changed.length > 0 || changed.kept !== undefined) await this.options.filesChanged(project, syncCause(target), changed)
    return holder === null ? { state: 'up-to-date' } : heldElsewhere(holder)
  }

  /**
   * The state of a project that this computer and the account both changed since they last agreed, unless the
   * account's latest version holds the same files as this computer's newest, which then become one: the account's
   * version becomes the store's newest and the version both agree on.
   */
  private async diverged(
    project: Project, context: AccountContext, record: SyncRecord, local: StoredVersion, current: AccountVersion,
  ): Promise<SyncView> {
    let target: StoredVersion | undefined
    try {
      target = await this.fetchVersion(project.store, project.id, record, context.api, current)
    } catch (error) {
      if (this.closing.aborted) throw error
      // The choice the user makes downloads the version again.
      this.options.warn(`project-history: downloading the account's latest version of ${project.directory} failed: ${messageOf(error)}`)
    }
    const same = target !== undefined && await project.run(async () => {
      if ((await project.store.latest())?.id !== local.id || target.tree !== local.tree) return false
      await project.store.setLatest(target)
      return true
    })
    if (same && target !== undefined) {
      record.base = target.id
      await this.save(project.id, record)
      return { state: 'up-to-date' }
    }
    const base = record.base === null ? undefined : await project.store.get(record.base)
    return { state: 'diverged', latest: latestView(current), canCombine: base !== undefined }
  }

  /**
   * Upload the versions this computer saved since `since` that the account lacks, oldest first, and the store's newest
   * version when the account lacks it, whichever computer saved it, since it may become the account's latest: first
   * the pack whose upload an earlier pass began, of which the site keeps the parts it received, then one pack of the
   * versions since. A pack holds only the files that no version the account holds has. A version that holds secrets
   * stays on this computer with the ones saved before it, and a begun pack of such versions is deleted. After the site
   * refused a pack for the account's full storage, no pack is written until the account has room for that pack's bytes;
   * after it refused one for its size, until the files to upload hold fewer bytes than that pack's did.
   */
  private async upload(
    project: Project, context: AccountContext, record: SyncRecord, deviceId: string, local: StoredVersion | undefined,
  ): Promise<void> {
    const { api } = context
    const versions = await project.store.list()
    const byId = new Map<string, StoredVersion>(versions.map(version => [version.id, version]))
    for (const id of record.held) if (!byId.has(id)) record.held.delete(id)
    if (record.since === 0) {
      // Versions saved before the project's first backup stay on this computer; its newest version uploads.
      record.since = versions.find(version => version.deviceId === deviceId)?.createdAt ?? Date.now()
      await this.save(project.id, record)
    }
    const file = this.packFile(project.id)
    const begun = record.uploading
    if (begun !== undefined) {
      const bytes = await stat(file).then(info => info.size, () => undefined)
      const packed = begun.versions.flatMap(id => byId.get(id) ?? [])
      const intact = bytes === begun.bytes && packed.length === begun.versions.length
      const sendable = intact && (await this.holdingSecrets(project.store, packed)).length === 0
      if (sendable) await this.uploadingPack(project, () => this.sendPack(project, api, record, deviceId, begun, byId))
      else await this.dropUpload(project.id, record)
    }
    const waiting = versions
      .filter(version => !record.held.has(version.id)
        && ((version.deviceId === deviceId && version.createdAt >= record.since) || version.id === local?.id))
      .reverse()
    const refused = record.refused
    if (waiting.length === 0) {
      if (refused !== undefined) {
        record.refused = undefined
        await this.save(project.id, record)
      }
      return
    }
    if (refused?.code === 'storage_full' && roomOf(context.state.settings) < refused.bytes) throw refusedAgain(refused)
    const secret = await this.holdingSecrets(project.store, waiting)
    if (secret.length > 0) {
      record.since = Math.max(...secret.map(version => version.createdAt)) + 1
      await this.save(project.id, record)
    }
    const pending = waiting.filter(version => !secret.includes(version) && (version.createdAt >= record.since || version.id === local?.id))
    if (pending.length === 0) return
    const exclude = versions.filter(version => record.held.has(version.id)).map(version => version.id)
    await rm(file, { force: true })
    const include = pending.map(version => version.id)
    const needed = await project.store.packBytes(include, exclude, this.closing)
    if (refused !== undefined && refused.code !== 'storage_full' && refused.needed !== undefined && needed >= refused.needed) throw refusedAgain(refused)
    if (!await this.options.history.hasRoom(project.id, needed)) {
      throw new SyncError('no-space', 'The disk lacks the space to back up this game.', { needed })
    }
    await this.uploadingPack(project, async () => {
      const pack = await project.store.writePack(include, exclude, file, this.closing)
      const sending: PendingPack = { sha256: pack.sha256, bytes: pack.bytes, versions: include }
      record.uploading = sending
      record.refused = undefined
      await this.save(project.id, record)
      await this.sendPack(project, api, record, deviceId, sending, byId, needed)
    })
  }

  /** Those of some versions that hold secrets, which never upload. */
  private async holdingSecrets(store: VersionStore, versions: readonly StoredVersion[]): Promise<StoredVersion[]> {
    const holding: StoredVersion[] = []
    for (const version of versions) {
      this.closing.throwIfAborted()
      if (await store.holdsSecrets(version)) holding.push(version)
    }
    return holding
  }

  /**
   * Write or send a project's pack, which may take long, so catch-ups before turns in the project stop waiting.
   * @param project - the project.
   * @param work - the writing or sending.
   */
  private async uploadingPack(project: Project, work: () => Promise<void>): Promise<void> {
    this.uploading.add(project.id)
    for (const stop of this.catchingUp.get(project.id) ?? []) stop()
    try {
      await work()
    } finally {
      this.uploading.delete(project.id)
    }
  }

  /**
   * Send a pack, then record its versions in the account; a pass that fails leaves the pack for the next one, unless
   * the site refused it for the account's full storage or, asked for its upload, for its size, as it would refuse it
   * again: then its file is deleted, and the record keeps the refusal.
   * @param project - the project.
   * @param api - the account's API.
   * @param record - its sync record.
   * @param deviceId - this computer's id.
   * @param pack - the pack, in {@link packFile}.
   * @param versions - the store's versions, by id.
   * @param needed - the bytes of the objects in the pack before compression, when known.
   */
  private async sendPack(
    project: Project, api: ProjectsApi, record: SyncRecord, deviceId: string, pack: PendingPack,
    versions: ReadonlyMap<string, StoredVersion>, needed?: number,
  ): Promise<void> {
    let asking = true
    try {
      this.views.set(project.id, { state: 'uploading', waitingBytes: pack.bytes })
      const upload = await api.createPack(project.id, pack.sha256, pack.bytes, record.restart === pack.sha256)
      asking = false
      record.restart = undefined
      if (upload !== null) {
        const file = this.packFile(project.id)
        const parts = await this.sendBytes(project, api, pack, upload)
        // Storage checks each part against the bytes read for it, and a pack in parts against nothing more: parts read
        // while the file changed are not the pack's, so the pack is written again and its upload starts over.
        if (parts !== undefined && await fileSha256(file, this.closing) !== pack.sha256) {
          record.restart = pack.sha256
          await this.dropUpload(project.id, record)
          throw new Error(`The pack file of ${project.directory} changed while it uploaded; the next sync uploads the pack again.`)
        }
        await api.completePack(project.id, pack.sha256, parts)
      }
      record.packs.add(pack.sha256)
      for (const id of pack.versions) {
        const version = versions.get(id)
        if (version === undefined || record.held.has(id)) continue
        await api.addVersion(project.id, newVersion(version, deviceId, [pack.sha256]))
        record.held.add(id)
      }
      await this.dropUpload(project.id, record)
    } catch (error) {
      if (error instanceof AccountApiError && (error.code === 'storage_full' || (asking && error.status === 400 && error.code === 'invalid_request_error'))) {
        record.refused = { bytes: pack.bytes, status: error.status, code: error.code, ...(needed === undefined ? {} : { needed }) }
        await this.dropUpload(project.id, record)
      }
      throw error
    } finally {
      await this.save(project.id, record)
    }
  }

  /**
   * Send a pack's bytes to the links the site signed. Links last an hour, so when storage refuses a part after the
   * links sent others, as a pack too large to send in an hour does, the site signs new links for the parts storage
   * lacks; storage refusing links that sent no part fails the upload.
   * @param project - the project.
   * @param api - the account's API.
   * @param pack - the pack, in {@link packFile}.
   * @param upload - where its bytes go.
   * @returns for a multipart upload, each part's number and ETag; undefined for one link.
   */
  private async sendBytes(project: Project, api: ProjectsApi, pack: PendingPack, upload: PackUpload): Promise<UploadedPart[] | undefined> {
    let links = upload
    for (;;) {
      try {
        return await api.upload(this.packFile(project.id), pack.bytes, links, this.closing)
      } catch (error) {
        if (!(error instanceof AccountApiError && error.status === 403 && links.kind === 'multipart')) throw error
        const renewed = await api.createPack(project.id, pack.sha256, pack.bytes, false)
        if (renewed?.kind !== 'multipart' || renewed.uploaded.length <= links.uploaded.length) throw error
        links = renewed
      }
    }
  }

  /** Tell the account whether this computer has changes the account's latest version lacks, which other computers show. */
  private async report(project: Project, api: ProjectsApi, record: SyncRecord, deviceId: string): Promise<void> {
    const local = await project.store.latest()
    const changed = local !== undefined && local.id !== record.base
    const status = {
      baseVersion: record.base,
      changedSince: changed ? local.createdAt : null,
      waitingBytes: changed ? record.uploading?.bytes ?? record.refused?.bytes ?? 0 : 0,
    }
    const text = JSON.stringify(status)
    if (record.reported === text) return
    await api.reportStatus(project.id, deviceId, status)
    record.reported = text
    await this.save(project.id, record)
  }

  /**
   * Download the packs of a project that the store lacks, list the account's newest versions, and return one of them.
   * The record keeps each pack as soon as the store reads it, so a download that breaks off goes on where it stopped.
   * When the version is still missing or incomplete afterwards, as when a pack builds on files the store deleted since
   * it read an earlier pack, every pack is read again.
   * @param store - the project's store.
   * @param id - the project's id.
   * @param record - its sync record, which keeps the downloaded packs.
   * @param api - the account's API.
   * @param version - the version to return.
   * @returns it, as the store holds it.
   */
  private async fetchVersion(
    store: VersionStore, id: ProjectId, record: SyncRecord, api: ProjectsApi, version: AccountVersion,
  ): Promise<StoredVersion> {
    const have = await store.get(version.id)
    if (have !== undefined && await store.complete([version.id], this.closing)) return have
    const save = (): Promise<void> => this.save(id, record)
    await this.readPacks(store, api, await api.packs(id), () => api.packs(id), record.packs, save)
    if (!await this.holdsWhole(store, version.id)) {
      record.packs.clear()
      await save()
      await this.readPacks(store, api, await api.packs(id), () => api.packs(id), record.packs, save)
    }
    if (!await this.holdsWhole(store, version.id)) throw new Error(`The account's packs of this game lack its version ${version.id}.`)
    const listed = (await api.versions(id, this.options.downloadVersions)).map(entry => entry.id)
    const present = await store.present([version.id, ...listed])
    // Older versions join History only when the store holds all of their files.
    const adopted = await store.adopt(await store.complete(present, this.closing) ? present : [version.id])
    for (const adoptedId of adopted) record.held.add(adoptedId)
    await save()
    const stored = await store.get(version.id)
    if (stored === undefined) throw new Error(`The account's packs of this game lack its version ${version.id}.`)
    return stored
  }

  /** Whether a store holds a commit and every object of it. */
  private async holdsWhole(store: VersionStore, id: string): Promise<boolean> {
    return (await store.present([id])).length === 1 && await store.complete([id], this.closing)
  }

  /**
   * Download and read the packs a store has not read, one at a time, asking for fresh links once the ones listed near
   * the end of their hour, and once more for a pack whose link the storage refused.
   * @param store - the store.
   * @param api - the account's API.
   * @param listed - the packs as the site last listed them.
   * @param relist - ask the site for the packs and fresh links.
   * @param read - the packs the store holds; each pack read joins it.
   * @param save - keep `read`, after each pack.
   */
  private async readPacks(
    store: VersionStore, api: ProjectsApi, listed: readonly PackLink[], relist: () => Promise<readonly PackLink[]>,
    read: Set<string>, save: () => Promise<void>,
  ): Promise<void> {
    await mkdir(this.temporaryDir(), { recursive: true })
    let links = new Map(listed.map(pack => [pack.sha256, pack]))
    let listedAt = Date.now()
    const refresh = async (): Promise<void> => {
      links = new Map((await relist()).map(pack => [pack.sha256, pack]))
      listedAt = Date.now()
    }
    for (const sha256 of listed.map(pack => pack.sha256)) {
      if (read.has(sha256)) continue
      if (Date.now() - listedAt > LINK_REFRESH_MS) await refresh()
      const file = join(this.temporaryDir(), `${randomUUID()}.pack`)
      try {
        for (let attempt = 0; ; attempt++) {
          const pack = links.get(sha256)
          // A pack the site no longer lists was replaced; the packs it lists hold its versions.
          if (pack === undefined) break
          try {
            await api.download(pack.url, file, pack, this.closing)
          } catch (error) {
            const refused = error instanceof AccountApiError && error.code === 'download' && error.status >= 400 && error.status < 500
            if (!refused || attempt > 0) throw error
            await refresh()
            continue
          }
          await store.readPack(file, this.closing)
          read.add(sha256)
          await save()
          break
        }
      } finally {
        await rm(file, { force: true })
      }
    }
  }

  private async moveToFreeName(temporary: string, parent: string, name: string): Promise<string> {
    for (let number = 1; number < 1000; number++) {
      const target = join(parent, number === 1 ? name : `${name} ${String(number)}`)
      try {
        await mkdir(target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw error
      }
      // The empty folder reserved the name; the rename replaces it.
      await rm(target, { recursive: true })
      await rename(temporary, target)
      return target
    }
    throw new SyncError('exists', `Every folder name for ${name} is taken.`, { path: join(parent, name) })
  }

  /** The folders of this computer that hold the account's projects, by project id. */
  private async localFolders(): Promise<Map<string, string>> {
    const folders = new Map<string, string>()
    for (const { id, directory, copyOf } of await this.options.history.known()) {
      try {
        const file = await readProjectFile(directory)
        if (file !== undefined && (file.id === id || file.id === copyOf)) folders.set(id, directory)
      } catch (error) {
        // A damaged identity file: the folder no longer shows as holding the project.
        if (!(error instanceof DamagedProjectFile)) throw error
      }
    }
    return folders
  }

  /** The version this computer last agreed on with the signed-in account, as the project's sync record keeps it. */
  private async recordedBase(project: Project): Promise<Set<string>> {
    const access = await this.options.access()
    if (access?.account === undefined) return new Set()
    const { base } = await this.record(project.id, access.account)
    return new Set(base === null ? [] : [base])
  }

  /** Ask to hold a project, and keep the account's holder as this engine last read it in step with the answer. */
  private async lease(api: ProjectsApi, id: string, deviceId: string, take: boolean): Promise<LeaseAnswer> {
    const answer = await api.lease(id, deviceId, take)
    const remote = this.state?.projects.get(id)
    if (remote !== undefined && answer.holder !== null) this.state?.projects.set(id, { ...remote, holder: answer.holder })
    return answer
  }

  private queue<T>(project: Project, work: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(project.id) ?? Promise.resolve()
    const result = this.options.work.track(previous.then(work))
    const settled = result.then(() => undefined, () => undefined)
    this.queues.set(project.id, settled)
    void settled.then(() => {
      if (this.queues.get(project.id) === settled) this.queues.delete(project.id)
    })
    return result
  }

  private async requireContext(refresh = false): Promise<AccountContext> {
    const context = await this.context(refresh)
    if (context === undefined) throw new SyncError('signed-out', 'Sign in to WASD Engine to back up games.')
    return context
  }

  /** The signed-in account's API and its settings and projects, read again when older than the refresh time. */
  /** The signed-in site and account, or undefined while no account is signed in or its ID is unknown. */
  private async signedIn(): Promise<AccountContext['access'] | undefined> {
    const access = await this.options.access()
    return access?.account === undefined ? undefined : { ...access, account: access.account }
  }

  private async context(refresh: boolean): Promise<AccountContext | undefined> {
    this.closing.throwIfAborted()
    const access = await this.signedIn()
    if (access === undefined) {
      this.state = undefined
      return undefined
    }
    const api = new ProjectsApi(access, this.options.requestTimeoutMs, this.closing, this.options.fetcher)
    const now = Date.now()
    if (refresh || this.state?.token !== access.token || now - this.state.readAt > this.options.accountRefreshMs) {
      const [settings, projects] = await Promise.all([api.settings(), api.projects()])
      if (this.registered !== access.token) {
        const device = await this.options.history.device()
        await api.registerDevice(device.id, device.name, process.platform)
        this.registered = access.token
      }
      this.state = { token: access.token, readAt: now, settings, projects: new Map(projects.map(project => [project.id, project])) }
    }
    return { access, api, state: this.state }
  }

  private async record(id: ProjectId, account: string): Promise<SyncRecord> {
    const text = await readFile(this.recordFile(id), 'utf8').catch(() => undefined)
    const parsed = text === undefined ? undefined : RecordFile.safeParse(safeJson(text))
    if (parsed?.success === true && parsed.data.account === account) {
      return {
        account,
        base: parsed.data.base,
        since: parsed.data.since,
        held: new Set(parsed.data.held),
        packs: new Set(parsed.data.packs),
        trashed: parsed.data.trashed,
        reported: parsed.data.reported,
        named: parsed.data.named,
        restart: parsed.data.restart,
        uploading: parsed.data.uploading,
        refused: parsed.data.refused,
      }
    }
    // Another account's record starts over.
    return {
      account,
      base: null,
      since: 0,
      held: new Set(),
      packs: new Set(),
      trashed: false,
      reported: undefined,
      named: undefined,
      restart: undefined,
      uploading: undefined,
      refused: undefined,
    }
  }

  private async save(id: ProjectId, record: SyncRecord): Promise<void> {
    const value = {
      format: 1,
      account: record.account,
      base: record.base,
      since: record.since,
      held: [...record.held].sort(),
      packs: [...record.packs].sort(),
      trashed: record.trashed,
      ...(record.reported === undefined ? {} : { reported: record.reported }),
      ...(record.named === undefined ? {} : { named: record.named }),
      ...(record.restart === undefined ? {} : { restart: record.restart }),
      ...(record.uploading === undefined ? {} : { uploading: record.uploading }),
      ...(record.refused === undefined ? {} : { refused: record.refused }),
    }
    await mkdir(this.options.history.storeDir(id), { recursive: true })
    await writeAtomic(this.recordFile(id), `${JSON.stringify(value)}\n`)
  }

  private recordFile(id: ProjectId): string {
    return join(this.options.history.storeDir(id), 'sync.json')
  }

  /** The file of the pack whose upload has not finished. */
  private packFile(id: ProjectId): string {
    return join(this.options.history.storeDir(id), 'upload.pack')
  }

  /** Forget the pack whose upload has not finished, and delete its file. */
  private async dropUpload(id: ProjectId, record: SyncRecord): Promise<void> {
    record.uploading = undefined
    await rm(this.packFile(id), { force: true })
  }

  private temporaryDir(): string {
    return join(this.options.dataRoot, 'tmp')
  }
}

/**
 * The fields of a new version for the account.
 * @param version - the stored version.
 * @param deviceId - this computer's id.
 * @param packs - the packs that hold its files.
 * @returns the version as the account records it.
 */
function newVersion(version: StoredVersion, deviceId: string, packs: readonly string[]): NewVersion {
  return {
    id: version.id,
    deviceId,
    basedOn: version.basedOn ?? null,
    turnStart: version.turnStart ?? null,
    label: version.label,
    kind: version.kind,
    filesChanged: version.filesChanged,
    packs,
  }
}

/** The account's version as History shows it. */
function latestView(version: AccountVersion): LatestVersionView {
  return { id: brandString<VersionId>(version.id), label: version.label, createdAt: version.created_at, deviceName: version.device_name }
}

/**
 * The bytes the account has room for, as the site counts them when it refuses a pack: one whose upload has not finished,
 * from any computer, takes its room from when the upload was asked for.
 */
function roomOf(settings: AccountSettings): number {
  return settings.quota_bytes - settings.used_bytes - settings.pending_bytes
}

/** The site's refusal of the last pack, which a pack written now would meet too. */
function refusedAgain(refused: RefusedPack): AccountApiError {
  return new AccountApiError(refused.status, refused.code, 'The site refused this game\'s last pack and would refuse the next one too.')
}

/** The computer other than this one that holds a project and is active in it, or null. */
function otherHolder(remote: AccountProject, deviceId: string): AccountProject['holder'] {
  return remote.holder !== null && remote.holder.device_id !== deviceId && remote.holder.active ? remote.holder : null
}

function heldElsewhere(holder: { readonly device_name: string; readonly active_at: number | null } | null): SyncView {
  return holder === null ? { state: 'held-elsewhere' } : { state: 'held-elsewhere', holder: { deviceName: holder.device_name, activeAt: holder.active_at ?? 0 } }
}

/** A deleted project's state: in the account's trash until its purge, or purged. */
function deletedView(remote: AccountProject): SyncView {
  return remote.purge_at === null ? { state: 'deleted' } : { state: 'deleted', purgeAt: remote.purge_at }
}

function syncCause(version: StoredVersion): NoteCause {
  return { kind: 'sync', savedAt: version.createdAt, label: version.label, deviceName: version.deviceName }
}

/** The SHA-256 of a file's bytes, in hexadecimal, read until the signal aborts. */
async function fileSha256(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The state a failed pass reaches, by what failed. */
function failureView(error: unknown): SyncView {
  if (error instanceof DamagedProjectFile) return { state: 'error', error: 'damaged' }
  if (error instanceof SyncError && error.code === 'no-space') return { state: 'error', error: 'no-space' }
  if (error instanceof AccountApiError) {
    if (error.status === 401) return { state: 'signed-out' }
    // The site asked for fewer requests; the next pass goes on with the upload.
    if (error.status === 429) return { state: 'uploading' }
    let code: SyncErrorCode = 'refused'
    if (error.code === 'storage_full') code = 'storage-full'
    else if (error.status === 0 && error.code === 'network') code = 'offline'
    return { state: 'error', error: code }
  }
  return { state: 'error', error: 'failed' }
}

/** A folder name from an account's project name: no separators or characters Windows refuses. */
function folderName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, ' ').replace(/[. ]+$/u, '').trim()
  return cleaned === '' || /^(con|prn|aux|nul|com\d|lpt\d)$/iu.test(cleaned) ? 'Game' : cleaned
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
