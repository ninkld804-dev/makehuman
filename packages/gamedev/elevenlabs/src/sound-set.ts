/**
 * The sound effects of `elevenlabs_sound_effect` before and after their requests: what one call asks for, checked
 * whole and with every file held before anything is paid, and how a sound that arrives is finished. A call names a
 * set, `items` with an optional `folder` and `style`, or one sound, `prompt` and `path`. Each .wav is cut to its sound
 * unless it loops or the call passes `trim: false`, set to a loudness by gain alone with its peaks kept at or under
 * -1 dBFS, saved as 16-bit PCM at the take's rate and channels, a loop with a sampler chunk that marks the whole sound
 * as its loop, and measured for its hits and, when it loops, its seam; an .mp3 is saved as it came.
 * @module @deepseek-ai/dsh-elevenlabs/src/sound-set
 */
import { stat } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import {
  countHits, decodeWav, encodeWav16, loopSeam, seamClicks, seamFrames, trimAndLevel, WavDecodeError, waveformColumns,
  type AudioSamples, type WaveformColumns,
} from '@deepseek-ai/dsh-game-audio/audio'
import { ATTACHED_IMAGE_SCHEMA, isNetworkPath, replaceableFile } from '@deepseek-ai/dsh-game-mcp/kit'
import { ToolArgsError, type InferValue } from '@deepseek-ai/dsh-tools'
import type { ElevenLabsAudioFormat } from './types.ts'

/** Longest prompt of a sound effect, its style included. */
export const MAX_SOUND_PROMPT_CHARACTERS = 2000

/** Highest peak, in dBFS, that the gain gives a sound. */
export const PEAK_CEILING_DBFS = -1

/** Loudness range, in LUFS, that a call and the plugin's configuration may ask for. */
export const LOUDNESS_RANGE = [-40, -10] as const

/** Shortest and longest sound ElevenLabs makes, in seconds. */
const DURATION_RANGE = [0.5, 30] as const

const INTEGER = { type: 'integer', required: true } as const
const NUMBER = { type: 'number', required: true } as const
const BOOLEAN = { type: 'boolean', required: true } as const

/** What finishing did to a .wav, and what it measured in the saved sound. */
const FINISH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sampleRate: INTEGER,
    channels: INTEGER,
    seconds: { ...NUMBER, description: 'Length of the saved sound.' },
    loudness: { type: 'number', description: 'Integrated loudness of the saved sound in LUFS; absent when not measured.' },
    target: { ...NUMBER, description: 'The loudness asked for, in LUFS.' },
    peak: { ...NUMBER, description: 'Largest absolute sample of the saved sound, where 1 is full scale.' },
    gain: { ...NUMBER, description: 'The gain applied, in dB.' },
    held: { ...BOOLEAN, description: 'The peak ceiling held the gain under what the loudness asked for.' },
    trimmed: BOOLEAN,
    cutStart: { ...NUMBER, description: 'Seconds cut at the start.' },
    cutEnd: { ...NUMBER, description: 'Seconds cut at the end.' },
    silent: { ...BOOLEAN, description: 'No sample rises above -60 dBFS; the sound was saved as it came.' },
    hits: { type: 'array', required: true, items: { type: 'number' }, description: 'Seconds from the start to each hit.' },
    steady: BOOLEAN,
    seam: { type: 'string', enum: ['ok', 'clicks'], description: 'Whether a loop clicks where its end meets its start.' },
  },
} as const

/** One sound of a call: the item it came from, what became of it, and its file. */
const SOUND_ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    file: { type: 'string', required: true, description: 'The path as the call named it.' },
    path: { type: 'string', required: true, description: 'Absolute path of the file.' },
    format: { type: 'string', enum: ['mp3', 'wav'], required: true },
    loop: BOOLEAN,
    status: { type: 'string', enum: ['made', 'unsaved', 'failed', 'unanswered', 'timed_out', 'stopped', 'not_started'], required: true },
    reason: { type: 'string', description: 'Why the sound was not made or not saved.' },
    durationMs: { type: 'integer', description: 'Length of the take as WASD Engine measured it, before finishing.' },
    bytes: { type: 'integer', description: 'Size of the saved file.' },
    replaced: { type: 'boolean' },
    finish: FINISH_SCHEMA,
    notMeasured: { type: 'string', description: 'Why a saved sound was saved as it came: .mp3, or a WAV file the decoder does not read.' },
  },
} as const

/** The value of `elevenlabs_sound_effect`. */
export const SOUND_EFFECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sounds: { type: 'array', required: true, items: SOUND_ROW_SCHEMA },
    set: {
      type: 'object',
      additionalProperties: false,
      description: 'Present when the call named items.',
      properties: {
        folder: { type: 'string', description: 'The folder as the call named it.' },
        seconds: { ...NUMBER, description: 'Time the set took.' },
        waits: { type: 'object', additionalProperties: false, required: true, properties: { count: INTEGER, seconds: NUMBER } },
        usageLimit: { type: 'string', description: 'What WASD Engine said when the usage limit stopped the set.' },
      },
    },
    atOnce: { ...INTEGER, description: 'Sounds made at once.' },
    nudge: { type: 'boolean', description: 'A single sound that came within a minute of another.' },
    images: { type: 'array', required: true, items: ATTACHED_IMAGE_SCHEMA },
  },
} as const

/** The value of `elevenlabs_sound_effect`. */
export type SoundEffectValue = InferValue<typeof SOUND_EFFECT_SCHEMA>

/** One row of {@link SoundEffectValue}. */
export type SoundRow = SoundEffectValue['sounds'][number]

/** What finishing did to one .wav. */
export type FinishValue = NonNullable<SoundRow['finish']>

/** The settings that a call gives every sound and an item may give itself. */
interface SoundSettings {
  readonly duration_seconds?: number | undefined
  readonly loop?: boolean | undefined
  readonly prompt_influence?: number | undefined
  readonly loudness?: number | undefined
}

/** One item of a call's `items`, as the schema types it. */
export interface SoundItemArgs extends SoundSettings {
  readonly path: string
  readonly prompt: string
}

/** The arguments of `elevenlabs_sound_effect`, as the schema types them. */
export interface SoundEffectArgs extends SoundSettings {
  readonly items?: readonly SoundItemArgs[] | undefined
  readonly folder?: string | undefined
  readonly style?: string | undefined
  readonly prompt?: string | undefined
  readonly path?: string | undefined
  readonly trim?: boolean | undefined
  readonly replace?: boolean | undefined
}

/** One sound of a call, checked, with its file resolved. */
export interface PlannedSound {
  /** The path as the call named it. */
  readonly file: string
  /** Absolute path of the file. */
  readonly path: string
  /** The path in lowercase, as macOS and Windows compare file names, so two spellings of one file share it. */
  readonly key: string
  readonly format: ElevenLabsAudioFormat
  /** The prompt sent: the call's style, then the sound's own words. */
  readonly prompt: string
  readonly loop: boolean
  readonly durationSeconds?: number | undefined
  readonly promptInfluence?: number | undefined
  /** Loudness in LUFS that a .wav is set to. */
  readonly loudness: number
}

/** What one call makes: a set of items, or a single sound. */
export interface SoundPlan {
  readonly form: 'set' | 'single'
  /** The sounds, in item order. */
  readonly sounds: readonly PlannedSound[]
  /** The folder as the call named it. */
  readonly folder?: string | undefined
}

/** How a call's checks resolve its files and what they allow. */
export interface PlanOptions {
  /** Most sounds one call makes. */
  readonly maxItems: number
  /** Loudness in LUFS when the call names none. */
  readonly defaultLoudness: number
  /**
   * Resolve a path the call names: absolute as it is, relative inside the calling Session's working directory.
   * @param requested - the path.
   * @returns the absolute path.
   * @throws Error naming why the path cannot be used, such as a network path.
   */
  readonly resolve: (requested: string) => Promise<string>
}

/**
 * A call refused before anything was paid, for its arguments or the files they name. It is a `ToolArgsError`, so a tool
 * result keeps its code, `INVALID_ARGS`; its message is its problems, one per line.
 */
export class SoundRefusal extends ToolArgsError {
  override name = 'SoundRefusal'

  /**
   * @param problems - what is wrong, one sentence each; a set's refusal lists every problem found.
   * @param set - whether the call named a set, whose refusal ends by saying that no sound was made.
   */
  constructor(problems: readonly string[], set: boolean) {
    super([...problems])
    this.message = [...problems, ...set ? ['Nothing was made.'] : []].join('\n')
  }
}

/**
 * Check an optional number from the call.
 * @param value - the number, or undefined.
 * @param name - its parameter, as the refusal names it.
 * @param range - the least and most it may be.
 * @returns what is wrong with it, or undefined.
 */
function rangeProblem(value: number | undefined, name: string, range: readonly [number, number]): string | undefined {
  if (value === undefined) return undefined
  return Number.isFinite(value) && value >= range[0] && value <= range[1] ? undefined : `${name} must be from ${range[0]} to ${range[1]}.`
}

/**
 * The problems of a call's or an item's numeric settings.
 * @param about - how the refusal names the item, such as `items[3].`; empty for the call's own settings.
 * @param settings - the settings.
 * @returns the problems, each a sentence.
 */
function settingProblems(about: string, settings: SoundSettings): string[] {
  return [
    rangeProblem(settings.duration_seconds, `${about}duration_seconds`, DURATION_RANGE),
    rangeProblem(settings.prompt_influence, `${about}prompt_influence`, [0, 1]),
    rangeProblem(settings.loudness, `${about}loudness`, LOUDNESS_RANGE),
  ].filter(problem => problem !== undefined)
}

/**
 * Put a call's style before a sound's own words.
 * @param style - the style, trimmed; empty for none.
 * @param words - the sound's words, trimmed.
 * @returns the prompt: the style and the words joined by a comma, or by a space after punctuation.
 */
export function styledPrompt(style: string, words: string): string {
  if (style === '') return words
  return `${style}${/[.,;:!?]$/u.test(style) ? ' ' : ', '}${words}`
}

/**
 * The file type of a path, from its extension.
 * @param path - the path.
 * @returns `wav` or `mp3`, or undefined for another extension.
 */
function soundFormatOf(path: string): ElevenLabsAudioFormat | undefined {
  const extension = extname(path).toLowerCase()
  return extension === '.wav' ? 'wav' : extension === '.mp3' ? 'mp3' : undefined
}

/**
 * The problems of one sound's own words, file type, and settings.
 * @param about - how the refusal names the item, such as `items[3].`; empty for a single sound.
 * @param item - the sound's words and settings.
 * @param prompt - the prompt as it would be sent.
 * @param styled - whether a style comes before the words.
 * @returns the problems, each a sentence.
 */
function soundProblems(about: string, item: SoundItemArgs, prompt: string, styled: boolean): string[] {
  const problems: string[] = []
  if (item.prompt.trim() === '') problems.push(about === '' ? 'prompt must not be empty.' : `${about.slice(0, -1)} has no prompt.`)
  else if (prompt.length > MAX_SOUND_PROMPT_CHARACTERS) {
    problems.push(`${about}prompt must be at most ${MAX_SOUND_PROMPT_CHARACTERS} characters${styled ? ' with style' : ''}; it has ${prompt.length}.`)
  }
  if (soundFormatOf(item.path) === undefined) problems.push(`${about}path must end in .wav or .mp3; it names the file type.`)
  return [...problems, ...settingProblems(about, item)]
}

/**
 * One sound as checked, with the call's settings as its defaults.
 * @param item - the sound's own words and settings.
 * @param path - absolute path of the file.
 * @param prompt - the prompt as sent.
 * @param args - the call's settings.
 * @param options - the default loudness.
 * @returns the planned sound.
 */
function plannedSound(item: SoundItemArgs, path: string, prompt: string, args: SoundEffectArgs, options: PlanOptions): PlannedSound {
  return {
    file: item.path,
    path,
    key: path.toLowerCase(),
    // The checks refused every other extension.
    format: soundFormatOf(item.path) ?? 'wav',
    prompt,
    loop: item.loop ?? args.loop ?? false,
    durationSeconds: item.duration_seconds ?? args.duration_seconds,
    promptInfluence: item.prompt_influence ?? args.prompt_influence,
    loudness: item.loudness ?? args.loudness ?? options.defaultLoudness,
  }
}

/**
 * Check what one call asks for before anything is paid: its form, every sound's prompt, file type, and settings, its
 * paths, and that no two items name one file. A single sound is refused at its first problem, as the other tools
 * refuse; a set is refused with every problem found.
 * @param args - the call's arguments.
 * @param options - the call's limits and path resolver.
 * @returns the planned sounds, in item order.
 * @throws {SoundRefusal} naming what is wrong; or the resolver's Error for the path of a single sound.
 */
export async function planSounds(args: SoundEffectArgs, options: PlanOptions): Promise<SoundPlan> {
  const items = args.items
  const style = args.style?.trim() ?? ''
  if (items === undefined || args.prompt !== undefined || args.path !== undefined) {
    if (items !== undefined || args.prompt === undefined || args.path === undefined) {
      throw new SoundRefusal(['Pass items for a set, or prompt and path for a single sound.'], false)
    }
    if (args.folder !== undefined) throw new SoundRefusal(['folder goes with items, not with prompt and path.'], false)
    const item: SoundItemArgs = { ...args, path: args.path, prompt: args.prompt }
    const prompt = styledPrompt(style, item.prompt.trim())
    const [problem] = soundProblems('', item, prompt, style !== '')
    if (problem !== undefined) throw new SoundRefusal([problem], false)
    return { form: 'single', sounds: [plannedSound(item, resolve(await options.resolve(item.path)), prompt, args, options)] }
  }
  if (items.length < 1 || items.length > options.maxItems) {
    throw new SoundRefusal([`items must hold 1 to ${options.maxItems} sounds; it holds ${items.length}.`], true)
  }
  const problems = settingProblems('', args)
  let folder: string | undefined
  if (args.folder !== undefined) {
    try {
      folder = resolve(await options.resolve(args.folder))
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  const sounds: PlannedSound[] = []
  const firstOf = new Map<string, number>()
  for (const [index, item] of items.entries()) {
    const about = `items[${index}].`
    const prompt = styledPrompt(style, item.prompt.trim())
    const own = soundProblems(about, item, prompt, style !== '')
    let path: string | undefined
    if (folder !== undefined && !isNetworkPath(item.path)) {
      path = resolve(folder, item.path)
    } else if (args.folder === undefined || isNetworkPath(item.path)) {
      // Without a folder, or for a path that a folder cannot hold; an unusable folder is refused once above.
      try {
        path = resolve(await options.resolve(item.path))
      } catch (error) {
        own.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (path !== undefined) {
      const key = path.toLowerCase()
      const first = firstOf.get(key)
      if (first === undefined) firstOf.set(key, index)
      else own.push(`items[${first}] and items[${index}] name the same file.`)
    }
    problems.push(...own)
    if (own.length === 0 && path !== undefined) sounds.push(plannedSound(item, path, prompt, args, options))
  }
  if (problems.length > 0) throw new SoundRefusal(problems, true)
  return { form: 'set', sounds, folder: args.folder }
}

/**
 * The nearest folder of a file's path that exists, when it is a file, under which nothing can be written.
 * @param path - absolute path of the file.
 * @param folders - whether each folder that earlier checks of the call found is a folder.
 * @returns that file's path, or undefined when the nearest existing folder is a folder.
 */
async function blockingFile(path: string, folders: Map<string, boolean>): Promise<string | undefined> {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    let isFolder = folders.get(folder)
    if (isFolder === undefined) {
      const found = await stat(folder).catch((error: unknown) => {
        // A path that does not exist, or that runs through a file, which a folder nearer the root names.
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
        throw error
      })
      isFolder = found?.isDirectory()
      if (isFolder !== undefined) folders.set(folder, isFolder)
    }
    if (isFolder !== undefined) return isFolder ? undefined : folder
    if (dirname(folder) === folder) return undefined
  }
}

/** The files a call holds until it ends. */
export interface HeldFiles {
  /** Whether each sound's file exists and is overwritten, in plan order. */
  readonly replaced: readonly boolean[]
  /** Let other calls make the files again. */
  release(): void
}

/**
 * Hold every file of a call before anything is paid, so that no other call makes it at the same time, after checking
 * that the call may write it: not a folder, not an existing file without `replace`, and not under a file.
 * @param plan - the call's sounds.
 * @param making - the files that calls are making now, by their keys; the call's keys join it until the release.
 * @param replace - whether existing files are overwritten.
 * @returns the held files.
 * @throws {SoundRefusal} naming every file the call may not write, with nothing held; a single sound's names the first,
 * worded as the other tools word it.
 */
export async function holdFiles(plan: SoundPlan, making: Set<string>, replace: boolean): Promise<HeldFiles> {
  const set = plan.form === 'set'
  const busy = plan.sounds.filter(sound => making.has(sound.key))
  if (busy.length > 0) throw new SoundRefusal(busy.map(sound => `Another call is making ${sound.file} now; wait for it, or choose another path.`), set)
  for (const sound of plan.sounds) making.add(sound.key)
  const release = (): void => {
    for (const sound of plan.sounds) making.delete(sound.key)
  }
  try {
    const problems = new Set<string>()
    const existing: string[] = []
    const replaced: boolean[] = []
    const folders = new Map<string, boolean>()
    for (const sound of plan.sounds) {
      const file = await blockingFile(sound.path, folders)
      let exists = false
      if (file !== undefined) {
        problems.add(`${file} is a file, so nothing can be saved in it.`)
      } else {
        try {
          // A set lists every existing file at once, so here it only asks whether the file exists.
          exists = await replaceableFile(sound.path, sound.file, set || replace)
        } catch (error) {
          problems.add(error instanceof Error ? error.message : String(error))
        }
      }
      if (exists && !replace) existing.push(sound.file)
      replaced.push(exists)
    }
    if (existing.length > 0) {
      problems.add(`${existing.length} ${existing.length === 1 ? 'file exists' : 'files exist'}: ${existing.join(', ')}. `
        + `Pass replace: true or ${existing.length === 1 ? 'another path' : 'other paths'}.`)
    }
    if (problems.size > 0) throw new SoundRefusal(set ? [...problems] : [...problems].slice(0, 1), set)
    return { replaced, release }
  } catch (error) {
    release()
    throw error
  }
}

/**
 * The request body of one sound.
 * @param sound - the sound.
 * @returns the route's fields.
 */
export function soundBody(sound: PlannedSound): Readonly<Record<string, unknown>> {
  return {
    prompt: sound.prompt,
    loop: sound.loop,
    ...sound.durationSeconds === undefined ? {} : { duration_seconds: sound.durationSeconds },
    ...sound.promptInfluence === undefined ? {} : { prompt_influence: sound.promptInfluence },
    format: sound.format,
  }
}

/** A sound as it is saved: its bytes, what finishing did, and its waveform for the set's picture. */
export interface FinishedSound {
  /** The bytes to save. */
  readonly data: Uint8Array
  readonly finish?: FinishValue
  /** Why the sound was saved as it came, unmeasured. */
  readonly notMeasured?: string
  /** The panel of the saved sound in the set's picture. */
  readonly columns?: WaveformColumns
}

/**
 * Frames of interleaved samples between two frames.
 * @param audio - the samples.
 * @param range - the first frame and the frame after the last.
 * @returns the frames, as samples of their own.
 */
function framesOf(audio: AudioSamples, range: readonly [number, number]): AudioSamples {
  const [first, end] = range
  return { ...audio, frames: end - first, samples: audio.samples.subarray(first * audio.channels, end * audio.channels) }
}

/**
 * Whether a loop clicks where its end meets its start.
 * @param audio - the finished loop.
 * @returns `ok` or `clicks`, or undefined for a loop too short to measure.
 */
function seamOf(audio: AudioSamples): 'ok' | 'clicks' | undefined {
  const frames = seamFrames(0, audio.frames, audio.sampleRate)
  const seam = frames === undefined ? undefined : loopSeam(framesOf(audio, frames.tail), framesOf(audio, frames.head))
  if (seam === undefined) return undefined
  return seamClicks(seam) ? 'clicks' : 'ok'
}

/**
 * Finish a sound that arrived: a .wav is decoded, cut unless it loops or `trim` is false, set to its loudness by gain
 * held under the peak ceiling, encoded as 16-bit PCM, a loop with a sampler chunk that marks the whole sound as its
 * loop, which Godot's import follows by default, and measured; a silent .wav, a WAV file the decoder does not read,
 * and an .mp3 are saved as they came.
 * @param sound - the planned sound.
 * @param data - the file as WASD Engine returned it.
 * @param trim - whether to cut the silence at the ends.
 * @returns the bytes to save and what was done.
 */
export function finishSound(sound: PlannedSound, data: Uint8Array, trim: boolean): FinishedSound {
  if (sound.format === 'mp3') return { data, notMeasured: '.mp3' }
  let audio: AudioSamples
  try {
    audio = decodeWav(data)
  } catch (error) {
    if (error instanceof WavDecodeError) return { data, notMeasured: error.message }
    throw error
  }
  const leveled = trimAndLevel(audio, { loudness: sound.loudness, ceiling: PEAK_CEILING_DBFS, trim, loop: sound.loop })
  const hits = leveled.silent ? { times: [], steady: false } : countHits(leveled.audio)
  const seam = sound.loop && !leveled.silent ? seamOf(leveled.audio) : undefined
  const finish: FinishValue = {
    sampleRate: audio.sampleRate,
    channels: audio.channels,
    seconds: leveled.audio.frames / audio.sampleRate,
    ...leveled.loudness === undefined ? {} : { loudness: leveled.loudness },
    target: sound.loudness,
    peak: leveled.peak,
    gain: leveled.gain,
    held: leveled.held,
    trimmed: leveled.trimmed,
    cutStart: leveled.cutStart,
    cutEnd: leveled.cutEnd,
    silent: leveled.silent,
    hits: [...hits.times],
    steady: hits.steady,
    ...seam === undefined ? {} : { seam },
  }
  return { data: leveled.silent ? data : encodeWav16(leveled.audio, { loop: sound.loop }), finish, columns: waveformColumns(leveled.audio) }
}
