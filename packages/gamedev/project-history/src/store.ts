/**
 * The version store of one game project: a Git folder in the app's data folder, never in the project, whose work tree
 * is the project folder and whose index is its own. Each version is a commit with no parent that holds the whole
 * project, so pruning a version frees exactly the files no other version holds; `refs/wasd/versions/<id>` lists the
 * versions and `refs/wasd/latest` names the newest, and each commit's message carries its label and metadata as
 * `WASD-*` trailers. The store holds its own copy of every file and borrows nothing from the project's own `.git`, so
 * the user's own Git commands never break a version; the files of a nested Git repository, such as an add-on cloned
 * with Git, are versioned as ordinary files. A restore never destroys a file that no version holds: a file of that kind
 * where the restore writes is moved to the kept folder first. Files that hold secrets stay out of every new version,
 * also those that earlier versions hold ({@link StoreExcludes.secrets}). Callers serialize all calls on one store.
 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ChangedFileView, VersionId, VersionKind } from './types.ts'
import { GitCommandError, StoreGit, userExcludesFile, type GitLimits } from './git.ts'

/** What a new version records besides the project's files. */
export interface VersionMeta {
  /** What saves it. */
  readonly kind: VersionKind
  /** The label shown in History, such as the first line of the turn's prompt; cut to {@link LABEL_MAX_CHARS}. */
  readonly label: string
  /** This computer's id. */
  readonly deviceId: string
  /** This computer's name. */
  readonly deviceName: string
  /** The Session of the turn that saves it. */
  readonly sessionId?: string
  /** The turn's number. */
  readonly turn?: number
  /** For the version that ends a turn, the version saved when it started. */
  readonly turnStart?: VersionId
  /** The commit the project's own Git repository had checked out, when it has one. */
  readonly head?: string
}

/** A saved version with its metadata. */
export interface StoredVersion {
  /** The version's id: its commit's id. */
  readonly id: VersionId
  /** The id of the Git tree that holds its files. */
  readonly tree: string
  /** When it was saved, in milliseconds since the epoch. */
  readonly createdAt: number
  /** What saved it. */
  readonly kind: VersionKind
  /** Its label. */
  readonly label: string
  /** The id of the computer that saved it. */
  readonly deviceId: string
  /** The name of the computer that saved it. */
  readonly deviceName: string
  /** The version it was based on: the newest version of the store that saved it, before it. */
  readonly basedOn?: VersionId
  /** The Session of its turn. */
  readonly sessionId?: string
  /** Its turn's number. */
  readonly turn?: number
  /** For the version that ended a turn, the version saved when it started. */
  readonly turnStart?: VersionId
  /** The commit the project's own Git repository had checked out. */
  readonly head?: string
  /** Files changed since the version it was based on. */
  readonly filesChanged: number
}

/** Paths and sizes that keep files out of every version. */
export interface StoreExcludes {
  /**
   * Git exclude patterns, as `info/exclude` reads them, besides the project's own `.gitignore` files, the
   * `.git/info/exclude` of the project's own repository, and the user's global Git ignore file.
   */
  readonly patterns: readonly string[]
  /**
   * Git exclude patterns, after `patterns`, of the files that hold secrets. Git goes on saving a file that its index
   * has, whatever the patterns say, so the store drops these files from its index: versions saved before a pattern was
   * here may hold them, and later ones do not, unless a `!` pattern of the project or the user lets one in.
   */
  readonly secrets: readonly string[]
  /** Bytes a file not yet in a version may hold; a larger one stays out until it shrinks. */
  readonly maxFileBytes: number
  /**
   * The folder, relative to the project folder with `/` separators, that receives the files no version holds which
   * stand where a restore writes; it stays out of versions.
   */
  readonly keptDir: string
}

/** How long versions are kept: all of them, then the newest of each hour, then the newest of each day. */
export interface RetentionPolicy {
  /** Milliseconds during which every version is kept. */
  readonly keepAllMs: number
  /** Milliseconds during which the newest version of each hour is kept; older versions keep the newest of each day. */
  readonly keepHourlyMs: number
}

/** Files no version held that stood where a restore wrote, and the folder that now holds them. */
export interface KeptFiles {
  /** The folder, relative to the project folder with `/` separators, such as `.wasdengine/kept/2026-12-13T10-15-30-123Z`. */
  readonly folder: string
  /** Their former paths relative to the project folder, with `/` separators; a folder's path stands for all of it. */
  readonly paths: readonly string[]
}

/** What a restore or an applied change did to the project folder. */
export interface RestoreOutcome {
  /** The files that changed, sorted by path. */
  readonly changed: ChangedFileView[]
  /** The files no version held that were moved out of the way, or undefined when none were. */
  readonly kept: KeptFiles | undefined
}

/** The longest label a version keeps, in characters. */
export const LABEL_MAX_CHARS = 200

/** The first line of every version's commit message. */
const VERSION_SUBJECT = 'WASD Engine version'

/** The ref that names a store's newest version. */
const LATEST_REF = 'refs/wasd/latest'

/** The prefix of the refs that list a store's versions. */
const VERSIONS_REF = 'refs/wasd/versions/'

/** The file of a store whose removed versions still have files in it, which the next {@link VersionStore.compact} deletes. */
const COMPACT_DUE_FILE = 'compact-due'

/** Above the project's .gitattributes: no line-ending conversion, clean filter, keyword expansion, or re-encoding. */
const STORE_ATTRIBUTES = '* -text -filter -ident !working-tree-encoding\n'

/** The id Git gives a missing file in a comparison. */
const ZERO_ID = /^0+$/u

const COMMIT_ID = /^[0-9a-f]{40}$/u

/** Exit statuses of `git merge-file` that count conflicts (1 to 127) or report files it cannot merge (255). */
const MERGE_FILE_FAILURES = [...Array.from({ length: 127 }, (_, index) => index + 1), 255]

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** One side of a file's change between two trees. */
interface TreeEntry {
  readonly mode: string
  readonly blob: string
}

/** A file's change between two trees: what it was and what it became; absent sides are undefined. */
interface TreeChange {
  readonly path: string
  readonly before: TreeEntry | undefined
  readonly after: TreeEntry | undefined
}

/** How the project folder's file system compares names, which decides when two names are one file. */
interface NameFolding {
  /** Names that differ only in letter case are one file. */
  readonly case: boolean
  /** Names that differ only in Unicode normalization form are one file. */
  readonly form: boolean
}

/**
 * Why {@link VersionStore.applyChange} changed nothing: the files whose current text differs from where the change
 * starts in a way that cannot be combined with it.
 */
export class UndoConflictError extends Error {
  override name = 'UndoConflictError'

  /** @param paths - the files, with `/` separators. */
  constructor(readonly paths: readonly string[]) {
    super(`These files cannot be combined: ${paths.join(', ')}`)
  }
}

/** One game project's version store. */
export class VersionStore {
  private latestCache: StoredVersion | null | undefined
  private changeCount = 0
  private globalExcludes: Promise<string | undefined> | undefined

  private constructor(readonly git: StoreGit, private readonly excludes: StoreExcludes, private readonly folding: NameFolding) {}

  /** Counts the changes to this store's versions and its newest version since it was opened. */
  get revision(): number {
    return this.changeCount
  }

  /**
   * Open a store, making it on first use, and write its configuration, attributes, and exclude patterns. The store
   * compares names as the project folder's file system does, which a look at the folder's entries decides.
   * @param executable - absolute path of the Git program.
   * @param storeDir - the store's Git folder.
   * @param projectDir - the project folder, the store's work tree.
   * @param excludes - what stays out of versions.
   * @param limits - bounds of every Git command.
   * @param stop - once aborted, as when the app closes, no Git command starts, and saving a version and listing files end.
   * @returns the store.
   * @throws {@link GitCommandError} when Git cannot make or configure the store.
   */
  static async open(
    executable: string, storeDir: string, projectDir: string, excludes: StoreExcludes, limits: GitLimits, stop: AbortSignal,
  ): Promise<VersionStore> {
    await mkdir(storeDir, { recursive: true })
    const git = new StoreGit(executable, storeDir, projectDir, limits, stop)
    // An empty template copies no hooks; a bare store keeps the project path out of its configuration.
    if (!await exists(join(storeDir, 'HEAD'))) await git.run({ args: ['init', '--bare', '--quiet', '--template=', storeDir], outsideStore: true })
    await mkdir(join(storeDir, 'info'), { recursive: true })
    await writeChanged(join(storeDir, 'info', 'attributes'), STORE_ATTRIBUTES)
    const store = new VersionStore(git, excludes, await configure(git, projectDir))
    await store.writeExcludes()
    return store
  }

  /**
   * The newest version.
   * @returns it, or undefined when the store has none.
   */
  async latest(): Promise<StoredVersion | undefined> {
    if (this.latestCache === undefined) {
      const id = await this.ref(LATEST_REF)
      this.latestCache = id === undefined ? null : await this.get(id) ?? null
    }
    return this.latestCache ?? undefined
  }

  /**
   * Save the project's files as a new version, unless they equal the newest version's but for secrets that version
   * holds.
   * @param meta - what the version records.
   * @param options - `force` saves a version even when the files are unchanged, as a restore does to mark itself;
   * `signal` ends the Git commands that read the files and write the version.
   * @returns the newest version afterwards and whether this call saved it.
   * @throws {@link GitCommandError} when Git fails.
   */
  async snapshot(
    meta: VersionMeta, options: { readonly force?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<{ readonly version: StoredVersion; readonly created: boolean }> {
    const signal = options.signal === undefined ? this.git.stop : AbortSignal.any([options.signal, this.git.stop])
    await this.writeExcludes()
    await this.excludeLargeFiles(signal)
    await this.unlockIndex()
    await this.forgetSecrets(signal)
    if (this.folding.case || this.folding.form) await this.recordRenamedSpellings(signal)
    // Exit status 1: some files could not be read, such as a file another program holds open; the rest are saved.
    const added = await this.git.run({ args: ['add', '--all', '--ignore-errors', '--', '.'], allowExit: [1], signal })
    await this.addNestedRepositories(added.exitCode !== 0, signal)
    const tree = (await this.git.text(['write-tree'], { signal })).trim()
    const latest = await this.latest()
    const changes = latest === undefined ? undefined : await this.treeChanges(latest.tree, tree)
    if (latest !== undefined && changes?.length === 0 && options.force !== true) return { version: latest, created: false }
    const filesChanged = changes === undefined ? await this.countFiles(tree) : changes.length
    const createdAt = Math.max(Date.now(), (latest?.createdAt ?? 0) + 1)
    const message = versionMessage({ ...meta, basedOn: latest?.id, filesChanged, createdAt })
    const date = `@${String(Math.floor(createdAt / 1000))} +0000`
    const id = (await this.git.text(['commit-tree', tree, '-F', '-'], {
      input: message, env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, signal,
    })).trim()
    // One transaction, so a version is never listed without being the newest.
    await this.git.run({ args: ['update-ref', '--stdin'], input: `update ${VERSIONS_REF}${id} ${id}\nupdate ${LATEST_REF} ${id}\n` })
    const version = parseVersion(id, tree, message)
    this.latestCache = version
    this.changeCount++
    return { version, created: true }
  }

  /**
   * Every version, newest first.
   * @returns the versions.
   */
  async list(): Promise<StoredVersion[]> {
    const output = await this.git.text(['for-each-ref', '--format=%(objectname)%00%(tree)%00%(contents)%00', VERSIONS_REF])
    const fields = output.split('\0')
    const versions: StoredVersion[] = []
    for (let index = 0; index + 2 < fields.length; index += 3) {
      const id = (fields[index] ?? '').trim()
      const tree = fields[index + 1] ?? ''
      if (!COMMIT_ID.test(id)) continue
      versions.push(parseVersion(id, tree, fields[index + 2] ?? ''))
    }
    return versions.sort((a, b) => b.createdAt - a.createdAt)
  }

  /**
   * One version.
   * @param id - the version's id.
   * @returns it, or undefined when the store does not list it.
   */
  async get(id: string): Promise<StoredVersion | undefined> {
    if (!COMMIT_ID.test(id)) return undefined
    const result = await this.git.run({
      args: ['for-each-ref', '--format=%(objectname)%00%(tree)%00%(contents)%00', `${VERSIONS_REF}${id}`],
    })
    const [found, tree, contents] = result.stdout.toString('utf8').split('\0')
    return found?.trim() === id ? parseVersion(id, tree ?? '', contents ?? '') : undefined
  }

  /**
   * The files a version changed since the version it was based on, or since an empty project. When the store no
   * longer holds the version it was based on, the files are compared with the newest older version it holds.
   * @param version - the version.
   * @param since - the version to compare with; defaults to the one it was based on.
   * @returns the changed files, sorted by path.
   */
  async changes(version: StoredVersion, since?: StoredVersion): Promise<ChangedFileView[]> {
    let base = since ?? (version.basedOn === undefined ? undefined : await this.get(version.basedOn))
    if (base === undefined && since === undefined && version.basedOn !== undefined) {
      // Pruning removed the version it was based on.
      base = (await this.list()).find(other => other.createdAt < version.createdAt)
    }
    const changes = base === undefined
      ? (await this.treeFiles(version.tree)).map(path => ({ path, before: undefined, after: { mode: '', blob: '' } }))
      : await this.treeChanges(base.tree, version.tree)
    return changes.map(changeView).sort((a, b) => a.path.localeCompare(b.path))
  }

  /**
   * Put a version's files into the project folder: every file, or only the named ones. A file the version lacks is
   * deleted; files that stay out of versions are left alone, but one that stands where the version writes, such as an
   * ignored file at a path the version holds or a folder where the version holds a file, is first moved to the kept
   * folder ({@link StoreExcludes.keptDir}). A file whose name differs from the version's only where the file system
   * ignores it, in letter case or Unicode form, takes the version's name. Restoring every file leaves the files that
   * hold secrets as the folder has them, and writes one that the version holds only where the folder lacks it. The
   * caller saves a version first, so nothing that a version can hold is lost.
   * @param version - the version to restore.
   * @param paths - the files to restore, with `/` separators; all when omitted.
   * @param signal - ends a restore of every file partway, for a folder that is deleted then, as a download's is.
   * @returns the files that changed and the files moved out of the way.
   * @throws Error when a file in the way cannot be moved; nothing changes then.
   */
  async restore(version: StoredVersion, paths?: readonly string[], signal?: AbortSignal): Promise<RestoreOutcome> {
    const before = await this.latest()
    if (paths !== undefined && paths.length === 0) return { changed: [], kept: undefined }
    await this.unlockIndex()
    const source = paths === undefined ? await this.withoutPresentSecrets(version.tree) : version.tree
    const kept = await this.prepareWrites(await this.treeEntries(source, paths))
    if (paths === undefined) {
      await this.git.run({ args: ['restore', `--source=${source}`, '--staged', '--worktree', '--no-overlay', '--', '.'], ...signalOf(signal) })
    } else {
      await this.git.run({
        args: ['restore', `--source=${source}`, '--staged', '--worktree', '--no-overlay', '--pathspec-from-file=-', '--pathspec-file-nul'],
        input: paths.join('\0'),
      })
    }
    if (before === undefined) return { changed: await this.changes(version), kept }
    const changes = await this.treeChanges(before.tree, source)
    const selected = paths === undefined ? changes : changes.filter(change => paths.includes(change.path))
    return { changed: selected.map(changeView).sort((a, b) => a.path.localeCompare(b.path)), kept }
  }

  /**
   * Apply the change from one version to another onto the project folder's current files: each file the change
   * touches becomes what it is in `to`. A file that also differs from `from` in the current files keeps those
   * differences when its text combines with the change, its executable bit too; otherwise nothing changes and the
   * files are reported. Undoing a turn applies the change from the version that ended it to the version that started
   * it; combining another computer's version applies the change from the last version both had to it. Files no
   * version holds that stand where the change writes are moved out of the way as {@link restore} does, and files that
   * hold secrets stay as they are. The caller saves a version first.
   * @param from - the version the change starts from.
   * @param to - the version the change leads to.
   * @param refused - files the change may not touch, such as files another Session's turn changed meanwhile; each one
   * the change would touch is reported as a conflict.
   * @returns the files that changed and the files moved out of the way.
   * @throws {@link UndoConflictError} when a file differs in a way that cannot be combined with the change.
   */
  async applyChange(from: StoredVersion, to: StoredVersion, refused: ReadonlySet<string> = new Set()): Promise<RestoreOutcome> {
    const current = await this.latest()
    if (current === undefined) return { changed: [], kept: undefined }
    const secrets = new Set([...await this.secretsIn(from.tree), ...await this.secretsIn(to.tree)])
    const change = (await this.treeChanges(from.tree, to.tree)).filter(entry => !secrets.has(entry.path))
    const differences = new Map((await this.treeChanges(from.tree, current.tree)).map(entry => [entry.path, entry]))
    const updates: { readonly path: string; readonly entry: TreeEntry | undefined }[] = []
    const conflicts: string[] = []
    for (const file of change) {
      const difference = differences.get(file.path)
      const now = difference === undefined ? file.before : difference.after
      if (sameEntry(now, file.after)) continue
      if (refused.has(file.path)) {
        conflicts.push(file.path)
        continue
      }
      if (sameEntry(now, file.before)) {
        updates.push({ path: file.path, entry: file.after })
        continue
      }
      const merged = await this.mergeText(now, file.before, file.after)
      if (merged === undefined) conflicts.push(file.path)
      else updates.push({ path: file.path, entry: merged })
    }
    if (conflicts.length > 0) throw new UndoConflictError(conflicts.sort())
    if (updates.length === 0) return { changed: [], kept: undefined }
    const target = await this.treeWith(current.tree, updates)
    const writes = new Map(updates.flatMap(update => update.entry === undefined ? [] : [[update.path, update.entry] as const]))
    const kept = await this.prepareWrites(writes)
    await this.git.run({
      args: ['restore', `--source=${target}`, '--staged', '--worktree', '--no-overlay', '--pathspec-from-file=-', '--pathspec-file-nul'],
      input: updates.map(update => update.path).join('\0'),
    })
    const changed = (await this.treeChanges(current.tree, target)).map(changeView).sort((a, b) => a.path.localeCompare(b.path))
    return { changed, kept }
  }

  /**
   * Whether a version holds a file that holds secrets, as one saved before its pattern was here may.
   * @param version - the version.
   * @returns whether it holds one that {@link snapshot} leaves out now.
   */
  async holdsSecrets(version: StoredVersion): Promise<boolean> {
    return (await this.secretsIn(version.tree)).length > 0
  }

  /**
   * Whether every file that differs between two versions is as a third version holds it, as after a restore of the
   * third version that stopped partway.
   * @param from - the version before.
   * @param now - the version after.
   * @param target - the third version.
   * @returns whether no file changed from `from` to `now` in another way.
   */
  async changedToward(from: StoredVersion, now: StoredVersion, target: StoredVersion): Promise<boolean> {
    const pending = await this.changedPaths(now, target)
    return (await this.treeChanges(from.tree, now.tree)).every(change => !pending.has(change.path))
  }

  /**
   * The paths of the files that differ between two versions.
   * @param from - one version.
   * @param to - the other version.
   * @returns the paths, with `/` separators.
   */
  async changedPaths(from: StoredVersion, to: StoredVersion): Promise<Set<string>> {
    return new Set((await this.treeChanges(from.tree, to.tree)).map(change => change.path))
  }

  /**
   * Remove versions the retention policy no longer keeps, and free the files only they held. The version that started
   * a kept turn stays with it, so the turn can still be undone.
   * @param policy - how long versions are kept.
   * @param keep - versions kept regardless, such as the one this computer last synced.
   * @param now - the current time, in milliseconds since the epoch.
   * @returns the ids of the removed versions.
   */
  async prune(policy: RetentionPolicy, keep: ReadonlySet<string>, now: number): Promise<string[]> {
    const versions = await this.list()
    const latest = await this.latest()
    const kept = new Set<string>(keep)
    if (latest !== undefined) kept.add(latest.id)
    const buckets = new Set<string>()
    for (const version of versions) {
      const age = now - version.createdAt
      if (age <= policy.keepAllMs) {
        kept.add(version.id)
        continue
      }
      const bucket = age <= policy.keepHourlyMs ? `h${String(Math.floor(version.createdAt / HOUR_MS))}` : `d${String(Math.floor(version.createdAt / DAY_MS))}`
      // Newest first, so the first version of each bucket is its newest.
      if (!buckets.has(bucket)) {
        buckets.add(bucket)
        kept.add(version.id)
      }
    }
    for (const version of versions) {
      if (kept.has(version.id) && version.turnStart !== undefined) kept.add(version.turnStart)
    }
    const removed = versions.filter(version => !kept.has(version.id)).map(version => version.id)
    if (removed.length > 0) {
      await writeFile(join(this.git.gitDir, COMPACT_DUE_FILE), '')
      await this.git.run({ args: ['update-ref', '--stdin'], input: removed.map(id => `delete ${VERSIONS_REF}${id}\n`).join('') })
      this.changeCount++
    }
    return removed
  }

  /**
   * Whether the store holds files of versions that {@link prune} removed, in this run of the app or an earlier one, as
   * when the disk lacked room to compact it or a compaction was ended.
   * @returns whether {@link compact} has files to delete.
   */
  async compactDue(): Promise<boolean> {
    return await exists(join(this.git.gitDir, COMPACT_DUE_FILE))
  }

  /**
   * Repack the store and delete files that no version holds anymore.
   * @param signal - ends the work, which stays due.
   */
  async compact(signal?: AbortSignal): Promise<void> {
    await this.git.run({ args: ['pack-refs', '--all', '--prune'] })
    await this.git.run({ args: ['gc', '--quiet', '--prune=now'], ...signalOf(signal) })
    await rm(join(this.git.gitDir, COMPACT_DUE_FILE), { force: true })
  }

  /**
   * Bytes the store's Git folder takes on disk.
   * @returns the total size of its object files.
   */
  async size(): Promise<number> {
    const output = await this.git.text(['count-objects', '-v'])
    const kib = (field: string): number => Number(/^(\S+): (\d+)$/mu.exec(output.split('\n').find(line => line.startsWith(`${field}:`)) ?? '')?.[2] ?? 0)
    return (kib('size') + kib('size-pack')) * 1024
  }

  /**
   * Write the objects of some versions that the receiver lacks into one pack file: every object of the included
   * versions that no excluded version holds, with deltas only against objects in the same pack. The receiver reads it
   * after the packs that carry the excluded versions.
   * @param include - versions whose files the pack holds.
   * @param exclude - versions whose files the receiver already holds.
   * @param file - the pack file to write; it must not exist.
   * @param signal - ends the work, which then leaves no file.
   * @returns the pack's SHA-256 and size.
   */
  async writePack(
    include: readonly string[], exclude: readonly string[], file: string, signal?: AbortSignal,
  ): Promise<{ readonly sha256: string; readonly bytes: number }> {
    const input = packRevisions(include, exclude)
    return await this.git.toFile({ args: ['pack-objects', '--stdout', '--revs', '--delta-base-offset', '--quiet'], input, ...signalOf(signal) }, file)
  }

  /**
   * The bytes of the objects that {@link writePack} would write for the same versions, before compression, which a pack
   * of them exceeds by no more than its headers and the framing of its compression.
   * @param include - the versions.
   * @param exclude - versions the receiver holds.
   * @param signal - ends the work.
   * @returns the objects' bytes.
   */
  async packBytes(include: readonly string[], exclude: readonly string[], signal?: AbortSignal): Promise<number> {
    const objects = await this.git.text(['rev-list', '--objects', '--no-object-names', '--stdin'], { input: packRevisions(include, exclude), ...signalOf(signal) })
    if (objects.trim() === '') return 0
    return sumLines(await this.git.text(['cat-file', '--batch-check=%(objectsize)'], { input: objects, ...signalOf(signal) }))
  }

  /**
   * The bytes that the store's objects take on disk, which compacting the store writes again at most.
   * @returns the bytes.
   */
  async objectBytes(): Promise<number> {
    const counts = await this.git.text(['count-objects', '-v'])
    let kib = 0
    for (const match of counts.matchAll(/^(?:size|size-pack|size-garbage): (\d+)$/gmu)) kib += Number(match[1])
    return kib * 1024
  }

  /**
   * Add the objects of a pack file to the store after Git checks every object in it.
   * @param file - the pack file.
   * @param signal - ends the work, which then adds nothing.
   */
  async readPack(file: string, signal?: AbortSignal): Promise<void> {
    await this.git.run({ args: ['index-pack', '--stdin'], inputFile: file, ...signalOf(signal) })
  }

  /**
   * Which commits the store holds, listed as versions or not, such as versions that a pack carried.
   * @param ids - the commits' ids.
   * @returns the ids among them whose commit the store holds, each once, in their order.
   */
  async present(ids: readonly string[]): Promise<string[]> {
    const candidates = [...new Set(ids)].filter(id => COMMIT_ID.test(id))
    if (candidates.length === 0) return []
    const output = await this.git.text(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${candidates.join('\n')}\n` })
    const commits = new Set(output.split('\n').flatMap(line => /^([0-9a-f]{40}) commit$/u.exec(line)?.slice(1, 2) ?? []))
    return candidates.filter(id => commits.has(id))
  }

  /**
   * Whether the store holds every object of some commits: the commits, their trees, and their files. A pack that
   * builds on objects the store deleted after it read an earlier pack leaves a version incomplete.
   * @param ids - the commits.
   * @param signal - ends the check.
   * @returns whether all of them and all of their objects are here.
   */
  async complete(ids: readonly string[], signal?: AbortSignal): Promise<boolean> {
    if (ids.length === 0) return true
    const result = await this.git.run({
      args: ['rev-list', '--objects', '--missing=print', '--no-object-names', '--stdin'], input: `${ids.join('\n')}\n`, allowExit: [128], ...signalOf(signal),
    })
    return result.exitCode === 0 && !result.stdout.toString('utf8').split('\n').some(line => line.startsWith('?'))
  }

  /**
   * List versions whose objects the store holds, such as versions another computer uploaded.
   * @param ids - the versions' ids.
   * @returns the ids the store now lists.
   */
  async adopt(ids: readonly string[]): Promise<string[]> {
    const adopted = await this.present(ids)
    if (adopted.length === 0) return []
    await this.git.run({ args: ['update-ref', '--stdin'], input: adopted.map(id => `update ${VERSIONS_REF}${id} ${id}\n`).join('') })
    this.changeCount++
    return adopted
  }

  /**
   * Make a version the store's newest, as after {@link restore} put another computer's version into the project
   * folder and the store's index.
   * @param version - the version.
   */
  async setLatest(version: StoredVersion): Promise<void> {
    await this.git.run({ args: ['update-ref', LATEST_REF, version.id] })
    this.latestCache = version
    this.changeCount++
  }

  /**
   * The file of a version, as bytes.
   * @param version - the version.
   * @param path - the file's path with `/` separators.
   * @returns its bytes, or undefined when the version lacks it.
   */
  async readFile(version: StoredVersion, path: string): Promise<Buffer | undefined> {
    const result = await this.git.run({ args: ['cat-file', 'blob', `${version.id}:${path}`], allowExit: [128] })
    return result.exitCode === 0 ? result.stdout : undefined
  }

  /**
   * How many of a version's files the project folder holds, looking for at most some of them, as a check that a
   * folder is the one the store served.
   * @param version - the version.
   * @param sample - the most files to look for.
   * @returns the files looked for and the ones found.
   */
  async filesPresent(version: StoredVersion, sample: number): Promise<{ readonly checked: number; readonly found: number }> {
    const all = await this.treeFiles(version.tree)
    // Spread over the whole tree, so one folder's files do not decide.
    const step = Math.max(1, Math.floor(all.length / sample))
    const files = all.filter((_, index) => index % step === 0).slice(0, sample)
    let found = 0
    for (const path of files) if (await exists(join(this.git.workTree, ...path.split('/')))) found++
    return { checked: files.length, found }
  }

  /**
   * Whether the folder holds a file that the excludes and ignore rules leave in and the store's index lacks, as any such
   * file before the store's first version; files over `maxFileBytes` count. Git names a folder holding such files once,
   * and not its files, so the listing stays short.
   * @returns whether it holds one.
   */
  async holdsNewFiles(): Promise<boolean> {
    return await this.git.text(['ls-files', '--others', '--exclude-standard', '--directory', '--no-empty-directory', '-z'], { signal: this.git.stop }) !== ''
  }

  /**
   * The files a first version would hold: their number and bytes, files kept out for their size excluded. Counting
   * stops past the limits, so a folder far over them costs no more than one over them.
   * @param maxFiles - the most files the caller allows.
   * @param maxBytes - the most bytes the caller allows.
   * @returns the files counted and their bytes.
   */
  async pendingFiles(maxFiles: number, maxBytes: number): Promise<{ readonly count: number; readonly bytes: number }> {
    const { stop } = this.git
    await this.excludeLargeFiles(stop)
    let output: string
    try {
      output = await this.git.text(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { signal: stop })
    } catch (error) {
      // A listing longer than the output limit names more files than any limit allows.
      if (error instanceof GitCommandError && error.exitCode === null && !stop.aborted) {
        return { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER }
      }
      throw error
    }
    let count = 0
    let bytes = 0
    for (const path of output.split('\0')) {
      if (path === '') continue
      stop.throwIfAborted()
      count++
      bytes += await fileSize(join(this.git.workTree, path)) ?? 0
      if (count > maxFiles || bytes > maxBytes) break
    }
    return { count, bytes }
  }

  /**
   * Read the commit the project's own Git repository has checked out.
   * @returns the commit, or undefined when the project has no repository or Git cannot tell.
   */
  async projectHead(): Promise<string | undefined> {
    const projectGit = join(this.git.workTree, '.git')
    if (!await exists(projectGit)) return undefined
    const result = await this.git.run({
      args: ['--git-dir', projectGit, 'rev-parse', '--verify', '--quiet', 'HEAD'],
      env: { GIT_INDEX_FILE: join(projectGit, 'index') }, allowExit: [1, 128],
    })
    const head = result.stdout.toString('utf8').trim()
    return result.exitCode === 0 && COMMIT_ID.test(head) ? head : undefined
  }

  private async ref(name: string): Promise<string | undefined> {
    const result = await this.git.run({ args: ['rev-parse', '--verify', '--quiet', name], allowExit: [1, 128] })
    const id = result.stdout.toString('utf8').trim()
    return result.exitCode === 0 && COMMIT_ID.test(id) ? id : undefined
  }

  private async countFiles(tree: string): Promise<number> {
    return (await this.treeFiles(tree)).length
  }

  private async treeFiles(tree: string): Promise<string[]> {
    const output = await this.git.text(['ls-tree', '-r', '-z', '--name-only', tree])
    return output.split('\0').filter(path => path !== '')
  }

  /** The files of a tree with their modes and blobs: all of them, or the named ones and the files in named folders. */
  private async treeEntries(tree: string, paths: readonly string[] | undefined): Promise<Map<string, TreeEntry>> {
    const output = await this.git.text(['ls-tree', '-r', '-z', '--full-tree', tree])
    const named = paths === undefined ? undefined : new Set(paths)
    const entries = new Map<string, TreeEntry>()
    for (const line of output.split('\0')) {
      const match = /^(\d{6}) \w+ ([0-9a-f]+)\t(.+)$/su.exec(line)
      if (match === null) continue
      const [, mode = '', blob = '', path = ''] = match
      if (named === undefined || named.has(path) || ancestors(path).some(folder => named.has(folder))) entries.set(path, { mode, blob })
    }
    return entries
  }

  /** The store's index: each file's mode and blob, by path. */
  private async indexEntries(): Promise<Map<string, TreeEntry>> {
    const output = await this.git.text(['ls-files', '--stage', '-z'])
    const entries = new Map<string, TreeEntry>()
    for (const line of output.split('\0')) {
      const match = /^(\d{6}) ([0-9a-f]+) \d\t(.+)$/su.exec(line)
      if (match !== null) entries.set(match[3] ?? '', { mode: match[1] ?? '', blob: match[2] ?? '' })
    }
    return entries
  }

  /**
   * The files that differ between two trees. One that holds secrets and that only `from` has does not count, since
   * versions leave it out without its being deleted.
   */
  private async treeChanges(from: string, to: string): Promise<TreeChange[]> {
    if (from === to) return []
    const output = await this.git.text(['diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', from, to])
    const fields = output.split('\0')
    const changes: TreeChange[] = []
    for (let index = 0; index + 1 < fields.length; index += 2) {
      const header = fields[index] ?? ''
      const path = fields[index + 1] ?? ''
      const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [A-Z]/u.exec(header)
      if (match === null) continue
      const [, beforeMode = '', afterMode = '', beforeBlob = '', afterBlob = ''] = match
      changes.push({
        path,
        before: ZERO_ID.test(beforeBlob) ? undefined : { mode: beforeMode, blob: beforeBlob },
        after: ZERO_ID.test(afterBlob) ? undefined : { mode: afterMode, blob: afterBlob },
      })
    }
    if (changes.every(change => change.after !== undefined)) return changes
    const secrets = new Set(await this.secretsIn(from))
    return changes.filter(change => change.after !== undefined || !secrets.has(change.path))
  }

  /**
   * The files that hold secrets among those of a tree or, without one, of the store's index: the files that a secret
   * pattern matches and that the ignore rules leave out as they are now.
   */
  private async secretsIn(tree?: string, signal?: AbortSignal): Promise<string[]> {
    if (this.excludes.secrets.length === 0) return []
    const matched = async (rules: readonly string[]): Promise<string[]> => {
      const output = await this.git.text(['ls-files', '--cached', '--ignored', '-z', ...rules, ...(tree === undefined ? [] : [`--with-tree=${tree}`])], {
        // An index file that does not exist leaves the tree's files alone in the listing.
        ...(tree === undefined ? {} : { env: { GIT_INDEX_FILE: join(this.git.gitDir, 'none.index') } }), ...signalOf(signal),
      })
      return output.split('\0').filter(path => path !== '')
    }
    const named = await matched(this.excludes.secrets.map(pattern => `--exclude=${pattern}`))
    if (named.length === 0) return []
    const ignored = new Set(await matched(['--exclude-standard']))
    return named.filter(path => ignored.has(path))
  }

  /** Drop the files that hold secrets from the index, which leaves them on disk, so that `git add` passes over them. */
  private async forgetSecrets(signal: AbortSignal): Promise<void> {
    const secrets = await this.secretsIn(undefined, signal)
    if (secrets.length === 0) return
    await this.git.run({ args: ['update-index', '--force-remove', '-z', '--stdin'], input: secrets.join('\0') + '\0', signal })
  }

  /** A tree without those of its files that hold secrets and that the project folder has. */
  private async withoutPresentSecrets(tree: string): Promise<string> {
    const present: string[] = []
    for (const path of await this.secretsIn(tree)) {
      if (await exists(join(this.git.workTree, ...path.split('/')))) present.push(path)
    }
    return present.length === 0 ? tree : await this.treeWith(tree, present.map(path => ({ path, entry: undefined })))
  }

  /** A tree that is `base` with each update's file set or, without an entry, removed. */
  private async treeWith(
    base: string, updates: readonly { readonly path: string; readonly entry: TreeEntry | undefined }[],
  ): Promise<string> {
    const index = join(this.git.gitDir, `undo-${randomUUID()}.index`)
    try {
      await this.git.run({ args: ['read-tree', base], env: { GIT_INDEX_FILE: index } })
      const lines = updates.map(update => update.entry === undefined
        ? `0 ${'0'.repeat(40)}\t${update.path}`
        : `${update.entry.mode} ${update.entry.blob}\t${update.path}`)
      await this.git.run({ args: ['update-index', '-z', '--index-info'], input: lines.join('\0') + '\0', env: { GIT_INDEX_FILE: index } })
      return (await this.git.text(['write-tree'], { env: { GIT_INDEX_FILE: index } })).trim()
    } finally {
      await rm(index, { force: true })
    }
  }

  /**
   * Make the project folder ready for a restore that writes these files: drop from the index each file that the file
   * system takes for one of them by name, so the restore does not delete the file it has just written, and move out of
   * the way the files and folders that no version holds where the restore writes or makes a folder.
   * @param written - the files the restore writes, by path.
   * @returns the files moved out of the way, or undefined when none were.
   */
  private async prepareWrites(written: ReadonlyMap<string, TreeEntry>): Promise<KeptFiles | undefined> {
    const indexed = await this.indexEntries()
    const folded = new Map<string, string>()
    if (this.folding.case || this.folding.form) {
      for (const path of indexed.keys()) folded.set(this.fold(path), path)
      const respelled = [...written.keys()].flatMap((path) => {
        const other = folded.get(this.fold(path))
        return other !== undefined && other !== path && !written.has(other) ? [other] : []
      })
      if (respelled.length > 0) {
        // Only the index entry goes: the file on disk is the one the restore writes under the version's name.
        await this.git.run({ args: ['update-index', '--force-remove', '-z', '--stdin'], input: respelled.join('\0') + '\0' })
      }
    }
    const tracked = (path: string): boolean => indexed.has(path) || folded.has(this.fold(path))
    const kinds = new Map<string, 'none' | 'folder' | 'other'>()
    const kindOf = async (path: string): Promise<'none' | 'folder' | 'other'> => {
      let kind = kinds.get(path)
      if (kind === undefined) {
        const info = await lstat(join(this.git.workTree, ...path.split('/'))).catch(() => undefined)
        if (info === undefined) kind = 'none'
        else kind = info.isDirectory() ? 'folder' : 'other'
        kinds.set(path, kind)
      }
      return kind
    }
    const inTheWay = new Set<string>()
    for (const path of written.keys()) {
      if (tracked(path)) continue
      let blocked = false
      for (const folder of ancestors(path)) {
        if (inTheWay.has(folder)) blocked = true
        else if (await kindOf(folder) === 'other' && !tracked(folder)) {
          // A file or link that no version holds, where the restore makes a folder.
          inTheWay.add(folder)
          blocked = true
        }
        if (blocked) break
      }
      if (blocked) continue
      const kind = await kindOf(path)
      // A folder that holds only files the index has is the restore's to replace: a version holds them.
      if (kind === 'other' || (kind === 'folder' && await this.holdsUnversioned(path, indexed))) inTheWay.add(path)
    }
    return await this.moveAside([...inTheWay].sort())
  }

  /** Whether a folder of the project holds a file or link that the index lacks, at any depth. */
  private async holdsUnversioned(folder: string, indexed: ReadonlyMap<string, TreeEntry>): Promise<boolean> {
    const found = await readdir(join(this.git.workTree, ...folder.split('/')), { withFileTypes: true }).catch(() => [])
    for (const entry of found) {
      const path = `${folder}/${entry.name}`
      if (entry.isDirectory() ? await this.holdsUnversioned(path, indexed) : !indexed.has(path)) return true
    }
    return false
  }

  /** Move files and folders of the project into a new folder of the kept folder, or none of them when one cannot move. */
  private async moveAside(paths: readonly string[]): Promise<KeptFiles | undefined> {
    if (paths.length === 0) return undefined
    const keptDir = this.excludes.keptDir
    for (const path of paths) {
      if (path === keptDir || path.startsWith(`${keptDir}/`) || keptDir.startsWith(`${path}/`)) {
        throw new Error(`The restore would replace ${path}, which holds the folder of kept files, ${keptDir}.`)
      }
    }
    const keptRoot = join(this.git.workTree, ...keptDir.split('/'))
    await mkdir(keptRoot, { recursive: true })
    // The user's own Git leaves the kept files alone, as versions do.
    await writeFile(join(keptRoot, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    })
    const name = await newFolder(keptRoot, new Date().toISOString().replace(/[:.]/gu, '-'))
    const source = (path: string): string => join(this.git.workTree, ...path.split('/'))
    const target = (path: string): string => join(keptRoot, name, ...path.split('/'))
    const moved: string[] = []
    for (const path of paths) {
      try {
        await mkdir(dirname(target(path)), { recursive: true })
        await rename(source(path), target(path))
        moved.push(path)
      } catch (error) {
        const stuck: string[] = []
        for (const back of moved.reverse()) {
          try {
            await rename(target(back), source(back))
          } catch (undo) {
            stuck.push(`${back} (${messageOf(undo)})`)
          }
        }
        const left = stuck.length === 0 ? '' : `; these stay in ${keptDir}/${name}: ${stuck.join(', ')}`
        throw new Error(`${path}, which no version holds, stands where the restore writes and could not be moved out of the way: ${messageOf(error)}${left}`, { cause: error })
      }
    }
    return { folder: `${keptDir}/${name}`, paths }
  }

  /**
   * Give the index the names the files have on disk where only letter case or Unicode form changed: an index that
   * compares names as the file system does keeps the old name otherwise.
   */
  private async recordRenamedSpellings(signal: AbortSignal): Promise<void> {
    // Compared exactly, a file whose name changed only where the file system ignores it is not in the index.
    const listed = await this.git.text(
      ['-c', 'core.ignorecase=false', '-c', 'core.untrackedCache=false', 'ls-files', '--others', '--exclude-standard', '-z'], { signal },
    )
    const others = listed.split('\0').filter(path => path !== '')
    if (others.length === 0) return
    const byFold = new Map<string, string | null>()
    for (const path of (await this.indexEntries()).keys()) {
      const key = this.fold(path)
      byFold.set(key, byFold.has(key) ? null : path)
    }
    const renames = others.flatMap((path) => {
      const old = byFold.get(this.fold(path))
      return old !== undefined && old !== null && old !== path ? [[old, path] as const] : []
    })
    if (renames.length === 0) return
    await this.git.run({ args: ['update-index', '--force-remove', '-z', '--stdin'], input: renames.map(([old]) => old).join('\0') + '\0' })
    await this.git.run({ args: ['update-index', '--add', '--remove', '-z', '--stdin'], input: renames.map(([, path]) => path).join('\0') + '\0' })
  }

  /**
   * Put the files of nested Git repositories into the index as ordinary files. `git add` records a folder that holds a
   * `.git` as a link to a commit of that repository, which no version or pack carries, and leaves out such a folder
   * whose repository has no commit; files that ignore rules or the size limit keep out stay out.
   * @param incomplete - whether `git add` left files out, as it does for a repository without a commit.
   * @param signal - ends the work.
   */
  private async addNestedRepositories(incomplete: boolean, signal: AbortSignal): Promise<void> {
    const staged = await this.git.text(['ls-files', '--stage', '-z'], { signal })
    const links = staged.split('\0').flatMap(line => /^160000 [0-9a-f]+ \d\t(.+)$/su.exec(line)?.slice(1, 2) ?? [])
    const folders = [...links]
    if (incomplete) {
      const left = await this.git.text(['ls-files', '--others', '--exclude-standard', '--directory', '-z'], { signal })
      for (const entry of left.split('\0')) {
        if (!entry.endsWith('/')) continue
        const folder = entry.slice(0, -1)
        if (await exists(join(this.git.workTree, ...folder.split('/'), '.git'))) folders.push(folder)
      }
    }
    if (folders.length === 0) return
    const files: string[] = []
    for (const folder of folders) files.push(...await this.nestedFiles(folder, signal))
    if (links.length > 0) await this.git.run({ args: ['update-index', '--force-remove', '-z', '--stdin'], input: links.join('\0') + '\0' })
    if (files.length > 0) await this.git.run({ args: ['update-index', '--add', '--remove', '-z', '--stdin'], input: files.join('\0') + '\0', signal })
  }

  /** The files of a nested repository's folder that versions hold: not its `.git`, ignored files, or large new files. */
  private async nestedFiles(folder: string, signal: AbortSignal): Promise<string[]> {
    const files: string[] = []
    let level = [folder]
    while (level.length > 0) {
      signal.throwIfAborted()
      const entries: { readonly path: string; readonly folder: boolean }[] = []
      for (const directory of level) {
        const found = await readdir(join(this.git.workTree, ...directory.split('/')), { withFileTypes: true }).catch(() => [])
        for (const entry of found) {
          if (entry.name !== '.git') entries.push({ path: `${directory}/${entry.name}`, folder: entry.isDirectory() })
        }
      }
      const ignored = await this.ignoredPaths(entries.map(entry => entry.folder ? `${entry.path}/` : entry.path))
      level = []
      for (const [index, entry] of entries.entries()) {
        if (ignored[index] === true) continue
        if (entry.folder) level.push(entry.path)
        else if ((await fileSize(join(this.git.workTree, ...entry.path.split('/'))) ?? 0) <= this.excludes.maxFileBytes) files.push(entry.path)
      }
    }
    return files
  }

  /** Whether the store's ignore rules leave out each path; a folder's path ends with `/`. */
  private async ignoredPaths(paths: readonly string[]): Promise<boolean[]> {
    if (paths.length === 0) return []
    // `check-ignore` takes no literal paths; a leading `./` keeps a name such as `:x` from reading as pathspec magic.
    const output = await this.git.text(['check-ignore', '--no-index', '--verbose', '--non-matching', '-z', '--stdin'], {
      input: paths.map(path => `./${path}`).join('\0') + '\0', env: { GIT_LITERAL_PATHSPECS: '0' }, allowExit: [1],
    })
    const fields = output.split('\0')
    // Each path answers, in order, with its pattern's source, line, and pattern, then itself; a `!` pattern lets it in.
    return paths.map((_, index) => {
      const pattern = fields[index * 4 + 2] ?? ''
      return pattern !== '' && !pattern.startsWith('!')
    })
  }

  /**
   * Apply the change from `from` to `to` onto `ours` when all three are text files that combine without conflict;
   * the executable bit combines as a one-line change does.
   * @param ours - the current file.
   * @param from - the file where the change starts.
   * @param to - the file the change leads to.
   * @returns the combined file, or undefined when they do not combine.
   */
  private async mergeText(
    ours: TreeEntry | undefined, from: TreeEntry | undefined, to: TreeEntry | undefined,
  ): Promise<TreeEntry | undefined> {
    if (ours === undefined || from === undefined || to === undefined) return undefined
    if (![ours, from, to].every(entry => entry.mode === '100644' || entry.mode === '100755')) return undefined
    const mode = mergedMode(ours.mode, from.mode, to.mode)
    if (mode === undefined) return undefined
    const folder = await mkdtemp(join(this.git.gitDir, 'merge-'))
    try {
      const files: string[] = []
      for (const [name, entry] of [['ours', ours], ['base', from], ['theirs', to]] as const) {
        const bytes = (await this.git.run({ args: ['cat-file', 'blob', entry.blob] })).stdout
        if (bytes.subarray(0, 8000).includes(0)) return undefined
        const file = join(folder, name)
        await writeFile(file, bytes)
        files.push(file)
      }
      const merged = await this.git.run({ args: ['merge-file', '-p', ...files], allowExit: MERGE_FILE_FAILURES })
      if (merged.exitCode !== 0) return undefined
      const blob = (await this.git.text(['hash-object', '-w', '--stdin'], { input: merged.stdout })).trim()
      return { mode, blob }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  /** A name as the project folder's file system compares it. */
  private fold(path: string): string {
    const form = this.folding.form ? path.normalize('NFC') : path
    return this.folding.case ? form.toLowerCase() : form
  }

  /** Remove the lock of the store's index: no other Git writes the store, so a Git that was ended left it. */
  private async unlockIndex(): Promise<void> {
    await rm(join(this.git.gitDir, 'index.lock'), { force: true })
  }

  private async writeExcludes(): Promise<void> {
    await mkdir(join(this.git.gitDir, 'info'), { recursive: true })
    const large = await this.largeFiles()
    const text = [
      '# Written by WASD Engine: what stays out of the project\'s versions.',
      ...this.excludes.patterns,
      ...this.excludes.secrets,
      `/${escapePattern(this.excludes.keptDir)}/`,
      ...large.map(path => `/${escapePattern(path)}`),
      ...await this.userIgnores(),
    ].join('\n') + '\n'
    await writeChanged(join(this.git.gitDir, 'info', 'exclude'), text)
  }

  /**
   * The ignore rules of the user's own Git that the project's `.gitignore` files do not carry: the `.git/info/exclude`
   * of the repository whose work tree is the project folder, and the user's global ignore file.
   */
  private async userIgnores(): Promise<string[]> {
    const lines: string[] = []
    const repository = await gitFolderOf(this.git.workTree)
    const local = repository === undefined ? undefined : await readFile(join(repository, 'info', 'exclude'), 'utf8').catch(() => undefined)
    if (local !== undefined) lines.push('# The project\'s own .git/info/exclude.', ...local.split(/\r?\n/u))
    this.globalExcludes ??= userExcludesFile(this.git.executable, this.git.limits.timeoutMs)
    const file = await this.globalExcludes
    const global = file === undefined ? undefined : await readFile(resolve(this.git.workTree, file), 'utf8').catch(() => undefined)
    if (global !== undefined) lines.push('# The user\'s global Git ignore file.', ...global.split(/\r?\n/u))
    return lines
  }

  /**
   * Keep files over the size limit that no version holds yet out of versions, and let them in once they shrink.
   * @param signal - ends the work.
   */
  private async excludeLargeFiles(signal: AbortSignal): Promise<void> {
    const listed = new Set(await this.largeFiles())
    let changed = false
    for (const path of listed) {
      const size = await fileSize(join(this.git.workTree, path))
      if (size === undefined || size <= this.excludes.maxFileBytes) {
        listed.delete(path)
        changed = true
      }
    }
    const output = await this.git.text(['ls-files', '--others', '--exclude-standard', '-z'], { signal })
    for (const path of output.split('\0')) {
      if (path === '' || listed.has(path)) continue
      signal.throwIfAborted()
      const size = await fileSize(join(this.git.workTree, path))
      if (size !== undefined && size > this.excludes.maxFileBytes) {
        listed.add(path)
        changed = true
      }
    }
    if (!changed) return
    await writeAtomic(join(this.git.gitDir, 'large-files.json'), JSON.stringify([...listed].sort()) + '\n')
    await this.writeExcludes()
  }

  /** The files kept out for their size, as `large-files.json` lists them. */
  private async largeFiles(): Promise<string[]> {
    try {
      const value: unknown = JSON.parse(await readFile(join(this.git.gitDir, 'large-files.json'), 'utf8'))
      return Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string' && path !== '') : []
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }
}

/**
 * The store's own configuration: no line-ending conversion, file monitor, or automatic collection. `git gc` packs no
 * refs, which {@link VersionStore.compact} does before it, and writes no commit graph, so ending it on Windows leaves no
 * lock of either; a commit graph of an earlier release, which would go on naming removed versions, is not read.
 */
const STORE_CONFIG: readonly (readonly [string, string])[] = [
  ['core.autocrlf', 'false'],
  ['core.safecrlf', 'false'],
  ['core.fsmonitor', 'false'],
  ['core.untrackedCache', 'true'],
  ['core.quotePath', 'false'],
  ['core.longpaths', 'true'],
  ['core.commitGraph', 'false'],
  ['gc.auto', '0'],
  ['gc.packRefs', 'false'],
  ['gc.writeCommitGraph', 'false'],
  ['gc.pruneExpire', 'now'],
  ['gc.reflogExpire', 'now'],
  ['core.logAllRefUpdates', 'false'],
]

/**
 * Give a store the configuration it lacks, also one that an earlier release made or whose making was cut short, and
 * tell how the project folder's file system compares names. `git init` decides `core.ignorecase` for the store's own
 * folder, which may be on another volume than the project, so the project folder decides it whenever one of its
 * entries tells; Unicode form follows `core.precomposeunicode`, which Git sets on macOS.
 */
async function configure(git: StoreGit, projectDir: string): Promise<NameFolding> {
  // Each entry is a lower-case key, a line break, and its value.
  const values = new Map((await git.text(['config', '--local', '--list', '-z'])).split('\0').map((entry) => {
    const [key = '', ...value] = entry.split('\n')
    return [key, value.join('\n')] as const
  }))
  for (const [key, value] of STORE_CONFIG) {
    if (values.get(key.toLowerCase()) !== value) await git.run({ args: ['config', key, value] })
  }
  let ignoreCase = values.get('core.ignorecase') === 'true'
  const probed = await ignoresCase(projectDir)
  if (probed !== undefined && probed !== ignoreCase) {
    await git.run({ args: ['config', 'core.ignorecase', String(probed)] })
    ignoreCase = probed
  }
  return { case: ignoreCase, form: values.get('core.precomposeunicode') === 'true' }
}

/**
 * Whether a folder's file system ignores letter case: an entry whose name has letters is looked up again with their
 * case swapped. Undefined when the folder holds no such entry.
 */
async function ignoresCase(directory: string): Promise<boolean | undefined> {
  const names = await readdir(directory).catch(() => [])
  for (const name of names) {
    const swapped = name.replace(/[A-Za-z]/gu, letter => letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase())
    if (swapped === name) continue
    const original = await lstat(join(directory, name), { bigint: true }).catch(() => undefined)
    if (original === undefined) continue
    const other = await lstat(join(directory, swapped), { bigint: true }).catch(() => undefined)
    return other !== undefined && other.ino === original.ino && other.dev === original.dev
  }
  return undefined
}

/**
 * The Git folder of the repository whose work tree is a folder: its `.git` folder, or the folder a `.git` file names,
 * as a worktree or a submodule has; for a worktree, its main repository's, which holds `info/exclude`.
 */
async function gitFolderOf(workTree: string): Promise<string | undefined> {
  const dotGit = join(workTree, '.git')
  const info = await lstat(dotGit).catch(() => undefined)
  if (info === undefined) return undefined
  if (info.isDirectory()) return dotGit
  const pointer = /^gitdir: (.+)$/mu.exec(await readFile(dotGit, 'utf8').catch(() => ''))?.[1]?.trim()
  if (pointer === undefined) return undefined
  const folder = isAbsolute(pointer) ? pointer : resolve(workTree, pointer)
  const common = (await readFile(join(folder, 'commondir'), 'utf8').catch(() => undefined))?.trim()
  return common === undefined || common === '' ? folder : resolve(folder, common)
}

/** Make a new folder in a parent, named `name` or, when that is taken, `name-2` and so on; returns its name. */
async function newFolder(parent: string, name: string): Promise<string> {
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? name : `${name}-${String(number)}`
    try {
      await mkdir(join(parent, candidate))
      return candidate
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** The folders that hold a path, outermost first: `a`, then `a/b`, for `a/b/c`. */
function ancestors(path: string): string[] {
  const parts = path.split('/')
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** The commit message of a version: a fixed subject, then its label and metadata as `WASD-*` trailers. */
function versionMessage(
  fields: VersionMeta & { readonly basedOn: VersionId | undefined; readonly filesChanged: number; readonly createdAt: number },
): string {
  const trailers: [string, string | number | undefined][] = [
    ['Label', cutLabel(fields.label)],
    ['Kind', fields.kind],
    ['Time', fields.createdAt],
    ['Device', fields.deviceId],
    ['Device-Name', oneLine(fields.deviceName)],
    ['Based-On', fields.basedOn],
    ['Session', fields.sessionId],
    ['Turn', fields.turn],
    ['Turn-Start', fields.turnStart],
    ['Head', fields.head],
    ['Files', fields.filesChanged],
  ]
  return `${VERSION_SUBJECT}\n\n${trailers.filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `WASD-${key}: ${String(value)}`).join('\n')}\n`
}

/** Parse a version's commit message. */
function parseVersion(id: string, tree: string, message: string): StoredVersion {
  const trailers = new Map<string, string>()
  for (const line of message.split('\n')) {
    const match = /^WASD-([A-Za-z-]+): (.*)$/u.exec(line)
    if (match !== null) trailers.set(match[1] ?? '', match[2] ?? '')
  }
  const versionId = (key: string): VersionId | undefined => {
    const value = trailers.get(key)
    return value !== undefined && COMMIT_ID.test(value) ? brandString<VersionId>(value) : undefined
  }
  const number = (key: string): number | undefined => {
    const value = Number(trailers.get(key))
    return Number.isSafeInteger(value) ? value : undefined
  }
  const kind = trailers.get('Kind')
  return {
    id: brandString<VersionId>(id),
    tree: tree.trim(),
    createdAt: number('Time') ?? 0,
    kind: isKind(kind) ? kind : 'timer',
    label: trailers.get('Label') ?? '',
    deviceId: trailers.get('Device') ?? '',
    deviceName: trailers.get('Device-Name') ?? '',
    ...optional('basedOn', versionId('Based-On')),
    ...optional('sessionId', trailers.get('Session')),
    ...optional('turn', number('Turn')),
    ...optional('turnStart', versionId('Turn-Start')),
    ...optional('head', trailers.get('Head')),
    filesChanged: number('Files') ?? 0,
  }
}

const KINDS: ReadonlySet<string> = new Set<VersionKind>(['turn-start', 'turn', 'timer', 'restore', 'undo', 'sync'])

function isKind(value: string | undefined): value is VersionKind {
  return value !== undefined && KINDS.has(value)
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
}

/**
 * Cut a label to one line of at most {@link LABEL_MAX_CHARS} code points, as the site counts them, between graphemes.
 * @param label - the label, such as a prompt.
 * @returns the label as History keeps it, ending in an ellipsis when cut.
 */
export function cutLabel(label: string): string {
  const line = oneLine(label)
  if (Array.from(line).length <= LABEL_MAX_CHARS) return line
  let cut = ''
  let used = 0
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(line)) {
    const size = Array.from(segment).length
    if (used + size > LABEL_MAX_CHARS - 1) break
    cut += segment
    used += size
  }
  return `${cut}…`
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

function changeView(change: TreeChange): ChangedFileView {
  if (change.before === undefined) return { path: change.path, change: 'added' }
  if (change.after === undefined) return { path: change.path, change: 'deleted' }
  return { path: change.path, change: 'modified' }
}

function sameEntry(a: TreeEntry | undefined, b: TreeEntry | undefined): boolean {
  return a === undefined ? b === undefined : b !== undefined && a.blob === b.blob && a.mode === b.mode
}

/**
 * The mode of a file whose text two changes combine: this computer's mode unless only the other change set a new one.
 * @param ours - the mode the folder holds.
 * @param from - the mode before the other change.
 * @param to - the mode after the other change.
 * @returns the mode, or undefined when both changes set different modes.
 */
function mergedMode(ours: string, from: string, to: string): string | undefined {
  if (ours === to || to === from) return ours
  return ours === from ? to : undefined
}

/** A path as an exclude pattern that matches only itself. */
function escapePattern(path: string): string {
  return path.replace(/[\\*?[\]!# ]/gu, character => `\\${character}`)
}

/** The revisions of a pack of versions for `pack-objects --revs`, one a line. */
function packRevisions(include: readonly string[], exclude: readonly string[]): string {
  // Versions have no parents, so only their trees name the files the receiver holds already.
  return [...include, ...exclude.flatMap(id => [`^${id}`, `^${id}^{tree}`])].join('\n') + '\n'
}

/** The sum of the numbers of some lines. */
function sumLines(text: string): number {
  return text.split('\n').reduce((sum, line) => sum + (line === '' ? 0 : Number(line)), 0)
}

function signalOf(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal === undefined ? {} : { signal }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    // ENOENT or an unreadable parent: the path is not there for this store.
    return false
  }
}

async function fileSize(path: string): Promise<number | undefined> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : undefined
  } catch {
    // The file is gone or unreadable; it is not kept out for its size.
    return undefined
  }
}

/** Write a file through {@link writeAtomic} unless it holds the text already. */
async function writeChanged(file: string, text: string): Promise<void> {
  const current = await readFile(file, 'utf8').catch(() => undefined)
  if (current !== text) await writeAtomic(file, text)
}

/**
 * Write a file through a temporary sibling that one rename moves into place.
 * @param file - the file.
 * @param text - its text.
 */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const temporary = `${file}.${createHash('sha256').update(randomUUID()).digest('hex').slice(0, 12)}.tmp`
  await writeFile(temporary, text)
  try {
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

export { GitCommandError }
