/**
 * The audio API client says on music requests that it credits ACE Music, reads the model that made the audio, reads a
 * response within a bound and names a larger one, whether or not it states its length, says that audio whose download
 * broke off was made, keeps what a refusal says for a set of sounds, tells a request that was never sent from one that
 * the API may have charged, waits past undici's own time limits for a slow answer, and tells the set runner what each
 * failure means.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { describe, expect, it, onTestFinished } from 'vitest'
import { AudioApi, AudioRequestError, classifyFailure, MAX_AUDIO_BYTES, waitingFetch } from '../src/api.ts'

/** A body that never ends, a mebibyte at a time, and states no length. */
function endless(): ReadableStream<Uint8Array> {
  return new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)) } })
}

describe('AudioApi', () => {
  it('names an answer larger than it reads that states no length, instead of failing on the stream it reads', async () => {
    const api = new AudioApi({
      apiOrigin: 'https://api.example',
      access: async () => ({ token: 'token', reject: async () => {} }),
      fetch: async () => new Response(endless(), { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    })
    const call = api.generate('sound-effects', { text: 'boom' }, new AbortController().signal)
    await expect(call).rejects.toBeInstanceOf(AudioRequestError)
    await expect(call).rejects.toThrow(`WASD Engine answered with more than the ${String(MAX_AUDIO_BYTES)} bytes this tool reads.`)
    await expect(call).rejects.toMatchObject({ kind: 'lost', status: 200 })
  })

  it('says that audio whose download broke off after the API answered was made, and so charged', async () => {
    const broken = (): Response => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1000))
        controller.error(new TypeError('terminated'))
      },
    }), { status: 200, headers: { 'content-type': 'audio/wav', 'x-audio-duration-ms': '1000' } })
    const lost = await failureOf(broken)
    expect(lost).toMatchObject({ kind: 'lost', status: 200, message: 'The audio was made, but its download broke off. Make it again.' })
    // A signal that stops the download, such as a sound's own time limit, leaves the audio made and charged as well.
    const stopped = new AbortController()
    const cut: unknown = await answering(() => new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(1000))
        stopped.abort(new Error('the time limit ran out'))
      },
    }), { status: 200 })).generate('sound-effects', {}, stopped.signal).catch((thrown: unknown) => thrown)
    expect(cut).toBeInstanceOf(AudioRequestError)
    expect(cut).toMatchObject({ kind: 'lost', status: 200, message: 'The audio was made, but its download was stopped.' })
  })
})

describe('AudioApi audio routes', () => {
  /** A client that records each request's headers and answers each with an MP3 file and these headers. */
  function recording(answer: Record<string, string>): { readonly api: AudioApi; readonly sent: Headers[] } {
    const sent: Headers[] = []
    const api = new AudioApi({
      apiOrigin: 'https://api.example',
      access: async () => ({ token: 'token', reject: async () => {} }),
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers))
        return new Response(new Uint8Array(512), { status: 200, headers: { 'content-type': 'audio/mpeg', 'x-audio-duration-ms': '30000', ...answer } })
      },
    })
    return { api, sent }
  }

  it('says on music requests alone that this client credits ACE Music, beside the token that no route header replaces', async () => {
    const { api, sent } = recording({})
    for (const kind of ['speech', 'sound-effects', 'music'] as const) await api.generate(kind, {}, new AbortController().signal)
    expect(sent.map(headers => headers.get('x-wasd-audio-credits'))).toEqual([null, null, 'ace-music'])
    expect(sent.map(headers => headers.get('x-dsh-auth-token'))).toEqual(['token', 'token', 'token'])
  })

  it('reads the model that the API names, and takes each route\'s ElevenLabs model from an API that names none', async () => {
    const ace = await recording({ 'x-audio-model': 'ace-music-v1-flash' }).api.generate('music', {}, new AbortController().signal)
    expect(ace).toMatchObject({ durationMs: 30_000, model: 'ace-music-v1-flash' })
    const older = recording({}).api
    const models = []
    for (const kind of ['speech', 'sound-effects', 'music'] as const) models.push((await older.generate(kind, {}, new AbortController().signal)).model)
    expect(models).toEqual(['eleven_v4_turbo', 'eleven_text_to_sound_v3', 'music_v2_5'])
  })

  it('takes the route\'s ElevenLabs model for a model header that is not a model id', async () => {
    for (const named of ['', 'ace music', '-flash', 'a'.repeat(65), 'ace-music/../v1']) {
      const audio = await recording({ 'x-audio-model': named }).api.generate('music', {}, new AbortController().signal)
      expect(audio.model, JSON.stringify(named)).toBe('music_v2_5')
    }
    const longest = 'a'.repeat(64)
    expect((await recording({ 'x-audio-model': longest }).api.generate('music', {}, new AbortController().signal)).model).toBe(longest)
  })
})

/** A client whose every request gets this answer. */
function answering(response: () => Response): AudioApi {
  return new AudioApi({ apiOrigin: 'https://api.example', access: async () => ({ token: 'token', reject: async () => {} }), fetch: async () => response() })
}

/** What a sound effect request throws for an answer. */
async function failureOf(response: () => Response): Promise<AudioRequestError> {
  const error: unknown = await answering(response).generate('sound-effects', { prompt: 'boom' }, new AbortController().signal).catch((thrown: unknown) => thrown)
  if (!(error instanceof AudioRequestError)) throw new Error(`expected an AudioRequestError, got ${String(error)}`)
  return error
}

/** An answer of the API's error JSON with a status, its message, and headers. */
function refusal(status: number, message: string, headers: Record<string, string> = {}): () => Response {
  return () => new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }), { status, headers: { 'content-type': 'application/json', ...headers } })
}

describe('AudioRequestError for a set of sounds', () => {
  it('keeps the seconds a busy answer asks to wait, in the delay-seconds form only', async () => {
    expect(await failureOf(refusal(429, 'Busy.', { 'retry-after': '7' }))).toMatchObject({ status: 429, kind: 'status', retryAfterSeconds: 7 })
    expect((await failureOf(refusal(429, 'Busy.', { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }))).retryAfterSeconds).toBeUndefined()
    expect((await failureOf(refusal(429, 'Busy.'))).retryAfterSeconds).toBeUndefined()
  })

  it('keeps the API\'s own message, and names what a request met', async () => {
    const limit = await failureOf(refusal(402, 'Usage limit reached: the AI usage of this month is used up.'))
    expect(limit).toMatchObject({ status: 402, apiMessage: 'Usage limit reached: the AI usage of this month is used up.' })
    expect(limit.message).toBe('Usage limit reached: the AI usage of this month is used up. Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.')
    expect(await failureOf(() => new Response('', { status: 200, headers: { 'x-audio-duration-ms': '1000' } }))).toMatchObject({
      kind: 'unanswered', status: 200, message: 'WASD Engine answered without audio. The audio may have been made and charged.',
    })
    const signedOut: unknown = await new AudioApi({ apiOrigin: 'https://api.example', access: async () => undefined, fetch: () => Promise.reject(new Error('unused')) })
      .generate('sound-effects', {}, new AbortController().signal).catch((thrown: unknown) => thrown)
    expect(signedOut).toMatchObject({ kind: 'signed-out' })
  })

  it('names a refusal whose body breaks off by its status alone, so that a set still stops at the usage limit and waits when busy', async () => {
    const breaking = (status: number): () => Response => () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"type":"error","error":'))
        controller.error(new TypeError('terminated'))
      },
    }), { status, headers: { 'content-type': 'application/json', 'retry-after': '4' } })
    const limit = await failureOf(breaking(402))
    expect(limit).toMatchObject({
      status: 402, kind: 'status', apiMessage: undefined,
      message: 'Usage limit reached. Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.',
    })
    expect(classifyFailure(limit)).toEqual({ kind: 'stop' })
    expect(classifyFailure(await failureOf(breaking(429)))).toEqual({ kind: 'busy', retryAfterSeconds: 4 })
    expect(classifyFailure(await failureOf(breaking(503)))).toEqual({ kind: 'retry_then_stop', afterMs: 5000 })
    // Cancelling the call while it reads the refusal ends it with the call's own reason.
    const stopped = new AbortController()
    const cancelled: unknown = await answering(() => new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(10))
        stopped.abort(new Error('the turn was cancelled'))
      },
    }), { status: 402 })).generate('sound-effects', {}, stopped.signal).catch((thrown: unknown) => thrown)
    expect(cancelled).toEqual(new Error('the turn was cancelled'))
  })

  it('tries again only the 502 and 504 that the API made itself, and says that another may have been charged', async () => {
    const own = await failureOf(refusal(504, 'The audio service timed out. Try again.'))
    expect(own).toMatchObject({ kind: 'status', status: 504, message: 'WASD Engine could not make this audio (HTTP 504): The audio service timed out. Try again. Try again later.' })
    expect(classifyFailure(own)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    // A load balancer's page, and a proxy's JSON with a request id of its own.
    const others: Array<[number, string, Record<string, string>]> = [
      [502, '<html><body>502 Bad Gateway</body></html>', { 'content-type': 'text/html' }],
      [504, JSON.stringify({ error: { message: 'upstream timed out' } }), { 'content-type': 'application/json', 'x-request-id': 'proxy' }],
    ]
    for (const [status, body, headers] of others) {
      const error = await failureOf(() => new Response(body, { status, headers }))
      expect(error, String(status)).toMatchObject({
        kind: 'unanswered', status,
        message: `A server between this computer and WASD Engine at https://api.example answered HTTP ${String(status)} before WASD Engine did. `
          + 'The audio may have been made and charged.',
      })
      expect(classifyFailure(error), String(status)).toEqual({ kind: 'fail' })
    }
    // A voice search costs nothing, so its error names no charge.
    const search = await thrownBy(answering(() => new Response('Bad Gateway', { status: 502 })).voices({ query: 'knight' }, new AbortController().signal))
    expect(search).toMatchObject({ kind: 'unanswered', message: 'A server between this computer and WASD Engine at https://api.example answered HTTP 502 before WASD Engine did.' })
  })

  it('takes a 502 or 504 whose body breaks off for the API\'s own only with its request id', async () => {
    const breaking = (status: number, headers: Record<string, string>): () => Response => () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"type":"error","error":'))
        controller.error(new TypeError('terminated'))
      },
    }), { status, headers })
    const own = await failureOf(breaking(502, { 'x-request-id': 'req_1' }))
    expect(own).toMatchObject({ kind: 'status', status: 502, message: 'WASD Engine could not make this audio (HTTP 502). Try again later.' })
    expect(classifyFailure(own)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    expect(await failureOf(breaking(504, {}))).toMatchObject({ kind: 'unanswered', status: 504 })
  })
})

/** A client whose every request fails as `fetch` fails when its connection does. */
function failingWith(error: Error): AudioApi {
  return new AudioApi({ apiOrigin: 'https://api.example', access: async () => ({ token: 'token', reject: async () => {} }), fetch: () => Promise.reject(error) })
}

/** What a request of the client throws. */
async function thrownBy(call: Promise<unknown>): Promise<AudioRequestError> {
  const error: unknown = await call.catch((thrown: unknown) => thrown)
  if (!(error instanceof AudioRequestError)) throw new Error(`expected an AudioRequestError, got ${String(error)}`)
  return error
}

/** The `TypeError` that `fetch` throws when its connection fails with this code. */
function fetchFailed(code: string): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
}

describe('AudioApi when the connection fails', () => {
  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])('tries a request again that %s kept from being sent', async (code) => {
    const error = await thrownBy(failingWith(fetchFailed(code)).generate('sound-effects', {}, new AbortController().signal))
    expect(error).toMatchObject({ kind: 'unsent', status: undefined, message: `Cannot reach WASD Engine at https://api.example: fetch failed: ${code}` })
    expect(classifyFailure(error)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
  })

  it.each(['ECONNRESET', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])('says that a generation whose connection met %s may have been charged, and does not try it again', async (code) => {
    const error = await thrownBy(failingWith(fetchFailed(code)).generate('sound-effects', {}, new AbortController().signal))
    expect(error).toMatchObject({
      kind: 'unanswered', status: undefined,
      message: `The connection to WASD Engine at https://api.example failed before it answered: fetch failed: ${code}. The audio may have been made and charged.`,
    })
    expect(classifyFailure(error)).toEqual({ kind: 'fail' })
  })

  it('takes a failure without a connection code for one that may have been charged, and names no charge for a voice search', async () => {
    const generation = await thrownBy(failingWith(new TypeError('fetch failed')).generate('music', {}, new AbortController().signal))
    expect(generation).toMatchObject({ kind: 'unanswered', message: expect.stringMatching(/The audio may have been made and charged\.$/u) as string })
    const search = await thrownBy(failingWith(fetchFailed('ECONNRESET')).voices({ query: 'knight' }, new AbortController().signal))
    expect(search).toMatchObject({ kind: 'unanswered', message: 'The connection to WASD Engine at https://api.example failed before it answered: fetch failed: ECONNRESET.' })
  })
})

describe('waitingFetch', () => {
  /**
   * Start an API that answers a request with the account's token 2 s after it arrives and sends the audio 2 s after
   * that, longer than a time limit of 300 ms, which undici, checking its limits about every half second, enforces within
   * a second; a request without the token gets no answer.
   */
  async function slowApi(): Promise<string> {
    const server = createServer((request, response) => {
      if (request.headers['x-dsh-auth-token'] === undefined) return
      void (async () => {
        await delay(2_000)
        response.writeHead(200, { 'content-type': 'audio/wav', 'x-audio-duration-ms': '1000' })
        response.flushHeaders()
        await delay(2_000)
        response.end(Buffer.alloc(1000))
      })()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    onTestFinished(async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    })
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  }

  /** A client of the API at this origin that waits this long. */
  function waiting(origin: string, waitMs: number): AudioApi {
    return new AudioApi({ apiOrigin: origin, access: async () => ({ token: 'token', reject: async () => {} }), fetch: waitingFetch(waitMs) })
  }

  it('waits past the time limits of the process\'s dispatcher for the answer and for its body', async () => {
    const origin = await slowApi()
    const previous = getGlobalDispatcher()
    const impatient = new Agent({ headersTimeout: 300, bodyTimeout: 300 })
    setGlobalDispatcher(impatient)
    onTestFinished(async () => {
      setGlobalDispatcher(previous)
      await impatient.close()
    })
    const [plain, audio] = await Promise.all([
      fetch(`${origin}/v1/audio/sound-effects`, { method: 'POST' }).catch((thrown: unknown) => thrown),
      waiting(origin, 10_000).generate('sound-effects', { text: 'boom' }, new AbortController().signal),
    ])
    expect(plain).toMatchObject({ cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } })
    expect(audio).toMatchObject({ durationMs: 1000 })
    expect(audio.data.byteLength).toBe(1000)
  }, 20_000)

  it('gives up after its own time limit, on a generation that may have been charged', async () => {
    const error = await thrownBy(waiting(await slowApi(), 300).generate('sound-effects', { text: 'boom' }, new AbortController().signal))
    expect(error).toMatchObject({ kind: 'unanswered', message: expect.stringMatching(/The audio may have been made and charged\.$/u) as string })
  }, 20_000)
})

describe('classifyFailure', () => {
  it.each([
    ['a busy answer, after its retry-after', new AudioRequestError('busy', 429, { retryAfterSeconds: 3 }), { kind: 'busy', retryAfterSeconds: 3 }],
    ['a service that is down, once more and then the set stops', new AudioRequestError('down', 503), { kind: 'retry_then_stop', afterMs: 5000 }],
    ['the API\'s own bad gateway, once more', new AudioRequestError('bad gateway', 502), { kind: 'retry', afterMs: 2000, times: 1 }],
    ['the API\'s own gateway timeout, once more', new AudioRequestError('gateway timeout', 504), { kind: 'retry', afterMs: 2000, times: 1 }],
    ['a proxy\'s gateway timeout, which may have been charged, for its item alone', new AudioRequestError('proxy', 504, { kind: 'unanswered' }), { kind: 'fail' }],
    ['a request that was never sent, once more', new AudioRequestError('unsent', undefined, { kind: 'unsent' }), { kind: 'retry', afterMs: 2000, times: 1 }],
    ['a request without an answer, which may have been charged, for its item alone', new AudioRequestError('unanswered'), { kind: 'fail' }],
    ['a signed-out app, as a stop', new AudioRequestError('signed out', undefined, { kind: 'signed-out' }), { kind: 'stop' }],
    ['an expired sign-in, as a stop', new AudioRequestError('expired', 401), { kind: 'stop' }],
    ['the usage limit, as a stop', new AudioRequestError('limit', 402), { kind: 'stop' }],
    ['a refused account, as a stop', new AudioRequestError('refused', 403), { kind: 'stop' }],
    ['a refused prompt, for its item alone', new AudioRequestError('refused', 422), { kind: 'fail' }],
    ['a bad request, for its item alone', new AudioRequestError('bad', 400), { kind: 'fail' }],
    ['an answer without audio, for its item alone', new AudioRequestError('empty', 200, { kind: 'unanswered' }), { kind: 'fail' }],
    ['a sound past its own time limit, for its item alone', new AudioRequestError('late', undefined, { kind: 'timeout' }), { kind: 'fail' }],
    ['a download that broke off, for its item alone, since the API charged it', new AudioRequestError('lost', 200, { kind: 'lost' }), { kind: 'fail' }],
    ['a failure on this computer, for its item alone', new Error('disk full'), { kind: 'fail' }],
  ])('reads %s', (_case, error, failure) => {
    expect(classifyFailure(error)).toEqual(failure)
  })
})
