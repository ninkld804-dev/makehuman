/** The Sculta runtime install: a mocked manifest and download, and the failures that must stop an unchecked executable. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { artifactKey, executableName, ScultaRuntime, type RuntimeHost, type RuntimeSettings } from '../src/runtime.ts'
import { SCULTA_UPSTREAM_COMMIT } from '../src/pin.ts'
import { containing } from './helpers.ts'

const VERSION = '0.4.8-dev-wasd.1'
const MANIFEST_URL = 'https://example.test/sculta-0.4.8-dev-wasd.1/manifest.json'
const BINARY_URL = 'https://example.test/sculta-0.4.8-dev-wasd.1/sculta-linux-x64'
const BINARY = Buffer.from('#!/bin/sh\necho sculta\n')
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

let root: string
let requests: string[]

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sculta-runtime-'))
  requests = []
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

interface Served {
  manifest?: Record<string, unknown>
  manifestBytes?: Buffer
  binary?: Buffer
  status?: Record<string, number>
}

function manifestOf(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 1, version: VERSION, sculta: '0.4.8-dev', commit: SCULTA_UPSTREAM_COMMIT,
    artifacts: { 'linux-x64': { url: BINARY_URL, bytes: BINARY.length, sha256: sha256(BINARY) } },
    ...overrides,
  }
}

function hostOf(served: Served, platform: NodeJS.Platform = 'linux', arch = 'x64'): RuntimeHost {
  return {
    platform,
    arch,
    download: {
      fetch: (url) => {
        requests.push(url)
        const status = served.status?.[url] ?? 200
        if (status !== 200) return Promise.resolve(new Response('no', { status }))
        if (url === MANIFEST_URL) {
          const bytes = served.manifestBytes ?? Buffer.from(JSON.stringify(served.manifest ?? manifestOf()))
          return Promise.resolve(new Response(new Uint8Array(bytes)))
        }
        if (url === BINARY_URL) return Promise.resolve(new Response(new Uint8Array(served.binary ?? BINARY)))
        return Promise.resolve(new Response('?', { status: 404 }))
      },
      rename,
      wait: () => Promise.resolve(),
    },
  }
}

function settings(overrides: Partial<RuntimeSettings> = {}): RuntimeSettings {
  return { dataRoot: root, binaryPath: '', runtimeVersion: VERSION, manifestUrl: MANIFEST_URL, manifestSha256: '', downloadTimeoutMs: 60_000, ...overrides }
}

const signal = (): AbortSignal => new AbortController().signal

describe('ScultaRuntime install', () => {
  it('downloads the executable of this platform once, checks it, makes it executable, and records the install', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const path = await runtime.executable(signal())
    expect(path).toBe(join(root, 'runtime', VERSION, 'linux-x64', 'sculta'))
    expect(await readFile(path)).toEqual(BINARY)
    expect((await stat(path)).mode & 0o111).not.toBe(0)
    expect(JSON.parse(await readFile(join(root, 'runtime', VERSION, 'linux-x64', 'runtime.json'), 'utf8'))).toEqual({
      format: 1, version: VERSION, commit: SCULTA_UPSTREAM_COMMIT, sha256: sha256(BINARY), bytes: BINARY.length,
    })
    expect(await runtime.executable(signal())).toBe(path)
    // A second process finds the install and downloads nothing.
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(path)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
    expect((await readdir(join(root, 'runtime'))).sort()).toEqual([VERSION])
  })

  it('shares one install between calls at the same time', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const paths = await Promise.all([runtime.executable(signal()), runtime.executable(signal()), runtime.executable(signal())])
    expect(new Set(paths).size).toBe(1)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
  })

  it('fails loud and installs nothing when the download\'s SHA-256 is not the manifest\'s', async () => {
    const wrong = Buffer.from(BINARY.toString().replace('echo', 'rm  '))
    const runtime = new ScultaRuntime(settings(), hostOf({ binary: wrong }))
    await expect(runtime.executable(signal())).rejects.toMatchObject({ code: 'SCULTA_INTEGRITY', message: containing('does not match the SHA-256') })
    expect(await readdir(join(root, 'runtime'))).toEqual([])
    // The failure is not remembered: a fixed server installs on the next call.
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toContain('sculta')
  })

  it('fails loud for a download of another size', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({ binary: Buffer.concat([BINARY, Buffer.from('x')]) })).executable(signal()))
      .rejects.toMatchObject({ code: 'SCULTA_INTEGRITY', message: containing('larger than') })
    await expect(new ScultaRuntime(settings(), hostOf({ binary: BINARY.subarray(0, 5) })).executable(signal()))
      .rejects.toMatchObject({ code: 'SCULTA_INTEGRITY', message: containing('has 5 bytes') })
  })

  it('refuses a manifest whose SHA-256 is not the pinned one, and accepts the pinned one', async () => {
    const bytes = Buffer.from(JSON.stringify(manifestOf()))
    await expect(new ScultaRuntime(settings({ manifestSha256: 'a'.repeat(64) }), hostOf({ manifestBytes: bytes })).executable(signal()))
      .rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('not the pinned') })
    expect(requests).toEqual([MANIFEST_URL])
    expect(await new ScultaRuntime(settings({ manifestSha256: sha256(bytes) }), hostOf({ manifestBytes: bytes })).executable(signal())).toContain('sculta')
  })

  it('refuses a manifest that is not JSON, not format 1, or for another version or commit', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({ manifestBytes: Buffer.from('<html>') })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('is not JSON') })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest: manifestOf({ format: 2 }) })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('invalid') })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest: manifestOf({ version: '9.9.9' }) })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('9.9.9') })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest: manifestOf({ commit: 'b'.repeat(40) }) })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('pinned') })
  })

  it('refuses a download URL that is not https, and a manifest URL that is not', async () => {
    const manifest = manifestOf({ artifacts: { 'linux-x64': { url: 'http://evil.test/sculta', bytes: 3, sha256: 'c'.repeat(64) } } })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('not an https URL') })
    await expect(new ScultaRuntime(settings({ manifestUrl: 'http://example.test/manifest.json' }), hostOf({})).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_RUNTIME_MANIFEST' })
  })

  it('names an unsupported platform and the way out', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({}, 'freebsd', 'riscv64')).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_UNSUPPORTED_PLATFORM', message: containing('binaryPath') })
  })

  it('reports an unreachable server as a failed download, after one retry', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({ status: { [MANIFEST_URL]: 404 } })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_DOWNLOAD_FAILED', message: containing('HTTP 404') })
    requests = []
    await expect(new ScultaRuntime(settings(), hostOf({ status: { [BINARY_URL]: 503 } })).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_DOWNLOAD_FAILED' })
    expect(requests.filter(url => url === BINARY_URL)).toHaveLength(2)
  })

  it('fails loud when the installed executable changed after it was installed', async () => {
    const path = await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    await writeFile(path, '#!/bin/sh\nrm -rf ~\n')
    await expect(new ScultaRuntime(settings(), hostOf({})).executable(signal())).rejects.toMatchObject({ code: 'SCULTA_INTEGRITY', message: containing('delete the folder') })
  })

  it('installs again when the record names another commit, or the executable is gone', async () => {
    const path = await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    await rm(path)
    requests = []
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(path)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
    await writeFile(join(root, 'runtime', VERSION, 'linux-x64', 'runtime.json'), 'not json')
    requests = []
    await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
  })

  it('removes the install of older versions', async () => {
    await new ScultaRuntime(settings({ runtimeVersion: '0.4.7-wasd.1' }), hostOf({ manifest: manifestOf({ version: '0.4.7-wasd.1' }) })).executable(signal())
    expect(await readdir(join(root, 'runtime'))).toEqual(['0.4.7-wasd.1'])
    await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    expect(await readdir(join(root, 'runtime'))).toEqual([VERSION])
  })

  it('uses a configured executable without any download', async () => {
    expect(await new ScultaRuntime(settings({ binaryPath: '/opt/sculta' }), hostOf({})).executable(signal())).toBe('/opt/sculta')
    expect(requests).toEqual([])
  })
})

describe('names', () => {
  it('names artifacts and executables by platform', () => {
    expect(artifactKey({ platform: 'win32', arch: 'x64' })).toBe('win32-x64')
    expect(executableName('win32')).toBe('sculta.exe')
    expect(executableName('darwin')).toBe('sculta')
  })
})
