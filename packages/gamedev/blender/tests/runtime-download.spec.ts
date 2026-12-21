/** First-use download of the bpy runtime: verification, atomic placement, retries, offline, and interruption. */
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BpyRuntimeDownloader, DOWNLOADS_FOLDER, RuntimeDownloadError, downloadedNote } from '../src/runtime-download.ts'
import type { RuntimeDownloadOptions } from '../src/runtime-download.ts'

const ARCHIVE_URL = 'https://example.test/blender-5.2.3-wasd.1-win32-x64.tar.gz'
const MANIFEST_URL = 'https://example.test/manifest.json'
const BYTES = Buffer.from('pretend this is a 377 MB tar.gz')
const sha = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

function manifest(change: object = {}): string {
  return JSON.stringify({
    format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3',
    artifacts: { 'win32-x64': { url: ARCHIVE_URL, bytes: BYTES.length, sha256: sha(BYTES), ...change } }
  })
}

type Answer = Response | Error | (() => Response | Error)
let root: string
let requests: string[]

/** A host whose fetch answers by URL; an answer may be a function so that a retry sees another one. */
function host(answers: Readonly<Record<string, Answer | readonly Answer[]>>): DownloadHost {
  const used = new Map<string, number>()
  return {
    async fetch(url) {
      requests.push(url)
      const entry = answers[url]
      const list = Array.isArray(entry) ? entry as readonly Answer[] : [entry as Answer | undefined]
      const index = Math.min(used.get(url) ?? 0, list.length - 1)
      used.set(url, index + 1)
      const answer = list[index]
      if (answer === undefined) return new Response('', { status: 404 })
      const value = typeof answer === 'function' ? answer() : answer
      if (value instanceof Error) throw value
      return value
    },
    rename: async (from, to) => { await rename(from, to) },
    wait: async () => {},
  }
}

function options(change: Partial<RuntimeDownloadOptions> = {}, manifestText = manifest()): RuntimeDownloadOptions {
  return {
    dataRoot: root, bpyVersion: '5.2.3', runtimeDownload: true, runtimeVersion: '5.2.3-wasd.1', runtimeManifestUrl: MANIFEST_URL,
    runtimeManifestSha256: sha(manifestText), ...change,
  }
}

const signal = new AbortController().signal
const files = async (): Promise<string[]> => await readdir(join(root, DOWNLOADS_FOLDER))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'blender-download-'))
  requests = []
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('BpyRuntimeDownloader', () => {
  it('downloads only where the app ships no runtime and the option is on', () => {
    const downloader = new BpyRuntimeDownloader(options())
    expect(downloader.wanted('win32', 'x64')).toBe(true)
    expect(downloader.wanted('darwin', 'arm64')).toBe(false)
    expect(downloader.wanted('linux', 'x64')).toBe(false)
    expect(new BpyRuntimeDownloader(options({ runtimeDownload: false })).wanted('win32', 'x64')).toBe(false)
  })

  it('downloads the pinned manifest and the archive it lists, checks both, and keeps one file in place', async () => {
    const text = manifest()
    const downloader = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) }))
    const packed = await downloader.fetch('win32', 'x64', signal)
    expect(packed).toMatchObject({
      directory: join(root, DOWNLOADS_FOLDER), archive: join(root, DOWNLOADS_FOLDER, 'blender-5.2.3-wasd.1-win32-x64.tar.gz'), bytes: BYTES.length,
      sha256: sha(BYTES), record: { format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3', platform: 'win32', arch: 'x64', executable: 'python/python.exe' },
    })
    expect(await readFile(packed.archive)).toEqual(BYTES)
    expect(await files()).toEqual(['blender-5.2.3-wasd.1-win32-x64.tar.gz'])
    expect(downloadedNote(packed)).toContain('checked its SHA-256')
    expect(downloader.progress()).toBeUndefined()
  })

  it('reuses an archive that an earlier call downloaded and checked', async () => {
    const text = manifest()
    await rm(join(root, DOWNLOADS_FOLDER), { recursive: true, force: true })
    const first = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) }))
    await first.fetch('win32', 'x64', signal)
    const second = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text) }))
    await second.fetch('win32', 'x64', signal)
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
  })

  it('refuses an archive whose bytes differ from the manifest and leaves no file', async () => {
    const text = manifest()
    const wrong = Buffer.alloc(BYTES.length, 1)
    const downloader = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: () => new Response(wrong) }))
    await expect(downloader.fetch('win32', 'x64', signal)).rejects.toMatchObject({ name: 'RuntimeDownloadError', code: 'BLENDER_DOWNLOAD_INVALID', message: expect.stringMatching(/SHA-256/) })
    expect(await files()).toEqual([])
  })

  it('refuses a manifest whose SHA-256 is not the pinned one, before it downloads an archive', async () => {
    const text = manifest()
    const downloader = new BpyRuntimeDownloader(options({ runtimeManifestSha256: sha('another') }, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) }))
    await expect(downloader.fetch('win32', 'x64', signal)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_INVALID' })
    expect(requests).toEqual([MANIFEST_URL])
  })

  it('refuses a manifest of another runtime version, without a build, or with an unsafe archive URL', async () => {
    for (const [change, text] of [
      [{}, JSON.stringify({ format: 1, version: '9.9', bpy: '5.2.3', artifacts: {} })],
      [{}, JSON.stringify({ format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3', artifacts: {} })],
      [{}, manifest({ url: 'http://example.test/a.tar.gz' })],
      [{}, '{"format":2}'],
    ] as const) {
      const downloader = new BpyRuntimeDownloader(options(change, text), host({ [MANIFEST_URL]: new Response(text) }))
      await expect(downloader.fetch('win32', 'x64', signal)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_INVALID' })
    }
  })

  it('reports an offline computer as a failure that says how to continue, after one more attempt', async () => {
    const downloader = new BpyRuntimeDownloader(options(), host({ [MANIFEST_URL]: new TypeError('fetch failed') }))
    const failure = await downloader.fetch('win32', 'x64', signal).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(RuntimeDownloadError)
    expect(failure).toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringMatching(/Cannot reach the Blender runtime manifest.*Connect to the internet/s) })
    expect(requests).toEqual([MANIFEST_URL, MANIFEST_URL])
  })

  it('retries a download that broke off, from the first byte, and keeps no partial file after a failure', async () => {
    const text = manifest()
    const broken = (): Response => new Response(new ReadableStream({
      start(controller) { controller.enqueue(BYTES.subarray(0, 5)); controller.error(new Error('connection reset')) },
    }))
    const retried = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: [broken, () => new Response(BYTES)] }))
    const packed = await retried.fetch('win32', 'x64', signal)
    expect(await readFile(packed.archive)).toEqual(BYTES)

    await rm(join(root, DOWNLOADS_FOLDER), { recursive: true })
    const failing = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: [broken, broken] }))
    await expect(failing.fetch('win32', 'x64', signal)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringMatching(/broke off/) })
    expect(await files()).toEqual([])
  })

  it('fails without a retry for HTTP 404 and with one for HTTP 503', async () => {
    const text = manifest()
    const notFound = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text) }))
    await expect(notFound.fetch('win32', 'x64', signal)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringContaining('HTTP 404') })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
    requests = []
    const busy = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: () => new Response('', { status: 503 }) }))
    await expect(busy.fetch('win32', 'x64', signal)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED' })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(2)
  })

  it('shares one download between calls, and a cancelled call leaves it running for the next', async () => {
    const text = manifest()
    const gate = Promise.withResolvers<void>()
    const slow = new Response(new ReadableStream({
      async start(controller) { await gate.promise; controller.enqueue(BYTES); controller.close() },
    }))
    const downloader = new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: slow }))
    const cancelled = new AbortController()
    const first = downloader.fetch('win32', 'x64', cancelled.signal)
    cancelled.abort(new Error('tool call timed out'))
    await expect(first).rejects.toThrow()
    const second = downloader.fetch('win32', 'x64', signal)
    gate.resolve()
    expect(await readFile((await second).archive)).toEqual(BYTES)
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
  })

  it('deletes partial files that a killed server left a day ago and keeps newer ones', async () => {
    const text = manifest()
    await rm(join(root, DOWNLOADS_FOLDER), { recursive: true, force: true })
    const { mkdir, utimes } = await import('node:fs/promises')
    await mkdir(join(root, DOWNLOADS_FOLDER), { recursive: true })
    const old = join(root, DOWNLOADS_FOLDER, 'a.tar.gz.partial-old')
    const fresh = join(root, DOWNLOADS_FOLDER, 'a.tar.gz.partial-new')
    await writeFile(old, 'x')
    await writeFile(fresh, 'x')
    await utimes(old, new Date(0), new Date(0))
    await new BpyRuntimeDownloader(options({}, text), host({ [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })).fetch('win32', 'x64', signal)
    expect((await files()).sort()).toEqual(['a.tar.gz.partial-new', 'blender-5.2.3-wasd.1-win32-x64.tar.gz'])
  })
})
