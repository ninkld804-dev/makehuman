/** The Desktop app ships its platform's Git runtime in the `@deepseek-ai/dsh-git-runtime` package, checked against its manifest. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localMacOSPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import { applyWasdengineGit, GIT_ASAR_UNPACK } from '../scripts/wasdengine-builder-config.mjs'
import { GIT_MANIFEST_URL, GIT_RUNTIME, stageGitRuntime } from '../scripts/wasdengine-git.ts'
import { WASDENGINE_PINNED_RUNTIMES } from '../scripts/wasdengine-runtime-signing.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const TARGET = { platform: 'darwin', arch: 'arm64' }
const ARCHIVE = 'git-9.9-test-darwin-arm64.tar.gz'
/** A runtime in miniature; its programs are archived without execute permission, which staging restores. */
const FILES: Readonly<Record<string, string>> = {
  'bin/git': '#!/bin/sh\n',
  'bin/git-upload-pack': '#!/bin/sh\n',
  'libexec/git-core/git-remote-https': '#!/bin/sh\n',
  'share/git-core/templates/description': 'Unnamed repository',
  'COPYING': 'GPL-2.0',
}

let root: string
let server: Server | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wasd-git-'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  if (server !== undefined) await new Promise(resolve => server?.close(resolve))
  server = undefined
  await rm(root, { recursive: true, force: true })
})

function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Write a release folder as `wasdengine/git/build.sh --out` does, with one darwin-arm64 archive. */
async function release(change: {
  readonly record?: object
  readonly artifact?: object
  readonly files?: Readonly<Record<string, string>>
} = {}): Promise<string> {
  const out = join(root, 'out')
  const stage = join(root, 'stage')
  await mkdir(out, { recursive: true })
  const files = change.files ?? FILES
  for (const [name, data] of Object.entries(files)) {
    await mkdir(dirname(join(stage, name)), { recursive: true })
    await writeFile(join(stage, name), data)
    await chmod(join(stage, name), 0o644)
  }
  await writeFile(join(stage, 'runtime.json'), JSON.stringify({
    format: 1, version: '9.9-test', git: '2.56.1', platform: 'darwin', arch: 'arm64', executable: 'bin/git',
    sha256: Object.fromEntries(Object.entries(FILES).map(([name, data]) => [name, sha256(data)])), ...change.record,
  }))
  execFileSync('tar', ['-czf', join(out, ARCHIVE), '-C', stage, ...Object.keys(files), 'runtime.json'])
  const archive = await readFile(join(out, ARCHIVE))
  await writeFile(join(out, 'manifest.json'), JSON.stringify({
    format: 1, version: '9.9-test', git: '2.56.1',
    artifacts: {
      'darwin-arm64': {
        url: `https://github.com/WASDEngine/WASD-Engine/releases/download/git-9.9-test/${ARCHIVE}`,
        bytes: archive.length, sha256: sha256(archive), ...change.artifact,
      },
    },
  }))
  return out
}

/** Write a prepared dsh tree that holds the Git runtime package. */
async function dshTree(): Promise<string> {
  const plugin = join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-git-runtime')
  await mkdir(plugin, { recursive: true })
  await writeFile(join(plugin, 'package.json'), '{"name":"@deepseek-ai/dsh-git-runtime"}')
  return join(root, 'dsh')
}

function shipped(dsh: string): string {
  return join(dsh, 'node_modules', '@deepseek-ai', 'dsh-git-runtime', 'runtime')
}

posix('Git staging', () => {
  it('ships a local build in the package, with executable programs and nothing else left behind', async () => {
    const dsh = await dshTree()
    const directory = join(shipped(dsh), 'darwin-arm64')
    expect(await stageGitRuntime(dsh, TARGET, { WASD_GIT_DIR: await release() })).toEqual({ version: '9.9-test', directory })
    expect(await readdir(shipped(dsh))).toEqual(['darwin-arm64'])
    expect((await readdir(directory)).sort()).toEqual(['COPYING', 'bin', 'libexec', 'runtime.json', 'share'])
    for (const program of ['bin/git', 'bin/git-upload-pack', 'libexec/git-core/git-remote-https']) {
      expect((await stat(join(directory, program))).mode & 0o111).not.toBe(0)
    }
    expect((await stat(join(directory, 'share', 'git-core', 'templates', 'description'))).mode & 0o111).toBe(0)
    expect(JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))).toMatchObject({ version: '9.9-test', git: '2.56.1', executable: 'bin/git' })
  })

  it('downloads the archive the manifest names, relative to the manifest URL', async () => {
    const out = await release({ artifact: { url: ARCHIVE } })
    server = createServer((request, response) => {
      let name: string | undefined
      if (request.url === '/manifest.json') name = 'manifest.json'
      else if (request.url === `/${ARCHIVE}`) name = ARCHIVE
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
    expect(await stageGitRuntime(dsh, TARGET, { WASD_GIT_MANIFEST_URL: `${base}/manifest.json` }))
      .toEqual({ version: '9.9-test', directory: join(shipped(dsh), 'darwin-arm64') })
    await expect(stageGitRuntime(dsh, TARGET, { WASD_GIT_MANIFEST_URL: `${base}/missing.json` }))
      .rejects.toThrow(/answered HTTP 404\. .*WASD_GIT_DIR.*WASD_GIT_BUNDLE=0/u)
  })

  it('ships nothing for a platform the manifest has no build for, or with WASD_GIT_BUNDLE=0', async () => {
    const dsh = await dshTree()
    const out = await release()
    expect(await stageGitRuntime(dsh, { platform: 'linux', arch: 'x64' }, { WASD_GIT_DIR: out })).toBeUndefined()
    expect(await stageGitRuntime(dsh, TARGET, { WASD_GIT_DIR: out, WASD_GIT_BUNDLE: '0' })).toBeUndefined()
    await expect(stat(shipped(dsh))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects an archive or runtime that does not match its manifest or its runtime.json, and leaves no runtime behind', async () => {
    const cases: readonly (readonly [Parameters<typeof release>[0], RegExp])[] = [
      [{ artifact: { sha256: '0'.repeat(64) } }, /does not match the SHA-256 its manifest lists/u],
      [{ artifact: { bytes: 1 } }, /larger than the 1 bytes its manifest lists/u],
      [{ record: { version: '9.8-test' } }, /does not describe 9\.9-test for darwin-arm64/u],
      [{ record: { git: '2.56.0' } }, /does not describe 9\.9-test for darwin-arm64/u],
      [{ record: { arch: 'x64' } }, /does not describe 9\.9-test for darwin-arm64/u],
      [{ record: { executable: 7 } }, /does not describe 9\.9-test for darwin-arm64/u],
      [{ files: { ...FILES, 'bin/git-extra': 'extra' } }, /does not hold exactly the files its runtime\.json lists \(unlisted: bin\/git-extra; missing: none\)/u],
      [{ files: { ...FILES, 'COPYING': 'changed' } }, /Git COPYING does not match the SHA-256 its runtime\.json lists/u],
      [{ record: { executable: 'cmd/git.exe' } }, /names cmd\/git\.exe, which it does not hold/u],
    ]
    for (const [change, message] of cases) {
      const dsh = await dshTree()
      await expect(stageGitRuntime(dsh, TARGET, { WASD_GIT_DIR: await release(change) })).rejects.toThrow(message)
      expect(await readdir(shipped(dsh))).toEqual([])
      await rm(root, { recursive: true, force: true })
      await mkdir(root)
    }
  })

  it('rejects an unreadable or invalid manifest and a tree without the Git runtime package', async () => {
    const out = await release()
    await expect(stageGitRuntime(join(root, 'empty'), TARGET, { WASD_GIT_DIR: out })).rejects.toThrow('has no @deepseek-ai/dsh-git-runtime package')
    await expect(stageGitRuntime(await dshTree(), TARGET, { WASD_GIT_DIR: join(root, 'none') })).rejects.toThrow('cannot read the Git manifest')
    await writeFile(join(out, 'manifest.json'), JSON.stringify({ format: 1, version: '9.9-test', gimp: '3.2.8', artifacts: {} }))
    await expect(stageGitRuntime(await dshTree(), TARGET, { WASD_GIT_DIR: out })).rejects.toThrow('is not a format 1 runtime manifest')
  })
})

describe('Git packaging hooks', () => {
  it('keeps the shipped runtime outside app.asar in the ordinary release entry', async () => {
    expect(applyWasdengineGit({ asarUnpack: ['first'] })).toEqual({ asarUnpack: ['first', GIT_ASAR_UNPACK] })
    expect(GIT_ASAR_UNPACK).toBe('**/node_modules/@deepseek-ai/dsh-git-runtime/runtime/**/*')
    const environment = { ...localMacOSPackageEnvironment({}), DSH_DESKTOP_TARGET_PLATFORM: 'darwin', DSH_DESKTOP_TARGET_ARCH: 'arm64' }
    for (const [name, value] of Object.entries(environment)) if (value !== undefined) vi.stubEnv(name, value)
    try {
      const { default: createReleaseConfig } = await import('../electron-builder.config.mjs')
      expect(createReleaseConfig().asarUnpack).toEqual(expect.arrayContaining([GIT_ASAR_UNPACK]))
    } finally { vi.unstubAllEnvs() }
  })

  it('stages into the folder the Git resolver reads, from the release that build.sh builds by default', async () => {
    const resolver = await readFile(new URL('../../../packages/gamedev/git-runtime/src/index.ts', import.meta.url), 'utf8')
    const root = /export function shippedGitRuntimeRoot\(\): string \{\n[^}]*app\.asar\.unpacked[^}]*, 'runtime'\)\n\}/u
    expect(root.test(resolver)).toBe(true)
    const build = await readFile(new URL('../../../wasdengine/git/build.sh', import.meta.url), 'utf8')
    const version = /^version=(\S+)$/mu.exec(build)?.[1]
    expect(GIT_RUNTIME.version).toBe(version)
    expect(GIT_MANIFEST_URL).toBe(`https://github.com/WASDEngine/WASD-Engine/releases/download/git-${String(version)}/manifest.json`)
  })

  it('stays out of packaging until a published release pins it, and is staged and checked together with its pin', async () => {
    const prepare = await readFile(new URL('../scripts/prepare-dsh.ts', import.meta.url), 'utf8')
    const staged = prepare.includes("'runtime:git', () => stageGitRuntime(DSH_OUTPUT_ROOT, target)")
    const pinned = WASDENGINE_PINNED_RUNTIMES.includes(GIT_RUNTIME)
    expect({ staged, pinned }).toEqual(GIT_RUNTIME.manifestSha256 === '' ? { staged: false, pinned: false } : { staged: true, pinned: true })
    if (GIT_RUNTIME.manifestSha256 !== '') {
      expect(GIT_RUNTIME.manifestSha256).toMatch(/^[0-9a-f]{64}$/u)
      const staging = prepare.indexOf("'runtime:git', () => stageGitRuntime(DSH_OUTPUT_ROOT, target)")
      expect(staging).toBeGreaterThan(prepare.indexOf("'runtime:blender'"))
      expect(staging).toBeLessThan(prepare.indexOf("'runtime:wasdengine-pins'"))
      expect(staging).toBeLessThan(prepare.indexOf("'sign:dsh-native'"))
    }
  })
})
