/**
 * The site client's requests: a failure to reach the site names the reasons that `fetch` wraps, and a file body is read
 * from its open handle with its length declared, sent again when it breaks off before the whole file was read, and not
 * sent again once the whole file was read. File uploads go to a local server through Node's own `fetch`.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteClient } from '../src/site-client.ts'

const FAILURES = { error: (message: string) => new Error(message), again: 'try again' }
/** Larger than the socket buffers of a loopback connection, so that a server's pause holds the upload back. */
const SIZE = 24 * 1024 * 1024 + 123

/**
 * What the local server does with each request: answer once it has the whole body; change the file's time once the
 * first bytes arrive, then answer; close the connection after the first MiB; or close it, unanswered, once it has the
 * whole body.
 */
type Plan = 'answer' | 'touch' | 'cut' | 'drop'

/** One request the local server got. */
interface Seen {
  readonly length: string | undefined
  received: number
}

let root: string
let file: string
let server: Server | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wasd-site-client-'))
  file = join(root, 'build.zip')
  await writeFile(file, randomBytes(SIZE))
})

afterEach(async () => {
  const open = server
  server = undefined
  if (open !== undefined) {
    open.closeAllConnections()
    await new Promise<void>((resolve) => { open.close(() => { resolve() }) })
  }
  await rm(root, { recursive: true, force: true })
})

/**
 * Start the local server.
 * @param plans - what it does with each request in turn; the last plan serves the rest.
 * @returns its origin and the requests it got.
 */
async function serve(plans: readonly Plan[]): Promise<{ readonly origin: string; readonly seen: Seen[] }> {
  const seen: Seen[] = []
  const listening = createServer((request, response) => {
    const plan = plans[Math.min(seen.length, plans.length - 1)]
    const record: Seen = { length: request.headers['content-length'], received: 0 }
    seen.push(record)
    let touched = false
    request.on('data', (chunk: Buffer) => {
      record.received += chunk.byteLength
      if (plan === 'touch' && !touched) {
        touched = true
        request.pause()
        const later = new Date(Date.now() + 60_000)
        void utimes(file, later, later).then(() => request.resume())
      }
      if (plan === 'cut' && record.received >= 1024 * 1024) request.socket.destroy()
    })
    request.on('end', () => {
      if (plan === 'drop') request.socket.destroy()
      else response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ received: record.received }))
    })
  })
  server = listening
  await new Promise<void>(resolve => listening.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`, seen }
}

/**
 * A client of the local server.
 * @param origin - the server's origin.
 * @param retryMs - milliseconds before each new attempt of an upload.
 * @param signal - cancellation of its calls.
 * @returns the client.
 */
function client(origin: string, retryMs: readonly number[], signal = new AbortController().signal): SiteClient {
  return new SiteClient({ origin, token: 'token' }, fetch, signal, FAILURES, retryMs)
}

describe('SiteClient', () => {
  it('names the reasons that fetch wraps when the site cannot be reached', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), { code: 'ECONNREFUSED' })
    const site = new SiteClient({ origin: 'https://site.example', token: '' }, () => Promise.reject(new TypeError('fetch failed', { cause: refused })), new AbortController().signal, FAILURES)
    await expect(site.call('GET', '/api/v1/games')).rejects.toThrow(/^Cannot reach WASD Engine at https:\/\/site\.example: fetch failed: connect ECONNREFUSED 127\.0\.0\.1:9$/u)
    const reset = new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) })
    const broken = new SiteClient({ origin: 'https://site.example', token: '' }, () => Promise.reject(reset), new AbortController().signal, FAILURES)
    await expect(broken.call('GET', '/api/v1/games')).rejects.toThrow(/: fetch failed: other side closed \(UND_ERR_SOCKET\)$/u)
  })

  it('sends a file from its open handle with its length, also when the file\'s time changes during the upload', async () => {
    const { origin, seen } = await serve(['touch'])
    const response = await client(origin, []).call('POST', '/api/v1/games/g/releases', { file, type: 'application/zip' })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ received: SIZE })
    expect(seen).toEqual([{ length: String(SIZE), received: SIZE }])
  })

  it('sends an upload again that broke off before the whole file was read', async () => {
    const { origin, seen } = await serve(['cut', 'answer'])
    const response = await client(origin, [0]).call('POST', '/api/v1/games/g/releases', { file, type: 'application/zip' })
    expect(response.status).toBe(201)
    expect(seen).toHaveLength(2)
    expect(seen[1]).toEqual({ length: String(SIZE), received: SIZE })
  })

  it('says how many times the upload broke off when every attempt does', async () => {
    const { origin, seen } = await serve(['cut'])
    await expect(client(origin, [0, 0]).call('POST', '/api/v1/games/g/releases', { file, type: 'application/zip' })).rejects.toThrow(
      /^Cannot reach WASD Engine at http:\S+: fetch failed: .+\. The upload broke off before the whole file was sent, 3 times\.$/u,
    )
    expect(seen).toHaveLength(3)
  })

  it('does not send again an upload whose whole file was read, and says the site may have stored it', async () => {
    const { origin, seen } = await serve(['drop', 'answer'])
    await expect(client(origin, [0, 0]).call('POST', '/api/v1/games/g/releases', { file, type: 'application/zip' })).rejects.toThrow(
      /: fetch failed: .+\. The whole file was sent before the connection broke, so WASD Engine may have stored it\.$/u,
    )
    expect(seen).toHaveLength(1)
  })

  it('stops sending an upload again once its signal aborts', async () => {
    const { origin, seen } = await serve(['cut'])
    const controller = new AbortController()
    const call = client(origin, [60_000], controller.signal).call('POST', '/api/v1/games/g/releases', { file, type: 'application/zip' })
    await vi.waitFor(() => { expect(seen).toHaveLength(1) })
    controller.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    expect(seen).toHaveLength(1)
  })
})
