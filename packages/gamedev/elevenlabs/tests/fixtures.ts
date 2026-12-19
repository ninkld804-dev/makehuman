/**
 * A fake WASD Engine API on loopback HTTP for the ElevenLabs specs: the audio routes and the clone routes, answering
 * with canned voices, audio, and clones, or with an error status a spec sets. Each audio answer may wait for the spec's
 * `hold` while the fake counts the audio requests in flight, until each is answered or its client goes away. A sound
 * effect is a real WAV take, or whatever a spec's `sound` returns, and its answer may break off after its first bytes
 * or never come, its connection closed. An audio answer names the model a spec sets, or none. It records each request
 * with its method, token, credits header, and body: the JSON object, or a clone's form fields with each file's name,
 * type, and size.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encodeWav16 } from '@deepseek-ai/dsh-game-audio/audio'
import { vi } from 'vitest'

/** One request the fake received. */
export interface FakeRequest {
  readonly method: string
  /** Path, such as `/v1/audio/speech`. */
  readonly path: string
  /** The `x-dsh-auth-token` header. */
  readonly token: string | undefined
  /** The `x-wasd-audio-credits` header. */
  readonly credits: string | undefined
  /** The parsed JSON body, or a clone's form fields. */
  readonly body: Record<string, unknown>
}

/** The id of the clone the fake makes. */
export const CLONE_ID = 'CloneRhea00000000000'

/** An error answer: status, the API's error message, and the seconds of its `retry-after` header. */
export interface FakeFailure {
  readonly status: number
  readonly message?: string
  readonly retryAfter?: number
}

/** A running fake API. */
export interface FakeAudioApi {
  /** Origin of the fake, such as `http://127.0.0.1:1234`. */
  readonly origin: string
  /** Every request, in order. */
  readonly requests: FakeRequest[]
  /** An error answer for every request to a path, until removed. */
  readonly failures: Map<string, FakeFailure>
  /** An error answer for one sound effect request, by its body; undefined answers with the sound. */
  fail: ((body: Record<string, unknown>) => FakeFailure | undefined) | undefined
  /** The file of a .wav sound effect, by its body. Default: {@link SOUND}. */
  sound: (body: Record<string, unknown>) => Buffer
  /** The `x-audio-model` header of each audio answer; undefined sends none, as the API did before it named models. */
  model: string | undefined
  /** Waited for before an audio request is answered, by its body. */
  hold: ((body: Record<string, unknown>) => Promise<void>) | undefined
  /**
   * Whether a sound effect's answer breaks off after its status, its headers, and half of its file, as a dropped
   * connection ends it, by its body.
   */
  breakOff: ((body: Record<string, unknown>) => boolean) | undefined
  /**
   * Whether an audio answer stops after its status, its headers, and half of its file, and stays open until its client
   * goes away, by its body.
   */
  stall: ((body: Record<string, unknown>) => boolean) | undefined
  /** Whether a sound effect request's connection closes once the request arrived, without an answer, by its body. */
  drop: ((body: Record<string, unknown>) => boolean) | undefined
  /** Audio requests being answered now; a request whose client went away no longer counts. */
  inFlight: number
  /** Most audio requests answered at once. */
  mostInFlight: number
  /** Stop listening. */
  close(): Promise<void>
}

/** The bytes the fake sends for an MP3 file. */
export const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(509, 1)])

/** The bytes the fake sends for a WAV file of speech; no decoder reads them. */
export const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(300, 2)])

/** What a take of {@link take} holds. */
export interface TakeOptions {
  /** Length in seconds. Default: 0.6. */
  readonly seconds?: number
  readonly sampleRate?: number
  readonly channels?: number
  /** Seconds at which a burst of noise starts, each decaying over 0.12 s. Default: one at 0.1 s. */
  readonly bursts?: readonly number[]
  /** Peak of the noise, where 1 is full scale. Default: 0.25. */
  readonly level?: number
  /** Noise at one level over the whole take, as rain or a hum, instead of bursts. */
  readonly steady?: boolean
}

/**
 * A 16-bit WAV take, the same for the same options: noise in bursts that decay, or noise at one level, between
 * silence.
 * @param options - what the take holds.
 * @returns the file.
 */
export function take(options: TakeOptions = {}): Buffer {
  const { seconds = 0.6, sampleRate = 48_000, channels = 2, bursts = [0.1], level = 0.25, steady = false } = options
  const frames = Math.round(seconds * sampleRate)
  const samples = new Float32Array(frames * channels)
  // Xorshift noise, the same on every run.
  let seed = 0x2545_f491
  const noise = (): number => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 2_147_483_648 - 1
  }
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / sampleRate
    let envelope = steady ? 1 : 0
    for (const start of steady ? [] : bursts) {
      if (time >= start && time < start + 0.12) envelope = Math.max(envelope, Math.exp(-(time - start) * 30))
    }
    for (let channel = 0; channel < channels; channel++) {
      samples[frame * channels + channel] = envelope === 0 ? 0 : noise() * level * envelope
    }
  }
  return Buffer.from(encodeWav16({ sampleRate, channels, frames, samples }))
}

/** The take the fake sends for a .wav sound effect: one burst of noise 0.1 s into 0.6 s of 48 kHz stereo. */
export const SOUND = take()

/** The voices the fake lists. */
export const VOICES = [
  {
    voice_id: 'LvmvHEBEmMJBJw9UuhwO',
    name: 'Eldrin - Wise Ancient Wizard',
    description: 'A deep, resonant, and warm voice infused with centuries of wisdom and subtle magic, perfect for fantasy audiobooks, epic RPG questgivers, game cutscenes, and immersive lore channels.',
    gender: 'male',
    age: 'old',
    accent: 'british',
    language: 'en',
    use_case: 'characters_animation',
    preview_url: 'https://storage.example/eldrin.mp3',
  },
  {
    voice_id: 'JBFqnCBsd6RMkjVDRZzb',
    name: 'George',
    description: '',
    gender: 'male',
    age: '',
    accent: '',
    language: '',
    use_case: '',
    preview_url: '',
  },
]

/** The route of sound effects. */
const SOUND_PATH = '/v1/audio/sound-effects'

/** The length the fake reports for each kind of audio, in milliseconds. */
export const DURATIONS: Readonly<Record<string, number>> = {
  '/v1/audio/speech': 1725,
  '/v1/audio/sound-effects': 2000,
  '/v1/audio/music': 30_000,
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const raw = Buffer.concat(chunks)
  const type = request.headers['content-type'] ?? ''
  if (type.startsWith('multipart/form-data')) {
    const form = await new Request('http://fake/', { method: 'POST', headers: { 'content-type': type }, body: raw }).formData()
    const fields: Record<string, unknown> = { files: [] }
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') fields[name] = value
      else (fields.files as unknown[]).push({ name: value.name, type: value.type, size: value.size })
    }
    return fields
  }
  const text = raw.toString('utf8')
  const parsed: unknown = text === '' ? {} : JSON.parse(text)
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

function answer(fake: FakeAudioApi, request: FakeRequest, response: ServerResponse): void {
  const failure = fake.failures.get(request.path) ?? (request.path === SOUND_PATH ? fake.fail?.(request.body) : undefined)
  if (failure !== undefined) {
    const body = failure.message === undefined ? 'oops' : JSON.stringify({ type: 'error', error: { type: 'api_error', message: failure.message } })
    response.writeHead(failure.status, {
      'content-type': failure.message === undefined ? 'text/plain' : 'application/json',
      ...failure.retryAfter === undefined ? {} : { 'retry-after': String(failure.retryAfter) },
    })
    response.end(body)
    return
  }
  if (request.path === SOUND_PATH && fake.drop?.(request.body) === true) {
    response.socket?.destroy()
    return
  }
  if (request.path === '/v1/audio/voices/clone') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ voice_id: CLONE_ID, name: request.body.name, clones_used: 1, clones_allowed: 3 }))
    return
  }
  if (request.method === 'DELETE' && request.path.startsWith('/v1/audio/voices/')) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ deleted: request.path.slice('/v1/audio/voices/'.length), name: 'Captain Rhea', clones_used: 0, clones_allowed: 3 }))
    return
  }
  if (request.path === '/v1/audio/voices') {
    const page = typeof request.body.page === 'number' ? request.body.page : 0
    const source = request.body.source === 'default' || request.body.source === 'mine' ? request.body.source : 'library'
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ source, page, has_more: page === 0, voices: page === 0 ? VOICES : [] }))
    return
  }
  const duration = DURATIONS[request.path]
  if (duration === undefined) {
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'Not found.' } }))
    return
  }
  const wav = request.body.format === 'wav'
  const file = !wav ? MP3 : request.path === SOUND_PATH ? fake.sound(request.body) : WAV
  const headers = {
    'content-type': wav ? 'audio/wav' : 'audio/mpeg', 'x-audio-duration-ms': String(duration), 'content-length': String(file.length),
    ...fake.model === undefined ? {} : { 'x-audio-model': fake.model },
  }
  response.writeHead(200, headers)
  if (request.path === SOUND_PATH && fake.breakOff?.(request.body) === true) {
    response.write(file.subarray(0, Math.floor(file.length / 2)), () => { response.destroy() })
    return
  }
  if (fake.stall?.(request.body) === true) {
    response.write(file.subarray(0, Math.floor(file.length / 2)))
    return
  }
  response.end(file)
}

/**
 * Start a fake API on a free loopback port.
 * @returns the running fake; close it in teardown.
 */
export async function startFakeAudioApi(): Promise<FakeAudioApi> {
  const fake: FakeAudioApi = {
    origin: '',
    requests: [],
    failures: new Map(),
    fail: undefined,
    sound: () => SOUND,
    model: undefined,
    hold: undefined,
    breakOff: undefined,
    stall: undefined,
    drop: undefined,
    inFlight: 0,
    mostInFlight: 0,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
    }),
  }
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const token = request.headers['x-dsh-auth-token']
      const credits = request.headers['x-wasd-audio-credits']
      const recorded: FakeRequest = {
        method: request.method ?? 'GET',
        path: new URL(request.url ?? '/', 'http://fake').pathname,
        token: typeof token === 'string' ? token : undefined,
        credits: typeof credits === 'string' ? credits : undefined,
        body: await readBody(request),
      }
      fake.requests.push(recorded)
      if (!Object.hasOwn(DURATIONS, recorded.path)) {
        answer(fake, recorded, response)
        return
      }
      fake.inFlight += 1
      fake.mostInFlight = Math.max(fake.mostInFlight, fake.inFlight)
      let open = true
      const settle = (): void => {
        if (open) fake.inFlight -= 1
        open = false
      }
      // A client that gives up while its answer waits closes the connection, and nothing answers it any more.
      response.once('close', settle)
      try {
        await fake.hold?.(recorded.body)
        if (open) answer(fake, recorded, response)
      } finally {
        settle()
      }
    })()
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return Object.assign(fake, { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
}

/**
 * Learn when the answer to one audio request reached the plugin: `fetch` is spied on until then.
 * @param match - whether a request's JSON body is the one whose answer to wait for.
 * @returns a promise that settles once the answer's status and headers arrived, before its file.
 */
export function answerArrived(match: (body: Record<string, unknown>) => boolean): Promise<undefined> {
  const send = globalThis.fetch
  const arrived = Promise.withResolvers<undefined>()
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await send(input, init)
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    if (typeof body === 'object' && body !== null && match(body as Record<string, unknown>)) {
      spy.mockRestore()
      arrived.resolve(undefined)
    }
    return response
  })
  return arrived.promise
}
