/**
 * A download runs once more after a failure that may pass, reports others at once, and never hangs; a file and a
 * manifest must be what their SHA-256 says; a held file is renamed later; what earlier installs left is deleted.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  download, DOWNLOAD_STALL_MS, downloadFile, downloadManifest, isDownloadUrl, isOlderVersion, nodeDownloadHost, removeOldDownloads,
  removeUnneeded, renameHeld, type DownloadHost, type Transfer,
} from '../src/download.ts'

class FetchError extends Error {}
class DamageError extends Error {}

const URL_ = 'https://example.test/file.zip'
const request = {
  what: 'the file', url: URL_, headers: { range: 'bytes=0-9' },
  failed: (message: string, options?: ErrorOptions) => new FetchError(message, options),
}
const live = new AbortController().signal
const read = ({ chunks }: Transfer): Promise<string> => text(chunks)

afterEach(() => { vi.useRealTimers() })

async function temporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-download-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  return folder
}

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')
const checked = (data: string): typeof request & { sha256: string; damaged: (message: string, options?: ErrorOptions) => Error } => ({
  ...request, sha256: sha256(data), damaged: (message, options) => new DamageError(message, options),
})

/** A host whose requests get `answers` in order, with the requests and waits it saw. */
function host(...answers: readonly (DownloadHost['fetch'])[]): DownloadHost & { readonly seen: { headers: unknown }[]; readonly waits: number[] } {
  const seen: { headers: unknown }[] = []
  const waits: number[] = []
  return {
    seen,
    waits,
    fetch: async (url, init) => {
      expect(url).toBe(URL_)
      seen.push({ headers: init.headers })
      const answer = answers[seen.length - 1]
      if (answer === undefined) throw new Error('unexpected request')
      return await answer(url, init)
    },
    rename: () => Promise.reject(new Error('unexpected rename')),
    wait: (milliseconds, signal) => {
      signal.throwIfAborted()
      waits.push(milliseconds)
      return Promise.resolve()
    },
  }
}

const answer = (body: BodyInit | null, status = 200): DownloadHost['fetch'] => () => Promise.resolve(new Response(body, { status }))
const unreachable: DownloadHost['fetch'] = () => Promise.reject(new TypeError('fetch failed', {
  cause: Object.assign(new Error('getaddrinfo ENOTFOUND example.test'), { code: 'ENOTFOUND' }),
}))
/** Answers with one chunk, and the connection then breaks. */
const breaking: DownloadHost['fetch'] = () => {
  let sent = false
  return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) controller.error(new TypeError('terminated', { cause: new Error('other side closed') }))
      else controller.enqueue(Buffer.from('par'))
      sent = true
    },
  })))
}
/** Never answers, until the request ends. */
const silent: DownloadHost['fetch'] = (_url, { signal }) => new Promise((_resolve, reject) => {
  signal.addEventListener('abort', () => { reject(new DOMException('This operation was aborted', 'AbortError')) })
})
/** Answers, sends one chunk, and then nothing until the request ends. */
const stalling: DownloadHost['fetch'] = (_url, { signal }) => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(Buffer.from('par'))
    signal.addEventListener('abort', () => { controller.error(new DOMException('This operation was aborted', 'AbortError')) })
  },
})))

describe('download', () => {
  it('passes the answer, its bytes, and the request headers', async () => {
    const server = host(answer('whole', 206))
    expect(await download(server, request, live, async transfer => `${transfer.response.status} ${await read(transfer)}`)).toBe('206 whole')
    expect(server.seen).toEqual([{ headers: { range: 'bytes=0-9' } }])
    expect(server.waits).toEqual([])
    const plain = host(answer('whole'))
    expect(await download(plain, { what: 'the file', url: URL_, failed: request.failed }, live, read)).toBe('whole')
    expect(plain.seen).toEqual([{ headers: {} }])
  })

  it.each<[string, DownloadHost['fetch']]>([
    ['the server cannot be reached', unreachable],
    ['the connection breaks off', breaking],
    ['the server is broken', answer('oops', 503)],
    ['the server timed out', answer(null, 408)],
    ['the server asks to slow down', answer('busy', 429)],
  ])('starts again from the first byte when %s', async (_case, first) => {
    const server = host(first, answer('whole'))
    expect(await download(server, request, live, read)).toBe('whole')
    expect(server.waits).toEqual([1000])
  })

  it.each<[string, DownloadHost['fetch'], string]>([
    ['an unreachable server', unreachable, `Cannot reach the file at ${URL_}: fetch failed: getaddrinfo ENOTFOUND example.test`],
    ['a broken connection', breaking, `Downloading the file from ${URL_} broke off: terminated: other side closed`],
    ['a broken server', answer(null, 500), `Downloading the file from ${URL_} failed with HTTP 500.`],
  ])('reports %s after the second attempt', async (_case, failing, message) => {
    const server = host(failing, failing)
    const failure = await download(server, request, live, read).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(FetchError)
    expect((failure as FetchError).message).toBe(message)
    expect(server.seen).toHaveLength(2)
  })

  it('reports at once what another request would meet again, and what the receiver throws', async () => {
    const missing = host(answer('not here', 404))
    await expect(download(missing, request, live, read)).rejects.toThrow(`Downloading the file from ${URL_} failed with HTTP 404.`)
    const empty = host(answer(null))
    await expect(download(empty, request, live, read)).rejects.toThrow('failed with HTTP 200')
    const full = host(answer('whole'))
    await expect(download(full, request, live, () => Promise.reject(new Error('no space left')))).rejects.toThrow('no space left')
    expect([missing, empty, full].map(server => server.seen.length)).toEqual([1, 1, 1])
  })

  it.each<[string, DownloadHost['fetch']]>([
    ['never answers', silent],
    ['stops sending', stalling],
  ])('ends an attempt whose server %s, and says so after the second', async (_case, quiet) => {
    vi.useFakeTimers()
    const server = host(quiet, quiet)
    const outcome = download(server, request, live, read).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS - 1)
    expect(server.seen).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(server.seen).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS)
    expect(await outcome).toEqual(new FetchError(`Downloading the file from ${URL_} stalled: nothing arrived for 120 s.`))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets a slow download that keeps receiving take longer than the limit', async () => {
    vi.useFakeTimers()
    const slow: DownloadHost['fetch'] = () => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise(resolve => setTimeout(resolve, DOWNLOAD_STALL_MS - 1))
        controller.enqueue(Buffer.from('.'))
        if (++sent === 4) controller.close()
      },
    })))
    let sent = 0
    const outcome = download(host(slow), request, live, read)
    await vi.advanceTimersByTimeAsync(4 * DOWNLOAD_STALL_MS)
    expect(await outcome).toBe('....')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects with the reason of a cancellation, without another attempt', async () => {
    for (const quiet of [silent, stalling]) {
      const controller = new AbortController()
      const server = host(quiet)
      const outcome = download(server, request, controller.signal, read)
      controller.abort(new Error('the user left'))
      await expect(outcome).rejects.toThrow('the user left')
      expect(server.seen).toHaveLength(1)
    }
    const controller = new AbortController()
    const server = host((url, init) => {
      queueMicrotask(() => { controller.abort(new Error('left meanwhile')) })
      return unreachable(url, init)
    })
    await expect(download(server, request, controller.signal, read)).rejects.toThrow('left meanwhile')
    expect(server.waits).toEqual([])
  })
})

describe('renameHeld', () => {
  /** A host that refuses the first renames with `codes`, in order. */
  function refusing(...codes: readonly string[]): DownloadHost & { readonly renames: string[]; readonly waits: number[] } {
    const renames: string[] = []
    const waits: number[] = []
    return {
      ...host(),
      renames,
      waits,
      rename: (from, to) => {
        renames.push(`${from} ${to}`)
        const code = codes[renames.length - 1]
        return code === undefined ? Promise.resolve() : Promise.reject(Object.assign(new Error(`refused: ${code}`), { code }))
      },
      wait: (milliseconds) => {
        waits.push(milliseconds)
        return Promise.resolve()
      },
    }
  }

  it('renames again while another program holds a file', async () => {
    const free = refusing()
    await renameHeld(free, '/a', '/b', live)
    expect(free.renames).toEqual(['/a /b'])
    const held = refusing('EPERM', 'EACCES', 'EBUSY')
    await renameHeld(held, '/a', '/b', live)
    expect(held.renames).toEqual(['/a /b', '/a /b', '/a /b', '/a /b'])
    expect(held.waits).toEqual([100, 200, 400])
  })

  it('reports any other failure at once, and a file that stays held after about 10 s', async () => {
    const missing = refusing('ENOENT')
    await expect(renameHeld(missing, '/a', '/b', live)).rejects.toThrow('refused: ENOENT')
    expect(missing.waits).toEqual([])
    const held = refusing(...Array.from({ length: 9 }, () => 'EBUSY'))
    await expect(renameHeld(held, '/a', '/b', live)).rejects.toThrow('refused: EBUSY')
    expect(held.waits.reduce((sum, wait) => sum + wait)).toBe(10_000)
  })
})

describe('downloadManifest', () => {
  it('parses the pinned manifest, and any manifest without a pin', async () => {
    const manifest = '{"format":1}'
    expect(await downloadManifest(host(answer(manifest)), checked(manifest), live)).toEqual({ format: 1 })
    expect(await downloadManifest(host(answer(manifest)), { ...checked(''), sha256: '' }, live)).toEqual({ format: 1 })
  })

  it('refuses another manifest than the pinned one, and one that is no JSON', async () => {
    const other = downloadManifest(host(answer('{}')), checked('{"format":1}'), live)
    await expect(other).rejects.toThrow(new DamageError(`The file ${URL_} has SHA-256 ${sha256('{}')}, not the pinned ${sha256('{"format":1}')}.`))
    const failure = await downloadManifest(host(answer('{')), checked('{'), live).catch((error: unknown) => error)
    expect(failure).toEqual(new DamageError(`The file ${URL_} is not JSON.`))
    expect((failure as DamageError).cause).toBeInstanceOf(SyntaxError)
  })
})

describe('downloadFile', () => {
  it('saves the file and tells how much arrived, from 0 again for a second attempt', async () => {
    const target = join(await temporaryFolder(), 'file')
    const received: number[] = []
    const server = host(breaking, answer('whole'))
    await downloadFile(server, { ...checked('whole'), bytes: 5 }, target, live, (bytes) => { received.push(bytes) })
    expect(await readFile(target, 'utf8')).toBe('whole')
    expect(received).toEqual([0, 3, 0, 5])
  })

  it.each([
    ['is larger', 'whole', 4, 'whole', 'The file download is larger than the 4 bytes its manifest declares.'],
    ['is smaller', 'whole', 6, 'whole', 'The file download has 5 bytes; its manifest declares 6.'],
    ['has other bytes', 'whale', 5, 'whole', 'The file download does not match the SHA-256 its manifest declares.'],
  ])('refuses a file that %s than declared, without another attempt', async (_case, sent, bytes, declared, message) => {
    const server = host(answer(sent))
    const target = join(await temporaryFolder(), 'file')
    await expect(downloadFile(server, { ...checked(declared), bytes }, target, live, () => {})).rejects.toThrow(new DamageError(message))
    expect(server.seen).toHaveLength(1)
  })
})

describe('isDownloadUrl', () => {
  it('takes https, and http from this computer alone', () => {
    for (const url of ['https://example.test/a', 'http://127.0.0.1:8080/a', 'http://localhost/a', 'http://[::1]/a']) expect(isDownloadUrl(url)).toBe(true)
    for (const url of ['http://example.test/a', 'ftp://127.0.0.1/a', 'file:///a', 'manifest.json', '']) expect(isDownloadUrl(url)).toBe(false)
  })
})

describe('isOlderVersion', () => {
  it('compares the numbers of versions as numbers', () => {
    expect(isOlderVersion('4.8-wasd.9', '4.8-wasd.10')).toBe(true)
    expect(isOlderVersion('4.8-wasd.10', '4.9-wasd.1')).toBe(true)
    expect(isOlderVersion('4.8-wasd.10', '4.8-wasd.9')).toBe(false)
    expect(isOlderVersion('4.8-wasd.9', '4.8-wasd.9')).toBe(false)
  })
})

describe('removeOldDownloads', () => {
  it('deletes what nothing needs and what a cut-off install left a day ago, and keeps the rest', async () => {
    const root = await temporaryFolder()
    const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000)
    for (const name of ['.download-old', '.download-new', '.staging-old', '.staging-new', '.older-old', '1.0', '1.1', '1.2', '1.3']) {
      await mkdir(join(root, name))
      await writeFile(join(root, name, 'file'), '')
      if (name.endsWith('-old')) await utimes(join(root, name), yesterday, yesterday)
    }
    const server = {
      ...host(),
      rename: async (from: string, to: string): Promise<void> => {
        // Windows refuses to rename the folder of a program that runs.
        if (from.endsWith('1.1')) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
        await rename(from, to)
      },
    }
    await removeOldDownloads(server, root, (name) => {
      if (name === '1.3') throw new Error('deleted meanwhile')
      return Promise.resolve(name !== '1.2')
    })
    expect((await readdir(root)).sort()).toEqual(['.download-new', '.staging-new', '1.1', '1.2', '1.3'])
  })
})

describe('nodeDownloadHost', () => {
  it('waits, and rejects with the reason of a cancellation', async () => {
    await nodeDownloadHost.wait(1, live)
    const controller = new AbortController()
    const waiting = nodeDownloadHost.wait(60_000, controller.signal)
    controller.abort(new Error('the user left'))
    await expect(waiting).rejects.toThrow('the user left')
  })

  it('requests a URL of this process', async () => {
    expect(await (await nodeDownloadHost.fetch('data:text/plain,hello', { headers: {}, signal: live })).text()).toBe('hello')
  })
})

describe('removeUnneeded', () => {
  it('deletes files and folders, and lets one that it cannot delete be', async () => {
    const root = await temporaryFolder()
    await mkdir(join(root, 'folder', 'inner'), { recursive: true })
    await writeFile(join(root, 'folder', 'inner', 'file'), '')
    await writeFile(join(root, 'file'), '')
    await removeUnneeded(join(root, 'folder'))
    await removeUnneeded(join(root, 'file'))
    await removeUnneeded(join(root, 'missing'))
    expect(await readdir(root)).toEqual([])
    // No file system has a path with a NUL character, so this fails on every platform.
    await removeUnneeded(join(root, 'bad\0name'))
  })
})
