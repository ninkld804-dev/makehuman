/**
 * The question to the program that holds the server's port: a server that answers the challenge with the proof of the
 * same token, a port where nothing listens, and programs that answer otherwise or not at all.
 */
import { once } from 'node:events'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, onTestFinished } from 'vitest'
import { askPortHolder, PROOF_PATH } from '../src/port-holder.ts'
import { tokenProof } from '../src/token.ts'

const TOKEN = 'a'.repeat(43)

/** Listen on a free loopback port until the test ends. */
async function holder(answer: RequestListener): Promise<number> {
  const server: Server = createServer(answer)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  return (server.address() as AddressInfo).port
}

/** A server that answers the question with the proof of a token. */
function proving(token: string): RequestListener {
  return (request, response) => {
    const url = new URL(request.url ?? '', 'http://127.0.0.1')
    if (url.pathname !== PROOF_PATH) {
      response.writeHead(404).end()
      return
    }
    response.end(`${tokenProof(token, url.searchParams.get('challenge') ?? '')}\n`)
  }
}

describe('askPortHolder', () => {
  it('finds a server that proves the same token, and sends no token', async () => {
    const asked: string[] = []
    const prove = proving(TOKEN)
    const port = await holder((request, response) => {
      asked.push(`${request.method ?? ''} ${request.url ?? ''} ${request.headers.authorization ?? ''}`)
      prove(request, response)
    })
    expect(await askPortHolder(port, TOKEN, 5_000, new AbortController().signal)).toBe('same-token')
    expect(await askPortHolder(port, 'b'.repeat(43), 5_000, new AbortController().signal)).toBe('other')
    expect(asked).toHaveLength(2)
    for (const line of asked) expect(line).toMatch(/^GET \/token-proof\?challenge=[A-Za-z0-9_-]{43} $/u)
    expect(asked[0]).not.toBe(asked[1])
  })

  it('takes a port where nothing listens for refused', async () => {
    const server = createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = (server.address() as AddressInfo).port
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    expect(await askPortHolder(port, TOKEN, 5_000, new AbortController().signal)).toBe('refused')
  })

  it('takes a program that answers without the proof, with too much, or not in time for another program', async () => {
    const statuses = await holder((request, response) => {
      response.writeHead(401).end(tokenProof(TOKEN, new URL(request.url ?? '', 'http://127.0.0.1').searchParams.get('challenge') ?? ''))
    })
    expect(await askPortHolder(statuses, TOKEN, 5_000, new AbortController().signal)).toBe('other')
    const long = await holder((_request, response) => { response.end('x'.repeat(10_000)) })
    expect(await askPortHolder(long, TOKEN, 5_000, new AbortController().signal)).toBe('other')
    const silent = await holder(() => {})
    const started = performance.now()
    expect(await askPortHolder(silent, TOKEN, 100, new AbortController().signal)).toBe('other')
    expect(performance.now() - started).toBeGreaterThanOrEqual(90)
  })

  it('settles as another program once cancelled', async () => {
    const silent = await holder(() => {})
    const stop = new AbortController()
    const asking = askPortHolder(silent, TOKEN, 60_000, stop.signal)
    stop.abort()
    expect(await asking).toBe('other')
    expect(await askPortHolder(silent, TOKEN, 60_000, AbortSignal.abort())).toBe('other')
  })
})
