/**
 * The HTTP/2 idle guard keeps a process running through undici's idle-session teardown and through any error of a stream
 * that Node creates for the response of an aborted request, which it also drains, and keeps the other unheard errors of
 * request streams fatal.
 */

import diagnosticsChannel from 'node:diagnostics_channel'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createSecureServer, type Http2SecureServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { satisfies } from 'semver'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { materializeTlsFixture, type TlsFixture } from '../../../packages/host/webserver/tests/tls-fixture.ts'
import { installH2IdleGuard, isH2IdleTimeout } from '../src/wasdengine-h2-idle.ts'

const tsxLoader = import.meta.resolve('tsx/esm')
const childEntry = fileURLToPath(new URL('./fixtures/wasdengine-h2-idle-client.ts', import.meta.url))
const CHILD_TIMEOUT_MS = 30_000
const streamCreated = diagnosticsChannel.channel('http2.client.stream.created')

/**
 * Whether this Node creates a stream for the response of a request that undici aborted. undici closes and at once
 * destroys the request's stream. Since 24.24.0 and 26.15.0 Node then sends the reset that the stream still owes
 * (nodejs/node#67372), so the session drops the response, and its teardown finds no stream to fail.
 */
const abortLeavesOrphan = satisfies(process.versions.node, '<24.24.0 || >=25.0.0 <26.15.0')

function idleTimeout(): Error {
  return Object.assign(new Error('socket idle timeout'), { name: 'InformationalError', code: 'UND_ERR_INFO' })
}

/** Headers with which Node announces a stream that `ClientHttp2Session.request()` creates. */
const REQUEST_HEADERS = { ':method': 'GET', ':path': '/' }

/** Headers with which Node announces the stream it creates for response HEADERS on a stream id it no longer tracks. */
const RESPONSE_HEADERS = { ':status': 200 }

/** Headers with which Node announces the stream it creates for trailers that come after the request's stream left. */
const TRAILERS = { 'grpc-status': '0' }

/** A stream as Node announces it; the guard uses its `error` listeners and, for an orphan, `resume`. */
function announceStream(headers: Readonly<Record<string, unknown>>): PassThrough {
  const stream = new PassThrough()
  streamCreated.publish({ stream, headers })
  return stream
}

describe('HTTP/2 idle guard', () => {
  describe.concurrent('a request aborted on an established session, then the session idle past undici\'s keep-alive timeout', () => {
    let directory: string
    let tls: TlsFixture
    let server: Http2SecureServer
    let url: string

    beforeAll(async () => {
      directory = mkdtempSync(join(tmpdir(), 'dsh-h2-idle-'))
      tls = await materializeTlsFixture(directory)
      server = createSecureServer({ cert: tls.ca, key: readFileSync(tls.keyFile) })
      // A child that crashes resets its connection; the server outlives it.
      const ignoreReset = (_reset: Error): void => {}
      server.on('session', (session) => { session.on('error', ignoreReset) })
      server.on('stream', (stream) => {
        stream.on('error', ignoreReset)
        stream.respond({ ':status': 200 })
        stream.end('ok')
      })
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
      url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/`
    })

    afterAll(async () => {
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      rmSync(directory, { recursive: true, force: true })
    })

    async function runChild(mode: 'guarded' | 'unguarded'): Promise<{ exitCode: number | undefined; stdout: string; stderr: string }> {
      const { exitCode, stdout, stderr } = await execa(process.execPath, ['--import', tsxLoader, childEntry, url, mode], {
        reject: false, timeout: CHILD_TIMEOUT_MS, env: { NODE_EXTRA_CA_CERTS: tls.caFile },
      })
      return { exitCode, stdout, stderr }
    }

    it.runIf(abortLeavesOrphan)('ends an unguarded process with the teardown error emitted on the stream Node created for the aborted request\'s response', async () => {
      const result = await runChild('unguarded')
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('InformationalError: socket idle timeout')
      expect(result.stderr).toContain('ClientHttp2Stream')
      expect(result.stdout).not.toContain('survived')
    }, CHILD_TIMEOUT_MS)

    it('keeps a guarded process running', async () => {
      const result = await runChild('guarded')
      expect(result.stderr).not.toContain('socket idle timeout')
      expect(result.stdout).toContain('survived the idle-session teardown')
      expect(result.exitCode).toBe(0)
    }, CHILD_TIMEOUT_MS)
  })

  it('recognizes only undici\'s informational idle timeout', () => {
    expect(isH2IdleTimeout(idleTimeout())).toBe(true)
    expect(isH2IdleTimeout(new Error('socket idle timeout'))).toBe(false)
    expect(isH2IdleTimeout(Object.assign(idleTimeout(), { code: 'UND_ERR_SOCKET' }))).toBe(false)
    expect(isH2IdleTimeout({ name: 'InformationalError', code: 'UND_ERR_INFO', message: 'socket idle timeout' })).toBe(false)
    expect(isH2IdleTimeout(null)).toBe(false)
  })

  it('consumes the teardown on a request stream and throws any other error that the stream has no other listener for', () => {
    const uninstall = installH2IdleGuard()
    try {
      const stream = announceStream(REQUEST_HEADERS)
      expect(() => stream.emit('error', idleTimeout())).not.toThrow()
      const failure = new Error('read ECONNRESET')
      expect(() => stream.emit('error', failure)).toThrow(failure)
    } finally {
      uninstall()
    }
  })

  it('leaves every error to the request stream\'s own listeners', () => {
    const uninstall = installH2IdleGuard()
    try {
      const stream = announceStream(REQUEST_HEADERS)
      const received: unknown[] = []
      stream.on('error', (error: unknown) => { received.push(error) })
      const failure = new Error('read ECONNRESET')
      const teardown = idleTimeout()
      expect(() => stream.emit('error', failure)).not.toThrow()
      expect(() => stream.emit('error', teardown)).not.toThrow()
      expect(received).toEqual([failure, teardown])
    } finally {
      uninstall()
    }
  })

  it.each([
    { received: 'response headers', headers: RESPONSE_HEADERS },
    { received: 'trailers', headers: TRAILERS },
  ])('consumes every error of a stream that Node creates for the $received of an aborted request', ({ headers }) => {
    const uninstall = installH2IdleGuard()
    try {
      const stream = announceStream(headers)
      expect(stream.listenerCount('error')).toBe(1)
      expect(() => stream.emit('error', new Error('read ECONNRESET'))).not.toThrow()
      expect(() => stream.emit('error', idleTimeout())).not.toThrow()
    } finally {
      uninstall()
    }
  })

  it('resumes that stream so it reads its response to the end, and leaves a request stream paused', async () => {
    const uninstall = installH2IdleGuard()
    try {
      expect(announceStream(REQUEST_HEADERS).readableFlowing).toBe(null)
      const orphan = announceStream(RESPONSE_HEADERS)
      expect(orphan.readableFlowing).toBe(true)
      orphan.end('the response body')
      await once(orphan, 'end')
    } finally {
      uninstall()
    }
  })

  it('adds one listener per stream while installs overlap, and none once the last install ends', () => {
    const uninstallFirst = installH2IdleGuard()
    const uninstallSecond = installH2IdleGuard()
    try {
      expect(announceStream(REQUEST_HEADERS).listenerCount('error')).toBe(1)
      expect(announceStream(RESPONSE_HEADERS).listenerCount('error')).toBe(1)
      uninstallFirst()
      expect(announceStream(REQUEST_HEADERS).listenerCount('error')).toBe(1)
    } finally {
      uninstallFirst()
      uninstallSecond()
    }
    expect(announceStream(REQUEST_HEADERS).listenerCount('error')).toBe(0)
    expect(announceStream(RESPONSE_HEADERS).readableFlowing).toBe(null)
  })
})
