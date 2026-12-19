/**
 * Framing and message validation for the loopback connection between the Host and `runtime/wasd_harness.gd`.
 *
 * Every message, in both directions, is a 4-byte little-endian length N followed by N bytes: a 1-byte kind and
 * its payload. Kind 1 is a UTF-8 JSON object. Kind 2 (harness to Host) is a streamed frame: u32 sequence, u16
 * width, u16 height, then the bytes of a PNG or JPEG file. Kind 3 (harness to Host) answers a screenshot or view request:
 * u32 request id, then the image bytes. Kind 4 (harness to Host) is one frame of a recording: u32 recording id, u32 frame
 * index, u32 milliseconds into the video, u16 width, u16 height, then the bytes of a JPEG file. Kind 5 (harness to Host)
 * answers an audio request: u32 request id, then the captured samples as little-endian 32-bit floats, left and right
 * interleaved. The constants match the harness script; changing one requires changing both.
 * @module @deepseek-ai/dsh-godot/src/protocol
 */
import { Buffer } from 'node:buffer'
import { z } from 'zod'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** Harness protocol version carried by `hello`. */
export const HARNESS_PROTOCOL_VERSION = 3

/** Largest message body (kind byte plus payload) the harness sends or accepts, in bytes. */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024

const KIND_JSON = 1
const KIND_FRAME = 2
const KIND_IMAGE = 3
const KIND_RECORD = 4
const KIND_AUDIO = 5
const FRAME_HEADER_BYTES = 8
const IMAGE_HEADER_BYTES = 4
const RECORD_HEADER_BYTES = 16
const AUDIO_HEADER_BYTES = 4

/** A malformed message on the harness connection; the connection is no longer trustworthy. */
export class HarnessProtocolError extends Error {
  override name = 'HarnessProtocolError'
}

/**
 * Godot's `JSON.stringify` escapes only `\b`, `\f`, `\n`, `\r` and `\t` among the C0 control characters: it writes
 * the others unescaped, and U+000B as `\v`, which JSON does not define. `print_rich` ends every line with an ESC.
 */
const GODOT_JSON_REPAIRS = /\\[\s\S]|[\x00-\x1f]/gu

/**
 * Parse JSON written by Godot's `JSON.stringify`, escaping the control characters it leaves unescaped.
 * @param text - one JSON document from the harness or a check script.
 * @returns the parsed value.
 * @throws {SyntaxError} when the text is not JSON even with those characters escaped.
 */
export function parseGodotJson(text: string): unknown {
  return JSON.parse(text.replace(GODOT_JSON_REPAIRS, (match) => {
    if (match.length === 2) return match === '\\v' ? '\\u000b' : match
    return `\\u${match.charCodeAt(0).toString(16).padStart(4, '0')}`
  }))
}

const LogLevel = z.enum(['stdout', 'stderr', 'warning', 'error', 'script_error', 'shader_error'])

const BacktraceFrame = z.object({ function: z.string(), file: z.string(), line: z.number().int() })

const HarnessLogEntry = z.object({
  level: LogLevel,
  message: z.string(),
  file: z.string().optional(),
  line: z.number().int().optional(),
  function: z.string().optional(),
  code: z.string().optional(),
  backtrace: z.array(BacktraceFrame).optional(),
  time_ms: z.number().optional(),
})

const Hello = z.object({
  type: z.literal('hello'),
  protocol: z.number(),
  token: z.string(),
  pid: z.number().int(),
  godot: z.string(),
  project: z.string(),
  mainScene: z.string(),
  displayServer: z.string(),
  renderingDriver: z.string(),
  renderingMethod: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  layer: z.object({ context: z.number().int().min(1).max(0xffff_ffff), scale: z.number().positive() }).optional(),
  wasdRuntime: z.boolean().optional(),
})

const Status = z.object({
  type: z.literal('status'),
  frame: z.number().int(),
  fps: z.number(),
  paused: z.boolean(),
  scene: z.string(),
  mouseMode: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  droppedLogs: z.number().int(),
})

const Logs = z.object({ type: z.literal('logs'), entries: z.array(HarnessLogEntry) })

const Busy = z.object({ type: z.literal('busy'), frame: z.number().int(), ms: z.number().nonnegative() })

const Result = z.looseObject({
  type: z.literal('result'),
  id: z.number().int().nonnegative(),
  ok: z.boolean(),
  error: z.string().optional(),
  // The path under which the game compiled code that stopped at an error, whose errors the error message lists.
  script: z.string().optional(),
  // On an error answer: the request's own time limit passed, as for `eval` code that still awaited at its `timeoutMs`.
  timedOut: z.boolean().optional(),
})

const Exit = z.object({ type: z.literal('exit'), cause: z.enum(['window', 'game', 'host']) })

const HarnessJson = z.discriminatedUnion('type', [Hello, Status, Logs, Busy, Result, Exit])

/**
 * The harness's first message: identity, token, and the game's rendering facts. `layer` names the Core Animation
 * layer that a windowless macOS game draws into, when the runtime publishes it; `wasdRuntime` says whether the runtime
 * is a WASD Engine LibGodot build with the `WASDEngineRuntime` singleton, whose script profilers the harness uses.
 */
export type HarnessHello = z.infer<typeof Hello>

/** Periodic game state, sent on change and at least every second. */
export type HarnessStatus = z.infer<typeof Status>

/** One log entry as the harness logger records it. */
export type HarnessLogEntry = z.infer<typeof HarnessLogEntry>

/**
 * Sent by a thread of the harness, every second while the game's main loop has not reached the harness's `_process` for
 * a second: `frame` is the frame whose `_process` began last, and `ms` the milliseconds since. Every other message comes
 * from the main loop.
 */
export type HarnessBusy = z.infer<typeof Busy>

/** A request answer; fields beyond `type`, `id`, `ok`, and `error` depend on the request type. */
export type HarnessResult = z.infer<typeof Result>

/**
 * Sent as the game quits, before the harness closes the connection: `cause` is `window` when a request to close the
 * game's window quit it, as when the user closes a game window that the game does not keep open, `host` when the Host's
 * `quit` request did, and `game` when the game's own code quit, such as on Escape. A game that quits because the Host
 * closed the connection sends none.
 */
export type HarnessExit = z.infer<typeof Exit>

/** One validated JSON message from the harness. */
export type HarnessJsonMessage = z.infer<typeof HarnessJson>

/** One streamed frame. */
export interface HarnessFrame {
  /** Harness frame sequence number, increasing within one run. */
  readonly seq: number
  /** Image width in pixels. */
  readonly width: number
  /** Image height in pixels. */
  readonly height: number
  /** Bytes of a PNG or JPEG file. */
  readonly image: Buffer
}

/** One frame of a recording. */
export interface HarnessRecordFrame {
  /** Id of the recording, as its start request named it. */
  readonly recording: number
  /** Index of the frame among the recording's captured frames; a frame the harness skipped leaves a gap. */
  readonly index: number
  /** Milliseconds into the video at which the frame shows. */
  readonly timeMs: number
  /** Image width in pixels. */
  readonly width: number
  /** Image height in pixels. */
  readonly height: number
  /** Bytes of a JPEG file. */
  readonly image: Buffer
}

/** One decoded harness message. */
export type HarnessMessage =
  | { readonly kind: 'json'; readonly message: HarnessJsonMessage }
  | { readonly kind: 'frame'; readonly frame: HarnessFrame }
  | { readonly kind: 'image'; readonly id: number; readonly data: Buffer }
  | { readonly kind: 'record'; readonly frame: HarnessRecordFrame }
  | { readonly kind: 'audio'; readonly id: number; readonly data: Buffer }

/**
 * Encode one JSON request for the harness.
 * @param message - JSON object; requests carry `type` and `id`.
 * @returns the length-prefixed kind-1 message.
 */
export function encodeJsonMessage(message: Readonly<Record<string, JsonValue>>): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  const header = Buffer.alloc(5)
  header.writeUInt32LE(body.length + 1, 0)
  header[4] = KIND_JSON
  return Buffer.concat([header, body])
}

/**
 * Decode one complete message body (kind byte and payload).
 * @param body - message bytes after the length prefix.
 * @returns the validated message.
 * @throws {HarnessProtocolError} for an unknown kind, a short binary header, or invalid JSON.
 */
function decodeBody(body: Buffer): HarnessMessage {
  const kind = body[0]
  const payload = body.subarray(1)
  switch (kind) {
    case KIND_JSON: {
      let value: unknown
      try {
        value = parseGodotJson(payload.toString('utf8'))
      } catch (error) {
        throw new HarnessProtocolError('Harness sent a JSON message that does not parse', { cause: error })
      }
      const parsed = HarnessJson.safeParse(value)
      if (!parsed.success) throw new HarnessProtocolError(`Harness sent an invalid message: ${parsed.error.message}`)
      return { kind: 'json', message: parsed.data }
    }
    case KIND_FRAME:
      if (payload.length < FRAME_HEADER_BYTES) throw new HarnessProtocolError('Harness sent a frame without its header')
      return {
        kind: 'frame',
        frame: {
          seq: payload.readUInt32LE(0),
          width: payload.readUInt16LE(4),
          height: payload.readUInt16LE(6),
          image: payload.subarray(FRAME_HEADER_BYTES),
        },
      }
    case KIND_IMAGE:
      if (payload.length < IMAGE_HEADER_BYTES) throw new HarnessProtocolError('Harness sent an image without its request id')
      return { kind: 'image', id: payload.readUInt32LE(0), data: payload.subarray(IMAGE_HEADER_BYTES) }
    case KIND_RECORD:
      if (payload.length < RECORD_HEADER_BYTES) throw new HarnessProtocolError('Harness sent a recording frame without its header')
      return {
        kind: 'record',
        frame: {
          recording: payload.readUInt32LE(0),
          index: payload.readUInt32LE(4),
          timeMs: payload.readUInt32LE(8),
          width: payload.readUInt16LE(12),
          height: payload.readUInt16LE(14),
          image: payload.subarray(RECORD_HEADER_BYTES),
        },
      }
    case KIND_AUDIO:
      if (payload.length < AUDIO_HEADER_BYTES) throw new HarnessProtocolError('Harness sent audio without its request id')
      return { kind: 'audio', id: payload.readUInt32LE(0), data: payload.subarray(AUDIO_HEADER_BYTES) }
    default:
      throw new HarnessProtocolError(`Harness sent unknown message kind ${String(kind)}`)
  }
}

/**
 * Incremental decoder for one connection. Partial messages wait without copying until complete; each complete
 * message is copied out of its chunks once. Messages decode one at a time, so a reader can change
 * {@link HarnessDecoder.maxMessageBytes} between two messages of one chunk.
 */
export class HarnessDecoder {
  private chunks: Buffer[] = []
  private buffered = 0
  private expected: number | undefined

  /**
   * @param maxMessageBytes - largest accepted message body; a larger length prefix fails the connection. The
   * limit applies to each length prefix when {@link HarnessDecoder.next} reads it.
   */
  constructor(public maxMessageBytes: number) {}

  /**
   * Append received bytes; {@link HarnessDecoder.next} decodes the messages they complete.
   * @param chunk - bytes in arrival order.
   */
  push(chunk: Buffer): void {
    if (chunk.length === 0) return
    this.chunks.push(chunk)
    this.buffered += chunk.length
  }

  /**
   * Decode the oldest complete message.
   * @returns the message, or undefined until more bytes arrive.
   * @throws {HarnessProtocolError} for a length outside 1..maxMessageBytes or a malformed body.
   */
  next(): HarnessMessage | undefined {
    if (this.expected === undefined) {
      if (this.buffered < 4) return undefined
      const length = this.peekLength()
      if (length < 1 || length > this.maxMessageBytes) {
        throw new HarnessProtocolError(`Harness message length ${length} is outside 1..${this.maxMessageBytes}`)
      }
      this.expected = 4 + length
    }
    if (this.buffered < this.expected) return undefined
    const message = this.take(this.expected)
    this.expected = undefined
    return decodeBody(message.subarray(4))
  }

  /**
   * Remove the bytes that follow the last decoded message, so that another reader takes them.
   * @returns those bytes in arrival order; empty when none wait.
   */
  takeRest(): Buffer {
    const rest = Buffer.concat(this.chunks, this.buffered)
    this.chunks = []
    this.buffered = 0
    return rest
  }

  private peekLength(): number {
    const first = this.chunks[0] as Buffer
    if (first.length >= 4) return first.readUInt32LE(0)
    return this.take(this.buffered, false).readUInt32LE(0)
  }

  private take(bytes: number, consume = true): Buffer {
    const whole = this.chunks.length === 1 ? this.chunks[0] as Buffer : Buffer.concat(this.chunks, this.buffered)
    if (!consume) {
      this.chunks = [whole]
      return whole
    }
    const rest = whole.subarray(bytes)
    this.chunks = rest.length > 0 ? [rest] : []
    this.buffered = rest.length
    return whole.subarray(0, bytes)
  }
}
