/** The hits of a sound: separate loud onsets of the channel mix, and whether the sound keeps an even level. */
import { describe, expect, it } from 'vitest'
import { countHits } from '../src/audio/hits.ts'
import { sine, tones } from './signals.ts'

describe('countHits', () => {
  it('finds each knock at the first 10 ms window, on a 5 ms grid, that holds its rise', () => {
    const knocks = countHits(tones([[0.1, 0], [0.03, 0.5], [0.2, 0], [0.03, 0.5], [0.3, 0]]))
    expect(knocks.times.map(time => Number(time.toFixed(3)))).toEqual([0.095, 0.325])
    expect(knocks.steady).toBe(false)
    // The mix of two channels is measured, so a knock in one of them counts.
    const left = tones([[0.1, 0], [0.03, 0.5], [0.3, 0]])
    const stereo = new Float32Array(left.frames * 2)
    for (let frame = 0; frame < left.frames; frame++) stereo[frame * 2] = left.samples[frame] ?? 0
    expect(countHits({ ...left, channels: 2, samples: stereo }).times).toEqual(countHits(left).times)
  })

  it('counts a rise within 80 ms of the last rise as part of its hit, and a rise 20 dB under the loudest as none', () => {
    expect(countHits(tones([[0.1, 0], [0.02, 0.5], [0.03, 0], [0.02, 0.5], [0.3, 0]])).times).toHaveLength(1)
    expect(countHits(tones([[0.1, 0], [0.02, 0.5], [0.2, 0], [0.02, 0.5], [0.3, 0]])).times).toHaveLength(2)
    expect(countHits(tones([[0.1, 0], [0.03, 0.5], [0.2, 0], [0.03, 0.04], [0.3, 0]])).times).toHaveLength(1)
  })

  it('calls a sound of even level steady, which then holds its one hit at the start', () => {
    expect(countHits(sine({ frequency: 1000, amplitude: 0.3, seconds: 1, sampleRate: 48_000 }))).toEqual({ times: [0], steady: true })
  })

  it('finds no hits in silence, in a sound shorter than one window, and at a rate too low for a window', () => {
    expect(countHits(tones([[1, 0]])).times).toEqual([])
    expect(countHits(tones([[0.005, 0.5]]))).toEqual({ times: [], steady: false })
    const slow = { sampleRate: 50, channels: 1, frames: 50, samples: new Float32Array(50).fill(0.5) }
    expect(countHits(slow)).toEqual({ times: [], steady: false })
    expect(countHits({ sampleRate: 48_000, channels: 0, frames: 0, samples: new Float32Array(0) })).toEqual({ times: [], steady: false })
  })
})
