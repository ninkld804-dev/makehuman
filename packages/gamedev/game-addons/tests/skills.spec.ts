/** The add-on guides as skills: listed only for projects that have the add-on, and refreshed when that changes. */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { SkillCandidate, SkillProviderObservation } from '@deepseek-ai/dsh-skill'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadCatalog } from '../src/catalog.ts'
import { GameAddonManager } from '../src/manager.ts'
import { lockRecord } from '../src/record.ts'
import { ADDON_SKILL_RANK, gameAddonSkillProvider, SKILL_PROVIDER_NAME } from '../src/skills.ts'
import { fakeDownloads, scratch, writeCatalog, writeProject, type Scratch } from './fixtures.ts'

let dir: Scratch | undefined
const controllers: AbortController[] = []

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.abort()
  await dir?.cleanup()
  dir = undefined
})

const signal = new AbortController().signal

/** The candidates of a provider's answer, whether it is the plain array or an observation. */
function candidatesOf(listed: readonly SkillCandidate[] | SkillProviderObservation): readonly SkillCandidate[] {
  return 'candidates' in listed ? listed.candidates : listed
}

async function setup() {
  dir = await scratch('skills')
  const catalog = await loadCatalog(await writeCatalog(dir.root))
  const project = await writeProject(join(dir.root, 'game'))
  const off = new Set<string>()
  const manager = new GameAddonManager({
    catalog,
    downloads: { cacheDir: join(dir.root, 'archives'), fetch: fakeDownloads().fetch },
    blenderStore: join(dir.root, 'store'),
    assetsDir: join(dir.root, 'assets'),
    importProject: () => Promise.resolve({ issues: [] }),
    now: () => new Date('2026-11-11T12:00:00Z'),
    changed: () => {},
    allowed: id => !off.has(id),
  })
  const controller = new AbortController()
  controllers.push(controller)
  const invalidate = vi.fn()
  const root = dir.root
  const findProject = (cwd: string) => Promise.resolve(relative(project, cwd).startsWith('..') && cwd !== root ? undefined : project)
  const { provider } = gameAddonSkillProvider(manager, findProject, { signal: controller.signal, invalidate })
  return { manager, project, provider, invalidate, controller, off }
}

describe('gameAddonSkillProvider', () => {
  it('lists no guide for a project without add-ons, and each installed or found add-on\'s guide after that', async () => {
    const { manager, project, provider } = await setup()
    expect(provider.name).toBe(SKILL_PROVIDER_NAME)
    expect(await provider.list({ cwd: project })).toEqual([])
    expect(await provider.list({})).toEqual([])
    expect(await provider.list({ cwd: '/elsewhere' })).toEqual([])
    await manager.install(project, 'test-camera', {}, signal)
    await mkdir(join(project, 'addons', 'other_camera'), { recursive: true })
    await writeFile(join(project, 'addons', 'other_camera', 'plugin.cfg'), '[plugin]\nversion="0.0.9"\n')
    const listed = await provider.list({ cwd: join(project, 'scenes') })
    expect(candidatesOf(listed).map(skill => [skill.name, skill.description, skill.rank, skill.source])).toEqual([
      ['other-camera', 'This project has a copy of Other Camera 0.0.9 without a WASD Engine record; this guide is for 0.1. game_addons action api, id other-camera, lists what the copy declares; action install, id other-camera, replace true, puts 0.1 in its place and keeps the old folder, with any changes made in it, in .wasdengine/backups/other-camera/. other-camera is installed in this project. Load before using it.', ADDON_SKILL_RANK, 'game-addon'],
      ['test-camera', 'test-camera is installed in this project. Load before using it.', ADDON_SKILL_RANK, 'game-addon'],
    ])
    const camera = candidatesOf(listed).find(skill => skill.name === 'test-camera')!
    expect(camera.resourceBase).toEqual({ kind: 'directory', path: manager.catalog.folder('test-camera') })
    expect(camera.invocation).toEqual({ modelInvocable: true, userInvocable: true })
    const loaded = await provider.get(camera, { cwd: project })
    expect(loaded).toMatchObject({ name: 'test-camera', provider: SKILL_PROVIDER_NAME, content: '\n# test-camera\n\nUse it like this.\n' })
  })

  it('starts the description of a Godot add-on\'s guide with the version of a recorded copy that is another, or of a copy without a record whose version nothing names', async () => {
    const { manager, project, provider } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    // As WASD Engine recorded the add-ons that an earlier catalog installed.
    await lockRecord(project, async (record) => {
      await record.write([
        ...record.entries.map(entry => ({ ...entry, version: '1.1.0' })),
        { id: 'test-trees', title: 'Test Trees', host: 'blender', version: '1.0.0', license: 'MIT', paths: [], installedAt: 'now' },
      ])
    }, signal)
    await mkdir(join(project, 'addons', 'other_camera'), { recursive: true })
    const listed = candidatesOf(await provider.list({ cwd: project }))
    expect(listed.map(skill => [skill.name, skill.description])).toEqual([
      ['other-camera', 'This project has a copy of Other Camera of unknown version without a WASD Engine record; this guide is for 0.1. game_addons action api, id other-camera, lists what the copy declares; action install, id other-camera, replace true, puts 0.1 in its place and keeps the old folder, with any changes made in it, in .wasdengine/backups/other-camera/. other-camera is installed in this project. Load before using it.'],
      ['test-camera', 'This project has Test Camera 1.1.0; this guide is for 1.2.0. game_addons action api, id test-camera, lists what the project\'s copy declares; action install, id test-camera, replaces 1.1.0 with 1.2.0 and keeps the old folder, with any changes made in it, in .wasdengine/backups/test-camera/. test-camera is installed in this project. Load before using it.'],
      // A Blender add-on keeps no copy in the project.
      ['test-trees', 'test-trees is installed in this project. Load before using it.'],
    ])
    expect(await provider.get(listed[1]!, { cwd: project })).toMatchObject({ description: listed[1]!.description, content: '\n# test-camera\n\nUse it like this.\n' })
    // The camera's update needs the other camera, which does the same job, out of the project.
    await rm(join(project, 'addons', 'other_camera'), { recursive: true })
    await manager.install(project, 'test-camera', {}, signal)
    expect(candidatesOf(await provider.list({ cwd: project })).find(skill => skill.name === 'test-camera')?.description).toBe('test-camera is installed in this project. Load before using it.')
  })

  it('lists no guide of an add-on that the user turned off, and serves none listed before', async () => {
    const { manager, project, provider, off } = await setup()
    await manager.install(project, 'test-camera', {}, signal)
    const [listed] = candidatesOf(await provider.list({ cwd: project }))
    expect(listed?.name).toBe('test-camera')
    off.add('test-camera')
    expect(candidatesOf(await provider.list({ cwd: project }))).toEqual([])
    expect(await provider.get(listed!, { cwd: project })).toBeUndefined()
    off.delete('test-camera')
    expect(candidatesOf(await provider.list({ cwd: project })).map(skill => skill.name)).toEqual(['test-camera'])
  })

  it('asks for a refresh when the project\'s record or addons folder changes outside the tools', async () => {
    const { project, provider, invalidate } = await setup()
    await provider.list({ cwd: project })
    expect(invalidate).not.toHaveBeenCalled()
    await lockRecord(project, async (record) => {
      await record.write([{ id: 'test-rig', title: 'Test Rig', host: 'blender', version: '5.2.3', license: 'GPL-2.0-or-later', paths: [], installedAt: 'now' }])
    }, signal)
    await vi.waitFor(() => { expect(invalidate).toHaveBeenCalled() }, { timeout: 5000 })
    invalidate.mockClear()
    await mkdir(join(project, 'addons', 'test_camera'), { recursive: true })
    await vi.waitFor(() => { expect(invalidate).toHaveBeenCalled() }, { timeout: 5000 })
    const relisted = await provider.list({ cwd: project })
    expect(candidatesOf(relisted).map(skill => skill.name)).toEqual(['test-camera', 'test-rig'])
  })
})
