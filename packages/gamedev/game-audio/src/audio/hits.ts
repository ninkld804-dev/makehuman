/**
 * The hits of a sound, for agents that cannot hear whether a sound holds the one knock or the two footsteps they asked
 * for: separate loud onsets of the channel mix, and whether the sound is steady, as a hum or rain is. It is a rule of
 * thumb on the level envelope, which a picture of the waveform confirms. The envelope of a long sound is read in steps
 * of a measurement, so a caller can pause between them.
 *
 * @module
 */

import { finish, finiteSample, STEP_FRAMES, type AudioSamples, type MeasureSteps } from './measure.ts'

/** Seconds between the starts of two envelope windows. */
const HOP_SECONDS = 0.005

/** Seconds of one envelope window. */
const WINDOW_SECONDS = 0.01

/** Envelope windows before a window whose quietest one it must rise above: 40 ms. */
const RISE_WINDOWS = 8

/** How far below the loudest window a hit may start, in dB. */
const HIT_RANGE_DB = 20

/** How far a hit rises above the quietest window of the 40 ms before it, in dB. */
const HIT_RISE_DB = 9

/** Least time from one hit to the next, in seconds; a rise sooner after a hit belongs to it. */
const HIT_SPACING_SECONDS = 0.08

/** Spread of the envelope's 10th to 90th percentile under which a sound is steady, in dB. */
const STEADY_SPREAD_DB = 8

/** The hits of a sound. */
export interface SoundHits {
  /** Seconds from the start of the sound to each hit, in order. */
  readonly times: readonly number[]
  /** Whether the sound keeps an even level, as a hum, rain, or a crackling fire does; its hits then say little. */
  readonly steady: boolean
}

/**
 * The level envelope of the channel mix in steps: the mean square, in dB, of 10 ms windows every 5 ms, with a pause
 * after the windows of about {@link STEP_FRAMES} frames.
 * @param audio - interleaved samples.
 * @param hop - frames between window starts, at least 1.
 * @param size - frames of one window, at least 1.
 * @returns the steps, which end with the windows' levels in dB.
 */
function* envelopeSteps(audio: AudioSamples, hop: number, size: number): MeasureSteps<number[]> {
  const { channels, frames, samples } = audio
  const levels: number[] = []
  const perStep = Math.max(1, Math.floor(STEP_FRAMES / size))
  for (let start = 0; start + size <= frames; start += hop) {
    let sum = 0
    for (let frame = start; frame < start + size; frame++) {
      let mix = 0
      for (let channel = 0; channel < channels; channel++) mix += finiteSample(samples[frame * channels + channel])
      mix /= channels
      sum += mix * mix
    }
    levels.push(10 * Math.log10(sum / size + 1e-12))
    if (levels.length % perStep === 0) yield
  }
  return levels
}

/**
 * Find the hits of a sound in steps. A hit is a 10 ms window of the channel mix within 20 dB of the loudest window
 * that lies at least 9 dB above the quietest of the 40 ms before it and comes at least 80 ms after the last hit; a
 * sound is steady when its windows' 10th and 90th percentiles lie less than 8 dB apart.
 * @param audio - interleaved samples.
 * @returns the steps, which end with the hits' times and whether the sound is steady; no hits for a sound shorter than
 * one window.
 */
export function* countHitsSteps(audio: AudioSamples): MeasureSteps<SoundHits> {
  const hop = Math.round(audio.sampleRate * HOP_SECONDS)
  const size = Math.round(audio.sampleRate * WINDOW_SECONDS)
  if (hop < 1 || size < 1 || audio.channels < 1) return { times: [], steady: false }
  const levels = yield* envelopeSteps(audio, hop, size)
  if (levels.length === 0) return { times: [], steady: false }
  const sorted = levels.toSorted((left, right) => left - right)
  const top = sorted.at(-1) ?? 0
  const low = sorted[Math.floor(sorted.length * 0.1)] ?? top
  const high = sorted[Math.floor(sorted.length * 0.9)] ?? top
  const times: number[] = []
  let last = Number.NEGATIVE_INFINITY
  for (const [index, level] of levels.entries()) {
    const before = index === 0 ? -120 : Math.min(...levels.slice(Math.max(0, index - RISE_WINDOWS), index))
    if (level <= top - HIT_RANGE_DB || level - before < HIT_RISE_DB) continue
    if ((index - last) * hop / audio.sampleRate >= HIT_SPACING_SECONDS) times.push(index * hop / audio.sampleRate)
    // A rise within the spacing continues the hit, so the next hit counts its spacing from here.
    last = index
  }
  return { times, steady: high - low < STEADY_SPREAD_DB }
}

/**
 * Find the hits of a sound at once, as {@link countHitsSteps} does in steps.
 * @param audio - interleaved samples.
 * @returns the hits' times and whether the sound is steady; no hits for a sound shorter than one window.
 */
export function countHits(audio: AudioSamples): SoundHits {
  return finish(countHitsSteps(audio))
}
