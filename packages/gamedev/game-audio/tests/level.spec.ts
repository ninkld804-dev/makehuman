/** How a made sound effect is finished: the cut of its silence, with fades, and the gain to a loudness under a ceiling. */
import { describe, expect, it } from 'vitest'
import { trimAndLevel } from '../src/audio/level.ts'
import { integratedLoudness, paddedLoudness } from '../src/audio/measure.ts'
import { tones } from './signals.ts'

/** A tone at -6 dBFS between half a second of silence at each end: about -9 LUFS where it sounds. */
const TONE = tones([[0.5, 0], [1, 0.5], [0.5, 0]])

describe('trimAndLevel', () => {
  it('cuts the silence to 2 ms before and 20 ms after the sound, fades the cuts, and sets the cut sound\'s loudness by gain', () => {
    const level = trimAndLevel(TONE, { loudness: -20, ceiling: -1, trim: true, loop: false })
    // The tone's first sample is 0, so the first sample above -60 dBFS is the one after it.
    expect(level.cutStart).toBe((24_001 - 96) / 48_000)
    expect(level.cutEnd).toBe((96_000 - 72_000 - 960) / 48_000)
    expect(level).toMatchObject({ trimmed: true, silent: false, held: false })
    expect(level.audio).toMatchObject({ sampleRate: 48_000, channels: 1, frames: 96 + 48_000 - 1 + 960 })
    // The silence around the tone would read about 1 LU lower; the cut sound reads as the tone does.
    expect(integratedLoudness(TONE)).toBeLessThan(-10)
    expect(level.measured).toBeCloseTo(-3.01 + 20 * Math.log10(0.5), 1)
    expect(level.gain).toBeCloseTo(-20 - (level.measured ?? 0), 9)
    expect(level.loudness).toBeCloseTo(-20, 9)
    expect(level.peak).toBeCloseTo(0.5 * 10 ** (level.gain / 20), 6)
    expect(integratedLoudness(level.audio)).toBeCloseTo(-20, 6)
    // The fades lie over the silence kept at each end, so the tone keeps its shape: frame 95 is its first sample.
    const { samples } = level.audio
    expect([samples[0], samples.at(-1)]).toEqual([0, 0])
    expect(samples[95 + 12]).toBeCloseTo(0.5 * 10 ** (level.gain / 20), 5)
    expect(TONE.frames).toBe(96_000)
  })

  it('holds the gain where the loudness asked for would take the peak over the ceiling', () => {
    const level = trimAndLevel(TONE, { loudness: -3, ceiling: -1, trim: true, loop: false })
    expect(level.held).toBe(true)
    expect(level.gain).toBeCloseTo(-1 - 20 * Math.log10(0.5), 4)
    expect(level.peak).toBeCloseTo(10 ** (-1 / 20), 6)
    expect(level.loudness).toBeCloseTo((level.measured ?? 0) + level.gain, 9)
    expect(level.loudness).toBeLessThan(-3)
  })

  it('keeps the ends of a sound that loops or that is not to be cut', () => {
    for (const options of [{ trim: true, loop: true }, { trim: false, loop: false }]) {
      const level = trimAndLevel(TONE, { loudness: -20, ceiling: -1, ...options })
      expect(level).toMatchObject({ trimmed: false, cutStart: 0, cutEnd: 0, held: false })
      expect(level.audio.frames).toBe(TONE.frames)
      expect(level.audio.samples).not.toBe(TONE.samples)
      expect(level.audio.samples[30_000]).toBeCloseTo((TONE.samples[30_000] ?? 0) * 10 ** (level.gain / 20), 6)
    }
  })

  it('leaves a silent sound as it came', () => {
    const silent = tones([[1, 0.0009]])
    const level = trimAndLevel(silent, { loudness: -20, ceiling: -1, trim: true, loop: false })
    expect(level).toMatchObject({
      measured: undefined, gain: 0, held: false, loudness: undefined, cutStart: 0, cutEnd: 0, trimmed: false, silent: true,
    })
    expect(level.audio).toBe(silent)
    expect(level.peak).toBeCloseTo(0.0009, 6)
  })

  it('measures a sound shorter than one 400 ms block as the block that holds it followed by silence', () => {
    const short = tones([[0.1, 0.5]])
    expect(integratedLoudness(short)).toBeUndefined()
    const untouched = trimAndLevel(short, { loudness: -20, ceiling: -1, trim: false, loop: false })
    // 100 ms of the tone in a 400 ms block reads a quarter of its energy, 6 dB under the tone.
    expect(untouched.measured).toBeCloseTo(-3.01 + 20 * Math.log10(0.5) + 10 * Math.log10(0.25), 1)
    expect(untouched.loudness).toBeCloseTo(-20, 9)
    expect(paddedLoudness(untouched.audio)).toBeCloseTo(-20, 6)
    // A sound that fills its take is cut nowhere, but faded: linearly over 2 ms and 10 ms, which takes the energy of
    // 8 ms of the 100 ms of sound.
    const cut = trimAndLevel(short, { loudness: -20, ceiling: -1, trim: true, loop: false })
    expect(cut).toMatchObject({ trimmed: true, cutStart: 0, cutEnd: 0 })
    expect(cut.audio.frames).toBe(short.frames)
    expect(cut.audio.samples[12]).toBeCloseTo(0.5 * 12 / 96 * 10 ** (cut.gain / 20), 5)
    expect(Math.abs(cut.audio.samples.at(-1) ?? 1)).toBe(0)
    expect((untouched.measured ?? 0) - (cut.measured ?? 0)).toBeCloseTo(-10 * Math.log10(1 - 0.08), 2)
  })

  it('applies no gain to a sound with a sample above the silence threshold but no block above the loudness gates', () => {
    const samples = new Float32Array(96_000)
    samples[48_000] = 0.0015
    samples[48_001] = Number.NaN
    const click = { sampleRate: 48_000, channels: 1, frames: 96_000, samples }
    const level = trimAndLevel(click, { loudness: -20, ceiling: -1, trim: true, loop: false })
    expect(level).toMatchObject({ measured: undefined, gain: 0, held: false, loudness: undefined, trimmed: true, silent: false })
    expect(level.audio.frames).toBe(96 + 1 + 960)
    expect(Number.isNaN(level.audio.samples[97])).toBe(false)
  })
})
