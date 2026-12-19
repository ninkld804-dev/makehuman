import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findSystemGit } from '@deepseek-ai/dsh-git-runtime'
import { ProjectsApi } from '../src/account-api.ts'
import { Project, ProjectHistory, Work } from '../src/history.ts'
import type { NoteCause } from '../src/notes.ts'
import { accountFingerprint, readProjectFile, writeProjectFile } from '../src/project-file.ts'
import { SyncEngine, SyncError } from '../src/sync.ts'
import type { ChangedFileView } from '../src/types.ts'
import { FakeSite } from './fake-site.ts'
import { stuckGit } from './stuck-git.ts'

const git = await findSystemGit()
const ACCOUNT = accountFingerprint('user-1')

/**
 * One computer: its history, its sync engine, their work, which the app ends as it closes, the notes its agents would
 * get, and the game folders its app lists.
 */
interface Computer {
  readonly history: ProjectHistory
  readonly sync: SyncEngine
  readonly work: Work
  readonly notes: { readonly cause: NoteCause; readonly changed: readonly ChangedFileView[] }[]
  readonly folders: string[]
}

let root: string
let site: FakeSite
let signedIn: boolean

/**
 * Set up one computer, or start the app again on a computer set up before, which keeps its data.
 * @param name - its name.
 * @param options - its account refresh time, how many of the account's newest versions a download brings into History,
 * a list that collects its sync warnings, which otherwise fail the test, the patterns of the files that hold
 * secrets, `.env` unless given: none for an earlier app, whose versions hold them, and its Git, the computer's own
 * unless given.
 * @returns the computer.
 */
async function computer(
  name: string,
  options: {
    readonly accountRefreshMs?: number
    readonly downloadVersions?: number
    readonly warnings?: string[]
    readonly secrets?: readonly string[]
    readonly git?: string
  } = {},
): Promise<Computer> {
  const dataRoot = join(root, `data-${name}`)
  await mkdir(dataRoot, { recursive: true })
  // The computer keeps its device id when the app starts again.
  await writeFile(join(dataRoot, 'device.json'), JSON.stringify({ format: 1, id: randomUUID(), name }), { flag: 'wx' }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  })
  const work = new Work()
  const history = new ProjectHistory({
    dataRoot,
    git: () => Promise.resolve(options.git ?? git?.path),
    excludes: {
      patterns: ['/.godot/', '/.wasdengine/*', '!/.wasdengine/project.json'], secrets: options.secrets ?? ['.env'],
      maxFileBytes: 1024 * 1024, keptDir: '.wasdengine/kept',
    },
    limits: { timeoutMs: 30_000, outputMaxBytes: 64 * 1024 * 1024, bigFileBytes: 16 * 1024 * 1024 },
    maxProjectFiles: 1000,
    maxProjectBytes: 64 * 1024 * 1024,
    minFreeBytes: 0,
    recountMs: 60_000,
    turnStartWaitMs: 30_000,
    retention: { keepAllMs: 14 * 86_400_000, keepHourlyMs: 60 * 86_400_000 },
    account: () => Promise.resolve(signedIn ? ACCOUNT : undefined),
    warn: () => undefined,
    work,
  })
  const notes: Computer['notes'] = []
  const folders: string[] = []
  const sync = new SyncEngine({
    history,
    dataRoot,
    access: () => Promise.resolve(signedIn ? { origin: site.origin, token: site.token, account: ACCOUNT } : undefined),
    folders: () => folders,
    requestTimeoutMs: 10_000,
    accountRefreshMs: options.accountRefreshMs ?? 0,
    holdMs: 60_000,
    downloadVersions: options.downloadVersions ?? 500,
    fetcher: site.fetch,
    warn: (message) => {
      if (options.warnings === undefined) throw new Error(message)
      options.warnings.push(message)
    },
    filesChanged: async (_project, cause, outcome) => {
      // An agent has its note a moment later, and the sync goes on only then: it asks the site for nothing meanwhile.
      const asked = site.requests.length
      await new Promise(settle => setTimeout(settle, 20))
      expect(site.requests).toHaveLength(asked)
      notes.push({ cause, changed: outcome.changed })
    },
    work,
  })
  return { history, sync, work, notes, folders }
}

async function gameFolder(name: string): Promise<string> {
  const folder = join(root, name)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'project.godot'), 'config_version=5\n')
  await writeFile(join(folder, 'player.gd'), 'one\ntwo\nthree\nfour\nfive\n')
  return await realpath(folder)
}

async function open(machine: Computer, folder: string): Promise<Project> {
  const opened = await machine.history.open(folder)
  if (!(opened instanceof Project)) throw new Error(`not a project: ${opened.state}`)
  return opened
}

async function turn(machine: Computer, project: Project, label: string, change: () => Promise<void>): Promise<void> {
  const session = randomUUID()
  await machine.history.turnStarted(project, session, 1)
  machine.history.prompted(project, session, label)
  await change()
  await machine.history.turnEnded(project, session, 1)
}

/** How many times a computer asked the site for the upload of one of a project's packs. */
function packsAskedFor(projectId: string): number {
  return site.requests.filter(request => request === `POST /api/v1/projects/${projectId}/packs`).length
}

/** Whether a pack in the account's storage holds a file with this text. */
function storageHolds(text: string): boolean {
  const program = git?.path ?? 'git'
  const folder = ['--git-dir', join(root, `account-${randomUUID()}`)]
  execFileSync(program, [...folder, 'init', '--bare', '--quiet'])
  for (const pack of site.storage.values()) execFileSync(program, [...folder, 'index-pack', '--stdin'], { input: pack })
  const blob = createHash('sha1').update(`blob ${String(Buffer.byteLength(text))}\0${text}`).digest('hex')
  const objects = execFileSync(program, [...folder, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)'], { encoding: 'utf8' })
  return objects.split('\n').includes(blob)
}

/** Make a computer's hold on a project old enough that the site counts it inactive. */
function idle(projectId: string): void {
  const project = site.projects.get(projectId)
  if (project?.holder) project.holder.active_at = 0
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-project-sync-'))
  site = new FakeSite()
  signedIn = true
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

// Each test runs Git many times, which takes longer than the default limit on a busy computer.
describe.skipIf(git === undefined)('SyncEngine', { timeout: 30_000 }, () => {
  it('backs up a game and continues it on another computer, which hands newer versions back', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'one\ntwo\nthree\nfour\nJUMP\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const record = site.projects.get(project.id)
    expect(record?.name).toBe('Space Frogs')
    expect(record?.current).toBe((await project.store.latest())?.id)
    expect((await readProjectFile(folder))?.account).toBe(ACCOUNT)

    const listed = await desktop.sync.accountProjects()
    expect(listed.projects).toMatchObject([{ id: project.id, name: 'Space Frogs', directory: null, latest: { label: 'Make the frog jump', deviceName: 'Laptop' } }])
    const parent = join(root, 'Desktop games')
    const copy = await desktop.sync.download(project.id, parent)
    expect(copy).toBe(join(await realpath(parent), 'Space Frogs'))
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('one\ntwo\nthree\nfour\nJUMP\n')
    const there = await open(desktop, copy)
    expect(there.id).toBe(project.id)
    expect((await desktop.sync.accountProjects()).projects[0]?.directory).toBe(copy)
    // The first conversation in the downloaded game, and only it, is told where its work came from.
    expect(await desktop.history.takeHandoff(there)).toBe(true)
    expect(await desktop.history.takeHandoff(there)).toBe(false)
    expect((await there.store.list()).map(version => version.label)).toContain('Make the frog jump')

    idle(project.id)
    await turn(desktop, there, 'Add a second level', () => writeFile(join(copy, 'level2.tscn'), '[gd_scene format=3]\n'))
    expect(await desktop.sync.sync(there)).toEqual({ state: 'up-to-date' })
    expect(await laptop.sync.sync(project)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Desktop' } })
    expect(await readFile(join(folder, 'level2.tscn'), 'utf8')).toBe('[gd_scene format=3]\n')
    const cause = expect.objectContaining({ kind: 'sync', label: 'Add a second level', deviceName: 'Desktop' }) as NoteCause
    expect(laptop.notes).toEqual([{ cause, changed: [{ path: 'level2.tscn', change: 'added' }] }])
  })

  it('remembers the version it made the account\'s latest, so the next sync before a reread of the account uploads', async () => {
    const laptop = await computer('Laptop', { accountRefreshMs: 60_000 })
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    await turn(laptop, project, 'Add a level', () => writeFile(join(folder, 'level.tscn'), 'level\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('downloads a game once when asked twice at once', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const parent = join(root, 'Desktop games')
    const [first, second] = await Promise.all([desktop.sync.download(project.id, parent), desktop.sync.download(project.id, parent)])
    expect(second).toBe(first)
    expect(await readdir(parent)).toEqual(['Space Frogs'])
  })

  it('renames the account\'s game only when this computer\'s folder was renamed', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const parent = join(root, 'Desktop games')
    await mkdir(join(parent, 'Space Frogs'), { recursive: true })
    const copy = await desktop.sync.download(project.id, parent)
    expect(copy).toBe(join(await realpath(parent), 'Space Frogs 2'))
    await desktop.sync.sync(await open(desktop, copy))
    expect(site.projects.get(project.id)?.name).toBe('Space Frogs')
    await rename(folder, join(root, 'Frog Quest'))
    const moved = await open(laptop, join(root, 'Frog Quest'))
    expect(moved.id).toBe(project.id)
    await laptop.sync.sync(moved)
    expect(site.projects.get(project.id)?.name).toBe('Frog Quest')
  })

  it('uploads the version another computer saved when it backs a purged game up again, so a new computer can download it', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    idle(project.id)
    await turn(desktop, there, 'Add a boss', () => writeFile(join(copy, 'boss.gd'), 'boss\n'))
    await desktop.sync.sync(there)
    await laptop.sync.sync(project)
    expect(await readFile(join(folder, 'boss.gd'), 'utf8')).toBe('boss\n')
    await desktop.sync.trash(project.id, true)
    site.purge(project.id)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'deleted' })
    expect(await laptop.sync.backUpAgain(project)).toEqual({ state: 'up-to-date' })
    const tablet = await computer('Tablet')
    const third = await tablet.sync.download(project.id, join(root, 'Tablet games'))
    expect(await readFile(join(third, 'boss.gd'), 'utf8')).toBe('boss\n')
  })

  it('asks for new links when storage refuses one, and keeps the packs it read when a fetch stops', async () => {
    const warnings: string[] = []
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop', { warnings })
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'First', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    await turn(laptop, project, 'Second', () => writeFile(join(folder, 'b.gd'), 'b\n'))
    await laptop.sync.sync(project)
    await turn(laptop, project, 'Third', () => writeFile(join(folder, 'c.gd'), 'c\n'))
    await laptop.sync.sync(project)
    const [, second = '', third = ''] = site.projects.get(project.id)?.packs.keys() ?? []
    const downloads = (sha256: string): number => site.requests.filter(request => request === `GET /packs/${sha256}`).length
    // A refused link is asked for again once; refused again, the fetch stops after the packs it read.
    site.refusedDownloads.set(third, 2)
    expect(await desktop.sync.sync(there)).toEqual({ state: 'error', error: 'refused' })
    expect(warnings).toEqual([`project-history: syncing ${copy} failed: A pack download failed with HTTP 403 AccessDenied: Request has expired`])
    expect([downloads(second), downloads(third)]).toEqual([1, 2])
    site.refusedDownloads.set(third, 1)
    await desktop.sync.sync(there)
    expect([downloads(second), downloads(third)]).toEqual([1, 4])
    expect(await readFile(join(copy, 'c.gd'), 'utf8')).toBe('c\n')
  })

  it('downloads into a numbered folder when the name is taken', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const parent = join(root, 'Desktop games')
    await mkdir(join(parent, 'Space Frogs'), { recursive: true })
    expect(await desktop.sync.download(project.id, parent)).toBe(join(await realpath(parent), 'Space Frogs 2'))
  })

  it('asks when both computers changed the game, and combines changes to different lines', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    idle(project.id)
    await turn(desktop, there, 'Rename two', () => writeFile(join(copy, 'player.gd'), 'one\nTWO\nthree\nfour\nfive\n'))
    await desktop.sync.sync(there)
    idle(project.id)
    await turn(laptop, project, 'Rename five', () => writeFile(join(folder, 'player.gd'), 'one\ntwo\nthree\nfour\nFIVE\n'))
    expect(await laptop.sync.sync(project)).toMatchObject({ state: 'diverged', canCombine: true, latest: { label: 'Rename two', deviceName: 'Desktop' } })
    expect(await readFile(join(folder, 'player.gd'), 'utf8')).toBe('one\ntwo\nthree\nfour\nFIVE\n')

    const { view, changed } = await laptop.sync.resolve(project, 'combine')
    expect(changed).toEqual([{ path: 'player.gd', change: 'modified' }])
    expect(laptop.notes).toEqual([{ cause: expect.objectContaining({ kind: 'sync', label: 'Rename two' }) as NoteCause, changed }])
    expect(await readFile(join(folder, 'player.gd'), 'utf8')).toBe('one\nTWO\nthree\nfour\nFIVE\n')
    expect(view).toEqual({ state: 'up-to-date' })
    idle(project.id)
    await desktop.sync.sync(there)
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('one\nTWO\nthree\nfour\nFIVE\n')
  })

  it('offers no combining once this computer\'s History lacks the version both computers last shared', async () => {
    // A download brings only the account's newest version into the laptop's History, as when the account holds more
    // newer versions than a download brings in.
    const laptop = await computer('Laptop', { downloadVersions: 1 })
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.sync.sync(project)
    const shared = (await project.store.latest())?.id
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    idle(project.id)
    await turn(desktop, there, 'Rename two', () => writeFile(join(copy, 'player.gd'), 'one\nTWO\nthree\nfour\nfive\n'))
    await desktop.sync.sync(there)
    idle(project.id)
    await turn(laptop, project, 'Rename five', () => writeFile(join(folder, 'player.gd'), 'one\ntwo\nthree\nfour\nFIVE\n'))
    // Pruning takes a version out of History this way, as it does while the laptop is signed out and no pass keeps it.
    execFileSync(git?.path ?? 'git', ['--git-dir', join(root, 'data-Laptop', 'stores', project.id), 'update-ref', '-d', `refs/wasd/versions/${shared}`])
    expect(await laptop.sync.sync(project)).toMatchObject({ state: 'diverged', canCombine: false, latest: { label: 'Rename two', deviceName: 'Desktop' } })
    await expect(laptop.sync.resolve(project, 'combine')).rejects.toMatchObject({ name: 'SyncError', code: 'no-base' })
    expect(await readFile(join(folder, 'player.gd'), 'utf8')).toBe('one\ntwo\nthree\nfour\nFIVE\n')
  })

  it('keeps this computer\'s version or uses the account\'s, as the user chooses', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    idle(project.id)
    await turn(desktop, there, 'Theirs', () => writeFile(join(copy, 'player.gd'), 'theirs\n'))
    await desktop.sync.sync(there)
    await turn(laptop, project, 'Mine', () => writeFile(join(folder, 'player.gd'), 'mine\n'))
    expect(await laptop.sync.sync(project)).toMatchObject({ state: 'diverged', latest: { label: 'Theirs' } })

    const kept = await laptop.sync.resolve(project, 'keep-mine')
    expect(kept).toEqual({ view: { state: 'up-to-date' }, changed: [] })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
    expect(await readFile(join(folder, 'player.gd'), 'utf8')).toBe('mine\n')

    idle(project.id)
    await turn(desktop, there, 'Theirs again', () => writeFile(join(copy, 'player.gd'), 'theirs again\n'))
    expect((await desktop.sync.sync(there)).state).toBe('diverged')
    const used = await desktop.sync.resolve(there, 'use-latest')
    expect(used.changed).toEqual([{ path: 'player.gd', change: 'modified' }])
    expect(desktop.notes).toEqual([{ cause: expect.objectContaining({ kind: 'sync', label: 'Mine' }) as NoteCause, changed: used.changed }])
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('mine\n')
    // The unshared version stays in History and in the account.
    const labels = (await there.store.list()).map(version => version.label)
    expect(labels).toContain('Theirs again')
    expect([...(site.projects.get(project.id)?.versions.values() ?? [])].map(version => version.label)).toContain('Theirs again')
  })

  it('uploads versions as history without making them the latest while another computer works on the game', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.sync.sync(project)
    const before = site.projects.get(project.id)?.current
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    await turn(desktop, there, 'Desktop work', () => writeFile(join(copy, 'b.gd'), 'b\n'))
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Laptop' } })
    expect(site.projects.get(project.id)?.current).toBe(before)
    expect([...(site.projects.get(project.id)?.versions.values() ?? [])].map(version => version.label)).toContain('Desktop work')

    expect(await desktop.sync.takeOver(there)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await there.store.latest())?.id)
  })

  it('keeps games local while signed out or the game belongs to another account', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    signedIn = false
    expect(await laptop.sync.sync(project)).toEqual({ state: 'signed-out' })
    expect(site.projects.size).toBe(0)

    signedIn = true
    await writeProjectFile(folder, { id: project.id, account: 'f'.repeat(24) })
    expect(await laptop.sync.sync(project)).toEqual({ state: 'other-account' })
    expect(site.projects.size).toBe(0)
    const mine = await laptop.sync.adoptCopy(project)
    expect(mine.id).not.toBe(project.id)
    expect(await readProjectFile(folder)).toEqual({ id: mine.id, account: ACCOUNT })
    expect(await laptop.sync.sync(mine)).toEqual({ state: 'up-to-date' })
    expect(site.projects.has(mine.id)).toBe(true)
  })

  it('backs up a game that an earlier version of the app left out of backups', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    const record = { format: 1, account: ACCOUNT, base: null, since: 0, held: [], packs: [], excluded: true, trashed: false }
    await mkdir(laptop.history.storeDir(project.id), { recursive: true })
    await writeFile(join(laptop.history.storeDir(project.id), 'sync.json'), `${JSON.stringify(record)}\n`)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('waits to back up a game while the disk lacks room for its pack and the free space to leave, and backs it up once it has room', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    const room = vi.spyOn(laptop.history, 'hasRoom').mockResolvedValue(false)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'no-space' })
    expect(room).toHaveBeenCalledWith(project.id, expect.any(Number))
    expect(room.mock.calls[0]?.[1]).toBeGreaterThan(0)
    expect(site.projects.get(project.id)?.current ?? null).toBeNull()
    await expect(access(join(laptop.history.storeDir(project.id), 'upload.pack'))).rejects.toThrow()
    room.mockRestore()
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('reports a full account, which learns of the changes that cannot upload', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    site.quotaBytes = 10
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'storage-full' })
    const [status] = site.projects.get(project.id)?.devices.values() ?? []
    expect(status).toEqual({ base_version: null, changed_since: expect.any(String) as string, waiting_bytes: expect.any(Number) as number })
    expect(status?.waiting_bytes).toBeGreaterThan(0)
    site.quotaBytes = 1024 * 1024 * 1024
    site.offline = true
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'offline' })
  })

  it('deletes a pack that the account lacks the room for, and packs again only once the account has room', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    site.quotaBytes = 10
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'storage-full' })
    await expect(access(join(laptop.history.storeDir(project.id), 'upload.pack'))).rejects.toThrow()
    expect(packsAskedFor(project.id)).toBe(1)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'a.gd'), 'jump\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'storage-full' })
    expect(packsAskedFor(project.id)).toBe(1)
    const [status] = site.projects.get(project.id)?.devices.values() ?? []
    expect(status?.waiting_bytes).toBeGreaterThan(0)
    site.quotaBytes = 1024 * 1024 * 1024
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('packs again after a full account only once the room that unfinished uploads take is free too', async () => {
    const laptop = await computer('Laptop')
    const project = await open(laptop, await gameFolder('Space Frogs'))
    // Another computer began to upload a pack that leaves the account no room, and stopped.
    const access = { origin: site.origin, token: site.token, account: ACCOUNT }
    const api = new ProjectsApi(access, 10_000, new AbortController().signal, site.fetch)
    const toads = randomUUID()
    await api.register(toads, 'Moon Toads')
    await api.createPack(toads, 'ab'.repeat(32), site.quotaBytes - 10)
    // A site that does not tell those bytes refuses a new pack each time.
    site.tellsPendingBytes = false
    for (const asked of [1, 2]) {
      expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'storage-full' })
      expect(packsAskedFor(project.id)).toBe(asked)
    }
    site.tellsPendingBytes = true
    expect(await laptop.sync.settings()).toEqual({
      signedIn: true, usedBytes: 0, pendingBytes: site.quotaBytes - 10, quotaBytes: site.quotaBytes,
    })
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'storage-full' })
    expect(packsAskedFor(project.id)).toBe(2)
    // The site drops an upload that no computer goes on with.
    site.projects.get(toads)?.packs.clear()
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('deletes a pack too large for the site, and packs again only once the files to upload hold fewer bytes', async () => {
    const warnings: string[] = []
    const laptop = await computer('Laptop', { warnings })
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Add music', () => writeFile(join(folder, 'music.ogg'), randomBytes(64 * 1024)))
    site.maxPackBytes = 16 * 1024
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'refused' })
    await expect(access(join(laptop.history.storeDir(project.id), 'upload.pack'))).rejects.toThrow()
    expect(packsAskedFor(project.id)).toBe(1)
    // The music's version still waits to upload, so a pack would hold it.
    await rm(join(folder, 'music.ogg'))
    await project.run(() => laptop.history.snapshot(project, { kind: 'timer', label: '' }))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'refused' })
    expect(packsAskedFor(project.id)).toBe(1)
    expect(warnings).toEqual([
      `project-history: syncing ${folder} failed: bytes must be the pack's size, from 1 to 16384.`,
      `project-history: syncing ${folder} failed: The site refused this game's last pack and would refuse the next one too.`,
    ])
    // Pruned, the music's version no longer waits, so the pack holds only the newest version's files.
    await laptop.history.maintain(project, new Set(), Date.now() + 100 * 86_400_000)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(packsAskedFor(project.id)).toBe(2)
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('starts a turn without waiting for the sync ahead of it once that sync uploads a pack', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    const sent = Promise.withResolvers<undefined>()
    site.uploadsWait = sent.promise
    const syncing = laptop.sync.sync(project)
    // The catch-up queued behind the sync stops waiting once the sync begins to upload, and a later one does not wait;
    // each would otherwise wait its whole minute, as storage holds the pack back.
    await laptop.sync.catchUp(project, 60_000)
    await laptop.sync.catchUp(project, 60_000)
    expect(site.storage.size).toBe(0)
    sent.resolve(undefined)
    expect(await syncing).toEqual({ state: 'up-to-date' })
    expect(site.storage.size).toBe(1)
  })

  it('updates a copy that fell behind before a turn starts in it', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'a.gd'), 'jump\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(await readFile(join(copy, 'a.gd'), 'utf8')).toBe('a\n')
    await desktop.sync.catchUp(there, 30_000)
    expect(await readFile(join(copy, 'a.gd'), 'utf8')).toBe('jump\n')
    const cause = expect.objectContaining({ kind: 'sync', label: 'Make the frog jump', deviceName: 'Laptop' }) as NoteCause
    expect(desktop.notes).toEqual([{ cause, changed: [{ path: 'a.gd', change: 'modified' }] }])
  })

  it('hands a game to the computer where the user prompts, and keeps it there while it is in use', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    there.lastViewed = Date.now()
    // A turn that the user did not prompt, such as a scheduled one, leaves the game to the laptop, which is in use.
    desktop.sync.claim(there, false)
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Laptop' } })
    desktop.sync.claim(there, true)
    expect(await desktop.sync.sync(there)).toEqual({ state: 'up-to-date' })
    expect(await laptop.sync.sync(project)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Desktop' } })
    expect(await laptop.sync.takeOver(project)).toEqual({ state: 'up-to-date' })
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Laptop' } })
  })

  it('deletes a game from the account and restores it, and keeps a purged game out until the user backs it up again', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    const there = await open(desktop, copy)
    await laptop.sync.trash(project.id, true)
    expect(laptop.sync.view(project)).toEqual({ state: 'deleted', purgeAt: expect.any(Number) as number })
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'deleted' })
    await laptop.sync.trash(project.id, false)
    expect(laptop.sync.view(project)).toEqual({ state: 'up-to-date' })
    // The laptop is in use, so it holds the restored game.
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'held-elsewhere', holder: { deviceName: 'Laptop' } })
    // The laptop does not see the game deleted before the account purges it, and still does not upload it again.
    await desktop.sync.trash(project.id, true)
    site.purge(project.id)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'deleted' })
    expect((await laptop.sync.accountProjects()).projects).toEqual([])
    await expect(laptop.sync.trash(project.id, false)).rejects.toMatchObject({ code: 'not-found' })
    expect(await laptop.sync.backUpAgain(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)).toMatchObject({ purged: false, current: (await project.store.latest())?.id })
  })

  it('registers this computer again when the account forgot it', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Start', () => writeFile(join(folder, 'a.gd'), 'a\n'))
    await laptop.sync.sync(project)
    site.devices.clear()
    await turn(laptop, project, 'Change', () => writeFile(join(folder, 'a.gd'), 'b\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.devices.size).toBe(1)
  })

  it('backs up every game of a signed-in account without asking, and reports the account\'s storage', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.history.snapshot(project, { kind: 'timer', label: '' })
    expect(await laptop.sync.settings()).toEqual({ signedIn: true, usedBytes: 0, pendingBytes: 0, quotaBytes: site.quotaBytes })
    expect([...site.devices.values()]).toEqual([{ name: 'Laptop', platform: process.platform }])
    await laptop.sync.passAll()
    expect(site.projects.has(project.id)).toBe(true)
    expect((await laptop.sync.settings()).usedBytes).toBeGreaterThan(0)
    signedIn = false
    expect(await laptop.sync.settings()).toEqual({ signedIn: false, usedBytes: 0, pendingBytes: 0, quotaBytes: 0 })
  })

  it('backs up the games the app lists that keep no versions yet, as games worked on before versions were kept', async () => {
    const laptop = await computer('Laptop')
    const frogs = await gameFolder('Space Frogs')
    const toads = await gameFolder('Moon Toads')
    const notes = join(root, 'notes')
    await mkdir(notes)
    await writeFile(join(notes, 'todo.txt'), 'buy milk\n')
    laptop.folders.push(frogs, toads, notes)
    await laptop.sync.passAll()
    for (const [folder, name] of [[frogs, 'Space Frogs'], [toads, 'Moon Toads']] as const) {
      const project = await open(laptop, folder)
      expect(site.projects.get(project.id)).toMatchObject({ name, current: (await project.store.latest())?.id })
    }
    expect(site.projects.size).toBe(2)
    // A listed folder that is not a game project stays as it was.
    expect(await readdir(notes)).toEqual(['todo.txt'])
  })

  it('leaves the games the app lists as they are while no account is signed in, and backs them up once one is', async () => {
    const laptop = await computer('Laptop')
    const frogs = await gameFolder('Space Frogs')
    laptop.folders.push(frogs)
    signedIn = false
    await laptop.sync.passAll()
    expect((await readdir(frogs)).sort()).toEqual(['player.gd', 'project.godot'])
    expect(await readdir(join(root, 'data-Laptop', 'stores')).catch(() => [])).toEqual([])

    signedIn = true
    await laptop.sync.passAll()
    expect(await readProjectFile(frogs)).toMatchObject({ account: ACCOUNT })
    const project = await open(laptop, frogs)
    expect(site.projects.get(project.id)).toMatchObject({ name: 'Space Frogs', current: (await project.store.latest())?.id })
  })

  it('writes nothing into a listed folder that holds no file to keep, as a new Workspace starts', async () => {
    const laptop = await computer('Laptop')
    const empty = join(root, 'Empty Game')
    await mkdir(empty)
    // A folder whose only entries the excludes leave out holds nothing to keep either.
    const built = join(root, 'Built Game')
    await mkdir(join(built, '.wasdengine', 'build'), { recursive: true })
    await writeFile(join(built, '.wasdengine', 'build', 'log.txt'), 'built\n')
    laptop.folders.push(empty, built)
    await laptop.sync.passAll()
    expect(await readdir(empty)).toEqual([])
    expect(await readdir(join(built, '.wasdengine'))).toEqual(['build'])
    expect(await laptop.history.known()).toEqual([])
    expect(site.projects.size).toBe(0)

    // Once it holds the game's files, the next pass backs it up.
    await writeFile(join(empty, 'project.godot'), 'config_version=5\n')
    await laptop.sync.passAll()
    const project = await open(laptop, empty)
    expect(site.projects.get(project.id)).toMatchObject({ name: 'Empty Game', current: (await project.store.latest())?.id })
  })

  it('saves and backs up the changes made to a game while the app was closed, once each run', async () => {
    const before = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(before, folder)
    await turn(before, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    expect(await before.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const backedUp = site.projects.get(project.id)?.current
    expect(backedUp).toBe((await project.store.latest())?.id)
    // The app closes, and another program, such as the Godot editor, changes the game.
    await before.work.close(0)
    await writeFile(join(folder, 'player.gd'), 'jump higher\n')

    const after = await computer('Laptop')
    after.folders.push(folder)
    await after.sync.passAll()
    const reopened = await open(after, folder)
    const latest = await reopened.store.latest()
    expect(latest).toMatchObject({ kind: 'timer', basedOn: backedUp })
    expect(site.projects.get(project.id)?.current).toBe(latest?.id)
    // Later passes of the run leave changes made outside its turns to the versions saved while the game is in use.
    await writeFile(join(folder, 'player.gd'), 'jump twice\n')
    await after.sync.passAll()
    expect((await reopened.store.latest())?.id).toBe(latest?.id)
  })

  it('backs up a game whose versions of an earlier app hold secrets without them', async () => {
    const before = await computer('Laptop', { secrets: [] })
    const folder = await gameFolder('Space Frogs')
    await writeFile(join(folder, '.env'), 'KEY=1\n')
    // The earlier app saved the game's versions and backed none up.
    signedIn = false
    const saved = await open(before, folder)
    await turn(before, saved, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    await before.sync.sync(saved)
    signedIn = true

    const after = await computer('Laptop')
    const project = await open(after, folder)
    // A turn that started on the earlier app's newest version holds the backup back, which would upload that version.
    await after.history.turnStarted(project, 'session', 1)
    expect(await after.sync.sync(project)).toEqual({ state: 'uploading' })
    expect(site.storage.size).toBe(0)
    await after.history.turnEnded(project, 'session', 1)
    expect(await after.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
    expect([storageHolds('jump\n'), storageHolds('KEY=1\n')]).toEqual([true, false])
    expect(await readFile(join(folder, '.env'), 'utf8')).toBe('KEY=1\n')
  })

  it('keeps on this computer the versions of an earlier app that hold secrets and wait to upload', async () => {
    const before = await computer('Laptop', { secrets: [] })
    const folder = await gameFolder('Space Frogs')
    const saved = await open(before, folder)
    expect(await before.sync.sync(saved)).toEqual({ state: 'up-to-date' })
    site.offline = true
    await turn(before, saved, 'Add the server', () => writeFile(join(folder, '.env'), 'KEY=1\n'))
    await turn(before, saved, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    expect(await before.sync.sync(saved)).toEqual({ state: 'error', error: 'offline' })
    site.offline = false

    const after = await computer('Laptop')
    const project = await open(after, folder)
    await turn(after, project, 'Make the frog swim', () => writeFile(join(folder, 'swim.gd'), 'swim\n'))
    expect(await after.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const backedUp = [...site.projects.get(project.id)?.versions.values() ?? []].map(version => version.label)
    expect(backedUp).toContain('Make the frog swim')
    expect(backedUp).not.toContain('Make the frog jump')
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
    expect([storageHolds('jump\n'), storageHolds('KEY=1\n')]).toEqual([true, false])
  })

  it('deletes a pack of an earlier app that holds secrets instead of sending the rest of it', async () => {
    const before = await computer('Laptop', { secrets: [], warnings: [] })
    const folder = await gameFolder('Space Frogs')
    await writeFile(join(folder, '.env'), 'KEY=1\n')
    const saved = await open(before, folder)
    await turn(before, saved, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    let closed: Promise<void> | undefined
    site.onPartUpload = (number) => {
      if (number === 2) closed = before.work.close(0)
    }
    await before.sync.sync(saved)
    await closed
    site.onPartUpload = undefined
    const [pack = ''] = site.projects.get(saved.id)?.packs.keys() ?? []

    const after = await computer('Laptop')
    const project = await open(after, folder)
    expect(await after.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.partUploads.filter(upload => upload.startsWith(`${pack}/`))).toEqual([`${pack}/1`, `${pack}/2`])
    expect(site.projects.get(project.id)?.packs.get(pack)?.complete).toBe(false)
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
    expect([storageHolds('config_version=5\n'), storageHolds('KEY=1\n')]).toEqual([true, false])
  })

  it('continues a game whose backup of an earlier app holds secrets, each computer keeping its own', async () => {
    const before = await computer('Laptop', { secrets: [] })
    const folder = await gameFolder('Space Frogs')
    await writeFile(join(folder, '.env'), 'KEY=1\n')
    const saved = await open(before, folder)
    expect(await before.sync.sync(saved)).toEqual({ state: 'up-to-date' })

    // A download gives back the secrets that the account holds, as it may hold the only copy.
    const desktop = await computer('Desktop')
    const copy = await desktop.sync.download(saved.id, join(root, 'Desktop games'))
    expect(await readFile(join(copy, '.env'), 'utf8')).toBe('KEY=1\n')
    const there = await open(desktop, copy)
    await writeFile(join(copy, '.env'), 'KEY=2\n')
    expect(await desktop.sync.sync(there)).toMatchObject({ state: 'held-elsewhere' })

    const after = await computer('Laptop')
    const project = await open(after, folder)
    await turn(after, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    expect(await after.sync.sync(project)).toEqual({ state: 'up-to-date' })
    // The version without secrets is no change of the desktop's own, and deletes neither computer's.
    await desktop.sync.sync(there)
    expect(desktop.notes.map(note => note.changed)).toEqual([[{ path: 'player.gd', change: 'modified' }]])
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('jump\n')
    expect([await readFile(join(folder, '.env'), 'utf8'), await readFile(join(copy, '.env'), 'utf8')]).toEqual(['KEY=1\n', 'KEY=2\n'])
    expect(storageHolds('KEY=2\n')).toBe(false)
  })

  it('asks for new links for the parts storage lacks when a pack outlasts its links, then packs the versions since', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    // Bytes that do not compress, so the first pack takes several parts.
    await turn(laptop, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    site.refusedParts.add(3)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const [first = ''] = site.projects.get(project.id)?.packs.keys() ?? []
    const parts = site.partUploads.filter(upload => upload.startsWith(`${first}/`))
    expect(parts.length).toBeGreaterThan(3)
    expect(parts).toEqual(parts.map((_, index) => `${first}/${String(index + 1)}`))
    expect(site.requests.filter(request => request === `POST /api/v1/projects/${project.id}/packs`)).toHaveLength(2)

    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const record = site.projects.get(project.id)
    expect(record?.packs.get(first)?.complete).toBe(true)
    expect(record?.packs.size).toBe(2)
    expect(record?.current).toBe((await project.store.latest())?.id)
    expect([...record?.versions.values() ?? []].map(version => version.label)).toEqual(expect.arrayContaining(['Add the music', 'Make the frog jump']))
  })

  it('fails a pack\'s upload when storage refuses new links before they send a part, and the next sync goes on', async () => {
    const warnings: string[] = []
    const laptop = await computer('Laptop', { warnings })
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    // The log names what storage answered, and once while the syncs keep failing that way.
    for (let sync = 0; sync < 2; sync++) {
      site.refusedParts.add(1)
      expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'refused' })
    }
    const named = `project-history: syncing ${folder} failed: A pack upload failed with HTTP 403 AccessDenied: Request has expired`
    expect(warnings).toEqual([named])
    expect(site.partUploads).toEqual([])
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })

    await turn(laptop, project, 'Add more music', () => writeFile(join(folder, 'more.ogg'), randomBytes(6000)))
    site.refusedParts.add(1)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'refused' })
    expect(warnings).toEqual([named, named])
  })

  it('refuses in the tests what S3 refuses: an upload with a header its link does not sign, or without one it signs', async () => {
    const laptop = await computer('Laptop')
    const project = await open(laptop, await gameFolder('Space Frogs'))
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    const [[sha256, pack]] = [...site.storage] as [[string, Uint8Array<ArrayBuffer>]]
    const signed = { 'x-amz-checksum-sha256': Buffer.from(sha256, 'hex').toString('base64') }
    const md5 = createHash('md5').update(pack).digest('base64')
    const put = async (url: string, headers: Record<string, string>): Promise<[number, string]> => {
      const response = await site.fetch(url, { method: 'PUT', body: pack, headers })
      return [response.status, /<Code>(\w+)/u.exec(await response.text())?.[1] ?? '']
    }
    const link = `https://storage.test/packs/${sha256}`
    expect(await put(link, signed)).toEqual([200, ''])
    expect(await put(link, { ...signed, 'content-md5': md5 })).toEqual([403, 'AccessDenied'])
    expect(await put(link, {})).toEqual([403, 'SignatureDoesNotMatch'])
    expect(await put(`https://storage.test/parts/${sha256}/1`, { 'content-md5': md5 })).toEqual([403, 'AccessDenied'])
  })

  it('sends a part again that reached storage with other bytes, as the ETag of the answer tells', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    site.garbledParts.add(2)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.partUploads.slice(0, 4).map(upload => upload.split('/')[1])).toEqual(['1', '2', '2', '3'])
    const desktop = await computer('Desktop')
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    expect(await readFile(join(copy, 'music.ogg'))).toEqual(await readFile(join(folder, 'music.ogg')))
  })

  it('backs a game up also when the ETags of storage are no MD5 of the bytes', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 4096
    site.opaqueTags = true
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.partUploads.map(upload => upload.split('/')[1])).toEqual(['1', '1', '1', '2', '2', '2'])
    expect(site.projects.get(project.id)?.current).toBe((await project.store.latest())?.id)
  })

  it('goes on in the next run with a pack whose upload the app closed during, sending only the parts storage lacks', async () => {
    const before = await computer('Laptop', { warnings: [] })
    const folder = await gameFolder('Space Frogs')
    const project = await open(before, folder)
    await turn(before, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    let closed: Promise<void> | undefined
    site.onPartUpload = (number) => {
      if (number === 2) closed = before.work.close(0)
    }
    await before.sync.sync(project)
    await closed
    site.onPartUpload = undefined
    const [pack = ''] = site.projects.get(project.id)?.packs.keys() ?? []
    expect(site.partUploads).toEqual([`${pack}/1`, `${pack}/2`])

    const after = await computer('Laptop')
    expect(await after.sync.sync(await open(after, folder))).toEqual({ state: 'up-to-date' })
    const parts = site.partUploads.filter(upload => upload.startsWith(`${pack}/`))
    expect(parts.length).toBeGreaterThan(3)
    expect(parts).toEqual(parts.map((_, index) => `${pack}/${String(index + 1)}`))
    expect(site.projects.get(project.id)?.packs.get(pack)?.complete).toBe(true)
  })

  // Nothing here ends by itself before the test's time is over, so each test passes only once the closing app ends it.
  it.skipIf(process.platform === 'win32')('ends the packing of a game as the app closes, and packs it in the next run', async () => {
    const { path, stuck } = await stuckGit(join(root, 'bin'), git!.path, 'pack-objects')
    const before = await computer('Laptop', { git: path })
    const folder = await gameFolder('Space Frogs')
    const project = await open(before, folder)
    await turn(before, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    const syncing = before.sync.sync(project)
    await stuck()
    await before.work.close(0)
    expect(await syncing).toEqual({ state: 'checking' })
    expect(await readdir(join(root, 'data-Laptop', 'stores', project.id))).not.toContain('upload.pack')
    expect(site.storage.size).toBe(0)

    const after = await computer('Laptop')
    const reopened = await open(after, folder)
    expect(await after.sync.sync(reopened)).toEqual({ state: 'up-to-date' })
    expect(site.projects.get(project.id)?.current).toBe((await reopened.store.latest())?.id)
  })

  it('ends a request that the site does not answer as the app closes', async () => {
    const laptop = await computer('Laptop')
    const project = await open(laptop, await gameFolder('Space Frogs'))
    site.answersWait = new Promise(() => undefined)
    laptop.sync.claim(project, false)
    const catchingUp = laptop.sync.catchUp(project, 60_000)
    const syncing = laptop.sync.sync(project)
    await vi.waitFor(() => { expect(site.requests).not.toEqual([]) }, { timeout: 10_000 })
    await laptop.work.close(0)
    await catchingUp
    expect(await syncing).toEqual({ state: 'checking' })
    await expect(laptop.sync.settings()).rejects.toThrow('aborted')
  })

  it('ends the wait before a part is sent again as the app closes', async () => {
    const laptop = await computer('Laptop')
    const project = await open(laptop, await gameFolder('Space Frogs'))
    site.storageFails = true
    const syncing = laptop.sync.sync(project)
    await vi.waitFor(() => { expect(site.requests).toContainEqual(expect.stringMatching(/^PUT \/packs\//u)) }, { timeout: 10_000 })
    const closed = performance.now()
    await laptop.work.close(0)
    expect(await syncing).toMatchObject({ state: 'uploading' })
    // The part would go out again 2 seconds after storage refused it.
    expect(performance.now() - closed).toBeLessThan(1_000)
    expect(site.requests.filter(request => request.startsWith('PUT /packs/'))).toHaveLength(1)
  })

  it.skipIf(process.platform === 'win32')('ends a download as the app closes, and leaves nothing of it in the folder of the games', async () => {
    const laptop = await computer('Laptop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })

    const parent = join(root, 'Desktop games')
    const { path, stuck } = await stuckGit(join(root, 'bin'), git!.path, 'restore')
    const desktop = await computer('Desktop', { git: path })
    const downloading = expect(desktop.sync.download(project.id, parent)).rejects.toThrow('was cancelled')
    await stuck()
    await desktop.work.close(0)
    await downloading
    expect(await readdir(parent)).toEqual([])

    const again = await computer('Desktop')
    expect(await readFile(join(await again.sync.download(project.id, parent), 'player.gd'), 'utf8')).toContain('one')
  })

  it('completes a pack in parts only while its file is the pack, and else uploads the pack again from its first part', async () => {
    const warnings: string[] = []
    const laptop = await computer('Laptop', { warnings })
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Add the music', () => writeFile(join(folder, 'music.ogg'), randomBytes(6000)))
    site.partBytes = 1024
    const file = join(root, 'data-Laptop', 'stores', project.id, 'upload.pack')
    site.onPartUpload = (number) => {
      if (number !== 1) return
      site.onPartUpload = undefined
      // Another program changes the pack file while its parts upload.
      const bytes = readFileSync(file)
      bytes.writeUInt8(255 - bytes.readUInt8(bytes.length - 1), bytes.length - 1)
      writeFileSync(file, bytes)
    }
    expect(await laptop.sync.sync(project)).toEqual({ state: 'error', error: 'failed' })
    expect(warnings).toEqual([expect.stringContaining('changed while it uploaded') as string])
    const [pack = ''] = site.projects.get(project.id)?.packs.keys() ?? []
    expect(site.projects.get(project.id)?.packs.get(pack)?.complete).toBe(false)
    const sent = site.partUploads.length
    expect(await laptop.sync.sync(project)).toEqual({ state: 'up-to-date' })
    expect(site.restarts).toEqual([pack])
    expect(site.partUploads.slice(sent)).toEqual(site.partUploads.slice(0, sent))
    const desktop = await computer('Desktop')
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    expect(await readFile(join(copy, 'music.ogg'))).toEqual(await readFile(join(folder, 'music.ogg')))
  })

  it('reads the account\'s versions in pages the site allows when it fetches a version', async () => {
    const laptop = await computer('Laptop')
    const desktop = await computer('Desktop')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    await laptop.sync.sync(project)
    const record = site.projects.get(project.id)
    // More older versions than one answer lists, as a game backed up for weeks has.
    for (let index = 0; index < 250; index++) {
      const id = index.toString(16).padStart(40, '0')
      record?.versions.set(id, {
        id, device_id: 'old', based_on: null, turn_start: null, label: '', kind: 'timer', files_changed: 0, packs: [],
        created_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
      })
    }
    const copy = await desktop.sync.download(project.id, join(root, 'Desktop games'))
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('jump\n')
    expect(site.versionLimits).toEqual([200, 200])
  })

  it('downloads a read-only copy of a game the site lets the account open, which keeps no history and changes nothing on the site', async () => {
    const laptop = await computer('Laptop')
    const reviewer = await computer('Reviewer')
    const folder = await gameFolder('Space Frogs')
    await mkdir(join(folder, 'art'))
    await writeFile(join(folder, 'art', 'frog.png'), 'png\n')
    await writeFile(join(folder, 'art', 'frog.png.import'), '[remap]\n')
    const project = await open(laptop, folder)
    await turn(laptop, project, 'Make the frog jump', () => writeFile(join(folder, 'player.gd'), 'jump\n'))
    await laptop.sync.sync(project)
    const record = site.projects.get(project.id)
    const standing = () => ({
      current: record?.current, holder: { ...record?.holder }, devices: site.devices.size, versions: record?.versions.size,
    })
    const before = standing()
    site.copiesAllowed = true
    const asked = site.requests.length
    const parent = join(root, 'Copies')

    const copy = await reviewer.sync.playtest(project.id, parent)
    expect(copy).toBe(join(await realpath(parent), 'Space Frogs'))
    expect(await readFile(join(copy, 'player.gd'), 'utf8')).toBe('jump\n')
    expect(await readFile(join(copy, 'art', 'frog.png'), 'utf8')).toBe('png\n')
    // The game's files are read-only; Godot's import settings, folders, and WASD Engine's folder stay writable.
    expect((await stat(join(copy, 'player.gd'))).mode & 0o222).toBe(0)
    expect((await stat(join(copy, 'art', 'frog.png'))).mode & 0o222).toBe(0)
    expect((await stat(join(copy, 'art', 'frog.png.import'))).mode & 0o200).toBe(0o200)
    expect((await stat(join(copy, 'art'))).mode & 0o200).toBe(0o200)
    expect(await readdir(join(copy, '.wasdengine'))).toEqual(['copy.json'])
    expect(await reviewer.history.open(copy)).toEqual({ state: 'read-only-copy' })
    await expect(access(reviewer.history.storeDir(project.id))).rejects.toThrow()
    expect(await readdir(join(root, 'data-Reviewer', 'tmp'))).toEqual([])
    expect(await readdir(parent)).toEqual(['Space Frogs'])
    // The copy asked the site for itself and read the packs, and nothing else.
    expect(site.requests.slice(asked).filter(request => !request.startsWith('GET /packs/'))).toEqual([`POST /api/v1/projects/${project.id}/playtest`])
    expect(standing()).toEqual(before)

    expect(await reviewer.sync.playtest(project.id, parent)).toBe(join(await realpath(parent), 'Space Frogs 2'))
  })

  it('opens no copy of a game the site refuses, one without a version, or while signed out', async () => {
    const laptop = await computer('Laptop')
    const reviewer = await computer('Reviewer')
    const folder = await gameFolder('Space Frogs')
    const project = await open(laptop, folder)
    await laptop.sync.sync(project)
    const parent = join(root, 'Copies')
    await expect(reviewer.sync.playtest(project.id, parent)).rejects.toMatchObject({ code: 'not-found' })

    site.copiesAllowed = true
    const record = site.projects.get(project.id)
    if (record === undefined) throw new Error('the site lacks the project')
    const current = record.current
    record.current = null
    await expect(reviewer.sync.playtest(project.id, parent)).rejects.toMatchObject({ code: 'not-found' })
    record.current = current
    record.deleted_at = Date.now()
    await expect(reviewer.sync.playtest(project.id, parent)).rejects.toMatchObject({ code: 'not-found' })
    record.deleted_at = null
    signedIn = false
    await expect(reviewer.sync.playtest(project.id, parent)).rejects.toBeInstanceOf(SyncError)
    await expect(reviewer.sync.playtest(project.id, parent)).rejects.toMatchObject({ code: 'signed-out' })
    await expect(access(parent)).rejects.toThrow()
  })
})
