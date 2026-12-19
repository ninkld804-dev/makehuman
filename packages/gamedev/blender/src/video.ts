/**
 * `edit_video` of the Blender server: cut video clips, images, and color cards into one video with titles, captions,
 * narration, music, and sound effects in Blender's Video Sequence Editor. The tool checks the edit's fields and that
 * its files exist, fills in every default, writes the edit as JSON under `edits/` in `dataRoot`, and runs the copy of
 * `py/wasd_edit_video.py` under `dataRoot` on it through the server's script runs, in a Blender process of its own.
 * The script measures the files, lays the scenes out, renders the .mp4 file and the .srt file of its captions unless
 * the edit is a draft, and leaves `report.json` and JPEG sheets of frames in the run's `files` folder, or `error.json`
 * for an edit that does not fit together, such as narration longer than its scene. The result gives the timeline as
 * text and shows the first sheets. The script renders the video into a hidden file beside the output whose name carries
 * a random token of the call, so calls that render one output never share it, and the tool deletes the file of a run
 * that did not finish, since a stopped Blender cannot delete it.
 * @module
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { defineAppTool, formatBytes, materializePayload, type AppTool, type AppToolDependencies, type AppToolResult } from '@deepseek-ai/dsh-app-mcp'
import { absolutePath } from './paths.ts'
import type { BlenderScripts, ScriptCallReport } from './scripts.ts'

/**
 * The renderer script, beside the worker script in `py/`; `src/` and the built `lib/` sit at the same depth. A packaged
 * Desktop app keeps it inside `app.asar`, so the run uses its copy under `dataRoot`.
 */
export const EDIT_VIDEO_SCRIPT = new URL('../py/wasd_edit_video.py', import.meta.url)

/** Folder under `dataRoot` that holds the edits while their runs read them. */
export const EDITS_FOLDER = 'edits'

/** Most sheets of frames that a result shows; the result names the paths of the others. */
export const SHOWN_SHEETS = 4

/** File extensions a shot shows as video; Blender's movie strips play an animated GIF as one. */
export const VIDEO_EXTENSIONS: readonly string[] = ['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.gif']

/** File extensions a shot shows as a still image. */
export const IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp']

/** File extensions of narration, music, and sounds. */
export const AUDIO_EXTENSIONS: readonly string[] = ['.mp3', '.wav', '.ogg', '.flac', '.m4a']

const Shot = z.object({
  file: absolutePath('Video or image file.').optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/iu, 'must be a color such as #10141c').optional().describe('Solid #rrggbb color instead of a file.'),
  from: z.number().min(0).optional().describe('Video: second of the file to start at. Default: 0.'),
  to: z.number().positive().optional().describe('Video: second of the file to end at. Default: its end.'),
  seconds: z.number().min(0.2).max(600).optional().describe('Image or color: seconds shown. Default: 3.'),
  speed: z.number().min(0.25).max(4).optional().describe('Video playback speed. Default: 1.'),
  zoom: z.number().min(1).max(1.5).optional().describe('Slow push-in to this scale. Default: 1.'),
  fit: z.enum(['fit', 'fill']).optional().describe('fit (default) shows the whole picture, on a blurred copy where shapes differ; fill crops to cover.'),
})

const Scene = z.object({
  shots: z.array(Shot).min(1).max(60).describe('Shown in order, with cuts.'),
  transition: z.enum(['dissolve', 'fade', 'cut']).optional().describe('Into this scene: dissolve (default) crossfades 0.5 s, fade dips '
    + 'to black, cut. The first scene fades in unless it cuts.'),
  label: z.string().min(1).max(60).optional().describe('Heading at the top left for the first 3.5 s, such as a feature\'s name.'),
  title: z.string().min(1).max(80).optional().describe('Large centered title over the dimmed scene, as on an opening or end card.'),
  subtitle: z.string().min(1).max(160).optional().describe('Line under title.'),
  narration: absolutePath('Voice-over audio file; it must end before the scene does.').optional(),
  narration_delay: z.number().min(0).max(60).optional().describe('Seconds into the scene it starts. Default: 0.3.'),
  caption: z.string().min(1).max(2000).optional().describe('The narration\'s words as captions; without narration, across the scene.'),
})

const Music = z.object({
  file: absolutePath('Audio file.'),
  start: z.number().min(0).optional().describe('Video second it starts at. Default: 0.'),
  end: z.number().positive().optional().describe('Video second it ends at. Default: the end.'),
  from: z.number().min(0).optional().describe('Second of the file to start from. Default: 0.'),
  volume_db: z.number().min(-30).max(12).optional().describe('Decibels from its even level. Default: 0.'),
})

const Sound = z.object({
  file: absolutePath('Audio file.'),
  at: z.number().min(0).describe('Video second it plays at.'),
  volume_db: z.number().min(-30).max(12).optional().describe('Decibels from its even level. Default: 0.'),
})

/**
 * The hidden file beside `output` that `partial_path` in `py/wasd_edit_video.py` names, which the render writes before
 * renaming it to `output`: `.<name>.<token>.rendering.mp4`, where the name is the output's file name without its
 * extension, as Python's `os.path.splitext` takes it off, with `_` for each `#`, which Blender reads as a frame number.
 * @param output - the edit's output path.
 * @param token - the edit's `render_token`, which keeps the files of calls that render one output apart.
 * @returns the hidden file's path.
 */
export function partialVideoPath(output: string, token: string): string {
  const name = basename(output)
  const dot = name.lastIndexOf('.')
  // A name whose only dots lead it has no extension.
  const stem = /[^.]/u.test(name.slice(0, Math.max(0, dot))) ? name.slice(0, dot) : name
  return join(dirname(output), `.${stem.replaceAll('#', '_')}.${token}.rendering.mp4`)
}

/** The arguments of `edit_video`. */
export type EditVideoArgs = z.infer<z.ZodObject<ReturnType<typeof editVideoInput>>>

/**
 * The arguments of `edit_video`.
 * @param maxTimeoutSeconds - the longest time limit a call may ask for.
 * @param defaultTimeoutSeconds - the time limit of a call that asks for none.
 * @returns the zod shape.
 */
function editVideoInput(maxTimeoutSeconds: number, defaultTimeoutSeconds: number) {
  return {
    output: absolutePath('.mp4 file to write; a file there is replaced.').refine(value => value.toLowerCase().endsWith('.mp4'), 'must end in .mp4'),
    scenes: z.array(Scene).min(1).max(200).describe('Scenes in the order they play.'),
    music: z.array(Music).max(20).optional().describe('Music; it fades in and out and drops under narration.'),
    sounds: z.array(Sound).max(200).optional().describe('Sound effects.'),
    narration_db: z.number().min(-30).max(12).optional().describe('Decibels from narration\'s even level. Default: 0.'),
    duck_db: z.number().min(-40).max(0).optional().describe('Decibels music drops under narration. Default: -12.'),
    burn_captions: z.boolean().optional().describe('Draw the captions into the picture, as vertical videos need. Default: false.'),
    width: z.int().min(320).max(3840).multipleOf(2).optional().describe('Default: 1920.'),
    height: z.int().min(320).max(3840).multipleOf(2).optional().describe('Default: 1080; 1080x1920 is vertical.'),
    fps: z.int().min(12).max(60).optional().describe('Default: 30.'),
    draft: z.boolean().optional().describe('Check the edit and show three frames of each shot without rendering.'),
    timeout_seconds: z.int().min(1).max(maxTimeoutSeconds).optional().describe(`Render time limit (default ${String(defaultTimeoutSeconds)}).`),
  }
}

/** What `py/wasd_edit_video.py` reads: the edit with every default filled in and each shot's kind. */
export interface EditSpec {
  readonly output: string
  /** Eight random hexadecimal digits of the call, which the name of its render's hidden file carries. */
  readonly render_token: string
  readonly draft: boolean
  readonly sheet: 'detail' | 'overview'
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly burn_captions: boolean
  readonly narration_db: number
  readonly duck_db: number
  readonly end_fade: number
  readonly scenes: readonly SceneSpec[]
  readonly music: readonly {
    readonly file: string
    readonly start: number
    readonly end: number | null
    readonly from: number
    readonly volume_db: number
  }[]
  readonly sounds: readonly { readonly file: string; readonly at: number; readonly volume_db: number }[]
}

/** One scene as the renderer reads it. */
export interface SceneSpec {
  readonly transition: 'dissolve' | 'fade' | 'cut'
  readonly label: string | null
  readonly title: string | null
  readonly subtitle: string | null
  readonly caption: string | null
  readonly narration: { readonly file: string; readonly delay: number } | null
  readonly shots: readonly ShotSpec[]
}

/** One shot as the renderer reads it. */
export type ShotSpec = { readonly zoom: number; readonly fit: 'fit' | 'fill' } & (
  | { readonly kind: 'video'; readonly file: string; readonly from: number; readonly to: number | null; readonly speed: number }
  | { readonly kind: 'image'; readonly file: string; readonly seconds: number }
  | { readonly kind: 'color'; readonly color: readonly [number, number, number]; readonly seconds: number }
)

/** Seconds of the fade to black that ends every video. */
const END_FADE_SECONDS = 1

/**
 * The kind of picture a file is, by its extension.
 * @param file - the file.
 * @returns `video`, `image`, or undefined for neither.
 */
function pictureKind(file: string): 'video' | 'image' | undefined {
  const extension = extname(file).toLowerCase()
  return VIDEO_EXTENSIONS.includes(extension) ? 'video' : IMAGE_EXTENSIONS.includes(extension) ? 'image' : undefined
}

/**
 * One shot with its defaults, or why the shot cannot be.
 * @param shot - the shot's arguments.
 * @param where - the shot as messages name it, such as `scenes[1].shots[0]`.
 * @returns the shot as the renderer reads it.
 * @throws Error that names the shot and the fix.
 */
function shotSpec(shot: z.infer<typeof Shot>, where: string): ShotSpec {
  const common = { zoom: shot.zoom ?? 1, fit: shot.fit ?? 'fit' } as const
  if ((shot.file === undefined) === (shot.color === undefined)) throw new Error(`${where} needs file or color, not both.`)
  const timed = shot.from !== undefined || shot.to !== undefined || shot.speed !== undefined
  if (shot.color !== undefined) {
    if (timed) throw new Error(`${where} is a color: from, to, and speed are for videos.`)
    const hex = shot.color.slice(1)
    const channel = (index: number): number => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16) / 255
    return { ...common, kind: 'color', color: [channel(0), channel(1), channel(2)], seconds: shot.seconds ?? 3 }
  }
  const file = shot.file as string
  const kind = pictureKind(file)
  if (kind === undefined) {
    throw new Error(`${where}: ${file} is neither a video (${VIDEO_EXTENSIONS.join(', ')}) nor an image (${IMAGE_EXTENSIONS.join(', ')}).`)
  }
  if (kind === 'image') {
    if (timed) throw new Error(`${where} is an image: from, to, and speed are for videos; seconds sets how long it shows.`)
    return { ...common, kind, file, seconds: shot.seconds ?? 3 }
  }
  if (shot.seconds !== undefined) throw new Error(`${where} is a video: from and to choose its part, and speed its pace; seconds is for images and colors.`)
  if (shot.from !== undefined && shot.to !== undefined && shot.to <= shot.from) throw new Error(`${where}: to must come after from.`)
  return { ...common, kind, file, from: shot.from ?? 0, to: shot.to ?? null, speed: shot.speed ?? 1 }
}

/**
 * Check an edit's fields, fill in every default, and draw the token that names the hidden file of the call's render,
 * without touching files.
 * @param args - the tool's arguments.
 * @returns the edit as the renderer reads it.
 * @throws Error that names the field and the fix.
 */
export function editSpec(args: EditVideoArgs): EditSpec {
  const audio = (file: string, where: string): string => {
    if (!AUDIO_EXTENSIONS.includes(extname(file).toLowerCase())) throw new Error(`${where}: ${file} is not audio (${AUDIO_EXTENSIONS.join(', ')}).`)
    return file
  }
  const scenes = args.scenes.map((scene, index): SceneSpec => {
    const where = `scenes[${String(index)}]`
    if (scene.subtitle !== undefined && scene.title === undefined) throw new Error(`${where}: a subtitle goes under a title; add title.`)
    if (scene.narration_delay !== undefined && scene.narration === undefined) throw new Error(`${where}: narration_delay needs narration.`)
    return {
      transition: scene.transition ?? (index === 0 ? 'fade' : 'dissolve'),
      label: scene.label ?? null,
      title: scene.title ?? null,
      subtitle: scene.subtitle ?? null,
      caption: scene.caption ?? null,
      narration: scene.narration === undefined ? null : { file: audio(scene.narration, `${where}.narration`), delay: scene.narration_delay ?? 0.3 },
      shots: scene.shots.map((shot, shotIndex) => shotSpec(shot, `${where}.shots[${String(shotIndex)}]`)),
    }
  })
  const music = (args.music ?? []).map((bed, index) => {
    if (bed.end !== undefined && bed.end <= (bed.start ?? 0)) throw new Error(`music[${String(index)}]: end must come after start.`)
    return { file: audio(bed.file, `music[${String(index)}]`), start: bed.start ?? 0, end: bed.end ?? null, from: bed.from ?? 0, volume_db: bed.volume_db ?? 0 }
  })
  const sounds = (args.sounds ?? []).map((sound, index) => ({ file: audio(sound.file, `sounds[${String(index)}]`), at: sound.at, volume_db: sound.volume_db ?? 0 }))
  const draft = args.draft ?? false
  return {
    output: args.output,
    render_token: randomBytes(4).toString('hex'),
    draft,
    sheet: draft ? 'detail' : 'overview',
    width: args.width ?? 1920,
    height: args.height ?? 1080,
    fps: args.fps ?? 30,
    burn_captions: args.burn_captions ?? false,
    narration_db: args.narration_db ?? 0,
    duck_db: args.duck_db ?? -12,
    end_fade: END_FADE_SECONDS,
    scenes,
    music,
    sounds,
  }
}

/**
 * Every file an edit reads, once each.
 * @param spec - the edit.
 * @returns the files in the order the edit names them.
 */
export function editFiles(spec: EditSpec): string[] {
  const files = spec.scenes.flatMap(scene => [
    ...scene.shots.flatMap(shot => shot.kind === 'color' ? [] : [shot.file]),
    ...scene.narration === null ? [] : [scene.narration.file],
  ])
  return [...new Set([...files, ...spec.music.map(bed => bed.file), ...spec.sounds.map(sound => sound.file)])]
}

/** Which file a path names: the device and file number that `stat` reads through links. */
interface FileIdentity {
  readonly dev: bigint
  readonly ino: bigint
}

/**
 * The file a path names.
 * @param path - an absolute path.
 * @returns the file's identity, or undefined when the path names no file that can be read.
 */
async function fileIdentity(path: string): Promise<FileIdentity | undefined> {
  let stats: BigIntStats
  try {
    stats = await stat(path, { bigint: true })
  } catch {
    // A path that cannot be read names no file here; the caller reports it as missing or has nothing to compare.
    return undefined
  }
  return stats.isFile() ? { dev: stats.dev, ino: stats.ino } : undefined
}

/**
 * Check that the edit's files exist and that the output replaces none of them, however its path spells the file: with
 * `..` segments, another case on a file system that ignores case, or a link.
 * @param spec - the edit.
 * @throws Error that lists the missing files, or names the input the output would replace.
 */
async function checkFiles(spec: EditSpec): Promise<void> {
  const files = editFiles(spec)
  const found = await Promise.all(files.map(async file => await fileIdentity(file)))
  const missing = files.filter((_file, index) => found[index] === undefined)
  if (missing.length > 0) throw new Error(`These files do not exist: ${missing.join(', ')}.`)
  const target = resolve(spec.output)
  const output = await fileIdentity(spec.output)
  // A file number of 0 identifies no file, as on some Windows file systems.
  const sameFile = (identity: FileIdentity | undefined): boolean => output !== undefined && identity !== undefined
    && output.ino !== 0n && identity.dev === output.dev && identity.ino === output.ino
  const replaced = files.find((file, index) => resolve(file) === target || sameFile(found[index]))
  if (replaced === undefined) return
  throw new Error(`output ${spec.output} is ${replaced === spec.output ? '' : `${replaced}, `}one of the edit's own files; choose a new path.`)
}

const EditError = z.object({ message: z.string() })

const Seconds = z.number()
const EditReport = z.object({
  draft: z.boolean(),
  width: z.int(),
  height: z.int(),
  fps: z.int(),
  seconds: Seconds,
  output: z.string().optional(),
  bytes: z.int().optional(),
  srt: z.string().optional(),
  scenes: z.array(z.object({
    scene: z.int(),
    start: Seconds,
    end: Seconds,
    label: z.string().optional(),
    title: z.string().optional(),
    narration: z.object({ start: Seconds, end: Seconds }).optional(),
    shots: z.array(z.object({
      start: Seconds, end: Seconds, kind: z.enum(['video', 'image', 'color']), file: z.string().optional(),
      from: Seconds.optional(), to: Seconds.optional(), speed: z.number().optional(),
    })),
  })),
  music: z.array(z.object({ file: z.string(), start: Seconds, end: Seconds })),
  captions: z.int(),
  warnings: z.array(z.string()),
  sheets: z.array(z.string()),
  sheet_frames: z.int(),
  render_seconds: Seconds,
})

/** The report that `py/wasd_edit_video.py` writes for an edit it laid out. */
export type EditVideoReport = z.infer<typeof EditReport>

/**
 * A time on the timeline as m:ss.s.
 * @param seconds - seconds from the start.
 * @returns the time.
 */
function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  return `${String(minutes)}:${(seconds - minutes * 60).toFixed(1).padStart(4, '0')}`
}

/**
 * The file name of a path, for compact text.
 * @param path - the path.
 * @returns its last segment.
 */
function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/**
 * The text of a laid-out edit: what was written, the timeline, the music, the warnings, and where the sheets are.
 * @param report - the renderer's report.
 * @param shown - how many sheets the result shows.
 * @returns the text.
 */
export function editReportText(report: EditVideoReport, shown: number): string {
  const size = `${clock(report.seconds)} of ${String(report.width)}x${String(report.height)} video at ${String(report.fps)} fps`
  const lines = report.draft || report.output === undefined
    ? [`Checked the draft in ${report.render_seconds.toFixed(1)} s: ${size}. The video was not rendered.`]
    : [`Rendered ${report.output} in ${report.render_seconds.toFixed(1)} s: ${size}, H.264 and AAC, ${formatBytes(report.bytes ?? 0)}.`
      + (report.srt === undefined ? '' : ` Captions: ${report.srt}.`)]
  lines.push('Timeline (scene.shot, video time):')
  for (const scene of report.scenes) {
    const heading = [scene.title === undefined ? '' : ` title "${scene.title}"`, scene.label === undefined ? '' : ` label "${scene.label}"`].join('')
    const narration = scene.narration === undefined ? '' : `, narration ${clock(scene.narration.start)}-${clock(scene.narration.end)}`
    lines.push(`${String(scene.scene)} ${clock(scene.start)}-${clock(scene.end)}${heading}${narration}`)
    scene.shots.forEach((shot, index) => {
      const what = shot.kind === 'color' ? 'color'
        : shot.kind === 'image' ? baseName(shot.file ?? '')
          : `${baseName(shot.file ?? '')} ${(shot.from ?? 0).toFixed(2)}-${(shot.to ?? 0).toFixed(2)} s${shot.speed === undefined ? '' : ` at ${String(shot.speed)}x`}`
      lines.push(`  ${String(scene.scene)}.${String(index + 1)} ${clock(shot.start)}-${clock(shot.end)} ${what}`)
    })
  }
  for (const bed of report.music) lines.push(`Music: ${baseName(bed.file)} ${clock(bed.start)}-${clock(bed.end)}.`)
  for (const warning of report.warnings) lines.push(`Warning: ${warning}`)
  const kept = report.sheets.slice(shown)
  const frames = report.draft ? 'three frames of each shot' : 'the middle frame of each shot'
  lines.push(`The ${String(Math.min(shown, report.sheets.length))} sheets below show ${frames}, ${String(report.sheet_frames)} in all, labeled with `
    + 'scene.shot, video time, and the clip\'s own time' + (kept.length === 0 ? '.' : `; the rest are in ${kept.join(', ')}.`))
  return lines.join('\n')
}

/**
 * The text of a run that ended without a report or an edit error.
 * @param report - the script call's report.
 * @returns the text.
 */
function failureText(report: ScriptCallReport): string {
  const run = report.runs[0]
  if (run === undefined) return 'Blender did not run the edit.'
  const end = run.status === 'timed-out' ? 'was stopped at its time limit'
    : run.status === 'not-started' ? `did not start: ${run.reason ?? 'no reason was given'}`
      : run.exitCode === undefined ? `ended by ${run.signal ?? 'a signal'}` : `failed with exit code ${String(run.exitCode)}`
  const output = report.output === undefined || report.output === '' ? '' : `\nEnd of its output:\n${report.output}`
  return [...report.notes, `Blender's edit run ${end}. Its folder: ${run.folder}.${output}`].join('\n\n')
}

/**
 * Read a file that the run wrote into its `files` folder, refusing paths outside it.
 * @param folder - the run's `files` folder.
 * @param path - the path the report gives.
 * @returns the file's bytes.
 */
async function runFile(folder: string, path: string): Promise<Uint8Array> {
  const inside = relative(folder, path)
  if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..' || isAbsolute(inside)) {
    throw new Error(`The edit run named a file outside its folder: ${path}`)
  }
  return await readFile(path)
}

/**
 * The result of an edit from its run's report and files.
 * @param report - the script call's report.
 * @returns the timeline and the first sheets, or why the edit failed.
 */
async function editResult(report: ScriptCallReport): Promise<AppToolResult> {
  const run = report.runs[0]
  const files = run === undefined ? undefined : join(run.folder, 'files')
  if (run === undefined || files === undefined || run.status === 'not-started') return { text: failureText(report), isError: true }
  const read = async (name: string): Promise<string | undefined> => {
    try {
      return await readFile(join(files, name), 'utf8')
    } catch {
      // The run writes one of report.json and error.json; the other is absent.
      return undefined
    }
  }
  const problem = await read('error.json')
  if (problem !== undefined) return { text: EditError.parse(JSON.parse(problem)).message, isError: true }
  const written = await read('report.json')
  if (written === undefined || run.status !== 'finished') return { text: failureText(report), isError: true }
  const parsed = EditReport.parse(JSON.parse(written))
  const shown = parsed.sheets.slice(0, SHOWN_SHEETS)
  const images = await Promise.all(shown.map(async path => ({ data: await runFile(files, path), mimeType: 'image/jpeg' as const })))
  return { text: [...report.notes, editReportText(parsed, shown.length)].join('\n\n'), images }
}

/**
 * Delete a file that a call leaves, as far as the disk allows.
 * @param path - absolute path.
 */
async function removeLeftover(path: string): Promise<void> {
  try {
    await rm(path, { force: true })
  } catch (_leftoverKept) {
    // EACCES, EPERM, or EBUSY, as for a folder without write permission or a file that another program holds open on
    // Windows: the file stays, and the call's own result or error stands.
  }
}

/**
 * Build `edit_video`.
 * @param dependencies - the data directory and the time limits.
 * @param scripts - the server's script runs, which render the edit.
 * @returns the tool.
 */
export function editVideoTool(dependencies: AppToolDependencies, scripts: Pick<BlenderScripts, 'runAndRead'>): AppTool<z.ZodRawShape> {
  const defaultTimeoutSeconds = Math.round(dependencies.requestTimeoutMs / 1000)
  const maxTimeoutSeconds = Math.max(1, Math.floor(dependencies.maxTimeoutMs / 1000))
  return defineAppTool({
    name: 'edit_video',
    afterLostState: 'run',
    title: 'Edit a video',
    description: 'Cut video clips (.mp4, .mov, .webm, .mkv, animated .gif), images (.png, .jpg, .webp), and color cards into an .mp4 video with '
      + 'titles, captions, narration, music, and sound effects (.mp3, .wav, .ogg, .flac, .m4a), in a Blender process of its own: for '
      + 'devlogs, trailers, and store videos. Audio is brought to even levels, music drops under narration, and captions also go to an '
      + '.srt file beside the video. Returns the timeline and sheets of frames labeled with their times: the middle of each shot, or '
      + 'with draft, three of each, to see what clips hold before cutting them and to check an edit.',
    input: editVideoInput(maxTimeoutSeconds, defaultTimeoutSeconds),
    async run(args, signal) {
      const spec = editSpec(args)
      await checkFiles(spec)
      const folder = join(dependencies.dataRoot, EDITS_FOLDER)
      await mkdir(folder, { recursive: true })
      const editPath = join(folder, `${randomUUID()}.json`)
      await writeFile(editPath, JSON.stringify(spec))
      try {
        // The result reads the run's files while newer calls cannot prune its folder.
        return await scripts.runAndRead({
          script: await materializePayload(EDIT_VIDEO_SCRIPT, dependencies.dataRoot),
          runs: [{ args: [editPath], name: 'edit-video' }],
          timeoutMs: (args.timeout_seconds ?? defaultTimeoutSeconds) * 1000,
          callTimeoutMs: dependencies.maxTimeoutMs,
        }, signal, editResult)
      } finally {
        await removeLeftover(editPath)
        // Blender stopped at its time limit, by cancellation, or by the server's close leaves the hidden file, which only
        // this call's render writes; a render that finished renamed it into place, and a draft writes none.
        await removeLeftover(partialVideoPath(spec.output, spec.render_token))
      }
    },
  })
}
