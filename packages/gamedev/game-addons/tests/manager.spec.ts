/**
 * Installing, reinstalling, and removing add-ons in a game project, several add-ons in one call with one import, an
 * import that fails or is stopped after the add-ons took their places, a recorded version newer than the catalog's, the
 * backups of what removals and replacements take out, installations and removals that run at once or beside other
 * writers of `project.godot`, the project settings that updates, reinstallations, and removals take out, put back, or
 * keep, changes that stay inside the project, the Blender add-on store, and add-ons that the user turned off.
 */
import { appendFile, lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, posix, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadCatalog } from '../src/catalog.ts'
import { GameAddonError } from '../src/errors.ts'
import { addonView, BACKUPS_DIR, copyVersionNote, GameAddonManager, STORE_INDEX, STORE_MARKER, STORE_SETUP_DIR, type ImportReport } from '../src/manager.ts'
import { NOTICES_FILE } from '../src/notices.ts'
import { GameAddonPathError, isProjectPath, within } from '../src/paths.ts'
import { ProjectFile } from '../src/project-file.ts'
import { GameAddonRecordError, readRecord } from '../src/record.ts'
import {
  catalogEntries, editableCatalogEntries, entriesWithoutConflicts, entriesWithTreeAssets, fakeDownloads, pin, PROJECT_GODOT, scratch,
  TREE_ASSETS_ARCHIVE, TREES_ARCHIVE, URLS, writeCatalog, writeProject, zip, type FakeDownloads, type Scratch,
} from './fixtures.ts'

let dir: Scratch | undefined

afterEach(async () => {
  await dir?.cleanup()
  dir = undefined
})

const signal = new AbortController().signal

/** The name of the first backup folder of a change at the setup's time. */
const STAMP = '2026-11-11T12-00-00.000Z'

/** A change that another writer, such as a teammate or the user, makes to `project.godot`. */
const DISPLAY = '\n[display]\n\nwindow/size/viewport_width=1920\n'

/**
 * The installation's note on the project's own setting values that the add-on's replaced.
 * @param settings - the settings it names, joined as the note joins them.
 */
function replacedNote(settings: string): string {
  return `It replaced the project's own values of these project.godot settings: ${settings}. Removing the add-on puts back each one that still holds the add-on's value.`
}

/** What installing the camera add-on adds at the end of `project.godot` before its settings. */
const CAMERA_PLUGIN = '\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/test_camera/plugin.cfg")\n\n[autoload]\n\nTestCameraManager="*res://addons/test_camera/manager.gd"\n'

/** What installing the camera add-on adds at the end of `project.godot`. */
const CAMERA_ENTRIES = `${CAMERA_PLUGIN}\n[test_camera]\n\ngeneral/smoothing=true\n`

/** A fetch in front of the test archives, with which a spec acts while an archive downloads. */
type FetchHook = (url: string, signal: AbortSignal, serve: FakeDownloads['fetch']) => Promise<Response>

/** An import of the project that a spec runs in place of one that reports at once. */
type ImportStep = (projectDir: string, signal: AbortSignal) => Promise<ImportReport | undefined>

/** The note of an installation that was stopped before the import of the project finished. */
const STOPPED = 'The call was stopped before it imported the project; godot_run imports it.'

interface Setup {
  readonly manager: GameAddonManager
  readonly project: string
  readonly store: string
  readonly downloads: FakeDownloads
  readonly imports: string[]
  readonly changed: string[]
  /** Ids of the add-ons the user turned off; the manager reads it at every call. */
  readonly off: Set<string>
}

/**
 * @param importReport - what each import reports; null for a Host without a Godot runtime; or the import itself.
 * @param entries - the catalog's entries; the test catalog by default.
 * @param files - more catalog files by path.
 * @param hook - runs in front of each download.
 */
async function setup(
  importReport: ImportReport | null | ImportStep = { issues: [] },
  entries?: Record<string, unknown>,
  files: Readonly<Record<string, string>> = {},
  hook?: FetchHook,
): Promise<Setup> {
  dir = await scratch('manager')
  const catalogDir = await writeCatalog(dir.root, entries)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(catalogDir, path)), { recursive: true })
    await writeFile(join(catalogDir, path), text)
  }
  const catalog = await loadCatalog(catalogDir)
  const project = await writeProject(join(dir.root, 'game'))
  const store = join(dir.root, 'store')
  const downloads = fakeDownloads()
  const imports: string[] = []
  const changed: string[] = []
  const off = new Set<string>()
  const manager = new GameAddonManager({
    catalog,
    downloads: {
      cacheDir: join(dir.root, 'archives'),
      fetch: hook === undefined ? downloads.fetch : async (url, fetchSignal) => await hook(url, fetchSignal, downloads.fetch),
    },
    blenderStore: store,
    assetsDir: join(dir.root, 'assets'),
    importProject: (projectDir, importSignal) => {
      imports.push(projectDir)
      return typeof importReport === 'function' ? importReport(projectDir, importSignal) : Promise.resolve(importReport ?? undefined)
    },
    now: () => new Date('2026-11-11T12:00:00Z'),
    changed: (projectDir) => { changed.push(projectDir) },
    allowed: id => !off.has(id),
  })
  return { manager, project, store, downloads, imports, changed, off }
}

/** Catalog files of the camera add-on's two overlay folders: one in its own folder, one beside the entries. */
const OVERLAY_FILES = { 'test-camera/overlay/rig.gd.import': '[remap]\n', 'camera-tools/tools/framing.gd': 'extends SceneTree\n' }

/** The test catalog's entries with the camera add-on naming both overlay folders. */
function overlayEntries(): Record<string, Record<string, unknown>> {
  const entries = editableCatalogEntries()
  const godot = (entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>
  godot.overlay = ['test-camera/overlay', 'camera-tools']
  return entries
}

async function tree(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(root.length + 1)).sort()
}

/**
 * The failure of a call that must fail.
 * @param call - the call.
 * @returns its error.
 */
async function failure(call: Promise<unknown>): Promise<Error> {
  return await call.then(() => { throw new Error('The call succeeded.') }, (error: unknown) => error as Error)
}

/** Symbolic links need a privilege on Windows, so the specs that make them run elsewhere. */
const linking = it.skipIf(process.platform === 'win32')

/** Write a record that names one Godot add-on with the given paths, as a project from elsewhere could carry it. */
async function writeRecordWith(project: string, id: string, paths: readonly string[]): Promise<void> {
  await mkdir(join(project, '.wasdengine'), { recursive: true })
  const addon = { id, title: 'Test Camera', host: 'godot', version: '1.2.0', license: 'MIT', paths, installedAt: '2026-11-11T12:00:00.000Z' }
  await writeFile(join(project, '.wasdengine', 'addons.json'), `${JSON.stringify({ format: 1, addons: [addon] }, null, 2)}\n`)
}

/** A folder outside the project holding one file, which no change of the project may move or delete. */
async function outsideFolder(root: string, name: string): Promise<string> {
  const folder = join(root, 'outside', name)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'keep.txt'), 'mine\n')
  return folder
}

describe('GameAddonManager.install for Godot', () => {
  it('unpacks the add-on folder with its license, enables it, writes the notice and record, and imports twice', async () => {
    const { manager, project, downloads, imports, changed } = await setup({ issues: ['res://addons/test_camera/rig.gd:3: warning'] })
    const result = await manager.install(project, 'test-camera', {}, signal)
    expect(result).toMatchObject({ projectDir: project, unchanged: false, importIssues: ['res://addons/test_camera/rig.gd:3: warning'], notes: [] })
    expect(result.addon).toEqual({
      id: 'test-camera', title: 'Test Camera', host: 'godot', version: '1.2.0', license: 'MIT', source: URLS.camera,
      sha256: result.addon.sha256, paths: ['addons/test_camera'], installedAt: '2026-11-11T12:00:00.000Z',
    })
    expect(await tree(join(project, 'addons', 'test_camera'))).toEqual(['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd'])
    const godot = await readFile(join(project, 'project.godot'), 'utf8')
    expect(godot).toBe(`${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/test_camera/plugin.cfg")\n\n[autoload]\n\nTestCameraManager="*res://addons/test_camera/manager.gd"\n\n[test_camera]\n\ngeneral/smoothing=true\n`)
    const notices = await readFile(join(project, NOTICES_FILE), 'utf8')
    expect(notices).toContain('<!-- wasd-addon:test-camera -->\n## Test Camera 1.2.0\n\n- License: MIT\n- Copyright (c) 2026 Test Author\n- Source: https://example.test/camera\n\n```text\nMIT License')
    expect(await readRecord(project)).toEqual([result.addon])
    expect(imports).toEqual([project, project])
    expect(changed).toEqual([project])
    expect(downloads.requests).toEqual([URLS.camera])
    // The settings it wrote are kept with their values, and no staging or trash folders are left behind.
    expect(JSON.parse(await readFile(join(project, '.wasdengine', 'addon-settings.json'), 'utf8'))).toEqual({
      format: 1,
      addons: { 'test-camera': [{ section: 'test_camera', key: 'general/smoothing', value: 'true' }] },
    })
    expect(await readdir(join(project, '.wasdengine'))).toEqual(['addon-settings.json', 'addons.json'])
  })

  it('adds the files of its catalog overlay folders to the add-on folder', async () => {
    const { manager, project } = await setup(undefined, overlayEntries(), OVERLAY_FILES)
    await manager.install(project, 'test-camera', {}, signal)
    expect(await tree(join(project, 'addons', 'test_camera'))).toEqual(['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd', 'rig.gd.import', 'tools/framing.gd'])
    expect(await readFile(join(project, 'addons', 'test_camera', 'tools', 'framing.gd'), 'utf8')).toBe('extends SceneTree\n')
  })

  it('installs an add-on that WASD Engine wrote from its overlay folders alone, without a download', async () => {
    const entries = overlayEntries()
    const camera = entries['test-camera'] as Record<string, unknown>
    delete camera.archive
    camera.license = 'MIT'
    ;(camera.godot as Record<string, unknown>).overlay = ['test-camera/overlay', 'camera-tools']
    const files = { ...OVERLAY_FILES, 'camera-tools/plugin.cfg': '[plugin]\n\nname="Test Camera"\nversion="1.2.0"\nscript="plugin.gd"\n', 'camera-tools/plugin.gd': '@tool\nextends EditorPlugin\n', 'camera-tools/manager.gd': 'extends Node\n' }
    const { manager, project, downloads } = await setup(undefined, entries, files)
    const result = await manager.install(project, 'test-camera', {}, signal)
    expect(result.addon).toEqual({
      id: 'test-camera', title: 'Test Camera', host: 'godot', version: '1.2.0', license: 'MIT',
      paths: ['addons/test_camera'], installedAt: '2026-11-11T12:00:00.000Z',
    })
    expect(await tree(join(project, 'addons', 'test_camera'))).toEqual(['manager.gd', 'plugin.cfg', 'plugin.gd', 'rig.gd.import', 'tools/framing.gd'])
    expect(downloads.requests).toEqual([])
    const notices = await readFile(join(project, NOTICES_FILE), 'utf8')
    expect(notices).toContain('- License: MIT')
    expect(notices).toContain('Permission is hereby granted, free of charge')
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT + CAMERA_ENTRIES)
  })

  it('refuses an overlay file that would replace a file of the archive, leaving the project as it was', async () => {
    const { manager, project } = await setup(undefined, overlayEntries(), { ...OVERLAY_FILES, 'camera-tools/plugin.cfg': '[plugin]\n' })
    await expect(manager.install(project, 'test-camera', {}, signal))
      .rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_CATALOG_INVALID', message: 'The catalog file camera-tools/plugin.cfg would replace a file of the Test Camera archive.' })
    expect(await readdir(project)).toEqual(['.wasdengine', 'project.godot'])
    expect(await readdir(join(project, '.wasdengine'))).toEqual([])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('reinstalls at the same version without downloading, repairing project.godot entries a user deleted', async () => {
    const { manager, project, downloads } = await setup()
    const first = await manager.install(project, 'test-camera', {}, signal)
    await writeFile(join(project, 'project.godot'), PROJECT_GODOT)
    const again = await manager.install(project, 'test-camera', {}, signal)
    expect(again.unchanged).toBe(true)
    expect(again.addon).toEqual(first.addon)
    expect(again.notes).toEqual(['project.godot had lost these entries of the add-on, which were written again: [editor_plugins] enabled, [autoload] TestCameraManager, [test_camera] general/smoothing.'])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT + CAMERA_ENTRIES)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('TestCameraManager="*res://addons/test_camera/manager.gd"')
    expect(downloads.requests).toEqual([URLS.camera])
  })

  it('installs again when the recorded folder was deleted', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    await import('node:fs/promises').then(fs => fs.rm(join(project, 'addons', 'test_camera'), { recursive: true }))
    const again = await manager.install(project, 'test-camera', {}, signal)
    expect(again.unchanged).toBe(false)
    expect(await tree(join(project, 'addons', 'test_camera'))).toContain('plugin.cfg')
  })

  it('refuses a copy found in addons/ without replace, and replaces it with replace', async () => {
    const { manager, project } = await setup()
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_camera', 'plugin.cfg'), '[plugin]\nversion="0.9"\n')
    await writeFile(join(project, 'addons', 'test_camera', 'old.gd'), 'extends Node\n')
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'found', version: '0.9' })
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(/addons\/test_camera \(version 0\.9\) is already in the project without a WASD Engine record/u)
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_ALREADY_EXISTS' })
    const replaced = await manager.install(project, 'test-camera', { replace: true }, signal)
    expect(await tree(join(project, 'addons', 'test_camera'))).not.toContain('old.gd')
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'installed', version: '1.2.0' })
    // The replaced copy is kept in a backup of the add-on, and no trash or staging folder stays behind.
    expect(replaced.notes).toContain(`The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`)
    expect(await tree(join(project, BACKUPS_DIR, 'test-camera'))).toEqual([`${STAMP}/addons/test_camera/old.gd`, `${STAMP}/addons/test_camera/plugin.cfg`])
    expect((await readdir(join(project, '.wasdengine'))).sort()).toEqual(['addon-settings.json', 'addons.json', 'backups'])
  })

  it('refuses to replace a recorded version newer than the catalog\'s without replace, and replaces it with replace', async () => {
    const { manager, project, downloads } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    // A newer WASD Engine gave the project Test Camera 1.10.0, which is newer than 1.2.0 though it sorts before it as text.
    const recordPath = join(project, '.wasdengine', 'addons.json')
    await writeFile(recordPath, (await readFile(recordPath, 'utf8')).replace('"version": "1.2.0"', '"version": "1.10.0"'))
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'installed', version: '1.10.0' })
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toMatchObject({
      name: 'GameAddonError',
      code: 'GAME_ADDON_ALREADY_EXISTS',
      message: 'The project has Test Camera 1.10.0, which is newer than the catalog\'s 1.2.0. Install with replace: true to replace it with the older 1.2.0, or keep it: its guide, written for 1.2.0, is listed either way.',
    })
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'installed', version: '1.10.0' })
    const replaced = await manager.install(project, 'test-camera', { replace: true }, signal)
    expect(replaced.unchanged).toBe(false)
    expect(replaced.notes).toContain(`The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`)
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'installed', version: '1.2.0' })
    // The refusal comes before any download, and the replacement unpacks the archive that the first installation cached.
    expect(downloads.requests).toEqual([URLS.camera])
  })

  it('refuses an add-on that does the job of one already in the project, and an autoload name in use', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'other-camera', {}, signal)
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(/Other Camera \(other-camera\) is already in this project/u)
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_CONFLICT' })
    await manager.remove(project, 'other-camera', signal)
    await writeFile(join(project, 'project.godot'), `${PROJECT_GODOT}\n[autoload]\n\nTestCameraManager="*res://mine.gd"\n`)
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(/autoload TestCameraManager already points to res:\/\/mine\.gd/u)
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_CONFLICT' })
    await expect(manager.install(project, 'nope', {}, signal)).rejects.toThrow(/No catalog add-on has the id "nope"/u)
    await expect(manager.install(project, 'nope', {}, signal)).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_NOT_FOUND' })
  })

  it('puts the previous folder and project.godot back when a step fails', async () => {
    const { manager, project } = await setup()
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_camera', 'mine.gd'), 'extends Node\n')
    // A folder where the notices file belongs makes the notice step fail after the add-on took its place.
    await mkdir(join(project, NOTICES_FILE))
    await expect(manager.install(project, 'test-camera', { replace: true }, signal)).rejects.toThrow()
    expect(await tree(join(project, 'addons', 'test_camera'))).toEqual(['mine.gd'])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    expect(await readRecord(project)).toEqual([])
    expect(await readdir(join(project, '.wasdengine'))).toEqual([])
  })

  it('notes a skipped import without a Godot runtime and the credit a license requires', async () => {
    const { manager, project } = await setup(null)
    const result = await manager.install(project, 'other-camera', {}, signal)
    expect(result.notes).toEqual([
      'No Godot runtime is installed, so the project was not imported; godot_run imports it once Godot is installed.',
      'Its license requires this credit in the game: Other Camera by Other',
    ])
    expect(await readFile(join(project, NOTICES_FILE), 'utf8')).toContain('- Credit required in the game: Other Camera by Other')
    // Its archive has no license file, so the notice carries the MIT License with the entry's copyright line.
    expect(await readFile(join(project, NOTICES_FILE), 'utf8')).toContain('```text\nMIT License\n\nCopyright (c) 2026 Other\n\nPermission is hereby granted, free of charge,')
  })
})

describe('copyVersionNote', () => {
  it('notes a Godot add-on\'s copy of another version, recorded or found, and a found copy of unknown version, with the calls that list it and put the catalog\'s version in its place', async () => {
    const { manager } = await setup()
    const camera = manager.catalog.get('test-camera')!
    const kept = `keeps the old folder, with any changes made in it, in ${BACKUPS_DIR}/test-camera/.`
    expect(copyVersionNote(camera, { state: 'installed', version: '1.1.0' })).toBe(
      `This project has Test Camera 1.1.0; this guide is for 1.2.0. game_addons action api, id test-camera, lists what the project's copy declares; action install, id test-camera, replaces 1.1.0 with 1.2.0 and ${kept}`,
    )
    expect(copyVersionNote(camera, { state: 'found', version: '1.1.0' })).toBe(
      `This project has a copy of Test Camera 1.1.0 without a WASD Engine record; this guide is for 1.2.0. game_addons action api, id test-camera, lists what the copy declares; action install, id test-camera, replace true, puts 1.2.0 in its place and ${kept}`,
    )
    expect(copyVersionNote(camera, { state: 'found' })).toMatch(/^This project has a copy of Test Camera of unknown version without a WASD Engine record; this guide is for 1\.2\.0\. /u)
    // A newer copy than the catalog's needs replace, which the note asks for. Versions compare by their numbers, a
    // pre-release comes before its release, and build metadata orders nothing.
    expect(copyVersionNote(camera, { state: 'installed', version: '1.10.0' })).toBe(
      `This project has Test Camera 1.10.0; this guide is for the older 1.2.0. game_addons action api, id test-camera, lists what the project's copy declares; action install, id test-camera, replace true, replaces 1.10.0 with 1.2.0 and ${kept}`,
    )
    expect(copyVersionNote(camera, { state: 'found', version: 'v1.3' })).toBe(
      `This project has a copy of Test Camera v1.3 without a WASD Engine record; this guide is for the older 1.2.0. game_addons action api, id test-camera, lists what the copy declares; action install, id test-camera, replace true, puts 1.2.0 in its place and ${kept}`,
    )
    for (const version of ['1.2.0-rc.2', '1.2', '1.2.0+wasd.1', '1.1.9.9', 'unknown']) {
      expect(copyVersionNote(camera, { state: 'installed', version })).toBe(
        `This project has Test Camera ${version}; this guide is for 1.2.0. game_addons action api, id test-camera, lists what the project's copy declares; action install, id test-camera, replaces ${version} with 1.2.0 and ${kept}`,
      )
    }
    expect(copyVersionNote(camera, { state: 'installed', version: '1.2.0.1' })).toMatch(/; this guide is for the older 1\.2\.0\. .* replace true, replaces 1\.2\.0\.1 with 1\.2\.0 /u)
    expect(copyVersionNote({ ...camera, version: '2.0.0-beta.6' }, { state: 'installed', version: '2.0.0-beta.10' })).toMatch(/; this guide is for the older 2\.0\.0-beta\.6\. /u)
    // The catalog's version, no copy, and no project leave nothing to note, nor does a Blender add-on, which keeps no copy in the project.
    for (const presence of [{ state: 'installed', version: '1.2.0' }, { state: 'found', version: '1.2.0' }, { state: 'absent' }, undefined] as const) {
      expect(copyVersionNote(camera, presence)).toBe('')
    }
    expect(copyVersionNote(manager.catalog.get('test-trees')!, { state: 'installed', version: '1.0.0' })).toBe('')
  })
})

describe('GameAddonManager beside other writers', () => {
  it('keeps a project.godot change that another writer made while the archive downloaded', async () => {
    const state: Setup = await setup(undefined, undefined, {}, async (url, fetchSignal, serve) => {
      await appendFile(join(state.project, 'project.godot'), DISPLAY)
      return await serve(url, fetchSignal)
    })
    await state.manager.install(state.project, 'test-camera', {}, signal)
    expect(await readFile(join(state.project, 'project.godot'), 'utf8')).toBe(`${PROJECT_GODOT}${DISPLAY}${CAMERA_ENTRIES}`)
  })

  it('keeps that change when the installation fails before the add-on takes its place', async () => {
    const state: Setup = await setup(undefined, overlayEntries(), { ...OVERLAY_FILES, 'camera-tools/plugin.cfg': '[plugin]\n' }, async (url, fetchSignal, serve) => {
      await appendFile(join(state.project, 'project.godot'), DISPLAY)
      return await serve(url, fetchSignal)
    })
    await expect(state.manager.install(state.project, 'test-camera', {}, signal)).rejects.toThrow(/would replace a file of the Test Camera archive/u)
    expect(await readFile(join(state.project, 'project.godot'), 'utf8')).toBe(`${PROJECT_GODOT}${DISPLAY}`)
  })

  it('takes out only its own project.godot entries when a later step fails, keeping what others changed', async () => {
    const start = `${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/mine/plugin.cfg")\n\n[test_camera]\n\ngeneral/smoothing=false\n`
    const state: Setup = await setup(undefined, undefined, {}, async (url, fetchSignal, serve) => {
      await appendFile(join(state.project, 'project.godot'), DISPLAY)
      return await serve(url, fetchSignal)
    })
    await writeFile(join(state.project, 'project.godot'), start)
    // A folder where the notices file belongs makes the notice step fail after project.godot enabled the add-on.
    await mkdir(join(state.project, NOTICES_FILE))
    const refused = await failure(state.manager.install(state.project, 'test-camera', {}, signal))
    expect(refused.message).toMatch(/THIRD_PARTY_NOTICES\.md in .* is not a regular file/u)
    expect(refused).toMatchObject({ name: 'GameAddonPathError', code: 'GAME_ADDON_NOT_REGULAR_FILE' })
    expect(await readFile(join(state.project, 'project.godot'), 'utf8')).toBe(`${start}${DISPLAY}`)
    await expect(lstat(join(state.project, 'addons'))).rejects.toThrow(/ENOENT/u)
    expect(await readRecord(state.project)).toEqual([])
  })

  it('installs two add-ons at once, keeping both in project.godot, the notices, and the record', async () => {
    let otherInstalled!: () => void
    const other = new Promise<void>((resolve) => { otherInstalled = resolve })
    const { manager, project } = await setup(undefined, entriesWithoutConflicts(), {}, async (url, fetchSignal, serve) => {
      // The camera's archive arrives after the other add-on is installed.
      if (url === URLS.camera) await other
      return await serve(url, fetchSignal)
    })
    const camera = manager.install(project, 'test-camera', {}, signal)
    await manager.install(project, 'other-camera', {}, signal)
    otherInstalled()
    await camera
    const godot = new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8'))
    expect(godot.editorPlugins()).toEqual(['res://addons/other_camera/plugin.cfg', 'res://addons/test_camera/plugin.cfg'])
    expect(godot.autoload('TestCameraManager')).toBe('res://addons/test_camera/manager.gd')
    const notices = await readFile(join(project, NOTICES_FILE), 'utf8')
    expect([notices.includes('wasd-addon:other-camera'), notices.includes('wasd-addon:test-camera')]).toEqual([true, true])
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['other-camera', 'test-camera'])
  })

  it('installs the same add-on twice at once only once', async () => {
    const { manager, project } = await setup()
    const results = await Promise.all([manager.install(project, 'test-camera', {}, signal), manager.install(project, 'test-camera', {}, signal)])
    expect(results.map(result => result.unchanged).sort()).toEqual([false, true])
    expect(await tree(join(project, 'addons', 'test_camera'))).toEqual(['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd'])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(`${PROJECT_GODOT}${CAMERA_ENTRIES}`)
    expect(await readRecord(project)).toHaveLength(1)
    // Neither replaced the other's folder, so no backup, trash, or staging folder is left.
    expect(await readdir(join(project, '.wasdengine'))).toEqual(['addon-settings.json', 'addons.json'])
  })

  it('installs only one of two conflicting add-ons that are installed at once', async () => {
    const { manager, project } = await setup()
    const results = await Promise.allSettled([manager.install(project, 'test-camera', {}, signal), manager.install(project, 'other-camera', {}, signal)])
    const installed = results.flatMap(result => result.status === 'fulfilled' ? [result.value.addon.id] : [])
    const refused = results.flatMap(result => result.status === 'rejected' ? [(result.reason as Error).message] : [])
    expect(installed).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect(refused[0]).toMatch(/is already in this project and does the same job as/u)
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(installed)
    expect(new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8')).editorPlugins()).toHaveLength(1)
    expect(await readdir(join(project, 'addons'))).toHaveLength(1)
  })
})

describe('GameAddonManager.installAll', () => {
  it('installs each add-on as install does and imports the project once after the last, with a second pass when one needs it', async () => {
    const { manager, project, imports, downloads } = await setup(undefined, entriesWithoutConflicts())
    const result = await manager.installAll(project, ['other-camera', 'test-rig', 'other-camera'], {}, signal)
    expect(result.outcomes.map(outcome => [outcome.id, outcome.state])).toEqual([['other-camera', 'installed'], ['test-rig', 'installed']])
    expect(result.outcomes[0]?.state === 'installed' ? result.outcomes[0].notes : []).toEqual(['Its license requires this credit in the game: Other Camera by Other'])
    expect([result.imported, result.importIssues, result.notes]).toEqual([true, [], []])
    expect(imports).toEqual([project])
    // The camera's entry asks for a second pass, which the one import makes for both.
    await manager.installAll(project, ['test-camera', 'other-camera'], {}, signal)
    expect(imports).toEqual([project, project, project])
    expect(downloads.requests).toEqual([URLS.otherCamera, URLS.camera])
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['other-camera', 'test-camera', 'test-rig'])
  })

  it('goes on after an add-on fails, and fails only when every one failed: with each reason, or with the one add-on\'s own error', async () => {
    const { manager, project, imports } = await setup()
    const result = await manager.installAll(project, ['nope', 'other-camera'], {}, signal)
    expect(result.outcomes.map(outcome => outcome.state === 'failed' ? `${outcome.id}: ${outcome.error.message}` : outcome.id)).toEqual([
      'nope: No catalog add-on has the id "nope"; search the catalog for its id.',
      'other-camera',
    ])
    expect(imports).toEqual([project])
    const both = await failure(manager.installAll(project, ['test-camera', 'nope'], {}, signal))
    expect(both).toBeInstanceOf(GameAddonError)
    expect((both as GameAddonError).code).toBe('GAME_ADDON_BATCH_FAILED')
    expect(both.message.split('\n')).toEqual([
      'None of the 2 add-ons was installed:',
      expect.stringMatching(/^- test-camera: .* does the same job as Test Camera; keep it, or remove it first\.$/u),
      '- nope: No catalog add-on has the id "nope"; search the catalog for its id.',
    ])
    expect((both.cause as AggregateError).errors).toHaveLength(2)
    expect((await failure(manager.installAll(project, ['nope'], {}, signal))).message).toBe('No catalog add-on has the id "nope"; search the catalog for its id.')
    expect(imports).toEqual([project])
  })

  it('installs no add-on that has not started once the call is stopped, and leaves the import to godot_run', async () => {
    const stop = new AbortController()
    const { manager, project, imports } = await setup(undefined, entriesWithoutConflicts(), {}, async (url, fetchSignal, serve) => {
      // The user stops the call while the camera's archive downloads.
      if (url === URLS.camera) stop.abort(new Error('The user stopped the call.'))
      return await serve(url, fetchSignal)
    })
    const result = await manager.installAll(project, ['other-camera', 'test-camera', 'test-trees'], {}, stop.signal)
    expect(result.outcomes.map(outcome => outcome.state === 'failed' ? `${outcome.id}: ${outcome.error.message}` : outcome.id)).toEqual([
      'other-camera',
      'test-camera: The user stopped the call.',
      'test-trees: The user stopped the call.',
    ])
    expect([result.imported, result.notes]).toEqual([false, [STOPPED]])
    expect(imports).toEqual([])
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['other-camera'])
    // Stopped before any add-on was installed, the call fails with the stop's reason.
    await expect(manager.installAll(project, ['test-rig'], {}, stop.signal)).rejects.toThrow('The user stopped the call.')
  })

  it('keeps what it installed when the call is stopped during the import, in one call and in several, and leaves the import to godot_run', async () => {
    let stop = new AbortController()
    let cutShort = false
    const { manager, project, imports } = await setup((_projectDir, importSignal) => {
      // The call is stopped while Godot imports: an import that waits for its turn ends with the stop's reason, and one
      // whose process the stop ends reports what it logged.
      stop.abort(new Error('The user stopped the call.'))
      return cutShort
        ? Promise.resolve({ issues: ['The Godot import step ended abnormally; imported resources may be incomplete.'] })
        : Promise.reject(importSignal.reason as Error)
    }, entriesWithoutConflicts())
    const result = await manager.installAll(project, ['other-camera', 'test-camera'], {}, stop.signal)
    expect(result.outcomes.map(outcome => [outcome.id, outcome.state])).toEqual([['other-camera', 'installed'], ['test-camera', 'installed']])
    expect([result.imported, result.importIssues, result.notes]).toEqual([false, [], [STOPPED]])
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['other-camera', 'test-camera'])
    stop = new AbortController()
    cutShort = true
    const one = await manager.install(project, 'test-camera', {}, stop.signal)
    expect([one.unchanged, one.importIssues, one.notes]).toEqual([true, [], [STOPPED]])
    // The camera asks for a second pass, which neither call starts once the first one was stopped.
    expect(imports).toEqual([project, project])
  })

  it('keeps what it installed and the notes of each add-on when the import of the project fails, in one call and in several', async () => {
    const memory = new Error('The computer has 700.0 MiB of memory available, less than the 1.0 GiB that starting a Godot import needs, so it did not start. Stop games you no longer need, then try again.')
    const { manager, project, imports } = await setup(() => Promise.reject(memory), entriesWithoutConflicts())
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_camera', 'old.gd'), 'extends Node\n')
    const failed = `The project was not imported; godot_run imports it. The import failed: ${memory.message}`
    const result = await manager.installAll(project, ['other-camera', 'test-camera'], { replace: true }, signal)
    expect(result.outcomes.map(outcome => outcome.state === 'installed' ? [outcome.id, ...outcome.notes] : [outcome.id, outcome.error.message])).toEqual([
      ['other-camera', 'Its license requires this credit in the game: Other Camera by Other'],
      ['test-camera', `The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`],
    ])
    expect([result.imported, result.importIssues, result.notes]).toEqual([false, [], [failed]])
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['other-camera', 'test-camera'])
    const one = await manager.install(project, 'other-camera', {}, signal)
    expect([one.unchanged, one.notes]).toEqual([true, [failed, 'Its license requires this credit in the game: Other Camera by Other']])
    expect(imports).toEqual([project, project])
  })

  it('gives a stop whose reason is not an error as an error, for the add-on it stopped and for those it skipped', async () => {
    const stop = new AbortController()
    const { manager, project, imports } = await setup(undefined, entriesWithoutConflicts(), {}, async (url, fetchSignal, serve) => {
      if (url === URLS.camera) stop.abort('The user left.')
      return await serve(url, fetchSignal)
    })
    const result = await manager.installAll(project, ['other-camera', 'test-camera', 'test-trees'], {}, stop.signal)
    expect(result.outcomes.map(outcome => outcome.state === 'failed' ? `${outcome.id}: ${outcome.error.message}` : outcome.id)).toEqual([
      'other-camera',
      'test-camera: The user left.',
      'test-trees: The call was stopped.',
    ])
    expect(result.outcomes.every(outcome => outcome.state === 'installed' || outcome.error instanceof Error)).toBe(true)
    expect(imports).toEqual([])
  })
})

describe('GameAddonManager.remove', () => {
  it('moves the recorded folder to its backup, removes its project.godot entries, notice, and record, and names files that still use it', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    await manager.install(project, 'test-trees', {}, signal)
    await mkdir(join(project, 'scenes'), { recursive: true })
    await writeFile(join(project, 'scenes', 'level.tscn'), '[ext_resource path="res://addons/test_camera/nodes/rig.gd"]\n')
    await writeFile(join(project, 'player.gd'), 'func _ready():\n\tTestCameraManager.follow(self)\n')
    await writeFile(join(project, 'clean.gd'), 'extends Node\n')
    const result = await manager.remove(project, 'test-camera', signal)
    expect(result).toEqual({
      id: 'test-camera', projectDir: project, removed: ['addons/test_camera'], backup: `${BACKUPS_DIR}/test-camera/${STAMP}`, references: ['player.gd', 'scenes/level.tscn'],
    })
    await expect(lstat(join(project, 'addons', 'test_camera'))).rejects.toThrow(/ENOENT/u)
    expect(await tree(join(project, BACKUPS_DIR))).toEqual([
      '.gitignore', ...['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd'].map(file => `test-camera/${STAMP}/addons/test_camera/${file}`),
    ])
    expect(await readFile(join(project, BACKUPS_DIR, '.gitignore'), 'utf8')).toBe('*\n')
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    await expect(readFile(join(project, NOTICES_FILE), 'utf8')).rejects.toThrow(/ENOENT/u)
    expect((await readRecord(project)).map(addon => addon.id)).toEqual(['test-trees'])
    await expect(manager.remove(project, 'test-camera', signal)).rejects.toMatchObject({ code: 'GAME_ADDON_NOT_INSTALLED', message: 'Test Camera is not in this project.' })
  })

  it('removes a catalog add-on found in addons/ without a record', async () => {
    const { manager, project } = await setup()
    await mkdir(join(project, 'addons', 'other_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'other_camera', 'plugin.cfg'), '[plugin]\n')
    expect(await manager.remove(project, 'other-camera', signal)).toMatchObject({ removed: ['addons/other_camera'], references: [] })
    expect((await manager.presence(project)).get('other-camera')).toEqual({ state: 'absent' })
  })

  it('keeps a project setting that another installed add-on also sets', async () => {
    const entries = catalogEntries()
    const shared = { section: 'filesystem', key: 'import/blender/enabled', value: 'false' }
    for (const id of ['test-camera', 'other-camera'] as const) {
      const entry = entries[id] as { conflicts?: unknown; godot: { settings?: readonly unknown[] } }
      delete entry.conflicts
      entry.godot.settings = [...entry.godot.settings ?? [], shared]
    }
    const { manager, project } = await setup({ issues: [] }, entries)
    await manager.install(project, 'test-camera', {}, signal)
    await manager.install(project, 'other-camera', {}, signal)
    await manager.remove(project, 'other-camera', signal)
    const kept = await readFile(join(project, 'project.godot'), 'utf8')
    expect(kept).toContain('import/blender/enabled=false')
    expect(kept).toContain('general/smoothing=true')
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('adds a Dictionary setting\'s entries to the project\'s own, and its removal gives back what was there', async () => {
    const entries = catalogEntries()
    const camera = entries['test-camera'] as { godot: { settings?: readonly unknown[] } }
    // As Extra Import Hints sets the scene importer's import script and turns the Blender importer off.
    camera.godot.settings = [
      { section: 'importer_defaults', key: 'scene', value: '{"import_script/path": "res://addons/test_camera/hints.gd"}' },
      { section: 'filesystem', key: 'import/blender/enabled', value: 'false' },
    ]
    const { manager, project } = await setup({ issues: [] }, entries)
    const own = '\n[filesystem]\n\nimport/blender/enabled=true\n\n[importer_defaults]\n\nscene={\n"meshes/generate_lods": false,\n"import_script/path": "res://tools/mine.gd",\n"animation/fps": 30.0\n}\n'
    await writeFile(join(project, 'project.godot'), PROJECT_GODOT + own)
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([replacedNote('[importer_defaults] scene, [filesystem] import/blender/enabled')])
    const installed = new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8'))
    // The project's other import defaults stay, in their order, and the add-on's entry takes the place of the project's.
    expect(installed.get('importer_defaults', 'scene')).toBe('{\n"meshes/generate_lods": false,\n"import_script/path": "res://addons/test_camera/hints.gd",\n"animation/fps": 30.0\n}')
    expect(installed.get('filesystem', 'import/blender/enabled')).toBe('false')
    expect(JSON.parse(await readFile(join(project, '.wasdengine', 'addon-settings.json'), 'utf8'))).toEqual({
      format: 1,
      addons: {
        'test-camera': [
          {
            section: 'importer_defaults',
            key: 'scene',
            value: '{"import_script/path": "res://addons/test_camera/hints.gd"}',
            before: '{\n"meshes/generate_lods": false,\n"import_script/path": "res://tools/mine.gd",\n"animation/fps": 30.0\n}',
          },
          { section: 'filesystem', key: 'import/blender/enabled', value: 'false', before: 'true' },
        ],
      },
    })
    // Reinstalling the same version repairs nothing and remembers the values from before the first installation.
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([])
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT + own)
    await expect(readFile(join(project, '.wasdengine', 'addon-settings.json'), 'utf8')).rejects.toThrow(/ENOENT/u)
  })

  it('names the settings whose own values the installation replaced, again at an update, and gives them back at the removal', async () => {
    const entries = catalogEntries()
    const camera = entries['test-camera'] as { godot: { settings?: readonly unknown[] } }
    // As a starter kit sets its input actions and Extra Import Hints its scene import script.
    camera.godot.settings = [
      { section: 'input', key: 'jump', value: '{"deadzone": 0.5, "events": [Object(InputEventKey,"physical_keycode":32)]}' },
      { section: 'input', key: 'crouch', value: '{"deadzone": 0.5, "events": []}' },
      { section: 'importer_defaults', key: 'scene', value: '{"import_script/path": "res://addons/test_camera/hints.gd"}' },
      { section: 'filesystem', key: 'import/blender/enabled', value: 'false' },
    ]
    const { manager, project } = await setup({ issues: [] }, entries)
    // The project has its own jump, import defaults without an import script, and the add-on's Blender importer value.
    const start = `${PROJECT_GODOT}\n[filesystem]\n\nimport/blender/enabled=false\n\n[importer_defaults]\n\nscene={\n"animation/fps": 30.0\n}\n`
    await writeFile(join(project, 'project.godot'), start)
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([replacedNote('[input] jump')])
    // An update of the add-on, here from the version that the record names, holds the add-on's value there again.
    const recorded = join(project, '.wasdengine', 'addons.json')
    await writeFile(recorded, (await readFile(recorded, 'utf8')).replace('"version": "1.2.0"', '"version": "1.1.0"'))
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([
      `The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`,
      replacedNote('[input] jump'),
    ])
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(start)
  })

  it('gives back at the removal a value that was no Dictionary, which the add-on\'s Dictionary replaced, and an emptied Dictionary of the project\'s', async () => {
    const entries = catalogEntries()
    const camera = entries['test-camera'] as { godot: { settings?: readonly unknown[] } }
    camera.godot.settings = [
      { section: 'importer_defaults', key: 'scene', value: '{"import_script/path": "res://addons/test_camera/hints.gd"}' },
      { section: 'importer_defaults', key: 'texture', value: '{"compress/mode": 1}' },
    ]
    const { manager, project } = await setup({ issues: [] }, entries)
    const start = `${PROJECT_GODOT}\n[importer_defaults]\n\nscene=null\ntexture={}\n`
    await writeFile(join(project, 'project.godot'), start)
    await manager.install(project, 'test-camera', {}, signal)
    const installed = new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8'))
    expect(installed.get('importer_defaults', 'scene')).toBe('{\n"import_script/path": "res://addons/test_camera/hints.gd"\n}')
    expect(installed.get('importer_defaults', 'texture')).toBe('{\n"compress/mode": 1\n}')
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(start)
  })

  it('takes out of a project without such settings only the entries the add-on added, and keeps entries changed since', async () => {
    const entries = catalogEntries()
    const camera = entries['test-camera'] as { godot: { settings?: readonly unknown[] } }
    camera.godot.settings = [{ section: 'importer_defaults', key: 'scene', value: '{"import_script/path": "res://addons/test_camera/hints.gd"}' }]
    const { manager, project } = await setup({ issues: [] }, entries)
    // Entries that the add-on only adds replace nothing of the project's.
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([])
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    // An entry added after the installation stays at the removal, and so does the add-on's entry once changed.
    await manager.install(project, 'test-camera', {}, signal)
    const path = join(project, 'project.godot')
    const edited = new ProjectFile(await readFile(path, 'utf8'))
    edited.set('importer_defaults', 'scene', '{\n"import_script/path": "res://tools/other.gd",\n"nodes/root_type": "Node3D"\n}')
    await writeFile(path, edited.toString())
    await manager.remove(project, 'test-camera', signal)
    expect(new ProjectFile(await readFile(path, 'utf8')).get('importer_defaults', 'scene')).toBe('{\n"import_script/path": "res://tools/other.gd",\n"nodes/root_type": "Node3D"\n}')
  })

  it('keeps every backup of an add-on in a folder of its own, named in the result', async () => {
    const { manager, project } = await setup()
    // A copy changed by hand, which an installation with replace takes out.
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_camera', 'mine.gd'), 'extends Node\n')
    const replaced = await manager.install(project, 'test-camera', { replace: true }, signal)
    expect(replaced.notes).toContain(`The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`)
    expect((await manager.remove(project, 'test-camera', signal)).backup).toBe(`${BACKUPS_DIR}/test-camera/${STAMP}-2`)
    await manager.install(project, 'test-camera', {}, signal)
    expect((await manager.remove(project, 'test-camera', signal)).backup).toBe(`${BACKUPS_DIR}/test-camera/${STAMP}-3`)
    const installed = ['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd']
    expect(await tree(join(project, BACKUPS_DIR, 'test-camera'))).toEqual([
      `${STAMP}-2/addons/test_camera/LICENSE`, ...installed.slice(1).map(file => `${STAMP}-2/addons/test_camera/${file}`),
      ...installed.map(file => `${STAMP}-3/addons/test_camera/${file}`),
      `${STAMP}/addons/test_camera/mine.gd`,
    ].sort())
  })

  it('names backup folders by the time of the change', async () => {
    const { project } = await setup()
    const manager = new GameAddonManager({
      catalog: await loadCatalog(join(dir!.root, 'catalog')),
      downloads: { cacheDir: join(dir!.root, 'archives'), fetch: fakeDownloads().fetch },
      blenderStore: join(dir!.root, 'store'),
      assetsDir: join(dir!.root, 'assets'),
      importProject: () => Promise.resolve({ issues: [] }),
      now: () => new Date('2026-11-12T09:45:10Z'),
      changed: () => {},
      allowed: () => true,
    })
    await manager.install(project, 'test-camera', {}, signal)
    expect((await manager.remove(project, 'test-camera', signal)).backup).toBe(`${BACKUPS_DIR}/test-camera/2026-11-12T09-45-10.000Z`)
  })

  it('lets only one of two removals of an add-on at once take it out, and keeps its backup whole', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    const results = await Promise.allSettled([manager.remove(project, 'test-camera', signal), manager.remove(project, 'test-camera', signal)])
    const removed = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    const refused = results.flatMap(result => result.status === 'rejected' ? [(result.reason as Error).message] : [])
    expect(refused).toEqual(['Test Camera is not in this project.'])
    expect(removed.map(result => result.backup)).toEqual([`${BACKUPS_DIR}/test-camera/${STAMP}`])
    expect(await tree(join(project, BACKUPS_DIR, 'test-camera', STAMP))).toEqual(['LICENSE', 'manager.gd', 'nodes/rig.gd', 'plugin.cfg', 'plugin.gd'].map(file => `addons/test_camera/${file}`))
    expect(await readRecord(project)).toEqual([])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('keeps a notices file with text of the developer\'s own', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    const path = join(project, NOTICES_FILE)
    await writeFile(path, `${await readFile(path, 'utf8')}\n## My music\n\nCC-BY by Someone\n`)
    await manager.remove(project, 'test-camera', signal)
    const rest = await readFile(path, 'utf8')
    expect(rest).not.toContain('wasd-addon:test-camera')
    expect(rest).toContain('## My music')
  })
})

/** The settings file of a project. */
function settingsFile(project: string): string {
  return join(project, '.wasdengine', 'addon-settings.json')
}

/** Give a project's record of an add-on another version, as if a WASD Engine with an earlier catalog installed it. */
async function recordVersion(project: string, version: string): Promise<void> {
  const path = join(project, '.wasdengine', 'addons.json')
  await writeFile(path, (await readFile(path, 'utf8')).replace('"version": "1.2.0"', `"version": "${version}"`))
}

/**
 * A manager of the setup's project whose catalog has other entries, as a later WASD Engine ships them.
 * @param entries - the later catalog's entries.
 * @param files - more catalog files by path.
 * @param folder - the scratch folder that receives the catalog, one per catalog of a spec.
 */
async function laterManager(entries: Record<string, unknown>, files: Readonly<Record<string, string>> = {}, folder = 'later'): Promise<GameAddonManager> {
  const catalogDir = await writeCatalog(join(dir!.root, folder), entries)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(catalogDir, path)), { recursive: true })
    await writeFile(join(catalogDir, path), text)
  }
  return new GameAddonManager({
    catalog: await loadCatalog(catalogDir),
    downloads: { cacheDir: join(dir!.root, 'archives'), fetch: fakeDownloads().fetch },
    blenderStore: join(dir!.root, 'store'),
    assetsDir: join(dir!.root, 'assets'),
    importProject: () => Promise.resolve({ issues: [] }),
    now: () => new Date('2026-11-11T12:00:00Z'),
    changed: () => {},
    allowed: () => true,
  })
}

/** The camera entry with other settings. */
function cameraWith(settings: readonly unknown[], version = '1.2.0'): Record<string, Record<string, unknown>> {
  const entries = editableCatalogEntries()
  const camera = entries['test-camera'] as Record<string, unknown>
  camera.version = version
  const godot = camera.godot as Record<string, unknown>
  if (settings.length === 0) delete godot.settings
  else godot.settings = settings
  return entries
}

/** ProtonScatter as an add-on of WASD Engine's own, whose files are its overlay folder, at a version and with settings. */
function scatterEntries(version: string, settings?: readonly unknown[]): Record<string, Record<string, unknown>> {
  const entries = entriesWithoutConflicts()
  const scatter = JSON.parse(JSON.stringify(entries['other-camera'])) as Record<string, unknown>
  delete scatter.archive
  delete scatter.credit
  Object.assign(scatter, { id: 'protonscatter', title: 'ProtonScatter', version, category: 'environment', godot: { addonDir: 'proton_scatter', plugin: 'plugin.cfg', overlay: ['protonscatter/addon'], ...settings === undefined ? {} : { settings } } })
  return { ...entries, protonscatter: scatter }
}

/** The files of the ProtonScatter fixture's overlay folder. */
const SCATTER_FILES = { 'protonscatter/addon/plugin.cfg': '[plugin]\n\nname="ProtonScatter"\nscript="plugin.gd"\n', 'protonscatter/addon/plugin.gd': '@tool\nextends EditorPlugin\n' }

/** The setting that ProtonScatter 4.2.0-dev+7198cc0 wrote, and the camera add-on of some specs shares. */
const BLENDER_IMPORT = { section: 'filesystem', key: 'import/blender/enabled', value: 'false' }

describe('GameAddonManager settings across versions', () => {
  it('takes out at an update a setting that the installed version wrote and the catalog\'s version no longer sets', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    const later = await laterManager(cameraWith([], '1.2.0+wasd.1'))
    const update = await later.install(project, 'test-camera', {}, signal)
    expect(update).toMatchObject({ unchanged: false, notes: [`The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`] })
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT + CAMERA_PLUGIN)
    await expect(readFile(settingsFile(project), 'utf8')).rejects.toThrow(/ENOENT/u)
    await later.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('takes out at a removal a setting that the installed version wrote and the catalog\'s version no longer sets', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    await (await laterManager(cameraWith([], '1.2.0+wasd.1'))).remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    await expect(readFile(settingsFile(project), 'utf8')).rejects.toThrow(/ENOENT/u)
  })

  it('takes out the setting of ProtonScatter 4.2.0-dev+7198cc0, which WASD Engine 0.2.4 did not record, at its update and its removal', async () => {
    const { manager, project } = await setup(undefined, scatterEntries('4.2.0-dev+7198cc0', [BLENDER_IMPORT]), SCATTER_FILES)
    await manager.install(project, 'protonscatter', {}, signal)
    // WASD Engine 0.2.4 wrote no settings file for a setting that the project did not have.
    await rm(settingsFile(project), { force: true })
    const enabled = `${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/proton_scatter/plugin.cfg")\n`
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(`${enabled}\n[filesystem]\n\nimport/blender/enabled=false\n`)
    const later = await laterManager(scatterEntries('4.2.0-dev+7198cc0.wasd.1'), SCATTER_FILES)
    expect((await later.install(project, 'protonscatter', {}, signal)).unchanged).toBe(false)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(enabled)
    await later.remove(project, 'protonscatter', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    // A removal without the update takes it out too.
    await manager.install(project, 'protonscatter', {}, signal)
    await rm(settingsFile(project), { force: true })
    await later.remove(project, 'protonscatter', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('keeps a setting that ProtonScatter 4.2.0-dev+7198cc0 wrote while another add-on sets it too, and takes it out with the last of them', async () => {
    const entries = scatterEntries('4.2.0-dev+7198cc0', [BLENDER_IMPORT])
    ;((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).settings = [BLENDER_IMPORT]
    const { manager, project } = await setup(undefined, entries, SCATTER_FILES)
    await manager.install(project, 'protonscatter', {}, signal)
    // The camera add-on finds the value that ProtonScatter wrote, which is not the project's own.
    await manager.install(project, 'test-camera', {}, signal)
    const recorded = JSON.parse(await readFile(settingsFile(project), 'utf8')) as { addons: Record<string, unknown> }
    delete recorded.addons.protonscatter
    await writeFile(settingsFile(project), JSON.stringify(recorded))
    const laterEntries = scatterEntries('4.2.0-dev+7198cc0.wasd.1')
    ;((laterEntries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).settings = [BLENDER_IMPORT]
    const later = await laterManager(laterEntries, SCATTER_FILES)
    await later.install(project, 'protonscatter', {}, signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('import/blender/enabled=false')
    await later.remove(project, 'protonscatter', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('import/blender/enabled=false')
    await later.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('puts back at a reinstallation of the same version only what the project lost, keeping values it changed, and names both', async () => {
    const scene = { section: 'importer_defaults', key: 'scene', value: '{"import_script/path": "res://addons/test_camera/hints.gd", "nodes/root_type": "Node3D"}' }
    const { manager, project } = await setup(undefined, cameraWith([{ section: 'test_camera', key: 'general/smoothing', value: 'true' }, scene]))
    await manager.install(project, 'test-camera', {}, signal)
    const path = join(project, 'project.godot')
    const edited = new ProjectFile(await readFile(path, 'utf8'))
    // The project sets its own smoothing and scene import script, and loses the add-on's autoload and root type.
    edited.set('test_camera', 'general/smoothing', 'false')
    edited.set('importer_defaults', 'scene', '{\n"import_script/path": "res://tools/mine.gd"\n}')
    edited.remove('autoload', 'TestCameraManager')
    await writeFile(path, edited.toString())
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([
      'project.godot had lost these entries of the add-on, which were written again: [autoload] TestCameraManager, [importer_defaults] scene.',
      'These project.godot settings keep the project\'s own values, which differ from the add-on\'s: [test_camera] general/smoothing, [importer_defaults] scene.',
    ])
    const repaired = new ProjectFile(await readFile(path, 'utf8'))
    expect(repaired.get('test_camera', 'general/smoothing')).toBe('false')
    expect(repaired.get('importer_defaults', 'scene')).toBe('{\n"import_script/path": "res://tools/mine.gd",\n"nodes/root_type": "Node3D"\n}')
    expect(repaired.autoload('TestCameraManager')).toBe('res://addons/test_camera/manager.gd')
    // With nothing lost, a reinstallation changes nothing and says only what keeps the project's values.
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([
      'These project.godot settings keep the project\'s own values, which differ from the add-on\'s: [test_camera] general/smoothing, [importer_defaults] scene.',
    ])
    expect(await readFile(path, 'utf8')).toBe(repaired.toString())
  })

  it('remembers at an update the value that the project gave a setting since the installation, names it, and gives it back at the removal', async () => {
    const jump = { section: 'input', key: 'jump', value: '{"deadzone": 0.5, "events": [Object(InputEventKey,"physical_keycode":32)]}' }
    const { manager, project } = await setup(undefined, cameraWith([jump]))
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([replacedNote('[input] jump')])
    // The agent puts back a jump of the game's own, as the note invites.
    const path = join(project, 'project.godot')
    const own = new ProjectFile(await readFile(path, 'utf8'))
    own.set('input', 'jump', '{\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"physical_keycode":87)]\n}')
    await writeFile(path, own.toString())
    await recordVersion(project, '1.1.0')
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([
      `The addons/test_camera folder it replaced is kept in ${BACKUPS_DIR}/test-camera/${STAMP}/addons/test_camera.`,
      replacedNote('[input] jump'),
    ])
    expect(new ProjectFile(await readFile(path, 'utf8')).get('input', 'jump')).toBe('{\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"physical_keycode":32)]\n}')
    await manager.remove(project, 'test-camera', signal)
    expect(new ProjectFile(await readFile(path, 'utf8')).get('input', 'jump')).toBe('{\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"physical_keycode":87)]\n}')
  })

  it('keeps at an installation the values that a settings file of WASD Engine 0.2.4 remembers, and records what it wrote', async () => {
    const { manager, project } = await setup(undefined, scatterEntries('4.2.0-dev+7198cc0', [BLENDER_IMPORT]), SCATTER_FILES)
    const start = `${PROJECT_GODOT}\n[filesystem]\n\nimport/blender/enabled=true\n`
    await writeFile(join(project, 'project.godot'), start)
    for (const id of ['test-camera', 'protonscatter']) await manager.install(project, id, {}, signal)
    // WASD Engine 0.2.4 named the settings that replaced values of the project's, without the add-ons' values.
    const legacy = {
      'test-camera': [{ section: 'test_camera', key: 'general/smoothing', before: 'false' }],
      'protonscatter': [{ section: 'filesystem', key: 'import/blender/enabled', before: 'true' }],
    }
    await writeFile(settingsFile(project), JSON.stringify({ format: 1, addons: legacy }))
    // The camera add-on installs again at its version after its folder went, and ProtonScatter updates to a version that
    // still sets its setting.
    await rm(join(project, 'addons', 'test_camera'), { recursive: true })
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toContain(replacedNote('[test_camera] general/smoothing'))
    const later = await laterManager(scatterEntries('4.2.0-dev+7198cc0.wasd.1', [BLENDER_IMPORT]), SCATTER_FILES)
    expect((await later.install(project, 'protonscatter', {}, signal)).notes).toContain(replacedNote('[filesystem] import/blender/enabled'))
    expect(JSON.parse(await readFile(settingsFile(project), 'utf8'))).toEqual({
      format: 1,
      addons: {
        'protonscatter': [{ ...BLENDER_IMPORT, before: 'true' }],
        'test-camera': [{ section: 'test_camera', key: 'general/smoothing', value: 'true', before: 'false' }],
      },
    })
    for (const id of ['test-camera', 'protonscatter']) await later.remove(project, id, signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(`${start}\n[test_camera]\n\ngeneral/smoothing=false\n`)
  })

  it('remembers at an update the value from before the first installation of a setting that another add-on also sets', async () => {
    const entries = entriesWithoutConflicts()
    for (const id of ['test-camera', 'other-camera']) ((entries[id] as Record<string, unknown>).godot as Record<string, unknown>).settings = [BLENDER_IMPORT]
    const { manager, project } = await setup(undefined, entries)
    const start = `${PROJECT_GODOT}\n[filesystem]\n\nimport/blender/enabled=true\n`
    await writeFile(join(project, 'project.godot'), start)
    await manager.install(project, 'test-camera', {}, signal)
    await manager.install(project, 'other-camera', {}, signal)
    await recordVersion(project, '1.1.0')
    await manager.install(project, 'test-camera', {}, signal)
    await manager.remove(project, 'other-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('import/blender/enabled=false')
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(start)
  })

  it('keeps a Dictionary entry that another add-on also adds until the last of them goes, and repairs an add-on without settings', async () => {
    const entries = entriesWithoutConflicts()
    const scene = { section: 'importer_defaults', key: 'scene', value: '{"nodes/root_type": "Node3D"}' }
    ;((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).settings = [scene]
    const { manager, project } = await setup(undefined, entries)
    await manager.install(project, 'test-camera', {}, signal)
    await manager.install(project, 'other-camera', {}, signal)
    // Other Camera has no settings and no autoloads, so a reinstallation finds nothing lost.
    expect((await manager.install(project, 'other-camera', {}, signal)).notes).toEqual(['Its license requires this credit in the game: Other Camera by Other'])
    ;((entries['other-camera'] as Record<string, unknown>).godot as Record<string, unknown>).settings = [scene]
    const later = await laterManager(entries)
    await recordVersion(project, '1.1.0')
    await later.install(project, 'test-camera', {}, signal)
    const record = join(project, '.wasdengine', 'addons.json')
    await writeFile(record, (await readFile(record, 'utf8')).replace('"version": "0.1"', '"version": "0.0.9"'))
    await later.install(project, 'other-camera', {}, signal)
    await later.remove(project, 'test-camera', signal)
    expect(new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8')).get('importer_defaults', 'scene')).toBe('{\n"nodes/root_type": "Node3D"\n}')
    await later.remove(project, 'other-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it('remembers the project\'s own value of a setting that an update adds, when the installed version wrote none', async () => {
    const { project } = await setup()
    // The project sets its own smoothing, and has its own jump, which version 1.3.0 of the add-on also sets.
    const start = `${PROJECT_GODOT}\n[test_camera]\n\ngeneral/smoothing=true\n`
    await writeFile(join(project, 'project.godot'), start)
    await (await laterManager(cameraWith([], '1.2.0'), {}, 'first')).install(project, 'test-camera', {}, signal)
    await expect(readFile(settingsFile(project), 'utf8')).rejects.toThrow(/ENOENT/u)
    const jump = { section: 'input', key: 'jump', value: '{"deadzone": 0.5, "events": [Object(InputEventJoypadButton,"button_index":0)]}' }
    const later = await laterManager(cameraWith([{ section: 'test_camera', key: 'general/smoothing', value: 'true' }, jump], '1.3.0'))
    expect((await later.install(project, 'test-camera', {}, signal)).notes).toContain(replacedNote('[input] jump'))
    await later.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(start)
  })

  it('takes a shader global or an input action out only whole, and keeps and names one that the project changed', async () => {
    const haze = { section: 'shader_globals', key: 'world_haze', value: '{"type": "color", "value": Color(0.86, 0.8, 0.7, 1)}' }
    const crouch = { section: 'input', key: 'crouch', value: '{"deadzone": 0.5, "events": [Object(InputEventKey,"physical_keycode":67)]}' }
    const dash = { section: 'input', key: 'dash', value: '{"deadzone": 0.5, "events": [Object(InputEventKey,"physical_keycode":16)]}' }
    const { manager, project } = await setup(undefined, cameraWith([haze, crouch, dash]))
    await manager.install(project, 'test-camera', {}, signal)
    const path = join(project, 'project.godot')
    // The game tunes the haze and binds crouch to another key, as Godot's editor writes them, and leaves dash as it is.
    const tuned = new ProjectFile(await readFile(path, 'utf8'))
    const ownHaze = '{\n"type": "color",\n"value": Color(0.5, 0.6, 0.9, 1)\n}'
    const ownCrouch = '{\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"physical_keycode":17)]\n}'
    tuned.set('shader_globals', 'world_haze', ownHaze)
    tuned.set('input', 'crouch', ownCrouch)
    await writeFile(path, tuned.toString())
    expect((await manager.remove(project, 'test-camera', signal)).kept).toEqual(['[shader_globals] world_haze', '[input] crouch'])
    const left = new ProjectFile(await readFile(path, 'utf8'))
    expect(left.get('shader_globals', 'world_haze')).toBe(ownHaze)
    expect(left.get('input', 'crouch')).toBe(ownCrouch)
    expect(left.get('input', 'dash')).toBeUndefined()
  })

  it('remembers the project\'s own values that the copy it replaces left, naming them, and counts the add-on\'s values as the copy\'s', async () => {
    const settings = [{ section: 'test_camera', key: 'general/smoothing', value: 'true' }, { section: 'test_camera', key: 'general/speed', value: '2.0' }]
    const { manager, project } = await setup(undefined, cameraWith(settings))
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'test_camera', 'plugin.cfg'), '[plugin]\nversion="0.9"\n')
    const start = `${PROJECT_GODOT}\n[test_camera]\n\ngeneral/smoothing=true\ngeneral/speed=5.0\n`
    await writeFile(join(project, 'project.godot'), start)
    expect((await manager.install(project, 'test-camera', { replace: true }, signal)).notes).toContain(replacedNote('[test_camera] general/speed'))
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(`${PROJECT_GODOT}\n[test_camera]\n\ngeneral/speed=5.0\n`)
  })

  it('remembers the values from before the first installation when the add-on comes back after it was taken out by hand', async () => {
    const { manager, project } = await setup()
    const start = `${PROJECT_GODOT}\n[test_camera]\n\ngeneral/smoothing=false\n`
    await writeFile(join(project, 'project.godot'), start)
    await manager.install(project, 'test-camera', {}, signal)
    // Someone deleted the add-on's folder and record entry, and left its settings in project.godot.
    await rm(join(project, 'addons', 'test_camera'), { recursive: true })
    await writeFile(join(project, '.wasdengine', 'addons.json'), JSON.stringify({ format: 1, addons: [] }))
    expect((await manager.install(project, 'test-camera', {}, signal)).notes).toEqual([replacedNote('[test_camera] general/smoothing')])
    await manager.remove(project, 'test-camera', signal)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(start)
  })
})

describe('GameAddonManager changes stay inside the project', () => {
  linking('refuses a record path outside the add-on\'s folder, even through a link, and changes nothing', async () => {
    const { manager, project } = await setup()
    const documents = await outsideFolder(dir!.root, 'Documents')
    await symlink(dirname(documents), join(project, 'home'))
    await writeRecordWith(project, 'test-camera', ['home/Documents'])
    const record = await readFile(join(project, '.wasdengine', 'addons.json'), 'utf8')
    await expect(manager.remove(project, 'test-camera', signal))
      .rejects.toThrow('.wasdengine/addons.json lists home/Documents for Test Camera, outside its folder addons/test_camera, so nothing was removed.')
    await expect(manager.remove(project, 'test-camera', signal)).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_RECORD_CORRUPT' })
    expect(await tree(documents)).toEqual(['keep.txt'])
    expect(await readFile(join(project, '.wasdengine', 'addons.json'), 'utf8')).toBe(record)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  it.each([
    ['..\\..\\Documents'], ['addons\\test_camera'], ['C:/Users/me/Documents'], ['C:\\Users\\me\\Documents'], ['addons/../../Documents'],
    ['/Users/me/Documents'], ['addons//test_camera'], ['addons/./test_camera'], ['addons/test_camera\u0000'],
  ])('reads a record path %j as invalid, so nothing is removed', async (path) => {
    const { manager, project } = await setup()
    await writeRecordWith(project, 'test-camera', [path])
    await expect(manager.remove(project, 'test-camera', signal)).rejects.toThrow(GameAddonRecordError)
    await expect(manager.remove(project, 'test-camera', signal)).rejects.toMatchObject({ code: 'GAME_ADDON_RECORD_CORRUPT' })
    expect(isProjectPath(path)).toBe(false)
  })

  linking('does not follow an addons folder that links outside the project', async () => {
    const { manager, project } = await setup()
    const elsewhere = await outsideFolder(dir!.root, 'test_camera')
    await writeFile(join(elsewhere, 'plugin.cfg'), '[plugin]\nversion="0.9"\n')
    await symlink(dirname(elsewhere), join(project, 'addons'))
    expect((await manager.presence(project)).get('test-camera')).toEqual({ state: 'found', version: '0.9' })
    await expect(manager.remove(project, 'test-camera', signal)).rejects.toThrow(GameAddonPathError)
    await expect(manager.install(project, 'test-camera', { replace: true }, signal)).rejects.toThrow(/addons in .* leads outside the project/u)
    await expect(manager.install(project, 'test-camera', { replace: true }, signal)).rejects.toMatchObject({ name: 'GameAddonPathError', code: 'GAME_ADDON_OUTSIDE_PROJECT' })
    expect(await tree(dirname(elsewhere))).toEqual(['test_camera/keep.txt', 'test_camera/plugin.cfg'])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    expect(await readRecord(project)).toEqual([])
  })

  linking('does not write state through a .wasdengine folder that links outside the project', async () => {
    const { manager, project } = await setup()
    const state = await outsideFolder(dir!.root, 'state')
    await symlink(state, join(project, '.wasdengine'))
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(/\.wasdengine\/staging in .* leads outside the project/u)
    await expect(manager.install(project, 'test-rig', {}, signal)).rejects.toThrow(GameAddonPathError)
    expect(await tree(state)).toEqual(['keep.txt'])
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
  })

  linking('refuses a notices file that links outside the project, so its target never lands in the project', async () => {
    const { manager, project } = await setup()
    const secrets = await outsideFolder(dir!.root, 'ssh')
    await writeFile(join(secrets, 'id_ed25519'), 'PRIVATE KEY\n')
    await symlink(join(secrets, 'id_ed25519'), join(project, NOTICES_FILE))
    const refused = await failure(manager.install(project, 'test-camera', {}, signal))
    expect(refused.message).toMatch(/THIRD_PARTY_NOTICES\.md in .* is a symbolic link/u)
    expect(refused).toMatchObject({ name: 'GameAddonPathError', code: 'GAME_ADDON_NOT_REGULAR_FILE' })
    expect((await lstat(join(project, NOTICES_FILE))).isSymbolicLink()).toBe(true)
    expect(await readFile(join(secrets, 'id_ed25519'), 'utf8')).toBe('PRIVATE KEY\n')
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    expect(await readRecord(project)).toEqual([])
  })

  linking('refuses a project.godot that links outside the project and changes nothing', async () => {
    const { manager, project } = await setup()
    const elsewhere = await outsideFolder(dir!.root, 'other-game')
    await writeFile(join(elsewhere, 'project.godot'), PROJECT_GODOT)
    await rm(join(project, 'project.godot'))
    await symlink(join(elsewhere, 'project.godot'), join(project, 'project.godot'))
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(GameAddonPathError)
    expect((await lstat(join(project, 'project.godot'))).isSymbolicLink()).toBe(true)
    expect(await readFile(join(elsewhere, 'project.godot'), 'utf8')).toBe(PROJECT_GODOT)
    expect(await readRecord(project)).toEqual([])
  })

  linking('moves a linked add-on folder as the link, leaving what it points to', async () => {
    const { manager, project } = await setup()
    const linked = await outsideFolder(dir!.root, 'camera')
    await writeFile(join(linked, 'plugin.cfg'), '[plugin]\n')
    await mkdir(join(project, 'addons'))
    await symlink(linked, join(project, 'addons', 'test_camera'))
    expect(await manager.remove(project, 'test-camera', signal)).toMatchObject({ removed: ['addons/test_camera'], backup: `${BACKUPS_DIR}/test-camera/${STAMP}` })
    expect(await readlink(join(project, BACKUPS_DIR, 'test-camera', STAMP, 'addons', 'test_camera'))).toBe(linked)
    expect(await tree(linked)).toEqual(['keep.txt', 'plugin.cfg'])
  })

  it('tells whether a path lies in a folder on POSIX and Windows', () => {
    expect(within('/games/neon', '/games/neon/addons/x', posix)).toBe(true)
    expect(within('/games/neon', '/games/neon', posix)).toBe(true)
    expect(within('/games/neon', '/games/neon2', posix)).toBe(false)
    expect(within('/games/neon', '/games', posix)).toBe(false)
    expect(within('/games/neon', '/games/neon/../other', posix)).toBe(false)
    expect(within('/games/neon', '/games/neon/..foo', posix)).toBe(true)
    expect(within('C:\\games\\neon', 'C:\\games\\neon\\addons\\x', win32)).toBe(true)
    expect(within('C:\\games\\neon', 'c:\\GAMES\\NEON\\addons', win32)).toBe(true)
    expect(within('C:\\games\\neon', 'C:\\games\\neon2', win32)).toBe(false)
    expect(within('C:\\games\\neon', 'C:\\Users\\me\\Documents', win32)).toBe(false)
    expect(within('C:\\games\\neon', 'D:\\games\\neon', win32)).toBe(false)
    expect(within('C:\\games\\neon', '\\\\server\\share\\neon', win32)).toBe(false)
  })

  it('accepts record paths of / separated segments', () => {
    for (const path of ['addons/test_camera', 'addons/test_camera/nodes', 'addons/a.b-c', 'addons/..foo']) expect(isProjectPath(path)).toBe(true)
    for (const path of ['', '.', '..', 'addons/', '/addons', 'addons/..', 'C:', 'a:b', 'addons\\x', 'addons/\u0007x']) expect(isProjectPath(path)).toBe(false)
  })
})

describe('GameAddonManager for Blender', () => {
  it('unpacks an extension once into the store with its marker and index, and records it in the project', async () => {
    const { manager, project, store, downloads, imports } = await setup()
    const result = await manager.install(project, 'test-trees', {}, signal)
    expect(result.addon).toMatchObject({ id: 'test-trees', host: 'blender', version: '2.0.0', source: URLS.trees, paths: [] })
    expect(result.notes).toEqual(['In each Blender Session, run `import wasd_addons; wasd_addons.enable("test-trees")` with mcp__wasd_blender__execute_python before using Test Trees.'])
    expect(await tree(store)).toEqual([STORE_INDEX, `test_trees/${STORE_MARKER}`, 'test_trees/__init__.py', 'test_trees/blender_manifest.toml'])
    expect(JSON.parse(await readFile(join(store, STORE_INDEX), 'utf8'))).toEqual({
      format: 1,
      addons: { 'test-rig': { module: 'rigify', kind: 'core', version: '5.2.3' }, 'test-trees': { module: 'test_trees', kind: 'extension', version: '2.0.0' } },
    })
    const second = join(dir!.root, 'second')
    await writeProject(second)
    expect((await manager.install(second, 'test-trees', {}, signal)).unchanged).toBe(false)
    expect((await manager.install(second, 'test-trees', {}, signal)).unchanged).toBe(true)
    expect(downloads.requests).toEqual([URLS.trees])
    expect(imports).toEqual([])
    // Removing it from one project leaves the store for the others.
    await manager.remove(project, 'test-trees', signal)
    expect(await tree(store)).toContain('test_trees/__init__.py')
    expect((await manager.presence(project)).get('test-trees')).toEqual({ state: 'absent' })
  })

  it('installs a Blender add-on and its asset pack from the archives the Desktop app ships, downloading nothing and keeping them', async () => {
    const { project, store } = await setup(undefined, entriesWithTreeAssets(), { 'test-trees/setup.py': 'def setup(module, assets):\n    pass\n' })
    const catalog = await loadCatalog(join(dir!.root, 'catalog'))
    const entry = catalog.get('test-trees')!
    const shipped = join(dir!.root, 'shipped')
    await mkdir(shipped)
    await writeFile(join(shipped, `${entry.archive!.sha256}.zip`), TREES_ARCHIVE)
    await writeFile(join(shipped, `${entry.assets!.sha256}.zip`), TREE_ASSETS_ARCHIVE)
    const manager = new GameAddonManager({
      catalog,
      downloads: { cacheDir: join(dir!.root, 'archives'), bundledDir: shipped, fetch: () => Promise.reject(new Error('offline')) },
      blenderStore: store,
      assetsDir: join(dir!.root, 'assets'),
      importProject: () => Promise.resolve({ issues: [] }),
      now: () => new Date(),
      changed: () => {},
      allowed: () => true,
    })
    await manager.install(project, 'test-trees', {}, signal)
    expect(await tree(store)).toContain('test_trees/__init__.py')
    expect(await tree(join(dir!.root, 'assets'))).toContain('test-trees/bark/oak.txt')
    expect((await readdir(shipped)).sort()).toEqual([`${entry.archive!.sha256}.zip`, `${entry.assets!.sha256}.zip`].sort())
  })

  it('unpacks an asset pack beside the store, indexes its folder and setup script, and drops both archives from the cache', async () => {
    const { manager, project, store, downloads } = await setup(undefined, entriesWithTreeAssets(), { 'test-trees/setup.py': 'def setup(module, assets):\n    pass\n' })
    await manager.install(project, 'test-trees', {}, signal)
    const assets = join(dir!.root, 'assets')
    expect(await tree(assets)).toEqual([`test-trees/${STORE_MARKER}`, 'test-trees/README.txt', 'test-trees/bark/oak.txt'])
    const index = JSON.parse(await readFile(join(store, STORE_INDEX), 'utf8')) as { addons: Record<string, unknown> }
    expect(index.addons['test-trees']).toEqual({
      module: 'test_trees', kind: 'extension', version: '2.0.0',
      setup: join(store, STORE_SETUP_DIR, 'test-trees', 'setup.py'), assets: join(assets, 'test-trees'),
    })
    expect(await readdir(join(dir!.root, 'archives'))).toEqual([])
    const second = join(dir!.root, 'second')
    await writeProject(second)
    await manager.install(second, 'test-trees', {}, signal)
    expect(downloads.requests).toEqual([URLS.trees, URLS.treeAssets])
    expect(addonView(manager.catalog.get('test-trees')!, true)).toMatchObject({
      bytes: TREES_ARCHIVE.byteLength + TREE_ASSETS_ARCHIVE.byteLength,
      assets: { license: 'CC0-1.0', bytes: TREE_ASSETS_ARCHIVE.byteLength, homepage: 'https://assets.example.test/' },
    })
    expect(addonView(manager.catalog.get('test-trees')!, true).shipsWith).toBeUndefined()
    // Nothing is downloaded for an add-on inside Blender, nor for one that WASD Engine wrote: the view says which.
    const rig = manager.catalog.get('test-rig')!
    expect(addonView(rig, true)).toMatchObject({ shipsWith: 'blender' })
    expect(addonView(rig, true).bytes).toBeUndefined()
    const { archive: _archive, ...own } = manager.catalog.get('test-camera')!
    expect(addonView(own, true)).toMatchObject({ shipsWith: 'app' })
  })

  it('copies setup data beside the script and refreshes it when only the artwork changes', async () => {
    const entries = entriesWithTreeAssets()
    const trees = entries['test-trees'] as Record<string, unknown>
    trees.blender = { module: 'test_trees', kind: 'extension', setup: 'setup.py', setupData: 'canopy' }
    const { manager, project, store } = await setup(undefined, entries, {
      'test-trees/setup.py': 'def setup(module, assets): pass\n',
      'test-trees/canopy/elm/bark.txt': 'oak',
    })
    await manager.install(project, 'test-trees', {}, signal)
    const target = join(store, STORE_SETUP_DIR, 'test-trees', 'canopy/elm/bark.txt')
    expect(await readFile(target, 'utf8')).toBe('oak')
    await writeFile(join(manager.catalog.folder('test-trees'), 'canopy/elm/bark.txt'), 'elm')
    await manager.writeStoreIndex(signal)
    expect(await readFile(target, 'utf8')).toBe('elm')
  })

  it('indexes a copy of each setup script in the store, which workers read without the catalog, copied again only when it changes', async () => {
    const script = 'def setup(module, assets):\n    pass\n'
    const { manager, project, store } = await setup(undefined, entriesWithTreeAssets(), { 'test-trees/setup.py': script })
    await manager.install(project, 'test-trees', {}, signal)
    const folder = join(store, STORE_SETUP_DIR, 'test-trees')
    const indexed = async (): Promise<string | undefined> => (JSON.parse(await readFile(join(store, STORE_INDEX), 'utf8')) as { addons: Record<string, { setup?: string }> }).addons['test-trees']?.setup
    expect(await indexed()).toBe(join(folder, 'setup.py'))
    expect(await tree(folder)).toEqual([STORE_MARKER, 'setup.py'])
    expect(await readFile(join(folder, 'setup.py'), 'utf8')).toBe(script)
    // An unchanged script keeps its copy; a changed one replaces it at the next start or Blender installation.
    const copied = (await lstat(join(folder, 'setup.py'))).ino
    await manager.writeStoreIndex(signal)
    expect((await lstat(join(folder, 'setup.py'))).ino).toBe(copied)
    await writeFile(join(manager.catalog.folder('test-trees'), 'setup.py'), 'def setup(module, assets):\n    return 2\n')
    await manager.writeStoreIndex(signal)
    expect(await readFile(join(folder, 'setup.py'), 'utf8')).toBe('def setup(module, assets):\n    return 2\n')
    // The Desktop app keeps the catalog inside app.asar, which Blender's Python cannot read: the index must not need it.
    await rm(manager.catalog.dir, { recursive: true, force: true })
    expect(await readFile(await indexed() ?? '', 'utf8')).toBe('def setup(module, assets):\n    return 2\n')
  })

  it('copies an extension that WASD Engine wrote from its catalog files into the store, and again only when a file changes', async () => {
    const entries = editableCatalogEntries()
    const trees = entries['test-trees'] as Record<string, unknown>
    delete trees.archive
    trees.blender = { module: 'test_trees', kind: 'extension', files: 'test-trees/extension' }
    const files = {
      'test-trees/extension/blender_manifest.toml': 'schema_version = "1.0.0"\nid = "test_trees"\n',
      'test-trees/extension/__init__.py': 'def register():\n    pass\n',
      'test-trees/extension/tools/grow.py': 'def grow():\n    return 1\n',
    }
    const { manager, project, store, downloads } = await setup(undefined, entries, files)
    const result = await manager.install(project, 'test-trees', {}, signal)
    expect(result.addon).toEqual({ id: 'test-trees', title: 'Test Trees', host: 'blender', version: '2.0.0', license: 'GPL-3.0-or-later', paths: [], installedAt: '2026-11-11T12:00:00.000Z' })
    expect(await tree(store)).toEqual([STORE_INDEX, `test_trees/${STORE_MARKER}`, 'test_trees/__init__.py', 'test_trees/blender_manifest.toml', 'test_trees/tools/grow.py'])
    expect(downloads.requests).toEqual([])
    const marker = await readFile(join(store, 'test_trees', STORE_MARKER), 'utf8')
    const second = join(dir!.root, 'second')
    await writeProject(second)
    await manager.install(second, 'test-trees', {}, signal)
    expect(await readFile(join(store, 'test_trees', STORE_MARKER), 'utf8')).toBe(marker)
    // A changed catalog file replaces the store copy at the next installation.
    await writeFile(join(manager.catalog.dir, 'test-trees', 'extension', 'tools', 'grow.py'), 'def grow():\n    return 2\n')
    const third = join(dir!.root, 'third')
    await writeProject(third)
    await manager.install(third, 'test-trees', {}, signal)
    expect(await readFile(join(store, 'test_trees', 'tools', 'grow.py'), 'utf8')).toBe('def grow():\n    return 2\n')
    expect(await readFile(join(store, 'test_trees', STORE_MARKER), 'utf8')).not.toBe(marker)
  })

  it('brings the store folders that an earlier catalog filled up to the catalog, and leaves the others as they are', async () => {
    const { manager, project, store } = await setup(undefined, entriesWithTreeAssets(), { 'test-trees/setup.py': 'def setup(module, assets):\n    pass\n' })
    await manager.install(project, 'test-trees', {}, signal)
    const assets = join(dir!.root, 'assets')
    const assetMarker = await readFile(join(assets, 'test-trees', STORE_MARKER), 'utf8')
    // A later catalog pins another archive of the extension, as a runtime update does, and keeps the asset pack.
    const updated = zip({ 'blender_manifest.toml': 'schema_version = "1.0.0"\nid = "test_trees"\n', '__init__.py': 'def register():\n    return 2\n' })
    const updatedUrl = 'https://example.test/test_trees-2.1.0.zip'
    const entries = entriesWithTreeAssets()
    Object.assign(entries['test-trees'] as Record<string, unknown>, { version: '2.1.0', archive: pin(updatedUrl, updated, '') })
    const later = join(dir!.root, 'later')
    await mkdir(later)
    const catalogDir = await writeCatalog(later, entries)
    await writeFile(join(catalogDir, 'test-trees', 'setup.py'), 'def setup(module, assets):\n    pass\n')
    const downloads = fakeDownloads({ [updatedUrl]: updated, [URLS.treeAssets]: TREE_ASSETS_ARCHIVE })
    const off = new Set<string>(['test-trees'])
    const options = {
      catalog: await loadCatalog(catalogDir),
      downloads: { cacheDir: join(dir!.root, 'archives'), fetch: downloads.fetch },
      blenderStore: store,
      assetsDir: assets,
      importProject: () => Promise.resolve({ issues: [] }),
      now: () => new Date(),
      changed: () => {},
      allowed: (id: string) => !off.has(id),
    }
    const refreshing = new GameAddonManager(options)
    // An add-on that the user turned off keeps what the store holds.
    expect(await refreshing.refreshStore(signal)).toEqual([])
    expect(downloads.requests).toEqual([])
    off.clear()
    expect(await refreshing.refreshStore(signal)).toEqual([])
    expect(await readFile(join(store, 'test_trees', '__init__.py'), 'utf8')).toBe('def register():\n    return 2\n')
    expect(JSON.parse(await readFile(join(store, 'test_trees', STORE_MARKER), 'utf8'))).toEqual({ id: 'test-trees', version: '2.1.0', sha256: pin(updatedUrl, updated, '').sha256 })
    // The asset pack was current, so only the extension's archive was downloaded; a second refresh finds nothing to do.
    expect(await readFile(join(assets, 'test-trees', STORE_MARKER), 'utf8')).toBe(assetMarker)
    expect(downloads.requests).toEqual([updatedUrl])
    expect(await refreshing.refreshStore(signal)).toEqual([])
    expect(downloads.requests).toEqual([updatedUrl])
    // A folder that no installation filled stays absent, also beside one that does not hold the catalog's content.
    await rm(join(assets, 'test-trees'), { recursive: true })
    await writeFile(join(store, 'test_trees', STORE_MARKER), `${JSON.stringify({ id: 'test-trees', version: '2.0.0', sha256: 'older' })}\n`)
    expect(await refreshing.refreshStore(signal)).toEqual([])
    expect(downloads.requests).toEqual([updatedUrl, updatedUrl])
    await expect(readdir(join(assets, 'test-trees'))).rejects.toMatchObject({ code: 'ENOENT' })
    const empty = new GameAddonManager({ ...options, blenderStore: join(dir!.root, 'empty-store'), assetsDir: join(dir!.root, 'empty-assets') })
    expect(await empty.refreshStore(signal)).toEqual([])
    expect(downloads.requests).toEqual([updatedUrl, updatedUrl])
    await expect(readdir(join(dir!.root, 'empty-store'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports an add-on whose store folder could not follow the catalog, keeps the folder, and goes on with the others', async () => {
    const entries = entriesWithTreeAssets()
    const { manager, project, store } = await setup(undefined, entries, { 'test-trees/setup.py': 'def setup(module, assets):\n    pass\n' })
    await manager.install(project, 'test-trees', {}, signal)
    const before = await tree(store)
    // The later catalog's archive cannot be downloaded, such as without a connection.
    Object.assign(entries['test-trees'] as Record<string, unknown>, { version: '2.1.0', archive: pin('https://example.test/gone.zip', zip({ '__init__.py': '' }), '') })
    const later = join(dir!.root, 'later')
    await mkdir(later)
    const catalogDir = await writeCatalog(later, entries)
    await writeFile(join(catalogDir, 'test-trees', 'setup.py'), 'def setup(module, assets):\n    pass\n')
    const refreshing = new GameAddonManager({
      catalog: await loadCatalog(catalogDir),
      downloads: { cacheDir: join(dir!.root, 'archives'), fetch: fakeDownloads({}).fetch },
      blenderStore: store,
      assetsDir: join(dir!.root, 'assets'),
      importProject: () => Promise.resolve({ issues: [] }),
      now: () => new Date(),
      changed: () => {},
      allowed: () => true,
    })
    const failures = await refreshing.refreshStore(signal)
    expect(failures.map(failure => failure.addon.id)).toEqual(['test-trees'])
    expect(failures[0]!.error).toBeInstanceOf(Error)
    expect(await tree(store)).toEqual(before)
    // A cancelled refresh rejects with the reason.
    const controller = new AbortController()
    controller.abort(new Error('stopped'))
    await expect(refreshing.refreshStore(controller.signal)).rejects.toThrow('stopped')
  })

  it('records a core add-on without a download', async () => {
    const { manager, project, downloads } = await setup()
    const result = await manager.install(project, 'test-rig', {}, signal)
    expect(result.addon).toEqual({ id: 'test-rig', title: 'Test Rig', host: 'blender', version: '5.2.3', license: 'GPL-2.0-or-later', paths: [], installedAt: '2026-11-11T12:00:00.000Z' })
    expect(downloads.requests).toEqual([])
    expect(await manager.guided(project)).toEqual(['test-rig'])
  })
})

describe('GameAddonManager.search', () => {
  it('shows each add-on\'s presence in a project', async () => {
    const { manager, project } = await setup()
    await manager.install(project, 'test-rig', {}, signal)
    const views = await manager.search({ text: 'rig' }, project)
    expect(views.map(view => [view.id, view.presence])).toEqual([['test-rig', { state: 'installed', version: '5.2.3' }]])
    expect((await manager.search({ host: 'godot' }, undefined)).map(view => [view.id, view.presence, view.bytes !== undefined])).toEqual([
      ['other-camera', undefined, true], ['test-camera', undefined, true],
    ])
  })
})

describe('GameAddonManager with add-ons that the user turned off', () => {
  const refusal = (title: string, id: string): string => `The user turned ${title} (${id}) off in WASD Engine's Add-ons dialog, so agents cannot use it. Do the work without it, or ask the user to turn it on there.`

  it('leaves them out of searches and guides, refuses to install them, and still removes them', async () => {
    const { manager, project, downloads, off } = await setup()
    await manager.install(project, 'test-rig', {}, signal)
    off.add('test-camera')
    off.add('test-rig')
    expect(manager.allowed('test-camera')).toBe(false)
    expect(manager.allowedEntries().map(addon => addon.id)).toEqual(['other-camera', 'test-trees'])
    expect((await manager.search({}, project)).map(view => [view.id, view.allowed])).toEqual([['other-camera', true], ['test-trees', true]])
    expect((await manager.views(project)).map(view => [view.id, view.allowed, view.presence?.state])).toEqual([
      ['other-camera', true, 'absent'], ['test-camera', false, 'absent'], ['test-rig', false, 'installed'], ['test-trees', true, 'absent'],
    ])
    expect((await manager.views(undefined)).map(view => view.presence)).toEqual([undefined, undefined, undefined, undefined])
    expect(await manager.guided(project)).toEqual([])
    expect(() => manager.usableEntry('test-camera')).toThrow(refusal('Test Camera', 'test-camera'))
    await expect(manager.install(project, 'test-camera', {}, signal)).rejects.toThrow(refusal('Test Camera', 'test-camera'))
    expect(downloads.requests).toEqual([])
    expect((await manager.remove(project, 'test-rig', signal)).id).toBe('test-rig')
    expect((await manager.presence(project)).get('test-rig')).toEqual({ state: 'absent' })
    off.delete('test-camera')
    expect((await manager.install(project, 'test-camera', {}, signal)).addon.id).toBe('test-camera')
  })

  it('marks a Blender add-on that the user turned off in the store index, with the refusal that workers raise', async () => {
    const { manager, store, off } = await setup()
    const rig = async (): Promise<unknown> => (JSON.parse(await readFile(join(store, STORE_INDEX), 'utf8')) as { addons: Record<string, unknown> }).addons['test-rig']
    off.add('test-rig')
    await manager.writeStoreIndex(signal)
    expect(await rig()).toEqual({ module: 'rigify', kind: 'core', version: '5.2.3', allowed: false, message: refusal('Test Rig', 'test-rig') })
    off.delete('test-rig')
    await manager.writeStoreIndex(signal)
    expect(await rig()).toEqual({ module: 'rigify', kind: 'core', version: '5.2.3' })
  })
})
