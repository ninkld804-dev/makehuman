/**
 * How a made sound effect is finished before it is saved: the silence before and after it is cut, with short fades
 * at the cuts, and it is set to a loudness by gain alone, held so that its peak stays at or under a ceiling. A sound
 * that loops keeps its ends, which a cut would turn into a gap at every repeat. No limiter or compressor changes how
 * the sound sounds, so a sound with high peaks for its loudness stays under the target, and the figures say so. The
 * loudness is measured on the cut sound as the table of `audio_review` measures a saved file, so both give one figure.
 *
 * @module
 */

import { finiteSample, integratedLoudness, paddedLoudness, SILENCE_THRESHOLD, type AudioSamples } from './measure.ts'

/** Seconds of the quiet before the first sample above the silence threshold that a cut keeps. */
const KEEP_BEFORE_SECONDS = 0.002

/** Seconds after the last sample above the silence threshold that a cut keeps, for the sound's decay. */
const KEEP_AFTER_SECONDS = 0.02

/** Seconds of the fade in at a cut start, which keeps the cut from clicking. */
const FADE_IN_SECONDS = 0.002

/** Seconds of the fade out at a cut end. */
const FADE_OUT_SECONDS = 0.01

/** How {@link trimAndLevel} finishes a sound. */
export interface LevelOptions {
  /** Integrated loudness to set the sound to, in LUFS. */
  readonly loudness: number
  /** Highest sample peak the gain may give the sound, in dBFS. */
  readonly ceiling: number
  /** Whether to cut the silence before and after the sound; a sound that loops is never cut. */
  readonly trim: boolean
  /** Whether the sound loops. */
  readonly loop: boolean
}

/** A finished sound and what finishing did to it. */
export interface LeveledSound {
  /** The finished samples, at the rate and channels of the sound as it came. */
  readonly audio: AudioSamples
  /**
   * Loudness that the gain starts from, in LUFS, of the sound after the cut: its integrated loudness, or for a sound
   * shorter than one 400 ms block, the loudness of the block that holds it followed by silence; undefined when no block
   * rises above the gates, or the sound is silent.
   */
  readonly measured: number | undefined
  /** The gain, in dB: the loudness asked for less the measured loudness, held by the ceiling; 0 when not measured. */
  readonly gain: number
  /** Whether the ceiling held the gain under what the loudness asked for. */
  readonly held: boolean
  /** Loudness after the gain, in LUFS, measured as {@link LeveledSound.measured} is; undefined when not measured. */
  readonly loudness: number | undefined
  /** Largest absolute sample after the gain, where 1 is full scale. */
  readonly peak: number
  /** Seconds cut at the start; 0 when the sound was not cut. */
  readonly cutStart: number
  /** Seconds cut at the end; 0 when the sound was not cut. */
  readonly cutEnd: number
  /** Whether the sound was cut. */
  readonly trimmed: boolean
  /** Whether no sample rises above the silence threshold, -60 dBFS: such a sound is left as it came. */
  readonly silent: boolean
}

/**
 * Whether a frame holds a sample above the silence threshold.
 * @param audio - interleaved samples.
 * @param frame - the frame.
 * @returns true when one of its channels does.
 */
function audible(audio: AudioSamples, frame: number): boolean {
  for (let channel = 0; channel < audio.channels; channel++) {
    if (Math.abs(finiteSample(audio.samples[frame * audio.channels + channel])) > SILENCE_THRESHOLD) return true
  }
  return false
}

/**
 * The largest absolute sample.
 * @param samples - interleaved samples.
 * @returns the peak, where 1 is full scale.
 */
function peakOf(samples: Float32Array): number {
  let peak = 0
  for (const value of samples) {
    const magnitude = Math.abs(finiteSample(value))
    if (magnitude > peak) peak = magnitude
  }
  return peak
}

/**
 * Cut a sound to the stretch between its first and last samples above the silence threshold, keeping a little before
 * and after, and fade in and out linearly at the cuts.
 * @param audio - interleaved samples with sound above the threshold.
 * @returns the cut samples and the frames cut at each end.
 */
function cut(audio: AudioSamples): { readonly audio: AudioSamples; readonly before: number; readonly after: number } {
  const { channels, frames, sampleRate } = audio
  let first = 0
  while (first < frames && !audible(audio, first)) first++
  let last = frames - 1
  while (last > first && !audible(audio, last)) last--
  const from = Math.max(0, first - Math.round(sampleRate * KEEP_BEFORE_SECONDS))
  const to = Math.min(frames, last + 1 + Math.round(sampleRate * KEEP_AFTER_SECONDS))
  const length = to - from
  const samples = audio.samples.slice(from * channels, to * channels)
  const fadeIn = Math.min(length, Math.round(sampleRate * FADE_IN_SECONDS))
  const fadeOut = Math.min(length, Math.round(sampleRate * FADE_OUT_SECONDS))
  for (let frame = 0; frame < fadeIn; frame++) {
    const at = frame * channels
    for (let channel = 0; channel < channels; channel++) samples[at + channel] = finiteSample(samples[at + channel]) * frame / fadeIn
  }
  for (let frame = 0; frame < fadeOut; frame++) {
    const at = (length - 1 - frame) * channels
    for (let channel = 0; channel < channels; channel++) samples[at + channel] = finiteSample(samples[at + channel]) * frame / fadeOut
  }
  return { audio: { sampleRate, channels, frames: length, samples }, before: from, after: frames - to }
}

/**
 * Finish a sound: unless it loops or `trim` is false, cut it to 2 ms before its first and 20 ms after its last sample
 * above -60 dBFS, with a 2 ms fade in and a 10 ms fade out; measure the loudness of what remains, integrated or, for a
 * sound shorter than one 400 ms block, of the block that holds it; then multiply it by the gain that sets it to the
 * loudness asked for, lowered where that would take its peak over the ceiling. A silent sound is left as it came.
 * @param audio - the sound as it came; it is not changed.
 * @param options - the loudness, the ceiling, and whether to cut and whether it loops.
 * @returns the finished samples and what was done to them.
 */
export function trimAndLevel(audio: AudioSamples, options: LevelOptions): LeveledSound {
  const peakAsCame = peakOf(audio.samples)
  if (peakAsCame <= SILENCE_THRESHOLD) {
    return {
      audio, measured: undefined, gain: 0, held: false, loudness: undefined, peak: peakAsCame,
      cutStart: 0, cutEnd: 0, trimmed: false, silent: true,
    }
  }
  const trimmed = options.trim && !options.loop
  const shaped = trimmed ? cut(audio) : { audio: { ...audio, samples: audio.samples.slice() }, before: 0, after: 0 }
  const measured = integratedLoudness(shaped.audio) ?? paddedLoudness(shaped.audio)
  const peak = peakOf(shaped.audio.samples)
  const wanted = measured === undefined ? 0 : options.loudness - measured
  // The cut keeps every sample above the threshold, so the peak is above it too.
  const room = options.ceiling - 20 * Math.log10(peak)
  const held = wanted > room
  const gain = held ? room : wanted
  const factor = 10 ** (gain / 20)
  const samples = shaped.audio.samples
  for (let index = 0; index < samples.length; index++) samples[index] = finiteSample(samples[index]) * factor
  return {
    audio: shaped.audio,
    measured,
    gain,
    held,
    loudness: measured === undefined ? undefined : measured + gain,
    peak: peak * factor,
    cutStart: shaped.before / audio.sampleRate,
    cutEnd: shaped.after / audio.sampleRate,
    trimmed,
    silent: false,
  }
}
