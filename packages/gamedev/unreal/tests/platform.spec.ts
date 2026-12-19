import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unrealPlatform } from '../src/platform.ts'
import { windowsFolders } from './fake-unreal.ts'

const LIST = join('Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat')
const LOG = join('com.epicgames.eglv2', 'installations.jsonl')

describe('unrealPlatform', () => {
  it('knows Unreal on a Mac with Apple silicon', () => {
    const data = join('/Users/me', 'Library', 'Application Support')
    expect(unrealPlatform({ platform: 'darwin', arch: 'arm64', cpu: 'Apple M5 Max', release: '27.2.0', home: '/Users/me', env: {} })).toMatchObject({
      name: 'Mac',
      editor: 'UnrealEditor-Cmd',
      gameProgram: '.app',
      commandModifier: 'meta',
      launcherLogs: [join(data, LOG), join(data, `${LOG}.prev`)],
      launcherList: join(data, LIST),
      installFolder: '/Users/Shared/Epic Games',
      developerTools: { need: 'xcode' },
      ownBuild: { key: 'darwin-arm64', tar: '/usr/bin/tar', shaders: 'Libraries' },
    })
  })

  it.each([
    ['an M1', 'Apple M1 Pro', '25.1.0'],
    ['macOS 14', 'Apple M3', '23.6.0'],
    ['a processor that the system does not name', undefined, '27.2.0'],
  ])('hands Metal source code to the graphics processor of a Mac with %s, which may run no shader model 6', (_mac, cpu, release) => {
    expect(unrealPlatform({ platform: 'darwin', arch: 'arm64', cpu, release, home: '/Users/me', env: {} })?.ownBuild?.shaders).toBe('Source')
  })

  it('knows Unreal on a Windows PC, in the folders that Windows names', () => {
    const env = windowsFolders('/pc')
    expect(unrealPlatform({ platform: 'win32', arch: 'x64', cpu: 'AMD Ryzen 9', release: '10.0.26100', home: '/pc/home', env })).toMatchObject({
      name: 'Win64',
      editor: 'UnrealEditor-Cmd.exe',
      gameProgram: '.exe',
      commandModifier: 'ctrl',
      launcherLogs: [join(env.LOCALAPPDATA!, LOG), join(env.LOCALAPPDATA!, `${LOG}.prev`)],
      launcherList: join(env.ProgramData!, LIST),
      installFolder: join('/pc/Program Files', 'Epic Games'),
      developerTools: { need: 'visualStudio' },
      ownBuild: undefined,
    })
    // A process started with a bare environment finds the folders where Windows puts them.
    expect(unrealPlatform({ platform: 'win32', arch: 'x64', cpu: '', release: '10.0.26100', home: '/pc/home', env: {} })).toMatchObject({
      launcherLogs: [join('/pc/home', 'AppData', 'Local', LOG), join('/pc/home', 'AppData', 'Local', `${LOG}.prev`)],
      launcherList: join('C:\\ProgramData', LIST),
      installFolder: join('C:\\Program Files', 'Epic Games'),
    })
  })

  it.each([['darwin', 'x64'], ['win32', 'arm64'], ['linux', 'x64']])('knows none for %s on %s', (platform, arch) => {
    expect(unrealPlatform({ platform, arch, cpu: '', release: '', home: '/home/me', env: {} })).toBeUndefined()
  })
})
