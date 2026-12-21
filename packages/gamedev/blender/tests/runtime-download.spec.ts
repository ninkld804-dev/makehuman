/** First-use install of the bpy runtime: verification, atomic placement, retries, offline, interruption, and locking. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DownloadHost } from '@deepseek-ai/dsh-game-mcp/kit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BpyRuntimeDownloader, DOWNLOADS_FOLDER, RuntimeDownloadError, downloadedNote } from '../src/runtime-download.ts'
import type { DownloadedRecord, RuntimeDownloadEffects, RuntimeDownloadOptions } from '../src/runtime-download.ts'

const ARCHIVE_URL = 'https://example.test/blender-5.2.3-wasd.1-win32-x64.tar.gz'
const MANIFEST_URL = 'https://example.test/manifest.json'
const ARCHIVE_NAME = 'blender-5.2.3-wasd.1-win32-x64.tar.gz'
/** Stands in for the archive's bytes; the downloader checks their count and digest, not that they are a tar file. */
const BYTES = Buffer.from('pretend this is a 377 MB tar.gz')
const sha = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

function manifest(change: object = {}): string {
  return JSON.stringify({
    format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3',
    artifacts: { 'win32-x64': { url: ARCHIVE_URL, bytes: BYTES.length, sha256: sha(BYTES), ...change } },
  })
}

type Answer = Response | Error | ((signal: AbortSignal) => Response | Error)
let root: string
let requests: string[]

/** A host whose fetch answers by URL; a list of answers is used in turn, so that a retry sees another one. */
function host(answers: Readonly<Record<string, Answer | readonly Answer[]>>, waitMs = 0): DownloadHost {
  const used = new Map<string, number>()
  return {
    async fetch(url, init) {
      requests.push(url)
      const entry = answers[url]
      const list = Array.isArray(entry) ? entry as readonly Answer[] : [entry as Answer | undefined]
      const index = Math.min(used.get(url) ?? 0, list.length - 1)
      used.set(url, index + 1)
      const answer = list[index]
      if (answer === undefined) return new Response('', { status: 404 })
      const value = typeof answer === 'function' ? answer(init.signal) : answer
      if (value instanceof Error) throw value
      return value
    },
    rename: async (from, to) => { await rename(from, to) },
    wait: async (_milliseconds, signal) => { await new Promise<void>(resolve => setTimeout(resolve, waitMs)); signal.throwIfAborted() },
  }
}

function options(change: Partial<RuntimeDownloadOptions> = {}, manifestText = manifest()): RuntimeDownloadOptions {
  return {
    dataRoot: root, bpyVersion: '5.2.3', runtimeDownload: true, runtimeVersion: '5.2.3-wasd.1', runtimeManifestUrl: MANIFEST_URL,
    runtimeManifestSha256: sha(manifestText), startupTimeoutMs: 30_000, firstStartupTimeoutMs: 180_000, ...change,
  }
}

function downloader(change: Partial<RuntimeDownloadOptions>, manifestText: string, answers: Parameters<typeof host>[0], effects: RuntimeDownloadEffects = {}): BpyRuntimeDownloader {
  return new BpyRuntimeDownloader(options(change, manifestText), { host: host(answers), freeBytes: async () => 1e12, ...effects })
}

const signal = new AbortController().signal
const files = async (): Promise<string[]> => (await readdir(join(root, DOWNLOADS_FOLDER)).catch(() => [])).sort()
/** What the install callbacks of these tests do: read the archive as the unpack would, and find nothing installed. */
const read = async (packed: { readonly archive: string }): Promise<Buffer> => await readFile(packed.archive)
const none = async (): Promise<undefined> => undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'blender-download-'))
  requests = []
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('BpyRuntimeDownloader', () => {
  it('downloads only where the app ships no runtime and the option is on', () => {
    const subject = new BpyRuntimeDownloader(options())
    expect(subject.wanted('win32', 'x64')).toBe(true)
    expect(subject.wanted('darwin', 'arm64')).toBe(false)
    expect(subject.wanted('linux', 'x64')).toBe(false)
    expect(new BpyRuntimeDownloader(options({ runtimeDownload: false })).wanted('win32', 'x64')).toBe(false)
  })

  it('downloads the pinned manifest and the archive it lists, checks both, hands over the archive, and deletes it', async () => {
    const text = manifest()
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    let record: DownloadedRecord | undefined
    const result = await subject.install('win32', 'x64', signal, async (packed) => { record = packed.record; return await read(packed) }, none)
    expect(result.value).toEqual(BYTES)
    expect(record).toEqual({ format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3', platform: 'win32', arch: 'x64', executable: 'python/python.exe' })
    expect(result.downloaded).toMatchObject({ archive: join(root, DOWNLOADS_FOLDER, ARCHIVE_NAME), bytes: BYTES.length, sha256: sha(BYTES) })
    expect(downloadedNote(result.downloaded!)).toContain('checked its SHA-256')
    expect(await files()).toEqual([])
  })

  it('needs no network for a runtime that is already unpacked', async () => {
    const subject = downloader({}, manifest(), {})
    const result = await subject.install('win32', 'x64', signal, read, async () => Buffer.from('unpacked'))
    expect(result).toEqual({ value: Buffer.from('unpacked'), downloaded: undefined })
    expect(requests).toEqual([])
  })

  it('reuses a checked archive from an earlier call offline, and downloads again when its bytes changed', async () => {
    const text = manifest()
    const directory = join(root, DOWNLOADS_FOLDER)
    await mkdir(directory, { recursive: true })
    const note = { format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3', manifestSha256: sha(text), bytes: BYTES.length, sha256: sha(BYTES) }
    await writeFile(join(directory, ARCHIVE_NAME), BYTES)
    await writeFile(join(directory, `${ARCHIVE_NAME}.json`), JSON.stringify(note))
    const offline = downloader({}, text, { [MANIFEST_URL]: new TypeError('fetch failed') })
    expect((await offline.install('win32', 'x64', signal, read, none)).value).toEqual(BYTES)
    expect(requests).toEqual([])

    await writeFile(join(directory, ARCHIVE_NAME), Buffer.alloc(BYTES.length, 7))
    await writeFile(join(directory, `${ARCHIVE_NAME}.json`), JSON.stringify(note))
    const again = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    expect((await again.install('win32', 'x64', signal, read, none)).value).toEqual(BYTES)
  })

  it('refuses an archive whose bytes differ from the manifest and leaves no file', async () => {
    const text = manifest()
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: () => new Response(Buffer.alloc(BYTES.length, 1)) })
    await expect(subject.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ name: 'RuntimeDownloadError', code: 'BLENDER_DOWNLOAD_INVALID', message: expect.stringMatching(/SHA-256/) })
    expect(await files()).toEqual([])
  })

  it('refuses a manifest whose SHA-256 is not the pinned one, before it downloads an archive', async () => {
    const text = manifest()
    const subject = downloader({ runtimeManifestSha256: sha('another') }, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    await expect(subject.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_INVALID' })
    expect(requests).toEqual([MANIFEST_URL])
  })

  it('refuses an unpinned manifest, another runtime version, a missing build, and an unsafe archive URL', async () => {
    const cases: readonly (readonly [Partial<RuntimeDownloadOptions>, string])[] = [
      [{ runtimeManifestSha256: '' }, manifest()],
      [{}, JSON.stringify({ format: 1, version: '9.9', bpy: '5.2.3', artifacts: {} })],
      [{}, JSON.stringify({ format: 1, version: '5.2.3-wasd.1', bpy: '5.2.3', artifacts: {} })],
      [{}, manifest({ url: 'http://example.test/a.tar.gz' })],
      [{}, manifest({ url: 'http://127.0.0.1:80@evil.test/a.tar.gz' })],
      [{}, '{"format":2}'],
    ]
    for (const [change, text] of cases) {
      const subject = downloader({ runtimeManifestSha256: sha(text), ...change }, text, { [MANIFEST_URL]: new Response(text) })
      await expect(subject.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_INVALID' })
    }
  })

  it('reports an offline computer as a failure that says how to continue, after one more attempt', async () => {
    const subject = downloader({}, manifest(), { [MANIFEST_URL]: new TypeError('fetch failed') })
    const failure = await subject.install('win32', 'x64', signal, read, none).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(RuntimeDownloadError)
    expect(failure).toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringMatching(/Cannot reach the Blender runtime manifest.*Connect to the internet/s) })
    expect(requests).toEqual([MANIFEST_URL, MANIFEST_URL])
  })

  it('retries a download that broke off, from the first byte, and keeps no partial file after a failure', async () => {
    const text = manifest()
    const broken = (): Response => new Response(new ReadableStream({
      start(controller) { controller.enqueue(BYTES.subarray(0, 5)); controller.error(new Error('connection reset')) },
    }))
    const retried = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: [broken, () => new Response(BYTES)] })
    expect((await retried.install('win32', 'x64', signal, read, none)).value).toEqual(BYTES)

    const failing = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: [broken, broken] })
    await expect(failing.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringMatching(/broke off/) })
    expect(await files()).toEqual([])
  })

  it('fails without a retry for HTTP 404 and with one for HTTP 503', async () => {
    const text = manifest()
    const notFound = downloader({}, text, { [MANIFEST_URL]: new Response(text) })
    await expect(notFound.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED', message: expect.stringContaining('HTTP 404') })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
    requests = []
    const busy = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: () => new Response('', { status: 503 }) })
    await expect(busy.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_FAILED' })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(2)
  })

  it('reports an archive that cannot be unpacked as its own failure and deletes the archive', async () => {
    const text = manifest()
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    await expect(subject.install('win32', 'x64', signal, async () => { throw new Error('tar failed.') }, none))
      .rejects.toMatchObject({ code: 'BLENDER_UNPACK_FAILED', message: expect.stringMatching(/could not be unpacked: tar failed\. The archive was deleted/) })
    expect(await files()).toEqual([])
  })

  it('refuses to download into a disk that is too full, before it asks for the archive', async () => {
    const text = manifest()
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) }, { freeBytes: async () => 10 })
    await expect(subject.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({ code: 'BLENDER_NO_SPACE', message: expect.stringContaining('Free some disk space') })
    expect(requests).toEqual([MANIFEST_URL])
  })

  it('shares one install per platform between calls, and a cancelled call leaves it running for the next', async () => {
    const text = manifest()
    const gate = Promise.withResolvers<void>()
    const slow = new Response(new ReadableStream({
      async start(controller) { await gate.promise; controller.enqueue(BYTES); controller.close() },
    }))
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: slow }, { runtimes: new Map([['win32-x64', 'python/python.exe'], ['linux-x64', 'python/bin/python3']]) })
    const cancelled = new AbortController()
    const first = subject.install('win32', 'x64', cancelled.signal, read, none)
    cancelled.abort(new Error('tool call timed out'))
    await expect(first).rejects.toThrow()
    const second = subject.install('win32', 'x64', signal, read, none)
    // Another platform has its own install, whose manifest has no build for it.
    const other = subject.install('linux', 'x64', signal, read, none)
    gate.resolve()
    expect((await second).value).toEqual(BYTES)
    await expect(other).rejects.toMatchObject({ code: 'BLENDER_DOWNLOAD_INVALID' })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
  })

  it('ends a call that waits longer than the first-start budget with a retry message while the download goes on', async () => {
    const text = manifest()
    const gate = Promise.withResolvers<void>()
    const slow = new Response(new ReadableStream({
      async start(controller) { controller.enqueue(BYTES.subarray(0, 4)); await gate.promise; controller.enqueue(BYTES.subarray(4)); controller.close() },
    }))
    const subject = downloader({ firstStartupTimeoutMs: 60, startupTimeoutMs: 10 }, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: slow })
    await expect(subject.install('win32', 'x64', signal, read, none)).rejects.toMatchObject({
      code: 'BLENDER_DOWNLOAD_PENDING', message: expect.stringMatching(/Blender is downloading its runtime.*continues in the background.*again/s),
    })
    const next = subject.install('win32', 'x64', signal, read, none)
    gate.resolve()
    expect((await next).value).toEqual(BYTES)
  })

  it('stops a download mid-stream when the downloader closes, and leaves no partial file or lock', async () => {
    const text = manifest()
    // As a real connection does, the stalled body fails when the request is aborted.
    const stalled = (aborted: AbortSignal): Response => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(BYTES.subarray(0, 4))
        aborted.addEventListener('abort', () => { controller.error(aborted.reason) })
      },
    }))
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: stalled })
    const installing = subject.install('win32', 'x64', signal, read, none)
    await expect.poll(async () => (await files()).some(name => name.includes('.partial-'))).toBe(true)
    subject.close()
    await expect(installing).rejects.toThrow('The Blender plugin stopped.')
    expect(await files()).toEqual([])
  })

  it('lets one of two servers on the same data folder download while the other waits, then installs nothing twice', async () => {
    const text = manifest()
    const gate = Promise.withResolvers<void>()
    const slow = new Response(new ReadableStream({
      async start(controller) { await gate.promise; controller.enqueue(BYTES); controller.close() },
    }))
    let installedBy: string | undefined
    const make = (name: string, answers: Parameters<typeof host>[0]): BpyRuntimeDownloader =>
      new BpyRuntimeDownloader(options({}, text), { host: host(answers, 5), freeBytes: async () => 1e12 })
    const installedNow = async (): Promise<string | undefined> => installedBy
    const first = make('a', { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: slow })
    const second = make('b', { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    const one = first.install('win32', 'x64', signal, async (packed) => { installedBy = 'a'; return (await read(packed)).length }, async () => await installedNow() === undefined ? undefined : 0)
    await expect.poll(async () => (await files()).includes('install.lock')).toBe(true)
    const two = second.install('win32', 'x64', signal, async () => { throw new Error('the second server must not unpack') }, async () => await installedNow() === undefined ? undefined : 0)
    await new Promise(resolve => setTimeout(resolve, 30))
    gate.resolve()
    expect((await one).value).toBe(BYTES.length)
    expect(await two).toEqual({ value: 0, downloaded: undefined })
    expect(requests.filter(url => url === ARCHIVE_URL)).toHaveLength(1)
    expect(await files()).toEqual([])
  })

  it('takes over a lock that its holder stopped touching', async () => {
    const text = manifest()
    const directory = join(root, DOWNLOADS_FOLDER)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'install.lock'), '4242')
    await utimes(join(directory, 'install.lock'), new Date(0), new Date(0))
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) }, { lockStaleMs: 50 })
    expect((await subject.install('win32', 'x64', signal, read, none)).value).toEqual(BYTES)
    expect(await files()).toEqual([])
  })

  it('deletes partial files that a killed server left a day ago and keeps newer ones', async () => {
    const text = manifest()
    const directory = join(root, DOWNLOADS_FOLDER)
    await mkdir(directory, { recursive: true })
    const old = join(directory, 'a.tar.gz.partial-old')
    const fresh = join(directory, 'a.tar.gz.partial-new')
    await writeFile(old, 'x')
    await writeFile(fresh, 'x')
    await utimes(old, new Date(0), new Date(0))
    const subject = downloader({}, text, { [MANIFEST_URL]: new Response(text), [ARCHIVE_URL]: new Response(BYTES) })
    await subject.install('win32', 'x64', signal, read, none)
    expect(await files()).toEqual(['a.tar.gz.partial-new'])
  })
})
