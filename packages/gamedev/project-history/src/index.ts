/**
 * Version history and account backup of game projects. A version of a game project folder is saved when an agent
 * turn starts and when it ends, and between turns while the project is in use, in a version store of its own outside
 * the project, so the user's own Git repository stays untouched. The `projectHistory` Remote lists the versions,
 * restores a version or some of its files, and undoes a turn; after a change the agents of the project's Sessions get a
 * note naming the changed files. While an account is signed in, versions upload to the account and a newer version
 * saved on another computer replaces the files here, so a game continues on another computer.
 * @module @deepseek-ai/dsh-project-history
 */
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { resolveGit } from '@deepseek-ai/dsh-git-runtime'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-game-mcp'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { AccountApiError, type AccountAccess } from './account-api.ts'
import { gitAtLeast, retryingLookup } from './git.ts'
import { HistoryError, Project, ProjectHistory, versionId, Work, type ClosingWait } from './history.ts'
import { handoffMessage, noteMessage, type NoteCause } from './notes.ts'
import { accountFingerprint, KEPT_DIR, projectName } from './project-file.ts'
import { UndoConflictError, type KeptFiles, type RestoreOutcome, type StoredVersion } from './store.ts'
import { SyncEngine, SyncError } from './sync.ts'
import type {
  AccountProjectsView, BackupSettingsView, ChangedFileView, DownloadedProjectView, HistoryPage, ProjectId,
  ProjectStatusView, RestoreResultView, SyncChoice, SyncView, VersionView,
} from './types.ts'

export type * from './types.ts'

/** Configuration of the `project-history` row; every field but `dataRoot` has a default. */
export interface Config {
  /** Folder of the version stores, this computer's id, and temporary pack files. */
  dataRoot: string
  /** Git exclude patterns of what stays out of versions, besides each project's own `.gitignore` files. */
  excludes: string[]
  /**
   * Git exclude patterns, after `excludes`, of the files that hold secrets, which backups would send to the account. A
   * file that an earlier version holds stays out of later ones too, unless a project's `.gitignore` lets it in.
   */
  secretExcludes: string[]
  /** Bytes a file not yet in a version may hold; a larger one stays out until it shrinks. */
  maxFileBytes: number
  /** Files a project may hold when its first version is saved; a larger project keeps no versions. */
  maxProjectFiles: number
  /** Bytes a project may hold when its first version is saved. */
  maxProjectBytes: number
  /**
   * Bytes of free space on the disk of the stores that saving a project's first version, writing a backup's pack, and
   * compacting a store leave; until the disk has room for them and these bytes, they wait.
   */
  minFreeBytes: number
  /**
   * Milliseconds after a count of a project's files found too many or too large, or too large for the disk's free
   * space, before they are counted again; the free space is read each time the project opens.
   */
  recountMs: number
  /** Milliseconds between the versions that save changes made between turns, in projects in use. */
  snapshotIntervalMs: number
  /**
   * Milliseconds after its last turn, version, view in the app, or game tool call of a connected agent during which a
   * project counts as in use.
   */
  activeMs: number
  /**
   * Milliseconds after its last turn, version, view in the app, or game tool call of a connected agent during which
   * this computer keeps holding a backed-up project, so other computers show it open here; the account lets another
   * computer take it some minutes after that.
   */
  holdMs: number
  /** Milliseconds a turn's first tool waits for a newer version from another computer to replace the project's files. */
  turnSyncWaitMs: number
  /**
   * Milliseconds a turn's first tool waits for the version that starts the turn; past them, the turn keeps no starting
   * version and cannot be undone.
   */
  turnStartWaitMs: number
  /** Days during which every version is kept. */
  keepAllDays: number
  /** Days during which the newest version of each hour is kept; older versions keep the newest of each day. */
  keepHourlyDays: number
  /** Absolute path of the Git program the stores use, instead of the shipped Git or the computer's own. */
  gitPath?: string
  /** Milliseconds after a search that found no Git before the next search, so Git installed meanwhile is found. */
  gitRetryMs: number
  /** Milliseconds one Git command may run. */
  gitTimeoutMs: number
  /** Bytes of output one Git command may return. */
  gitOutputMaxBytes: number
  /**
   * Bytes from which the stores' Git keeps a file whole, written straight into a pack and never delta-compressed
   * (`core.bigFileThreshold`), so versions and packs of projects with large files save in seconds instead of minutes.
   */
  gitBigFileBytes: number
  /** Milliseconds after the plugin starts before the first sync of every project. */
  syncStartDelayMs: number
  /** Milliseconds between syncs of every project. */
  syncIntervalMs: number
  /** Milliseconds after a turn's version before its project syncs. */
  syncAfterTurnMs: number
  /** Milliseconds one request to the WASD Engine site may take. */
  requestTimeoutMs: number
  /**
   * Milliseconds that closing the app waits for the versions of turns that ended before it ends the stores' Git; the
   * closing of all plugins together gets 9 seconds in the Desktop app and 5 elsewhere, after which the app exits
   * without them.
   */
  closeWaitMs: number
  /** Most of the account's newest versions a download lists in History. */
  downloadVersions: number
  /** Most files one note to an agent names; the rest are counted. */
  noteMaxFiles: number
  /**
   * Milliseconds a restore, an undo, or a sync that changed files waits until the project's agents have the note about
   * them; an agent whose folder takes longer to look up, as on a network drive that does not answer, gets it later.
   */
  noteWaitMs: number
  /** Most of the latest prompts that the first conversation in a downloaded project is told about. */
  handoffPrompts: number
  /** Most versions one History page holds. */
  pageSize: number
}

/**
 * What stays out of versions by default, besides the files that hold secrets: Godot's caches and exports, WASD Engine's
 * build files, and system files. Of WASD Engine's folder, versions keep the project's identity, its link to a released
 * game, the record and settings of its add-ons, its credits, and the record of which model made each music file, which
 * credits the music.
 */
const DEFAULT_EXCLUDES = [
  '/.godot/',
  '/.import/',
  '/android/',
  '/.wasdengine/*',
  '!/.wasdengine/project.json',
  '!/.wasdengine/game.json',
  '!/.wasdengine/addons.json',
  '!/.wasdengine/addon-settings.json',
  '!/.wasdengine/credits.json',
  '!/.wasdengine/music.json',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  'node_modules/',
  '__pycache__/',
  '*.pyc',
  '.venv/',
  '*.tmp',
]

/**
 * The files that usually hold secrets: environment files but the `.env.example` that lists their names, the keystores
 * and certificates that sign exports, and private keys.
 */
const DEFAULT_SECRET_EXCLUDES = [
  '.env',
  '.env.*',
  '!.env.example',
  '*.keystore',
  '*.jks',
  '*.p12',
  '*.pfx',
  '*.p8',
  '*.pem',
  '*.key',
  'id_rsa',
  'id_ecdsa',
  'id_ed25519',
]

/** The oldest Git a version store runs with. */
const MINIMUM_GIT = '2.26'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Version history and account backup of game projects. */
    projectHistory: ProjectHistoryService
  }
}

/** A note about changed files, kept for Sessions that resume later in this run. */
interface PendingNote {
  readonly at: number
  readonly directory: string
  readonly cause: NoteCause
  readonly changed: readonly ChangedFileView[]
  readonly kept: KeptFiles | undefined
  readonly delivered: Set<string>
}

/** The source of project history's entry in the `game-mcp/activity` waterfall. */
const HISTORY_ACTIVITY = 'project-history'

/** Most notes a project keeps for Sessions that resume later. */
const KEPT_NOTES = 20

/** Owner of the versions saved around agent turns, the `projectHistory` Remote, and the account backup. */
export default class ProjectHistoryService extends TypertRemoteService {
  static inject = ['typert']
  static Config: z<Partial<Config> & Pick<Config, 'dataRoot'>, Config> = z.object({
    dataRoot: z.string().required(),
    excludes: z.array(z.string()).default(DEFAULT_EXCLUDES),
    secretExcludes: z.array(z.string()).default(DEFAULT_SECRET_EXCLUDES),
    maxFileBytes: z.natural().min(1).default(100 * 1024 * 1024),
    maxProjectFiles: z.natural().min(1).default(50_000),
    maxProjectBytes: z.natural().min(1).default(20 * 1024 * 1024 * 1024),
    minFreeBytes: z.natural().default(5 * 1024 * 1024 * 1024),
    recountMs: z.natural().default(15 * 60_000),
    snapshotIntervalMs: z.natural().min(1000).default(5 * 60_000),
    activeMs: z.natural().min(1000).default(30 * 60_000),
    holdMs: z.natural().min(1000).default(5 * 60_000),
    turnSyncWaitMs: z.natural().default(15_000),
    turnStartWaitMs: z.natural().min(1000).default(60_000),
    keepAllDays: z.natural().min(1).default(14),
    keepHourlyDays: z.natural().min(1).default(60),
    gitPath: z.string(),
    gitRetryMs: z.natural().min(1000).default(60_000),
    gitTimeoutMs: z.natural().min(1000).default(60 * 60_000),
    gitOutputMaxBytes: z.natural().min(1024 * 1024).default(256 * 1024 * 1024),
    gitBigFileBytes: z.natural().min(1).default(16 * 1024 * 1024),
    syncStartDelayMs: z.natural().default(10_000),
    syncIntervalMs: z.natural().min(1000).default(2 * 60_000),
    syncAfterTurnMs: z.natural().default(2_000),
    requestTimeoutMs: z.natural().min(1000).default(30_000),
    closeWaitMs: z.natural().default(2_000),
    downloadVersions: z.natural().min(1).default(500),
    noteMaxFiles: z.natural().min(1).default(30),
    noteWaitMs: z.natural().default(5_000),
    handoffPrompts: z.natural().min(1).default(10),
    pageSize: z.natural().min(1).default(50),
  })

  private readonly history: ProjectHistory
  private readonly sync: SyncEngine
  private readonly config: Config
  /** The project of each Session's open turn, once opened. */
  private readonly turns = new Map<string, Promise<Project | undefined>>()
  /** The first line of each open turn's prompt, by Session id. */
  private readonly labels = new Map<string, string>()
  private readonly notes: PendingNote[] = []
  private readonly syncTimers = new Map<string, NodeJS.Timeout>()
  /** The store and sync work this plugin started, which its disposal ends and waits for. */
  private readonly work = new Work()

  /**
   * Observe turns, save versions on a timer, and sync on a timer, for the plugin's lifetime.
   * @param ctx - plugin context; the listeners, timers, and Remote live as long as it.
   * @param config - validated configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'projectHistory', { namespace: 'projectHistory' })
    this.config = config
    if (!isAbsolute(config.dataRoot)) throw new Error(`project-history: dataRoot must be an absolute path, not ${config.dataRoot}`)
    const warn = (message: string): void => { ctx.logger.warn(message) }
    this.history = new ProjectHistory({
      dataRoot: config.dataRoot,
      git: retryingLookup(() => findGit(config).catch((error: unknown) => {
        warn(`project-history: no Git for version stores: ${messageOf(error)}`)
        return undefined
      }), config.gitRetryMs),
      excludes: { patterns: config.excludes, secrets: config.secretExcludes, maxFileBytes: config.maxFileBytes, keptDir: KEPT_DIR },
      limits: { timeoutMs: config.gitTimeoutMs, outputMaxBytes: config.gitOutputMaxBytes, bigFileBytes: config.gitBigFileBytes },
      maxProjectFiles: config.maxProjectFiles,
      maxProjectBytes: config.maxProjectBytes,
      minFreeBytes: config.minFreeBytes,
      recountMs: config.recountMs,
      turnStartWaitMs: config.turnStartWaitMs,
      retention: { keepAllMs: config.keepAllDays * DAY_MS, keepHourlyMs: config.keepHourlyDays * DAY_MS },
      account: async () => (await this.access())?.account,
      warn,
      work: this.work,
    })
    this.sync = new SyncEngine({
      history: this.history,
      dataRoot: config.dataRoot,
      access: () => this.access(),
      folders: () => this.workspaceFolders(),
      requestTimeoutMs: config.requestTimeoutMs,
      accountRefreshMs: Math.min(config.syncIntervalMs, 60_000),
      holdMs: config.holdMs,
      downloadVersions: config.downloadVersions,
      warn,
      filesChanged: (project, cause, outcome) => this.filesChanged(project, cause, outcome),
      work: this.work,
    })
    ctx.on('session/event', (session, event) => { this.observe(session, event) })
    // The Desktop app's update restart waits while versions save, files restore, or packs upload or download; no time
    // of the last work is given, so syncs between them do not hold the restart off.
    ctx.on('game-mcp/activity', async next => [{ source: HISTORY_ACTIVITY, busy: this.work.busy }, ...await next()])
    ctx.on('session/disposed', (session) => { void this.forget(session) })
    // A connected agent changes a game without turns, so each of its game tool calls in the game counts as work there.
    ctx.on('game-mcp/tool-result', (result) => {
      if (result.agent !== undefined) this.connectedWork(result.agent.session)
    })
    // A tool of a turn runs once the version that starts the turn is saved, so the version holds the files before it.
    ctx.on('tools/pre-execute', async (exec, next) => {
      const session = exec.agent?.session
      const started = session === undefined || exec.environment !== undefined ? undefined : this.turns.get(session.id)
      if (started !== undefined) await started
      return next()
    })
    // Creation waits for the notes, so the conversation's first request carries them; neither throws.
    ctx.on('agent/created', async ({ agent, source }) => {
      if (source === 'resume') await this.deliverPending(agent)
      await this.handoff(agent)
      return undefined
    })
    // Disposal ends syncs at once, gives the versions of turns that ended `closeWaitMs`, and lets a restore that writes
    // files finish. It waits until none of that work runs, so nothing writes to the stores, the projects, or the sync
    // records once it settles.
    ctx.effect(() => {
      const versions = setInterval(() => { this.background(this.saveChanges(), 'saving the versions between turns') }, config.snapshotIntervalMs)
      const start = setTimeout(() => { this.background(this.sync.passAll(), 'the sync of every project') }, config.syncStartDelayMs)
      const passes = setInterval(() => { this.background(this.sync.passAll(), 'the sync of every project') }, config.syncIntervalMs)
      return async () => {
        clearInterval(versions)
        clearTimeout(start)
        clearInterval(passes)
        for (const pending of this.syncTimers.values()) clearTimeout(pending)
        this.syncTimers.clear()
        await this.work.close(config.closeWaitMs)
      }
    }, 'project-history: versions, sync, and their end')
  }

  /**
   * A folder's history and sync state; a game project's first call starts its first sync of this run.
   * @param directory - absolute path of the folder.
   * @param signal - cancellation.
   * @returns whether the folder keeps versions, and how it stands against the account.
   */
  @Remote
  async status(directory: string, signal: AbortSignal): Promise<ProjectStatusView> {
    signal.throwIfAborted()
    const opened = await this.history.open(absolute(directory))
    if (!(opened instanceof Project)) return { directory, projectId: null, name: basename(directory), history: opened.state, sync: { state: 'off' }, revision: 0 }
    opened.lastViewed = Date.now()
    let sync = this.sync.view(opened)
    if (sync === undefined) {
      sync = { state: 'checking' }
      void this.sync.sync(opened)
    }
    return statusView(opened, sync)
  }

  /**
   * One page of a game project's versions, newest first.
   * @param directory - absolute path of the project folder.
   * @param before - only versions saved before this time, in milliseconds since the epoch; null for the newest.
   * @param signal - cancellation.
   * @returns the versions and whether older ones follow.
   * @throws RemoteError `projectHistory/not-a-project` for a folder whose versions this computer does not keep.
   */
  @Remote
  async versions(directory: string, before: number | null, signal: AbortSignal): Promise<HistoryPage> {
    const project = await this.project(directory)
    project.lastViewed = Date.now()
    signal.throwIfAborted()
    const [all, device, backup] = await Promise.all([project.store.list(), this.history.device(), this.sync.backup(project)])
    const listed = new Set(all.map(version => version.id))
    const older = before === null ? all : all.filter(version => version.createdAt < before)
    const page = older.slice(0, this.config.pageSize)
    return {
      versions: page.map(version => versionView(version, device.id, backup, listed)),
      more: older.length > page.length,
    }
  }

  /**
   * The files a version changed since the version it was based on.
   * @param directory - absolute path of the project folder.
   * @param version - the version's id.
   * @param signal - cancellation.
   * @returns the changed files, sorted by path.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version` for a version the project lacks.
   */
  @Remote
  async changes(directory: string, version: string, signal: AbortSignal): Promise<ChangedFileView[]> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    const stored = await project.store.get(version)
    if (stored === undefined) throw new RemoteError('projectHistory/unknown-version', `This project has no version ${version}.`, { version })
    return await project.store.changes(stored)
  }

  /**
   * Restore a version of a game project, or some of its files, after saving the current files as a version. Answers
   * once the project's agents have the note about the changed files, or after `noteWaitMs`.
   * @param directory - absolute path of the project folder.
   * @param version - the version's id.
   * @param paths - the files to restore, with `/` separators; null restores every file.
   * @param signal - cancellation.
   * @returns the version the folder now holds, the files that changed, and the folder that received the files no
   * version held that stood where the version's files go.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy` while a
   * turn runs in the project.
   */
  @Remote
  async restore(directory: string, version: string, paths: readonly string[] | null, signal: AbortSignal): Promise<RestoreResultView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    const result = await remoteErrors(project.directory, () => this.history.restore(project, version, paths ?? undefined))
    if (result.changed.length > 0 || result.kept !== undefined) {
      this.syncSoon(project)
      await this.filesChanged(project, { kind: 'restore', savedAt: result.target.createdAt, label: result.target.label, files: paths !== null }, result)
    }
    return restoreView(result.version, result)
  }

  /**
   * Undo the changes of the turn a version ended, keeping later changes that combine with the undo, after saving the
   * current files as a version. Answers once the project's agents have the note about the changed files, or after
   * `noteWaitMs`.
   * @param directory - absolute path of the project folder.
   * @param version - the id of the version that ended the turn.
   * @param signal - cancellation.
   * @returns the version the folder now holds, the files that changed, and the folder that received the files no
   * version held that stood where the undo writes.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/unknown-version`; `projectHistory/busy`;
   * `projectHistory/conflict` when files changed after the turn in ways the undo cannot combine, also files that a turn
   * of another Session changed while this turn ran; nothing changes then.
   */
  @Remote
  async undoTurn(directory: string, version: string, signal: AbortSignal): Promise<RestoreResultView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    const result = await remoteErrors(project.directory, () => this.history.undoTurn(project, version))
    if (result.changed.length > 0 || result.kept !== undefined) {
      this.syncSoon(project)
      await this.filesChanged(project, { kind: 'undo', label: result.target.label }, result)
    }
    return restoreView(result.version, result)
  }

  /**
   * The signed-in account's backup storage, for the History tab and Continue a game.
   * @param signal - cancellation.
   * @returns it; `signedIn` false when no account is signed in.
   * @throws RemoteError `projectHistory/account` when the site refuses or cannot be reached.
   */
  @Remote
  async backupSettings(signal: AbortSignal): Promise<BackupSettingsView> {
    signal.throwIfAborted()
    return await remoteErrors('', () => this.sync.settings())
  }

  /**
   * Back up a game project again whose backup the account deleted for good, as a new backup.
   * @param directory - absolute path of the project folder.
   * @param signal - cancellation.
   * @returns the project's state afterwards.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/account` when the site refuses or cannot be
   * reached.
   */
  @Remote
  async backUpAgain(directory: string, signal: AbortSignal): Promise<ProjectStatusView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    return statusView(project, await remoteErrors(project.directory, () => this.sync.backUpAgain(project)))
  }

  /**
   * Sync a game project now.
   * @param directory - absolute path of the project folder.
   * @param signal - cancellation.
   * @returns its state afterwards.
   * @throws RemoteError `projectHistory/not-a-project`.
   */
  @Remote
  async syncNow(directory: string, signal: AbortSignal): Promise<ProjectStatusView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    return statusView(project, await this.sync.sync(project))
  }

  /**
   * Take a game project from the computer that holds it, so this computer's versions become the latest.
   * @param directory - absolute path of the project folder.
   * @param signal - cancellation.
   * @returns its state afterwards.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/signed-out`; `projectHistory/account`.
   */
  @Remote
  async takeOver(directory: string, signal: AbortSignal): Promise<ProjectStatusView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    return statusView(project, await remoteErrors(project.directory, () => this.sync.takeOver(project)))
  }

  /**
   * Settle a game project that this computer and another changed since they last agreed.
   * @param directory - absolute path of the project folder.
   * @param choice - keep this computer's version, use the account's latest, or combine them.
   * @param signal - cancellation.
   * @returns the files that changed here and the project's state afterwards.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/no-base` to combine
   * without a shared earlier version; `projectHistory/conflict` when the versions do not combine, which changes nothing;
   * `projectHistory/signed-out`; `projectHistory/account`.
   */
  @Remote
  async resolve(
    directory: string, choice: SyncChoice, signal: AbortSignal,
  ): Promise<{ readonly status: ProjectStatusView; readonly changed: readonly ChangedFileView[] }> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    const { view, changed } = await remoteErrors(project.directory, () => this.sync.resolve(project, choice))
    return { status: statusView(project, view), changed }
  }

  /**
   * Back up a game project that belongs to another account as a game of the signed-in account, under a new id.
   * @param directory - absolute path of the project folder.
   * @param signal - cancellation.
   * @returns the project's state under its new id.
   * @throws RemoteError `projectHistory/not-a-project`; `projectHistory/busy`; `projectHistory/signed-out`.
   */
  @Remote
  async backUpAsMine(directory: string, signal: AbortSignal): Promise<ProjectStatusView> {
    const project = await this.project(directory)
    signal.throwIfAborted()
    const copy = await remoteErrors(project.directory, () => this.sync.adoptCopy(project))
    return statusView(copy, this.sync.view(copy) ?? { state: 'checking' })
  }

  /**
   * Delete a game project from the account, which keeps it in its trash until the purge; no computer uploads it
   * meanwhile, and this computer keeps its copy and its versions.
   * @param projectId - the project's id.
   * @param signal - cancellation.
   * @throws RemoteError `projectHistory/not-found`; `projectHistory/signed-out`; `projectHistory/account`.
   */
  @Remote
  async deleteBackup(projectId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const id = projectIdOf(projectId)
    await remoteErrors(projectId, () => this.sync.trash(id, true))
  }

  /**
   * Restore a game project from the account's trash, so that it backs up again.
   * @param projectId - the project's id.
   * @param signal - cancellation.
   * @throws RemoteError `projectHistory/not-found`, also once the trash period ended; `projectHistory/signed-out`;
   * `projectHistory/account`.
   */
  @Remote
  async restoreBackup(projectId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const id = projectIdOf(projectId)
    await remoteErrors(projectId, () => this.sync.trash(id, false))
  }

  /**
   * The signed-in account's game projects, with where each is on this computer.
   * @param signal - cancellation.
   * @returns them, newest first.
   * @throws RemoteError `projectHistory/account`.
   */
  @Remote
  async accountProjects(signal: AbortSignal): Promise<AccountProjectsView> {
    signal.throwIfAborted()
    return await remoteErrors('', () => this.sync.accountProjects())
  }

  /**
   * Download one of the account's game projects into a new folder and register it as a Workspace.
   * @param projectId - the project's id.
   * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
   * @param signal - cancellation.
   * @returns the project folder and its Workspace.
   * @throws RemoteError `projectHistory/not-found`; `projectHistory/exists` when this computer already holds it;
   * `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/account`.
   */
  @Remote
  async download(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView> {
    signal.throwIfAborted()
    const id = projectIdOf(projectId)
    const directory = await remoteErrors(projectId, () => this.sync.download(id, absolute(parent)))
    return { directory, workspaceId: await this.workspaceOf(directory) }
  }

  /**
   * Download a read-only copy of a game project that the site lets the signed-in account open, also another account's,
   * into a new folder, and register it as a Workspace. The copy keeps no history, is never backed up, and changes
   * nothing of the project.
   * @param projectId - the project's id.
   * @param parent - absolute path of the folder that receives it, such as `<Documents>/WASD Engine`.
   * @param signal - cancellation.
   * @returns the copy's folder and its Workspace.
   * @throws RemoteError `projectHistory/not-found` when the site lets this account open no copy of the project, or it
   * has no version; `projectHistory/no-space`; `projectHistory/signed-out`; `projectHistory/git-missing`;
   * `projectHistory/account`.
   */
  @Remote
  async downloadCopy(projectId: string, parent: string, signal: AbortSignal): Promise<DownloadedProjectView> {
    signal.throwIfAborted()
    const id = projectIdOf(projectId)
    const directory = await remoteErrors(projectId, () => this.sync.playtest(id, absolute(parent)))
    return { directory, workspaceId: await this.workspaceOf(directory) }
  }

  /** The folders of the app's Workspaces, which list its game projects; none before the Workspaces start. */
  private workspaceFolders(): string[] {
    try {
      return this.ctx.get('workspaceRegistry')?.list().map(workspace => workspace.path) ?? []
    } catch (error) {
      this.ctx.logger.warn(`project-history: the Workspaces were not listed for the sync: ${messageOf(error)}`)
      return []
    }
  }

  /** The id of a new Workspace of a folder that a download made. */
  private async workspaceOf(directory: string): Promise<WorkspaceId> {
    const registry = this.ctx.get('workspaceRegistry')
    if (registry === undefined) throw new Error('This WASD Engine has no Workspaces to open the downloaded game in.')
    return (await registry.create(directory, projectName(directory))).id
  }

  /** The open game project of a folder, or the Remote's `not-a-project` failure. */
  private async project(directory: string): Promise<Project> {
    const opened = await this.history.open(absolute(directory))
    if (opened instanceof Project) return opened
    if (opened.state === 'git-missing') throw new RemoteError('projectHistory/git-missing', 'No Git runs on this computer.', { directory })
    throw new RemoteError('projectHistory/not-a-project', `${directory} keeps no versions.`, { directory })
  }

  private observe(session: Session, event: SessionEvent): void {
    if (this.work.closing.aborted) return
    switch (event.type) {
      case 'turn/start':
        this.turnStarted(session, event.data.turn)
        return
      case 'user/message': {
        // The turn's prompt is its first user message; notes and later steering do not label it.
        const started = this.turns.get(session.id)
        if (event.data.source.kind !== 'user' || this.labels.has(session.id) || started === undefined) return
        this.labels.set(session.id, event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n'))
        // The user's own prompt continues the game on this computer, taking it from another computer that holds it.
        void started.then((project) => {
          if (project !== undefined) this.sync.claim(project, true)
        })
        return
      }
      case 'turn/end':
        this.turnEnded(session, event.data.turn)
        return
      default:
        // Other Session events do not change versions.
        return
    }
  }

  private turnStarted(session: Session, turn: number): void {
    const directory = this.directoryOf(session)
    if (directory === undefined) return
    this.labels.delete(session.id)
    const started = this.history.open(directory).then(async (opened) => {
      if (!(opened instanceof Project)) return undefined
      // A newer version from another computer replaces a copy that fell behind before the turn's first tool runs.
      await this.sync.catchUp(opened, this.config.turnSyncWaitMs)
      await this.history.turnStarted(opened, session.id, turn)
      this.sync.claim(opened, false)
      return opened
    }).catch((error: unknown) => {
      if (!this.work.closing.aborted) this.ctx.logger.warn(`project-history: the turn in ${directory} has no versions: ${messageOf(error)}`)
      return undefined
    })
    this.turns.set(session.id, started)
    void this.work.track(started)
  }

  private turnEnded(session: Session, turn: number): void {
    const started = this.turns.get(session.id)
    if (started === undefined) return
    this.turns.delete(session.id)
    const label = this.labels.get(session.id) ?? ''
    this.labels.delete(session.id)
    this.background(started.then(async (project) => {
      if (project === undefined) return
      this.history.prompted(project, session.id, label)
      if (await this.history.turnEnded(project, session.id, turn) !== undefined) this.syncSoon(project)
    }), 'saving the version at the end of a turn', 'bounded')
  }

  /**
   * Count a connected agent's game tool call in a Session's game project as work there, so the versions saved between
   * turns keep the agent's changes and the sync backs them up.
   */
  private connectedWork(session: Session): void {
    const directory = this.directoryOf(session)
    if (this.work.closing.aborted || directory === undefined) return
    this.background(this.history.open(directory).then((opened) => {
      if (opened instanceof Project) opened.lastActivity = Date.now()
    }), 'opening the game project a connected agent works in')
  }

  /** A Session that ends while its turn is open leaves no turn open in its project. */
  private async forget(session: Session): Promise<void> {
    const started = this.turns.get(session.id)
    this.turns.delete(session.id)
    this.labels.delete(session.id)
    for (const note of this.notes) note.delivered.delete(session.id)
    const project = await started
    project?.turns.delete(session.id)
  }

  /** Save the changes made between turns in projects in use. */
  private async saveChanges(): Promise<void> {
    const now = Date.now()
    for (const project of await this.history.opened()) {
      if (this.work.closing.aborted) return
      if (project.busy || now - Math.max(project.lastActivity, project.lastViewed) > this.config.activeMs) continue
      try {
        const saved = await project.run(async () => project.busy ? undefined : await this.history.snapshot(project, { kind: 'timer', label: '' }))
        if (saved?.created === true) this.syncSoon(project)
      } catch (error) {
        if (!this.work.stopped.aborted) this.ctx.logger.warn(`project-history: the version of ${project.directory} was not saved: ${messageOf(error)}`)
      }
    }
  }

  private syncSoon(project: Project): void {
    if (this.work.closing.aborted) return
    clearTimeout(this.syncTimers.get(project.id))
    this.syncTimers.set(project.id, setTimeout(() => {
      this.syncTimers.delete(project.id)
      void this.sync.sync(project)
    }, this.config.syncAfterTurnMs))
  }

  /** Run work that only disposal waits for, and report its failure unless disposal ended it. */
  private background(work: Promise<unknown>, what: string, wait?: ClosingWait): void {
    this.work.track(work, wait).catch((error: unknown) => {
      if (!this.work.closing.aborted) this.ctx.logger.warn(`project-history: ${what} failed: ${messageOf(error)}`)
    })
  }

  /**
   * Tell the live agents of a project's Sessions which files changed and which files no version held were moved out
   * of the way, and keep the note for Sessions that resume. Settles once the agents have the note, so that a prompt
   * sent afterwards reaches the model with it; an agent whose folder takes longer than `noteWaitMs` to look up gets it
   * later.
   */
  private async filesChanged(project: Project, cause: NoteCause, outcome: RestoreOutcome): Promise<void> {
    const { changed, kept } = outcome
    if (kept !== undefined) {
      this.ctx.logger.info(`project-history: ${String(kept.paths.length)} files that no version held stood where the ${cause.kind} of ${project.directory} wrote and were moved to ${kept.folder}`)
    }
    const note: PendingNote = { at: Date.now(), directory: project.directory, cause, changed, kept, delivered: new Set() }
    this.notes.push(note)
    const projectNotes = this.notes.filter(entry => entry.directory === project.directory)
    if (projectNotes.length > KEPT_NOTES) this.notes.splice(this.notes.indexOf(projectNotes[0] as PendingNote), 1)
    const agents = this.ctx.get('agents')?.list() ?? []
    await this.work.waitFor(Promise.all(agents.map(agent => this.deliver(agent, note))), this.config.noteWaitMs)
  }

  /** Deliver the notes a resumed Session has not received. */
  private async deliverPending(agent: Agent): Promise<void> {
    for (const note of [...this.notes]) await this.deliver(agent, note)
  }

  /** Give an agent a note, unless its folder is outside the project or its Session has it, and report a failure. */
  private async deliver(agent: Agent, note: PendingNote): Promise<void> {
    const { session } = agent
    try {
      const directory = this.directoryOf(session)
      if (directory === undefined) return
      const real = await realpath(directory).catch(() => directory)
      if (!inside(real, note.directory) || note.delivered.has(session.id)) return
      agent.inject(noteMessage(note.cause, note.changed, this.config.noteMaxFiles, note.kept))
      note.delivered.add(session.id)
    } catch (error) {
      // As when the Session closed during the lookup; it still lacks the note, so it gets it when it resumes.
      if (!this.work.closing.aborted) this.ctx.logger.warn(`project-history: the Session ${session.id} was not told which files changed in ${note.directory}: ${messageOf(error)}`)
    }
  }

  /** Tell the first conversation in a project downloaded from the account the latest prompts that changed it. */
  private async handoff(agent: Agent): Promise<void> {
    const directory = this.directoryOf(agent.session)
    if (directory === undefined) return
    try {
      const opened = await this.history.open(directory)
      if (!(opened instanceof Project) || !await this.history.takeHandoff(opened)) return
      const prompts = (await opened.store.list())
        .filter(version => version.kind === 'turn' && version.label !== '')
        .map(version => ({ label: version.label, savedAt: version.createdAt, deviceName: version.deviceName }))
      agent.inject(handoffMessage(prompts, this.config.handoffPrompts))
    } catch (error) {
      this.ctx.logger.warn(`project-history: the first conversation in ${directory} was not told where its work came from: ${messageOf(error)}`)
    }
  }

  /** The folder of a top-level Session; Sessions of subagents run inside their parent's turn. */
  private directoryOf(session: Session): string | undefined {
    const { cwd, origin, delegationDepth } = session.header
    if (origin === 'subagent' || (delegationDepth ?? 0) > 0) return undefined
    return this.ctx.get('workingDirectory')?.get(session) ?? cwd
  }

  private async access(): Promise<AccountAccess | undefined> {
    const session = await this.ctx.get('deepseekAccount')?.getPlatformSession()
    if (session === null || session === undefined || session.userId === null) return undefined
    return { origin: new URL(session.origin).origin, token: session.token, account: accountFingerprint(session.userId) }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** A project id: the UUID of its identity file. */
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/** A project id from a Remote caller, or the Remote's `not-found` failure. */
function projectIdOf(projectId: string): ProjectId {
  if (!PROJECT_ID.test(projectId)) throw new RemoteError('projectHistory/not-found', `${projectId} is not a project id.`, { projectId })
  return brandString<ProjectId>(projectId)
}

/** The Git the version stores use: the configured one, else the shipped Git, else the computer's, if new enough. */
async function findGit(config: Config): Promise<string | undefined> {
  if (config.gitPath !== undefined) return config.gitPath
  const found = await resolveGit(['shipped', 'system'])
  if (found === undefined) return undefined
  if (found.source === 'system' && !await gitAtLeast(found.path, MINIMUM_GIT, config.gitTimeoutMs)) return undefined
  return found.path
}

/** Run history and sync work, reporting their failures as the Remote's codes. */
async function remoteErrors<T>(subject: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof HistoryError) {
      switch (error.code) {
        case 'busy':
          throw new RemoteError('projectHistory/busy', error.message, { directory: subject }, { cause: error })
        case 'unknown-version':
          throw new RemoteError('projectHistory/unknown-version', error.message, { version: '' }, { cause: error })
        case 'git-missing':
          throw new RemoteError('projectHistory/git-missing', error.message, { directory: subject }, { cause: error })
      }
    }
    if (error instanceof UndoConflictError) throw new RemoteError('projectHistory/conflict', error.message, { paths: error.paths }, { cause: error })
    if (error instanceof SyncError) {
      switch (error.code) {
        case 'signed-out':
          throw new RemoteError('projectHistory/signed-out', error.message, { directory: subject }, { cause: error })
        case 'not-found':
          throw new RemoteError('projectHistory/not-found', error.message, { projectId: subject }, { cause: error })
        case 'no-base':
          throw new RemoteError('projectHistory/no-base', error.message, { directory: subject }, { cause: error })
        case 'exists':
          throw new RemoteError('projectHistory/exists', error.message, { path: error.details.path ?? '' }, { cause: error })
        case 'no-space':
          throw new RemoteError('projectHistory/no-space', error.message, { needed: error.details.needed ?? 0, available: error.details.available ?? 0 }, { cause: error })
      }
    }
    if (error instanceof AccountApiError) throw new RemoteError('projectHistory/account', error.message, { status: error.status, code: error.code }, { cause: error })
    throw error
  }
}

function restoreView(version: StoredVersion, outcome: RestoreOutcome): RestoreResultView {
  return {
    version: versionId(version.id),
    changed: outcome.changed,
    kept: outcome.kept === undefined ? null : { folder: outcome.kept.folder, paths: outcome.kept.paths },
  }
}

function statusView(project: Project, sync: SyncView): ProjectStatusView {
  return { directory: project.directory, projectId: project.id, name: projectName(project.directory), history: 'on', sync, revision: project.store.revision }
}

function versionView(
  version: StoredVersion, deviceId: string,
  backup: { readonly held: ReadonlySet<string>; readonly current: string | null }, listed: ReadonlySet<string>,
): VersionView {
  return {
    id: versionId(version.id),
    kind: version.kind,
    label: version.label,
    createdAt: version.createdAt,
    filesChanged: version.filesChanged,
    deviceName: version.deviceName,
    here: version.deviceId === deviceId,
    ...(version.turnStart !== undefined && listed.has(version.turnStart) ? { turnStart: version.turnStart } : {}),
    backedUp: backup.held.has(version.id),
    latest: backup.current === version.id,
  }
}

function absolute(directory: string): string {
  if (!isAbsolute(directory)) throw new Error('directory must be an absolute path.')
  return directory
}

function inside(child: string, parent: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
