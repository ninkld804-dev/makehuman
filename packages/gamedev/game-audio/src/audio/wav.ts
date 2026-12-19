/**
 * WAV files as the measurements read them, and 16-bit WAV files from samples. The decoder finds the samples of a RIFF
 * WAVE file, integer PCM of 8, 16, 24, and 32 bits or 32-bit float, also as WAVE_FORMAT_EXTENSIBLE, from the chunks
 * before them, and reads them into interleaved 32-bit float samples: all of them at once, or the first frames a caller
 * measures in steps, from bytes of the file that a caller read up to those frames. The encoder writes integer PCM of 16
 * bits, with a sampler chunk that loops the whole sound when asked. Both work on bytes, without Node or browser APIs.
 *
 * @module
 */

import { ascii, u16le, u32le } from './bytes.ts'
import { finish, STEP_FRAMES, type AudioSamples, type MeasureSteps } from './measure.ts'

/** Format code of integer PCM samples. */
export const WAVE_FORMAT_PCM = 1

/** Format code of IEEE float samples. */
export const WAVE_FORMAT_IEEE_FLOAT = 3

/** Format code whose chunk names the real one as its sub-format, 24 bytes into the chunk. */
const WAVE_FORMAT_EXTENSIBLE = 0xfffe

/** Bytes of a format chunk that the decoder reads: the sub-format of an extensible chunk ends here. */
const FORMAT_BYTES = 26

/** Most channels the decoder reads, as many as a measurement's answer carries. */
export const WAV_MAX_CHANNELS = 64

/** Lowest and highest sample rate the decoder reads, in Hz: a header outside them names no sound. */
export const WAV_SAMPLE_RATES: readonly [number, number] = [1_000, 768_000]

/** Why a file does not decode. */
export type WavDecodeFailure =
  /** The file is not a RIFF WAVE file. */
  | 'not-wave'
  /** Its format chunk names samples this decoder does not read, or that the caller does not take. */
  | 'encoding'
  /**
   * Its data comes before a format chunk, or the format chunk names no channel, more than {@link WAV_MAX_CHANNELS}, or a
   * sample rate outside {@link WAV_SAMPLE_RATES}.
   */
  | 'no-format'
  /** It holds no data chunk. */
  | 'no-data'

/** The message of each failure; the reason tells a caller which it is. */
const FAILURE_MESSAGES: Readonly<Record<WavDecodeFailure, string>> = {
  'not-wave': 'the file is not a RIFF WAVE file',
  'encoding': 'the file holds samples other than integer PCM of 8, 16, 24, or 32 bits or 32-bit float',
  'no-format': 'the file has no usable format chunk before its data',
  'no-data': 'the file has no data chunk',
}

/**
 * A WAV file that does not decode. It extends `Error` with a reason code rather than `HarnessError`: this module is
 * browser-safe and has no dependencies, so each caller reads the reason and reports the failure as its own.
 */
export class WavDecodeError extends Error {
  override name = 'WavDecodeError'

  /**
   * @param reason - why the file does not decode.
   */
  constructor(readonly reason: WavDecodeFailure) {
    super(FAILURE_MESSAGES[reason])
  }
}

/** The samples a WAV file's format chunk names. */
export interface WavEncoding {
  /** {@link WAVE_FORMAT_PCM} or {@link WAVE_FORMAT_IEEE_FLOAT}; an extensible chunk's sub-format. */
  readonly code: number
  /** Bits per sample. */
  readonly bits: number
  readonly channels: number
  readonly sampleRate: number
}

/** Where a WAV file's samples lie, as the chunks before them say. */
export interface WavData {
  /** The samples' encoding, one the decoder reads. */
  readonly encoding: WavEncoding
  /** Offset of the first sample in the file. */
  readonly offset: number
  /** Whole frames of the data chunk's stated size within the file, or of the rest of the file for a size of 0. */
  readonly frames: number
  /** Bytes of one frame. */
  readonly frameBytes: number
}

/**
 * Whether the decoder reads samples of an encoding.
 * @param encoding - the encoding.
 * @returns true for integer PCM of 8, 16, 24, or 32 bits and for 32-bit float.
 */
function decodable(encoding: WavEncoding): boolean {
  if (encoding.code === WAVE_FORMAT_IEEE_FLOAT) return encoding.bits === 32
  return encoding.code === WAVE_FORMAT_PCM && [8, 16, 24, 32].includes(encoding.bits)
}

/**
 * Whether a format chunk's channels and sample rate are those of a sound the decoder reads.
 * @param encoding - the encoding.
 * @returns true for 1 to {@link WAV_MAX_CHANNELS} channels at a rate within {@link WAV_SAMPLE_RATES}.
 */
function plausible(encoding: WavEncoding): boolean {
  return encoding.channels >= 1 && encoding.channels <= WAV_MAX_CHANNELS
    && encoding.sampleRate >= WAV_SAMPLE_RATES[0] && encoding.sampleRate <= WAV_SAMPLE_RATES[1]
}

/**
 * Read one sample.
 * @param view - the file's bytes.
 * @param at - the sample's offset.
 * @param encoding - the file's encoding, one the decoder reads.
 * @returns the sample, where 1 is full scale.
 */
function sampleAt(view: DataView, at: number, encoding: WavEncoding): number {
  if (encoding.code === WAVE_FORMAT_IEEE_FLOAT) return view.getFloat32(at, true)
  switch (encoding.bits) {
    case 8:
      return (view.getUint8(at) - 128) / 128
    case 16:
      return view.getInt16(at, true) / 32_768
    case 24:
      // The top byte carries the sign; the two below it are unsigned.
      return ((view.getInt8(at + 2) << 16) | (view.getUint8(at + 1) << 8) | view.getUint8(at)) / 8_388_608
    default:
      return view.getInt32(at, true) / 2_147_483_648
  }
}

/**
 * Find a WAV file's samples. The chunks are read in order: each format chunk of at least 16 bytes names the encoding of
 * the data after it, and the first data chunk holds the samples, as many whole frames as its stated size holds within
 * the file, where a stated size of 0, which a writer that streams leaves, runs to the end of the file. A caller that
 * holds only the start of a large file passes its size, and reads more when the start ends before the data chunk's
 * header.
 * @param head - the file, or at least its first 12 bytes.
 * @param size - the file's size in bytes; default: the length of `head`, the whole file.
 * @param accept - whether the caller takes the samples a format chunk names, asked of each format chunk the decoder
 * reads; every decodable encoding by default.
 * @returns where the samples lie; undefined when `head` ends before the data chunk's header or inside a format chunk
 * before it, which happens only when `head` is shorter than the file.
 * @throws {WavDecodeError} for a file that is not a RIFF WAVE file, a format chunk whose encoding the decoder does not
 * read or `accept` refuses, data without a usable format chunk before it, and a file without a data chunk.
 */
export function findWavData(
  head: Uint8Array, size: number = head.length, accept: (encoding: WavEncoding) => boolean = () => true,
): WavData | undefined {
  if (head.length < 12 || ascii(head, 0, 4) !== 'RIFF' || ascii(head, 8, 4) !== 'WAVE') throw new WavDecodeError('not-wave')
  const partial = head.length < size
  let encoding: WavEncoding | undefined
  for (let offset = 12; offset + 8 <= size;) {
    if (offset + 8 > head.length) return undefined
    const id = ascii(head, offset, 4)
    const length = u32le(head, offset + 4)
    const body = offset + 8
    if (id === 'fmt ' && length >= 16) {
      if (partial && body + Math.min(length, FORMAT_BYTES) > head.length) return undefined
      const tag = u16le(head, body)
      encoding = {
        code: tag === WAVE_FORMAT_EXTENSIBLE && length >= FORMAT_BYTES ? u16le(head, body + 24) : tag,
        bits: u16le(head, body + 14),
        channels: u16le(head, body + 2),
        sampleRate: u32le(head, body + 4),
      }
      if (!decodable(encoding) || !accept(encoding)) throw new WavDecodeError('encoding')
    } else if (id === 'data') {
      if (encoding === undefined || !plausible(encoding)) throw new WavDecodeError('no-format')
      const frameBytes = encoding.bits / 8 * encoding.channels
      const rest = Math.max(0, size - body)
      return { encoding, offset: body, frames: Math.floor((length === 0 ? rest : Math.min(length, rest)) / frameBytes), frameBytes }
    }
    offset = body + length + (length % 2)
  }
  throw new WavDecodeError('no-data')
}

/**
 * Read the first frames of a WAV file's samples into interleaved 32-bit float samples, in steps of about
 * {@link STEP_FRAMES} frames.
 * @param data - the file's bytes from its first sample on, holding at least `frames` whole frames.
 * @param encoding - the samples' encoding, as {@link findWavData} found it.
 * @param frames - how many frames to read.
 * @returns the steps, which end with the samples.
 * @throws {RangeError} when `data` holds fewer than `frames` frames.
 */
export function* decodeWavSteps(data: Uint8Array, encoding: WavEncoding, frames: number): MeasureSteps<AudioSamples> {
  const { channels, sampleRate } = encoding
  const width = encoding.bits / 8
  if (data.length < frames * channels * width) throw new RangeError(`${String(data.length)} bytes hold fewer than ${String(frames)} frames`)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const samples = new Float32Array(frames * channels)
  for (let from = 0; from < frames; from += STEP_FRAMES) {
    const end = Math.min(frames, from + STEP_FRAMES) * channels
    for (let index = from * channels; index < end; index++) samples[index] = sampleAt(view, index * width, encoding)
    yield
  }
  return { sampleRate, channels, frames, samples }
}

/**
 * Decode a WAV file into interleaved 32-bit float samples: its first frames, or all of them, as {@link findWavData}
 * finds them.
 * @param bytes - the file.
 * @param accept - whether the caller takes the samples a format chunk names, asked of each format chunk the decoder
 * reads; every decodable encoding by default.
 * @param maxFrames - most frames to read, from the first; default: all of them.
 * @returns the samples.
 * @throws {WavDecodeError} for a file that is not a RIFF WAVE file, a format chunk whose encoding the decoder does not
 * read or `accept` refuses, data without a usable format chunk before it, and a file without a data chunk.
 */
export function decodeWav(
  bytes: Uint8Array, accept: (encoding: WavEncoding) => boolean = () => true, maxFrames = Number.POSITIVE_INFINITY,
): AudioSamples {
  const data = findWavData(bytes, bytes.length, accept)
  // The whole file is at hand, so the search ends at the samples or throws.
  if (data === undefined) throw new WavDecodeError('no-data')
  const frames = Math.max(0, Math.min(data.frames, Math.floor(maxFrames)))
  return finish(decodeWavSteps(bytes.subarray(data.offset), data.encoding, frames))
}

/** Bytes of the header {@link encodeWav16} writes before the samples. */
const HEADER_BYTES = 44

/** Bytes of the sampler chunk {@link encodeWav16} writes after the samples: its header, 36 bytes of fields, one loop. */
const SAMPLER_BYTES = 8 + 36 + 24

/** MIDI note of a sampler chunk's sound played at its own rate: 60, middle C, as samplers expect. */
const SAMPLER_UNITY_NOTE = 60

/** How {@link encodeWav16} writes a file. */
export interface Wav16Options {
  /**
   * Whether a sampler (`smpl`) chunk after the samples marks the whole sound, from its first frame to its last, as a
   * forward loop, which Godot's WAV import follows by default (`edit/loop_mode` 0, Detect From WAV). A sound of no
   * frames gets no chunk.
   */
  readonly loop?: boolean
}

/**
 * Encode samples as a WAV file of 16-bit integer PCM at their rate and channels. Each sample is rounded to the nearest
 * step and held within full scale; a NaN or infinite sample becomes silence.
 * @param audio - interleaved samples, where 1 is full scale.
 * @param options - whether the file marks the sound as a loop; none by default.
 * @returns the file.
 */
export function encodeWav16(audio: AudioSamples, options: Wav16Options = {}): Uint8Array<ArrayBuffer> {
  const { channels, frames, sampleRate, samples } = audio
  const dataBytes = frames * channels * 2
  const loop = options.loop === true && frames > 0
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes + (loop ? SAMPLER_BYTES : 0))
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string): void => {
    for (let index = 0; index < value.length; index++) view.setUint8(at + index, value.charCodeAt(index))
  }
  text(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, WAVE_FORMAT_PCM, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let index = 0; index < frames * channels; index++) {
    const value = samples[index] ?? 0
    const step = Number.isFinite(value) ? Math.round(value * 32_768) : 0
    view.setInt16(HEADER_BYTES + index * 2, Math.max(-32_768, Math.min(32_767, step)), true)
  }
  if (loop) {
    // The samples fill an even number of bytes, so the chunk needs no pad byte before it. Fields left 0: the maker and
    // product, the pitch fraction, the SMPTE format and offset, the bytes of sampler-specific data, and of the loop, its
    // id, its type (forward), its first frame, its fraction, and its play count (endless).
    const at = HEADER_BYTES + dataBytes
    text(at, 'smpl')
    view.setUint32(at + 4, SAMPLER_BYTES - 8, true)
    // Nanoseconds per frame.
    view.setUint32(at + 16, Math.round(1e9 / sampleRate), true)
    view.setUint32(at + 20, SAMPLER_UNITY_NOTE, true)
    // One loop, which ends on the last frame, inclusive.
    view.setUint32(at + 36, 1, true)
    view.setUint32(at + 56, frames - 1, true)
  }
  return bytes
}
