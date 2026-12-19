/**
 * The LibGodot release that the Godot plugin downloads is the one that the end-to-end suites stage and that the Windows
 * packaging workflow checks before a Desktop release, and both read it against its manifest.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIBGODOT_MANIFEST_URL, LIBGODOT_RUNTIME, libGodotReleaseProblems, stageLibGodotRuntime } from '../scripts/wasdengine-libgodot.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const TARGET = { platform: 'linux', arch: 'x64' }
const ARCHIVE = archiveName('linux-x64')
const RUNNER = '#!/bin/sh\n'
const LIBRARY = 'library bytes'

let root: string
let server: Server | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wasd-libgodot-'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  if (server !== undefined) await new Promise(resolve => server?.close(resolve))
  server = undefined
  await rm(root, { recursive: true, force: true })
})

function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function archiveName(key: string): string {
  return `libgodot-9.9-test-${key}.tar.gz`
}

/** Write a release folder as `wasdengine/libgodot/build.sh --out` does, with an archive for each `<platform>-<arch>`. */
async function release(
  change: { readonly record?: object; readonly artifact?: object } = {}, keys: readonly string[] = ['linux-x64'],
): Promise<string> {
  const out = join(root, 'out')
  const stage = join(root, 'stage')
  await mkdir(out, { recursive: true })
  await mkdir(stage, { recursive: true })
  await writeFile(join(stage, 'godot_runner'), RUNNER, { mode: 0o644 })
  await writeFile(join(stage, 'libgodot.so'), LIBRARY)
  const artifacts: Record<string, object> = {}
  for (const key of keys) {
    const [platform, arch] = key.split('-')
    await writeFile(join(stage, 'runtime.json'), JSON.stringify({
      format: 1, version: '9.9-test', godot: '4.7.2-stable', platform, arch, runner: 'godot_runner',
      library: 'libgodot.so', sha256: { godot_runner: sha256(RUNNER), 'libgodot.so': sha256(LIBRARY) }, ...change.record,
    }))
    execFileSync('tar', ['-czf', join(out, archiveName(key)), '-C', stage, 'godot_runner', 'libgodot.so', 'runtime.json'])
    const archive = await readFile(join(out, archiveName(key)))
    artifacts[key] = {
      url: `https://github.com/WASDEngine/WASD-Engine/releases/download/libgodot-9.9-test/${archiveName(key)}`,
      bytes: archive.length, sha256: sha256(archive), runner: 'godot_runner', library: 'libgodot.so', ...change.artifact,
    }
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify({ format: 1, version: '9.9-test', godot: '4.7.2-stable', artifacts }))
  return out
}

/** Write a tree that holds the Godot plugin package. */
async function dshTree(): Promise<string> {
  const plugin = join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-godot')
  await mkdir(plugin, { recursive: true })
  await writeFile(join(plugin, 'package.json'), '{"name":"@deepseek-ai/dsh-godot"}')
  return join(root, 'dsh')
}

function staged(dsh: string): string {
  return join(dsh, 'node_modules', '@deepseek-ai', 'dsh-godot', 'libgodot')
}

posix('LibGodot staging', () => {
  it('puts a local build into the Godot plugin package, with an executable runner and nothing else left behind', async () => {
    const dsh = await dshTree()
    const directory = join(staged(dsh), 'linux-x64')
    expect(await stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_DIR: await release() })).toEqual({ version: '9.9-test', directory })
    expect(await readdir(staged(dsh))).toEqual(['linux-x64'])
    expect((await readdir(directory)).sort()).toEqual(['godot_runner', 'libgodot.so', 'runtime.json'])
    expect((await stat(join(directory, 'godot_runner'))).mode & 0o111).not.toBe(0)
    expect(JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))).toMatchObject({
      format: 1, version: '9.9-test', platform: 'linux', arch: 'x64', runner: 'godot_runner', library: 'libgodot.so',
    })
  })

  it('downloads the archive the manifest names, relative to the manifest URL', async () => {
    const out = await release({ artifact: { url: ARCHIVE } })
    server = createServer((request, response) => {
      const name = request.url === '/manifest.json' ? 'manifest.json' : request.url === `/${ARCHIVE}` ? ARCHIVE : undefined
      if (name === undefined) {
        response.writeHead(404).end()
        return
      }
      void readFile(join(out, name)).then(body => response.end(body))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    const base = `http://127.0.0.1:${String(address.port)}`
    const dsh = await dshTree()
    expect(await stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_MANIFEST_URL: `${base}/manifest.json` }))
      .toEqual({ version: '9.9-test', directory: join(staged(dsh), 'linux-x64') })
    await expect(stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_MANIFEST_URL: `${base}/missing.json` }))
      .rejects.toThrow(/answered HTTP 404\. Publish the runtime .*, or set WASD_LIBGODOT_DIR/u)
    // A manifest URL that replaces the default is checked against the SHA-256 given with it.
    const pinned = createHash('sha256').update(await readFile(join(out, 'manifest.json'))).digest('hex')
    expect(await stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_MANIFEST_URL: `${base}/manifest.json`, WASD_LIBGODOT_MANIFEST_SHA256: pinned }))
      .toEqual({ version: '9.9-test', directory: join(staged(dsh), 'linux-x64') })
    await expect(stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_MANIFEST_URL: `${base}/manifest.json`, WASD_LIBGODOT_MANIFEST_SHA256: '0'.repeat(64) }))
      .rejects.toThrow(`has SHA-256 ${pinned}, not the pinned ${'0'.repeat(64)}`)
  })

  it('downloads manifests over HTTPS only, or plain HTTP from this computer', async () => {
    const dsh = await dshTree()
    await expect(stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_MANIFEST_URL: 'http://example.com/manifest.json' }))
      .rejects.toThrow('desktop runtime: the LibGodot manifest http://example.com/manifest.json must be an HTTPS URL')
  })

  it('leaves the package as it is for a platform the manifest has no build for', async () => {
    const dsh = await dshTree()
    expect(await stageLibGodotRuntime(dsh, { platform: 'darwin', arch: 'x64' }, { WASD_LIBGODOT_DIR: await release() })).toBeUndefined()
    await expect(stat(staged(dsh))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects an archive or runtime that does not match its manifest, and leaves no runtime behind', async () => {
    const cases: readonly (readonly [object, RegExp])[] = [
      [{ artifact: { sha256: '0'.repeat(64) } }, /does not match the SHA-256 its manifest lists/u],
      [{ artifact: { bytes: 1 } }, /larger than the 1 bytes its manifest lists/u],
      [{ record: { version: '9.8-test' } }, /does not describe 9\.9-test for linux-x64/u],
      [{ record: { arch: 'arm64' } }, /does not describe 9\.9-test for linux-x64/u],
      [{ record: { sha256: { godot_runner: '0'.repeat(64), 'libgodot.so': sha256(LIBRARY) } } }, /godot_runner does not match the SHA-256 its runtime\.json lists/u],
    ]
    for (const [change, message] of cases) {
      const dsh = await dshTree()
      await expect(stageLibGodotRuntime(dsh, TARGET, { WASD_LIBGODOT_DIR: await release(change) })).rejects.toThrow(message)
      expect(await readdir(staged(dsh))).toEqual([])
      await rm(root, { recursive: true, force: true })
      await mkdir(root)
    }
  })

  it('rejects an unreadable or invalid manifest and a tree without the Godot plugin', async () => {
    const out = await release()
    await expect(stageLibGodotRuntime(join(root, 'empty'), TARGET, { WASD_LIBGODOT_DIR: out })).rejects.toThrow('has no @deepseek-ai/dsh-godot package')
    await expect(stageLibGodotRuntime(await dshTree(), TARGET, { WASD_LIBGODOT_DIR: join(root, 'none') })).rejects.toThrow('cannot read the LibGodot manifest')
    await writeFile(join(out, 'manifest.json'), JSON.stringify({ format: 2, version: '9.9-test', godot: '4.7.2-stable', artifacts: {} }))
    await expect(stageLibGodotRuntime(await dshTree(), TARGET, { WASD_LIBGODOT_DIR: out })).rejects.toThrow('is not a format 1 runtime manifest')
  })
})

posix('the check of the LibGodot release', () => {
  const KEYS = ['darwin-arm64', 'win32-x64']

  /** Run the check with its temporary files in a folder of the test, which it must leave empty. */
  async function problems(env?: NodeJS.ProcessEnv): Promise<string[]> {
    const temporary = join(root, 'temporary')
    await mkdir(temporary, { recursive: true })
    vi.stubEnv('TMPDIR', temporary)
    const found = await libGodotReleaseProblems(env)
    expect(await readdir(temporary)).toEqual([])
    return found
  }

  it('finds no problem in a release that installs on macOS arm64 and Windows x64', async () => {
    expect(await problems({ WASD_LIBGODOT_DIR: await release({}, KEYS) })).toEqual([])
  })

  it('names each of those platforms without a build or with an archive that does not match the manifest', async () => {
    expect(await problems({ WASD_LIBGODOT_DIR: await release({}, ['darwin-arm64', 'linux-x64']) }))
      .toEqual(['desktop runtime: the LibGodot release has no win32-x64 build'])
    expect(await problems({ WASD_LIBGODOT_DIR: await release({ artifact: { sha256: '0'.repeat(64) } }, KEYS) }))
      .toEqual(KEYS.map(key => expect.stringContaining(`${archiveName(key)} does not match the SHA-256 its manifest lists`) as string))
  })

  it('reads the pinned release whatever the environment names, and names a missing or another manifest once', async () => {
    vi.stubEnv('WASD_LIBGODOT_DIR', await release({}, KEYS))
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response('missing', { status: 404 })))
    expect(await problems()).toEqual([expect.stringContaining(`${LIBGODOT_MANIFEST_URL} answered HTTP 404`)])
    fetched.mockImplementation(() => Promise.resolve(new Response('{}')))
    expect(await problems()).toEqual([
      expect.stringContaining(`${LIBGODOT_MANIFEST_URL} has SHA-256 ${sha256('{}')}, not the pinned ${LIBGODOT_RUNTIME.manifestSha256}`),
    ])
  })
})

it('the Godot plugin downloads the release that the end-to-end suites and the release check read', async () => {
  const plugin = await readFile(new URL('../../../packages/gamedev/godot/src/index.ts', import.meta.url), 'utf8')
  const defaults = ['runtimeVersion', 'runtimeManifestUrl', 'runtimeManifestSha256']
    .map(field => new RegExp(String.raw`^ +${field}: z\.string\(\).*\.default\('([^']+)'\),$`, 'mu').exec(plugin)?.[1])
  expect(defaults).toEqual([LIBGODOT_RUNTIME.version, LIBGODOT_MANIFEST_URL, LIBGODOT_RUNTIME.manifestSha256])
})
