/**
 * The model-facing ElevenLabs tools: `elevenlabs_voices` finds voices for characters, `elevenlabs_speech` speaks text
 * in one, `elevenlabs_sound_effect` makes the sound effects of a set or one sound (`./sound-effect.ts`), and
 * `elevenlabs_music` composes music, each saved as files in the game project; `elevenlabs_clone_voice` clones a voice
 * from recordings for the account alone, and `elevenlabs_delete_voice` deletes such a clone. The audio comes from the
 * WASD Engine API, which makes it with ElevenLabs, or music with ACE Music on WASD Engine's own servers, and charges the
 * signed-in account's plan; a result of ACE Music's credits it, also when the call ends in an error after it saved the
 * piece, and the project's music record (`./music-record.ts`) keeps the model of each piece. One set of definitions
 * serves one {@link ElevenLabsToolSurface}: the Session's own agent, whose clones the user confirms in WASD Engine's
 * approval prompt, or agents connected through WASD Engine's MCP server, which confirm with their own user.
 * @module @deepseek-ai/dsh-elevenlabs/src/tools
 */
import { readFile } from 'node:fs/promises'
import { basename, extname, resolve } from 'node:path'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { defineTool, type InferValue, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { AudioRequestError, generateWithin, type AudioApi, type CloneSample, type VoiceQuery } from './api.ts'
import { CONSENT_STATEMENT_VERSION } from './consent.ts'
import { argumentError, checkedFiles } from './errors.ts'
import type { MusicRecords } from './music-record.ts'
import { FINISH_MARGIN_MS, soundEffectDefinition } from './sound-effect.ts'
import type { ElevenLabsAudioFormat, ElevenLabsAudioKind, MusicResultMeta } from './types.ts'
import { kilobytes, namedFileSize, replaceableFile, textBlocks, writeWhole, type SetLimiter } from '@deepseek-ai/dsh-game-mcp/kit'

/** Longest text one `elevenlabs_speech` call speaks. */
export const MAX_SPEECH_CHARACTERS = 5000

/** Longest prompt of a piece of music. */
export const MAX_PROMPT_CHARACTERS = 2000

/** Voices `elevenlabs_voices` lists when the call names no limit. */
export const DEFAULT_VOICE_LIMIT = 10

/** Most voices one `elevenlabs_voices` call lists. */
export const MAX_VOICE_LIMIT = 30

/** Longest voice description a search result shows. */
const LISTED_DESCRIPTION = 160

/** ElevenLabs' voice ids: letters and digits. */
const VOICE_ID_PATTERN = /^[A-Za-z0-9]{8,64}$/u

/** Most recordings one clone takes. */
export const MAX_CLONE_SAMPLES = 5

/** Largest recording a clone takes, in bytes. */
export const MAX_CLONE_SAMPLE_BYTES = 10 * 1024 * 1024

/**
 * Largest size of all of a clone's recordings together, in bytes: the WASD Engine API reads at most 30 MiB of a clone
 * request, which also holds the form's other fields and its boundaries, so the tool refuses more before it asks the
 * user to confirm consent.
 */
export const MAX_CLONE_TOTAL_BYTES = 29 * 1024 * 1024

/** Longest name of a clone. */
export const MAX_CLONE_NAME = 60

/** The media type of each recording a clone takes, by file extension. */
const SAMPLE_TYPES: Readonly<Record<string, string>> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav' }

/** What came of asking the user to confirm consent for a clone. */
export type CloneConsent = 'confirmed' | 'declined' | 'cancelled' | 'unavailable'

/** How one set of tool definitions reaches its callers. */
export interface ElevenLabsToolSurface {
  /** How the `path` parameter of speech and music describes the file a call writes to these callers. */
  readonly pathDescription: string
  /** How `elevenlabs_sound_effect`'s `path` describes the file of a single sound to these callers. */
  readonly soundPathDescription: string
  /** How `elevenlabs_sound_effect`'s `folder` describes the folder of a set's paths to these callers. */
  readonly soundFolderDescription: string
  /** How the `path` of each of `elevenlabs_sound_effect`'s `items` describes its file to these callers. */
  readonly soundItemPathDescription: string
  /** How the `samples` parameter describes the recordings a clone reads to these callers. */
  readonly samplesDescription: string
  /** Where these callers confirm consent to a clone: in WASD Engine (`app`) or with a connected agent's user (`mcp`). */
  readonly consentChannel: 'app' | 'mcp'
  /** How the clone tool's description tells these callers that the user confirms consent. */
  readonly consentInstruction: string
  /**
   * Have the user confirm the consent statement for one clone.
   * @param exec - the call's execution.
   * @param name - the clone's name.
   * @param files - the recordings' file names.
   * @returns what came of it.
   */
  confirmClone(exec: ToolRunContext, name: string, files: readonly string[]): Promise<CloneConsent>
  /**
   * Whether the caller of a call sees images; a caller that does not gets a set's table without its picture.
   * @param exec - the call's execution.
   * @returns true when the caller's model accepts images.
   */
  seesImages(exec: ToolRunContext): Promise<boolean>
  /**
   * Give a set's picture to the caller of a call.
   * @param exec - the call's execution.
   * @param png - the picture, as a PNG file.
   * @param name - the picture's file name.
   * @returns the stored images that the result carries, or none when the picture reaches the caller another way.
   */
  keep(exec: ToolRunContext, png: Buffer, name: string): Promise<ImageAttachmentRef[]>
}

/** The model of each kind of audio, as results name it. */
const MODEL_NAME: Readonly<Record<ElevenLabsAudioKind, string>> = {
  'speech': 'Eleven v4 Turbo',
  'sound-effects': 'SFX v3',
  'music': 'Music v2.5',
}

/** The id by which the WASD Engine API names ACE Music v1 Flash, which composes music on WASD Engine's own servers. */
const ACE_MUSIC_MODEL = 'ace-music-v1-flash'

/** The name of each model that composes music, as results name it, by the id the WASD Engine API names it by. */
const MUSIC_MODEL_NAME: ReadonlyMap<string, string> = new Map([
  ['music_v2_5', MODEL_NAME.music],
  [ACE_MUSIC_MODEL, 'ACE Music v1 Flash'],
])

/** The credit that the description and each result of ACE Music's give, with ACE Music's address in full. */
const ACE_MUSIC_CREDIT = 'ACE Music, https://acemusic.ai'

/** What the tools need from the plugin. */
export interface ElevenLabsToolHost {
  /** The WASD Engine audio API. */
  readonly api: AudioApi
  /** Time limit of one voice search in milliseconds. */
  readonly searchTimeoutMs: number
  /**
   * Time limit in milliseconds of the audio of one speech call, of one clone call, and of each sound of a sound effect
   * call. A speech call ends `FINISH_MARGIN_MS` later, so its audio's own limit comes first and says that the audio may
   * have been charged.
   */
  readonly generationTimeoutMs: number
  /** Time limit in milliseconds of the music of one music call, which ends `FINISH_MARGIN_MS` later. */
  readonly musicTimeoutMs: number
  /**
   * Time limit of one sound effect call in milliseconds. No sound of the call starts later than this less
   * `generationTimeoutMs` and 30 s, so the limit cuts off no sound that was paid for.
   */
  readonly batchTimeoutMs: number
  /** Most sounds one sound effect call makes. */
  readonly maxItems: number
  /** Most sounds made at once, the number of `limiter`, which the tool's description names. */
  readonly maxConcurrent: number
  /** The places of the sounds made at once, shared by every call of both surfaces. */
  readonly limiter: SetLimiter
  /** Most times one sound is tried again after busy answers. */
  readonly busyRetries: number
  /** Most milliseconds one sound effect call waits on busy answers. */
  readonly busyWaitMs: number
  /** Loudness in LUFS that each .wav is set to when a call names none. */
  readonly defaultLoudness: number
  /**
   * The file one call writes.
   * @param requested - the path the call names: absolute, or relative to the calling Session's working directory.
   * @param exec - the call's execution.
   * @returns the absolute path.
   */
  file(requested: string, exec: ToolRunContext): Promise<string>
  /**
   * The files that calls are making now, by their absolute paths in lowercase, shared by every surface's tools, so a
   * second call for a file that one is making is refused before it pays for audio that would overwrite the first's.
   * Without it, each set of definitions keeps its own.
   */
  readonly making?: Set<string>
  /** The record of the model that composed each piece of music saved in a Godot project, shared by every surface's tools. */
  readonly music: MusicRecords
}

const STRING = { type: 'string', required: true } as const
const INTEGER = { type: 'integer', required: true } as const
const BOOLEAN = { type: 'boolean', required: true } as const
const FORMAT = { type: 'string', enum: ['mp3', 'wav'], required: true } as const

const VOICES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    query: STRING,
    source: { type: 'string', enum: ['library', 'default', 'mine'], required: true },
    filters: { type: 'array', required: true, items: { type: 'string' }, description: 'The label filters of the search, such as "male" or "british".' },
    page: INTEGER,
    hasMore: BOOLEAN,
    voices: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          voiceId: STRING, name: STRING, description: STRING, gender: STRING, age: STRING, accent: STRING, language: STRING,
          useCase: STRING, previewUrl: STRING,
        },
      },
    },
  },
} as const

/** The value of `elevenlabs_voices`. */
type VoicesValue = InferValue<typeof VOICES_SCHEMA>

const FILE_PROPERTIES = {
  path: { type: 'string', required: true, description: 'Absolute path of the file written.' },
  file: { type: 'string', required: true, description: 'The path as the call named it.' },
  format: FORMAT,
  durationMs: INTEGER,
  bytes: INTEGER,
  replaced: BOOLEAN,
} as const

/** The fields every generated file reports. */
const FILE_SCHEMA = { type: 'object', additionalProperties: false, properties: FILE_PROPERTIES } as const

const SPEECH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { ...FILE_PROPERTIES, voiceId: STRING, characters: INTEGER },
} as const

/** The fields every generated file reports. */
type FileValue = InferValue<typeof FILE_SCHEMA>

const MUSIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...FILE_PROPERTIES,
    instrumental: BOOLEAN,
    model: { type: 'string', required: true, description: 'Id of the model that composed the music, such as "music_v2_5" or "ace-music-v1-flash".' },
  },
} as const

/** The value of `elevenlabs_music`. */
type MusicValue = InferValue<typeof MUSIC_SCHEMA>

const CLONE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    voiceId: STRING,
    name: STRING,
    samples: { type: 'array', required: true, items: { type: 'string' }, description: 'The recordings, as the call named them.' },
    clonesUsed: INTEGER,
    clonesAllowed: INTEGER,
  },
} as const

const DELETED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { voiceId: STRING, name: STRING, clonesUsed: INTEGER, clonesAllowed: INTEGER },
} as const

function seconds(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)} s`
}

/**
 * Check an optional number from the model.
 * @throws ElevenLabsError with code `ELEVENLABS_ARGUMENT` when it is not within the range.
 */
function inRange(value: number | undefined, name: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isFinite(value) || value < min || value > max) throw argumentError(`${name} must be from ${min} to ${max}.`)
  return value
}

function checkedText(value: string, name: string, max: number): string {
  if (value.trim() === '') throw argumentError(`${name} must not be empty.`)
  if (value.length > max) throw argumentError(`${name} must be at most ${max} characters; it has ${value.length}. Split it into several calls.`)
  return value
}

function checkedLanguage(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const language = value.trim().toLowerCase()
  if (!/^[a-z]{2,3}$/u.test(language)) throw argumentError('language must be an ISO 639-1 code, such as "en" or "ja".')
  return language
}

/**
 * The file type of a path, from its extension.
 * @throws ElevenLabsError with code `ELEVENLABS_ARGUMENT` when the extension is not one of `allowed`.
 */
function formatOf(path: string, allowed: readonly ElevenLabsAudioFormat[]): ElevenLabsAudioFormat {
  const extension = extname(path).toLowerCase().slice(1)
  const format = allowed.find(candidate => candidate === extension)
  if (format === undefined) throw argumentError(`path must end in ${allowed.map(candidate => `.${candidate}`).join(' or ')}; it names the file type.`)
  return format
}

/**
 * Make one audio file within `limitMs` and save it: the target is checked before the paid request, so a refused path
 * costs nothing, and its refusal has code `ELEVENLABS_ARGUMENT`. Once the file is written, `saved` runs before the call
 * may end, also when the call was cancelled meanwhile, and while no other call may make the file.
 * @returns the fields every generated file reports, and the id of the model that made the file.
 */
async function generateFile(
  host: ElevenLabsToolHost,
  making: Set<string>,
  kind: ElevenLabsAudioKind,
  limitMs: number,
  file: string,
  format: ElevenLabsAudioFormat,
  replace: boolean,
  body: Readonly<Record<string, unknown>>,
  exec: ToolRunContext,
  saved?: (path: string, model: string) => Promise<void>,
): Promise<{ readonly value: FileValue; readonly model: string }> {
  const path = await checkedFiles(exec.signal, () => host.file(file, exec))
  // Lowercase, as macOS and Windows compare file names, so two spellings of one file count as one.
  const key = resolve(path).toLowerCase()
  if (making.has(key)) throw argumentError(`Another call is making ${file} now; wait for it, or choose another path.`)
  making.add(key)
  try {
    const replaced = await checkedFiles(exec.signal, () => replaceableFile(path, file, replace))
    const audio = await generateWithin(host.api, kind, { ...body, format }, exec.signal, limitMs)
    await writeWhole(path, audio.data)
    await saved?.(path, audio.model)
    return { value: { path, file, format, durationMs: audio.durationMs, bytes: audio.data.byteLength, replaced }, model: audio.model }
  } catch (error) {
    // A cancelled call ends with its cancellation, also while its audio was arriving.
    exec.signal.throwIfAborted()
    throw error
  } finally {
    making.delete(key)
  }
}

function saved(value: FileValue): string {
  return `${value.file} (${kilobytes(value.bytes)}${value.replaced ? ', replaced' : ''})`
}

function renderMusic(value: MusicValue): string {
  const model = MUSIC_MODEL_NAME.get(value.model) ?? value.model
  const lines = [`Saved ${seconds(value.durationMs)} of music (${model}${value.instrumental ? ', instrumental' : ''}) to ${saved(value)}. To repeat it in Godot, set loop=true under [params] in its .import file once Godot has imported it.`]
  if (value.model === ACE_MUSIC_MODEL) lines.push(`Credit: ${ACE_MUSIC_CREDIT}`)
  return lines.join('\n')
}

/** Text cut at a word boundary to at most `limit` characters, with an ellipsis when cut. */
function shortened(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/u, '')}…`
}

function renderVoices(value: VoicesValue): string {
  const where = { library: 'ElevenLabs Voice Library voices', default: 'ElevenLabs default voices', mine: 'Voices this account cloned' }[value.source]
  const what = [...value.query === '' ? [] : [`for ${JSON.stringify(value.query)}`], ...value.filters.length === 0 ? [] : [`(${value.filters.join(', ')})`]].join(' ')
  const lines = [`${where}${what === '' ? '' : ` ${what}`}, page ${value.page}:`]
  if (value.voices.length === 0) {
    lines.push(value.page > 0 ? 'No more voices; pass a smaller page.' : value.source === 'mine' ? 'None; elevenlabs_clone_voice clones one.' : 'No voices match; try other words or fewer filters.')
  }
  for (const voice of value.voices) {
    const labels = [voice.gender, voice.age, voice.accent, voice.language, voice.useCase].filter(label => label !== '').join(', ')
    const description = shortened(voice.description, LISTED_DESCRIPTION)
    lines.push(`- ${voice.voiceId}: ${voice.name}${labels === '' ? '' : ` (${labels})`}.${description === '' ? '' : ` ${description}`}`)
  }
  if (value.hasMore) lines.push(`More: pass page ${value.page + 1}.`)
  lines.push('Pass a voice_id to elevenlabs_speech. Give each character one voice and keep using it.')
  return lines.join('\n')
}

/**
 * Read the recordings of one clone.
 * @throws ElevenLabsError with code `ELEVENLABS_ARGUMENT` when one is missing, unreadable, too large, or not a WAV or
 * MP3 file, or when they are too large together.
 */
async function readSamples(host: ElevenLabsToolHost, requested: readonly string[], exec: ToolRunContext): Promise<CloneSample[]> {
  if (requested.length < 1 || requested.length > MAX_CLONE_SAMPLES) throw argumentError(`samples must name 1 to ${MAX_CLONE_SAMPLES} recordings.`)
  const samples: CloneSample[] = []
  for (const file of requested) {
    const type = SAMPLE_TYPES[extname(file).toLowerCase()]
    if (type === undefined) throw argumentError(`${file} must be a .wav or .mp3 recording.`)
    const path = await checkedFiles(exec.signal, () => host.file(file, exec))
    const size = await checkedFiles(exec.signal, () => namedFileSize(path, file))
    if (size > MAX_CLONE_SAMPLE_BYTES) throw argumentError(`${file} is larger than ${MAX_CLONE_SAMPLE_BYTES / (1024 * 1024)} MB; trim it or save it as MP3.`)
    samples.push({ name: basename(file), type, data: await checkedFiles(exec.signal, () => readFile(path)) })
  }
  const total = samples.reduce((sum, sample) => sum + sample.data.byteLength, 0)
  if (total > MAX_CLONE_TOTAL_BYTES) {
    throw argumentError(`The recordings take ${(total / (1024 * 1024)).toFixed(1)} MB together, more than the ${MAX_CLONE_TOTAL_BYTES / (1024 * 1024)} MB a clone takes; use fewer or shorter recordings, or save them as MP3.`)
  }
  return samples
}

/** Refuse a clone the user did not confirm. */
function consentFailure(consent: Exclude<CloneConsent, 'confirmed'>): Error {
  switch (consent) {
    case 'declined': return new Error('The user did not confirm consent to clone this voice, so nothing was cloned. Ask before trying again.')
    case 'cancelled': return new Error('The consent question was cancelled, so nothing was cloned.')
    case 'unavailable': return new Error('WASD Engine cannot ask the user to confirm consent here, so nothing was cloned.')
    default: return assertNever(consent)
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected value ${JSON.stringify(value)}`)
}

/**
 * Build the ElevenLabs tool definitions.
 * @param host - plugin operations the tools call.
 * @param surface - how these definitions reach their callers.
 * @returns the definitions, not registered.
 */
export function elevenLabsToolDefinitions(host: ElevenLabsToolHost, surface: ElevenLabsToolSurface): ToolDefinition[] {
  const making = host.making ?? new Set<string>()
  // The piece each music call saved, by its execution, which the call's final content reads once.
  const savedMusic = new WeakMap<object, MusicValue>()
  const pathDescription = surface.pathDescription
  const replaceParameter = { type: 'boolean', description: 'Overwrite the file when it exists. Default: false.' } as const
  return [defineTool({
    name: 'elevenlabs_voices',
    description: 'Find ElevenLabs voices for game characters, narrators, and announcers. Searches ElevenLabs\' Voice Library of thousands of voices by description, such as "gruff dwarf blacksmith", "old British wizard", or "cheerful robot", and by gender, age, accent, language, and use case; lists ElevenLabs\' default voices (source "default"); or lists the voices this account cloned (source "mine"). Lists each voice\'s id, name, labels, and description.',
    parameters: {
      query: { type: 'string', description: 'Words that describe the voice. Default: the most used voices.' },
      source: { type: 'string', enum: ['library', 'default', 'mine'], description: 'library: the Voice Library; default: ElevenLabs\' default voices; mine: the voices this account cloned. Default: library.' },
      gender: { type: 'string', enum: ['male', 'female', 'neutral'] },
      age: { type: 'string', enum: ['young', 'middle_aged', 'old'] },
      accent: { type: 'string', description: 'Accent label, such as "american", "british", or "australian".' },
      language: { type: 'string', description: 'ISO 639-1 language code, such as "en" or "ja".' },
      use_case: { type: 'string', description: 'Use case label, such as "characters_animation", "narrative_story", "conversational", or "entertainment_tv".' },
      page: { type: 'integer', description: 'Page to list, from 0. Default: 0.' },
      limit: { type: 'integer', description: `Most voices, from 1 to ${MAX_VOICE_LIMIT}. Default: ${DEFAULT_VOICE_LIMIT}.` },
    },
    output: {
      schema: VOICES_SCHEMA,
      render: (_args, value) => textBlocks(renderVoices(value)),
    },
    timeoutMs: host.searchTimeoutMs,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const page = args.page ?? 0
      if (!Number.isInteger(page) || page < 0 || page > 100) throw argumentError('page must be an integer from 0 to 100.')
      const limit = args.limit ?? DEFAULT_VOICE_LIMIT
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_VOICE_LIMIT) throw argumentError(`limit must be an integer from 1 to ${MAX_VOICE_LIMIT}.`)
      const query = args.query?.trim() ?? ''
      const accent = args.accent?.trim().toLowerCase()
      const useCase = args.use_case?.trim().toLowerCase()
      const language = checkedLanguage(args.language)
      const search: VoiceQuery = {
        source: args.source ?? 'library',
        page,
        page_size: limit,
        ...query === '' ? {} : { query },
        ...args.gender === undefined ? {} : { gender: args.gender },
        ...args.age === undefined ? {} : { age: args.age },
        ...accent === undefined || accent === '' ? {} : { accent },
        ...language === undefined ? {} : { language },
        ...useCase === undefined || useCase === '' ? {} : { use_case: useCase },
      }
      const found = await host.api.voices(search, exec.signal)
      return {
        query,
        source: found.source,
        filters: [search.gender, search.age, search.accent, search.language, search.use_case]
          .filter((filter): filter is string => filter !== undefined),
        page: found.page,
        hasMore: found.hasMore,
        voices: found.voices.map(voice => ({ ...voice })),
      }
    },
  }), defineTool({
    name: 'elevenlabs_speech',
    description: 'Speak text in an ElevenLabs voice with Eleven v4 Turbo and save it as an .mp3 or .wav file, for character dialogue, narration, and announcer lines. Find a voice_id with elevenlabs_voices, and make one file per line. Audio tags in square brackets direct the delivery, such as [whispers], [laughs], [shouting], or [sarcastic].',
    parameters: {
      text: { type: 'string', required: true, description: `What to say, at most ${MAX_SPEECH_CHARACTERS} characters.` },
      voice_id: { type: 'string', required: true, description: 'Voice id from elevenlabs_voices.' },
      path: { type: 'string', required: true, description: `${pathDescription} Ends in .mp3 or .wav.` },
      language: { type: 'string', description: 'ISO 639-1 code of the text\'s language, such as "en" or "ja". Default: detected.' },
      speed: { type: 'number', description: 'From 0.7 (slower) to 1.2 (faster). Default: the voice\'s own.' },
      stability: { type: 'number', description: 'From 0 (more expressive) to 1 (steadier). Default: the voice\'s own.' },
      similarity: { type: 'number', description: 'From 0 to 1: how closely to keep the original voice. Default: the voice\'s own.' },
      style: { type: 'number', description: 'From 0 to 1: how much to exaggerate the voice\'s style. Default: the voice\'s own.' },
      seed: { type: 'integer', description: 'From 0 to 4294967295, for similar results across calls.' },
      previous_text: { type: 'string', description: 'The line spoken before this one, so the delivery continues it.' },
      next_text: { type: 'string', description: 'The line spoken after this one, so the delivery leads into it.' },
      replace: replaceParameter,
    },
    output: {
      schema: SPEECH_SCHEMA,
      render: (_args, value) => textBlocks(`Saved ${seconds(value.durationMs)} of speech in voice ${value.voiceId} (${MODEL_NAME.speech}, ${value.characters} characters) to ${saved(value)}.`),
    },
    timeoutMs: host.generationTimeoutMs + FINISH_MARGIN_MS,
    async execute(args, exec) {
      const text = checkedText(args.text, 'text', MAX_SPEECH_CHARACTERS)
      const voiceId = args.voice_id.trim()
      if (!VOICE_ID_PATTERN.test(voiceId)) throw argumentError(`${JSON.stringify(args.voice_id)} is not an ElevenLabs voice id; ids are like "JBFqnCBsd6RMkjVDRZzb", as elevenlabs_voices lists them.`)
      if (args.seed !== undefined && (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 4_294_967_295)) throw argumentError('seed must be an integer from 0 to 4294967295.')
      const body = {
        text,
        voice_id: voiceId,
        ...optional('language', checkedLanguage(args.language)),
        ...optional('speed', inRange(args.speed, 'speed', 0.7, 1.2)),
        ...optional('stability', inRange(args.stability, 'stability', 0, 1)),
        ...optional('similarity', inRange(args.similarity, 'similarity', 0, 1)),
        ...optional('style', inRange(args.style, 'style', 0, 1)),
        ...optional('seed', args.seed),
        ...optional('previous_text', args.previous_text?.slice(0, 1000)),
        ...optional('next_text', args.next_text?.slice(0, 1000)),
      }
      const { value } = await generateFile(host, making, 'speech', host.generationTimeoutMs, args.path, formatOf(args.path, ['mp3', 'wav']), args.replace === true, body, exec)
      return { ...value, voiceId, characters: text.length }
    },
  }), soundEffectDefinition(host, surface, making), defineTool({
    name: 'elevenlabs_music',
    description: `Compose music from a description and save it as an .mp3 file: genre, mood, instruments, tempo, and structure, such as "tense orchestral boss battle, driving strings and brass, 150 BPM". Set duration_seconds, and instrumental for background music without vocals. WASD Engine's own servers compose an instrumental piece of 10 seconds or more with ACE Music v1 Flash (credit: ${ACE_MUSIC_CREDIT}) when one is free, and ElevenLabs Music v2.5 composes the rest. Do not name artists or songs; describe the sound itself.`,
    parameters: {
      prompt: { type: 'string', required: true, description: `What the music is, at most ${MAX_PROMPT_CHARACTERS} characters.` },
      path: { type: 'string', required: true, description: `${pathDescription} Ends in .mp3.` },
      duration_seconds: { type: 'number', description: 'Length from 3 to 300 seconds. Default: ElevenLabs chooses.' },
      instrumental: { type: 'boolean', description: 'Leave out vocals. Default: false.' },
      replace: replaceParameter,
    },
    output: {
      schema: MUSIC_SCHEMA,
      render: (_args, value) => textBlocks(renderMusic(value)),
      presentationMeta: (_args, value): MusicResultMeta => ({ model: value.model }),
    },
    timeoutMs: host.musicTimeoutMs + FINISH_MARGIN_MS,
    async execute(args, exec) {
      const prompt = checkedText(args.prompt, 'prompt', MAX_PROMPT_CHARACTERS)
      const instrumental = args.instrumental === true
      const body = { prompt, instrumental, ...optional('duration_seconds', inRange(args.duration_seconds, 'duration_seconds', 3, 300)) }
      const format = formatOf(args.path, ['mp3'])
      const record = (path: string, model: string): Promise<void> => host.music.record(path, model)
      const { value, model } = await generateFile(host, making, 'music', host.musicTimeoutMs, args.path, format, args.replace === true, body, exec, record)
      const music = { ...value, instrumental, model }
      savedMusic.set(exec, music)
      return music
    },
    // A call that ends in an error after it saved its piece, such as one stopped while the piece was saved, keeps the
    // saved piece's text after the error, with ACE Music's credit for a piece it composed.
    finalizeContent(exec, result) {
      const music = savedMusic.get(exec)
      savedMusic.delete(exec)
      return music === undefined || !result.isError ? undefined : [...result.content, ...textBlocks(renderMusic(music))]
    },
  }), defineTool({
    name: 'elevenlabs_clone_voice',
    description: `Clone a voice from 1 to ${MAX_CLONE_SAMPLES} .wav or .mp3 recordings of one speaker, 10 seconds to 5 minutes in all and best 1 to 2 minutes of clear speech without music or noise, as a new voice that only this WASD Engine account can use. Clone only the user's own voice or a voice whose speaker gave the user express permission: ${surface.consentInstruction}. Needs a WASD Engine Pro or Max plan, which keeps up to 3 cloned voices. Pass the new voice_id to elevenlabs_speech.`,
    parameters: {
      name: { type: 'string', required: true, description: `Name of the voice, at most ${MAX_CLONE_NAME} characters, such as "Captain Rhea".` },
      samples: { type: 'array', required: true, items: { type: 'string' }, description: `${surface.samplesDescription} Each .wav or .mp3, at most ${MAX_CLONE_SAMPLE_BYTES / (1024 * 1024)} MB, and ${MAX_CLONE_TOTAL_BYTES / (1024 * 1024)} MB in all.` },
      description: { type: 'string', description: 'What the voice sounds like, at most 500 characters.' },
      remove_background_noise: { type: 'boolean', description: 'Clean background noise from the recordings first; it can hurt clean recordings. Default: false.' },
    },
    output: {
      schema: CLONE_SCHEMA,
      render: (_args, value) => textBlocks([
        `Cloned the voice ${JSON.stringify(value.name)} as voice ${value.voiceId} from ${value.samples.length === 1 ? '1 recording' : `${value.samples.length} recordings`} (${value.samples.join(', ')}). Pass it as voice_id to elevenlabs_speech; only this account can use it.`,
        `Cloned voices in use: ${value.clonesUsed} of ${value.clonesAllowed}; elevenlabs_delete_voice frees one.`,
      ].join('\n')),
    },
    timeoutMs: host.generationTimeoutMs,
    async execute(args, exec) {
      const name = args.name.trim()
      if (name === '' || name.length > MAX_CLONE_NAME) throw argumentError(`name must be 1 to ${MAX_CLONE_NAME} characters.`)
      const description = args.description?.trim()
      if (description !== undefined && description.length > 500) throw argumentError('description must be at most 500 characters.')
      const samples = await readSamples(host, args.samples, exec)
      const consent = await surface.confirmClone(exec, name, samples.map(sample => sample.name))
      if (consent !== 'confirmed') throw consentFailure(consent)
      let clone
      try {
        clone = await host.api.cloneVoice({
          name,
          ...description === undefined || description === '' ? {} : { description },
          removeBackgroundNoise: args.remove_background_noise === true,
          consentStatement: CONSENT_STATEMENT_VERSION,
          consentChannel: surface.consentChannel,
          samples,
        }, exec.signal)
      } catch (error) {
        if (error instanceof AudioRequestError && error.status === 409) {
          throw new AudioRequestError(`${error.message} elevenlabs_voices with source "mine" lists this account's cloned voices, and elevenlabs_delete_voice deletes one.`, 409)
        }
        throw error
      }
      return {
        voiceId: clone.voiceId, name: clone.name, samples: [...args.samples],
        clonesUsed: clone.clonesUsed, clonesAllowed: clone.clonesAllowed,
      }
    },
  }), defineTool({
    name: 'elevenlabs_delete_voice',
    description: 'Delete a voice this account cloned with elevenlabs_clone_voice, which frees its place for another clone. Audio already made with it keeps playing, but no new speech can use it. elevenlabs_voices with source "mine" lists the cloned voices.',
    parameters: {
      voice_id: { type: 'string', required: true, description: 'The cloned voice\'s id.' },
    },
    output: {
      schema: DELETED_SCHEMA,
      render: (_args, value) => textBlocks(`Deleted the cloned voice ${JSON.stringify(value.name)} (${value.voiceId}). Cloned voices in use: ${value.clonesUsed} of ${value.clonesAllowed}.`),
    },
    timeoutMs: host.searchTimeoutMs,
    async execute(args, exec) {
      const voiceId = args.voice_id.trim()
      if (!VOICE_ID_PATTERN.test(voiceId)) throw argumentError(`${JSON.stringify(args.voice_id)} is not an ElevenLabs voice id.`)
      const deleted = await host.api.deleteVoice(voiceId, exec.signal)
      return { voiceId: deleted.voiceId, name: deleted.name, clonesUsed: deleted.clonesUsed, clonesAllowed: deleted.clonesAllowed }
    },
  })]
}

/** A one-field object for a defined value, else an empty one. */
function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>)
}
