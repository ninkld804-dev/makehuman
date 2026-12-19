import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findSystemGit } from '@deepseek-ai/dsh-git-runtime'
import { UndoConflictError, VersionStore, type StoreExcludes, type StoredVersion, type VersionMeta } from '../src/store.ts'
import { foldsCase } from './file-system.ts'
import { stuckGit } from './stuck-git.ts'

const git = await findSystemGit()
const run = promisify(execFile)
const limits = { timeoutMs: 30_000, outputMaxBytes: 64 * 1024 * 1024, bigFileBytes: 16 * 1024 * 1024 }
const excludes: StoreExcludes = {
  patterns: ['.godot/', 'recordings/*.mp4'], secrets: ['.env', '.env.*', '!.env.example', '*.pem'], maxFileBytes: 1024 * 1024, keptDir: '.wasdengine/kept',
}
/** Bytes over {@link excludes}' size limit. */
const LARGE = 2 * 1024 * 1024

let root: string
let project: string

const meta = (kind: VersionMeta['kind'], label = ''): VersionMeta => ({ kind, label, deviceId: 'device-a', deviceName: 'Studio Mac' })

async function open(name = 'store', folder = project, rules = excludes): Promise<VersionStore> {
  if (git === undefined) throw new Error('git is required')
  return await VersionStore.open(git.path, join(root, name), folder, rules, limits, new AbortController().signal)
}

/** Open the project's store as an app did that had no patterns for secrets, whose versions hold them. */
async function openEarlier(): Promise<VersionStore> {
  return await open('store', project, { ...excludes, secrets: [] })
}

/** The files a version holds. */
async function filesOf(store: VersionStore, version: StoredVersion): Promise<string[]> {
  return (await store.git.text(['ls-tree', '-r', '-z', '--name-only', version.id])).split('\0').filter(path => path !== '')
}

/** Run Git as the user's own repository would, in a folder of the project, without the user's Git configuration. */
async function userGit(folder: string, ...args: string[]): Promise<void> {
  if (git === undefined) throw new Error('git is required')
  await run(git.path, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: folder, env: { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' },
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-project-history-'))
  project = join(root, 'Space Frogs')
  await mkdir(join(project, 'scenes'), { recursive: true })
  await writeFile(join(project, 'project.godot'), 'config_version=5\n')
  await writeFile(join(project, 'scenes', 'main.tscn'), '[gd_scene format=3]\n')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

// Each test runs Git many times, which takes longer than the default limit on a busy computer.
describe.skipIf(git === undefined)('VersionStore', { timeout: 30_000 }, () => {
  it('saves a version only when files changed and lists versions newest first', async () => {
    const store = await open()
    const first = await store.snapshot(meta('turn-start'))
    expect(first.created).toBe(true)
    expect(first.version.filesChanged).toBe(2)
    expect((await store.snapshot(meta('turn'))).created).toBe(false)
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const second = await store.snapshot(meta('turn', 'Add a\nplayer'))
    expect(second.version).toMatchObject({ kind: 'turn', label: 'Add a player', basedOn: first.version.id, filesChanged: 1, deviceName: 'Studio Mac' })
    expect((await store.list()).map(version => version.id)).toEqual([second.version.id, first.version.id])
    expect(await store.changes(second.version)).toEqual([{ path: 'player.gd', change: 'added' }])
    expect((await store.latest())?.id).toBe(second.version.id)
  })

  it('writes a file at or over the big-file size straight into a pack, whole, and restores it', async () => {
    if (git === undefined) throw new Error('git is required')
    const store = await VersionStore.open(git.path, join(root, 'store'), project, excludes, { ...limits, bigFileBytes: 64 * 1024 }, new AbortController().signal)
    const music = randomBytes(256 * 1024)
    await writeFile(join(project, 'music.ogg'), music)
    const saved = await store.snapshot(meta('turn'))
    // Only the large file is in a pack; the small ones stay loose until the store is compacted.
    const { stdout } = await run(git.path, ['--git-dir', join(root, 'store'), 'count-objects', '-v'])
    expect(stdout).toMatch(/^in-pack: 1$/mu)
    // Packs are mapped into memory in small windows, whatever the store's size.
    expect(await store.git.text(['config', '--get', 'core.packedGitLimit'])).toBe('256m\n')
    await writeFile(join(project, 'music.ogg'), 'cut\n')
    await store.restore(saved.version)
    expect(await readFile(join(project, 'music.ogg'))).toEqual(music)
  })

  it('measures the bytes of the files a pack of versions holds, and those the store\'s objects take', async () => {
    const store = await open()
    await writeFile(join(project, 'music.ogg'), randomBytes(256 * 1024))
    const first = await store.snapshot(meta('turn'))
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const second = await store.snapshot(meta('turn'))
    const whole = await store.packBytes([second.version.id], [])
    expect(whole).toBeGreaterThan(256 * 1024)
    // A pack exceeds its files' bytes by no more than its headers, even when its files do not compress.
    expect((await store.writePack([second.version.id], [], join(root, 'whole.pack'))).bytes).toBeLessThanOrEqual(whole + 1024)
    expect(await store.packBytes([second.version.id], [first.version.id])).toBeLessThan(4096)
    expect(await store.objectBytes()).toBeGreaterThan(256 * 1024)
  })

  it('keeps excluded folders, the project\'s own .git, and large new files out of versions', async () => {
    await mkdir(join(project, '.godot', 'imported'), { recursive: true })
    await writeFile(join(project, '.godot', 'imported', 'x.ctex'), 'cache')
    await mkdir(join(project, 'recordings'))
    await writeFile(join(project, 'recordings', 'run.mp4'), 'video')
    await writeFile(join(project, 'recordings', 'notes.txt'), 'kept')
    await writeFile(join(project, 'big.bin'), Buffer.alloc(LARGE))
    await writeFile(join(project, '.gitignore'), 'ignored.txt\n')
    await writeFile(join(project, 'ignored.txt'), 'x')
    await mkdir(join(project, '.git'))
    await writeFile(join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    const store = await open()
    const { version } = await store.snapshot(meta('turn-start'))
    expect((await store.changes(version)).map(file => file.path))
      .toEqual(['.gitignore', 'project.godot', 'recordings/notes.txt', 'scenes/main.tscn'])
    await writeFile(join(project, 'big.bin'), 'small now')
    const next = await store.snapshot(meta('timer'))
    expect(await store.changes(next.version)).toEqual([{ path: 'big.bin', change: 'added' }])
  })

  it('stops versioning the files that hold secrets which an earlier version holds, and leaves them on disk', async () => {
    await mkdir(join(project, 'keys'))
    await writeFile(join(project, '.env'), 'KEY=1\n')
    await writeFile(join(project, '.env.example'), 'KEY=\n')
    await writeFile(join(project, 'keys', 'server.pem'), 'private\n')
    await writeFile(join(project, 'keys', 'public.pem'), 'public\n')
    await writeFile(join(project, 'notes.txt'), 'one\n')
    const { version: before } = await (await openEarlier()).snapshot(meta('turn'))
    // The project lets its public certificate in, and ignores its notes only after a version holds them.
    await writeFile(join(project, '.gitignore'), '!keys/public.pem\nnotes.txt\n')
    await writeFile(join(project, '.env'), 'KEY=2\n')
    await writeFile(join(project, 'notes.txt'), 'two\n')
    const store = await open()
    const { version: after } = await store.snapshot(meta('turn'))
    expect(await filesOf(store, after)).toEqual(['.env.example', '.gitignore', 'keys/public.pem', 'notes.txt', 'project.godot', 'scenes/main.tscn'])
    expect([await store.holdsSecrets(before), await store.holdsSecrets(after)]).toEqual([true, false])
    // A secret that versions stopped holding was not deleted.
    expect(await store.changes(after)).toEqual([{ path: '.gitignore', change: 'added' }, { path: 'notes.txt', change: 'modified' }])
    expect(after.filesChanged).toBe(2)
    expect(await readFile(join(project, '.env'), 'utf8')).toBe('KEY=2\n')
    expect(await readFile(join(project, 'keys', 'server.pem'), 'utf8')).toBe('private\n')
    // The store never read the secret's new text.
    const blob = (await store.git.text(['hash-object', '--stdin'], { input: 'KEY=2\n' })).trim()
    expect((await store.git.run({ args: ['cat-file', '-e', blob], allowExit: [1] })).exitCode).toBe(1)
    await writeFile(join(project, '.env'), 'KEY=3\n')
    expect((await store.snapshot(meta('timer'))).created).toBe(false)
  })

  it('saves no version when only the secrets of the newest one are left out, unless told to', async () => {
    await writeFile(join(project, '.env'), 'KEY=1\n')
    const { version: before } = await (await openEarlier()).snapshot(meta('turn'))
    const store = await open()
    expect(await store.snapshot(meta('timer'))).toEqual({ version: before, created: false })
    const { version: after } = await store.snapshot(meta('timer'), { force: true })
    expect(after).toMatchObject({ basedOn: before.id, filesChanged: 0 })
    expect(await store.holdsSecrets(after)).toBe(false)
  })

  it('restores an earlier version without changing the secrets the folder has, and gives back one that it lacks', async () => {
    await mkdir(join(project, 'keys'))
    await writeFile(join(project, '.env'), 'KEY=1\n')
    await writeFile(join(project, 'keys', 'server.pem'), 'private\n')
    const { version: before } = await (await openEarlier()).snapshot(meta('turn'))
    const store = await open()
    await writeFile(join(project, '.env'), 'KEY=2\n')
    await rm(join(project, 'keys'), { recursive: true })
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const { version: after } = await store.snapshot(meta('turn'))
    expect(await store.restore(before)).toEqual({
      changed: [{ path: 'keys/server.pem', change: 'added' }, { path: 'player.gd', change: 'deleted' }], kept: undefined,
    })
    expect(await readFile(join(project, '.env'), 'utf8')).toBe('KEY=2\n')
    expect(await readFile(join(project, 'keys', 'server.pem'), 'utf8')).toBe('private\n')
    // The version after the restore leaves them out again, and one without them deletes neither.
    expect(await filesOf(store, (await store.snapshot(meta('restore'), { force: true })).version)).toEqual(['project.godot', 'scenes/main.tscn'])
    expect((await store.restore(after)).changed).toEqual([{ path: 'player.gd', change: 'added' }])
    expect(await readFile(join(project, '.env'), 'utf8')).toBe('KEY=2\n')
    expect(await readFile(join(project, 'keys', 'server.pem'), 'utf8')).toBe('private\n')
  })

  it('restores a file that holds secrets when asked for it by name, and leaves it out of the next version', async () => {
    await writeFile(join(project, '.env'), 'KEY=1\n')
    const { version: before } = await (await openEarlier()).snapshot(meta('turn'))
    const store = await open()
    await writeFile(join(project, '.env'), 'KEY=2\n')
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    await store.snapshot(meta('turn'))
    const { changed, kept } = await store.restore(before, ['.env'])
    expect(changed).toEqual([{ path: '.env', change: 'added' }])
    expect(await readFile(join(project, '.env'), 'utf8')).toBe('KEY=1\n')
    expect(await readFile(join(project, ...(kept?.folder ?? '').split('/'), '.env'), 'utf8')).toBe('KEY=2\n')
    expect((await store.snapshot(meta('timer'))).created).toBe(false)
  })

  it('undoes a turn of an earlier version without changing the secrets it changed', async () => {
    await writeFile(join(project, '.env'), 'KEY=1\n')
    await writeFile(join(project, 'notes.txt'), 'one\n')
    const earlier = await openEarlier()
    const { version: start } = await earlier.snapshot(meta('turn-start'))
    await writeFile(join(project, '.env'), 'KEY=2\n')
    await writeFile(join(project, 'notes.txt'), 'two\n')
    const { version: end } = await earlier.snapshot({ ...meta('turn'), turnStart: start.id })
    const store = await open()
    await writeFile(join(project, '.env'), 'KEY=3\n')
    await store.snapshot(meta('timer'))
    expect(await store.applyChange(end, start)).toEqual({ changed: [{ path: 'notes.txt', change: 'modified' }], kept: undefined })
    expect(await readFile(join(project, 'notes.txt'), 'utf8')).toBe('one\n')
    expect(await readFile(join(project, '.env'), 'utf8')).toBe('KEY=3\n')
  })

  it('leaves out what the user\'s own Git ignores outside .gitignore files: its info/exclude and the global ignore file', async () => {
    await userGit(project, 'init', '--quiet', '--template=')
    await mkdir(join(project, '.git', 'info'), { recursive: true })
    await writeFile(join(project, '.git', 'info', 'exclude'), 'secret.txt\n')
    const ignoreFile = join(root, 'global-ignore')
    await writeFile(ignoreFile, '*.psd\n')
    const config = join(root, 'global-config')
    await writeFile(config, `[core]\n\texcludesFile = ${ignoreFile.replaceAll('\\', '/')}\n`)
    vi.stubEnv('GIT_CONFIG_GLOBAL', config)
    await writeFile(join(project, 'secret.txt'), 'x')
    await writeFile(join(project, 'art.psd'), 'x')
    const store = await open()
    const { version } = await store.snapshot(meta('turn-start'))
    expect((await store.changes(version)).map(file => file.path)).toEqual(['project.godot', 'scenes/main.tscn'])
  })

  it('keeps the files of nested Git repositories as ordinary files, whether or not they have a commit', async () => {
    const tool = join(project, 'addons', 'tool')
    const draft = join(project, 'addons', 'draft')
    await mkdir(join(tool, 'build'), { recursive: true })
    await mkdir(draft, { recursive: true })
    await writeFile(join(tool, 'plugin.gd'), 'extends EditorPlugin\n')
    await writeFile(join(tool, '.gitignore'), 'build/\n')
    await writeFile(join(tool, 'build', 'out.bin'), 'built')
    await writeFile(join(draft, 'idea.gd'), 'extends Node\n')
    await userGit(tool, 'init', '--quiet', '--template=')
    await userGit(tool, 'add', '.')
    await userGit(tool, 'commit', '--quiet', '-m', 'First')
    await userGit(draft, 'init', '--quiet', '--template=')
    const store = await open()
    const { version } = await store.snapshot(meta('turn-start'))
    expect((await store.changes(version)).map(file => file.path)).toEqual([
      'addons/draft/idea.gd', 'addons/tool/.gitignore', 'addons/tool/plugin.gd', 'project.godot', 'scenes/main.tscn',
    ])
    await writeFile(join(tool, 'plugin.gd'), 'extends EditorPlugin\n# changed\n')
    const { version: next } = await store.snapshot(meta('turn'))
    expect(await store.changes(next)).toEqual([{ path: 'addons/tool/plugin.gd', change: 'modified' }])
    // A version of the nested files restores as files, not as a link to the nested repository's commit.
    await store.restore(version)
    expect(await readFile(join(tool, 'plugin.gd'), 'utf8')).toBe('extends EditorPlugin\n')
  })

  it('keeps bytes exactly, line endings and encodings included, whatever the project\'s .gitattributes says', async () => {
    await writeFile(join(project, '.gitattributes'), '* text=auto eol=lf\n*.gd filter=lfs\n*.txt working-tree-encoding=UTF-16\n*.cfg ident\n')
    await writeFile(join(project, 'crlf.gd'), 'a\r\nb\r\n')
    await writeFile(join(project, 'plain.txt'), 'plain\n')
    await writeFile(join(project, 'id.cfg'), 'version = "$Id$"\n')
    const store = await open()
    const { version } = await store.snapshot(meta('turn-start'))
    expect((await store.readFile(version, 'crlf.gd'))?.toString('utf8')).toBe('a\r\nb\r\n')
    expect((await store.readFile(version, 'plain.txt'))?.toString('utf8')).toBe('plain\n')
    for (const file of ['crlf.gd', 'plain.txt', 'id.cfg']) await writeFile(join(project, file), 'changed')
    await store.snapshot(meta('turn'))
    await store.restore(version)
    expect(await readFile(join(project, 'crlf.gd'), 'utf8')).toBe('a\r\nb\r\n')
    expect(await readFile(join(project, 'plain.txt'), 'utf8')).toBe('plain\n')
    expect(await readFile(join(project, 'id.cfg'), 'utf8')).toBe('version = "$Id$"\n')
  })

  it('restores a whole version, deleting files it lacks and leaving excluded files alone', async () => {
    const store = await open()
    const { version: before } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    await writeFile(join(project, 'scenes', 'main.tscn'), '[gd_scene format=3]\n[node name="Main"]\n')
    await mkdir(join(project, '.godot'))
    await writeFile(join(project, '.godot', 'cache'), 'kept')
    await store.snapshot(meta('turn', 'Add a player'))
    expect(await store.restore(before)).toEqual({
      changed: [{ path: 'player.gd', change: 'deleted' }, { path: 'scenes/main.tscn', change: 'modified' }], kept: undefined,
    })
    await expect(stat(join(project, 'player.gd'))).rejects.toThrow()
    expect(await readFile(join(project, 'scenes', 'main.tscn'), 'utf8')).toBe('[gd_scene format=3]\n')
    expect(await readFile(join(project, '.godot', 'cache'), 'utf8')).toBe('kept')
    expect((await store.snapshot(meta('restore'), { force: true })).created).toBe(true)
  })

  it('restores one file and deletes a file the version lacks', async () => {
    const store = await open()
    const { version: before } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'scenes', 'main.tscn'), 'changed\n')
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    await store.snapshot(meta('turn'))
    expect((await store.restore(before, ['scenes/main.tscn'])).changed).toEqual([{ path: 'scenes/main.tscn', change: 'modified' }])
    expect(await readFile(join(project, 'scenes', 'main.tscn'), 'utf8')).toBe('[gd_scene format=3]\n')
    expect(await readFile(join(project, 'player.gd'), 'utf8')).toBe('extends Node\n')
    await store.restore(before, ['player.gd'])
    await expect(stat(join(project, 'player.gd'))).rejects.toThrow()
  })

  it('moves files no version holds out of a restore\'s way, into a kept folder that versions leave out', async () => {
    await writeFile(join(project, 'data.bin'), 'small\n')
    await mkdir(join(project, 'level'))
    await writeFile(join(project, 'level', 'one.tscn'), 'one\n')
    const store = await open()
    const { version: before } = await store.snapshot(meta('turn-start'))
    await rm(join(project, 'data.bin'))
    await rm(join(project, 'level'), { recursive: true })
    await store.snapshot(meta('turn'))
    // Files too large for versions take the places of a file and of a folder that the earlier version holds.
    await writeFile(join(project, 'data.bin'), Buffer.alloc(LARGE, 1))
    await writeFile(join(project, 'level'), Buffer.alloc(LARGE, 2))
    await store.snapshot(meta('timer'))
    const restored = await store.restore(before)
    expect(restored.changed).toEqual([{ path: 'data.bin', change: 'added' }, { path: 'level/one.tscn', change: 'added' }])
    if (restored.kept === undefined) throw new Error('nothing was kept')
    expect(restored.kept.paths).toEqual(['data.bin', 'level'])
    expect(restored.kept.folder).toMatch(/^\.wasdengine\/kept\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/u)
    const kept = join(project, ...restored.kept.folder.split('/'))
    expect((await stat(join(kept, 'data.bin'))).size).toBe(LARGE)
    expect((await stat(join(kept, 'level'))).size).toBe(LARGE)
    expect(await readFile(join(project, 'data.bin'), 'utf8')).toBe('small\n')
    expect(await readFile(join(project, 'level', 'one.tscn'), 'utf8')).toBe('one\n')
    expect(await readFile(join(project, '.wasdengine', 'kept', '.gitignore'), 'utf8')).toBe('*\n')
    const { version: after } = await store.snapshot(meta('restore'), { force: true })
    expect(after.tree).toBe(before.tree)
  })

  it('replaces a folder that holds only versioned files without keeping anything', async () => {
    await writeFile(join(project, 'notes'), 'a file\n')
    const store = await open()
    const { version: before } = await store.snapshot(meta('turn-start'))
    await rm(join(project, 'notes'))
    await mkdir(join(project, 'notes'))
    await writeFile(join(project, 'notes', 'one.txt'), 'one\n')
    await store.snapshot(meta('turn'))
    expect(await store.restore(before)).toEqual({
      changed: [{ path: 'notes', change: 'added' }, { path: 'notes/one.txt', change: 'deleted' }], kept: undefined,
    })
    expect(await readFile(join(project, 'notes'), 'utf8')).toBe('a file\n')
  })

  it.skipIf(!foldsCase)('follows a file renamed only in letter case and restores the spelling a version holds', async () => {
    await writeFile(join(project, 'Player.gd'), 'extends Node\n')
    const store = await open()
    const { version: before } = await store.snapshot(meta('turn-start'))
    await rename(join(project, 'Player.gd'), join(project, 'player.gd'))
    const { version: renamed } = await store.snapshot(meta('turn'))
    expect(new Set(await store.changes(renamed))).toEqual(new Set([{ path: 'Player.gd', change: 'deleted' }, { path: 'player.gd', change: 'added' }]))
    expect((await store.restore(before)).kept).toBeUndefined()
    expect((await readdir(project)).filter(name => name.toLowerCase() === 'player.gd')).toEqual(['Player.gd'])
    expect(await readFile(join(project, 'Player.gd'), 'utf8')).toBe('extends Node\n')
    expect((await store.snapshot(meta('restore'))).version.tree).toBe(before.tree)
  })

  it('undoes a turn and keeps later changes that combine with it', async () => {
    await writeFile(join(project, 'notes.txt'), 'one\ntwo\nthree\nfour\nfive\n')
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'notes.txt'), 'one\nTWO\nthree\nfour\nfive\n')
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    await rm(join(project, 'scenes', 'main.tscn'))
    const { version: end } = await store.snapshot({ ...meta('turn', 'Change things'), turnStart: start.id })
    await writeFile(join(project, 'notes.txt'), 'one\nTWO\nthree\nfour\nFIVE\n')
    await store.snapshot(meta('timer'))
    expect(await store.applyChange(end, start)).toEqual({
      changed: [{ path: 'notes.txt', change: 'modified' }, { path: 'player.gd', change: 'deleted' }, { path: 'scenes/main.tscn', change: 'added' }],
      kept: undefined,
    })
    expect(await readFile(join(project, 'notes.txt'), 'utf8')).toBe('one\ntwo\nthree\nfour\nFIVE\n')
    expect(await readFile(join(project, 'scenes', 'main.tscn'), 'utf8')).toBe('[gd_scene format=3]\n')
  })

  it.skipIf(process.platform === 'win32')('keeps a later change of a file\'s executable bit when it undoes a turn', async () => {
    await writeFile(join(project, 'build.sh'), 'one\ntwo\nthree\nfour\nfive\n')
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'build.sh'), 'one\nTWO\nthree\nfour\nfive\n')
    const { version: end } = await store.snapshot({ ...meta('turn'), turnStart: start.id })
    await writeFile(join(project, 'build.sh'), 'one\nTWO\nthree\nfour\nFIVE\n')
    await chmod(join(project, 'build.sh'), 0o755)
    await store.snapshot(meta('timer'))
    expect((await store.applyChange(end, start)).changed).toEqual([{ path: 'build.sh', change: 'modified' }])
    expect(await readFile(join(project, 'build.sh'), 'utf8')).toBe('one\ntwo\nthree\nfour\nFIVE\n')
    expect((await stat(join(project, 'build.sh'))).mode & 0o111).not.toBe(0)
  })

  it('refuses to undo a turn whose file changed again in the same place, and changes nothing', async () => {
    await writeFile(join(project, 'notes.txt'), 'one\n')
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'notes.txt'), 'two\n')
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const { version: end } = await store.snapshot(meta('turn'))
    await writeFile(join(project, 'notes.txt'), 'three\n')
    await store.snapshot(meta('timer'))
    await expect(store.applyChange(end, start)).rejects.toEqual(new UndoConflictError(['notes.txt']))
    expect(await readFile(join(project, 'player.gd'), 'utf8')).toBe('extends Node\n')
    expect(await readFile(join(project, 'notes.txt'), 'utf8')).toBe('three\n')
  })

  it('refuses to undo a turn whose file changed again in many places, and changes nothing', async () => {
    // Twelve changed lines, each five unchanged lines from the next, so that the merge counts twelve conflicts.
    const text = (word: string): string => Array.from({ length: 72 }, (_, index) => index % 6 === 0 ? `${word} ${index}\n` : `line ${index}\n`).join('')
    await writeFile(join(project, 'notes.txt'), text('one'))
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'notes.txt'), text('two'))
    const { version: end } = await store.snapshot(meta('turn'))
    await writeFile(join(project, 'notes.txt'), text('three'))
    await store.snapshot(meta('timer'))
    await expect(store.applyChange(end, start)).rejects.toEqual(new UndoConflictError(['notes.txt']))
    expect(await readFile(join(project, 'notes.txt'), 'utf8')).toBe(text('three'))
  })

  it('reports each file it may not touch as a conflict, and changes nothing', async () => {
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    await writeFile(join(project, 'enemy.gd'), 'extends Node\n')
    const { version: end } = await store.snapshot({ ...meta('turn'), turnStart: start.id })
    await expect(store.applyChange(end, start, new Set(['enemy.gd', 'untouched.gd']))).rejects.toEqual(new UndoConflictError(['enemy.gd']))
    expect(await readFile(join(project, 'player.gd'), 'utf8')).toBe('extends Node\n')
  })

  it('combines another computer\'s change with this computer\'s, file by file', async () => {
    await writeFile(join(project, 'notes.txt'), 'one\ntwo\nthree\nfour\nfive\n')
    const store = await open()
    const { version: base } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'notes.txt'), 'one\ntwo\nthree\nfour\nFIVE\n')
    await writeFile(join(project, 'theirs.gd'), 'extends Node\n')
    const { version: theirs } = await store.snapshot(meta('turn'))
    await store.restore(base)
    await store.snapshot(meta('restore'), { force: true })
    await writeFile(join(project, 'notes.txt'), 'ONE\ntwo\nthree\nfour\nfive\n')
    await writeFile(join(project, 'mine.gd'), 'extends Node2D\n')
    await store.snapshot(meta('turn'))
    expect((await store.applyChange(base, theirs)).changed).toEqual([{ path: 'notes.txt', change: 'modified' }, { path: 'theirs.gd', change: 'added' }])
    expect(await readFile(join(project, 'notes.txt'), 'utf8')).toBe('ONE\ntwo\nthree\nfour\nFIVE\n')
    expect(await readFile(join(project, 'mine.gd'), 'utf8')).toBe('extends Node2D\n')
  })

  it('tells whether files changed only toward a version, and how many of a version\'s files a folder holds', async () => {
    await writeFile(join(project, 'a.txt'), '1')
    await writeFile(join(project, 'b.txt'), '1')
    const store = await open()
    const { version: from } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'a.txt'), '2')
    await writeFile(join(project, 'b.txt'), '2')
    const { version: target } = await store.snapshot(meta('sync'))
    // A restore of `target` that stopped after its first file.
    await writeFile(join(project, 'b.txt'), '1')
    const { version: partway } = await store.snapshot(meta('timer'))
    expect(await store.changedToward(from, partway, target)).toBe(true)
    await writeFile(join(project, 'a.txt'), '3')
    const { version: other } = await store.snapshot(meta('timer'))
    expect(await store.changedToward(from, other, target)).toBe(false)
    expect(await store.filesPresent(target, 200)).toEqual({ checked: 4, found: 4 })
    await rm(join(project, 'a.txt'))
    expect(await store.filesPresent(target, 200)).toEqual({ checked: 4, found: 3 })
    expect((await store.filesPresent(target, 2)).checked).toBe(2)
  })

  it('moves versions to another store through a pack and lists them there', async () => {
    const store = await open()
    const { version: first } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const { version: second } = await store.snapshot(meta('turn', 'Add a player'))
    const elsewhere = join(root, 'Elsewhere')
    await mkdir(elsewhere)
    const other = await open('other-store', elsewhere)
    const firstPack = join(root, 'first.pack')
    const secondPack = join(root, 'second.pack')
    await store.writePack([first.id], [], firstPack)
    const written = await store.writePack([second.id], [first.id], secondPack)
    expect(written.sha256).toMatch(/^[0-9a-f]{64}$/u)
    await other.readPack(firstPack)
    await other.readPack(secondPack)
    expect(await other.adopt([first.id, second.id, 'f'.repeat(40)])).toEqual([first.id, second.id])
    const received = await other.get(second.id)
    expect(received).toMatchObject({ label: 'Add a player', basedOn: first.id })
    if (received === undefined) throw new Error('missing')
    await other.restore(received)
    await other.setLatest(received)
    expect(await readFile(join(elsewhere, 'player.gd'), 'utf8')).toBe('extends Node\n')
    expect((await other.snapshot(meta('timer'))).created).toBe(false)
  })

  it('packs only the files the receiver lacks, and tells a version whose files a store lacks', async () => {
    await writeFile(join(project, 'art.png'), randomBytes(200 * 1024))
    const store = await open()
    const { version: first } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'player.gd'), 'extends Node\n')
    const { version: second } = await store.snapshot(meta('turn'))
    const firstPack = join(root, 'first.pack')
    const secondPack = join(root, 'second.pack')
    expect((await store.writePack([first.id], [], firstPack)).bytes).toBeGreaterThan(200 * 1024)
    // The second version holds the first one's picture too, which the receiver has already.
    expect((await store.writePack([second.id], [first.id], secondPack)).bytes).toBeLessThan(4 * 1024)
    const elsewhere = join(root, 'Elsewhere')
    await mkdir(elsewhere)
    const other = await open('other-store', elsewhere)
    await other.readPack(secondPack)
    expect(await other.present([first.id, second.id])).toEqual([second.id])
    expect(await other.complete([second.id])).toBe(false)
    await other.readPack(firstPack)
    expect(await other.complete([first.id, second.id])).toBe(true)
  })

  it('prunes old versions to one per hour, then one per day, and keeps the ones it is told to', async () => {
    const store = await open()
    const versions = []
    for (let index = 0; index < 4; index++) {
      await writeFile(join(project, 'counter.txt'), String(index))
      versions.push((await store.snapshot(meta('timer'))).version)
    }
    const now = versions[3]!.createdAt
    // All four fall in one hour: under an all-versions window of 0 ms only the newest of the hour and the latest stay.
    const removed = await store.prune({ keepAllMs: -1, keepHourlyMs: 10 * 60 * 60 * 1000 }, new Set([versions[0]!.id]), now)
    expect(removed.sort()).toEqual([versions[1]!.id, versions[2]!.id].sort())
    await store.compact()
    expect((await store.list()).map(version => version.id)).toEqual([versions[3]!.id, versions[0]!.id])
  })

  it('keeps the version that started a kept turn, so the turn can still be undone', async () => {
    const store = await open()
    const { version: start } = await store.snapshot(meta('turn-start'))
    await writeFile(join(project, 'a.txt'), 'a')
    const { version: end } = await store.snapshot({ ...meta('turn'), turnStart: start.id })
    for (const name of ['b.txt', 'c.txt']) {
      await writeFile(join(project, name), name)
      await store.snapshot(meta('timer'))
    }
    const latest = await store.latest()
    const removed = await store.prune({ keepAllMs: -1, keepHourlyMs: 10 * 60 * 60 * 1000 }, new Set([end.id]), latest!.createdAt)
    expect(removed).not.toContain(start.id)
    expect(removed).not.toContain(end.id)
    expect(await store.get(start.id)).toBeDefined()
  })

  it('gives a store that an earlier release made, or whose making was cut short, the configuration it lacks', async () => {
    const earlier = await open()
    await earlier.git.run({ args: ['config', '--unset', 'core.commitGraph'] })
    await earlier.git.run({ args: ['config', 'core.autocrlf', 'true'] })
    const { git: stored } = await open()
    expect((await stored.text(['config', '--get', 'core.commitGraph'])).trim()).toBe('false')
    expect((await stored.text(['config', '--get', 'core.autocrlf'])).trim()).toBe('false')
  })

  it.skipIf(process.platform === 'win32')('keeps the compaction of removed versions due when it is ended, for the next opening of the store', async () => {
    const store = await open()
    for (const text of ['one', 'two']) {
      await writeFile(join(project, 'counter.txt'), text)
      await store.snapshot(meta('timer'))
    }
    expect(await store.compactDue()).toBe(false)
    const latest = await store.latest()
    expect(await store.prune({ keepAllMs: -1, keepHourlyMs: 10 * 60 * 60 * 1000 }, new Set(), latest!.createdAt)).toHaveLength(1)

    const { path, stuck } = await stuckGit(join(root, 'bin'), git!.path, 'gc')
    const closing = new AbortController()
    const slow = await VersionStore.open(path, join(root, 'store'), project, excludes, limits, new AbortController().signal)
    const compacted = expect(slow.compact(closing.signal)).rejects.toThrow('was cancelled')
    await stuck()
    closing.abort()
    await compacted

    const next = await open()
    expect(await next.compactDue()).toBe(true)
    await next.compact()
    expect(await next.compactDue()).toBe(false)
    expect((await next.list()).map(version => version.id)).toEqual([latest!.id])
  })

  it.skipIf(process.platform === 'win32')('leaves no pack file when packing is ended', async () => {
    const { path, stuck } = await stuckGit(join(root, 'bin'), git!.path, 'pack-objects')
    const store = await VersionStore.open(path, join(root, 'store'), project, excludes, limits, new AbortController().signal)
    const { version } = await store.snapshot(meta('timer'))
    const closing = new AbortController()
    const file = join(root, 'upload.pack')
    const packed = expect(store.writePack([version.id], [], file, closing.signal)).rejects.toThrow('was cancelled')
    await stuck()
    closing.abort()
    await packed
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('counts no files once the app closes, rather than too many', async () => {
    const closing = new AbortController()
    const store = await VersionStore.open(git!.path, join(root, 'store'), project, excludes, limits, closing.signal)
    expect(await store.pendingFiles(100, LARGE)).toMatchObject({ count: 2 })
    closing.abort()
    await expect(store.pendingFiles(100, LARGE)).rejects.toThrow()
  })
})
