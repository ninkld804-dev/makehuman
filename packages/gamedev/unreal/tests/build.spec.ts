import { access, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { compileProject, defaultPackageFolder, packageGame, prepareProject, type BuildHost } from '../src/build.ts'
import type { OwnBuild } from '../src/engine.ts'
import { moveFolder } from '../src/files.ts'
import { readProject, type UnrealProject } from '../src/project.ts'
import { fakeCommands, installFakeUnreal, type FakeSystem, type FakeUnreal, type FakeUnrealConfig } from './fake-unreal.ts'
import { going, scratch, writeFiles } from './scratch.ts'

vi.mock(import('../src/files.ts'), async (original) => {
  const files = await original()
  return { ...files, moveFolder: vi.fn(files.moveFolder) }
})

/** WASD Engine's own build, which has no compilers. */
const OWN: OwnBuild = {
  release: '5.9.0-wasd.1', plugins: new Set(), runtimePlugins: new Set(), gamePlugins: new Set(), shaderPlugins: [],
  developerDirs: { Libraries: '/build/Libraries', Source: '/build/Source' },
}

interface Building extends FakeUnreal {
  readonly host: BuildHost
  readonly project: UnrealProject
}

async function setUp(
  config: FakeUnrealConfig, files: Readonly<Record<string, string>> = {}, system: FakeSystem = 'mac', timeoutMs = 30_000,
): Promise<Building> {
  const folder = await scratch()
  const unreal = await installFakeUnreal(folder, config, system)
  await writeFiles(join(folder, 'work', 'game'), { 'Game.uproject': '{}', ...files })
  return { ...unreal, host: { commands: await fakeCommands(folder), timeoutMs }, project: await readProject(join(folder, 'work', 'game', 'Game.uproject')) }
}

describe('prepareProject', () => {
  it('compiles with an installed engine, and only checks the project with WASD Engine\'s own build', async () => {
    const code = await setUp({}, { 'Source/GameEditor.Target.cs': '' })
    await prepareProject(code.host, code.engine, code.project, going)
    expect(await code.records()).toHaveLength(1)
    await expect(prepareProject(code.host, { ...code.engine, own: OWN }, code.project, going)).rejects.toMatchObject({
      code: 'UNREAL_PROJECT', message: expect.stringContaining('Game has C++ code, which WASD Engine\'s own build of Unreal Engine cannot compile') as string,
    })
    const blueprint = await setUp({})
    await prepareProject(blueprint.host, { ...blueprint.engine, own: OWN }, blueprint.project, going)
    expect(await blueprint.programs()).toEqual([])
  })
})

describe('compileProject', () => {
  const CODE = { 'Source/GameEditor.Target.cs': '' }

  it.each<[FakeSystem, string, string, object]>([
    ['mac', 'Mac', 'mac-arm64', {}],
    ['windows', 'Win64', 'win-x64', { VSLANG: '1033' }],
  ])('compiles the editor\'s modules of a project with C++ code on %s, and does nothing for others', async (system, name, dotnet, env) => {
    const blueprint = await setUp({}, {}, system)
    await compileProject(blueprint.host, blueprint.engine, blueprint.project, going)
    expect(await blueprint.programs()).toEqual([])
    const code = await setUp({}, CODE, system)
    await compileProject(code.host, code.engine, code.project, going)
    expect(await code.records()).toEqual([{
      program: 'UnrealBuildTool.dll',
      args: ['GameEditor', name, 'Development', `-project=${code.project.file}`, '-WaitMutex', '-NoHotReload'],
      env: {
        DOTNET_ROOT: join(code.engine.root, 'Engine', 'Binaries', 'ThirdParty', 'DotNet', '10.0.1', dotnet), DOTNET_ROLL_FORWARD: 'Major', DOTNET_gcServer: '0',
        UBT_EXTRA_ARGS: '-UBADisableRemote -NoHotReloadFromIDE', uebp_LOCAL_ROOT: code.engine.root, ...env,
      },
    }])
  })

  it('says so when the engine lacks the .NET that its tools run on', async () => {
    const { host, engine, project } = await setUp({}, CODE)
    const root = await scratch()
    await expect(compileProject(host, { ...engine, root }, project, going)).rejects.toMatchObject({ code: 'UNREAL_UNAVAILABLE', message: expect.stringContaining(`The Unreal Engine in ${root} lacks the .NET`) as string })
  })

  it('tells what ends a failure that only Windows has', async () => {
    const line = 'LINK : fatal error LNK1104: cannot open file \'C:\\Game\\Binaries\\Win64\\UnrealEditor-Game.dll\''
    const { host, engine, project } = await setUp({ build: { exitCode: 6, stdout: `${line}\n` } }, CODE, 'windows')
    await expect(compileProject(host, engine, project, going)).rejects.toMatchObject({
      code: 'UNREAL_BUILD',
      message: `Compiling the C++ code of Game failed:\n${line}\nA running game or editor of the project holds that file: stop the game with unreal_stop, and close the project in Unreal Editor.`,
    })
  })

  it('reports the compiler\'s errors, and a build that takes too long', async () => {
    const failing = await setUp({ build: { exitCode: 6, stdout: '[1/2] Compile Game.cpp\nGame.cpp:3:1: error: expected \';\'\n' } }, CODE)
    await expect(compileProject(failing.host, failing.engine, failing.project, going)).rejects.toMatchObject({
      code: 'UNREAL_BUILD', message: 'Compiling the C++ code of Game failed:\nGame.cpp:3:1: error: expected \';\'',
    })
    const slow = await setUp({ build: { delayMs: 60_000 } }, CODE, 'mac', 300)
    await expect(compileProject(slow.host, slow.engine, slow.project, going)).rejects.toMatchObject({ code: 'UNREAL_BUILD', message: 'Compiling the C++ code of Game took longer than 0 minutes.' })
  })
})

describe('packageGame', () => {
  it.each<{ system: FakeSystem; name: string; start: string; holds: string; content: string }>([
    { system: 'mac', name: 'Mac', start: 'Game.app', holds: 'Game.app', content: 'Contents/game' },
    { system: 'windows', name: 'Win64', start: 'Game/Game.exe', holds: 'Game', content: 'Game.exe' },
  ])('makes the game on $system, and replaces an earlier one only by a new one', async ({ system, name, start, holds, content }) => {
    const { host, engine, project, configure, records } = await setUp({}, {}, system)
    const folder = defaultPackageFolder(project)
    expect(folder).toBe(join(project.dir, '..', 'game builds'))
    const built = (): Promise<string> => readFile(join(folder, holds, content), 'utf8')
    expect(await packageGame(host, engine, project, { configuration: 'shipping', folder }, going)).toBe(join(folder, start))
    expect(await built()).toBe('Shipping')
    await configure({ package: { exitCode: 25, stdout: 'Cook: ERROR: no such map\n' } })
    await expect(packageGame(host, engine, project, { configuration: 'development', folder }, going)).rejects.toMatchObject({
      code: 'UNREAL_BUILD', message: 'Packaging Game failed:\nCook: ERROR: no such map',
    })
    expect(await built()).toBe('Shipping')
    await configure({})
    expect(await packageGame(host, engine, project, { configuration: 'development', folder }, going)).toBe(join(folder, start))
    expect(await built()).toBe('Development')
    // The folder holds the game alone, also after a failure.
    expect(await readdir(folder)).toEqual([holds])
    const [first] = await records()
    expect(first?.args).toEqual(expect.arrayContaining(['BuildCookRun', `-project=${project.file}`, `-platform=${name}`, '-clientconfig=Shipping', '-cook', '-stage', '-pak', '-prereqs']))
    expect(first?.env).toMatchObject({ uebp_LogFolder: expect.stringContaining(join(folder, '.package-')) as string, uebp_FinalLogFolder: first?.env?.uebp_LogFolder })
  })

  it.skipIf(process.platform === 'win32')('packages with WASD Engine\'s own build, without compilers, and puts the game\'s app together', async () => {
    const ini = '[/Script/EngineSettings.GeneralProjectSettings]\nProjectName=Other\n[/Script/MacTargetPlatform.XcodeProjectSettings]\nBundleIdentifier=com.example.$(UE_PRODUCT_NAME)\n'
    const { host, engine, project, records, configure } = await setUp({}, { 'Config/DefaultEngine.ini': ini })
    await writeFiles(engine.root, {
      'GameApp/Info.plist': '<string>@NAME@</string><string>@IDENTIFIER@</string>',
      'GameApp/Resources/AppIcon.icns': 'icon',
      'Engine/Binaries/Mac/UnrealGame': 'development program',
      'Engine/Binaries/Mac/UnrealGame-Mac-Shipping': 'shipping program',
    })
    const own = { ...engine, own: { ...OWN, shaderPlugins: ['GeometryMask', 'Niagara'] } }
    const folder = defaultPackageFolder(project)
    const game = await packageGame(host, own, project, { configuration: 'shipping', folder }, going)
    expect(game).toBe(join(folder, 'Game.app'))
    expect(await readFile(join(game, 'Contents', 'Info.plist'), 'utf8')).toBe('<string>Game</string><string>com.example.Game</string>')
    expect(await readFile(join(game, 'Contents', 'MacOS', 'Game'), 'utf8')).toBe('shipping program')
    expect(await readFile(join(game, 'Contents', 'Resources', 'AppIcon.icns'), 'utf8')).toBe('icon')
    // The staged files without the lists of them and the app that Xcode would have made.
    expect(await readdir(join(game, 'Contents', 'UE'))).toEqual(['Game'])
    const [cook, sign] = (await records()).slice(-2)
    // Unreal's packaging takes the build's game program for a project below a folder named Templates.
    expect(cook?.args?.find(arg => arg.startsWith('-project='))).toMatch(/\/\.package-[^/]+\/Templates\/Game\/Game\.uproject$/u)
    expect(cook?.args).toContain('-AdditionalCookerOptions=-EnablePlugins=GeometryMask,Niagara -NoTraceServer')
    expect(cook?.args).not.toContain('-build')
    expect(cook?.env).toMatchObject({ DEVELOPER_DIR: '/build/Libraries' })
    expect(sign?.args?.slice(0, 5)).toEqual(['--force', '--sign', '-', '--entitlements', join(engine.root, 'Engine', 'Build', 'Mac', 'Resources', 'Sandbox.NoNet.entitlements')])
    await configure({ codesign: { exitCode: 1, stdout: 'no identity\n' } })
    await expect(packageGame(host, own, project, { configuration: 'development', folder }, going)).rejects.toMatchObject({
      code: 'UNREAL_BUILD', message: 'Signing the app of Game failed:\nno identity',
    })
    expect(await readFile(join(game, 'Contents', 'MacOS', 'Game'), 'utf8')).toBe('shipping program')
  })

  it.skipIf(process.platform === 'win32')('names an app as Unreal does without the project\'s setting, and refuses what the own build cannot package', async () => {
    const { host, engine, project, records } = await setUp({})
    await writeFiles(engine.root, { 'GameApp/Info.plist': '<string>@IDENTIFIER@</string>', 'Engine/Binaries/Mac/UnrealGame': 'development program' })
    const own = { ...engine, own: OWN }
    const folder = defaultPackageFolder(project)
    const game = await packageGame(host, own, project, { configuration: 'development', folder }, going)
    expect(await readFile(join(game, 'Contents', 'Info.plist'), 'utf8')).toBe('<string>com.YourCompany.GameGame</string>')
    expect((await records()).at(-2)?.args).toContain('-AdditionalCookerOptions=-NoTraceServer')
    const before = (await records()).length
    await writeFile(project.file, '{"FileVersion": 3, "Modules": []}')
    await expect(packageGame(host, own, project, { configuration: 'development', folder }, going)).rejects.toMatchObject({
      code: 'UNREAL_PROJECT', message: 'Game.uproject holds an empty "Modules" list, which makes Unreal\'s packaging look for C++ code. Remove that list from it.',
    })
    expect(await records()).toHaveLength(before)
  })

  it('brings the files that a Windows game needs beside its program', async () => {
    const { host, engine, project } = await setUp({}, {}, 'windows')
    const folder = defaultPackageFolder(project)
    await packageGame(host, engine, project, { configuration: 'shipping', folder }, going)
    expect((await readdir(join(folder, 'Game'), { recursive: true })).filter(path => path.includes('.')).sort()).toEqual([
      join('Engine', 'Extras', 'Redist', 'en-us', 'vc_redist.x64.exe'), 'Game.exe', join('Game', 'Content', 'Paks', 'game.pak'),
    ])
  })

  it('says so when the earlier game is in use, and keeps it', async () => {
    const { host, engine, project } = await setUp({}, {}, 'windows')
    const folder = defaultPackageFolder(project)
    const package_ = (): Promise<string> => packageGame(host, engine, project, { configuration: 'shipping', folder }, going)
    await package_()
    vi.mocked(moveFolder).mockRejectedValueOnce(Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }))
    await expect(package_()).rejects.toMatchObject({ code: 'UNREAL_BUILD', message: expect.stringContaining(`The game packaged earlier in ${join(folder, 'Game')} is in use`) as string })
    vi.mocked(moveFolder).mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
    await expect(package_()).rejects.toMatchObject({ code: 'EIO' })
    expect(await readdir(folder)).toEqual(['Game'])
  })

  it('reports a tool that ends well without a game', async () => {
    const { host, engine, project, folder } = await setUp({ package: { makes: false, stdout: 'nothing to do\n' } })
    await expect(packageGame(host, engine, project, { configuration: 'shipping', folder: join(folder, 'out') }, going)).rejects.toMatchObject({
      code: 'UNREAL_BUILD', message: 'Packaging Game made no game:\nnothing to do',
    })
    await access(join(folder, 'out'))
  })
})
