import { describe, expect, it, vi } from 'vitest'
import type { OwnBuild } from '../src/engine.ts'
import { editorArgv, gameLaunch, UNREAL_ENV, unrealEnv, type GameStart } from '../src/launch.ts'
import { fakePlatform, type FakeSystem } from './fake-unreal.ts'
import { going } from './scratch.ts'

const READY = (system: FakeSystem): GameStart['ready'] => ({
  engine: { platform: fakePlatform(system, '/'), root: '/Epic Games/UE_5.9', version: '5.9.0', build: '1' }, plugin: '/data/WasdEngine.uplugin',
})

const START: GameStart = {
  ready: READY('mac'),
  project: { dir: '/work/Race', file: '/work/Race/Race.uproject', name: 'Race' },
  engineArgs: ['-extra'],
  map: undefined,
  size: { width: 1280, height: 720 },
  muted: false,
  maxFps: 60,
  logCategories: [],
  args: [],
  startTimeoutMs: 1_200_000,
}

const OWN: OwnBuild = {
  release: '5.9.0-wasd.1', plugins: new Set(), runtimePlugins: new Set(), gamePlugins: new Set(), shaderPlugins: [],
  developerDirs: { Libraries: '/build/Libraries', Source: '/build/Source' },
}

describe('the commands that start Unreal', () => {
  it('runs WASD Engine\'s own build with the answers about Xcode, and Metal source code where the Mac needs it', () => {
    const libraries = { ...READY('mac').engine, own: OWN }
    const platform = fakePlatform('mac', '/')
    const source = { ...libraries, platform: { ...platform, ownBuild: { ...platform.ownBuild!, shaders: 'Source' as const } } }
    expect(unrealEnv(READY('mac').engine, 'run')).toBe(UNREAL_ENV)
    expect(unrealEnv(libraries, 'run')).toEqual({ ...UNREAL_ENV, DEVELOPER_DIR: '/build/Libraries' })
    expect(unrealEnv(source, 'run')).toEqual({ ...UNREAL_ENV, DEVELOPER_DIR: '/build/Source' })
    // Every Mac that runs a packaged game takes Metal libraries.
    expect(unrealEnv(source, 'cook')).toEqual({ ...UNREAL_ENV, DEVELOPER_DIR: '/build/Libraries' })
    const ownStart = (engine: typeof libraries): GameStart => ({ ...START, ready: { ...START.ready, engine } })
    expect(gameLaunch(ownStart(libraries), () => Promise.resolve())).toMatchObject({ env: { DEVELOPER_DIR: '/build/Libraries' } })
    expect(gameLaunch(ownStart(libraries), () => Promise.resolve()).argv(1, 't')).not.toContain('-sm5')
    expect(gameLaunch(ownStart(source), () => Promise.resolve()).argv(1, 't')).toContain('-sm5')
    expect(editorArgv(ownStart(source), 1, 't')).toContain('-sm5')
  })

  it('starts a game without a window, with the plugin and the options of the run', () => {
    const argv = gameLaunch(START, () => Promise.resolve()).argv(4242, 'secret')
    expect(argv.slice(0, 5)).toEqual(['/Epic Games/UE_5.9/Engine/Binaries/Mac/UnrealEditor-Cmd', '/work/Race/Race.uproject', '-game', '-ResX=1280', '-ResY=720'])
    for (const option of ['-PLUGIN=/data/WasdEngine.uplugin', '-WasdPort=4242', '-WasdToken=secret', '-AgentMode', '-unattended', '-extra', '-HangTimeout=1200', '-WasdMaxFps=60']) expect(argv).toContain(option)
    expect(argv).not.toContain('-nosound')
    expect(argv.some(option => option.startsWith('-WasdLogs='))).toBe(false)
    const options = { map: '/Game/Maps/Level1', muted: true, logCategories: ['LogRace', 'LogCar'], args: ['-cheats'] }
    const all = gameLaunch({ ...START, ...options }, () => Promise.resolve()).argv(1, 't')
    expect(all[2]).toBe('/Game/Maps/Level1')
    expect(all).toContain('-nosound')
    expect(all.slice(-2)).toEqual(['-WasdLogs=LogRace,LogCar', '-cheats'])
  })

  it('starts the same game and editor on Windows, with the programs of that system', () => {
    const start = { ...START, ready: READY('windows') }
    const program = '/Epic Games/UE_5.9/Engine/Binaries/Win64/UnrealEditor-Cmd.exe'
    expect(gameLaunch(start, () => Promise.resolve()).argv(1, 't')).toEqual([program, ...gameLaunch(START, () => Promise.resolve()).argv(1, 't').slice(1)])
    expect(editorArgv(start, 1, 't')).toEqual([program, ...editorArgv(START, 1, 't').slice(1)])
  })

  it('starts an editor that neither serves other programs nor makes a sound', () => {
    const argv = editorArgv(START, 4242, 'secret')
    expect(argv.slice(0, 3)).toEqual(['/Epic Games/UE_5.9/Engine/Binaries/Mac/UnrealEditor-Cmd', '/work/Race/Race.uproject', '-nosound'])
    expect(argv).not.toContain('-game')
    expect(argv.some(option => option.endsWith('bAutoStartServer=False'))).toBe(true)
    expect(argv).toContain('-UDPMESSAGING_TRANSPORT_ENABLE=False')
    // A later option of the same setting takes its place, so the plugin's configuration has the last word.
    const whole = argv.findIndex(option => option.endsWith('bEnableLoadingInEditor=False'))
    expect(whole).toBeGreaterThan(0)
    expect(argv.indexOf('-extra')).toBeGreaterThan(whole)
    expect(gameLaunch(START, () => Promise.resolve()).argv(4242, 'secret').some(option => option.includes('bEnableLoadingInEditor'))).toBe(false)
  })

  it('prepares the game before it starts and reads its printed log', async () => {
    const prepare = vi.fn(() => Promise.resolve())
    const launch = gameLaunch(START, prepare)
    expect(launch).toMatchObject({ kind: 'unreal', title: 'Unreal', runTool: 'unreal_run', env: { ELECTRON_RUN_AS_NODE: undefined } })
    expect(await launch.prepare(going)).toEqual([])
    expect(prepare).toHaveBeenCalledWith(going)
    expect(launch.parseOutput('LogX: Error: bad', 'stdout')).toEqual([{ level: 'error', message: 'bad' }])
    expect(launch.parseOutput('LogX: Error: bad', 'stderr')).toEqual([])
    expect(launch.failureOutput('a\nb', 1)).toBe('b')
  })
})
