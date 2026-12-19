/**
 * What the Godot tool groups share: the argument and result schemas, the limits and wording of their arguments, and
 * the steps every call takes: find the calling Agent's Session and its running game, run the operation and close it
 * with the report of the run's new errors and warnings, and send input events and screenshot regions to the game
 * window.
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { InferValue, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { argumentError, GODOT_ERROR, GodotError, restated } from './errors.ts'
import { hasPointerEvents, hasPointerPositions, placeRelativeMotion, screenshotToWindow, type ToolInputEvent } from './input.ts'
import { isReportedEntry, reportEntries, type EntryReport } from './log-report.ts'
import { addIssues, type IssueCounts } from './logs.ts'
import { GodotRunStateError, type GodotRun, type ScreenshotRegion } from './run.ts'
import type { GodotSession, ScreenshotFrame } from './runs.ts'
import { formatDigest, formatLogEntry, type Digest, type ReportedLogEntry } from './tool-text.ts'
import type { GodotToolHost, GodotToolWording } from './tools.ts'
import type { GodotInputEvent, GodotLogEntry } from './types.ts'

/** Most groups of equal errors and warnings listed in a result's closing report. */
export const DIGEST_ENTRIES = 10

/** The `web` parameter of `godot_run`. */
export const WEB_RUN_DESCRIPTION = 'true runs the game as its Web build plays: with the Compatibility renderer (WebGL 2 in browsers), whose shading, '
  + 'shadows, and limits differ from Forward+, so what you see is what players of the released game see. Default: false, the project\'s renderer.'

/** Most errors and warnings listed in a `godot_run` result. */
export const STARTUP_ENTRIES = 20

/** How long `godot_run` keeps collecting startup logs after the game runs. */
export const STARTUP_LOG_WINDOW_MS = 1000

/** Width a small screenshot region grows toward, by a whole factor, so its detail is large enough to see. */
export const REGION_MIN_WIDTH = 768

/** Default, shortest, and longest real seconds that `godot_eval` code may await. */
export const CODE_SECONDS = { default: 10, min: 1, max: 300 } as const

/** Default and largest sides in pixels of a `godot_view` image. */
export const VIEW_SIZE = { width: 1280, height: 720, max: 4096 } as const

/** Default, shortest, and longest real seconds that `godot_performance` measures. */
export const PERFORMANCE_SECONDS = { default: 2, min: 0.25, max: 20 } as const

/** Default, shortest, and longest seconds of audio that `godot_audio` captures. */
export const AUDIO_SECONDS = { default: 3, min: 0.25, max: 30 } as const

/** The log levels a log query may name. */
export const LEVELS = ['stdout', 'stderr', 'warning', 'error', 'script_error', 'shader_error'] as const

/** A required string field. */
export const STRING = { type: 'string', required: true } as const

/** A required number field. */
export const NUMBER = { type: 'number', required: true } as const

/** A required integer field. */
export const INTEGER = { type: 'integer', required: true } as const

/** A required boolean field. */
export const BOOLEAN = { type: 'boolean', required: true } as const

/** A size in pixels. */
const SIZE = { width: INTEGER, height: INTEGER } as const

/** The schema of one log entry in a result value. */
export const ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    seq: INTEGER,
    source: STRING,
    level: STRING,
    message: STRING,
    file: { type: 'string' },
    line: { type: 'integer' },
    function: { type: 'string' },
  },
} as const

/**
 * The schema of one reported error or warning: a log entry with the count of equal entries, the source line it names,
 * the project script that called it, and the steps of a `godot_play` call that logged it.
 */
export const REPORTED_ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...ENTRY_SCHEMA.properties,
    count: { type: 'integer' },
    lineText: { type: 'string' },
    caller: { type: 'string' },
    step: { type: 'integer' },
    lastStep: { type: 'integer' },
  },
} as const

/** The schema of a number of errors and of warnings. */
const ISSUE_COUNTS_SCHEMA = { type: 'object', additionalProperties: false, properties: { errors: INTEGER, warnings: INTEGER } } as const

/**
 * The schema of the closing report of a result: the errors and warnings the Session's runs logged since its previous
 * Godot tool call, first those of the runs that restarts replaced, with how many of them full logs discarded before a
 * result listed them; or that none were.
 */
export const DIGEST_SCHEMA = {
  newErrorsBeforeRestart: { type: 'array', items: REPORTED_ENTRY_SCHEMA },
  moreNewErrorsBeforeRestart: { type: 'integer' },
  droppedBeforeRestart: ISSUE_COUNTS_SCHEMA,
  newErrors: { type: 'array', items: REPORTED_ENTRY_SCHEMA },
  moreNewErrors: { type: 'integer' },
  dropped: ISSUE_COUNTS_SCHEMA,
  clean: { type: 'boolean' },
} as const

/** The schema of the lines that code printed, in a result value. */
export const PRINTED_SCHEMA = {
  printed: { type: 'array', items: { type: 'string' } },
  morePrinted: { type: 'integer' },
} as const

/** The stored image: the attachment reference that the attachment store returned for it. */
export const IMAGE_OBJECT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: STRING,
    mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
    bytes: INTEGER,
    ...SIZE,
    name: { type: 'string' },
    originalDimensions: { type: 'object', additionalProperties: false, properties: SIZE },
  },
} as const

const IMAGE_SCHEMA = { ...IMAGE_OBJECT, required: true } as const

/** The fields of a screenshot in a result value. */
export const SCREENSHOT_PROPERTIES = {
  width: { ...INTEGER, description: 'Image width in pixels; mouse coordinates refer to this size.' },
  height: INTEGER,
  windowWidth: INTEGER,
  windowHeight: INTEGER,
  x: { type: 'integer', description: 'Window pixels from the left edge to the region the image shows.' },
  y: { type: 'integer', description: 'Window pixels from the top edge to the region the image shows.' },
  regionWidth: { type: 'integer', description: 'Width in window pixels of the region the image shows.' },
  regionHeight: { type: 'integer', description: 'Height in window pixels of the region the image shows.' },
  frame: INTEGER,
  paused: BOOLEAN,
  image: IMAGE_SCHEMA,
} as const

/** The schema of a screenshot in a result value. */
export const SCREENSHOT_SCHEMA = { type: 'object', additionalProperties: false, properties: SCREENSHOT_PROPERTIES } as const

/** A screenshot as a result value holds it: its size, the game window it shows, and the stored image. */
export type ScreenshotValue = InferValue<typeof SCREENSHOT_SCHEMA>

/** A screenshot without its stored image, as a call that saves the image holds it for callers that receive no images. */
export type CapturedScreenshot = Omit<ScreenshotValue, 'image'>

/** A stored image as a result value holds it: the attachment reference, or the image id for connected agents. */
export type ImageValue = InferValue<typeof IMAGE_SCHEMA>

/** The `save` parameter of `godot_screenshot` and `godot_view`. */
const SAVE_DESCRIPTION = 'true also saves the image as a new .png file in the project\'s .wasdengine/screenshots folder, which Godot '
  + 'neither imports nor exports, for a tool that takes an image file; the result names the file. Not with path.'

/** The sentence of a result that saved its image and leaves the image out for callers that receive no images. */
export const IMAGE_LEFT_OUT = 'You receive no images in this Session, so this result leaves the image out; the saved file holds it.'

/** The sentence of a recording's result that leaves the sheet of frames out for callers that receive no images. */
export const SHEET_LEFT_OUT = 'You receive no images in this Session, so this result leaves the sheet of frames out; the saved video holds them.'

/** How a call's result reports the log. */
export interface DigestOptions {
  /** Whether a result without new errors and warnings says so while a game runs. Default: true. */
  readonly clean?: boolean
  /** The step of a `godot_play` call that logged an entry, by its sequence number. */
  readonly stepOf?: (seq: number) => number | undefined
  /** Whether the result already reports an entry in words of its own, such as the error of code that failed. */
  readonly omit?: (entry: GodotLogEntry) => boolean
}

/**
 * The closing report of a call: the errors and warnings that no result reported, which the Session counts as reported
 * before the report reads any file. They are those of the runs that restarts replaced and those that the current run
 * logged after the Session's report mark, each with how many of them a full log discarded; the current run's entries
 * take the first of the `DIGEST_ENTRIES` places. While the Session's run is another engine's game there is no report:
 * the results of that engine's own tools give what its game logs.
 */
async function takeDigest(session: GodotSession, options: DigestOptions): Promise<Digest> {
  const { run } = session
  if (run !== session.game) return {}
  const { replaced, current } = session.takeUnreported()
  const fresh = current?.entries.filter(entry => options.omit?.(entry) !== true) ?? []
  const report = run === undefined || fresh.length === 0 ? { entries: [], more: 0 } : await reportEntries(fresh, DIGEST_ENTRIES, {
    projectDir: run.project.dir, spawnedAt: run.spawnedAt, stepOf: options.stepOf,
  })
  const before: ReportedLogEntry[] = []
  let moreBefore = 0
  for (const issues of replaced) {
    if (issues.entries.length === 0) continue
    const part = await reportEntries(issues.entries, DIGEST_ENTRIES - report.entries.length - before.length, {
      projectDir: issues.projectDir, spawnedAt: issues.spawnedAt,
    })
    before.push(...part.entries)
    moreBefore += part.more
  }
  const droppedBefore = addIssues(...replaced.map(issues => issues.dropped))
  const digest: Digest = {
    ...before.length + moreBefore === 0
      ? {}
      : { newErrorsBeforeRestart: before, ...moreBefore > 0 ? { moreNewErrorsBeforeRestart: moreBefore } : {} },
    ...hasIssues(droppedBefore) ? { droppedBeforeRestart: droppedBefore } : {},
    ...report.entries.length === 0 ? {} : { newErrors: report.entries, ...report.more > 0 ? { moreNewErrors: report.more } : {} },
    ...current !== undefined && hasIssues(current.dropped) ? { dropped: current.dropped } : {},
  }
  if (Object.keys(digest).length > 0) return digest
  return options.clean !== false && run !== undefined && !run.terminal ? { clean: true } : {}
}

/** Whether a count holds an error or a warning. */
function hasIssues(counts: IssueCounts): boolean {
  return counts.errors + counts.warnings > 0
}

function requireAgent(exec: ToolRunContext): Agent {
  if (exec.agent === undefined) throw new Error('Godot tools run only inside a Session.')
  return exec.agent
}

/**
 * The arguments that save a tool's image as a PNG file: its path, whether it may overwrite one, and whether it goes in
 * the project.
 * @param wording - the tool family's words, for where the path may point.
 * @returns the argument properties.
 */
export function imageFileProperties(wording: GodotToolWording): {
  readonly path: { readonly type: 'string'; readonly description: string }
  readonly replace: { readonly type: 'boolean'; readonly description: string }
  readonly save: { readonly type: 'boolean'; readonly description: string }
} {
  return {
    path: { type: 'string', description: `Also save the image as a .png file at this path, ${wording.savePath}.` },
    replace: { type: 'boolean', description: 'Overwrite the file at path when it exists. Default: false.' },
    save: { type: 'boolean', description: SAVE_DESCRIPTION },
  } as const
}

/**
 * The screenshot that coordinates in screenshot pixels refer to: the Session's latest screenshot of the running game,
 * or of an earlier run whose window had the same size, as after a restart.
 * @param session - the Session, with its latest screenshot.
 * @param run - the running game.
 * @param subject - what the coordinates belong to, as the refusal starts, such as `Mouse coordinates are`.
 * @param positioned - whether the coordinates name a position; relative motion alone needs none.
 * @returns the frame, or undefined when the coordinates are window pixels: when the Session has no screenshot at all,
 *   and for relative motion alone when the latest screenshot shows a window of another size.
 * @throws {GodotError} `GODOT_ARGUMENT` when the coordinates name a position and the latest screenshot shows a window of
 *   another size.
 */
function screenshotFrame(session: GodotSession, run: GodotRun, subject: string, positioned: boolean): ScreenshotFrame | undefined {
  const frame = session.screenshot
  if (frame === undefined || frame.runId === run.id) return frame
  const view = run.view()
  if (frame.windowWidth === view.width && frame.windowHeight === view.height) return frame
  if (!positioned) return undefined
  const window = view.width === undefined || view.height === undefined
    ? 'this game has not reported its window size yet'
    : `this game's window is ${view.width}x${view.height}`
  throw argumentError(`${subject} screenshot pixels, but your latest screenshot shows a ${frame.windowWidth}x${frame.windowHeight} window and `
    + `${window}; call godot_screenshot first, or pass coordinate_space "window".`)
}

/**
 * Input events as the game window takes them: pointer events in screenshot pixels, unless `coordinateSpace` is
 * `window`, map to the window through the Session's latest screenshot (see {@link screenshotFrame}), and a mouse
 * motion without a position takes place at the window's center.
 * @param session - the Session, with its latest screenshot.
 * @param run - the running game.
 * @param events - the events, if any.
 * @param coordinateSpace - the tool's `coordinate_space` argument.
 * @returns the events in window pixels.
 * @throws {GodotError} `GODOT_ARGUMENT` when an event names a position in screenshot pixels and the latest screenshot
 *   shows a window of another size.
 */
export function windowEvents(
  session: GodotSession, run: GodotRun, events: readonly ToolInputEvent[], coordinateSpace: unknown,
): GodotInputEvent[]

/**
 * Input events in the game window's pixels, or none when the call sends none.
 * @param session - the calling Session's Godot state.
 * @param run - the running game.
 * @param events - the call's events, if any.
 * @param coordinateSpace - the tool's `coordinate_space` argument.
 * @returns the events in window pixels, or undefined.
 */
export function windowEvents(
  session: GodotSession, run: GodotRun, events: readonly ToolInputEvent[] | undefined, coordinateSpace: unknown,
): GodotInputEvent[] | undefined

export function windowEvents(
  session: GodotSession, run: GodotRun, events: readonly ToolInputEvent[] | undefined, coordinateSpace: unknown,
): GodotInputEvent[] | undefined {
  if (events === undefined) return undefined
  const frame = coordinateSpace === 'window' || !hasPointerEvents(events)
    ? undefined
    : screenshotFrame(session, run, 'Mouse coordinates are', hasPointerPositions(events))
  const view = run.view()
  const placed = frame === undefined ? events : screenshotToWindow(events, frame)
  return placeRelativeMotion(placed, { width: view.width ?? 0, height: view.height ?? 0 })
}

/**
 * The Session's game, when it runs and takes requests.
 * @param session - the calling Session's Godot state.
 * @returns the running game.
 * @throws {GodotRunStateError} `GODOT_NOT_RUNNING`, which tells the model to start the game, or to wait while it starts or
 *   stops.
 */
export function requireRunning(session: GodotSession): GodotRun {
  const run = session.game
  if (run === undefined) throw new GodotRunStateError('No game is running in this Session; call godot_run first.')
  if (run.terminal) {
    const view = run.view()
    throw new GodotRunStateError(`The game is not running (${view.phase}); call godot_run to start it again.${view.message === undefined ? '' : `\n${view.message}`}`)
  }
  if (!run.connected) throw new GodotRunStateError('The game is starting or stopping; call godot_run to wait for it.')
  return run
}

/**
 * Wait for the startup logs of a game that a call started: until `STARTUP_LOG_WINDOW_MS` passed or the game ended.
 * @param run - the started run.
 * @param signal - the call's cancellation.
 * @throws the signal's reason once the call was cancelled.
 */
export async function awaitStartupLogs(run: GodotRun, signal: AbortSignal): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await Promise.race([run.whenEnded(), new Promise<void>((resolve) => { timer = setTimeout(resolve, STARTUP_LOG_WINDOW_MS) })])
  clearTimeout(timer)
  signal.throwIfAborted()
}

/**
 * The errors and warnings that a run's log holds, as the result of a start lists them: equal entries counted once, at
 * most `STARTUP_ENTRIES`, with their source lines. The Session's report mark moves past every entry the run logged,
 * so the closing report does not repeat them, but counts those that the full log discarded.
 * @param run - the started run.
 * @param session - the calling Session's Godot state.
 * @returns the listed entries and how many more groups there are.
 */
export async function startupIssues(run: GodotRun, session: GodotSession): Promise<EntryReport> {
  const entries = run.logs.filter(isReportedEntry)
  session.listed(run, run.logs.lastSeq)
  return await reportEntries(entries, STARTUP_ENTRIES, { projectDir: run.project.dir, spawnedAt: run.spawnedAt })
}

/**
 * The failure of a game that ended during its start: its phase, its message, and the errors and warnings it logged,
 * which the closing report then does not repeat.
 * @param run - the started run, read afresh, since the game can end at any time.
 * @param session - the calling Session's Godot state.
 * @returns the error, with the code `GODOT_GAME_ENDED`, or undefined while the game has not ended.
 */
export async function endedFailure(run: GodotRun, session: GodotSession): Promise<GodotError | undefined> {
  if (!run.terminal) return undefined
  const view = run.view()
  const listed = (await startupIssues(run, session)).entries.map(formatLogEntry).join('\n')
  return new GodotError(`The game did not keep running (${view.phase}).${view.message === undefined ? '' : `\n${view.message}`}${listed === '' ? '' : `\nErrors and warnings:\n${listed}`}`,
    GODOT_ERROR.gameEnded)
}

/**
 * Run a tool body against the calling Session and close its value with the report of the new errors and warnings. A
 * failure's message carries the report too, when it lists entries, and the failure keeps its code ({@link restated}); a
 * cancellation passes through as it is.
 * @param host - plugin operations the tools call.
 * @param exec - the tool call.
 * @param body - the work of the call, given the calling Agent and its Session's Godot state.
 * @param options - how the report treats a clean log, steps, and entries the result reports itself.
 * @returns the body's value with the report.
 */
export async function invoke<T extends object>(
  host: GodotToolHost,
  exec: ToolRunContext,
  body: (agent: Agent, session: GodotSession) => T | Promise<T>,
  options: DigestOptions = {},
): Promise<T & Digest> {
  const agent = requireAgent(exec)
  const session = host.sessions.session(agent)
  let value: T
  try {
    value = await body(agent, session)
  } catch (error) {
    const report = formatDigest(await takeDigest(session, { ...options, clean: false }))
    if (report === '') throw error
    throw restated(error, `${(error as Error).message}\n\n${report}`, exec.signal)
  }
  return { ...value, ...await takeDigest(session, options) }
}

/** The schema of one input event of `godot_input` and the tools that send input. */
export const EVENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['key', 'text', 'mouse_button', 'mouse_motion', 'action', 'joy_button', 'joy_axis'], description: 'Event kind; omit it for a wait.' },
    wait: { type: 'number', description: 'Seconds to wait before the next event; use alone.' },
    key: { type: 'string', description: 'key: Godot key name such as W, Space, Left, Enter, Escape, Shift.' },
    keycode: { type: 'integer', description: 'key: Godot keycode, instead of key.' },
    pressed: { type: 'boolean', description: 'key, mouse_button, action, joy_button: true presses, false releases.' },
    hold: { type: 'number', description: 'key, mouse_button, action: seconds until an automatic release.' },
    echo: { type: 'boolean' },
    unicode: { type: 'integer' },
    text: { type: 'string', description: 'text: characters to type.' },
    button: { type: 'string', enum: ['left', 'right', 'middle', 'wheel_up', 'wheel_down', 'wheel_left', 'wheel_right'] },
    x: { type: 'number', description: 'mouse_button, mouse_motion: horizontal position.' },
    y: { type: 'number', description: 'mouse_button, mouse_motion: vertical position.' },
    dx: { type: 'number', description: 'mouse_motion: relative motion; enough alone for a captured mouse.' },
    dy: { type: 'number' },
    double: { type: 'boolean', description: 'mouse_button: double click.' },
    factor: { type: 'number' },
    action: { type: 'string', description: 'action: input map action such as ui_accept or ui_left.' },
    strength: { type: 'number', description: 'action: 0 to 1.' },
    device: { type: 'integer', description: 'joy_button, joy_axis: joypad index.' },
    axis: { type: 'integer' },
    value: { type: 'number', description: 'joy_axis: -1 to 1.' },
    shift: { type: 'boolean' },
    ctrl: { type: 'boolean' },
    alt: { type: 'boolean' },
    meta: { type: 'boolean' },
  },
} as const

/**
 * The window region a `godot_screenshot` call names, in window pixels.
 * @param region - the rectangle as the call gives it.
 * @param space - the rectangle's unit.
 * @param session - the calling Session's state, whose latest screenshot screenshot pixels refer to, as
 *   {@link windowEvents} reads it; without any screenshot the rectangle is in window pixels.
 * @param run - the running game.
 * @param maxWidth - the call's largest image width, which a small region grows toward at most.
 * @returns the region with the width a small region grows toward.
 * @throws {GodotError} `GODOT_ARGUMENT` when the rectangle is empty, or in screenshot pixels while the latest screenshot shows a
 *   window of another size.
 */
export function windowRegion(
  region: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  space: 'screenshot' | 'window',
  session: GodotSession,
  run: GodotRun,
  maxWidth: number,
): ScreenshotRegion {
  if (region.width < 1 || region.height < 1) throw argumentError('region width and height must be at least 1.')
  const minWidth = Math.min(REGION_MIN_WIDTH, maxWidth)
  const frame = space === 'window' ? undefined : screenshotFrame(session, run, 'region is in', true)
  if (frame === undefined) return { x: region.x, y: region.y, width: region.width, height: region.height, minWidth }
  const scaleX = (frame.regionWidth ?? frame.windowWidth) / frame.width
  const scaleY = (frame.regionHeight ?? frame.windowHeight) / frame.height
  return {
    x: (frame.x ?? 0) + Math.floor(region.x * scaleX),
    y: (frame.y ?? 0) + Math.floor(region.y * scaleY),
    width: Math.max(1, Math.ceil(region.width * scaleX)),
    height: Math.max(1, Math.ceil(region.height * scaleY)),
    minWidth,
  }
}

/**
 * An integer argument within its bounds.
 * @param value - the argument, or undefined when the call leaves it out.
 * @param name - the argument's name, for the refusal.
 * @param fallback - the value when the call leaves it out.
 * @param min - the smallest value.
 * @param max - the largest value.
 * @returns the argument or the fallback.
 * @throws {GodotError} `GODOT_ARGUMENT` when the argument lies outside the bounds.
 */
export function boundedInteger(value: number | undefined, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (value < min || value > max) throw argumentError(`${name} must be from ${min} to ${max}.`)
  return value
}
