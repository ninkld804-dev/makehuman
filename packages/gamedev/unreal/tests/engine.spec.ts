import { chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { findEngine, type EngineFound } from '../src/engine.ts'
import type { UnrealPlatform } from '../src/platform.ts'
import { fakePlatform, type FakeSystem } from './fake-unreal.ts'
import { scratch, writeFiles } from './scratch.ts'

const version = (fields: object = {}): string => JSON.stringify({ MajorVersion: 5, MinorVersion: 9, PatchVersion: 1, BuildId: '61469031', ...fields })

const log = (...lines: readonly object[]): string => `${lines.map(line => JSON.stringify(line)).join('\n')}\n`

describe.each<[FakeSystem, string, string, string]>([
  [
    'mac', 'Engine/Binaries/Mac/UnrealEditor.version', 'home/Library/Application Support/com.epicgames.eglv2/installations.jsonl',
    'home/Library/Application Support/Epic/UnrealEngineLauncher/LauncherInstalled.dat',
  ],
  [
    'windows', 'Engine/Binaries/Win64/UnrealEditor.version', 'home/AppData/Local/com.epicgames.eglv2/installations.jsonl',
    'ProgramData/Epic/UnrealEngineLauncher/LauncherInstalled.dat',
  ],
])('findEngine on %s', (system, VERSION_FILE, CURRENT_LOG, EARLIER_LIST) => {
  /** A computer whose folders are empty. */
  async function computer(): Promise<{ readonly folder: string; readonly installFolder: string; readonly platform: UnrealPlatform }> {
    const folder = await scratch()
    const installFolder = join(folder, 'Epic Games')
    return { folder, installFolder, platform: { ...fakePlatform(system, folder), installFolder } }
  }

  const find = async ({ platform }: { readonly platform: UnrealPlatform }, root = ''): Promise<EngineFound> => await findEngine({ version: '5.9', root }, platform)

  it('finds nothing on a computer without Unreal Engine', async () => {
    expect(await find(await computer())).toBeUndefined()
  })

  it('finds the engine in the usual folder', async () => {
    const search = await computer()
    await writeFiles(search.installFolder, { [`UE_5.9/${VERSION_FILE}`]: version() })
    expect(await find(search)).toEqual({ engine: { platform: search.platform, root: join(search.installFolder, 'UE_5.9'), version: '5.9.1', build: '61469031' } })
  })

  it('refuses another release, a version file without a build, and one that is no JSON object', async () => {
    const search = await computer()
    for (const text of [version({ MinorVersion: 8 }), version({ BuildId: undefined }), '{', 'null', '7']) {
      await writeFiles(search.installFolder, { [`UE_5.9/${VERSION_FILE}`]: text })
      expect(await find(search)).toBeUndefined()
    }
    await writeFiles(search.installFolder, { [`UE_5.9/${VERSION_FILE}`]: version({ PatchVersion: undefined }) })
    expect(await find(search)).toMatchObject({ engine: { version: '5.9.0' } })
  })

  it('looks in the configured folder alone when one is set', async () => {
    const search = await computer()
    await writeFiles(search.installFolder, { [`UE_5.9/${VERSION_FILE}`]: version() })
    const root = join(search.folder, 'own')
    expect(await find(search, root)).toBeUndefined()
    await writeFiles(root, { [VERSION_FILE]: version({ BuildId: 'own' }) })
    expect(await find(search, root)).toEqual({ engine: { platform: search.platform, root, version: '5.9.1', build: 'own' } })
  })

  it('finds the folder that the current launcher installed into, by its last line about an installation', async () => {
    const search = await computer()
    const chosen = join(search.folder, 'Games', 'UE_5.9')
    const line = { installationId: 'a', artifactId: 'UE_5.9', dir: chosen, complete: true }
    await writeFiles(search.folder, {
      [CURRENT_LOG]: `${log({ ...line, complete: false }, { ...line, installationId: 'b', dir: '/elsewhere', artifactId: 'UE_5.8' }, { ...line, installationId: 7 })}not json\n${log(line)}`,
    })
    expect(await find(search)).toBeUndefined()
    await writeFiles(chosen, { [VERSION_FILE]: version() })
    expect(await find(search)).toMatchObject({ engine: { root: chosen } })
  })

  it('reads the backup of the launcher\'s log while the log is absent', async () => {
    const search = await computer()
    const chosen = join(search.folder, 'UE_5.9')
    await writeFiles(chosen, { [VERSION_FILE]: version() })
    await writeFiles(search.folder, { [`${CURRENT_LOG}.prev`]: log({ installationId: 'a', artifactId: 'UE_5.9', dir: chosen, complete: true }) })
    expect(await find(search)).toMatchObject({ engine: { root: chosen } })
  })

  it('says that the launcher still installs the engine, and forgets a removed one or a part of one', async () => {
    const search = await computer()
    const usual = join(search.installFolder, 'UE_5.9')
    const line = { installationId: 'a', artifactId: 'UE_5.9', dir: usual, complete: false, parentInstallationId: '' }
    await writeFiles(search.folder, { [CURRENT_LOG]: log(line) })
    // The editor's files come before the installation is complete, and cannot run yet.
    await writeFiles(usual, { [VERSION_FILE]: version() })
    expect(await find(search)).toBe('installing')
    await writeFiles(search.folder, { [CURRENT_LOG]: log(line, { ...line, deleted: true }, { ...line, installationId: 'b', parentInstallationId: 'a' }) })
    expect(await find(search)).toMatchObject({ engine: { root: usual } })
    // The launcher may write the usual folder in letters of another case, and with a slash at its end.
    await writeFiles(search.folder, { [CURRENT_LOG]: log({ ...line, dir: `${join(search.installFolder, 'ue_5.9')}/` }) })
    expect(await find(search)).toBe('installing')
  })

  it('finds the folder that the earlier launcher lists', async () => {
    const search = await computer()
    const chosen = join(search.folder, 'Old', 'UE_5.9')
    await writeFiles(chosen, { [VERSION_FILE]: version() })
    const list = { InstallationList: [{ AppName: 'UE_5.8', InstallLocation: '/elsewhere' }, { AppName: 'UE_5.9' }, { AppName: 'UE_5.9', InstallLocation: chosen }] }
    await writeFiles(search.folder, { [EARLIER_LIST]: JSON.stringify(list) })
    expect(await find(search)).toMatchObject({ engine: { root: chosen } })
    await writeFiles(search.folder, { [EARLIER_LIST]: '{"InstallationList": "broken"}' })
    expect(await find(search)).toBeUndefined()
  })

  it('skips a list that it may not read, and reports one that is broken in another way', async () => {
    const search = await computer()
    await writeFiles(search.folder, { [CURRENT_LOG]: 'secret' })
    await chmod(join(search.folder, CURRENT_LOG), 0)
    onTestFinished(() => chmod(join(search.folder, CURRENT_LOG), 0o600))
    expect(await find(search)).toBeUndefined()
    await writeFiles(search.folder, { [`${EARLIER_LIST}/inside`]: 'a folder where the list should be' })
    await expect(find(search)).rejects.toMatchObject({ code: 'EISDIR' })
  })
})
