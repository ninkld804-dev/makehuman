/**
 * WASD Engine's own build of Unreal Engine refuses a project that needs compilers or a plugin that the build lacks,
 * before Unreal waits for it forever, and a packaged game that needs code that the game program lacks.
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { OwnBuild, UnrealEngine } from '../src/engine.ts'
import { checkOwnBuildProject } from '../src/own-project.ts'
import { readProject } from '../src/project.ts'
import { fakePlatform } from './fake-unreal.ts'
import { scratch, writeFiles } from './scratch.ts'

const OWN: OwnBuild = {
  release: '5.9.0-wasd.1',
  plugins: new Set(['EnhancedInput', 'Paper2D', 'ModelingToolsEditorMode', 'DataRegistry']),
  runtimePlugins: new Set(['EnhancedInput', 'Paper2D', 'DataRegistry']),
  gamePlugins: new Set(['EnhancedInput', 'DataRegistry']),
  shaderPlugins: [],
  developerDirs: { Libraries: '/build/XcodeStandIn/Libraries.app/Contents/Developer', Source: '/build/XcodeStandIn/Source.app/Contents/Developer' },
}

/** A project of `files`, beside a build of the stand-in engine. */
async function check(files: Readonly<Record<string, string>>, use: 'edit' | 'package' = 'edit'): Promise<void> {
  const folder = await scratch()
  await writeFiles(join(folder, 'game'), files)
  const engine: UnrealEngine = { platform: fakePlatform('mac', folder), root: join(folder, 'build'), version: '5.9.0', build: '61469031', own: OWN }
  await checkOwnBuildProject(engine, OWN, await readProject(join(folder, 'game', 'Race.uproject')), use)
}

const project = (descriptor: object): string => JSON.stringify({ FileVersion: 3, EngineAssociation: '5.9', ...descriptor })

describe('a project with WASD Engine\'s own build', () => {
  it('runs and packages a Blueprint game whose plugins the build has', async () => {
    const files = { 'Race.uproject': project({ Plugins: [{ Name: 'EnhancedInput', Enabled: true }, { Name: 'ModelingToolsEditorMode', Enabled: true, TargetAllowList: ['Editor'] }] }) }
    await check(files)
    await check(files, 'package')
  })

  it.each([
    ['its own modules', { 'Race.uproject': project({ Modules: [{ Name: 'Race', Type: 'Runtime' }] }) }],
    ['an editor target', { 'Race.uproject': project({}), 'Source/RaceEditor.Target.cs': '' }],
    ['a plugin with code', { 'Race.uproject': project({}), 'Plugins/Tools/Tools.uplugin': JSON.stringify({ Modules: [{ Name: 'Tools', Type: 'Runtime' }] }) }],
  ])('refuses C++ code in %s, which the build cannot compile', async (_where, files) => {
    await expect(check(files)).rejects.toThrow('Race has C++ code, which WASD Engine\'s own build of Unreal Engine cannot compile, since it comes without compilers. '
      + 'Make the game with Blueprints alone, or install Unreal Engine 5.9 from Epic Games and Xcode, which WASD Engine then uses instead.')
  })

  it('packages no project with an empty list of modules, which Unreal\'s packaging takes for C++ code', async () => {
    const files = { 'Race.uproject': `\uFEFF${project({ Modules: [] }).replace('}', ',}')}` }
    await check(files)
    await expect(check(files, 'package')).rejects.toThrow('Race.uproject holds an empty "Modules" list, which makes Unreal\'s packaging look for C++ code. Remove that list from it.')
  })

  it('refuses a plugin that the build lacks, unless the project brings it or the editor does not load it', async () => {
    await expect(check({ 'Race.uproject': project({ Plugins: [{ Name: 'Water', Enabled: true }] }) }))
      .rejects.toThrow('Race.uproject turns on the plugin Water, which WASD Engine\'s own build of Unreal Engine does not have. Turn it off in the project\'s plugin list, or install')
    await check({
      'Race.uproject': project({
        Plugins: [
          { Name: 'Water', Enabled: false },
          { Name: 'Bridge', Enabled: true, Optional: true },
          { Name: 'XInput', Enabled: true, PlatformAllowList: ['Win64'] },
          { Name: 'MacOnly', Enabled: true, HasExplicitPlatforms: true },
          { Name: 'NotOnMac', Enabled: true, PlatformDenyList: ['Mac'] },
          { Name: 'GameOnly', Enabled: true, TargetAllowList: ['Game'] },
          { Name: 'NoEditor', Enabled: true, TargetDenyList: ['Editor'] },
          { Name: 'Tools', Enabled: true },
        ],
      }),
      'Plugins/Group/Tools/Tools.uplugin': '{}',
      'Plugins/Content/Skipped/Skipped.uplugin': '{"Modules": [{"Name": "Skipped"}]}',
    })
  })

  it('packages no game with a plugin whose code the game program lacks', async () => {
    const files = { 'Race.uproject': project({ Plugins: [{ Name: 'Paper2D', Enabled: true }] }) }
    await check(files)
    await expect(check(files, 'package')).rejects.toThrow('Race.uproject turns on the plugin Paper2D, whose code is not in the games that WASD Engine\'s own build of Unreal Engine packages. Turn it off to package the game, or install')
  })

  it('refuses a project file that is not Unreal\'s JSON', async () => {
    await expect(check({ 'Race.uproject': '{ broken' })).rejects.toThrow('Race.uproject is not valid JSON.')
    await expect(check({ 'Race.uproject': project({ Plugins: [{ Enabled: true }] }) })).rejects.toThrow('Race.uproject is not a valid Unreal file: ')
  })
})
