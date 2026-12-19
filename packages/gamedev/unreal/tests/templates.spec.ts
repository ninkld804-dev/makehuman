import { glob, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UnrealEngine } from '../src/engine.ts'
import { createProject, type NewProject } from '../src/templates.ts'
import { writeTemplates } from './fake-templates.ts'
import { fakePlatform } from './fake-unreal.ts'
import { going, scratch, writeFiles } from './scratch.ts'

interface Creating {
  readonly engine: UnrealEngine
  readonly folder: string
  readonly create: (project: Partial<NewProject>, signal?: AbortSignal) => Promise<string>
}

async function setUp(): Promise<Creating> {
  const root = await scratch()
  const engine = { platform: fakePlatform('mac', root), root: join(root, 'UE_5.9'), version: '5.9.1', build: '1' }
  await writeTemplates(engine.root)
  const folder = join(root, 'work', 'race')
  return {
    engine,
    folder,
    create: (project, signal = going) => createProject(engine, { name: 'Race', template: 'third_person', variant: undefined, cpp: false, folder, ...project }, signal),
  }
}

/** Every file below a folder, hidden ones too. */
async function filesOf(folder: string): Promise<string[]> {
  const files: string[] = []
  for await (const entry of glob('**/{*,.*}', { cwd: folder, withFileTypes: true })) if (entry.isFile()) files.push(relative(folder, join(entry.parentPath, entry.name)))
  return files.sort()
}

describe('createProject', () => {
  it('makes no C++ project with WASD Engine\'s own build, which has no compilers', async () => {
    const { engine, folder } = await setUp()
    const own = { ...engine, own: { release: '5.9.1-wasd.1', plugins: new Set<string>(), runtimePlugins: new Set<string>(), gamePlugins: new Set<string>(), shaderPlugins: [], developerDirs: { Libraries: '', Source: '' } } }
    await expect(createProject(own, { name: 'Race', template: 'vehicle', variant: undefined, cpp: true, folder }, going)).rejects.toMatchObject({
      code: 'UNREAL_ARGUMENT',
      message: 'WASD Engine\'s own build of Unreal Engine comes without compilers, so its games are made with Blueprints alone: leave cpp out. '
        + 'For C++, the user installs Unreal Engine 5.9 from Epic Games and Xcode.',
    })
  })

  it('makes a Blueprint project with the shared content and the settings of a new project', async () => {
    const { folder, create } = await setUp()
    expect(await create({})).toBe(join(folder, 'Race.uproject'))
    expect(await filesOf(folder)).toEqual([
      '.gitignore', 'Config/DefaultEngine.ini', 'Config/DefaultGame.ini', 'Content/Characters/Mannequins/Mesh.uasset', 'Content/LevelPrototyping/Cube.uasset',
      'Content/ThirdPerson/Lvl_ThirdPerson.umap', 'Race.uproject',
    ])
    expect(JSON.parse(await readFile(join(folder, 'Race.uproject'), 'utf8'))).toEqual({ FileVersion: 3, Plugins: [{ Name: 'StateTree', Enabled: true }], EngineAssociation: '5.9' })
    expect(await readFile(join(folder, 'Content/ThirdPerson/Lvl_ThirdPerson.umap'), 'utf8')).toBe('map of TP_ThirdPersonBP')
    const engineIni = await readFile(join(folder, 'Config/DefaultEngine.ini'), 'utf8')
    expect(engineIni).toContain('GameDefaultMap=/Game/ThirdPerson/Lvl_ThirdPerson.Lvl_ThirdPerson')
    // Unreal keeps some of a template's values and replaces others.
    expect(engineIni).toContain('\nr.RayTracing=False')
    expect(engineIni).toContain('\nr.ReflectionMethod=1')
    expect(engineIni).toContain('[/Script/HardwareTargeting.HardwareTargetingSettings]\nDefaultGraphicsPerformance=Maximum\nTargetedHardwareClass=Desktop')
    expect(engineIni).toContain('+ActiveGameNameRedirects=(OldGameName="TP_ThirdPersonBP",NewGameName="/Script/Race")')
    expect(engineIni).not.toContain('ActiveClassRedirects')
    const gameIni = await readFile(join(folder, 'Config/DefaultGame.ini'), 'utf8')
    expect(gameIni).toMatch(/^ProjectID=[0-9A-F]{32}$/mu)
    expect(gameIni).toContain('ProjectName=Race')
    expect(gameIni).not.toContain('CommonButtonAcceptKeyHandling')
  })

  it('adds the content of a variant, with the actors that Unreal keeps in files of their own', async () => {
    const { folder, create } = await setUp()
    await create({ variant: 'Combat' })
    expect(await filesOf(join(folder, 'Content'))).toEqual(expect.arrayContaining([
      'Variant_Combat/Lvl_Combat.umap', '__ExternalActors__/Variant_Combat/Lvl_Combat/A.uasset', '__ExternalObjects__/Variant_Combat/Lvl_Combat/O.uasset',
    ]))
    const engineIni = await readFile(join(folder, 'Config/DefaultEngine.ini'), 'utf8')
    expect(engineIni.match(/^(?:GameDefaultMap|EditorStartupMap)=.*$/gmu)).toEqual([
      'EditorStartupMap=/Game/Variant_Combat/Lvl_Combat.Lvl_Combat', 'GameDefaultMap=/Game/Variant_Combat/Lvl_Combat.Lvl_Combat',
    ])
  })

  it('opens the template\'s own map with a variant that has several or none', async () => {
    const { folder, create } = await setUp()
    for (const variant of ['All', 'Platforming']) {
      await create({ variant, folder: join(folder, variant) })
      expect(await readFile(join(folder, variant, 'Config/DefaultEngine.ini'), 'utf8')).toContain('GameDefaultMap=/Game/ThirdPerson/Lvl_ThirdPerson.Lvl_ThirdPerson')
    }
  })

  it('makes a C++ project under its own name, and keeps the template\'s assets pointing at its classes', async () => {
    const { folder, create } = await setUp()
    await create({ cpp: true })
    expect(await filesOf(join(folder, 'Source'))).toEqual(['Race.Target.cs', 'Race/Other.h', 'Race/Race.h', 'Race/RaceCharacter.h', 'RaceEditor.Target.cs'])
    expect(await readFile(join(folder, 'Source/Race/RaceCharacter.h'), 'utf8')).toBe('#include "RaceCharacter.generated.h"\nclass RACE_API ARaceCharacter; // race')
    expect(JSON.parse(await readFile(join(folder, 'Race.uproject'), 'utf8'))).toMatchObject({ Modules: [{ Name: 'Race', Type: 'Runtime' }] })
    const engineIni = await readFile(join(folder, 'Config/DefaultEngine.ini'), 'utf8')
    expect(engineIni.match(/ActiveClassRedirects=.*/gu)).toEqual(['ActiveClassRedirects=(OldClassName="TP_ThirdPersonCharacter",NewClassName="RaceCharacter")'])
  })

  it('makes a blank project, without the empty list of modules that makes Unreal\'s packaging look for C++ code', async () => {
    const { folder, create } = await setUp()
    await create({ template: 'blank' })
    expect(await filesOf(folder)).toEqual(['.gitignore', 'Config/DefaultEngine.ini', 'Config/DefaultGame.ini', 'Race.uproject'])
    expect(JSON.parse(await readFile(join(folder, 'Race.uproject'), 'utf8'))).toEqual({ FileVersion: 3, EngineAssociation: '5.9' })
    expect(await readFile(join(folder, 'Config/DefaultGame.ini'), 'utf8')).toContain('CommonButtonAcceptKeyHandling=TriggerClick')
    expect(await readFile(join(folder, 'Config/DefaultEngine.ini'), 'utf8')).toContain('FontDPI=72')
  })

  it('keeps the folders that Unreal generates out of the project\'s versions, after the rules that the folder already has', async () => {
    const ignored = async (rules?: string): Promise<string> => {
      const { folder, create } = await setUp()
      if (rules !== undefined) await writeFiles(folder, { '.gitignore': rules })
      await create({})
      return readFile(join(folder, '.gitignore'), 'utf8')
    }
    expect(await ignored()).toBe('Binaries/\nDerivedDataCache/\nIntermediate/\nSaved/\n')
    expect(await ignored('mine\n')).toBe('mine\nBinaries/\nDerivedDataCache/\nIntermediate/\nSaved/\n')
    expect(await ignored('/Saved/\r\nBinaries')).toBe('/Saved/\r\nBinaries\nDerivedDataCache/\nIntermediate/\n')
    const whole = 'Intermediate/\nSaved\nBinaries/\nDerivedDataCache/'
    expect(await ignored(whole)).toBe(whole)
  })

  it('keeps what a folder holds, and refuses one that holds a project', async () => {
    const { folder, create } = await setUp()
    await writeFiles(folder, { 'notes.md': 'my notes' })
    await create({})
    expect(await readFile(join(folder, 'notes.md'), 'utf8')).toBe('my notes')
    await expect(create({ name: 'Other' })).rejects.toMatchObject({ code: 'UNREAL_PROJECT', message: expect.stringContaining('already holds') as string })
    const other = join(folder, '..', 'other')
    await writeFiles(other, { 'Other.uproject': '{}' })
    await expect(create({ folder: other })).rejects.toMatchObject({ code: 'UNREAL_PROJECT', message: expect.stringContaining('already holds Other.uproject') as string })
  })

  it('refuses names that Unreal does, and variants that the template lacks', async () => {
    const { create } = await setUp()
    for (const name of ['', '1Race', 'My Race', 'A'.repeat(21), 'Windows', 'ios']) await expect(create({ name })).rejects.toMatchObject({ code: 'UNREAL_ARGUMENT' })
    await expect(create({ variant: 'Racing' })).rejects.toThrow('The third_person template has the variants Combat, Platforming, All, not "Racing".')
    await expect(create({ template: 'blank', variant: 'Combat' })).rejects.toThrow('The blank template has no variants, not "Combat".')
    await expect(create({ cpp: true, variant: 'Combat' })).rejects.toThrow('leave variant out with cpp')
  })

  it('says how to get templates that are not installed, and leaves nothing behind', async () => {
    const { folder, create } = await setUp()
    await expect(create({ template: 'vehicle' })).rejects.toMatchObject({ code: 'UNREAL_UNAVAILABLE', message: expect.stringContaining('Templates and Feature Packs') as string })
    expect(await filesOf(folder)).toEqual([])
    await expect(create({}, AbortSignal.abort(new Error('cancelled')))).rejects.toThrow('cancelled')
    expect(await filesOf(folder)).toEqual([])
  })
})
