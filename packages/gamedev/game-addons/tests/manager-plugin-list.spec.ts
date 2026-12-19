/**
 * Installations into a project whose `[editor_plugins] enabled` list another tool wrote in a form other than the
 * editor's: the add-on's plugin joins the plugins the list enables, and a list that cannot be read stops the
 * installation, which leaves the project as it was.
 */
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadCatalog } from '../src/catalog.ts'
import { GameAddonManager } from '../src/manager.ts'
import { ProjectFile } from '../src/project-file.ts'
import { readRecord } from '../src/record.ts'
import { fakeDownloads, PROJECT_GODOT, scratch, writeCatalog, writeProject, type Scratch } from './fixtures.ts'

let dir: Scratch | undefined

afterEach(async () => {
  await dir?.cleanup()
  dir = undefined
})

const signal = new AbortController().signal

/**
 * A manager of the test catalog and a project whose `project.godot` sets `[editor_plugins] enabled` to `list`.
 * @param list - the value text.
 */
async function setup(list: string): Promise<{ readonly manager: GameAddonManager; readonly project: string; readonly text: string }> {
  dir = await scratch('plugin-list')
  const manager = new GameAddonManager({
    catalog: await loadCatalog(await writeCatalog(dir.root)),
    downloads: { cacheDir: join(dir.root, 'archives'), fetch: fakeDownloads().fetch },
    blenderStore: join(dir.root, 'store'),
    assetsDir: join(dir.root, 'assets'),
    importProject: () => Promise.resolve({ issues: [] }),
    now: () => new Date('2026-11-11T12:00:00Z'),
    changed: () => {},
    allowed: () => true,
  })
  const text = `${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=${list}\n`
  const project = await writeProject(join(dir.root, 'game'))
  await writeFile(join(project, 'project.godot'), text)
  return { manager, project, text }
}

describe('GameAddonManager.install beside a plugin list in another form', () => {
  it('keeps the plugins of an Array that the project enables', async () => {
    const { manager, project } = await setup('["res://addons/mine/plugin.cfg"]')
    await manager.install(project, 'test-camera', {}, signal)
    const godot = new ProjectFile(await readFile(join(project, 'project.godot'), 'utf8'))
    expect(godot.editorPlugins()).toEqual(['res://addons/mine/plugin.cfg', 'res://addons/test_camera/plugin.cfg'])
  })

  it('refuses a list that it cannot read and leaves the project as it was', async () => {
    const { manager, project, text } = await setup('PackedStringArray("res://addons/mine/plugin.cfg" "res://addons/theirs/plugin.cfg")')
    const installing = manager.install(project, 'test-camera', {}, signal)
    await expect(installing).rejects.toMatchObject({ name: 'GameAddonError', code: 'GAME_ADDON_CONFLICT' })
    await expect(installing).rejects.toThrow(/^\[editor_plugins\] enabled in project\.godot is not a list/u)
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(text)
    await expect(lstat(join(project, 'addons', 'test_camera'))).rejects.toThrow(/ENOENT/u)
    expect(await readRecord(project)).toEqual([])
  })
})
