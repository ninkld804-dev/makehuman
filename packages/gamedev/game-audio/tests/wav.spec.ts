/**
 * WAV files as the measurements read them, from the whole file or from its start and the frames a caller measures, and
 * the 16-bit files the sound effect tools write.
 */
import { describe, expect, it } from 'vitest'
import { STEP_FRAMES } from '../src/audio/measure.ts'
import {
  decodeWav, decodeWavSteps, encodeWav16, findWavData, WAV_MAX_CHANNELS, WAV_SAMPLE_RATES, WAVE_FORMAT_IEEE_FLOAT, WAVE_FORMAT_PCM,
  WavDecodeError, type WavDecodeFailure,
} from '../src/audio/wav.ts'
import { probeAudio } from '../src/audio/probe.ts'
import { Bytes, memoryReader, pcmWav } from './signals.ts'

/** A format chunk's fields. */
interface Format {
  readonly code: number
  readonly bits: number
  readonly channels?: number
  readonly sampleRate?: number
  readonly extensible?: boolean
}

/**
 * The body of a format chunk.
 * @param format - its fields.
 * @returns the bytes.
 */
function formatChunk(format: Format): Uint8Array {
  const channels = format.channels ?? 1
  const block = Math.ceil(channels * format.bits / 8)
  const body = new Bytes().int(format.extensible === true ? 0xfffe : format.code, 2).int(channels, 2).int(format.sampleRate ?? 8000, 4)
    .int((format.sampleRate ?? 8000) * block, 4).int(block, 2).int(format.bits, 2)
  if (format.extensible === true) body.int(22, 2).int(format.bits, 2).int(0, 4).int(format.code, 2).zeros(14)
  return body.bytes
}

/**
 * A RIFF WAVE file of chunks in order.
 * @param chunks - each chunk's id and body; a body of odd length is padded.
 * @param form - the RIFF form type.
 * @returns the file.
 */
function riff(chunks: ReadonlyArray<readonly [string, ArrayLike<number>]>, form = 'WAVE'): Uint8Array {
  const body = new Bytes().text(form)
  for (const [id, data] of chunks) {
    body.text(id).int(data.length, 4).append(data)
    if (data.length % 2 === 1) body.raw(0)
  }
  return new Bytes().text('RIFF').int(body.bytes.length, 4).append(body.bytes).bytes
}

/**
 * The reason a file does not decode.
 * @param bytes - the file.
 * @param accept - the caller's test of the encoding.
 * @returns the reason.
 */
function failure(bytes: Uint8Array, accept?: () => boolean): WavDecodeFailure {
  try {
    decodeWav(bytes, accept)
  } catch (error) {
    if (error instanceof WavDecodeError) return error.reason
    throw error
  }
  throw new Error('the file decoded')
}

describe('decodeWav', () => {
  it('reads integer PCM of 8, 16, 24, and 32 bits and 32-bit float into samples where 1 is full scale', () => {
    const eight = decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 8 })], ['data', [0, 128, 255]]]))
    expect(eight).toMatchObject({ sampleRate: 8000, channels: 1, frames: 3 })
    expect([...eight.samples]).toEqual([-1, 0, 127 / 128])
    const sixteen = decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 16, channels: 2 })], ['data', new Bytes().int(-32_768, 2).int(16_384, 2).bytes]]))
    expect(sixteen).toMatchObject({ channels: 2, frames: 1 })
    expect([...sixteen.samples]).toEqual([-1, 0.5])
    const twentyFour = decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 24 })], ['data', new Bytes().int(-8_388_608, 3).int(4_194_304, 3).bytes]]))
    expect([...twentyFour.samples]).toEqual([-1, 0.5])
    const thirtyTwo = decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 32 })], ['data', new Bytes().int(-2_147_483_648, 4).int(1_073_741_824, 4).bytes]]))
    expect([...thirtyTwo.samples]).toEqual([-1, 0.5])
    const floats = new Uint8Array(new Float32Array([1.5, -0.25]).buffer)
    expect([...decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_IEEE_FLOAT, bits: 32 })], ['data', floats]])).samples]).toEqual([1.5, -0.25])
    const extensible = decodeWav(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_IEEE_FLOAT, bits: 32, extensible: true })], ['data', floats]]))
    expect([...extensible.samples]).toEqual([1.5, -0.25])
  })

  it('walks past other chunks and their padding, and reads whole frames of the stated data within the file', () => {
    const format = formatChunk({ code: WAVE_FORMAT_PCM, bits: 16, channels: 2 })
    const frames = new Bytes().int(1, 2).int(2, 2).int(3, 2).int(4, 2).bytes
    const padded = decodeWav(riff([['LIST', [1, 2, 3]], ['fmt ', format], ['data', frames], ['smpl', [0, 0]]]))
    expect(padded.frames).toBe(2)
    expect([...padded.samples].map(sample => sample * 32_768)).toEqual([1, 2, 3, 4])
    // A data chunk that states more than the file holds, and a half frame at its end.
    const cut = riff([['fmt ', format], ['data', frames]])
    const view = new DataView(cut.buffer, cut.byteOffset)
    view.setUint32(cut.length - frames.length - 4, 1000, true)
    expect(decodeWav(cut.subarray(0, cut.length - 2)).frames).toBe(1)
  })

  it('reads a data chunk that states 0 bytes, as a writer that streams leaves it, to the end of the file', () => {
    const format = formatChunk({ code: WAVE_FORMAT_PCM, bits: 16, channels: 2 })
    const frames = new Bytes().int(1, 2).int(2, 2).int(3, 2).int(4, 2).bytes
    const streamed = riff([['fmt ', format], ['data', frames]])
    const view = new DataView(streamed.buffer, streamed.byteOffset)
    view.setUint32(4, 0, true)
    view.setUint32(streamed.length - frames.length - 4, 0, true)
    const audio = decodeWav(streamed)
    expect(audio.frames).toBe(2)
    expect([...audio.samples].map(sample => sample * 32_768)).toEqual([1, 2, 3, 4])
    // From the start of the file, the frames count to the end of the whole file, without a half frame at its end.
    const head = streamed.subarray(0, streamed.length - frames.length)
    expect(findWavData(head, streamed.length + 3)?.frames).toBe(2)
    expect(decodeWav(head).frames).toBe(0)
  })

  it('names why a file does not decode, and refuses an encoding the caller does not take', () => {
    const pcm = formatChunk({ code: WAVE_FORMAT_PCM, bits: 16 })
    expect(failure(new Uint8Array(8))).toBe('not-wave')
    expect(failure(riff([['fmt ', pcm]], 'AVI '))).toBe('not-wave')
    expect(failure(riff([['fmt ', formatChunk({ code: 2, bits: 4 })], ['data', [0]]]))).toBe('encoding')
    expect(failure(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_IEEE_FLOAT, bits: 64 })], ['data', [0]]]))).toBe('encoding')
    expect(failure(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 12 })], ['data', [0]]]))).toBe('encoding')
    expect(failure(riff([['fmt ', pcm], ['data', [0, 0]]]), () => false)).toBe('encoding')
    expect(failure(riff([['data', [0, 0]], ['fmt ', pcm]]))).toBe('no-format')
    expect(failure(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 16, channels: 0 })], ['data', [0, 0]]]))).toBe('no-format')
    expect(failure(riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 16, sampleRate: 0 })], ['data', [0, 0]]]))).toBe('no-format')
    expect(failure(riff([['fmt ', pcm]]))).toBe('no-data')
    expect(new WavDecodeError('no-data').message).toBe('the file has no data chunk')
  })

  it('refuses a format chunk that names more channels or a sample rate than a sound holds, before it allocates', () => {
    const data: readonly [string, ArrayLike<number>] = ['data', new Uint8Array(512)]
    const withFormat = (channels: number, sampleRate: number): Uint8Array => riff([['fmt ', formatChunk({ code: WAVE_FORMAT_PCM, bits: 8, channels, sampleRate })], data])
    expect(failure(withFormat(65_535, 4_000_000_000))).toBe('no-format')
    expect(failure(withFormat(WAV_MAX_CHANNELS + 1, 48_000))).toBe('no-format')
    expect(failure(withFormat(2, WAV_SAMPLE_RATES[0] - 1))).toBe('no-format')
    expect(failure(withFormat(2, WAV_SAMPLE_RATES[1] + 1))).toBe('no-format')
    expect(decodeWav(withFormat(WAV_MAX_CHANNELS, WAV_SAMPLE_RATES[1]))).toMatchObject({ channels: 64, sampleRate: 768_000, frames: 8 })
    expect(decodeWav(withFormat(1, WAV_SAMPLE_RATES[0]))).toMatchObject({ channels: 1, sampleRate: 1000, frames: 512 })
  })

  it('reads at most the frames a caller asks for, the whole file when it asks for as many or more', () => {
    const samples = new Float32Array([0.5, -0.5, 0.25, -0.25, 0, 0, 0.125, -0.125, 1, -1])
    const file = encodeWav16({ sampleRate: 8000, channels: 2, frames: 5, samples })
    expect(decodeWav(file, undefined, 5).frames).toBe(5)
    expect(decodeWav(file, undefined, 6).frames).toBe(5)
    const four = decodeWav(file, undefined, 4)
    expect(four).toMatchObject({ frames: 4, channels: 2, sampleRate: 8000 })
    expect([...four.samples]).toEqual([0.5, -0.5, 0.25, -0.25, 0, 0, 0.125, -0.125])
    expect(decodeWav(file, undefined, 0).samples).toHaveLength(0)
  })
})

describe('findWavData and decodeWavSteps', () => {
  it('finds the samples from the start of a file, and asks for more of it when the start ends before them', () => {
    const file = pcmWav({ frames: 3000, channels: 2, before: [['LIST', 5000]] })
    const whole = findWavData(file)
    expect(whole).toMatchObject({
      encoding: { code: WAVE_FORMAT_PCM, bits: 16, channels: 2, sampleRate: 48_000 }, frames: 3000, frameBytes: 4,
    })
    expect(whole?.offset).toBe(file.length - 3000 * 4)
    // The LIST chunk fills the first 5 KB: a start of 4 KB ends inside it, and longer ones in the format chunk's header and body.
    const start = (bytes: number): Uint8Array => file.subarray(0, bytes)
    expect(findWavData(start(4096), file.length)).toBeUndefined()
    expect(findWavData(start((whole?.offset ?? 0) - 30), file.length)).toBeUndefined()
    expect(findWavData(start((whole?.offset ?? 0) - 16), file.length)).toBeUndefined()
    // The data chunk's header is enough: the frames count from its stated size within the whole file's size.
    expect(findWavData(start(whole?.offset ?? 0), file.length)).toEqual(whole)
    expect(() => findWavData(new Uint8Array(4096), 1_000_000)).toThrow(WavDecodeError)
  })

  it('reads the frames asked for from the bytes of the samples in steps, as decodeWav reads them at once', () => {
    const frames = STEP_FRAMES * 2 + 5
    const samples = Float32Array.from({ length: frames }, (_, frame) => ((frame % 200) - 100) / 128)
    const file = encodeWav16({ sampleRate: 48_000, channels: 1, frames, samples })
    const data = findWavData(file)
    if (data === undefined) throw new Error('the file has samples')
    const steps = decodeWavSteps(file.subarray(data.offset), data.encoding, frames)
    let pauses = 0
    let step = steps.next()
    for (; step.done !== true; step = steps.next()) pauses += 1
    expect(pauses).toBe(3)
    expect(step.value).toEqual(decodeWav(file))
    expect(() => decodeWavSteps(file.subarray(data.offset, data.offset + 10), data.encoding, 6).next()).toThrow(RangeError)
  })
})

describe('encodeWav16', () => {
  it('writes 16-bit PCM at the samples\' rate and channels, rounding, holding full scale, and silencing NaN', () => {
    const samples = new Float32Array([0.5, -0.5, 1.5, -1.5, Number.NaN, Number.POSITIVE_INFINITY, 1 / 65_536, 3 / 65_536])
    const bytes = encodeWav16({ sampleRate: 22_050, channels: 2, frames: 4, samples })
    expect(bytes.length).toBe(44 + 16)
    const view = new DataView(bytes.buffer)
    // RIFF size, format code, channels, rate, byte rate, block size, bits, and data size.
    const header = [view.getUint32(4, true), view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true)]
    expect([...header, view.getUint32(28, true), view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)])
      .toEqual([36 + 16, 1, 2, 22_050, 88_200, 4, 16, 16])
    const written = Array.from({ length: 8 }, (_, index) => view.getInt16(44 + index * 2, true))
    expect(written).toEqual([16_384, -16_384, 32_767, -32_768, 0, 0, 1, 2])
    const decoded = decodeWav(bytes)
    expect(decoded).toMatchObject({ sampleRate: 22_050, channels: 2, frames: 4 })
    expect(decoded.samples[0]).toBe(0.5)
  })

  it('marks the whole sound as a forward loop in a sampler chunk after the samples when asked', async () => {
    const audio = { sampleRate: 48_000, channels: 2, frames: 3, samples: new Float32Array([0.5, -0.5, 0.25, -0.25, 0, 0]) }
    const plain = encodeWav16(audio)
    const looped = encodeWav16(audio, { loop: true })
    expect(looped.length).toBe(plain.length + 68)
    expect(looped.subarray(8, plain.length)).toEqual(plain.subarray(8))
    const view = new DataView(looped.buffer)
    expect(view.getUint32(4, true)).toBe(looped.length - 8)
    const at = plain.length
    expect(String.fromCharCode(...looped.subarray(at, at + 4))).toBe('smpl')
    // Chunk size, sample period in ns, MIDI unity note, loops, sampler data bytes, and the loop's id, type, start, end,
    // fraction, and play count.
    expect([4, 16, 20, 36, 40, 44, 48, 52, 56, 60, 64].map(offset => view.getUint32(at + offset, true)))
      .toEqual([60, 20_833, 60, 1, 0, 0, 0, 0, 2, 0, 0])
    expect(decodeWav(looped)).toEqual(decodeWav(plain))
    expect((await probeAudio(memoryReader(looped).read, looped.length))?.loop).toEqual({ start: 0, end: 2 })
    expect(encodeWav16({ ...audio, frames: 0, samples: new Float32Array(0) }, { loop: true }).length).toBe(44)
  })
})
