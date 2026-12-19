import { mkdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { changedFiles, checkMap, findProjectFile, projectLogCategories, readProject, resolveProject, startFilesChanged } from '../src/project.ts'
import { going, scratch, writeFiles } from './scratch.ts'

const MAPS = '[/Script/Engine.Engine]\nGameDefaultMap=/Wrong/Section\n\n[/Script/EngineSettings.GameMapsSettings]\nEditorStartupMap=/Game/Maps/Edit.Edit\nGameDefaultMap=/Game/Maps/Level1.Level1\n'

describe('finding a project', () => {
  it('finds the nearest project file, up to three folders down, and skips generated folders', async () => {
    const folder = await scratch()
    expect(await findProjectFile(folder, going)).toBeUndefined()
    await writeFiles(folder, { 'a/b/c/d/Deep.uproject': '{}', 'Saved/Copy.uproject': '{}', '.hidden/Hidden.uproject': '{}' })
    expect(await findProjectFile(folder, going)).toBeUndefined()
    await writeFiles(folder, { 'z/y/x/Third.uproject': '{}' })
    expect(await findProjectFile(folder, going)).toBe(join(folder, 'z/y/x/Third.uproject'))
    await writeFiles(folder, { 'games/Near.uproject': '{}' })
    expect(await findProjectFile(folder, going)).toBe(join(folder, 'games/Near.uproject'))
  })

  it('stops when the call is cancelled', async () => {
    await expect(findProjectFile(await scratch(), AbortSignal.abort(new Error('cancelled')))).rejects.toThrow('cancelled')
  })

  it('takes a folder or the project file itself, relative to the working directory', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'game/Race.uproject': '{}', 'game/Config/DefaultEngine.ini': MAPS, 'game/Source/RaceEditor.Target.cs': '', 'game/Source/Race.Target.cs': '' })
    const race = { dir: join(folder, 'game'), file: join(folder, 'game/Race.uproject'), name: 'Race', map: '/Game/Maps/Level1', editorTarget: 'RaceEditor' }
    expect(await resolveProject(folder, undefined, going)).toEqual(race)
    expect(await resolveProject(folder, 'game', going)).toEqual(race)
    expect(await resolveProject(folder, 'game/Race.uproject', going)).toEqual(race)
    expect(await resolveProject('/', join(folder, 'game'), going)).toEqual(race)
    await expect(resolveProject(folder, 'game/Other.uproject', going)).rejects.toMatchObject({ code: 'UNREAL_PROJECT', message: expect.stringContaining('unreal_project') as string })
  })

  it('reads a project without settings, without a map, and without code', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'Plain.uproject': '{}' })
    const plain = { dir: folder, file: join(folder, 'Plain.uproject'), name: 'Plain' }
    expect(await readProject(plain.file)).toEqual(plain)
    await writeFiles(folder, { 'Config/DefaultEngine.ini': '[/Script/EngineSettings.GameMapsSettings]\nOther=1\n' })
    expect(await readProject(plain.file)).toEqual(plain)
  })

  it('reports settings that are no file', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'Plain.uproject': '{}' })
    await mkdir(join(folder, 'Config/DefaultEngine.ini'), { recursive: true })
    await expect(readProject(join(folder, 'Plain.uproject'))).rejects.toMatchObject({ code: 'EISDIR' })
  })
})

describe('log categories', () => {
  it('finds the ones that the project\'s own code declares', async () => {
    const folder = await scratch()
    await writeFiles(folder, {
      'Code.uproject': '{}',
      'Source/Code/Code.h': 'DECLARE_LOG_CATEGORY_EXTERN(LogCode, Log, All);\n  DECLARE_LOG_CATEGORY_CLASS( LogInner, Log, All);',
      'Source/Code/Code.cpp': 'DEFINE_LOG_CATEGORY(LogCode);\nDEFINE_LOG_CATEGORY_STATIC(LogLocal, Log, All);',
      'Source/Code/Huge.cpp': `DEFINE_LOG_CATEGORY_STATIC(LogHuge, Log, All);${' '.repeat(1024 * 1024)}`,
      'Source/Code/notes.txt': 'DEFINE_LOG_CATEGORY_STATIC(LogNotes, Log, All);',
      'Plugins/Other/Source/Other.cpp': 'DEFINE_LOG_CATEGORY_STATIC(LogOther, Log, All);',
    })
    const project = await readProject(join(folder, 'Code.uproject'))
    expect(await projectLogCategories(project, going)).toEqual([])
    await writeFiles(folder, { 'Source/CodeEditor.Target.cs': '' })
    expect(await projectLogCategories(await readProject(project.file), going)).toEqual(['LogLocal', 'LogCode', 'LogInner'])
  })
})

describe('changed files', () => {
  const BEFORE = new Date('2026-12-01T00:00:00Z')
  const SINCE = new Date('2026-12-02T00:00:00Z').getTime()
  const AFTER = new Date('2026-12-03T00:00:00Z')

  interface OldProject {
    readonly folder: string
    /** Change a file. */
    readonly touch: (path: string) => Promise<void>
    /** Give a file or folder its old date again. */
    readonly age: (path: string) => Promise<void>
  }

  /** A project whose files are all old. */
  async function oldProject(): Promise<OldProject> {
    const folder = await scratch()
    const files = {
      'Game.uproject': '{}', 'Config/DefaultEngine.ini': '', 'Content/Maps/Level.umap': '', 'Source/Game/Game.cpp': '',
      'Plugins/Tool/Tool.uplugin': '{}', 'Plugins/Tool/Config/Tool.ini': '', 'Plugins/Tool/Source/Tool.cpp': '', 'Plugins/Tool/Content/Tool.uasset': '',
      'Saved/Logs/Game.log': '', 'Intermediate/Build.txt': '', '.vscode/settings.json': '', 'Content/.DS_Store': '',
    }
    await writeFiles(folder, files)
    const set = (time: Date) => (path: string): Promise<void> => utimes(join(folder, path), time, time)
    for (const path of Object.keys(files)) await set(BEFORE)(path)
    return { folder, touch: set(AFTER), age: set(BEFORE) }
  }

  it('lists the game\'s own files that changed, in name order', async () => {
    const { folder, touch } = await oldProject()
    const project = await readProject(join(folder, 'Game.uproject'))
    expect(await changedFiles(project, SINCE, going)).toEqual([])
    for (const path of ['Source/Game/Game.cpp', 'Content/Maps/Level.umap', 'Saved/Logs/Game.log', 'Intermediate/Build.txt', '.vscode/settings.json', 'Content/.DS_Store']) await touch(path)
    expect(await changedFiles(project, SINCE, going)).toEqual(['Content/Maps/Level.umap', 'Source/Game/Game.cpp'])
    await expect(changedFiles(project, SINCE, AbortSignal.abort(new Error('cancelled')))).rejects.toThrow('cancelled')
  })

  it('knows which changes Unreal reads only as it starts', async () => {
    const { folder, touch, age } = await oldProject()
    const project = await readProject(join(folder, 'Game.uproject'))
    for (const path of ['Content/Maps/Level.umap', 'Plugins/Tool/Content/Tool.uasset']) await touch(path)
    expect(await startFilesChanged(project, SINCE, going)).toBe(false)
    for (const path of ['Game.uproject', 'Config/DefaultEngine.ini', 'Source/Game/Game.cpp', 'Plugins/Tool/Tool.uplugin', 'Plugins/Tool/Config/Tool.ini', 'Plugins/Tool/Source/Tool.cpp']) {
      await touch(path)
      expect([path, await startFilesChanged(project, SINCE, going)]).toEqual([path, true])
      await age(path)
    }
  })

  it('does not count a file that went away, and reports one that cannot be read', async () => {
    const { folder } = await oldProject()
    const project = await readProject(join(folder, 'Game.uproject'))
    expect(await startFilesChanged({ ...project, file: join(folder, 'Gone.uproject') }, SINCE, going)).toBe(false)
    await expect(startFilesChanged({ ...project, file: `/${'x'.repeat(5000)}` }, SINCE, going)).rejects.toMatchObject({ code: 'ENAMETOOLONG' })
  })
})

describe('checkMap', () => {
  it('takes package names alone', () => {
    expect(checkMap('/Game/Maps/Level1')).toBe('/Game/Maps/Level1')
    expect(checkMap('/Engine/Maps/Templates/OpenWorld')).toBe('/Engine/Maps/Templates/OpenWorld')
    for (const map of ['Level1', '/Game', '/Game/Maps/Level1.umap', '/Game/Maps/Level1?game=X', '-game', '/Game/A B', '']) {
      expect(() => checkMap(map)).toThrow(expect.objectContaining({ code: 'UNREAL_ARGUMENT' }))
    }
  })
})
