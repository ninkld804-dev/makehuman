/**
 * The WASD Engine API's audio routes, which make audio with ElevenLabs, or music with ACE Music on WASD Engine's own
 * servers, and price it against the signed-in account: `POST /v1/audio/voices`, `/v1/audio/speech`,
 * `/v1/audio/sound-effects`, and `/v1/audio/music`, and the account's voice clones: `POST /v1/audio/voices/clone` and
 * `DELETE /v1/audio/voices/<voice id>`. Each call sends the account's token in `x-dsh-auth-token` and never follows
 * redirects, and an audio answer names the model that made it in `x-audio-model`. A failed call throws
 * {@link AudioRequestError} with a message that says what the agent or the user can do and a code that says what failed,
 * and {@link classifyFailure} tells the set runner what such a failure means for one sound of a set and for the set.
 * {@link waitingFetch} sends the requests.
 * @module @deepseek-ai/dsh-elevenlabs/src/api
 */
import type { Dispatcher } from 'undici'
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { fetchFailureText, gatewayStatusFailure, requestNeverSent, retryAfterSeconds, type GatewayPauses, type SetFailure } from '@deepseek-ai/dsh-game-mcp/kit'
import type {
  ElevenLabsAudio, ElevenLabsAudioKind, ElevenLabsClone, ElevenLabsCloneChange, ElevenLabsVoicePage, ElevenLabsVoiceSource,
} from './types.ts'
import { ELEVENLABS_ERROR, type ElevenLabsErrorCode } from './errors.ts'

/** Largest audio file the client reads; the API answers at most 64 MiB. */
export const MAX_AUDIO_BYTES = 64 * 1024 * 1024

/** Largest JSON or error body the client reads. */
const MAX_JSON_BYTES = 4 * 1024 * 1024

/**
 * The header the API sets on every answer it makes itself, its errors included, and that a proxy or load balancer
 * answering in its place does not set.
 */
const REQUEST_ID_HEADER = 'x-request-id'

/**
 * The sentence that ends the message of a generation that may have reached the API without audio coming back: the API
 * charges audio once ElevenLabs made it, also when the answer does not arrive.
 */
export const MAYBE_CHARGED = 'The audio may have been made and charged.'

/** Pause before a sound is tried again after a connection that never sent its request, or the API's own 502 or 504. */
const RETRY_PAUSE_MS = 2_000

/** Pause before a sound is tried again after a 503; a second 503 stops the set. */
const UNAVAILABLE_PAUSE_MS = 5_000

/** The pauses before a sound that met a gateway status is tried again. */
const PAUSES: GatewayPauses = { retryMs: RETRY_PAUSE_MS, unavailableMs: UNAVAILABLE_PAUSE_MS }

/**
 * What a failed request met: an error status; a connection that never sent the request (`unsent`); no audio back from
 * a request that may have reached the API, because the connection failed, a server on the way answered a 502 or 504
 * before the API did, or the API answered without audio (`unanswered`); a signed-out app; no answer within the
 * generation's time limit; or audio whose download broke off after the API answered with it, which the API charged
 * when it answered.
 */
export type AudioFailureKind = 'status' | 'unsent' | 'unanswered' | 'signed-out' | 'timeout' | 'lost'

/** What an {@link AudioRequestError} carries beside its message and status. */
export interface AudioFailureDetails {
  /** What the request met. Default: `status` with a status, else `unanswered`. */
  readonly kind?: AudioFailureKind | undefined
  /** Seconds the API asked to wait before trying again, from its `retry-after` header. */
  readonly retryAfterSeconds?: number | undefined
  /** The API's own message, when its error body had one. */
  readonly apiMessage?: string | undefined
}

/**
 * The code of a failed request: `ELEVENLABS_ACCOUNT` for a signed-out app or a refused sign-in (401, 403),
 * `ELEVENLABS_GENERATION_TIMEOUT` for no answer within a generation's time limit, `ELEVENLABS_USAGE_LIMIT` for the usage
 * limit (402), `ELEVENLABS_BUSY` for a busy ElevenLabs (429), `ELEVENLABS_DECLINED` for a request that ElevenLabs
 * declined (422), `ELEVENLABS_UNAVAILABLE` for a server error (5xx), also a 502 or 504 that a server on the way answered,
 * and `ELEVENLABS_REQUEST` for any other failure.
 * @param kind - what the request met.
 * @param status - the HTTP status, if a response arrived.
 * @returns the code.
 */
function requestCode(kind: AudioFailureKind, status: number | undefined): ElevenLabsErrorCode {
  if (kind === 'signed-out' || status === 401 || status === 403) return ELEVENLABS_ERROR.account
  if (kind === 'timeout') return ELEVENLABS_ERROR.generationTimeout
  if (status === 402) return ELEVENLABS_ERROR.usageLimit
  if (status === 429) return ELEVENLABS_ERROR.busy
  if (status === 422) return ELEVENLABS_ERROR.declined
  if (status !== undefined && status >= 500) return ELEVENLABS_ERROR.unavailable
  return ELEVENLABS_ERROR.request
}

/** A request the API refused or could not finish; the message is model-facing, and the code says what failed. */
export class AudioRequestError extends HarnessError {
  override name = 'AudioRequestError'
  declare readonly code: ElevenLabsErrorCode
  /** What the request met. */
  readonly kind: AudioFailureKind
  /** Seconds the API asked to wait before trying again, when it said. */
  readonly retryAfterSeconds: number | undefined
  /** The API's own message, when its error body had one. */
  readonly apiMessage: string | undefined
  /**
   * @param message - what happened and what to do.
   * @param status - the HTTP status, or undefined when no response arrived.
   * @param details - the failure's kind, the API's retry-after, and the API's own message.
   */
  constructor(message: string, readonly status?: number, details: AudioFailureDetails = {}) {
    const kind = details.kind ?? (status === undefined ? 'unanswered' : 'status')
    super(message, requestCode(kind, status))
    this.kind = kind
    this.retryAfterSeconds = details.retryAfterSeconds
    this.apiMessage = details.apiMessage
  }
}

/**
 * What a failed sound effect means for its item and for the set, as the set runner of `@deepseek-ai/dsh-game-mcp/kit`
 * reads it. A busy API (429) waits its retry-after and tries again. A connection that never sent the request, and the
 * API's own 502 and 504, are tried once more; a 503 once more, and then the set stops. A signed-out app, a refused
 * sign-in (401, 403), and the usage limit (402) stop the set. Any other refusal, such as a prompt ElevenLabs rejects
 * (400, 422), fails the item alone. So do a request that may have reached the API without audio coming back, as when
 * the connection failed, a server on the way answered a 502 or 504 in the API's place, the API answered without audio,
 * or no answer came in the generation's time limit, audio whose download broke off, and a failure on this computer: the
 * API may have made and charged that sound, and trying again could pay for it twice.
 * @param error - what the generation threw.
 * @returns what the runner does.
 */
export function classifyFailure(error: unknown): SetFailure {
  if (!(error instanceof AudioRequestError)) return { kind: 'fail' }
  switch (error.kind) {
    case 'signed-out':
      return { kind: 'stop' }
    case 'unsent':
      return { kind: 'retry', afterMs: RETRY_PAUSE_MS, times: 1 }
    case 'unanswered':
    case 'timeout':
    case 'lost':
      return { kind: 'fail' }
    case 'status':
      return gatewayStatusFailure(error.status, error.retryAfterSeconds, PAUSES)
  }
}

/** The signed-in account's credential for one request. */
export interface AudioAccess {
  /** The account's token. */
  readonly token: string
  /** Report that the API refused the token, which signs the account out when it is still the stored one. */
  reject(): Promise<void>
}

/** What the client needs from its plugin. */
export interface AudioApiOptions {
  /** Origin of the WASD Engine API, such as `https://api.wasdengine.com`. */
  readonly apiOrigin: string
  /**
   * The signed-in account's credential for a request URL.
   * @param url - the request URL.
   * @returns the credential, or undefined while signed out.
   */
  readonly access: (url: string) => Promise<AudioAccess | undefined>
  /** HTTP client; the plugin passes {@link waitingFetch}. */
  readonly fetch: typeof fetch
}

/* jscpd:ignore-start -- the image generation plugin sends its requests to the same API the same way, and the two
 * plugins share no runtime package that may load undici. */
/**
 * `fetch` through the process's undici dispatcher, which routes by the proxy settings, waiting up to `waitMs` for an
 * answer's headers and for each part of its body. undici's own limits, 300 s each, are shorter than the API's longest
 * generations, and a generation they cut off may still be made and charged.
 * @param waitMs - how long a request waits for the answer's headers, and then for each part of its body.
 * @returns the HTTP client.
 */
export function waitingFetch(waitMs: number): typeof fetch {
  return async (input, init) => {
    const { Dispatcher1Wrapper, getGlobalDispatcher } = await import('undici')
    const limits = { headersTimeout: waitMs, bodyTimeout: waitMs }
    const waiting = getGlobalDispatcher().compose(dispatch => (options, handler) => dispatch({ ...options, ...limits }, handler))
    // Dispatcher1Wrapper lets the fetch of an older Node, whose undici is older than this one, use the dispatcher.
    // proxy-exempt: the process's dispatcher, which routes by the proxy settings, with the time limits of these requests.
    const request: RequestInit & { readonly dispatcher: Dispatcher } = { ...init, dispatcher: new Dispatcher1Wrapper(waiting) }
    return await fetch(input, request)
  }
}
/* jscpd:ignore-end */

/** Fields of a voice search, as the API names them. */
export interface VoiceQuery {
  readonly query?: string
  readonly source?: ElevenLabsVoiceSource
  readonly gender?: string
  readonly age?: string
  readonly accent?: string
  readonly language?: string
  readonly use_case?: string
  readonly page?: number
  readonly page_size?: number
}

const VoicesJson = z.object({
  source: z.enum(['library', 'default', 'mine']),
  page: z.number().int().min(0),
  has_more: z.boolean(),
  voices: z.array(z.object({
    voice_id: z.string(),
    name: z.string(),
    description: z.string(),
    gender: z.string(),
    age: z.string(),
    accent: z.string(),
    language: z.string(),
    use_case: z.string(),
    preview_url: z.string(),
  })),
})

const ErrorJson = z.object({ type: z.literal('error'), error: z.object({ type: z.string(), message: z.string() }) })

const ClonesJson = z.object({ name: z.string(), clones_used: z.number().int().min(0), clones_allowed: z.number().int().min(0) })
const CloneJson = ClonesJson.extend({ voice_id: z.string() })
const DeletedJson = ClonesJson.extend({ deleted: z.string() })

/** One recording sent for a clone. */
export interface CloneSample {
  /** File name, such as `take-1.wav`. */
  readonly name: string
  /** `audio/mpeg` or `audio/wav`. */
  readonly type: string
  readonly data: Buffer
}

/** What one clone sends; the consent fields record what the user confirmed and where. */
export interface CloneRequest {
  readonly name: string
  readonly description?: string
  readonly removeBackgroundNoise: boolean
  /** Version of the consent statement the user confirmed. */
  readonly consentStatement: string
  /** Where the user confirmed it: `app` (WASD Engine's approval prompt) or `mcp` (a connected agent's user). */
  readonly consentChannel: 'app' | 'mcp'
  readonly samples: readonly CloneSample[]
}

/** What a failed call was doing, as its error says. */
type Doing = 'make this audio' | 'search voices' | 'clone this voice' | 'delete this voice'

/** One audio route as the client calls it. */
interface AudioRoute {
  readonly path: string
  /**
   * Id of the model of an answer without `x-audio-model`: the ElevenLabs model that the route used before the API named
   * its models.
   */
  readonly model: string
  /** Request headers beside the token, `accept`, and `content-type`. */
  readonly headers: Readonly<Record<string, string>>
}

/**
 * The route of each kind of audio. A music request says in `x-wasd-audio-credits` that the tools credit ACE Music
 * wherever they show music it composed, and the API composes with ACE Music only the requests that say so.
 */
const AUDIO_ROUTES: Readonly<Record<ElevenLabsAudioKind, AudioRoute>> = {
  'speech': { path: '/v1/audio/speech', model: 'eleven_v4_turbo', headers: {} },
  'sound-effects': { path: '/v1/audio/sound-effects', model: 'eleven_text_to_sound_v3', headers: {} },
  'music': { path: '/v1/audio/music', model: 'music_v2_5', headers: { 'x-wasd-audio-credits': 'ace-music' } },
}

/** A model id that `x-audio-model` names: a letter or digit, then up to 63 letters, digits, `.`, `_`, or `-`. */
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u

/**
 * Read a response body up to a size.
 * @throws AudioRequestError when it is larger.
 */
async function readBounded(response: Response, limit: number, signal: AbortSignal): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (declared > limit) {
    await response.body?.cancel()
    throw new AudioRequestError(`WASD Engine answered with ${declared} bytes, more than the ${limit} this tool reads.`, response.status)
  }
  const chunks: Buffer[] = []
  let size = 0
  // Leaving the loop by a throw cancels the body through the iterator; the stream is locked to it meanwhile.
  for await (const chunk of response.body ?? []) {
    signal.throwIfAborted()
    size += chunk.byteLength
    if (size > limit) throw new AudioRequestError(`WASD Engine answered with more than the ${limit} bytes this tool reads.`, response.status)
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks, size)
}

/* jscpd:ignore-start -- the image generation plugin tells the same API's own error answers from a proxy's the same way,
 * by its error JSON and its request id header. */
/**
 * What the body of an answer with an error status says.
 * @returns the API's message when the body is the API's error JSON, and whether the API made the answer itself: true
 * for its error JSON, false for any other body, and, for a body that broke off, whether the answer has the header the
 * API sets.
 * @throws the signal's reason when it aborts while the body is read.
 */
async function errorBody(
  response: Response, signal: AbortSignal,
): Promise<{ readonly message: string | undefined; readonly fromApi: boolean }> {
  try {
    const parsed = ErrorJson.safeParse(JSON.parse((await readBounded(response, MAX_JSON_BYTES, signal)).toString('utf8')))
    return parsed.success ? { message: parsed.data.error.message, fromApi: true } : { message: undefined, fromApi: false }
  } catch (error) {
    signal.throwIfAborted()
    // A body that is not JSON, or larger than the API's errors, is not the API's. One that broke off leaves the status
    // to explain the failure.
    const brokeOff = !(error instanceof SyntaxError || error instanceof AudioRequestError)
    return { message: undefined, fromApi: brokeOff && response.headers.has(REQUEST_ID_HEADER) }
  }
}
/* jscpd:ignore-end */

/** The WASD Engine audio API as the tools call it. */
export class AudioApi {
  /** @param options - API origin, credential, and HTTP client. */
  constructor(private readonly options: AudioApiOptions) {}

  private async send(
    method: 'POST' | 'DELETE', path: string, body: { readonly json: object } | { readonly form: FormData } | undefined,
    signal: AbortSignal, accept: string, doing: Doing, headers: Readonly<Record<string, string>> = {},
  ): Promise<Response> {
    const url = new URL(path, this.options.apiOrigin).href
    const access = await this.options.access(url)
    if (access === undefined) {
      throw new AudioRequestError('WASD Engine is signed out, and ElevenLabs audio is made through the signed-in account. Ask the user to sign in to WASD Engine, then try again.', undefined, { kind: 'signed-out' })
    }
    let response: Response
    try {
      response = await this.options.fetch(url, {
        method,
        redirect: 'error',
        signal,
        headers: {
          ...headers,
          'x-dsh-auth-token': access.token,
          'accept': accept,
          ...body !== undefined && 'json' in body ? { 'content-type': 'application/json' } : {},
        },
        ...body === undefined ? {} : { body: 'json' in body ? JSON.stringify(body.json) : body.form },
      })
    } catch (error) {
      signal.throwIfAborted()
      const why = fetchFailureText(error)
      if (requestNeverSent(error)) throw new AudioRequestError(`Cannot reach WASD Engine at ${this.options.apiOrigin}: ${why}`, undefined, { kind: 'unsent' })
      // Of the requests that may have reached the API, only a generation is charged.
      const charged = doing === 'make this audio' ? ` ${MAYBE_CHARGED}` : ''
      throw new AudioRequestError(`The connection to WASD Engine at ${this.options.apiOrigin} failed before it answered: ${why}.${charged}`, undefined, { kind: 'unanswered' })
    }
    if (response.ok) return response
    if (response.status === 401) await access.reject()
    throw await this.failure(response, signal, doing)
  }

  private async post(
    path: string, body: object, signal: AbortSignal, accept: string, doing: Doing, headers?: Readonly<Record<string, string>>,
  ): Promise<Response> {
    return await this.send('POST', path, { json: body }, signal, accept, doing, headers)
  }

  private async json<T>(response: Response, schema: z.ZodType<T>, signal: AbortSignal, what: string): Promise<T> {
    let json: unknown
    try {
      json = JSON.parse((await readBounded(response, MAX_JSON_BYTES, signal)).toString('utf8'))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      json = undefined
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new AudioRequestError(`WASD Engine answered ${what} in an unexpected way.`, response.status)
    return parsed.data
  }

  /**
   * The error of an answer with an error status, worded by its status and the API's message. A 502 or 504 that the API
   * did not make itself, as a proxy's or a load balancer's that may have passed the request on, is kind `unanswered`.
   * @throws the signal's reason when it aborts while the body is read.
   */
  private async failure(response: Response, signal: AbortSignal, doing: Doing): Promise<AudioRequestError> {
    const { message, fromApi } = await errorBody(response, signal)
    const status = response.status
    if ((status === 502 || status === 504) && !fromApi) {
      // Of the requests that may have reached the API, only a generation is charged.
      const charged = doing === 'make this audio' ? ` ${MAYBE_CHARGED}` : ''
      return new AudioRequestError(`A server between this computer and WASD Engine at ${this.options.apiOrigin} answered HTTP ${String(status)} `
        + `before WASD Engine did.${charged}`, status, { kind: 'unanswered' })
    }
    const details = { apiMessage: message }
    switch (status) {
      case 401:
        return new AudioRequestError('The WASD Engine sign-in has expired. Ask the user to sign in to WASD Engine again, then try again.', status, details)
      case 402:
        return new AudioRequestError(`${message ?? 'Usage limit reached.'} Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.`, status, details)
      case 403:
        return new AudioRequestError(message ?? 'WASD Engine refused the signed-in account.', status, details)
      case 429:
        return new AudioRequestError('ElevenLabs is busy. Wait a few seconds, then try again.', status, { ...details, retryAfterSeconds: retryAfterSeconds(response) })
      default:
        if (status >= 500 || message === undefined) {
          return new AudioRequestError(`WASD Engine could not ${doing} (HTTP ${status})${message === undefined ? '.' : `: ${message}`} Try again later.`, status, details)
        }
        return new AudioRequestError(`ElevenLabs could not ${doing}: ${message}`, status, details)
    }
  }

  /**
   * Find voices.
   * @param query - search fields.
   * @param signal - cancellation.
   * @returns one page of voices.
   */
  async voices(query: VoiceQuery, signal: AbortSignal): Promise<ElevenLabsVoicePage> {
    const response = await this.post('/v1/audio/voices', query, signal, 'application/json', 'search voices')
    const found = await this.json(response, VoicesJson, signal, 'the voice search')
    return {
      source: found.source,
      page: found.page,
      hasMore: found.has_more,
      voices: found.voices.map(voice => ({
        voiceId: voice.voice_id,
        name: voice.name,
        description: voice.description,
        gender: voice.gender,
        age: voice.age,
        accent: voice.accent,
        language: voice.language,
        useCase: voice.use_case,
        previewUrl: voice.preview_url,
      })),
    }
  }

  /**
   * Make one audio file.
   * @param kind - speech, sound effects, or music.
   * @param body - the route's fields.
   * @param signal - cancellation; a generation the API finished is still charged.
   * @returns the file, its length, and the model that made it.
   * @throws {AudioRequestError} when the app is signed out, the request is never sent (kind `unsent`), the connection
   * fails after it opened, a server on the way answers a 502 or 504 before the API did, or the API answers without audio
   * (kind `unanswered`, which the API may have charged), the API refuses the request, and with kind `lost` when the
   * download of the audio breaks off after the API answered with it, also when the signal stops it, which the API
   * charged when it answered; the signal's reason once it aborts before the API answered.
   */
  async generate(kind: ElevenLabsAudioKind, body: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<ElevenLabsAudio> {
    const route = AUDIO_ROUTES[kind]
    const response = await this.post(route.path, body, signal, 'audio/*', 'make this audio', route.headers)
    let data: Buffer
    try {
      data = await readBounded(response, MAX_AUDIO_BYTES, signal)
    } catch (error) {
      // The API charges audio when it answers with it, so the error says that this audio was made, also when the signal
      // stopped its download.
      const why = signal.aborted
        ? 'its download was stopped.'
        : error instanceof AudioRequestError ? error.message : 'its download broke off. Make it again.'
      throw new AudioRequestError(`The audio was made, but ${why}`, response.status, { kind: 'lost' })
    }
    const durationMs = Number(response.headers.get('x-audio-duration-ms'))
    if (data.byteLength === 0 || !Number.isInteger(durationMs) || durationMs <= 0) {
      throw new AudioRequestError(`WASD Engine answered without audio. ${MAYBE_CHARGED}`, response.status, { kind: 'unanswered' })
    }
    // An API from before it named its models answers without the header, and each of its routes used one ElevenLabs model.
    const named = response.headers.get('x-audio-model')
    const model = named !== null && MODEL_ID_PATTERN.test(named) ? named : route.model
    return { data, durationMs, model }
  }

  /**
   * Clone a voice from recordings, for the signed-in account only.
   * @param request - name, recordings, and the consent the user confirmed.
   * @param signal - cancellation; a clone the API finished stays in the account.
   * @returns the new voice and how many clones the account keeps.
   */
  async cloneVoice(request: CloneRequest, signal: AbortSignal): Promise<ElevenLabsClone> {
    const form = new FormData()
    form.set('name', request.name)
    if (request.description !== undefined && request.description !== '') form.set('description', request.description)
    form.set('remove_background_noise', String(request.removeBackgroundNoise))
    form.set('consent', 'true')
    form.set('consent_statement', request.consentStatement)
    form.set('consent_channel', request.consentChannel)
    for (const sample of request.samples) form.append('files', new Blob([new Uint8Array(sample.data)], { type: sample.type }), sample.name)
    const response = await this.send('POST', '/v1/audio/voices/clone', { form }, signal, 'application/json', 'clone this voice')
    const clone = await this.json(response, CloneJson, signal, 'the clone')
    return { voiceId: clone.voice_id, name: clone.name, clonesUsed: clone.clones_used, clonesAllowed: clone.clones_allowed }
  }

  /**
   * Delete one of the account's clones, which frees its place.
   * @param voiceId - the clone's voice id.
   * @param signal - cancellation.
   * @returns the deleted voice and how many clones the account keeps.
   */
  async deleteVoice(voiceId: string, signal: AbortSignal): Promise<ElevenLabsCloneChange> {
    const response = await this.send('DELETE', `/v1/audio/voices/${encodeURIComponent(voiceId)}`, undefined, signal, 'application/json', 'delete this voice')
    const deleted = await this.json(response, DeletedJson, signal, 'the deletion')
    return { voiceId: deleted.deleted, name: deleted.name, clonesUsed: deleted.clones_used, clonesAllowed: deleted.clones_allowed }
  }
}

/** The code of a sound's own time limit, which the error of a generation it ended also carries. */
const GENERATION_TIMEOUT = ELEVENLABS_ERROR.generationTimeout

/**
 * Make one sound within its own time limit.
 * @param api - the WASD Engine audio API.
 * @param kind - what the sound is.
 * @param body - the request's fields.
 * @param signal - the call's cancellation.
 * @param limitMs - the sound's own time limit in milliseconds.
 * @returns the sound.
 * @throws {AudioRequestError} with kind `timeout` and code `ELEVENLABS_GENERATION_TIMEOUT` when `limitMs` ended the
 * request before the API answered, which the API may still have made and charged; otherwise what
 * {@link AudioApi.generate} throws, with kind `lost` also when `limitMs` stopped the download of audio that the API
 * answered with and charged.
 */
export async function generateWithin(
  api: AudioApi, kind: ElevenLabsAudioKind, body: Readonly<Record<string, unknown>>, signal: AbortSignal, limitMs: number,
): Promise<ElevenLabsAudio> {
  using bounded = deadline(signal, limitMs, GENERATION_TIMEOUT)
  try {
    return await api.generate(kind, body, bounded.signal)
  } catch (error) {
    // Audio whose download broke off was made and charged, so its error stays, also when this limit stopped it.
    if (error instanceof AudioRequestError && error.kind === 'lost') throw error
    if (!signal.aborted && timeoutOf(bounded.signal, GENERATION_TIMEOUT) !== undefined) {
      throw new AudioRequestError(`ElevenLabs did not finish within ${Math.round(limitMs / 1000)} s. ${MAYBE_CHARGED}`, undefined, { kind: 'timeout' })
    }
    throw error
  }
}
