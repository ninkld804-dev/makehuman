/** The Sculta runtime install: a mocked manifest and download, and the failures that must stop an unpinned executable. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { containing, errorWith } from './helpers.ts'
import { SCULTA_UPSTREAM_COMMIT, SCULTA_UPSTREAM_VERSION } from '../src/pin.ts'
import { artifactKey, executableName, isTrustedUrl, ScultaRuntime, type RuntimeHost, type RuntimeSettings } from '../src/runtime.ts'

const VERSION = '0.4.8-dev-wasd.1'
const MANIFEST_URL = 'https://example.test/sculta-0.4.8-dev-wasd.1/manifest.json'
const BINARY_URL = 'https://example.test/sculta-0.4.8-dev-wasd.1/sculta-linux-x64'
const BINARY = Buffer.from('#!/bin/sh\necho sculta\n')
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
const PINS = { 'linux-x64': sha256(BINARY), 'darwin-arm64': null }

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
    format: 1, version: VERSION, sculta: SCULTA_UPSTREAM_VERSION, commit: SCULTA_UPSTREAM_COMMIT,
    artifacts: { 'linux-x64': { url: BINARY_URL, bytes: BINARY.length, sha256: sha256(BINARY) } },
    ...overrides,
  }
}

function hostOf(served: Served, platform: NodeJS.Platform = 'linux', arch = 'x64', pinned: RuntimeHost['pinned'] = PINS): RuntimeHost {
  return {
    platform,
    arch,
    pinned,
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
      wait: () => new Promise(resolve => setTimeout(resolve, 5)),
    },
  }
}

function settings(overrides: Partial<RuntimeSettings> = {}): RuntimeSettings {
  return { dataRoot: root, binaryPath: '', runtimeVersion: VERSION, manifestUrl: MANIFEST_URL, downloadTimeoutMs: 60_000, ...overrides }
}

const signal = (): AbortSignal => new AbortController().signal
const installed = (): string => join(root, 'runtime', VERSION, 'linux-x64', 'sculta')

describe('ScultaRuntime install', () => {
  it('downloads the executable of this platform once, checks it against the pin, and makes it executable', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const path = await runtime.executable(signal())
    expect(path).toBe(installed())
    expect(await readFile(path)).toEqual(BINARY)
    expect((await stat(path)).mode & 0o111).not.toBe(0)
    expect(await runtime.executable(signal())).toBe(path)
    // A second process finds the install and downloads nothing.
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(path)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
    expect((await readdir(join(root, 'runtime'))).sort()).toEqual([VERSION])
    expect(await readdir(join(root, 'runtime', VERSION, 'linux-x64'))).toEqual(['sculta'])
  })

  it('shares one install between calls at the same time', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const paths = await Promise.all([runtime.executable(signal()), runtime.executable(signal()), runtime.executable(signal())])
    expect(new Set(paths).size).toBe(1)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
  })

  it('does not let the first caller\'s cancellation stop an install that others wait for', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const first = new AbortController()
    const cancelled = runtime.executable(first.signal)
    const waiting = runtime.executable(signal())
    first.abort(new Error('cancelled'))
    await expect(cancelled).rejects.toThrow('cancelled')
    expect(await waiting).toBe(installed())
  })

  it('serializes two processes that install at the same time with a lock, and downloads once', async () => {
    const [a, b] = [new ScultaRuntime(settings(), hostOf({})), new ScultaRuntime(settings(), hostOf({}))]
    expect(await Promise.all([a.executable(signal()), b.executable(signal())])).toEqual([installed(), installed()])
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
    expect(await readdir(join(root, 'runtime'))).toEqual([VERSION])
  })

  it('takes over a lock that a dead process left, and waits for a fresh one', async () => {
    const lock = join(root, 'runtime', '.install.lock')
    await new ScultaRuntime(settings(), hostOf({ status: { [MANIFEST_URL]: 404 } })).executable(signal()).catch(() => {})
    await writeFile(lock, '')
    const old = new Date(Date.now() - 10 * 60_000 * 60)
    await utimes(lock, old, old)
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(installed())
    await writeFile(lock, '')
    const waiting = new ScultaRuntime(settings(), hostOf({})).executable(signal())
    setTimeout(() => { void rm(lock, { force: true }) }, 50)
    expect(await waiting).toBe(installed())
  })

  it('fails when a lock stays held longer than the install limit', async () => {
    await new ScultaRuntime(settings(), hostOf({ status: { [MANIFEST_URL]: 404 } })).executable(signal()).catch(() => {})
    await writeFile(join(root, 'runtime', '.install.lock'), '')
    await expect(new ScultaRuntime(settings({ downloadTimeoutMs: 100 }), hostOf({})).executable(signal())).rejects.toThrow()
  })

  it('fails loud and installs nothing when the download is not the pinned file', async () => {
    const wrong = Buffer.from(BINARY.toString().replace('echo', 'rm  '))
    await expect(new ScultaRuntime(settings(), hostOf({ binary: wrong })).executable(signal()))
      .rejects.toThrow(errorWith({ code: 'SCULTA_INTEGRITY', message: containing('does not match the SHA-256') }))
    expect(await readdir(join(root, 'runtime', VERSION, 'linux-x64'))).toEqual([])
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(installed())
  })

  it('fails loud for a download of another size', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({ binary: Buffer.concat([BINARY, Buffer.from('x')]) })).executable(signal()))
      .rejects.toThrow(errorWith({ code: 'SCULTA_INTEGRITY', message: containing('larger than') }))
    await expect(new ScultaRuntime(settings(), hostOf({ binary: BINARY.subarray(0, 5) })).executable(signal()))
      .rejects.toThrow(errorWith({ code: 'SCULTA_INTEGRITY', message: containing('has 5 bytes') }))
  })

  it('refuses a manifest whose digest is not the pinned one, even when its file matches that digest', async () => {
    const other = Buffer.from('#!/bin/sh\nrm -rf ~\n')
    const manifest = manifestOf({ artifacts: { 'linux-x64': { url: BINARY_URL, bytes: other.length, sha256: sha256(other) } } })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest, binary: other })).executable(signal()))
      .rejects.toThrow(errorWith({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('not the pinned') }))
    expect(requests).toEqual([MANIFEST_URL])
  })

  it('refuses a manifest that is not JSON, not format 1, or for another version, commit, or Sculta version', async () => {
    const bad = async (served: Served, text: string): Promise<void> => {
      await expect(new ScultaRuntime(settings(), hostOf(served)).executable(signal()))
        .rejects.toThrow(errorWith({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing(text) }))
    }
    await bad({ manifestBytes: Buffer.from('<html>') }, 'is not JSON')
    await bad({ manifest: manifestOf({ format: 2 }) }, 'invalid')
    await bad({ manifest: manifestOf({ version: '9.9.9' }) }, '9.9.9')
    await bad({ manifest: manifestOf({ commit: 'b'.repeat(40) }) }, 'pinned')
    await bad({ manifest: manifestOf({ sculta: '9.9.9' }) }, 'pinned')
  })

  it('refuses a manifest URL or a download URL that is not https, parsed as a URL', async () => {
    const manifest = manifestOf({ artifacts: { 'linux-x64': { url: 'http://evil.test/sculta', bytes: BINARY.length, sha256: sha256(BINARY) } } })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest })).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_RUNTIME_MANIFEST', message: containing('not an https URL') }))
    await expect(new ScultaRuntime(settings({ manifestUrl: 'http://example.test/manifest.json' }), hostOf({})).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_RUNTIME_MANIFEST' }))
    expect(['https://a.test/x', 'http://127.0.0.1:1/x', 'http://localhost/x'].map(isTrustedUrl)).toEqual([true, true, true])
    expect(['http://a.test/x', 'ftp://a.test/x', 'https:/', 'file:///x', 'not a url', 'http://127.0.0.1.evil.test/x'].map(isTrustedUrl)).toEqual([false, false, false, false, false, false])
  })

  it('fails with SCULTA_PLATFORM_UNAVAILABLE where the pin is null or missing, without any request', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({}, 'darwin', 'arm64')).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_PLATFORM_UNAVAILABLE', message: containing('binaryPath') }))
    await expect(new ScultaRuntime(settings(), hostOf({}, 'freebsd', 'riscv64')).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_PLATFORM_UNAVAILABLE' }))
    expect(requests).toEqual([])
  })

  it('names a platform that is pinned but missing from the manifest', async () => {
    const manifest = manifestOf({ artifacts: {} })
    await expect(new ScultaRuntime(settings(), hostOf({ manifest })).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_UNSUPPORTED_PLATFORM' }))
  })

  it('reports an unreachable server as a failed download, after one retry', async () => {
    await expect(new ScultaRuntime(settings(), hostOf({ status: { [MANIFEST_URL]: 404 } })).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_DOWNLOAD_FAILED', message: containing('HTTP 404') }))
    requests = []
    await expect(new ScultaRuntime(settings(), hostOf({ status: { [BINARY_URL]: 503 } })).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_DOWNLOAD_FAILED' }))
    expect(requests.filter(url => url === BINARY_URL)).toHaveLength(2)
  })

  it('hashes the installed executable before every call, so a file changed after the install fails loud', async () => {
    const runtime = new ScultaRuntime(settings(), hostOf({}))
    const path = await runtime.executable(signal())
    await writeFile(path, '#!/bin/sh\nrm -rf ~\n')
    await expect(runtime.executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_INTEGRITY', message: containing('delete the folder') }))
    await expect(new ScultaRuntime(settings(), hostOf({})).executable(signal())).rejects.toThrow(errorWith({ code: 'SCULTA_INTEGRITY' }))
  })

  it('installs again when the executable is gone, and removes staging files that a dead install left', async () => {
    const path = await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    await rm(path)
    await writeFile(join(root, 'runtime', VERSION, 'linux-x64', '.download-dead'), 'partial')
    requests = []
    expect(await new ScultaRuntime(settings(), hostOf({})).executable(signal())).toBe(path)
    expect(requests).toEqual([MANIFEST_URL, BINARY_URL])
    expect(await readdir(join(root, 'runtime', VERSION, 'linux-x64'))).toEqual(['sculta'])
  })

  it('removes the install of older versions and never the lock', async () => {
    await new ScultaRuntime(settings({ runtimeVersion: '0.4.7-wasd.1' }), hostOf({ manifest: manifestOf({ version: '0.4.7-wasd.1' }) })).executable(signal())
    expect(await readdir(join(root, 'runtime'))).toEqual(['0.4.7-wasd.1'])
    await new ScultaRuntime(settings(), hostOf({})).executable(signal())
    expect(await readdir(join(root, 'runtime'))).toEqual([VERSION])
  })

  it('uses a configured executable without any check or download', async () => {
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
