/**
 * The model-facing audio tools: `audio_search` lists the game project's sound effects, dialogue, and music with what
 * their headers say, and `audio_review` measures sounds. With `path` it has a WASD Engine window decode one sound as its
 * Audio tab plays it, then reports its levels, loudness, silence, spectrum, the seam of the loop the game plays, and
 * stereo image with a picture of its waveform and spectrogram, how Godot imports it, and, when asked, opens it in the
 * user's Audio tab; with `paths` it measures many sounds and whole folders in one table (`./table.ts`). One set of
 * definitions serves one {@link AudioToolSurface}: the Session's own agent, whose picture becomes an attachment for its
 * model, or agents connected through WASD Engine's MCP server, whose picture travels as image bytes.
 * @module @deepseek-ai/dsh-game-audio/src/tools
 */
import { resolve } from 'node:path'
/* jscpd:ignore-start -- the asset tools import the same harness packages. */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, type InferValue, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
/* jscpd:ignore-end */
import { AUDIO_CATEGORIES, audioCategoryOf, audioFormatOf, type AudioCategory } from './audio/formats.ts'
import type { AudioProbe } from './audio/probe.ts'
import { describeReview, describeSearch, describeTable, type ListedFolder, type ListedSound } from './describe.ts'
import { AUDIO_ERROR } from './audio/errors.ts'
import { mapLimited, PROBE_CONCURRENCY, readGodotImport } from './files.ts'
import { playedLoop } from './loop.ts'
import { parseReviewJson, parseTableJson } from './result.ts'
import { NAME_ORDER, scanSounds, type SoundFile, type SoundScanLimits } from './scan.ts'
import { reviewTable, type TablePictures } from './table.ts'
import type { AudioMeasureRequest, AudioMeasureResult, AudioReveal } from './types.ts'
import { measureInWindow, NO_WINDOW_MESSAGE } from './window.ts'
import {
  ATTACHED_IMAGE_SCHEMA, checkedInteger as integerWithin, folderRows, pathFolder, pathName, pathWithin, statOf, windowPath,
} from '@deepseek-ai/dsh-game-mcp/kit'

/** Sounds `audio_search` lists when the call names no limit. */
export const DEFAULT_LIMIT = 50

/** Most sounds one `audio_search` call lists. */
export const MAX_LIMIT = 200

/** Most folders `audio_search` lists with their counts. */
const LISTED_FOLDERS = 40

/** What the tools need from the plugin. */
export interface AudioToolHost {
  /** Caps of the project walk. */
  readonly scanLimits: SoundScanLimits
  /** Longest window one `audio_review` call measures, in seconds. */
  readonly maxReviewSeconds: number
  /** Largest file a window reads to measure it, in bytes. */
  readonly maxPreviewBytes: number
  /** Most sounds one `audio_review` call with `paths` measures, and most paths it names. */
  readonly maxReviewSounds: number
  /**
   * The project folder of one call: the calling Session's working directory.
   * @param exec - the call's execution.
   * @returns the absolute folder.
   */
  project(exec: ToolRunContext): Promise<string>
  /**
   * What a sound's headers say, read again only when the file changed.
   * @param absolute - absolute path of the file.
   * @param file - the file as the walk found it, or its size and modification time.
   * @returns the facts, or undefined for headers the probe does not read.
   */
  probe(absolute: string, file: Pick<SoundFile, 'bytes' | 'modified'>): Promise<AudioProbe | undefined>
  /**
   * Whether a WASD Engine window is connected to decode sounds.
   * @returns false when the Host knows that none is; true when one is, or when the Host cannot tell.
   */
  windowConnected(): boolean
  /**
   * Ask a WASD Engine window that may read the Agent's Session to decode and measure a sound, once the requests of
   * earlier calls settled: the windows measure one sound at a time, and the time limit counts from the request.
   * @param agent - the calling Agent; its Session's workspace holds the sound.
   * @param request - the sound and what to measure.
   * @param signal - the call's cancellation, which also ends its wait behind earlier calls.
   * @returns the window's validated answer.
   * @throws {HarnessError} `AUDIO_NO_WINDOW` at once while no window is connected, and when no window answers in time;
   * or the window's failure.
   */
  measure(agent: Agent, request: AudioMeasureRequest, signal: AbortSignal): Promise<AudioMeasureResult>
  /**
   * The Agent whose Session shows what a calling Agent opens: the root of its subagent tree, where the user follows a
   * teammate's or subagent's work, or the Agent itself.
   * @param agent - the calling Agent.
   * @returns the Agent whose Session's Audio tab opens.
   */
  revealTarget(agent: Agent): Agent
  /**
   * Open a sound in the Session's Audio tab of the windows that may read the Session.
   * @param reveal - the Session and the sound.
   */
  reveal(reveal: AudioReveal): void
}

/** How one set of tool definitions hands the drawn pictures to its callers; a caller that sees no images gets the figures alone. */
export type AudioToolSurface = TablePictures

const STRING = { type: 'string', required: true } as const
const INTEGER = { type: 'integer', required: true } as const
const BOOLEAN = { type: 'boolean', required: true } as const
const KIND = { type: 'string', enum: [...AUDIO_CATEGORIES], required: true } as const
const KIND_FROM = { type: 'string', enum: ['name', 'length', 'default'], required: true } as const

const COUNTS = { effect: INTEGER, dialogue: INTEGER, music: INTEGER } as const

const SEARCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    project: STRING,
    query: STRING,
    kind: { type: 'string', enum: [...AUDIO_CATEGORIES] },
    folder: { type: 'string' },
    total: INTEGER,
    offset: INTEGER,
    counts: { type: 'object', additionalProperties: false, required: true, properties: COUNTS },
    sounds: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: STRING, kind: KIND, kindFrom: KIND_FROM, format: STRING, bytes: INTEGER,
          encoding: { type: 'string' }, sampleRate: { type: 'number' }, channels: { type: 'integer' },
          seconds: { type: 'number' }, estimated: { type: 'boolean' },
        },
      },
    },
    folders: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { path: STRING, ...COUNTS } } },
    truncated: BOOLEAN,
    unreadable: INTEGER,
  },
} as const

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string' },
    kind: { type: 'string', enum: [...AUDIO_CATEGORIES] },
    kindFrom: { type: 'string', enum: ['name', 'length', 'default'] },
    bytes: { type: 'integer' },
    probe: { type: 'json', description: 'What the file\'s headers say.' },
    godot: { type: 'json', description: 'How Godot imports the sound.' },
    measurements: { type: 'json', description: 'What the window measured in the one sound of a call with path.' },
    table: { type: 'json', description: 'The table of a call with paths: each sound\'s figures, or why it was not measured.' },
    picture: { type: 'json', description: 'The layout of the waveform and spectrogram picture.' },
    images: { type: 'array', required: true, items: ATTACHED_IMAGE_SCHEMA },
    pictureOmitted: { type: 'boolean', description: 'The caller\'s model does not accept images, so no picture was drawn.' },
    shown: BOOLEAN,
  },
} as const

/** Value of one `audio_search` call. */
type SearchValue = InferValue<typeof SEARCH_SCHEMA>

/** Value of one `audio_review` call. */
type ReviewValue = InferValue<typeof REVIEW_SCHEMA>

function fail(message: string, code: string): never {
  throw new HarnessError(message, code)
}

function checkedInteger(value: number | undefined, fallback: number, name: string, min: number, max: number): number {
  return integerWithin(value, fallback, name, min, max, message => fail(message, AUDIO_ERROR.argument))
}

/**
 * Place a path the call names inside the project folder.
 * @param project - absolute project folder.
 * @param path - relative to the project folder, or absolute inside it; `.` and an empty path name the folder itself.
 * @returns the absolute path and the `/`-separated workspace path, empty for the project folder.
 * @throws {HarnessError} `AUDIO_OUTSIDE_PROJECT` for a path outside the project folder.
 */
export function insideProject(project: string, path: string): { readonly absolute: string; readonly path: string } {
  const absolute = resolve(project, path.trim())
  const inside = pathWithin(project, absolute)
  if (inside === undefined) fail(`${path} is not inside the project folder ${project}.`, AUDIO_ERROR.outside)
  return { absolute, path: inside }
}

/**
 * Rank sounds for a query: names that start with it, then names that contain it, then paths that contain it, then
 * paths that hold its characters in order; the rest are left out.
 * @param sounds - the sounds.
 * @param query - lowercase search text.
 * @returns the matching sounds, best first.
 */
function rankSounds(sounds: readonly ListedSound[], query: string): ListedSound[] {
  const rank = (sound: ListedSound): number => {
    const path = sound.path.toLowerCase()
    const name = pathName(path)
    if (name.startsWith(query)) return 0
    if (name.includes(query)) return 1
    if (path.includes(query)) return 2
    let matched = 0
    for (const character of path) if (character === query[matched]) matched += 1
    return matched === query.length ? 3 : 4
  }
  return sounds
    .map(sound => ({ sound, rank: rank(sound) }))
    .filter(entry => entry.rank < 4)
    .sort((left, right) => left.rank - right.rank || NAME_ORDER.compare(left.sound.path, right.sound.path))
    .map(entry => entry.sound)
}

function emptyCounts(): Record<AudioCategory, number> {
  return { effect: 0, dialogue: 0, music: 0 }
}

function asJson(value: object): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

/**
 * The text of a stored `audio_review` value: the table of a call with paths, or the report on the one sound of a call
 * with path.
 * @param value - the value.
 * @returns the text.
 * @throws {HarnessError} `AUDIO_MEASURE` for a value with neither a table nor the fields of one sound's report.
 */
function reviewText(value: ReviewValue): string {
  const pictureOmitted = value.pictureOmitted === true ? { pictureOmitted: true } : {}
  if (value.table !== undefined) return describeTable(parseTableJson(value.table), pictureOmitted)
  const { path, kind, kindFrom, bytes, measurements } = value
  if (path === undefined || kind === undefined || kindFrom === undefined || bytes === undefined || measurements === undefined) {
    throw new HarnessError('The stored audio review holds neither a table nor the measurements of one sound.', AUDIO_ERROR.measure)
  }
  const review = parseReviewJson({ ...value, measurements })
  return describeReview({ path, kind, kindFrom, bytes, ...review, ...pictureOmitted, shown: value.shown })
}

function renderReview(value: ReviewValue): ContentBlock[] {
  return [
    { type: 'text', text: reviewText(value) },
    // The value holds the references that the attachment store returned, so their ids are stored attachment ids.
    ...value.images.map(image => ({ type: 'image' as const, attachment: { ...image, attachmentId: brandString<AttachmentId>(image.attachmentId) } })),
  ]
}

/** Arguments of `audio_review`, as the schema types them. */
interface ReviewArgs {
  readonly path?: string
  readonly paths?: readonly string[]
  readonly start?: number
  readonly end?: number
  readonly picture?: boolean
  readonly show?: boolean
}

/**
 * The measured window of one call, validated.
 * @param args - the call's arguments.
 * @returns where the window starts and ends; an end the call does not name is absent.
 */
function measuredWindow(args: ReviewArgs): { readonly start: number; readonly end?: number } {
  const start = args.start ?? 0
  if (!Number.isFinite(start) || start < 0) fail('start must be a number of seconds from 0.', AUDIO_ERROR.argument)
  if (args.end === undefined) return { start }
  if (!Number.isFinite(args.end) || args.end <= start) fail('end must be a number of seconds later than start.', AUDIO_ERROR.argument)
  return { start, end: args.end }
}

/**
 * Measure the one sound of an `audio_review` call with path: resolve and check it, have a window measure it with the
 * seam of the loop the game plays, keep its picture, and open it in the Audio tab when asked.
 * @param host - plugin operations.
 * @param surface - how the picture reaches the caller.
 * @param agent - the calling Agent.
 * @param exec - the call's execution.
 * @param args - the call's arguments, with its path.
 * @returns the call's value.
 * @throws {HarnessError} for a path outside the project, not a sound, or missing; and the window's failure.
 */
async function reviewSound(
  host: AudioToolHost, surface: AudioToolSurface, agent: Agent, exec: ToolRunContext, args: ReviewArgs & { readonly path: string },
): Promise<ReviewValue> {
  const window = measuredWindow(args)
  const project = await host.project(exec)
  const target = insideProject(project, args.path)
  const format = audioFormatOf(target.path)
  if (target.path === '' || format === undefined) {
    fail(`${args.path} is not a sound the Audio panel plays. It plays WAV, MP3, Ogg Vorbis and Opus, FLAC, and AIFF files; list them with audio_search.`, AUDIO_ERROR.format)
  }
  const info = await statOf(target.absolute)
  if (info === undefined) fail(`No file at ${target.path} in ${project}. List the project's sounds with audio_search.`, AUDIO_ERROR.missing)
  if (!info.isFile()) fail(`${target.path} is a folder, not a sound. List its sounds with audio_search and folder.`, AUDIO_ERROR.missing)
  const [probe, godot, images] = await Promise.all([
    host.probe(target.absolute, { bytes: info.size, modified: info.mtimeMs }),
    readGodotImport(target.absolute),
    args.picture === true ? surface.seesImages(exec) : Promise.resolve(false),
  ])
  const loop = playedLoop(godot, probe)
  const answer = await measureInWindow(host, agent, target, {
    ...window,
    maxSeconds: host.maxReviewSeconds,
    picture: images,
    maxBytes: host.maxPreviewBytes,
    ...loop.kind === 'jump' ? { loop: loop.stretch } : {},
  }, exec.signal)
  const name = pathName(target.path)
  const dot = name.lastIndexOf('.')
  const kept = answer.picture === undefined
    ? []
    : await surface.keep(exec, Buffer.from(answer.picture.data, 'base64'), `${dot > 0 ? name.slice(0, dot) : name}-waveform.png`)
  const { category, source } = audioCategoryOf(target.path, answer.measurements.seconds)
  const shown = args.show === true
  if (shown) {
    const watched = host.revealTarget(agent)
    host.reveal({ sessionId: watched.id, path: windowPath(watched.session.header.cwd, target.absolute) })
  }
  return {
    path: target.path,
    kind: category,
    kindFrom: source,
    bytes: info.size,
    ...probe === undefined ? {} : { probe: asJson(probe) },
    ...godot === undefined ? {} : { godot: asJson(godot) },
    measurements: asJson(answer.measurements),
    ...answer.picture === undefined ? {} : { picture: asJson(answer.picture.layout) },
    images: kept,
    ...args.picture === true && !images ? { pictureOmitted: true } : {},
    shown,
  }
}

/**
 * Build the audio tool definitions.
 * @param host - plugin operations the tools call.
 * @param surface - how the definitions hand the picture to their callers.
 * @returns the definitions, not registered: `audio_search`, then `audio_review`.
 */
export function audioToolDefinitions(host: AudioToolHost, surface: AudioToolSurface): ToolDefinition[] {
  return [defineTool({
    name: 'audio_search',
    description: 'List the game project\'s sounds: sound effects, dialogue, and music in WAV, MP3, Ogg Vorbis and Opus, FLAC, and AIFF files, with each one\'s kind, format, channels, sample rate, and length, and how many of each kind each folder holds. '
      + 'A sound\'s kind comes from a word of its file or folder names, such as sfx, voice, or music, or else from its length: music from 30 seconds. '
      + 'Without a query, lists them folder by folder; with one, the sounds whose name or path contains it, best match first. Pass a path to audio_review to measure one.',
    parameters: {
      query: { type: 'string', description: 'Text in the sound\'s name or path, such as "jump" or "music/boss". Default: every sound.' },
      kind: { type: 'string', enum: [...AUDIO_CATEGORIES], description: 'Only sound effects (effect), dialogue, or music. Default: all three.' },
      folder: { type: 'string', description: 'Only sounds in this folder or below it, relative to the project folder.' },
      limit: { type: 'integer', description: `Most sounds to list, from 1 to ${String(MAX_LIMIT)}. Default: ${String(DEFAULT_LIMIT)}.` },
      offset: { type: 'integer', description: 'Sounds to skip, to list more. Default: 0.' },
    },
    output: {
      schema: SEARCH_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: describeSearch(value) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<SearchValue> {
      const limit = checkedInteger(args.limit, DEFAULT_LIMIT, 'limit', 1, MAX_LIMIT)
      const offset = checkedInteger(args.offset, 0, 'offset', 0, Number.MAX_SAFE_INTEGER)
      const project = await host.project(exec)
      const named = args.folder?.trim().replace(/[\\/]+$/u, '') ?? ''
      const folder = named === '' || named === '.' ? '' : insideProject(project, named).path
      const scan = await scanSounds(project, host.scanLimits, exec.signal)
      const candidates = scan.sounds.filter(sound => folder === '' || sound.folder === folder || sound.folder.startsWith(`${folder}/`))
      const listed = await mapLimited(candidates, PROBE_CONCURRENCY, async (sound): Promise<ListedSound> => {
        const probe = await host.probe(resolve(project, ...sound.path.split('/')), sound)
        const { category, source } = audioCategoryOf(sound.path, probe?.seconds)
        return {
          path: sound.path, kind: category, kindFrom: source, format: probe?.format ?? sound.format.label, bytes: sound.bytes,
          ...probe?.encoding === undefined ? {} : { encoding: probe.encoding },
          ...probe?.sampleRate === undefined ? {} : { sampleRate: probe.sampleRate },
          ...probe?.channels === undefined ? {} : { channels: probe.channels },
          ...probe?.seconds === undefined ? {} : { seconds: probe.seconds },
          ...probe?.estimated === true ? { estimated: true } : {},
        }
      })
      exec.signal.throwIfAborted()
      const ofKind = args.kind === undefined ? listed : listed.filter(sound => sound.kind === args.kind)
      const query = args.query?.trim() ?? ''
      const matching = query === '' ? ofKind : rankSounds(ofKind, query.toLowerCase())
      const counts = emptyCounts()
      const byFolder = new Map<string, Record<AudioCategory, number>>()
      for (const sound of matching) {
        counts[sound.kind] += 1
        const key = pathFolder(sound.path)
        const entry = byFolder.get(key) ?? emptyCounts()
        entry[sound.kind] += 1
        byFolder.set(key, entry)
      }
      const folders: ListedFolder[] = folderRows(byFolder, NAME_ORDER, LISTED_FOLDERS)
      return {
        project,
        query,
        ...args.kind === undefined ? {} : { kind: args.kind },
        ...folder === '' ? {} : { folder },
        total: matching.length,
        offset,
        counts,
        sounds: matching.slice(offset, offset + limit),
        folders,
        truncated: scan.truncated,
        unreadable: scan.unreadable,
      }
    },
  }), defineTool({
    name: 'audio_review',
    description: 'Measure sounds of the game project, since you cannot listen to them. '
      + 'With paths, measure many sounds or whole folders in one call and get one table: each sound\'s kind, length, loudness in LUFS, peak, silence at the start and end, and hits; picture adds one picture of their waveforms. '
      + 'With path, measure one sound in depth: its length and format, peak and RMS levels, loudness, clipping, DC offset, silence at the start and end, strongest frequency and spectral centroid, whether it clicks where it repeats, at the loop points Godot plays or else where its end meets its start, how its stereo channels relate, and how Godot imports it; picture adds its waveform and spectrogram. '
      + `Pass start and end to measure part of a long track; a call measures at most ${String(host.maxReviewSeconds)} seconds of each sound, and the loop is measured wherever it lies. `
      + 'With paths, .wav files need no WASD Engine window; other formats do. Set show to open the sound in the user\'s Audio panel so they can listen to it.',
    parameters: {
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: `Sounds or folders to measure in one table, relative to the project folder, at most ${String(host.maxReviewSounds)} sounds; a folder adds the sounds in it and below it. Pass path instead for one sound in depth.`,
      },
      path: { type: 'string', description: 'The sound, relative to the project folder or absolute inside it, such as "audio/sfx/jump.wav".' },
      start: { type: 'number', description: 'Seconds into the sound where the measurement starts. Default: 0.' },
      end: { type: 'number', description: `Seconds into the sound where it ends. Default: the end of the sound, at most ${String(host.maxReviewSeconds)} seconds after start.` },
      picture: {
        type: 'boolean',
        description: 'Draw a picture: with path, the sound\'s waveform and spectrogram, for when the figures leave a question, such as where a click lies; with paths, the waveforms of the .wav files, numbered as the table\'s rows. Default: false.',
      },
      show: { type: 'boolean', description: 'Also open the sound in the user\'s Audio panel, ready for them to play. Default: false.' },
    },
    output: {
      schema: REVIEW_SCHEMA,
      render: (_args, value) => renderReview(value),
    },
    // No tool time limit: a call may wait behind others' reviews, and the window's own time limit bounds each review.
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<ReviewValue> {
      const agent = exec.agent
      if (agent === undefined) fail('audio_review needs a Session: the window decodes the sound from a Session\'s project.', AUDIO_ERROR.window)
      if (args.paths === undefined) {
        if (args.path === undefined) fail('Pass path for one sound, or paths for many sounds in one table.', AUDIO_ERROR.argument)
        return await reviewSound(host, surface, agent, exec, { ...args, path: args.path })
      }
      if (args.path !== undefined) fail('Pass path or paths, not both.', AUDIO_ERROR.argument)
      if (args.start !== undefined || args.end !== undefined || args.show === true) {
        fail('start, end, and show go with path; paths measures each sound from its start and opens none.', AUDIO_ERROR.argument)
      }
      if (args.paths.length < 1 || args.paths.length > host.maxReviewSounds) {
        fail(`paths must name 1 to ${String(host.maxReviewSounds)} sounds or folders.`, AUDIO_ERROR.argument)
      }
      const project = await host.project(exec)
      const targets = args.paths.map(path => insideProject(project, path))
      const request = { project, targets, picture: args.picture === true }
      const { table, images, pictureOmitted } = await reviewTable(host, surface, agent, exec, request)
      return { table: asJson(table), images, ...pictureOmitted ? { pictureOmitted: true } : {}, shown: false }
    },
  })]
}

export { NO_WINDOW_MESSAGE, windowPath }
