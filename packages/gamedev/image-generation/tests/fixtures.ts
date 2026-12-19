/**
 * A fake WASD Engine API on loopback HTTP for the image specs: the image route, answering with an image a spec sets,
 * with an error status a spec sets, or as a spec's function of each request decides, which may also break off an
 * image halfway or send its second half late, after a delay a spec sets or once a spec stops holding the answers. It
 * records each request with its method, token, and JSON body, and how many generations ran at once; and images for the
 * specs: one color, art on a transparent or a flat background, noise that compresses badly, and a PNG file of an exact
 * size.
 */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'

/** One request the fake received. */
export interface FakeRequest {
  readonly method: string
  /** Path, such as `/v1/images/generate`. */
  readonly path: string
  /** The `x-dsh-auth-token` header. */
  readonly token: string | undefined
  /** The parsed JSON body. */
  readonly body: Record<string, unknown>
}

/** An error answer: status, the API's error message, and its `retry-after` header. */
export interface FakeFailure {
  readonly status: number
  readonly message?: string
  readonly retryAfter?: string
}

/** The image the fake answers with. */
export interface FakeImage {
  readonly data: Buffer
  readonly type: string
  readonly width: number
  readonly height: number
}

/**
 * What the fake answers one request with: an error, an image, an image whose body breaks off halfway, no answer or half
 * of its image until the client stops waiting, its image with the second half this many milliseconds after the first,
 * a connection closed without an answer, a 200 without an image file, or, undefined, its image.
 */
export type FakeAnswer =
  | { readonly failure: FakeFailure }
  | { readonly image: FakeImage }
  | { readonly broken: FakeImage }
  | { readonly stalled: 'headers' | 'body' }
  | { readonly slow: number }
  | { readonly dropped: true }
  | { readonly empty: true }
  | undefined

/** A running fake API. */
export interface FakeImageApi {
  /** Origin of the fake, such as `http://127.0.0.1:1234`. */
  readonly origin: string
  /** Every request, in order. */
  readonly requests: FakeRequest[]
  /** An error answer for every request to a path, until removed. */
  readonly failures: Map<string, FakeFailure>
  /** The image every generation answers with, unless `answer` chooses another. */
  image: FakeImage
  /** Chooses the answer to each generation request after its delay; undefined answers with `image`. */
  answer: ((request: FakeRequest) => FakeAnswer) | undefined
  /** Milliseconds each generation takes, unless `delayOf` says otherwise. */
  delayMs: number
  /** Milliseconds one generation takes, when a spec chooses it by request. */
  delayOf: ((request: FakeRequest) => number | undefined) | undefined
  /** While set, each generation waits for this promise before its delay and its answer. */
  hold: Promise<void> | undefined
  /** Generation requests being answered now. */
  inFlight: number
  /** The most generation requests answered at once so far. */
  maxInFlight: number
  /** Stop listening. */
  close(): Promise<void>
}

/**
 * An image of one color.
 * @param width - width in pixels.
 * @param height - height in pixels.
 * @param format - file type.
 * @param color - the color.
 * @returns the file's bytes.
 */
export async function solidImage(
  width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png', color = { r: 200, g: 30, b: 40 },
): Promise<Buffer> {
  return await sharp({ create: { width, height, channels: 3, background: color } }).toFormat(format).toBuffer()
}

/**
 * An image drawn from SVG shapes, as Nano Banana draws art: on a transparent background, as a PNG with alpha, or on a
 * flat background color, without an alpha channel.
 * @param width - width in pixels.
 * @param height - height in pixels.
 * @param shapes - SVG elements drawn over the background.
 * @param background - the background color, such as `#ffffff`, or undefined for a transparent background.
 * @returns the PNG's bytes.
 */
export async function drawnImage(width: number, height: number, shapes: string, background?: string): Promise<Buffer> {
  const fill = background === undefined ? '' : `<rect width="${String(width)}" height="${String(height)}" fill="${background}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">${fill}${shapes}</svg>`
  const drawn = sharp(Buffer.from(svg))
  return await (background === undefined ? drawn.ensureAlpha() : drawn.removeAlpha()).png().toBuffer()
}

/**
 * An opaque image of random pixels, which no encoder makes much smaller.
 * @param width - width in pixels.
 * @param height - height in pixels.
 * @returns the PNG's bytes.
 */
export async function noiseImage(width: number, height: number): Promise<Buffer> {
  return await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()
}

/**
 * A PNG file of exactly `bytes` bytes: a 16 × 16 image of one color, padded with a `tEXt` comment.
 * @param bytes - the file's size, at least the image's size and the comment's 20 bytes.
 * @returns the file's bytes.
 */
export async function pngOfSize(bytes: number): Promise<Buffer> {
  const image = await solidImage(16, 16)
  const end = image.byteLength - 12
  const data = Buffer.concat([Buffer.from('Comment\0', 'latin1'), Buffer.alloc(bytes - image.byteLength - 20, 'x')])
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.byteLength, 0)
  head.write('tEXt', 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([image.subarray(0, end), head, data, crc, image.subarray(end)])
}

/**
 * The fake's answer with an image file.
 * @param data - a PNG's bytes.
 * @returns the image, with its size.
 */
export async function fakeImage(data: Buffer): Promise<FakeImage> {
  const meta = await sharp(data).metadata()
  return { data, type: `image/${meta.format === 'jpeg' ? 'jpeg' : meta.format}`, width: meta.width, height: meta.height }
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  const parsed: unknown = text === '' ? {} : JSON.parse(text)
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

function fail(response: ServerResponse, failure: FakeFailure): void {
  const body = failure.message === undefined ? 'oops' : JSON.stringify({ type: 'error', error: { type: 'api_error', message: failure.message } })
  response.writeHead(failure.status, {
    'content-type': failure.message === undefined ? 'text/plain' : 'application/json',
    ...failure.retryAfter === undefined ? {} : { 'retry-after': failure.retryAfter },
  })
  response.end(body)
}

/** The headers of an answer with an image. */
function imageHeaders(image: FakeImage): Record<string, string> {
  return {
    'content-type': image.type,
    'content-length': String(image.data.byteLength),
    'x-image-width': String(image.width),
    'x-image-height': String(image.height),
  }
}

async function answer(fake: FakeImageApi, request: FakeRequest, response: ServerResponse): Promise<void> {
  const failure = fake.failures.get(request.path)
  if (failure !== undefined) {
    fail(response, failure)
    return
  }
  if (request.method !== 'POST' || request.path !== '/v1/images/generate') {
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'Not found.' } }))
    return
  }
  fake.inFlight++
  fake.maxInFlight = Math.max(fake.maxInFlight, fake.inFlight)
  try {
    if (fake.hold !== undefined) await fake.hold
    const wait = fake.delayOf?.(request) ?? fake.delayMs
    if (wait > 0) await delay(wait)
    const chosen = fake.answer?.(request)
    if (chosen !== undefined && 'failure' in chosen) {
      fail(response, chosen.failure)
      return
    }
    if (chosen !== undefined && 'stalled' in chosen) {
      const closed = new Promise<void>((resolve) => { response.once('close', () => { resolve() }) })
      if (chosen.stalled === 'body') {
        response.writeHead(200, imageHeaders(fake.image))
        response.write(fake.image.data.subarray(0, fake.image.data.byteLength >> 1))
      }
      await closed
      return
    }
    if (chosen !== undefined && 'slow' in chosen) {
      const half = fake.image.data.byteLength >> 1
      response.writeHead(200, imageHeaders(fake.image))
      response.write(fake.image.data.subarray(0, half))
      await delay(chosen.slow)
      response.end(fake.image.data.subarray(half))
      return
    }
    if (chosen !== undefined && 'dropped' in chosen) {
      response.socket?.destroy()
      return
    }
    if (chosen !== undefined && 'empty' in chosen) {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end()
      return
    }
    const image = chosen === undefined ? fake.image : 'broken' in chosen ? chosen.broken : chosen.image
    response.writeHead(200, imageHeaders(image))
    if (chosen === undefined || !('broken' in chosen)) {
      response.end(image.data)
      return
    }
    response.write(image.data.subarray(0, image.data.byteLength >> 1), () => { response.destroy() })
  } finally {
    fake.inFlight--
  }
}

/**
 * Start a fake API on a free loopback port; it answers with a 1024 × 1024 PNG until a spec sets another image.
 * @returns the running fake; close it in teardown.
 */
export async function startFakeImageApi(): Promise<FakeImageApi> {
  const fake: FakeImageApi = {
    origin: '',
    requests: [],
    failures: new Map(),
    image: { data: await solidImage(1024, 1024), type: 'image/png', width: 1024, height: 1024 },
    answer: undefined,
    delayMs: 0,
    delayOf: undefined,
    hold: undefined,
    inFlight: 0,
    maxInFlight: 0,
    close: () => new Promise<void>((resolve, reject) => {
      server.closeAllConnections()
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
    }),
  }
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const token = request.headers['x-dsh-auth-token']
      const recorded: FakeRequest = {
        method: request.method ?? 'GET',
        path: new URL(request.url ?? '/', 'http://fake').pathname,
        token: typeof token === 'string' ? token : undefined,
        body: await readBody(request),
      }
      fake.requests.push(recorded)
      await answer(fake, recorded, response)
    })()
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return Object.assign(fake, { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
}

/**
 * The item prompt of a request, without the call's style and the tool's own sentences.
 * @param request - a generation request.
 * @param style - the call's style, if any.
 * @returns the prompt's first paragraph after the style.
 */
export function itemPrompt(request: FakeRequest, style?: string): string {
  const prompt = typeof request.body.prompt === 'string' ? request.body.prompt : ''
  const paragraphs = prompt.split('\n\n')
  return (style === undefined ? paragraphs[0] : paragraphs[1]) ?? ''
}
