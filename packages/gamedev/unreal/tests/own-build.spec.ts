/**
 * WASD Engine's own build of Unreal Engine: what a look finds, and how an installation downloads, checks, unpacks,
 * continues, and cleans up, or refuses before it changes anything.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { describe, expect, it } from 'vitest'
import { freeBytes, OwnBuildInstaller, runEngineName, systemTar, type OwnBuildOptions, type OwnBuildProgress } from '../src/own-build.ts'
import { fakeCommands, fakePlatform } from './fake-unreal.ts'
import { going, scratch, writeFiles } from './scratch.ts'

const VERSION = '5.9.0-wasd.1'
const SOURCE = '0123456789abcdef'
const OTHER = 'fedcba9876543210'
const MANIFEST = 'https://example.test/unreal/manifest.json'
const RUNTIME = {
  format: 1, version: VERSION, unreal: '5.9.0', build: '61469031', platform: 'darwin', arch: 'arm64',
  plugins: ['DataRegistry', 'EnhancedInput', 'Paper2D'], runtimePlugins: ['DataRegistry', 'EnhancedInput'], gamePlugins: ['EnhancedInput'], shaderPlugins: [],
}

/** An archive of the stand-in unpacking: the files it holds, as JSON. */
const archive = (files: Readonly<Record<string, string>>): string => JSON.stringify(files)
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const listed = (url: string, text: string): { url: string; bytes: number; sha256: string } => (
  { url, bytes: Buffer.byteLength(text), sha256: sha256(text) }
)

const PARTS = [
  archive({ 'runtime.json': JSON.stringify(RUNTIME), 'Engine/Binaries/Mac/UnrealEditor-Cmd': 'editor' }),
  archive({ 'GameApp/Info.plist': '<plist/>', 'XcodeStandIn/Libraries.app/Contents/Developer/usr/bin/xcrun': 'answers' }),
]
const plugin = (source: string): string => archive({ 'WasdEngine.uplugin': `{"source": "${source}"}` })

/** The files that a manifest lists, by URL, and the manifest. */
function published(options: { readonly source?: string; readonly runtime?: object; readonly manifest?: object } = {}): Map<string, string> {
  const { source = SOURCE } = options
  const parts = options.runtime === undefined ? PARTS : [archive({ 'runtime.json': JSON.stringify(options.runtime) }), PARTS[1]!]
  const files = new Map(parts.map((part, index) => [`https://example.test/unreal/part-${index + 1}.tar.xz`, part]))
  files.set(`https://example.test/unreal/plugin-${source}.tar.xz`, plugin(source))
  const manifest = {
    format: 1, version: VERSION, unreal: '5.9.0',
    artifacts: {
      'darwin-arm64': {
        build: '61469031', files: 4, bytes: 4000,
        parts: [...files].filter(([url]) => url.includes('/part-')).map(([url, text]) => listed(url, text)),
        plugin: { source, ...listed(`https://example.test/unreal/plugin-${source}.tar.xz`, plugin(source)) },
      },
    },
    ...options.manifest,
  }
  files.set(MANIFEST, JSON.stringify(manifest))
  return files
}

/** A network that serves `files`, and the URLs that it was asked for. */
function network(files: ReadonlyMap<string, string>): DownloadHost & { readonly asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    fetch: (url) => {
      asked.push(url)
      const text = files.get(url)
      return Promise.resolve(text === undefined ? new Response('missing', { status: 404 }) : new Response(text))
    },
    rename,
    wait: () => Promise.resolve(),
  }
}

/** Unpack an archive of the stand-in unpacking. */
async function unpack(path: string, folder: string): Promise<void> {
  for (const [name, text] of Object.entries(JSON.parse(await readFile(path, 'utf8')) as Record<string, string>)) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    await writeFile(join(folder, name), text)
  }
}

async function installer(files: ReadonlyMap<string, string>, options: Partial<OwnBuildOptions> = {}): Promise<{
  readonly own: OwnBuildInstaller
  readonly root: string
  readonly folder: string
  readonly asked: string[]
}> {
  const folder = await scratch()
  const platform = fakePlatform('mac', folder)
  const download = network(files)
  const root = join(folder, 'engine')
  const own = new OwnBuildInstaller({
    platform, own: platform.ownBuild!, version: VERSION, manifestUrl: MANIFEST, manifestSha256: '', root, local: undefined, download, unpack,
    freeBytes: () => Promise.resolve(1e12), ...options,
  })
  return { own, root, folder, asked: download.asked }
}

describe('WASD Engine\'s own build of Unreal Engine', () => {
  it('finds no build while none is published', async () => {
    const { own } = await installer(published(), { manifestUrl: '' })
    expect(await own.find(SOURCE)).toEqual({ state: 'unavailable' })
  })

  it('finds the build of a source checkout, with the plugin of this source, before it downloads one', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'runtime.json': JSON.stringify(RUNTIME), [`WasdEngine-${SOURCE}/WasdEngine.uplugin`]: '{}' })
    const { own, asked } = await installer(published(), { local: folder })
    const found = await own.find(SOURCE)
    expect(found).toMatchObject({ state: 'installed', plugin: join(folder, `WasdEngine-${SOURCE}`, 'WasdEngine.uplugin') })
    if (found.state !== 'installed') throw new Error('not installed')
    expect(found.engine).toMatchObject({ root: folder, version: '5.9.0', build: '61469031' })
    expect(found.engine.own).toMatchObject({
      release: VERSION, shaderPlugins: [],
      developerDirs: { Libraries: join(folder, 'XcodeStandIn', 'Libraries.app', 'Contents', 'Developer'), Source: join(folder, 'XcodeStandIn', 'Source.app', 'Contents', 'Developer') },
    })
    expect([...found.engine.own!.runtimePlugins]).toEqual(['DataRegistry', 'EnhancedInput'])
    expect(await own.find(OTHER)).toEqual({
      state: 'failed',
      message: `The Unreal Engine build in ${folder} holds no WASD Engine plugin compiled from this source. Run wasdengine/unreal/build.sh --out <folder> --plugin-only --install packages/gamedev/unreal/runtime.`,
    })
    expect(asked).toEqual([])
  })

  it('refuses a folder whose build is not one for this computer', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'runtime.json': JSON.stringify({ ...RUNTIME, platform: 'win32', arch: 'x64' }) })
    const { own } = await installer(published(), { local: folder })
    await expect(own.find(SOURCE)).rejects.toThrow(`${join(folder, 'runtime.json')} does not describe a build of Unreal Engine for this computer.`)
  })

  it('downloads, checks, and unpacks the build and its plugin, then deletes the older build and the downloads', async () => {
    const { own, root, asked } = await installer(published())
    await writeFiles(root, { '5.9.0-wasd.0/runtime.json': '{}', '5.9.0-wasd.2/runtime.json': '{}', '.part-left': 'left' })
    expect(await own.find(SOURCE)).toEqual({ state: 'downloadable' })
    await own.readManifest(going)
    const total = PARTS.reduce((sum, part) => sum + Buffer.byteLength(part), 0) + Buffer.byteLength(plugin(SOURCE))
    expect(await own.find(SOURCE)).toEqual({ state: 'downloadable', bytes: total })
    const progress: OwnBuildProgress[] = []
    await own.install(SOURCE, step => progress.push(step), going)
    expect(progress[0]).toEqual({ phase: 'downloading', receivedBytes: 0, totalBytes: total })
    expect(progress.at(-2)).toEqual({ phase: 'downloading', receivedBytes: total, totalBytes: total })
    expect(progress.at(-1)).toEqual({ phase: 'extracting' })
    expect(await own.find(SOURCE)).toMatchObject({ state: 'installed', plugin: join(root, VERSION, `WasdEngine-${SOURCE}`, 'WasdEngine.uplugin') })
    // A newer build stays for another copy of the app that uses it.
    expect(await readdir(root)).toEqual(['5.9.0-wasd.1', '5.9.0-wasd.2'])
    expect(asked.filter(url => url === MANIFEST)).toHaveLength(1)
  })

  it('continues from the downloads that finished before', async () => {
    const { own, root, asked } = await installer(published())
    await writeFiles(root, { [`.part-${sha256(PARTS[0]!)}`]: PARTS[0]! })
    await own.install(SOURCE, () => undefined, going)
    expect(asked).toEqual([MANIFEST, 'https://example.test/unreal/part-2.tar.xz', `https://example.test/unreal/plugin-${SOURCE}.tar.xz`])
  })

  it('downloads only the plugin of another source into the build that is there', async () => {
    const first = await installer(published())
    await first.own.install(SOURCE, () => undefined, going)
    const files = published({ source: OTHER })
    const download = network(files)
    const second = new OwnBuildInstaller({
      platform: fakePlatform('mac', first.folder), own: fakePlatform('mac', first.folder).ownBuild!, version: VERSION, manifestUrl: MANIFEST, manifestSha256: '',
      root: first.root, local: undefined, download, unpack, freeBytes: () => Promise.resolve(1e12),
    })
    await second.readManifest(going)
    expect(await second.find(OTHER)).toEqual({ state: 'downloadable', bytes: Buffer.byteLength(plugin(OTHER)) })
    await second.install(OTHER, () => undefined, going)
    expect(download.asked).toEqual([MANIFEST, `https://example.test/unreal/plugin-${OTHER}.tar.xz`])
    expect((await readdir(join(first.root, VERSION))).filter(name => name.startsWith('WasdEngine-'))).toEqual([`WasdEngine-${OTHER}`])
  })

  it('keeps the build that another Host installed meanwhile, and adds the plugin of this source to it', async () => {
    let root = ''
    let installed = false
    const meanwhile = async (path: string, folder: string): Promise<void> => {
      await unpack(path, folder)
      if (installed) return
      installed = true
      await writeFiles(join(root, VERSION), { 'runtime.json': JSON.stringify(RUNTIME), 'Engine/theirs.txt': 'theirs' })
    }
    const made = await installer(published(), { unpack: meanwhile })
    root = made.root
    await made.own.install(SOURCE, () => undefined, going)
    expect(await readFile(join(root, VERSION, 'Engine', 'theirs.txt'), 'utf8')).toBe('theirs')
    expect((await readdir(join(root, VERSION))).sort()).toEqual(['Engine', `WasdEngine-${SOURCE}`, 'runtime.json'])
    expect(await made.own.find(SOURCE)).toMatchObject({ state: 'installed', plugin: join(root, VERSION, `WasdEngine-${SOURCE}`, 'WasdEngine.uplugin') })
    expect(await readdir(root)).toEqual([VERSION])
  })

  it.each([
    ['another version', { manifest: { version: '5.9.0-wasd.7' } }, `lists version 5.9.0-wasd.7, not ${VERSION}`],
    ['no build for this computer', { manifest: { artifacts: {} } }, `WASD Engine's build of Unreal Engine ${VERSION} is not made for this computer yet.`],
    ['a damaged manifest', { manifest: { format: 2 } }, `The manifest of Unreal Engine at ${MANIFEST} is damaged`],
  ])('refuses a manifest of %s', async (_case, options, message) => {
    const { own, root } = await installer(published(options))
    await expect(own.install(SOURCE, () => undefined, going)).rejects.toThrow(message)
    expect(await readdir(root).catch(() => [])).toEqual([])
  })

  it('refuses the plugin of another version of WASD Engine', async () => {
    const { own } = await installer(published({ source: OTHER }))
    await expect(own.install(SOURCE, () => undefined, going)).rejects.toThrow('holds WASD Engine\'s plugin of another version of WASD Engine. Update WASD Engine.')
  })

  it('refuses a download that differs from its manifest, and keeps none of it', async () => {
    const files = published()
    files.set('https://example.test/unreal/part-2.tar.xz', 'other bytes!')
    const { own, root } = await installer(files)
    await expect(own.install(SOURCE, () => undefined, going)).rejects.toThrow('Unreal Engine download')
    expect((await readdir(root)).filter(name => !name.startsWith('.part-'))).toEqual([])
  })

  it('refuses an installation that the disk has no room for', async () => {
    const { own } = await installer(published(), { freeBytes: () => Promise.resolve(1.5e9) })
    await expect(own.install(SOURCE, () => undefined, going))
      .rejects.toThrow(/needs 3 GB free on the disk of .*, which has 2 GB free\. Free up space, then try again\./u)
  })

  it('refuses archives that hold another version of the build', async () => {
    const { own, root } = await installer(published({ runtime: { ...RUNTIME, version: '5.9.0-wasd.0' } }))
    await expect(own.install(SOURCE, () => undefined, going)).rejects.toThrow(`The downloaded build of Unreal Engine is version 5.9.0-wasd.0, not ${VERSION}.`)
    expect((await readdir(root)).filter(name => !name.startsWith('.part-'))).toEqual([])
  })

  it('stops the other archives when one fails to unpack', async () => {
    const failing = (path: string, folder: string): Promise<void> => path.includes(sha256(PARTS[1]!)) ? Promise.reject(new Error('tar failed')) : unpack(path, folder)
    const { own, root } = await installer(published(), { unpack: failing })
    await expect(own.install(SOURCE, () => undefined, going)).rejects.toThrow('tar failed')
    expect((await readdir(root)).filter(name => !name.startsWith('.part-'))).toEqual([])
  })

  it('reads the manifest again after a failure', async () => {
    const files = published()
    const manifest = files.get(MANIFEST)!
    files.delete(MANIFEST)
    const { own } = await installer(files)
    await expect(own.readManifest(going)).rejects.toThrow()
    files.set(MANIFEST, manifest)
    await own.readManifest(going)
    expect(await own.find(SOURCE)).toMatchObject({ state: 'downloadable', bytes: expect.any(Number) as number })
  })

  it.skipIf(process.platform === 'win32')('unpacks with the system\'s tar', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'in/Engine/a.txt': 'a' })
    execFileSync('/usr/bin/tar', ['-cf', join(folder, 'a.tar'), '-C', join(folder, 'in'), 'Engine'])
    await mkdir(join(folder, 'out'))
    const tar = systemTar(await fakeCommands(folder), '/usr/bin/tar', 60_000)
    await tar(join(folder, 'a.tar'), join(folder, 'out'), going)
    expect(await readFile(join(folder, 'out', 'Engine', 'a.txt'), 'utf8')).toBe('a')
    await expect(tar(join(folder, 'missing.tar'), join(folder, 'out'), going)).rejects.toThrow('Unpacking Unreal Engine failed: ')
  })

  it('tells the free bytes of a folder\'s disk', async () => {
    expect(await freeBytes(tmpdir())).toBeGreaterThan(0)
  })

  it('names the build as a fork of Unreal Engine, and an installed engine as it reports itself', async () => {
    const folder = await scratch()
    const engine = { platform: fakePlatform('mac', folder), root: folder, version: '5.9.0', build: '61469031' }
    const own = { release: VERSION, plugins: new Set<string>(), runtimePlugins: new Set<string>(), gamePlugins: new Set<string>(), shaderPlugins: [], developerDirs: { Libraries: '', Source: '' } }
    expect(runEngineName({ ...engine, own }, 'Unreal Engine 5.9.0'))
      .toBe('Unreal Engine 5.9.0 in WASD Engine\'s own build, a fork of Unreal Engine maintained independently of Epic Games')
    expect(runEngineName(engine, 'Unreal Engine 5.9.0')).toBe('Unreal Engine 5.9.0')
  })
})
