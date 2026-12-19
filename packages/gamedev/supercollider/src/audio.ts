/**
 * The worker's analysis files and their level: the worker class writes every rendered or decoded window as a 32-bit
 * float WAV file, which {@link readFloatWav} reads into interleaved samples for the measurements and the picture of
 * `@deepseek-ai/dsh-game-audio/audio`, and {@link applyGain} scales them as a normalized render does.
 *
 * @module
 */
import {
  decodeWav, WAVE_FORMAT_IEEE_FLOAT, WavDecodeError, type AudioSamples, type WavDecodeFailure,
} from '@deepseek-ai/dsh-game-audio/audio'

/** What each failure of the shared WAV decoder means for an analysis file. */
const ANALYSIS_FAILURES: Readonly<Record<WavDecodeFailure, string>> = {
  'not-wave': 'the analysis file is not a RIFF WAVE file',
  'encoding': 'the analysis file does not hold 32-bit float samples',
  'no-format': 'the analysis file has no usable format chunk before its data',
  'no-data': 'the analysis file has no data chunk',
}

/**
 * Read a 32-bit float WAV file, as libsndfile writes it for the `WAV` header and `float` sample format.
 * @param bytes - the whole file.
 * @returns its samples.
 * @throws Error when the file is not a RIFF WAVE file with 32-bit float samples.
 */
export function readFloatWav(bytes: Buffer): AudioSamples {
  try {
    return decodeWav(bytes, encoding => encoding.code === WAVE_FORMAT_IEEE_FLOAT && encoding.bits === 32)
  } catch (error) {
    if (error instanceof WavDecodeError) throw new Error(ANALYSIS_FAILURES[error.reason], { cause: error })
    throw error
  }
}

/**
 * Multiply every sample by a gain, in place.
 * @param audio - the samples.
 * @param gain - linear factor.
 */
export function applyGain(audio: AudioSamples, gain: number): void {
  if (gain === 1) return
  for (let index = 0; index < audio.samples.length; index++) audio.samples[index] = (audio.samples[index] ?? 0) * gain
}
