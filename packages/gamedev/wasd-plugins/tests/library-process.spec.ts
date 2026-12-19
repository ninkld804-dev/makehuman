/**
 * The library starts a game as a process of its own with the user's environment and permissions rather than the
 * app's: through LaunchServices with an empty environment on macOS, and detached with only the entries Windows programs
 * need on Windows, plus the game's own `WASD_*` entries. Whether a game of the library runs is read from the system's
 * list of processes: a process whose executable lies inside the library's folder.
 */
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GameCommand } from '../src/library.ts'

interface Options {
  readonly env?: NodeJS.ProcessEnv
  readonly cwd?: string
  readonly detached?: boolean
  readonly stdio?: string
  readonly timeout?: number
  readonly windowsHide?: boolean
  readonly signal?: AbortSignal
  readonly encoding?: string
}
type Done = (error: Error | null, stdout: string, stderr: string) => void

const processes = vi.hoisted(() => ({
  execFile: vi.fn<(program: string, args: string[], options: Options, done: Done) => void>(),
  spawn: vi.fn<(program: string, args: string[], options: Options) => EventEmitter & { unref(): void }>(),
}))
vi.mock('node:child_process', () => ({ execFile: processes.execFile, spawn: processes.spawn }))

const { macosOpen, processListCommand, PROCESS_LIST_TIMEOUT_MS, runsInside, startDetached, systemRunning, windowsEnvironment } = await import('../src/library-process.ts')

afterEach(() => {
  vi.unstubAllEnvs()
  processes.execFile.mockReset()
  processes.spawn.mockReset()
})

const ONLINE = { WASD_PLAY_TOKEN: 'wpt1.token', WASD_API_ORIGIN: 'https://site.test', WASD_GAME_ID: 'game', WASD_GAME_VERSION: '2' }

const MAC: GameCommand = { platform: 'macos', program: '/library/game/2/Sky Keep.app', cwd: '/library/game/2', env: ONLINE }
const WINDOWS: GameCommand = { platform: 'windows', program: 'C:\\library\\game\\2\\Sky Keep.exe', cwd: 'C:\\library\\game\\2', env: ONLINE }

describe('starting a game', () => {
  it('opens a macOS game\'s bundle through LaunchServices as a new instance, with its own entries only', async () => {
    expect(macosOpen(MAC)).toEqual(['/usr/bin/open', [
      '-n', '-a', '/library/game/2/Sky Keep.app',
      '--env', 'WASD_PLAY_TOKEN=wpt1.token', '--env', 'WASD_API_ORIGIN=https://site.test', '--env', 'WASD_GAME_ID=game', '--env', 'WASD_GAME_VERSION=2',
    ]])
    vi.stubEnv('OPENAI_API_KEY', 'secret')
    processes.execFile.mockImplementation((_program, _args, _options, done) => { done(null, '', '') })
    await startDetached(MAC)
    // `open` hands the game its own environment, so it runs with none: nothing of the app's reaches the game.
    expect(processes.execFile).toHaveBeenCalledOnce()
    const [program, args, options] = processes.execFile.mock.calls[0] as Parameters<typeof processes.execFile>
    expect(program).toBe('/usr/bin/open')
    expect(options.env).toEqual({})
    expect(processes.spawn).not.toHaveBeenCalled()
    // The player token reaches the game in a file only this user reads, never on `open`'s command line.
    expect(args.join(' ')).not.toContain('wpt1.token')
    const file = args.find(arg => arg.startsWith('WASD_PLAY_TOKEN_FILE='))?.slice('WASD_PLAY_TOKEN_FILE='.length) ?? ''
    expect(await readFile(file, 'utf8')).toBe('wpt1.token')
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(args).toEqual(expect.arrayContaining(['--env', 'WASD_API_ORIGIN=https://site.test', '--env', 'WASD_GAME_ID=game']))
    await rm(dirname(file), { recursive: true, force: true })
  })

  it('reports a bundle LaunchServices cannot open', async () => {
    processes.execFile.mockImplementation((_program, _args, _options, done) => {
      done(new Error('Command failed'), '', 'The application /library/game/2/Sky Keep.app cannot be opened because its executable is missing.\n')
    })
    await expect(startDetached(MAC)).rejects.toThrow('The application /library/game/2/Sky Keep.app cannot be opened because its executable is missing.')
  })

  it('starts a Windows game detached, with the entries Windows programs need and its own', async () => {
    const environment: NodeJS.ProcessEnv = {
      SystemRoot: 'C:\\Windows', windir: 'C:\\Windows', Path: 'C:\\Windows\\system32', PATHEXT: '.COM;.EXE', TEMP: 'C:\\Temp',
      USERPROFILE: 'C:\\Users\\ada', APPDATA: 'C:\\Users\\ada\\AppData\\Roaming', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      ProgramW6432: 'C:\\Program Files', CommonProgramFiles: 'C:\\Program Files\\Common Files', PROCESSOR_ARCHITECTURE: 'AMD64',
      NUMBER_OF_PROCESSORS: '8', ComSpec: 'C:\\Windows\\system32\\cmd.exe', USERNAME: 'ada', COMPUTERNAME: 'DESK',
      // The app's own and the user's secrets stay with the app.
      ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', ANTHROPIC_API_KEY: 'secret', GITHUB_TOKEN: 'secret', WASD_OTHER: 'not the game\'s',
    }
    expect(windowsEnvironment(environment, WINDOWS)).toEqual({
      SystemRoot: 'C:\\Windows', windir: 'C:\\Windows', Path: 'C:\\Windows\\system32', PATHEXT: '.COM;.EXE', TEMP: 'C:\\Temp',
      USERPROFILE: 'C:\\Users\\ada', APPDATA: 'C:\\Users\\ada\\AppData\\Roaming', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      ProgramW6432: 'C:\\Program Files', CommonProgramFiles: 'C:\\Program Files\\Common Files', PROCESSOR_ARCHITECTURE: 'AMD64',
      NUMBER_OF_PROCESSORS: '8', ComSpec: 'C:\\Windows\\system32\\cmd.exe', USERNAME: 'ada', COMPUTERNAME: 'DESK',
      ...ONLINE,
    })
    vi.stubEnv('ANTHROPIC_API_KEY', 'secret')
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
    processes.spawn.mockImplementation(() => {
      queueMicrotask(() => { child.emit('spawn') })
      return child
    })
    await startDetached(WINDOWS)
    const [program, args, options] = processes.spawn.mock.calls[0] as Parameters<typeof processes.spawn>
    expect([program, args, options.cwd, options.detached, options.stdio]).toEqual([WINDOWS.program, [], WINDOWS.cwd, true, 'ignore'])
    expect(options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(options.env).toMatchObject(ONLINE)
    expect(child.unref).toHaveBeenCalledOnce()
  })

  it('hands a game only WASD_* entries', async () => {
    const leaky: GameCommand = { ...MAC, env: { ...ONLINE, DYLD_INSERT_LIBRARIES: '/tmp/x.dylib' } }
    expect(() => macosOpen(leaky)).toThrow('a game gets only WASD_* environment entries, not DYLD_INSERT_LIBRARIES')
    await expect(startDetached(leaky)).rejects.toThrow(TypeError)
    await expect(startDetached({ ...leaky, platform: 'windows' })).rejects.toThrow(TypeError)
    expect(processes.execFile).not.toHaveBeenCalled()
    expect(processes.spawn).not.toHaveBeenCalled()
  })
})

describe('reading whether a game of the library runs', () => {
  it('lists the executable of each process with the system\'s own programs, and lists nothing on a system without games', () => {
    expect(processListCommand('darwin', {})).toEqual(['/bin/ps', ['-axo', 'comm=']])
    // With its output redirected, PowerShell writes the console's code page unless the command sets UTF-8.
    expect(processListCommand('win32', { SystemRoot: 'D:\\Windows' })).toEqual([
      join('D:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      [
        '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-Process | ForEach-Object { $_.Path }',
      ],
    ])
    expect(processListCommand('win32', {})?.[0]).toBe(join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'))
    expect(processListCommand('linux', {})).toBeUndefined()
  })

  it('finds an executable inside a folder, and none in a folder whose name only begins the same', () => {
    const listing = '/sbin/launchd\n\n/Users/ada/Library/WASD/library-old/game/Sky Keep.app/Contents/MacOS/Sky Keep\n'
    expect(runsInside(listing, ['/Users/ada/Library/WASD/library'], 'darwin')).toBe(false)
    expect(runsInside(`${listing}/Users/ada/Library/WASD/library/game/1/Sky Keep.app/Contents/MacOS/Sky Keep\n`, ['/Users/ada/Library/WASD/library'], 'darwin')).toBe(true)
    expect(runsInside('/Users/ada/Library/WASD/library\n', ['/Users/ada/Library/WASD/library/'], 'darwin')).toBe(false)
    // Windows compares paths without regard to case or the direction of slashes.
    expect(runsInside('\r\nC:\\USERS\\ADA\\AppData\\library\\game\\1\\Sky Keep.exe\r\n', ['c:/Users/Ada/AppData/library'], 'win32')).toBe(true)
    expect(runsInside('C:\\Users\\Ada\\AppData\\library.old\\Sky Keep.exe', ['C:\\Users\\Ada\\AppData\\library'], 'win32')).toBe(false)
  })

  it('reads the list once per check with a deadline and no window, and passes on why it could not be read', async () => {
    processes.execFile.mockImplementation((_program, _args, _options, done) => {
      done(null, '/sbin/launchd\n/library/game/1/Sky Keep.app/Contents/MacOS/Sky Keep\n', '')
    })
    const signal = new AbortController().signal
    expect(await systemRunning('darwin')('/library', signal)).toBe(true)
    expect(await systemRunning('darwin')('/elsewhere', signal)).toBe(false)
    const [program, args, options] = processes.execFile.mock.calls[0] as Parameters<typeof processes.execFile>
    expect([program, args]).toEqual(['/bin/ps', ['-axo', 'comm=']])
    expect(options).toMatchObject({ signal, windowsHide: true, timeout: PROCESS_LIST_TIMEOUT_MS })
    processes.execFile.mockImplementation((_program, _args, _options, done) => { done(new Error('Command failed: /bin/ps'), '', 'ps: Operation not permitted\n') })
    await expect(systemRunning('darwin')('/library', signal)).rejects.toThrow(/^ps: Operation not permitted$/u)
    processes.execFile.mockImplementation((_program, _args, _options, done) => { done(new Error('spawn /bin/ps ENOENT'), '', '') })
    await expect(systemRunning('darwin')('/library', signal)).rejects.toThrow('spawn /bin/ps ENOENT')
    processes.execFile.mockClear()
    expect(await systemRunning('linux')('/library', signal)).toBe(false)
    expect(processes.execFile).not.toHaveBeenCalled()
  })

  it('reads the Windows list as the UTF-8 its command writes, and finds a game under a user folder named outside ASCII', async () => {
    const library = 'C:\\Users\\Zoë 游戏\\.wasdengine\\wasd-plugins\\library'
    processes.execFile.mockImplementation((_program, _args, _options, done) => {
      done(null, `C:\\Windows\\explorer.exe\r\n${library}\\game\\1\\Sky Keep.exe\r\n`, '')
    })
    expect(await systemRunning('win32')(library, new AbortController().signal)).toBe(true)
    const [program, args, options] = processes.execFile.mock.calls[0] as Parameters<typeof processes.execFile>
    expect([program, args]).toEqual(processListCommand('win32', process.env))
    expect(options.encoding).toBe('utf8')
  })

  it('finds a game by the real path of a library folder that a link names', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-wasd-running-')))
    try {
      await mkdir(join(root, 'library'))
      await symlink(join(root, 'library'), join(root, 'link'), 'junction')
      processes.execFile.mockImplementation((_program, _args, _options, done) => { done(null, `${join(root, 'library', 'game', 'Sky Keep')}\n`, '') })
      expect(await systemRunning('darwin')(join(root, 'link'), new AbortController().signal)).toBe(true)
      // A library that installed no game yet has no folder, and the check reads the path it was given.
      expect(await systemRunning('darwin')(join(root, 'missing'), new AbortController().signal)).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
