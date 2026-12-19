/**
 * `audio_review` with `paths`: many sounds measured in one table. Each named sound, the sounds of each named folder in
 * the order of the project walk, and each named path that holds no sound become rows, at most `maxReviewSounds`. The
 * Host measures a `.wav` file itself, four small files and one large file at a time: it reads the chunks before the
 * samples and then only the samples it measures, those of the first `maxReviewSeconds` and at most `maxPreviewBytes`
 * once decoded, and decodes and measures them in steps that let it handle its other events every 10 ms. Other formats,
 * WAV encodings the Host does not decode, and files that are not RIFF WAVE files despite their names go to a WASD
 * Engine window one at a time, as the sound of the one-sound form does; a damaged `.wav` file, which no window decodes
 * either, gets its row at once. A sound that fails keeps its row with the reason, and once no window answers, the
 * window's remaining sounds are not asked. The picture draws the waveform of each sound the Host measured in the panel
 * of its row's number, with a tick at each hit of a sound effect.
 * @module @deepseek-ai/dsh-game-audio/src/table
 */
import { open, type FileHandle } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { drawLabel, statOf } from '@deepseek-ai/dsh-game-mcp/kit'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { AUDIO_ERROR } from './audio/errors.ts'
import { audioCategoryOf, audioFormatOf } from './audio/formats.ts'
import { countHitsSteps } from './audio/hits.ts'
import { analyzeAudioSteps, paddedLoudnessSteps, SILENCE_THRESHOLD, type MeasureSteps } from './audio/measure.ts'
import { decodeWavSteps, findWavData, WavDecodeError, type WavData } from './audio/wav.ts'
import { drawWaveformSheet, waveformColumnsSteps, type WaveformSound } from './audio/waveforms.ts'
import { bytesText, type ReviewTable, type TableRow } from './describe.ts'
import { mapLimited } from './files.ts'
import { encodePng } from './png.ts'
import { scanSounds, type SoundScanLimits } from './scan.ts'
import { measureInWindow, NO_WINDOW_MESSAGE, type NamedSound, type WindowMeasurer } from './window.ts'

/** Small sounds the Host reads and measures at once for one call. */
const HOST_CONCURRENCY = 4

/** Files larger than this are read and measured one at a time, so a call holds one large sound in memory at once. */
const LARGE_FILE_BYTES = 16 * 1024 * 1024

/** Milliseconds a measurement on the Host runs before it lets the Host handle its other events. */
const SLICE_MS = 10

/** Bytes first read from a `.wav` file: the chunks before its samples lie within them in all but unusual files. */
const WAV_HEAD_BYTES = 64 * 1024

/** Name of the picture's image. */
const PICTURE_NAME = 'waveforms.png'

/** The row of a sound that no window was open to decode. */
const NO_WINDOW_ROW = 'not measured: no WASD Engine window is open to decode it.'

/** The row of a sound that the window was not asked about after an earlier sound's request went unanswered. */
const UNASKED_ROW = 'not measured: no WASD Engine window answered.'

/** What the table needs from the plugin. */
export interface TableHost extends WindowMeasurer {
  /** Caps of the walk of one named folder. */
  readonly scanLimits: SoundScanLimits
  /** Longest stretch of a sound measured from its start, in seconds. */
  readonly maxReviewSeconds: number
  /** Largest file read to measure it, and most bytes of one file's samples the Host decodes. */
  readonly maxPreviewBytes: number
  /** Most rows one table holds. */
  readonly maxReviewSounds: number
}

/** How the table hands its picture to the caller. */
export interface TablePictures {
  /**
   * Whether the caller of a call sees images.
   * @param exec - the call's execution.
   * @returns true when the caller's model accepts images.
   */
  seesImages(exec: ToolRunContext): Promise<boolean>
  /**
   * Give a call's picture to its caller.
   * @param exec - the call's execution.
   * @param png - the picture.
   * @param name - the image's file name.
   * @returns the stored images that the result carries, or none when they reach the caller another way.
   */
  keep(exec: ToolRunContext, png: Buffer, name: string): Promise<ImageAttachmentRef[]>
}

/** A table, its picture, and whether the picture was left out for a caller that does not see images. */
export interface TableResult {
  readonly table: ReviewTable
  readonly images: ImageAttachmentRef[]
  readonly pictureOmitted: boolean
}

/** A sound a row measures. */
interface PlannedSound extends NamedSound {
  /** File size when the call found it. */
  readonly bytes: number
  /** Whether its name ends in `.wav` or `.wave`, which the Host decodes itself. */
  readonly wav: boolean
}

/** A row before it is measured: a sound, or a path that holds none and why. */
type PlannedRow = { readonly sound: PlannedSound } | { readonly path: string; readonly problem: string }

/** The rows the paths hold. */
interface PlannedTable {
  readonly rows: PlannedRow[]
  readonly found: number
  readonly truncated: boolean
  readonly unreadable: number
}

/** A row's figures and its picture panel. */
interface MeasuredRow {
  readonly row: TableRow
  readonly panel: WaveformSound
}

/** The start of a `.wav` file as the Host measures it. */
interface WavStart {
  /** Where the file's samples lie, and how many frames it holds in all. */
  readonly data: WavData
  /** The bytes of the frames to measure, from the first sample on. */
  readonly bytes: Uint8Array
  /** Frames to measure: those of the first `maxReviewSeconds`, at most `maxPreviewBytes` once decoded. */
  readonly frames: number
}

/**
 * The row of a path that holds no sound, or of a sound that was not measured.
 * @param path - the row's path.
 * @param problem - why, the rest of the row.
 * @param code - the failure's error code, when one failed.
 * @returns the row with an empty panel.
 */
function problemRow(path: string, problem: string, code?: string): MeasuredRow {
  return { row: { path, problem, ...code === undefined ? {} : { code } }, panel: {} }
}

/**
 * Find the rows of the named paths, in order, each path once.
 * @param targets - the named paths, inside the project folder.
 * @param host - the caps.
 * @param signal - the call's cancellation.
 * @returns the first `maxReviewSounds` rows and how many the paths hold.
 */
async function planRows(targets: readonly NamedSound[], host: TableHost, signal: AbortSignal): Promise<PlannedTable> {
  const rows: PlannedRow[] = []
  const seen = new Set<string>()
  let found = 0
  let truncated = false
  let unreadable = 0
  const add = (row: PlannedRow): void => {
    const path = 'sound' in row ? row.sound.path : row.path
    if (seen.has(path)) return
    seen.add(path)
    found += 1
    if (rows.length < host.maxReviewSounds) rows.push(row)
  }
  for (const target of targets) {
    signal.throwIfAborted()
    const shown = target.path === '' ? '.' : target.path
    const info = await statOf(target.absolute)
    if (info === undefined) {
      add({ path: shown, problem: 'no file or folder at this path.' })
    } else if (info.isDirectory()) {
      let scan
      try {
        scan = await scanSounds(target.absolute, host.scanLimits, signal)
      } catch {
        // EACCES or EIO: the folder itself could not be listed; an ended call rejects with its own reason.
        signal.throwIfAborted()
        add({ path: shown, problem: 'a folder that could not be read.' })
        continue
      }
      truncated ||= scan.truncated
      unreadable += scan.unreadable
      if (scan.sounds.length === 0) add({ path: shown, problem: 'a folder without sounds.' })
      for (const sound of scan.sounds) {
        const path = target.path === '' ? sound.path : `${target.path}/${sound.path}`
        add({ sound: { absolute: resolve(target.absolute, ...sound.path.split('/')), path, bytes: sound.bytes, wav: sound.format.label === 'WAV' } })
      }
    } else {
      const format = info.isFile() ? audioFormatOf(target.path) : undefined
      if (format === undefined) add({ path: shown, problem: 'not a WAV, MP3, Ogg, Opus, FLAC, or AIFF file.' })
      else add({ sound: { ...target, bytes: info.size, wav: format.label === 'WAV' } })
    }
  }
  return { rows, found, truncated, unreadable }
}

/**
 * Run a measurement's steps, letting the Host handle its other events every few milliseconds.
 * @param steps - the measurement.
 * @param signal - the call's cancellation, checked between slices.
 * @returns its result.
 */
async function inSlices<T>(steps: MeasureSteps<T>, signal: AbortSignal): Promise<T> {
  let since = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done === true) return step.value
    if (performance.now() - since >= SLICE_MS) {
      await nextTurn()
      signal.throwIfAborted()
      since = performance.now()
    }
  }
}

/**
 * Read bytes of a file from an offset.
 * @param handle - the open file.
 * @param offset - where the bytes start.
 * @param length - how many to read.
 * @returns the bytes; fewer where the file ends sooner.
 */
async function readAt(handle: FileHandle, offset: number, length: number): Promise<Uint8Array> {
  const buffer = new Uint8Array(length)
  let filled = 0
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled)
    if (bytesRead === 0) break
    filled += bytesRead
  }
  return buffer.subarray(0, filled)
}

/**
 * Read what the Host measures of a `.wav` file: the chunks before its samples, then the bytes of its first
 * `maxReviewSeconds`, as many frames as `maxPreviewBytes` holds once decoded to 32-bit float.
 * @param path - absolute path of the file.
 * @param host - the caps.
 * @returns the file's start; undefined for a file larger than `maxPreviewBytes`.
 * @throws {WavDecodeError} for a file whose samples the decoder does not find or read.
 * @throws the file system's error when the file cannot be read.
 */
async function readWavStart(path: string, host: TableHost): Promise<WavStart | undefined> {
  const handle = await open(path, 'r')
  try {
    const size = (await handle.stat()).size
    if (size > host.maxPreviewBytes) return undefined
    let head = await readAt(handle, 0, Math.min(size, WAV_HEAD_BYTES))
    let data = findWavData(head, size)
    if (data === undefined) {
      // More chunks come before the samples than the first bytes hold: the whole file, within maxPreviewBytes, does.
      head = await readAt(handle, 0, size)
      data = findWavData(head)
    }
    // With the whole file at hand the search ends at the samples or throws, so this does not happen.
    if (data === undefined) throw new WavDecodeError('no-data')
    const decodable = Math.floor(host.maxPreviewBytes / (data.encoding.channels * Float32Array.BYTES_PER_ELEMENT))
    const wanted = Math.min(data.frames, Math.round(host.maxReviewSeconds * data.encoding.sampleRate), decodable)
    const end = data.offset + wanted * data.frameBytes
    const bytes = end <= head.length ? head.subarray(data.offset, end) : await readAt(handle, data.offset, wanted * data.frameBytes)
    return { data, bytes, frames: Math.floor(bytes.length / data.frameBytes) }
  } finally {
    await handle.close()
  }
}

/**
 * Measure the start of a `.wav` file on the Host, in steps that let the Host handle its other events.
 * @param sound - the sound.
 * @param start - the file's start as {@link readWavStart} read it.
 * @param drawing - whether the picture draws its waveform.
 * @param signal - the call's cancellation, checked between slices.
 * @returns the row.
 */
async function measureWavStart(sound: PlannedSound, start: WavStart, drawing: boolean, signal: AbortSignal): Promise<MeasuredRow> {
  const { data, frames } = start
  const rate = data.encoding.sampleRate
  const audio = await inSlices(decodeWavSteps(start.bytes, data.encoding, frames), signal)
  const analysis = await inSlices(analyzeAudioSteps(audio), signal)
  const seconds = data.frames / rate
  const kind = audioCategoryOf(sound.path, seconds).category
  const silent = analysis.peak <= SILENCE_THRESHOLD
  const hits = kind === 'effect' && !silent ? await inSlices(countHitsSteps(audio), signal) : undefined
  // A sound shorter than one 400 ms block is read over the block that holds it; a silent one has no loudness.
  const loudness = analysis.loudness ?? (silent ? undefined : await inSlices(paddedLoudnessSteps(audio), signal))
  const columns = drawing ? await inSlices(waveformColumnsSteps(audio), signal) : undefined
  return {
    row: {
      path: sound.path,
      kind,
      seconds,
      ...frames < data.frames ? { measuredSeconds: frames / rate } : {},
      ...loudness === undefined ? {} : { loudness },
      peak: analysis.peak,
      leadingSilence: analysis.leadingSilence,
      trailingSilence: analysis.trailingSilence,
      clipped: analysis.channels.reduce((total, channel) => total + channel.clipped, 0),
      ...silent ? { silent: true } : {},
      ...hits === undefined ? {} : hits.steady ? { steady: true } : { hits: hits.times },
    },
    panel: columns === undefined ? {} : { columns, hits: hits === undefined || hits.steady ? [] : hits.times },
  }
}

/**
 * Measure a `.wav` file on the Host. A sound whose figures cannot be measured keeps its row with the reason, so one
 * file never costs the table its other rows.
 * @param sound - the sound.
 * @param host - the caps.
 * @param drawing - whether the picture draws its waveform.
 * @param signal - the call's cancellation.
 * @returns the row; undefined for a WAV encoding the Host does not decode and for a file that is not a RIFF WAVE file
 * despite its name, which a window's browser may decode.
 * @throws the signal's reason once the call ends.
 */
async function measureOnHost(
  sound: PlannedSound, host: TableHost, drawing: boolean, signal: AbortSignal,
): Promise<MeasuredRow | undefined> {
  const tooLarge = problemRow(sound.path, `not measured: larger than the ${bytesText(host.maxPreviewBytes)} one review reads.`, AUDIO_ERROR.tooLarge)
  if (sound.bytes > host.maxPreviewBytes) return tooLarge
  const undecoded = (error: unknown): MeasuredRow => problemRow(
    sound.path, `not measured: it could not be decoded (${error instanceof Error ? error.message : String(error)}).`, AUDIO_ERROR.unreadable,
  )
  let start: WavStart | undefined
  try {
    start = await readWavStart(sound.absolute, host)
  } catch (error) {
    if (!(error instanceof WavDecodeError)) {
      // ENOENT, EACCES, or EIO: the file went away, was locked, or failed to read after the call found it.
      return problemRow(sound.path, 'not measured: the file could not be read.', AUDIO_ERROR.missing)
    }
    // ADPCM, A-law, and μ-law files, and an MP3 or Ogg file named .wav, go to the window, whose browser may decode them;
    // a file without a usable format chunk or without data decodes nowhere.
    return error.reason === 'encoding' || error.reason === 'not-wave' ? undefined : undecoded(error)
  }
  signal.throwIfAborted()
  if (start === undefined) return tooLarge
  try {
    return await measureWavStart(sound, start, drawing, signal)
  } catch (error) {
    signal.throwIfAborted()
    // A measurement that fails, such as an allocation too large for this computer, costs its own row only.
    return undecoded(error)
  }
}

/**
 * Have a window measure a sound from its start.
 * @param sound - the sound.
 * @param host - the caps and the request to the windows.
 * @param agent - the calling Agent.
 * @param signal - the call's cancellation.
 * @returns the row.
 * @throws {HarnessError} the window's failure.
 */
async function measureInWindowRow(sound: PlannedSound, host: TableHost, agent: Agent, signal: AbortSignal): Promise<MeasuredRow> {
  const request = { start: 0, maxSeconds: host.maxReviewSeconds, picture: false, maxBytes: host.maxPreviewBytes }
  const m = (await measureInWindow(host, agent, sound, request, signal)).measurements
  const silent = m.peak === 0 || m.leadingSilence >= m.end - m.start
  return {
    row: {
      path: sound.path,
      kind: audioCategoryOf(sound.path, m.seconds).category,
      seconds: m.seconds,
      // Half a frame allows for the rounding of a window that ends where the sound does.
      ...m.seconds - m.end > 0.5 / m.sampleRate ? { measuredSeconds: m.end } : {},
      ...m.loudness === undefined ? {} : { loudness: m.loudness },
      peak: m.peak,
      leadingSilence: m.leadingSilence,
      trailingSilence: m.trailingSilence,
      clipped: m.channelLevels.reduce((total, channel) => total + channel.clipped, 0),
      ...silent ? { silent: true } : {},
    },
    panel: {},
  }
}

/**
 * Have the windows measure their sounds, one at a time in row order, until one goes unanswered.
 * @param sounds - the sounds by row number.
 * @param host - the caps and the request to the windows.
 * @param agent - the calling Agent.
 * @param signal - the call's cancellation.
 * @returns each sound's row by row number.
 */
async function measureInWindows(
  sounds: ReadonlyMap<number, PlannedSound>, host: TableHost, agent: Agent, signal: AbortSignal,
): Promise<Map<number, MeasuredRow>> {
  const measured = new Map<number, MeasuredRow>()
  let unanswered: { readonly problem: string; readonly code: string } | undefined
  for (const [index, sound] of [...sounds].sort(([left], [right]) => left - right)) {
    if (unanswered !== undefined) {
      measured.set(index, problemRow(sound.path, unanswered.problem, unanswered.code))
      continue
    }
    try {
      measured.set(index, await measureInWindowRow(sound, host, agent, signal))
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof HarnessError)) throw error
      const closed = error.message === NO_WINDOW_MESSAGE
      measured.set(index, problemRow(sound.path, closed ? NO_WINDOW_ROW : error.message, error.code))
      // Each further request would wait out the time limit or fail the same way.
      if (error.code === AUDIO_ERROR.window) unanswered = { problem: closed ? NO_WINDOW_ROW : UNASKED_ROW, code: error.code }
    }
  }
  return measured
}

/**
 * Measure the sounds and folders a call names in one table, with a picture of their waveforms when asked.
 * @param host - the caps and the request to the windows.
 * @param pictures - how the picture reaches the caller.
 * @param agent - the calling Agent.
 * @param exec - the call's execution.
 * @param options - the project folder, the named paths inside it, and whether the call asked for the picture.
 * @returns the table and its picture.
 * @throws the signal's reason once the call ends, after the Host's measurements in progress have stopped.
 */
export async function reviewTable(
  host: TableHost,
  pictures: TablePictures,
  agent: Agent,
  exec: ToolRunContext,
  options: { readonly project: string; readonly targets: readonly NamedSound[]; readonly picture: boolean },
): Promise<TableResult> {
  const { signal } = exec
  const drawing = options.picture && await pictures.seesImages(exec)
  const planned = await planRows(options.targets, host, signal)
  const measured = new Map<number, MeasuredRow>()
  const inWindow = new Map<number, PlannedSound>()
  const onHost: Array<readonly [number, PlannedSound]> = []
  for (const [index, row] of planned.rows.entries()) {
    if (!('sound' in row)) measured.set(index, problemRow(row.path, row.problem))
    else if (row.sound.wav) onHost.push([index, row.sound])
    else inWindow.set(index, row.sound)
  }
  // A measurement rejects only once the call ends. The workers then start no further sound, and the table rejects once
  // each has stopped at its next check of the signal, so no measurement outlives the call.
  let failure: { readonly error: unknown } | undefined
  const measureLocal = async ([index, sound]: readonly [number, PlannedSound]): Promise<void> => {
    if (failure !== undefined || signal.aborted) return
    try {
      const row = await measureOnHost(sound, host, drawing, signal)
      if (row === undefined) inWindow.set(index, sound)
      else measured.set(index, row)
    } catch (error) {
      failure ??= { error }
    }
  }
  await Promise.all([
    mapLimited(onHost.filter(([, sound]) => sound.bytes <= LARGE_FILE_BYTES), HOST_CONCURRENCY, measureLocal),
    mapLimited(onHost.filter(([, sound]) => sound.bytes > LARGE_FILE_BYTES), 1, measureLocal),
  ])
  signal.throwIfAborted()
  if (failure !== undefined) throw failure.error
  for (const [index, row] of await measureInWindows(inWindow, host, agent, signal)) measured.set(index, row)
  const results = planned.rows.map((row, index) => measured.get(index) ?? problemRow('sound' in row ? row.sound.path : row.path, 'not measured.'))
  const drawn = drawing && results.some(result => result.panel.columns !== undefined)
  const sheet = drawn ? encodePng(drawWaveformSheet(results.map(result => result.panel), drawLabel)) : undefined
  const images = sheet === undefined ? [] : await pictures.keep(exec, sheet, PICTURE_NAME)
  return {
    table: {
      project: options.project,
      rows: results.map(result => result.row),
      found: planned.found,
      truncated: planned.truncated,
      unreadable: planned.unreadable,
      ...drawing && !drawn ? { nothingDrawn: true } : {},
    },
    images,
    pictureOmitted: options.picture && !drawing,
  }
}
