/**
 * The text agents read from the audio tools: the listing of `audio_search`, the report of `audio_review` on one sound,
 * and its table of many, with levels in dBFS, loudness in LUFS, lengths in seconds or minutes, and warnings for what a
 * game plays badly: clipping, samples that are NaN, infinite, or far beyond full scale, a DC offset, silence before a
 * sound, a seam that clicks where Godot loops it, silence a looping track plays as a gap, and sounds of one kind far
 * apart in loudness.
 * @module @deepseek-ai/dsh-game-audio/src/describe
 */
import { AUDIO_ERROR } from './audio/errors.ts'
import { AUDIO_CATEGORIES, type AudioCategory, type AudioCategorySource } from './audio/formats.ts'
import { FAR_BEYOND_FULL_SCALE, LATE_START_SECONDS, seamClicks } from './audio/measure.ts'
import { describeAudioImage } from './audio/picture.ts'
import type { AudioProbe } from './audio/probe.ts'
import type { GodotImport } from './files.ts'
import { playedLoop, type LoopSource, type PlayedLoop } from './loop.ts'
import type { AudioMeasurements, AudioPicture } from './types.ts'

/** One listed sound. */
export interface ListedSound {
  readonly path: string
  readonly kind: AudioCategory
  /** How the kind was found. */
  readonly kindFrom: AudioCategorySource
  readonly format: string
  readonly bytes: number
  readonly encoding?: string
  readonly sampleRate?: number
  readonly channels?: number
  readonly seconds?: number
  readonly estimated?: boolean
}

/** Sounds of each kind. */
export interface KindCounts {
  readonly effect: number
  readonly dialogue: number
  readonly music: number
}

/** One folder with its counts. */
export interface ListedFolder extends KindCounts {
  readonly path: string
}

/** The value of one `audio_search` call. */
export interface SearchValue {
  readonly project: string
  readonly query: string
  readonly kind?: AudioCategory
  readonly folder?: string
  readonly total: number
  readonly offset: number
  readonly counts: KindCounts
  readonly sounds: readonly ListedSound[]
  readonly folders: readonly ListedFolder[]
  readonly truncated: boolean
  readonly unreadable: number
}

/** The value of one `audio_review` call, before its picture becomes an image reference. */
export interface ReviewFacts {
  readonly path: string
  readonly kind: AudioCategory
  readonly kindFrom: AudioCategorySource
  readonly bytes: number
  readonly probe?: AudioProbe
  readonly godot?: GodotImport
  readonly measurements: AudioMeasurements
  readonly picture?: AudioPicture['layout']
  readonly pictureOmitted?: boolean
  readonly shown: boolean
}

/** One row of an `audio_review` table: a sound with its figures, or a path that was not measured and why. */
export interface TableRow {
  /** Workspace path of the sound, or of the path the call named. */
  readonly path: string
  /** The sound's kind; absent for a path that holds no sound and for a sound whose length is unknown. */
  readonly kind?: AudioCategory
  /** Length of the whole sound in seconds. */
  readonly seconds?: number
  /** Seconds measured from the start, when the measurement stopped before the end of the sound. */
  readonly measuredSeconds?: number
  /**
   * Loudness in LUFS: integrated, or for a sound shorter than 0.4 s that the Host measured, of the 400 ms that hold it;
   * absent when not measured.
   */
  readonly loudness?: number
  /** Largest absolute sample, where 1 is full scale. */
  readonly peak?: number
  /** Seconds before the first sample above -60 dBFS. */
  readonly leadingSilence?: number
  /** Seconds after the last sample above -60 dBFS. */
  readonly trailingSilence?: number
  /** Samples that reach full scale. */
  readonly clipped?: number
  /** No sample rises above -60 dBFS. */
  readonly silent?: boolean
  /** Seconds from the start to each hit of a sound effect the Host measured. */
  readonly hits?: readonly number[]
  /** The sound effect keeps an even level, as a hum or rain does. */
  readonly steady?: boolean
  /** Why it was not measured: the rest of its row. */
  readonly problem?: string
  /** The error code of a sound that failed, such as `AUDIO_NO_WINDOW` when no window decoded it. */
  readonly code?: string
}

/** The table of one `audio_review` call with `paths`. */
export interface ReviewTable {
  readonly project: string
  /** The rows in order: each named sound, the sounds of each named folder, and each path that holds no sound. */
  readonly rows: readonly TableRow[]
  /** Rows the paths held, of which the table keeps the first. */
  readonly found: number
  /** A folder's walk stopped at its caps, so sounds may be missing. */
  readonly truncated: boolean
  /** Folders below the named folders that could not be listed. */
  readonly unreadable: number
  /** The call asked for the picture, but no row had a waveform to draw. */
  readonly nothingDrawn?: boolean
}

/** Silence at an end of a music track that a game playing it in a loop hears as a gap, in seconds. */
const LOOP_GAP_SECONDS = 0.25

/** Spread of loudness among sounds of one kind past which the table says so, in dB. */
const KIND_SPREAD_DB = 6

/** A sound effect with more hits than this lists their count instead of their times. */
const LISTED_HITS = 4

/** How the kinds read in text, one and many. */
const KIND_NAMES: Readonly<Record<AudioCategory, readonly [string, string]>> = {
  effect: ['sound effect', 'sound effects'],
  dialogue: ['dialogue line', 'dialogue lines'],
  music: ['music track', 'music tracks'],
}

function plural(count: number, kind: AudioCategory): string {
  const [one, many] = KIND_NAMES[kind]
  return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * A linear amplitude as a level in dBFS.
 * @param amplitude - linear amplitude, where 1 is full scale.
 * @returns the level with one decimal, such as `-6.0 dBFS`, or `-inf dBFS` for silence.
 */
export function dbfs(amplitude: number): string {
  return amplitude <= 0 ? '-inf dBFS' : `${(20 * Math.log10(amplitude)).toFixed(1)} dBFS`
}

/**
 * A length as text.
 * @param seconds - the length.
 * @returns seconds with three decimals under a minute, such as `0.620 s`, and minutes and seconds above, such as `2:31.4`.
 */
export function lengthText(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(3)} s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds - minutes * 60
  return `${String(minutes)}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`
}

function hertz(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(2)} kHz` : `${value.toFixed(1)} Hz`
}

function rate(value: number): string {
  return value % 1000 === 0 ? `${String(value / 1000)} kHz` : `${(value / 1000).toFixed(1)} kHz`
}

/**
 * A file size as text.
 * @param bytes - the size.
 * @returns bytes under 1 KB, else KB or MB with one decimal, such as `58.2 KB`.
 */
export function bytesText(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function channelText(count: number): string {
  if (count === 1) return 'mono'
  return count === 2 ? 'stereo' : `${String(count)} channels`
}

/**
 * The format facts of a sound in one phrase.
 * @param format - the format label the path names.
 * @param probe - what the headers say.
 * @param bytes - the file size.
 * @returns the phrase, such as `WAV, 16-bit PCM, mono, 48 kHz, 0.620 s, 58.1 KB`.
 */
function formatPhrase(format: string, probe: Omit<AudioProbe, 'format'> | undefined, bytes: number): string {
  const parts = [format]
  if (probe?.encoding !== undefined) parts.push(probe.encoding)
  if (probe?.channels !== undefined) parts.push(channelText(probe.channels))
  if (probe?.sampleRate !== undefined) parts.push(rate(probe.sampleRate))
  if (probe?.bitrate !== undefined) parts.push(`${String(Math.round(probe.bitrate / 1000))} kbps`)
  if (probe?.seconds !== undefined) parts.push(`${probe.estimated === true ? 'about ' : ''}${lengthText(probe.seconds)}`)
  parts.push(bytesText(bytes))
  return parts.join(', ')
}

function kindPhrase(kind: AudioCategory, from: AudioCategorySource): string {
  const name = KIND_NAMES[kind][0]
  if (from === 'name') return name
  return from === 'length' ? `${name} by its length` : `${name} by default`
}

/**
 * The text of an `audio_search` result.
 * @param value - the call's value.
 * @returns the listing.
 */
export function describeSearch(value: SearchValue): string {
  const lines: string[] = []
  const filters = [
    value.query === '' ? undefined : `matching "${value.query}"`,
    value.kind === undefined ? undefined : `${KIND_NAMES[value.kind][1]} only`,
    value.folder === undefined || value.folder === '' ? undefined : `in ${value.folder}`,
  ].filter(part => part !== undefined)
  const kinds = (['effect', 'dialogue', 'music'] as const).filter(kind => value.counts[kind] > 0).map(kind => plural(value.counts[kind], kind))
  lines.push(value.total === 0
    ? `No sounds${filters.length > 0 ? ` ${filters.join(', ')}` : ''} in ${value.project}.`
    : `${String(value.total)} sound${value.total === 1 ? '' : 's'}${filters.length > 0 ? ` ${filters.join(', ')}` : ''} in ${value.project}: ${kinds.join(', ')}.`)
  for (const sound of value.sounds) lines.push(`- ${sound.path}: ${kindPhrase(sound.kind, sound.kindFrom)}; ${formatPhrase(sound.format, sound, sound.bytes)}`)
  const shown = value.sounds.length
  if (shown > 0 && value.offset + shown < value.total) {
    lines.push(`Listed ${String(value.offset + 1)} to ${String(value.offset + shown)} of ${String(value.total)}; pass offset ${String(value.offset + shown)} for more.`)
  } else if (shown === 0 && value.total > 0) {
    lines.push(`The offset ${String(value.offset)} is past the last of ${String(value.total)} sounds.`)
  }
  if (value.folders.length > 1) {
    lines.push(`Folders: ${value.folders.map((folder) => {
      const counts = (['effect', 'dialogue', 'music'] as const).filter(kind => folder[kind] > 0).map(kind => plural(folder[kind], kind))
      return `${folder.path === '' ? '(project folder)' : folder.path} (${counts.join(', ')})`
    }).join('; ')}.`)
  }
  if (value.truncated) lines.push('The project has more folders or sounds than one search walks, so some sounds are missing; narrow it with folder.')
  if (value.unreadable > 0) lines.push(`${String(value.unreadable)} folder${value.unreadable === 1 ? '' : 's'} could not be read.`)
  if (value.total > 0) lines.push('Pass a path to audio_review to measure a sound.')
  return lines.join('\n')
}

/** How a loop the file stores plays: forward, back and forth, or backward. */
function fileLoopPlay(loop: NonNullable<AudioProbe['loop']>): string {
  return loop.mode === undefined ? 'forward' : loop.mode === 'ping-pong' ? 'back and forth' : 'backward'
}

function godotLine(godot: GodotImport | undefined, sampleRate: number, fileLoop: AudioProbe['loop']): string {
  if (godot === undefined) return 'Godot has not imported it yet, so the game plays it with Godot\'s defaults once it does.'
  const extras = [godot.trim === true ? 'trims its silence' : undefined, godot.normalize === true ? 'normalizes its level' : undefined, godot.bpm === undefined ? undefined : `declares ${String(godot.bpm)} BPM`]
    .filter(part => part !== undefined)
  const tail = extras.length > 0 ? `, and ${extras.join(' and ')}` : ''
  switch (godot.loop) {
    case 'off':
      return `Godot imports it (${godot.importer}) to play once, without looping${tail}.`
    case 'file':
      return fileLoop === undefined
        ? `Godot imports it (${godot.importer}) to follow the file's own loop points, and the file stores none, so it plays once${tail}.`
        : `Godot imports it (${godot.importer}) to loop ${fileLoopPlay(fileLoop)} between the points the file stores${tail}.`
    case 'forward':
    case 'ping-pong':
    case 'backward': {
      // WAV imports place the loop in sample frames, Ogg and MP3 imports in seconds.
      const at = (value: number): string => lengthText(godot.importer === 'wav' ? value / sampleRate : value)
      const range = [
        godot.loopStart === undefined ? undefined : `from ${at(godot.loopStart)}`,
        godot.loopEnd === undefined ? undefined : `to ${at(godot.loopEnd)}`,
      ].filter(part => part !== undefined)
      const how = godot.loop === 'forward' ? 'loop' : `loop ${godot.loop}`
      return `Godot imports it (${godot.importer}) to ${how}${range.length > 0 ? ` ${range.join(' ')}` : ''}${tail}.`
    }
  }
}

/** How the text names a loop by what places it. */
const LOOP_NAMES: Readonly<Record<Exclude<LoopSource, 'whole'>, string>> = {
  import: 'the loop Godot imports',
  file: 'the loop the file stores',
}

/**
 * Why the window has no seam for a loop that jumps: the loop lies outside the sound, or holds fewer than two frames.
 * @param m - the measurements, with the length of the whole sound.
 * @param loop - the loop that plays.
 * @returns the line.
 */
function unmeasuredSeam(m: AudioMeasurements, loop: Extract<PlayedLoop, { kind: 'jump' }>): string {
  if (loop.from === 'whole') return 'Loop seam: not measured, since the sound is shorter than two samples.'
  const name = LOOP_NAMES[loop.from]
  const { start } = loop.stretch
  const end = loop.stretch.end ?? m.seconds
  if (start >= end) return `Loop seam: not measured, since ${name} starts at ${lengthText(start)}, not before its end at ${lengthText(end)}.`
  // Half a frame allows for the rounding of a loop that ends where the sound does.
  if (end > m.seconds + 0.5 / m.sampleRate) {
    return `Loop seam: not measured, since ${name} ends at ${lengthText(end)}, past the end of the sound at ${lengthText(m.seconds)}.`
  }
  return `Loop seam: not measured, since ${name}, from ${lengthText(start)} to ${lengthText(end)}, holds fewer than two samples.`
}

/**
 * The lines on the seam of the loop that plays: where its end meets its start and whether it clicks there, how the
 * level changes across it, and the warning when Godot repeats a click; or why the seam has no figures.
 * @param m - the measurements, whose seam the window measured at the loop the request named.
 * @param loop - the loop that plays.
 * @param music - whether the sound is music, which repeats in a game whatever its import says.
 * @returns the lines.
 */
function seamLines(m: AudioMeasurements, loop: PlayedLoop, music: boolean): string[] {
  if (loop.kind === 'ping-pong') return ['Loop seam: none, since Godot plays the loop forward and then backward, turning at its ends without a jump.']
  if (loop.kind === 'unplaced') return [`Loop seam: not measured, since the file's header names no sample rate to place ${LOOP_NAMES[loop.from]}.`]
  const seam = m.seam
  if (seam === undefined) return [unmeasuredSeam(m, loop)]
  const whole = loop.from === 'whole'
  const clicks = seamClicks(seam)
  const where = whole ? 'the end meets the start' : `the loop's end at ${lengthText(seam.end)} meets its start at ${lengthText(seam.start)}`
  const lines = [clicks
    ? `Loop seam: ${where} with a step of ${seam.jump.toFixed(3)} of full scale, ${seam.step === 0 ? 'where the sound is otherwise constant' : `${(seam.jump / seam.step).toFixed(0)} times the usual step between samples there`}, so it clicks at every repeat.`
    : `Loop seam: ${where} without a click.`]
  // A one-shot sound fades out by design; a level change matters only where the sound repeats.
  if ((loop.loops || music) && seam.levelChange !== undefined && Math.abs(seam.levelChange) >= 6) {
    const [last, first] = whole ? ['The last 50 ms are', 'the first 50 ms'] : ['The loop\'s last 50 ms are', 'its first 50 ms']
    lines.push(`${last} ${Math.abs(seam.levelChange).toFixed(1)} dB ${seam.levelChange < 0 ? 'quieter' : 'louder'} than ${first}, so a repeat ${seam.levelChange < 0 ? 'jumps up' : 'drops'} in level.`)
  }
  if (loop.loops && clicks) lines.push('Warning: Godot loops this sound, so the click plays in the game; cross-fade the ends or cut at zero crossings.')
  return lines
}

function stereoLine(measurements: AudioMeasurements): string | undefined {
  const stereo = measurements.stereo
  if (stereo === undefined) return undefined
  if (stereo.identical) return 'Stereo: both channels hold the same samples, a mono sound stored twice; save it as mono to halve its size.'
  const parts: string[] = []
  if (stereo.correlation !== undefined) parts.push(`correlation ${stereo.correlation.toFixed(2)}`)
  if (stereo.balance !== undefined) parts.push(Math.abs(stereo.balance) < 0.5 ? 'balanced' : `${Math.abs(stereo.balance).toFixed(1)} dB louder on the ${stereo.balance > 0 ? 'left' : 'right'}`)
  const warning = stereo.correlation !== undefined && stereo.correlation < -0.3
    ? ' Warning: the channels are largely out of phase, so the sound cancels itself when mixed to mono.'
    : ''
  return parts.length === 0 ? undefined : `Stereo: ${parts.join(', ')}.${warning}`
}

/**
 * The text of an `audio_review` result, before its image.
 * @param facts - the call's value.
 * @returns the report.
 */
export function describeReview(facts: ReviewFacts): string {
  const { measurements: m } = facts
  const lines = [`${facts.path}: ${kindPhrase(facts.kind, facts.kindFrom)}; ${formatPhrase(facts.probe?.format ?? 'audio', facts.probe, facts.bytes)}.`]
  lines.push(godotLine(facts.godot, m.sampleRate, facts.probe?.loop))
  const whole = m.start === 0 && Math.abs(m.end - m.seconds) < 0.001
  lines.push(whole
    ? `Measured the whole sound: ${lengthText(m.seconds)} at ${rate(m.sampleRate)}, ${channelText(m.channels)}.`
    : `Measured ${lengthText(m.start)} to ${lengthText(m.end)} of ${lengthText(m.seconds)} at ${rate(m.sampleRate)}, ${channelText(m.channels)}.`)
  const perChannel = m.channelLevels.length > 1
    ? ` (${m.channelLevels.map((level, index) => `${m.channelLevels.length === 2 ? (index === 0 ? 'left' : 'right') : `channel ${String(index + 1)}`} ${dbfs(level.peak)} peak`).join(', ')})`
    : ''
  const window = m.end - m.start
  const loudness = m.loudness === undefined
    ? window < 0.4 ? 'loudness not measured (shorter than 0.4 s)' : 'loudness not measured (no sound above the gate)'
    : `loudness ${m.loudness.toFixed(1)} LUFS`
  lines.push(`Levels: peak ${dbfs(m.peak)}${perChannel}, RMS ${dbfs(m.rms)}, ${loudness}.`)
  if (m.peak === 0 || m.leadingSilence >= window) {
    lines.push(m.peak === 0 ? 'Silence: the sound is completely silent.' : 'Silence: every sample is below -60 dBFS, so it is barely audible.')
  } else {
    lines.push(`Silence below -60 dBFS: ${lengthText(m.leadingSilence)} at the start, ${lengthText(m.trailingSilence)} at the end.`)
    if (facts.kind !== 'music' && m.start === 0 && m.leadingSilence >= LATE_START_SECONDS) {
      lines.push(`Warning: the sound starts ${lengthText(m.leadingSilence)} into the file, so it plays late when the game triggers it; trim the start.`)
    }
  }
  if (m.dominantFrequency !== undefined && m.spectralCentroid !== undefined) {
    lines.push(`Spectrum: strongest component ${hertz(m.dominantFrequency)}, centroid ${hertz(m.spectralCentroid)}.`)
  }
  lines.push(...seamLines(m, playedLoop(facts.godot, facts.probe), facts.kind === 'music'))
  const stereo = stereoLine(m)
  if (stereo !== undefined) lines.push(stereo)
  m.channelLevels.forEach((level, index) => {
    const channel = m.channelLevels.length === 1 ? undefined : m.channelLevels.length === 2 ? (index === 0 ? 'the left channel' : 'the right channel') : `channel ${String(index + 1)}`
    const of = channel === undefined ? '' : ` of ${channel}`
    const counted = (count: number): string => `${String(count)} sample${count === 1 ? '' : 's'}${of}`
    if (level.nonFinite > 0) {
      const one = level.nonFinite === 1
      lines.push(`Warning: ${counted(level.nonFinite)} ${one ? 'is' : 'are'} NaN or infinite, which no player can play; the figures count ${one ? 'it' : 'them'} as silence. Fix what made ${one ? 'it' : 'them'}, such as an unstable filter, and export the sound again.`)
    }
    // A peak this far beyond full scale comes from a fault that lowering the level does not fix.
    if (level.peak >= FAR_BEYOND_FULL_SCALE) {
      lines.push(`Warning: ${channel ?? 'the sound'} peaks at ${dbfs(level.peak)}, far beyond full scale, as an unstable filter or a wrong gain makes; find the cause and export the sound again.`)
    } else if (level.clipped > 0) {
      lines.push(`Warning: ${counted(level.clipped)} ${level.clipped === 1 ? 'reaches full scale and clips' : 'reach full scale and clip'}; lower the level and export it again.`)
    }
    if (Math.abs(level.dcOffset) >= 0.01) lines.push(`Warning: the samples${of} have a DC offset of ${level.dcOffset.toFixed(3)}, which thumps when the sound starts and stops; filter it out with a high-pass.`)
  })
  if (facts.probe?.loop !== undefined) {
    const { start, end, mode } = facts.probe.loop
    lines.push(`The file stores a ${mode ?? 'forward'} loop from frame ${String(start)} to frame ${String(end)}.`)
  }
  if (facts.picture !== undefined) lines.push(describeAudioImage(facts.picture))
  else if (facts.pictureOmitted === true) lines.push('Your model does not accept images, so no picture was drawn.')
  if (facts.shown) lines.push('It is open in the user\'s Audio panel, ready for them to play.')
  return lines.join('\n')
}

/**
 * Seconds as a table cell.
 * @param seconds - a length or time.
 * @returns two decimals under 10 s, one from 10 s, such as `1.03` or `120.0`.
 */
function tableSeconds(seconds: number): string {
  return seconds < 10 ? seconds.toFixed(2) : seconds.toFixed(1)
}

/**
 * A linear amplitude as a table cell.
 * @param amplitude - linear amplitude, where 1 is full scale.
 * @returns dBFS with one decimal, or `-inf` for silence.
 */
function tableDecibels(amplitude: number): string {
  return amplitude > 0 ? (20 * Math.log10(amplitude)).toFixed(1) : '-inf'
}

/**
 * The hits cell of a row.
 * @param row - the row.
 * @returns `steady`, the count past four hits, `no hits`, or the hits' times; `-` without hits, as for music.
 */
function hitsCell(row: TableRow): string {
  if (row.steady === true) return 'steady'
  if (row.hits === undefined) return '-'
  if (row.hits.length > LISTED_HITS) return `${String(row.hits.length)} hits`
  return row.hits.length === 0 ? 'no hits' : row.hits.map(time => time.toFixed(2)).join(' ')
}

/**
 * One row of the table.
 * @param number - the row's number, from 1.
 * @param row - the row.
 * @returns its line.
 */
function tableRow(number: number, row: TableRow): string {
  const head = `${String(number)} ${row.path}`
  if (row.problem !== undefined || row.kind === undefined || row.seconds === undefined) return `${head}: ${row.problem ?? 'not measured.'}`
  const opening = `${head} ${row.kind}, ${tableSeconds(row.seconds)}`
  if (row.silent === true) return `${opening}, silent`
  const loudness = row.loudness === undefined ? '-' : row.loudness.toFixed(1)
  const end = row.measuredSeconds !== undefined || row.trailingSilence === undefined ? '-' : row.trailingSilence.toFixed(2)
  return `${opening}, ${loudness}, ${tableDecibels(row.peak ?? 0)}, ${(row.leadingSilence ?? 0).toFixed(2)}/${end}, ${hitsCell(row)}`
}

/**
 * The check lines of one measured row: a late start, clipping, silence a loop plays as a gap, and a measurement that
 * stopped before the end.
 * @param number - the row's number.
 * @param row - the row, measured and not silent.
 * @returns the lines.
 */
function rowChecks(number: number, row: TableRow): string[] {
  const head = `${String(number)} ${row.path}`
  const lines: string[] = []
  const lead = row.leadingSilence ?? 0
  if (row.kind !== 'music' && lead >= LATE_START_SECONDS) lines.push(`${head}: starts ${lead.toFixed(2)} s late; cut the start.`)
  const clipped = row.clipped ?? 0
  if (clipped > 0) lines.push(`${head}: ${String(clipped)} sample${clipped === 1 ? ' reaches' : 's reach'} full scale and clip; lower its level.`)
  if (row.kind === 'music') {
    const trail = row.measuredSeconds === undefined ? row.trailingSilence ?? 0 : 0
    const ends: string[] = []
    if (lead >= LOOP_GAP_SECONDS) ends.push(`${lead.toFixed(2)} s of silence at the start`)
    if (trail >= LOOP_GAP_SECONDS) ends.push(`${trail.toFixed(2)} s ${ends.length > 0 ? '' : 'of silence '}at the end`)
    if (ends.length > 0) lines.push(`${head}: ${ends.join(' and ')}, which a loop plays as a gap.`)
  }
  if (row.measuredSeconds !== undefined) lines.push(`${head}: the figures cover its first ${tableSeconds(row.measuredSeconds)} s.`)
  return lines
}

/**
 * The lines on sounds of one kind whose loudness lies more than 6 dB apart.
 * @param rows - the rows.
 * @returns a line per kind.
 */
function spreadChecks(rows: readonly TableRow[]): string[] {
  return AUDIO_CATEGORIES.flatMap((kind) => {
    const levels = rows.flatMap(row => row.kind === kind && row.silent !== true && row.loudness !== undefined ? [row.loudness] : [])
    if (levels.length < 2) return []
    const spread = Math.max(...levels) - Math.min(...levels)
    return spread > KIND_SPREAD_DB ? [`The ${String(levels.length)} ${KIND_NAMES[kind][1]} are ${spread.toFixed(1)} dB apart in loudness.`] : []
  })
}

/** What the text of a table says beside the table itself. */
export interface TableNotes {
  /** The caller's model does not accept images, so no picture was drawn. */
  readonly pictureOmitted?: boolean
}

/**
 * The text of an `audio_review` result with `paths`, before its picture: a row per sound with its kind, length,
 * loudness, peak, silence at either end, and hits, or why it was not measured; the checks that apply; and what to do
 * about the sounds the table could not hold or measure.
 * @param table - the call's table.
 * @param notes - what else the result says.
 * @returns the text.
 */
export function describeTable(table: ReviewTable, notes: TableNotes = {}): string {
  const measured = table.rows.filter(row => row.problem === undefined)
  const lines = [measured.length === 0
    ? `Measured no sounds of ${table.project}:`
    : `Measured ${String(measured.length)} sound${measured.length === 1 ? '' : 's'} of ${table.project}, as kind, length s, LUFS, peak dBFS, s of silence at the start/end, times of its hits:`]
  for (const [index, row] of table.rows.entries()) lines.push(tableRow(index + 1, row))
  const checks = [
    ...spreadChecks(table.rows),
    ...table.rows.flatMap((row, index) => row.problem === undefined && row.silent !== true ? rowChecks(index + 1, row) : []),
  ]
  if (checks.length > 0) lines.push('Check:', ...checks)
  if (table.found > table.rows.length) {
    lines.push(`The table holds the first ${String(table.rows.length)} of ${String(table.found)} sounds; pass the rest, or folders below these, in another call.`)
  }
  if (table.truncated) lines.push('A folder holds more folders or sounds than one walk lists, so some sounds are missing; pass folders below it.')
  if (table.unreadable > 0) lines.push(`${String(table.unreadable)} folder${table.unreadable === 1 ? '' : 's'} could not be read.`)
  if (table.rows.some(row => row.code === AUDIO_ERROR.window)) {
    lines.push('WASD Engine\'s window decodes the formats other than .wav: ask the user to open it, then pass those paths again.')
  }
  if (notes.pictureOmitted === true) lines.push('Your model does not accept images, so no picture was drawn.')
  else if (table.nothingDrawn === true) lines.push('No picture was drawn: it shows the waveforms of .wav files, and none was measured.')
  if (measured.length > 0) lines.push('Pass one sound as path for its spectrum, loop seam, stereo channels, and Godot import.')
  return lines.join('\n')
}
