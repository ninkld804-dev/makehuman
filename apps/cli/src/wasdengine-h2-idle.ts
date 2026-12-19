/**
 * Keep the teardown of an HTTP/2 session from ending a `dsh` process through a stream that nothing listens to.
 *
 * undici 8, which Node 26 bundles for its built-in `fetch`, negotiates HTTP/2 by default. When the response HEADERS of
 * a request that undici already aborted arrive, Node before 24.24.0 and 26.15.0 (nodejs/node#67372) creates a new
 * `ClientHttp2Stream` for them (nodejs/undici#6143; `onSessionHeaders` in Node's HTTP/2 core). Nothing listens to that
 * orphan or reads it, so it stays in the session's streams, and whatever ends the session destroys it with an error:
 * undici's `InformationalError('socket idle timeout')` once the session stays idle for its keep-alive timeout, a
 * GOAWAY, the server closing or resetting the connection, a session error, an unanswered PING, or
 * `dispatcher.destroy(error)`. The error is uncaught, and the launcher's fail-loud handler exits the process.
 *
 * The guard gives every client HTTP/2 stream an `error` listener as Node creates it, whichever dispatcher opened the
 * session. Node announces a stream that `request()` creates with its request headers, which always hold `:method`: its
 * listener consumes the idle-session teardown and throws any other error that the stream has no other listener for, as
 * `emit` would have thrown it. Node announces an orphan with the headers it received, the response's, or the trailers'
 * when they come after the request's stream left the session, which hold no `:method`: its listener consumes every
 * error, and the guard resumes it, so it reads its response to the end and Node removes it from the session.
 * @module @deepseek-ai/dsh/wasdengine-h2-idle
 */

import diagnosticsChannel from 'node:diagnostics_channel'
import type { ClientHttp2Stream } from 'node:http2'

/** Node publishes {@link StreamCreated} on this channel when it creates a client stream. */
const STREAM_CREATED_CHANNEL = 'http2.client.stream.created'

/** The message of {@link STREAM_CREATED_CHANNEL}. */
interface StreamCreated {
  readonly stream: ClientHttp2Stream
  /**
   * The request headers of a stream that `ClientHttp2Session.request()` creates, which always hold `:method`; the
   * received headers, a response's or its trailers', of a stream that Node creates for HEADERS on a stream id the session
   * no longer tracks.
   */
  readonly headers: Readonly<Record<string, unknown>>
}

/**
 * Whether a value is undici's informational HTTP/2 idle-session teardown.
 * @param error - the value a stream emitted.
 * @returns true for an `InformationalError` with code `UND_ERR_INFO` whose message names the socket idle timeout.
 */
export function isH2IdleTimeout(error: unknown): boolean {
  return error instanceof Error
    && error.name === 'InformationalError'
    && 'code' in error && error.code === 'UND_ERR_INFO'
    && error.message.includes('socket idle timeout')
}

/**
 * Streams that carry the listener. It spans installs as Node's channel does, so overlapping installs, such as two
 * profiles booted in one test process, add one listener per stream and its `listenerCount` test stays exact.
 */
const guarded = new WeakSet<ClientHttp2Stream>()

/**
 * The `error` listener of an orphan. Its errors belong to a request that undici already ended, so none of them is
 * thrown.
 * @param _error - the error the orphan emitted.
 */
function consumeOrphanError(_error: unknown): void {}

function guardStream(message: unknown): void {
  const { stream, headers } = message as StreamCreated
  if (guarded.has(stream)) return
  guarded.add(stream)
  if (!(':method' in headers)) {
    stream.on('error', consumeOrphanError)
    stream.resume()
    return
  }
  stream.on('error', (error: unknown) => {
    if (isH2IdleTimeout(error)) return
    if (stream.listenerCount('error') === 1) throw error
  })
}

/**
 * Give every client HTTP/2 stream that Node creates from now on the guard's `error` listener, and resume every orphan.
 *
 * Streams created before the call, or after the returned function runs while no other install is active, get none. A
 * stream keeps its listener after removal.
 * @returns a function that ends this install.
 */
export function installH2IdleGuard(): () => void {
  const onStreamCreated = (message: unknown): void => { guardStream(message) }
  diagnosticsChannel.subscribe(STREAM_CREATED_CHANNEL, onStreamCreated)
  return () => { diagnosticsChannel.unsubscribe(STREAM_CREATED_CHANNEL, onStreamCreated) }
}
