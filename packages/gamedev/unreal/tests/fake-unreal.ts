/**
 * A Mac or a Windows PC with stand-ins for Unreal Engine, Apple's developer tools, and Visual Studio, for the specs that
 * start programs. The stand-ins are shell scripts, so both run on macOS and Linux.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { onTestFinished, vi } from 'vitest'
import type { CommandHost } from '../src/command.ts'
import type { UnrealEngine } from '../src/engine.ts'
import { unrealPlatform, type UnrealPlatform } from '../src/platform.ts'
import { writeTemplates } from './fake-templates.ts'
import { writeFiles } from './scratch.ts'

const FIXTURE = fileURLToPath(new URL('./fixtures/fake-unreal.mjs', import.meta.url))

/** The systems that the plugin runs Unreal on. */
export type FakeSystem = 'mac' | 'windows'

/** One log entry, as the plugin in an Unreal process sends it. */
export interface FakeLogEntry {
  readonly level: string
  readonly message: string
}

/** What a command that builds something does. */
export interface FakeBuild {
  readonly stdout?: string
  readonly delayMs?: number
  readonly exitCode?: number
  /** Whether a build that succeeds writes its files. */
  readonly makes?: boolean
}

/** The replies to Python code and console commands, by a part of their text. */
export type FakeCode = Readonly<Record<string, { readonly value?: unknown; readonly output?: readonly string[]; readonly error?: string }>>

/** How the stand-ins behave; tests/fixtures/fake-unreal.mjs describes each section. */
export interface FakeUnrealConfig {
  readonly xcode?: string
  readonly metal?: 'there' | 'downloads' | 'missing'
  /** The installations that Visual Studio's locator lists, or what it prints instead of a list. */
  readonly visualStudio?: string | readonly { readonly installationPath?: string; readonly installationVersion?: string }[]
  readonly plugin?: FakeBuild
  readonly build?: FakeBuild
  readonly package?: FakeBuild
  readonly codesign?: FakeBuild
  readonly game?: {
    readonly stdout?: string
    readonly exitBeforeHello?: number
    readonly scene?: string
    readonly logs?: readonly FakeLogEntry[]
    readonly logsOn?: Readonly<Record<string, readonly FakeLogEntry[]>>
    readonly refuses?: Readonly<Record<string, string>>
    readonly exitOn?: string
    readonly silentOn?: string
    readonly late?: boolean
    readonly code?: FakeCode
  }
  readonly editor?: {
    readonly stdout?: string
    readonly exitBeforeHello?: number
    readonly neverReady?: boolean
    readonly ignoresQuit?: boolean
    readonly closeOn?: string
    readonly silentOn?: string
    readonly logs?: readonly FakeLogEntry[]
    readonly toolsets?: readonly object[]
    readonly tools?: Readonly<Record<string, { readonly value?: unknown; readonly error?: string; readonly delayMs?: number }>>
    readonly code?: FakeCode
  }
}

/** What a stand-in recorded: a start, or a request to a game or an editor. */
export interface FakeRecord {
  readonly program?: string
  readonly args?: readonly string[]
  /** What a build tool got from the environment that its own scripts would set. */
  readonly env?: Readonly<Record<string, string>>
  readonly game?: string
  readonly editor?: string
  readonly request?: Readonly<Record<string, unknown>>
}

/** The stand-ins of one spec. */
export interface FakeUnreal {
  /** The folder that holds everything of the spec. */
  readonly folder: string
  /** The installed engine. */
  readonly engine: UnrealEngine
  /** Change how the stand-ins behave. */
  readonly configure: (config: FakeUnrealConfig) => Promise<void>
  /** Everything they recorded. */
  readonly records: () => Promise<readonly FakeRecord[]>
  /** The programs that started, in order. */
  readonly programs: () => Promise<readonly string[]>
}

async function writeProgram(path: string, folder: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `#!/bin/sh\nexec '${process.execPath}' '${FIXTURE}' '${basename(path)}' '${folder}' "$@"\n`)
  await chmod(path, 0o755)
}

/** The computers of the two systems, as Node describes them. */
export const COMPUTERS = {
  mac: { platform: 'darwin', arch: 'arm64', cpu: 'Apple M5 Max', release: '27.2.0' },
  windows: { platform: 'win32', arch: 'x64', cpu: 'AMD Ryzen 9 9950X', release: '10.0.26100' },
} as const satisfies Record<FakeSystem, object>

/**
 * The folders that Windows names in the environment.
 * @param folder - the spec's own folder, which holds them.
 * @returns the variables.
 */
export function windowsFolders(folder: string): Record<string, string> {
  return {
    LOCALAPPDATA: join(folder, 'home', 'AppData', 'Local'),
    ProgramData: join(folder, 'ProgramData'),
    ProgramFiles: join(folder, 'Program Files'),
    'ProgramFiles(x86)': join(folder, 'Program Files (x86)'),
  }
}

/** A computer that the plugin sees in place of the real one. */
export interface SeenComputer {
  readonly platform: string
  readonly arch: string
  /** Environment variables over the real ones. */
  readonly env?: Readonly<Record<string, string>>
}

/**
 * Let the plugin see another computer until the running test ends, or until the result is called.
 * @param computer - the computer.
 * @returns a function that shows the real one again.
 */
export function onComputer({ platform, arch, env = {} }: SeenComputer): () => void {
  const seen = [vi.spyOn(process, 'platform', 'get').mockReturnValue(platform as never), vi.spyOn(process, 'arch', 'get').mockReturnValue(arch as never)]
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  const leave = (): void => {
    for (const property of seen) property.mockRestore()
    vi.unstubAllEnvs()
  }
  onTestFinished(leave)
  return leave
}

/**
 * Unreal on a computer whose folders all lie in the spec's own.
 * @param system - the computer's system.
 * @param folder - the spec's own folder, which is also where Epic's launchers install engines.
 * @returns what the plugin knows of the computer.
 */
export function fakePlatform(system: FakeSystem, folder: string): UnrealPlatform {
  const platform = unrealPlatform({ ...COMPUTERS[system], home: join(folder, 'home'), env: windowsFolders(folder) })
  return { ...platform as UnrealPlatform, installFolder: folder }
}

/**
 * Install the stand-ins.
 * @param folder - the spec's own folder.
 * @param config - how they behave.
 * @param system - the computer's system.
 * @returns the stand-ins; `<folder>/UE_5.9` is the engine.
 */
export async function installFakeUnreal(folder: string, config: FakeUnrealConfig = {}, system: FakeSystem = 'mac'): Promise<FakeUnreal> {
  const root = join(folder, 'UE_5.9')
  const platform = fakePlatform(system, folder)
  const binaries = join(root, 'Engine', 'Binaries')
  for (const path of [join(platform.name, platform.editor), join('ThirdParty', 'DotNet', '10.0.1', platform.dotnet)]) await writeProgram(join(binaries, path), folder)
  if (system === 'windows') await writeProgram(join(windowsFolders(folder)['ProgramFiles(x86)']!, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'), folder)
  else for (const name of ['xcode-select', 'xcrun', 'xcodebuild', 'codesign']) await writeProgram(join(folder, 'bin', name), folder)
  await writeFiles(binaries, {
    [`${platform.name}/UnrealEditor.version`]: JSON.stringify({ MajorVersion: 5, MinorVersion: 9, PatchVersion: 0, BuildId: '61469031' }),
    // The folder of another release, which holds no .NET for this system.
    'ThirdParty/DotNet/10.0.0/notes.txt': '',
  })
  await writeTemplates(root)
  const xcode = join(folder, 'Xcode.app', 'Contents', 'Developer')
  const visualStudio = join(folder, 'Visual Studio')
  for (const compilers of [xcode, visualStudio]) await mkdir(compilers, { recursive: true })
  const defaults: FakeUnrealConfig = { xcode, visualStudio: [{ installationPath: visualStudio, installationVersion: '17.14.36511.14' }] }
  const configure = async (next: FakeUnrealConfig): Promise<void> => { await writeFile(join(folder, 'fake.json'), JSON.stringify({ ...defaults, ...next })) }
  await configure(config)
  const records = async (): Promise<readonly FakeRecord[]> => {
    const text = await readFile(join(folder, 'fake.log'), 'utf8').catch(() => '')
    return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as FakeRecord)
  }
  return {
    folder,
    engine: { platform, root, version: '5.9.0', build: '61469031' },
    configure,
    records,
    programs: async () => (await records()).flatMap(({ program }) => program === undefined ? [] : [program]),
  }
}

/**
 * The local subprocess service of a computer whose developer tools are stand-ins.
 * @param folder - the spec's folder, whose `bin` holds them.
 * @returns the service's class.
 */
export function fakeToolsRuntime(folder: string): typeof LocalSubprocessRuntime {
  return class extends LocalSubprocessRuntime {
    override spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
      const [program = '', ...args] = spec.argv
      const standIn = program.startsWith('/usr/bin/x') || program === '/usr/bin/codesign'
      return super.spawn(standIn ? { ...spec, argv: [join(folder, 'bin', basename(program)), ...args] } : spec)
    }
  }
}

/**
 * Start the subprocess service of such a computer for the running test.
 * @param folder - the spec's folder.
 * @returns the service with limits for a spec.
 */
export async function fakeCommands(folder: string): Promise<CommandHost> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(fakeToolsRuntime(folder))
  return { subprocess: ctx.subprocess, graceMs: 500, outputBytes: 64 * 1024 }
}
