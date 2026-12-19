/**
 * The browser-safe part of the audio tools, which WASD Engine's Audio tab inlines and the Host tools import: the
 * listed formats and the kinds of game sound, what a file's headers say, how much audio a browser's decoder can make
 * of a file before it decodes it, the AIFF and WAV decoders and a 16-bit WAV encoder, the measurements of decoded
 * samples, the hits of a sound, the trim and gain that finish a made sound effect, the picture of one sound, and the
 * picture of the waveforms of many. Nothing here reads files itself or uses Node or browser APIs.
 * @module @deepseek-ai/dsh-game-audio/audio
 */
export { AiffDecodeError, decodeAiff, openAiff, type AiffSound } from './aiff.ts'
export { decodePlan, DecodePlanError, type DecodePlan } from './decode-plan.ts'
export { AUDIO_ERROR } from './errors.ts'
export {
  AUDIO_CATEGORIES, AUDIO_EXTENSIONS, audioCategoryOf, audioFormatOf, MUSIC_MIN_SECONDS, pathWords,
  type AudioCategory, type AudioCategoryResult, type AudioCategorySource, type AudioDecoder, type AudioFormat,
} from './formats.ts'
export { countHits, countHitsSteps, type SoundHits } from './hits.ts'
export { trimAndLevel, type LeveledSound, type LevelOptions } from './level.ts'
export {
  analyzeAudio, analyzeAudioSteps, FAR_BEYOND_FULL_SCALE, fft, finish, integratedLoudness, LATE_START_SECONDS, loopSeam, magnitudeSpectrum,
  paddedLoudness, paddedLoudnessSteps, seamClicks, seamFrames, SILENCE_THRESHOLD, STEP_FRAMES, stereoImage, stereoImageSteps,
  type AudioAnalysis, type AudioSamples, type ChannelLevels, type LoopSeam, type MeasureSteps, type SeamFrames, type StereoImage,
} from './measure.ts'
export {
  describeAudioImage, drawAudioImage, drawAudioImageSteps, IMAGE_WIDTH, type AudioImage, type AudioImageLayout, type RgbImage,
} from './picture.ts'
export {
  PROBE_HEAD_BYTES, PROBE_TAIL_BYTES, probeAudio, readAiffFormat, readExtended, type AiffFormat, type AudioFileLoop, type AudioProbe,
  type ByteReader,
} from './probe.ts'
export {
  decodeWav, decodeWavSteps, encodeWav16, findWavData, WAV_MAX_CHANNELS, WAV_SAMPLE_RATES, WAVE_FORMAT_IEEE_FLOAT, WAVE_FORMAT_PCM,
  WavDecodeError, type Wav16Options, type WavData, type WavDecodeFailure, type WavEncoding,
} from './wav.ts'
export {
  drawWaveformSheet, WAVEFORM_COLUMNS, WAVEFORM_PANEL_HEIGHT, WAVEFORM_PANEL_WIDTH, waveformColumns, waveformColumnsSteps,
  waveformSheetSize, type DrawLabel, type LabelPicture, type WaveformColumns, type WaveformSheetSize, type WaveformSound,
} from './waveforms.ts'
