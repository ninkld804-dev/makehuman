import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { visualStudio, xcode, type RunProgram } from '../src/developer-tools.ts'
import { scratch, writeFiles } from './scratch.ts'

const LOCATOR = join('Microsoft Visual Studio', 'Installer', 'vswhere.exe')

/** A computer whose locator of Visual Studio prints a text. */
async function pc(stdout: string): Promise<{ readonly programs: string; readonly run: ReturnType<typeof vi.fn<RunProgram>> }> {
  const programs = await scratch()
  await writeFiles(programs, { [LOCATOR]: '' })
  return { programs, run: vi.fn<RunProgram>(() => Promise.resolve({ exitCode: 0, signal: null, timedOut: false, stdout, stderr: '' })) }
}

const installations = (...versions: readonly string[]): string =>
  JSON.stringify(versions.map(installationVersion => ({ installationPath: `C:\\VS\\${installationVersion}`, installationVersion })))

describe('visualStudio', () => {
  it('is missing on a computer without its installer', async () => {
    const { run } = await pc('')
    expect(await visualStudio(await scratch()).find(run)).toBeUndefined()
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['17.14.36511.14', true], ['17.15', true], ['18.0.11018.127', true], ['19.1.2', true],
    ['17.13.35825.156', false], ['17', false], ['16.11.2', false],
  ])('judges version %s as Unreal does', async (version, accepted) => {
    const { programs, run } = await pc(installations(version))
    expect(await visualStudio(programs).find(run)).toBe(accepted ? `C:\\VS\\${version}` : undefined)
    expect(run.mock.calls[0]?.[0]).toEqual([
      join(programs, LOCATOR), '-products', '*', '-prerelease', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      'Microsoft.VisualStudio.Component.VC.14.50.18.0.x86.x64', 'Microsoft.VisualStudio.Component.VC.14.44.17.14.x86.x64', '-requiresAny',
      '-format', 'json', '-utf8', '-nologo',
    ])
  })

  it('takes the first installation that Unreal accepts, and none from an answer that is no list', async () => {
    const several = await pc(installations('16.11.2', '18.0.1', '17.14.2'))
    expect(await visualStudio(several.programs).find(several.run)).toBe('C:\\VS\\18.0.1')
    for (const answer of ['[]', '', 'Error 0x57', '[{"instanceId":"a"}]']) {
      const { programs, run } = await pc(answer)
      expect(await visualStudio(programs).find(run)).toBeUndefined()
    }
  })

  it('needs nothing else', async () => {
    const { programs, run } = await pc('')
    await visualStudio(programs).prepare(run, 1000)
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['Visual Studio is installed, but is out of date or missing a valid C++ toolchain (minimum version 14.38.33130).', 'adds the workloads'],
    ['UnrealBuildTool has banned the MSVC 14.51.0-14.51.99999 toolchains due to compiler issues. Please install a different toolchain.', 'MSVC Build Tools v14.50'],
    ['UnrealBuildTool requires at minimum the MSVC 14.38.33130 toolchain. Please install a later toolchain.', 'MSVC Build Tools v14.50'],
    ['Windows SDK v10.0.22621.0 must be installed in order to build this target.', 'adds the workloads'],
    ['Could not find NetFxSDK install dir; this will prevent SwarmInterface from installing.', 'adds the workloads'],
    [
      'Visual Studio compiler version 14.52.36000 is newer than latest preferred version 14.50.99999.\nC:\\UE_5.9\\Engine\\Source\\Runtime\\Core\\Public\\Math.h(5): error C2220: warning',
      'MSVC Build Tools v14.50',
    ],
    ['Visual Studio compiler version 14.52.36000 is newer than latest preferred version 14.50.99999.\nC:\\Race\\Source\\Racer.cpp(5): error C2065: undeclared', undefined],
    ['LINK : fatal error LNK1104: "C:\\Race\\Binaries\\Win64\\UnrealEditor-Race.dll" kann nicht geöffnet werden.', 'stop the game with unreal_stop'],
    ['LINK : fatal error LNK1104: cannot open file \'C:\\Race\\Binaries\\ThirdParty\\sound.lib\'', undefined],
    ['Racer.cpp(12): error C2065: \'Speed\': undeclared identifier', undefined],
  ])('explains "%s"', (output, help) => {
    const text = visualStudio('C:\\Program Files (x86)').help(`Building\n${output}\nfailed`)
    if (help === undefined) expect(text).toBeUndefined()
    else expect(text).toContain(help)
  })
})

describe('xcode', () => {
  it('explains no failure that Apple\'s tools do not', () => {
    expect(xcode.help('Racer.cpp:12:3: error: use of undeclared identifier')).toBeUndefined()
  })
})
