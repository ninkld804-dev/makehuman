/** A download runs once more after a failure that may pass, reports others at once, and never hangs; a held file is renamed later. */
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { download, DOWNLOAD_STALL_MS, removeUnneeded, renameHeld, type DownloadHost, type Transfer } from '../src/download.ts'

class FetchError extends Error {}

const URL_ = 'https://example.test/file.zip'
const request = {
  what: 'the file', url: URL_, headers: { range: 'bytes=0-9' },
  failed: (message: string, options?: ErrorOptions) => new FetchError(message, options),
}
const live = new AbortController().signal
const read = ({ chunks }: Transfer): Promise<string> => text(chunks)

afterEach(() => { vi.useRealTimers() })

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

describe('removeUnneeded', () => {
  it('deletes files and folders, and lets one that it cannot delete be', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-godot-download-'))
    try {
      await mkdir(join(root, 'folder', 'inner'), { recursive: true })
      await writeFile(join(root, 'folder', 'inner', 'file'), '')
      await writeFile(join(root, 'file'), '')
      await removeUnneeded(join(root, 'folder'))
      await removeUnneeded(join(root, 'file'))
      await removeUnneeded(join(root, 'missing'))
      expect(await readdir(root)).toEqual([])
      // No file system has a path with a NUL character, so this fails on every platform.
      await removeUnneeded(join(root, 'bad\0name'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
