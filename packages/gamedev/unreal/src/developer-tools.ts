/**
 * The compilers that Unreal Engine needs besides its own programs, which the user installs: Apple's Xcode on a Mac, and
 * Microsoft's Visual Studio on Windows.
 * @module @deepseek-ai/dsh-unreal/src/developer-tools
 */
import { join } from 'node:path'
import { z } from 'zod'
import { buildFailure, type CommandResult } from './command.ts'
import { exists, parseJson } from './files.ts'

/** Runs a program until it ends or its deadline, in milliseconds, passes. */
export type RunProgram = (argv: readonly string[], timeoutMs: number) => Promise<CommandResult>

/** The compilers for one system. */
export interface DeveloperTools {
  /** What the user installs. */
  readonly need: 'xcode' | 'visualStudio'
  /** Environment of the builds, which the compilers inherit. */
  readonly env: Readonly<Record<string, string>>
  /**
   * Look for them.
   * @param run - runs the programs that know.
   * @returns the folder that holds them, or undefined when the user has yet to install them or the part for C++.
   */
  find(run: RunProgram): Promise<string | undefined>
  /**
   * Add what comes apart from them and needs no action of the user.
   * @param run - runs their programs.
   * @param timeoutMs - deadline of a download, in milliseconds.
   * @throws {Error} whose message says what the user does about a part that could not be added.
   */
  prepare(run: RunProgram, timeoutMs: number): Promise<void>
  /**
   * Say what ends a failure of a build that Unreal's tools and the compilers name but do not explain.
   * @param output - what the build printed.
   * @returns the help, or undefined when the output names no such failure.
   */
  help(output: string): string | undefined
}

/** Deadline of the commands that only look, in milliseconds. */
const LOOK_TIMEOUT_MS = 60_000

/**
 * The parts of Visual Studio that Unreal compiles with, by their names in its installer. The workloads of Visual Studio
 * 2026 bring along its newest compiler; Unreal Engine 5.9 refuses 14.51 and is made for 14.50.
 */
const PARTS = 'the workloads "Desktop development with C++", "Game development with C++", and ".NET desktop development", and for Visual Studio 2026 '
  + 'also the individual component "MSVC Build Tools v14.50 for x64/x86"'

/** What the user does when the compilers are missing. */
export const INSTALL_HELP = {
  xcode: 'Unreal Engine needs Xcode, which the user installs from the App Store and opens once.',
  visualStudio: 'Unreal Engine needs Visual Studio 2026, or 2022 from version 17.14, which the user installs from https://visualstudio.microsoft.com '
    + `with ${PARTS}. The free Community edition is enough.`,
} as const satisfies Record<DeveloperTools['need'], string>

/** The names of the compilers that the user installs. */
export const TOOLS_NAME = { xcode: 'Xcode', visualStudio: 'Visual Studio' } as const satisfies Record<DeveloperTools['need'], string>

/** Whether Apple's Metal compiler works, which Unreal compiles shaders with. */
async function hasMetalCompiler(run: RunProgram): Promise<boolean> {
  return (await run(['/usr/bin/xcrun', '--sdk', 'macosx', 'metal', '--version'], LOOK_TIMEOUT_MS)).exitCode === 0
}

/** Apple's Xcode. */
export const xcode: DeveloperTools = {
  need: 'xcode',
  env: {},
  async find(run) {
    const folder = (await run(['/usr/bin/xcode-select', '-p'], LOOK_TIMEOUT_MS)).stdout.trim()
    // Apple's command line tools alone, which lie in no app, cannot compile Unreal's code.
    return folder.includes('.app/') && await exists(folder, 'folder') ? folder : undefined
  },
  async prepare(run, timeoutMs) {
    if (await hasMetalCompiler(run)) return
    // Newer Xcodes download their Metal compiler apart.
    const download = await run(['/usr/bin/xcodebuild', '-downloadComponent', 'MetalToolchain'], timeoutMs)
    if (await hasMetalCompiler(run)) return
    throw new Error('Unreal Engine needs Apple\'s Metal compiler, which Xcode could not download. Open Xcode once to accept its license, then run '
      + `"xcodebuild -downloadComponent MetalToolchain" in Terminal.\n${buildFailure(download)}`)
  },
  help: () => undefined,
}

/** The installations that Visual Studio's own locator lists. */
const Installations = z.array(z.object({ installationPath: z.string(), installationVersion: z.string() }))

/** The compilers for C++ in Visual Studio's installer, any of which will do: the newest one, 2026's 14.50, and 2022's 14.44. */
const COMPILERS = ['Tools', '14.50.18.0', '14.44.17.14'].map(name => `Microsoft.VisualStudio.Component.VC.${name}.x86.x64`)

/** Whether Unreal accepts a version of Visual Studio: 2026 and later, and 2022 from 17.14. */
function acceptsVisualStudio(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major > 17 || (major === 17 && minor >= 14)
}

/** What ends a failure caused by a part of Visual Studio that is missing or too new. */
const LACKS_PART = 'Visual Studio lacks a part that Unreal Engine compiles with. The user opens the Visual Studio Installer, updates Visual Studio, and adds '
  + `${PARTS}.`

/** Failures of a build on Windows, as their output names them, and what ends them. */
const WINDOWS_FAILURES: readonly { readonly output: RegExp; readonly help: string }[] = [{
  // A compiler that Unreal accepts, a Windows SDK, or a .NET Framework SDK that Visual Studio did not bring along.
  output: /C\+\+ toolchain|the MSVC \S+ toolchain|must be installed in order to build|NetFxSDK|not a valid platform to build/iu,
  help: LACKS_PART,
}, {
  // A newer compiler than the engine is made for, which Unreal tries, stops at an error in the engine's own code.
  output: /is (?:newer than latest|not a) preferred version[^]*[\\/]Engine[\\/](?:Source|Plugins)[\\/][^\n]*\berror C\d/iu,
  help: LACKS_PART,
}, {
  // Windows locks the libraries of a running program; the code and the path are the same in every language of Visual Studio.
  output: /\bLNK1104\b.*[\\/]Binaries[\\/].*\.(?:dll|exe)\b/iu,
  help: 'A running game or editor of the project holds that file: stop the game with unreal_stop, and close the project in Unreal Editor.',
}]

/**
 * Microsoft's Visual Studio, or its build tools alone.
 * @param programs - the folder of 32-bit programs, which holds Visual Studio's installer.
 * @returns the compilers.
 */
export function visualStudio(programs: string): DeveloperTools {
  const locator = join(programs, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  return {
    need: 'visualStudio',
    // English messages, where Visual Studio has them, instead of the user's language in the encoding of the user's console.
    env: { VSLANG: '1033' },
    async find(run) {
      if (!await exists(locator, 'file')) return undefined
      const { stdout } = await run([
        locator, '-products', '*', '-prerelease', '-requires', ...COMPILERS, '-requiresAny', '-format', 'json', '-utf8', '-nologo',
      ], LOOK_TIMEOUT_MS)
      const { data: installations = [] } = Installations.safeParse(parseJson(stdout))
      return installations.find(({ installationVersion }) => acceptsVisualStudio(installationVersion))?.installationPath
    },
    prepare: () => Promise.resolve(),
    help: text => WINDOWS_FAILURES.find(({ output }) => output.test(text))?.help,
  }
}
