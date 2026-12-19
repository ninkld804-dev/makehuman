/**
 * The Godot tool that tests the game in one call: `godot_play` starts the game, or restarts it when a project file
 * changed since it started, runs steps of code, input events, clicks, waits, and shots in order, stops at the first
 * step that fails, and returns each step's value and printed lines, the new errors and warnings with the steps that
 * logged them, and one image of the shots: one shot as the screenshot itself, more as a sheet of numbered tiles.
 * @module @deepseek-ai/dsh-godot/src/playtest-tools
 */
import type { Buffer } from 'node:buffer'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolArgsError, type InferValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { untilAborted } from './abort.ts'
import { namedScreenshotFiles, SHOT_NAME, type CaptureFile } from './captures.ts'
import { restated } from './errors.ts'
import { changedProjectFiles } from './imports.ts'
import { GodotInputError, parseToolInputEvents, type ToolInputEvent } from './input.ts'
import { isListedEntry, isReportedEntry, printedLines, type EntryReport } from './log-report.ts'
import { drawPlaySheet, playSheetGrid } from './play-sheet.ts'
import type { GodotProject } from './project.ts'
import { GodotCodeError, MAX_INPUT_EVENTS, type BusyFrame, type GodotRun, type ListedEntries } from './run.ts'
import type { GodotSession } from './runs.ts'
import { captureScreenshot, type ScreenshotTaker } from './screenshot-capture.ts'
import {
  awaitStartupLogs, BOOLEAN, DIGEST_SCHEMA, endedFailure, EVENT_SCHEMA, IMAGE_OBJECT, INTEGER, invoke, NUMBER, PRINTED_SCHEMA,
  REPORTED_ENTRY_SCHEMA, SCREENSHOT_SCHEMA, startupIssues, STARTUP_LOG_WINDOW_MS, STRING, windowEvents, windowRegion, type ScreenshotValue,
} from './tool-parts.ts'
import {
  clip, describeScreenshot, formatDigest, formatStartupIssues, imageBlocks, MESSAGE_CHARS, screenshotBlocks, textResultWithin,
} from './tool-text.ts'
import type { GodotToolHost, GodotToolSurface } from './tools.ts'
import type { GodotLogEntry, GodotRunLaunch, GodotRunRequest } from './types.ts'

/** Most steps of one call. */
const MAX_STEPS = 32

/** Most shots of one call. */
const MAX_SHOTS = 16

/** Default, shortest, and longest real seconds that the steps of one call may take. */
const PLAY_SECONDS = { default: 120, min: 5, max: 600 } as const

/** Most lines that a step's result quotes of what the game printed during the step. */
const STEP_PRINTED_LINES = 10

/** Most printed lines that one result quotes over all its steps. */
const CALL_PRINTED_LINES = 30

/** Most characters of the printed lines that a step's result quotes. */
const STEP_PRINTED_CHARS = 1000

/** Most characters of a result's text. */
const PLAY_TEXT_BUDGET = 8000

/** Fewest characters of a result's text that its start line and steps keep when its other parts need the rest. */
const PLAY_STEPS_MIN_CHARS = 2000

/** Most changed files that a result names. */
const CHANGED_LISTED = 5

/** Longest shot label that a result quotes. */
const LABEL_CHARS = 80

/**
 * Frames that a step lets pass after its action, so that the game handles the input it received in the next frame, and
 * whose answer says whether the game is paused.
 */
const SETTLE_FRAMES = 1

/** Frames that pass before a shot of a step without a wait, counting the settle frame. */
const SHOT_FRAMES = 2

/** The message of a script that the game could not load: its parse or compile error. */
const LOAD_FAILURE = /^(?:Parse|Compile) Error\b/u

/** The `region` of a step, a rectangle of the window in window pixels. */
const REGION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { x: INTEGER, y: INTEGER, width: INTEGER, height: INTEGER },
  description: 'Show only this rectangle of the window in the shot, in window pixels.',
} as const

/** One step of a call's `steps`. */
const STEP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: {
      type: 'string',
      description: 'GDScript statements as godot_eval code takes them: scene, root, and tree are defined, await works, and return gives the step\'s value.',
    },
    events: { type: 'array', items: EVENT_SCHEMA, description: 'Input events as godot_input takes them; mouse x and y are window pixels.' },
    click: { type: 'string', description: 'Click a visible button or other control with the mouse: its text, or its node path starting with /.' },
    wait: {
      type: 'number',
      description: 'Seconds of game time to let pass after the action; real seconds while the game is paused. Engine.time_scale, set in a code step, '
        + 'shortens it. Default: 0, or 2 frames before a shot.',
    },
    shot: { type: 'string', description: 'Take a screenshot after the wait; a short label for it in the result.' },
    region: REGION_SCHEMA,
    save: {
      type: 'string',
      description: 'Also save the shot at the window\'s size as <project>/.wasdengine/screenshots/<save>.png, replacing that file; letters, digits, - '
        + 'and _. For a tool that takes an image file, such as graphics_review in the same message.',
    },
  },
} as const

type StepArgs = InferValue<typeof STEP_SCHEMA>

/** The control that a click aimed at, in a step's result value. */
const CONTROL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { path: STRING, class: STRING, text: STRING, x: NUMBER, y: NUMBER },
} as const

/** One step in a result value: what its action did, its wait and shot, why it failed, and what the game printed. */
const STEP_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ['code', 'events', 'click', 'none'], required: true },
    target: { type: 'string', description: 'The text or node path that a click named.' },
    value: { type: 'json', description: 'The value that the code returned.' },
    valueType: { type: 'string' },
    events: { type: 'integer', description: 'The input events that the game received.' },
    control: CONTROL_SCHEMA,
    waited: {
      type: 'object',
      additionalProperties: false,
      properties: {
        seconds: { ...NUMBER, description: 'Game seconds, or real seconds when realTime is true.' },
        realTime: { ...BOOLEAN, description: 'Whether the wait counted real time because the game was paused.' },
        timedOut: BOOLEAN,
      },
    },
    shot: {
      type: 'object',
      additionalProperties: false,
      properties: { number: INTEGER, label: STRING, path: { type: 'string', description: 'The file that save wrote.' } },
    },
    failure: {
      type: 'object',
      additionalProperties: false,
      properties: {
        at: { type: 'string', enum: ['action', 'wait', 'shot'], required: true },
        message: STRING,
        buttons: { type: 'array', items: { type: 'string' }, description: 'The texts of the visible buttons, for a click that found no control.' },
      },
    },
    ...PRINTED_SCHEMA,
  },
} as const

type StepValue = InferValue<typeof STEP_RESULT_SCHEMA>

/** A step's failure in a result value. */
type StepFailureValue = NonNullable<StepValue['failure']>

/** The output schema of `godot_play`. */
const PLAY_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    start: { type: 'string', enum: ['started', 'restarted', 'kept'], required: true },
    reason: { type: 'string', enum: ['no_game', 'project', 'not_running', 'stuck', 'asked', 'changed', 'unchanged', 'kept'], required: true },
    phase: { type: 'string', description: 'The phase of the game that was not running.' },
    changed: { type: 'array', items: { type: 'string' }, description: 'Project files that changed since the game started.' },
    moreChanged: { type: 'integer' },
    projectDir: STRING,
    projectName: { type: 'string' },
    scene: { type: 'string' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    issues: { type: 'array', items: REPORTED_ENTRY_SCHEMA, description: 'Errors and warnings logged while importing and starting.' },
    moreIssues: { type: 'integer' },
    loadFailed: { type: 'boolean', description: 'Whether the game failed to load a script as it started, so that no step ran.' },
    stepCount: INTEGER,
    steps: { type: 'array', items: STEP_RESULT_SCHEMA, required: true },
    stop: {
      type: 'object',
      additionalProperties: false,
      properties: {
        step: INTEGER,
        why: { type: 'string', enum: ['failed', 'ended', 'time'], required: true },
        phase: { type: 'string' },
        message: { type: 'string' },
      },
    },
    timeoutSeconds: NUMBER,
    screenshot: SCREENSHOT_SCHEMA,
    sheet: {
      type: 'object',
      additionalProperties: false,
      properties: {
        image: { ...IMAGE_OBJECT, required: true },
        shots: INTEGER,
        columns: INTEGER,
        rows: INTEGER,
        tileWidth: INTEGER,
        tileHeight: INTEGER,
        windowWidth: INTEGER,
        windowHeight: INTEGER,
        regions: { ...BOOLEAN, description: 'Whether a tile shows only the region of its shot.' },
        notDrawn: {
          type: 'array',
          items: { type: 'object', additionalProperties: false, properties: { shot: INTEGER, reason: STRING } },
        },
      },
    },
    sheetError: { type: 'string', description: 'Why the result holds no sheet of the shots: drawing or storing it failed.' },
    imagesLeftOut: { type: 'boolean' },
    ...DIGEST_SCHEMA,
  },
} as const

type PlayValue = InferValue<typeof PLAY_OUTPUT_SCHEMA>

/** A rectangle of the window in window pixels. */
interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What a checked step does before its wait. */
type PlayAction =
  | { readonly kind: 'code'; readonly code: string }
  | { readonly kind: 'events'; readonly events: readonly ToolInputEvent[] }
  | { readonly kind: 'click'; readonly target: string }

/** The shot of a checked step. */
interface PlannedShot {
  /** The shot's number in the call, from 1. */
  readonly number: number
  readonly label: string
  readonly save?: string
  readonly region?: Rect
}

/** A step as the call gives it, checked. */
interface PlayStep {
  readonly action?: PlayAction
  /** Seconds to wait after the action; 0 for none. */
  readonly wait: number
  readonly shot?: PlannedShot
}

/**
 * Check the steps of a call before the game is touched.
 * @param steps - the call's steps.
 * @returns the checked steps.
 * @throws {ToolArgsError} that names the step and what is wrong with it.
 */
function checkSteps(steps: readonly StepArgs[]): PlayStep[] {
  if (steps.length < 1 || steps.length > MAX_STEPS) throw new ToolArgsError([`steps must hold 1 to ${MAX_STEPS} steps.`])
  // The saves by their names in lower case, since the screenshots folder may be on a file system that ignores case.
  const saves = new Map<string, string>()
  let shots = 0
  return steps.map((step, index): PlayStep => {
    const name = `step ${index + 1}`
    const given = [step.code, step.events, step.click].filter(action => action !== undefined).length
    if (given > 1) throw new ToolArgsError([`${name} gives more than one of code, events, and click; a step does one of them.`])
    let action: PlayAction | undefined
    if (step.code !== undefined) {
      if (step.code.trim() === '') throw new ToolArgsError([`${name}: code must not be empty.`])
      action = { kind: 'code', code: step.code }
    } else if (step.events !== undefined) {
      try {
        action = { kind: 'events', events: parseToolInputEvents(step.events, MAX_INPUT_EVENTS) }
      } catch (error) {
        if (error instanceof GodotInputError) throw new ToolArgsError([`${name}: ${error.message}`])
        throw error
      }
    } else if (step.click !== undefined) {
      if (step.click.trim() === '') throw new ToolArgsError([`${name}: click must name a control's text or node path.`])
      action = { kind: 'click', target: step.click }
    }
    const wait = step.wait ?? 0
    if (!(wait >= 0 && Number.isFinite(wait))) throw new ToolArgsError([`${name}: wait must be 0 or more seconds.`])
    if (step.shot !== undefined && step.shot.trim() === '') throw new ToolArgsError([`${name}: shot must be a label, not empty.`])
    if (step.save !== undefined) {
      if (!SHOT_NAME.test(step.save)) throw new ToolArgsError([`${name}: save must be 1 to 64 letters, digits, - and _.`])
      const earlier = saves.get(step.save.toLowerCase())
      if (earlier !== undefined) {
        const differs = earlier === step.save ? '' : `, ${JSON.stringify(earlier)}, on a file system that ignores case`
        throw new ToolArgsError([`${name}: save ${JSON.stringify(step.save)} names the file of an earlier step${differs}; give each shot its own name.`])
      }
      saves.set(step.save.toLowerCase(), step.save)
    }
    const label = step.shot ?? step.save
    if (step.region !== undefined) {
      if (label === undefined) throw new ToolArgsError([`${name}: region needs shot or save in the same step.`])
      const { x, y, width, height } = step.region
      if (x < 0 || y < 0 || width < 1 || height < 1) {
        throw new ToolArgsError([`${name}: region needs x and y of 0 or more and a width and height of at least 1.`])
      }
    }
    if (label === undefined) return { ...action === undefined ? {} : { action }, wait }
    shots += 1
    if (shots > MAX_SHOTS) throw new ToolArgsError([`A call takes at most ${MAX_SHOTS} shots; ${name} would take shot ${shots}.`])
    const shot: PlannedShot = {
      number: shots,
      label,
      ...step.save === undefined ? {} : { save: step.save },
      ...step.region === undefined ? {} : { region: step.region },
    }
    return { ...action === undefined ? {} : { action }, wait, shot }
  })
}

/** How a call began: the game it plays and whether it started, restarted, or kept it. */
interface PlayStart {
  readonly run: GodotRun
  readonly start: 'started' | 'restarted' | 'kept'
  readonly reason: PlayValue['reason']
  /** The phase of a game that was not running. */
  readonly phase?: string
  /** The files that changed since the game started, when the call knows them. */
  readonly changed?: { readonly paths: readonly string[]; readonly more: number }
}

/**
 * The launch options of a run, as a request that starts the game again with them.
 * @param launch - what the run was launched with.
 * @returns the scene, size, renderer, and arguments of the request.
 */
function launchRequest(launch: GodotRunLaunch): Omit<GodotRunRequest, 'project' | 'muted'> {
  return {
    ...launch.scene === undefined ? {} : { scene: launch.scene },
    ...launch.width === undefined || launch.height === undefined ? {} : { width: launch.width, height: launch.height },
    ...launch.web === true ? { web: true } : {},
    ...launch.args === undefined ? {} : { args: launch.args },
    ...launch.engineArgs === undefined ? {} : { engineArgs: launch.engineArgs },
  }
}

/**
 * Begin a call: start the game when none ran in the Session or the call names another project, restart it when it is
 * not running, when it is still stuck where the time limit of an earlier call found it ({@link GodotSession.stuck}),
 * even when `restart` is false, when `restart` is true, or, unless `restart` is false, when a project file changed
 * since it started, and otherwise keep it.
 * @param host - plugin operations.
 * @param agent - calling Session.
 * @param session - the calling Session's Godot state.
 * @param project - the project that the call plays.
 * @param restart - the call's `restart` argument.
 * @param signal - cancellation.
 * @returns the game and how the call began.
 */
async function beginPlay(
  host: GodotToolHost, agent: Agent, session: GodotSession, project: GodotProject, restart: boolean | undefined, signal: AbortSignal,
): Promise<PlayStart> {
  const current = session.game
  const { stuck } = session
  session.stuck = undefined
  if (current === undefined || project.dir !== current.project.dir) {
    const run = await host.run(agent, { project: project.dir, muted: host.agentRunsMuted }, signal)
    return { run, start: 'started', reason: current === undefined ? 'no_game' : 'project' }
  }
  // A game that is starting, such as after the Game tab's restart, is waited for.
  if (!current.terminal && !current.connected) await untilAborted(current.started(), signal)
  let reason: 'not_running' | 'stuck' | 'asked' | 'changed'
  let changed: PlayStart['changed']
  if (current.terminal || !current.connected) {
    reason = 'not_running'
  } else if (stuck?.run === current && stillStuck(stuck, current.busyFrame)) {
    // A game stuck in one frame runs no step, and code that never awaits keeps it there.
    reason = 'stuck'
  } else if (restart === true) {
    reason = 'asked'
  } else {
    const found = await changedProjectFiles(current.project.dir, current.spawnedAt ?? 0, CHANGED_LISTED, signal)
    changed = found.paths.length === 0 ? undefined : { paths: found.paths, more: found.more }
    if (changed === undefined) return { run: current, start: 'kept', reason: 'unchanged' }
    if (restart === false) return { run: current, start: 'kept', reason: 'kept', changed }
    reason = 'changed'
  }
  const view = current.view()
  const run = await host.run(agent, { project: current.project.dir, ...launchRequest(view.launch), muted: view.muted }, signal)
  return {
    run,
    start: 'restarted',
    reason,
    // The start waited for the end of a game that was still ending, which told how it ended.
    ...reason === 'not_running' && current.terminal ? { phase: current.view().phase } : {},
    ...changed === undefined ? {} : { changed },
  }
}

/**
 * Whether a game is still stuck where the time limit of an earlier call found it: in the same frame, or, when the limit
 * passed before the game answered a step's code and no frame was known yet, in a frame that began by then.
 * @param stuck - where the limit found the game.
 * @param busy - the frame in which the game's main loop is now stuck, if any.
 * @returns whether the game is still stuck there.
 */
function stillStuck(stuck: NonNullable<GodotSession['stuck']>, busy: BusyFrame | undefined): boolean {
  if (busy === undefined) return false
  return stuck.frame === undefined ? busy.since <= stuck.at : busy.frame === stuck.frame
}

/** The log entries of one step: those after `from` through `to`. */
interface StepRange {
  readonly step: number
  readonly from: number
  to: number
}

/** A step that failed, and where in the step. */
class StepFailure extends Error {
  override name = 'StepFailure'

  /**
   * @param at - the part of the step that failed.
   * @param message - why, as the result says it.
   * @param details - the texts of the visible buttons, for a click that found no control, what the step's action did
   *   before it failed, and the log entries that the message lists, for code that stopped at an error.
   */
  constructor(
    readonly at: StepFailureValue['at'],
    message: string,
    readonly details: {
      readonly buttons?: readonly string[]
      readonly partial?: Partial<StepValue>
      readonly listed?: ListedEntries
    } = {},
  ) {
    super(message)
  }
}

/** What runs the steps of one call needs. */
interface PlaySetup {
  readonly run: GodotRun
  readonly session: GodotSession
  /** The call's pictures, or undefined when its callers receive no images. */
  readonly taker: ScreenshotTaker | undefined
  /** The files that the steps' `save` names, by name. */
  readonly files: ReadonlyMap<string, CaptureFile>
  /** Whether the call takes one shot, which comes as the screenshot itself. */
  readonly single: boolean
  /** The call's cancellation. */
  readonly cancelled: AbortSignal
  /** Aborts when the time for the steps passed. */
  readonly limit: AbortSignal
  /** Real seconds for all steps. */
  readonly seconds: number
  /** When the time for the steps passes, in milliseconds since the epoch. */
  readonly deadline: number
}

const LOCATE_FAILURES = {
  no_match: 'no visible control has this text',
  missing: 'no node has this path',
  not_control: 'the node at this path is not a Control',
  elsewhere: 'this control is not drawn in the game window itself; click one in a SubViewport with events, and use code for one in a window of its own',
  hidden: 'this control is hidden',
} as const

/**
 * The width of a PNG file.
 * @param png - the file's bytes.
 * @returns its width from the header, or 0 for bytes too short to hold one.
 */
function pngWidth(png: Buffer): number {
  return png.length >= 24 ? png.readUInt32BE(16) : 0
}

/** Runs the steps of one call against one game, one after another, and keeps their shots. */
class Playthrough {
  /** The PNG files of the shots for a sheet, in order. */
  readonly shots: Buffer[] = []
  /** The screenshot of a call that takes one shot. */
  screenshot: ScreenshotValue | undefined
  /** The game window's size at the first shot of a sheet. */
  window: { readonly width: number; readonly height: number } | undefined
  /** The frame of the latest shot. */
  frame = 0
  /** Whether a shot of the sheet shows only a region. */
  regions = false
  /** The log entries that the line of a failed step lists: the errors of code that stopped at an error. */
  listed: ListedEntries | undefined
  private readonly signal: AbortSignal

  /**
   * @param setup - the game, the Session, the pictures, the save files, and the time for the steps.
   */
  constructor(private readonly setup: PlaySetup) {
    this.signal = AbortSignal.any([setup.cancelled, setup.limit])
  }

  /**
   * Run one step: its action, a frame for the game to take it, its wait, and its shot.
   * @param step - the checked step.
   * @returns the step's result value without its printed lines.
   * @throws the call's cancellation; any other failure is part of the value.
   */
  async step(step: PlayStep): Promise<StepValue> {
    let done: Partial<StepValue> = {}
    try {
      done = await this.act(step.action)
      const waited = await this.wait(step)
      if (waited !== undefined) done = { ...done, waited }
      if (step.shot !== undefined) await this.shoot(step.shot)
      return this.result(step, done)
    } catch (error) {
      this.setup.cancelled.throwIfAborted()
      if (!(error instanceof StepFailure)) throw error
      const { buttons, partial, listed } = error.details
      this.listed = listed
      const failure: StepFailureValue = { at: error.at, message: error.message, ...buttons === undefined ? {} : { buttons: [...buttons] } }
      return { ...this.result(step, { ...done, ...partial }), failure }
    }
  }

  private result(step: PlayStep, done: Partial<StepValue>): StepValue {
    return {
      action: step.action?.kind ?? 'none',
      ...step.action?.kind === 'click' ? { target: step.action.target } : {},
      ...done,
      ...step.shot === undefined ? {} : { shot: this.shotValue(step.shot) },
    }
  }

  private shotValue(shot: PlannedShot): NonNullable<StepValue['shot']> {
    const file = shot.save === undefined ? undefined : this.setup.files.get(shot.save)
    return { number: shot.number, label: shot.label, ...file === undefined ? {} : { path: file.path } }
  }

  /**
   * The failure of a part of a step, from the error of a request.
   * @param at - the part of the step.
   * @param error - the request's error.
   * @param partial - what the step's action did before it failed.
   * @returns the failure, which names the time limit once it passed, with the frame in which the game is stuck then,
   *   and otherwise the request's message with the log entries that it lists.
   */
  private failure(at: StepFailureValue['at'], error: unknown, partial?: Partial<StepValue>): StepFailure {
    const details = partial === undefined ? {} : { partial }
    if (this.setup.limit.aborted) {
      const frame = this.stuckFrame()
      const stuck = frame === undefined
        ? ''
        : ` while the game was stuck in frame ${frame}, where it answers nothing until the frame ends; the next godot_play restarts the game if it is still stuck there`
      return new StepFailure(at, `The time limit of ${this.setup.seconds} s for the steps passed${stuck}`, details)
    }
    if (error instanceof GodotCodeError) return new StepFailure(at, error.message, { ...details, listed: error.listed })
    return new StepFailure(at, error instanceof Error ? error.message : String(error), details)
  }

  /**
   * The frame in which the game's main loop is stuck once the time limit passed, which the Session keeps
   * ({@link GodotSession.stuck}) so that its next `godot_play` restarts the game while it is still stuck there.
   * @returns the frame, or undefined while the main loop runs.
   */
  private stuckFrame(): number | undefined {
    const { run, session } = this.setup
    const busy = run.busyFrame
    if (busy === undefined) return undefined
    session.stuck = { run, frame: busy.frame, at: Date.now() }
    return busy.frame
  }

  private async act(action: PlayAction | undefined): Promise<Partial<StepValue>> {
    const { run, session } = this.setup
    if (action === undefined) return {}
    switch (action.kind) {
      case 'code': {
        const remaining = Math.max(1, this.setup.deadline - Date.now())
        try {
          // The game stops the code at the time limit or a cancellation, so it does not run on into later calls.
          const reply = await run.runCode(action.code, undefined, remaining, this.signal, { stoppable: true })
          return { value: reply.value, valueType: reply.valueType }
        } catch (error) {
          if (this.setup.limit.aborted) {
            const limit = `The time limit of ${this.setup.seconds} s for the steps passed`
            const frame = this.stuckFrame()
            if (frame === undefined) {
              // The game stops the code where it awaits. Code that never awaits holds the game in its frame, which the game
              // reports only once it lasted a second: the next call restarts the game if it is stuck in a frame that began by now.
              session.stuck = { run, at: Date.now() }
              throw new StepFailure('action', `${limit}, so the game stops the code where it awaits; code that never awaits holds the game in one `
                + 'frame, and the next godot_play restarts the game if it is still stuck there')
            }
            throw new StepFailure('action', `${limit} while the game was stuck in frame ${frame}, so the game could not stop the code. Code that never `
              + 'awaits holds the game in one frame, and the game answers nothing until that frame ends; the next godot_play restarts the game if it is '
              + 'still stuck there')
          }
          throw this.failure('action', error)
        }
      }
      case 'events': {
        const delivered = windowEvents(session, run, action.events, 'window')
        let reply
        try {
          reply = await run.input(delivered, this.signal)
        } catch (error) {
          throw this.failure('action', error)
        }
        if (reply.timedOut) {
          throw new StepFailure('action', `the input reached its real-time limit after ${reply.events} of its ${delivered.length} events; `
            + 'the keys and buttons it held were released', { partial: { events: reply.events } })
        }
        return { events: reply.events }
      }
      case 'click': {
        let found
        try {
          found = await run.locate(action.target, this.signal)
        } catch (error) {
          throw this.failure('action', error)
        }
        if (!found.found) throw new StepFailure('action', LOCATE_FAILURES[found.reason], { buttons: found.buttons })
        const control = { path: found.path, class: found.class, text: found.text, x: found.x, y: found.y }
        if (found.disabled) throw new StepFailure('action', `the ${found.class} at ${found.path} is disabled`, { partial: { control } })
        const { x, y } = found
        try {
          await run.input([
            { kind: 'mouse_motion', x, y },
            { kind: 'mouse_button', button: 'left', pressed: true, x, y },
            { kind: 'mouse_button', button: 'left', pressed: false, x, y },
          ], this.signal)
        } catch (error) {
          throw this.failure('action', error, { control })
        }
        return { control }
      }
      /* v8 ignore next -- PlayAction is closed; this retains compile-time exhaustiveness. */
      default: return assertNever(action, 'godot_play action')
    }
  }

  /**
   * Let the game take the action, then wait: game time, or real time while the game is paused, since paused game time
   * does not pass; a step without a wait lets two frames pass before its shot.
   */
  private async wait(step: PlayStep): Promise<StepValue['waited']> {
    const { run } = this.setup
    try {
      const settled = await run.wait({ frames: SETTLE_FRAMES }, this.signal)
      if (step.wait > 0) {
        if (settled.paused) {
          const reply = await run.input([{ wait: step.wait }], this.signal)
          return { seconds: reply.seconds, realTime: true, timedOut: reply.timedOut }
        }
        const reply = await run.wait({ seconds: step.wait }, this.signal)
        return { seconds: reply.seconds, realTime: false, timedOut: reply.timedOut }
      }
      if (step.shot !== undefined) await run.wait({ frames: SHOT_FRAMES - SETTLE_FRAMES }, this.signal)
      return undefined
    } catch (error) {
      throw this.failure('wait', error)
    }
  }

  /**
   * Take a step's shot: the screenshot itself for a call of one shot, a PNG for a sheet, and the saved file at the
   * window's size. A shot that is only shown comes at most at the size that agents receive unresized. Without images for
   * the callers, only a saved shot is taken.
   */
  private async shoot(shot: PlannedShot): Promise<void> {
    const { run, session, taker } = this.setup
    const file = shot.save === undefined ? undefined : this.setup.files.get(shot.save)
    try {
      const view = run.view()
      if (view.width === undefined || view.height === undefined) throw new Error('the game has not reported its window size yet')
      const full = view.width
      const shown = Math.min(full, playSheetGrid(1, view.width, view.height).cellWidth)
      const region = shot.region === undefined ? undefined : windowRegion(shot.region, 'window', session, run, full)
      if (taker === undefined) {
        if (file === undefined) return
        const { meta, image } = await run.screenshot(full, this.signal, undefined, region)
        await file.write(image)
        this.frame = meta.frame
        return
      }
      if (this.setup.single) {
        const saved = { done: false }
        // The saved file holds the window's own pixels, so a shot sized down for the callers is captured again for it.
        const save = file === undefined ? undefined : async (png: Buffer): Promise<void> => {
          if (pngWidth(png) < (region?.width ?? full)) return
          await file.write(png)
          saved.done = true
        }
        this.screenshot = await captureScreenshot(taker, session, run, shown, this.signal, region, save)
        this.frame = this.screenshot.frame
        if (file !== undefined && !saved.done) await file.write((await run.screenshot(full, this.signal, undefined, region)).image)
        return
      }
      const { meta, image } = await run.screenshot(file === undefined ? shown : full, this.signal, undefined, region)
      await file?.write(image)
      this.shots.push(image)
      this.window ??= { width: meta.windowWidth, height: meta.windowHeight }
      this.frame = meta.frame
      if (region !== undefined) this.regions = true
    } catch (error) {
      throw this.failure('shot', error)
    }
  }
}

/**
 * Whether a run's game ended, or closed its connection or exited and is about to: it waits up to
 * `STARTUP_LOG_WINDOW_MS` for the end.
 * @param run - the run.
 * @returns whether the game no longer takes requests.
 */
async function gameEnded(run: GodotRun): Promise<boolean> {
  if (run.connected) return false
  let timer: NodeJS.Timeout | undefined
  await Promise.race([run.whenEnded(), new Promise<void>((resolve) => { timer = setTimeout(resolve, STARTUP_LOG_WINDOW_MS) })])
  clearTimeout(timer)
  return true
}

/**
 * Say a list of files and how many more there are.
 * @param paths - the listed files.
 * @param more - how many more files there are.
 * @returns `a`, `a and b`, `a, b, and c`, or `a, b, and 3 more files`.
 */
function fileList(paths: readonly string[], more: number): string {
  const items = more > 0 ? [...paths, `${more} more ${more === 1 ? 'file' : 'files'}`] : [...paths]
  if (items.length <= 2) return items.join(' and ')
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1) as string}`
}

/**
 * The first line of a result: whether the call started, restarted, or kept the game, and why.
 * @param value - the result value.
 * @returns the line.
 */
function describePlayStart(value: PlayValue): string {
  const name = value.projectName ?? value.projectDir
  const facts = `${name}${value.scene === undefined ? '' : `, scene ${value.scene}`}`
    + `${value.width === undefined || value.height === undefined ? '' : `, window ${value.width}x${value.height}`}.`
  const files = fileList(value.changed ?? [], value.moreChanged ?? 0)
  switch (value.reason) {
    case 'unchanged': return 'The game kept running: no project file changed since it started.'
    case 'kept': return `The game kept running, as restart false asked, without the changes to ${files} since it started.`
    case 'no_game':
    case 'project': return `Started the game. ${facts}`
    case 'not_running': return `Restarted the game: it was not running${value.phase === undefined ? '' : ` (${value.phase})`}. ${facts}`
    case 'stuck': return `Restarted the game: it was still stuck in the frame in which the time limit of an earlier call passed. ${facts}`
    case 'asked': return `Restarted the game, as restart true asked. ${facts}`
    case 'changed': return `Restarted the game: ${files} changed since it started. ${facts}`
    /* v8 ignore next -- the reasons are closed; this retains compile-time exhaustiveness. */
    default: return assertNever(value.reason, 'godot_play start reason')
  }
}

/**
 * A text as a sentence: with its first letter capitalized and a final period.
 * @param text - the text.
 * @returns the sentence.
 */
function sentence(text: string): string {
  const capitalized = `${text.charAt(0).toUpperCase()}${text.slice(1)}`
  return /[.!?]$/u.test(capitalized) ? capitalized : `${capitalized}.`
}

/**
 * The words of a step's action in its line.
 * @param step - the step's result value.
 * @returns the action and what it did, or undefined for a step without an action.
 */
function describeAction(step: StepValue): string | undefined {
  const failed = step.failure?.at === 'action' ? step.failure : undefined
  const failure = failed === undefined ? '' : clip(failed.message, MESSAGE_CHARS)
  switch (step.action) {
    case 'none':
      return undefined
    case 'code':
      // The game's own message names the code and ends with its errors by line, which take no period.
      if (failed !== undefined) return failure.startsWith('the code ') ? `code ${failure.slice('the code '.length)}` : `code: ${sentence(failure)}`
      if (step.valueType === 'Nil') return 'code: returned nothing.'
      return `code: ${step.valueType ?? 'Nil'}: ${clip(JSON.stringify(step.value ?? null), MESSAGE_CHARS)}.`
    case 'events':
      if (failed !== undefined) return `events: ${sentence(failure)}`
      return `events: sent ${step.events ?? 0} ${step.events === 1 ? 'event' : 'events'}.`
    case 'click': {
      const head = `click ${JSON.stringify(step.target ?? '')}`
      const control = step.control
      if (failed === undefined && control !== undefined) {
        return `${head}: ${control.class} ${control.path} at (${Math.round(control.x)}, ${Math.round(control.y)}).`
      }
      const buttons = failed?.buttons === undefined
        ? ''
        : failed.buttons.length === 0 ? ' No buttons are visible.' : ` Visible buttons: ${failed.buttons.map(text => JSON.stringify(text)).join(', ')}.`
      return `${head}: ${sentence(failure)}${buttons}`
    }
    /* v8 ignore next -- the actions are closed; this retains compile-time exhaustiveness. */
    default: return assertNever(step.action, 'godot_play step action')
  }
}

/**
 * The line of a step, with the lines the game printed during it below it.
 * @param number - the step's number, from 1.
 * @param step - the step's result value.
 * @returns the lines.
 */
function describePlayStep(number: number, step: StepValue): string {
  const parts: string[] = []
  const action = describeAction(step)
  if (action !== undefined) parts.push(action)
  const failure = step.failure === undefined ? '' : clip(step.failure.message, MESSAGE_CHARS)
  if (step.waited !== undefined) {
    const seconds = step.waited.seconds.toFixed(2)
    if (step.waited.timedOut) parts.push(`The wait ended at its real-time limit after ${seconds} s of game time.`)
    else parts.push(step.waited.realTime ? `Waited ${seconds} s of real time; the game is paused.` : `Waited ${seconds} s.`)
  }
  if (step.failure?.at === 'wait') parts.push(sentence(failure))
  if (step.shot !== undefined) {
    const label = `Shot ${step.shot.number} ${JSON.stringify(clip(step.shot.label, LABEL_CHARS))}`
    if (step.failure?.at === 'shot') parts.push(`${label} failed: ${sentence(failure)}`)
    else parts.push(step.shot.path === undefined ? `${label}.` : `${label}, saved to ${step.shot.path}.`)
  }
  const lines = [`${number}. ${parts.join(' ')}`.trimEnd()]
  for (const line of step.printed ?? []) lines.push(`   Printed: ${line}`)
  if (step.morePrinted !== undefined) lines.push(`   … and ${step.morePrinted} more printed lines; read them with godot_logs.`)
  return lines.join('\n')
}

/**
 * The steps that did not run, as a sentence ends.
 * @param from - the first step that did not run.
 * @param count - the steps of the call.
 * @returns `step 4 did not run` or `steps 4 to 6 did not run`.
 */
function notRun(from: number, count: number): string {
  return from === count ? `step ${from} did not run` : `steps ${from} to ${count} did not run`
}

/**
 * The line that says why the steps stopped early.
 * @param value - the result value.
 * @returns the line, or an empty string when every step ran.
 */
function describeStop(value: PlayValue): string {
  const count = value.stepCount
  if (value.loadFailed === true) return `A script failed to load, so ${count === 1 ? 'the step' : `the ${count} steps`} did not run.`
  const stop = value.stop
  if (stop === undefined) return ''
  const rest = stop.step < count ? `; ${notRun(stop.step + 1, count)}` : ''
  switch (stop.why) {
    case 'failed':
      return rest === '' ? '' : `The steps stopped at step ${stop.step}${rest}.`
    case 'ended': {
      const phase = stop.phase === undefined ? '' : ` (${stop.phase})`
      return `The game ended during step ${stop.step}${phase}${rest}.${stop.message === undefined ? '' : `\n${stop.message}`}`
    }
    case 'time':
      return `The time limit of ${value.timeoutSeconds} s for the steps passed before step ${stop.step}; ${notRun(stop.step, count)}.`
    /* v8 ignore next -- the stops are closed; this retains compile-time exhaustiveness. */
    default: return assertNever(stop.why, 'godot_play stop')
  }
}

/**
 * The lines of a result about its image.
 * @param value - the result value.
 * @returns the lines, or an empty string for a result without shots.
 */
function describePlayImage(value: PlayValue): string {
  if (value.imagesLeftOut === true) return 'You receive no images in this Session, so this result leaves the shots out; a shot with save is in its file.'
  if (value.screenshot !== undefined) return describeScreenshot(value.screenshot)
  const lines: string[] = []
  if (value.sheetError !== undefined) lines.push(`This result holds no image of the shots: ${value.sheetError}`)
  const sheet = value.sheet
  if (sheet !== undefined) {
    const tile = `${sheet.tileWidth}x${sheet.tileHeight} px of the ${sheet.windowWidth}x${sheet.windowHeight} px window`
    if (sheet.shots === 1) {
      lines.push(`The image shows shot 1 at ${tile}.`)
    } else {
      const shots = sheet.shots === 2 ? 'shots 1 and 2' : `shots 1 to ${sheet.shots}`
      const order = sheet.columns === 1 ? '1 per row, top to bottom' : `${sheet.columns} per row, left to right and top to bottom`
      lines.push(`The image shows ${shots} as numbered tiles, ${order}; each tile is ${tile}.`)
    }
    if (sheet.regions) lines.push('A tile of a shot with region shows only that region.')
    for (const cell of sheet.notDrawn ?? []) lines.push(`Shot ${cell.shot} could not be drawn: ${cell.reason}`)
  }
  return lines.join('\n')
}

/**
 * Text cut to a budget.
 * @param text - the text.
 * @param budget - most characters.
 * @returns the text, or its start and a line that says it was shortened.
 */
function within(text: string, budget: number): string {
  return text.length > budget ? `${text.slice(0, Math.max(0, budget - 30))}\n… (output shortened)` : text
}

/**
 * The tool that tests the game in one call.
 * @param host - plugin operations the tool calls.
 * @param surface - how the callers receive pictures.
 * @returns the definitions, in catalog order.
 */
export function playtestTools(host: GodotToolHost, surface: GodotToolSurface): ToolDefinition[] {
  return [
    defineTool({
      name: 'godot_play',
      description: 'Test the game in one call: restart it when a project file changed since it started, run steps in order, and return each step\'s '
        + 'value and printed lines, the new errors and warnings, and one image that shows every shot as a numbered tile. A step does one of code, '
        + 'events, or click, then waits, then takes its shot; a step that fails stops the rest, and when a script fails to load at the restart no '
        + 'step runs. One shot comes at the window\'s size; more shots share the image, so tiles of a 1280x720 window are 1010 px wide with 2 shots, '
        + '825 with 3, 715 with 4, 584 with 6, 476 with 9, and 357 with 16. The restart keeps the launch options of the last godot_run; without '
        + 'one, the call starts the main scene as godot_run does.',
      parameters: {
        project: {
          type: 'string',
          description: 'Folder containing project.godot, relative to the working directory. Default: the running game\'s project, or the nearest project.godot.',
        },
        steps: { type: 'array', required: true, items: STEP_SCHEMA, description: 'Steps in order.' },
        restart: {
          type: 'boolean',
          description: 'true restarts the game first; false keeps it running, unless it is still stuck in the frame in which an earlier call\'s time '
            + 'limit passed. Default: restart only when a project file changed since the game started, or start it when none runs.',
        },
        timeout_seconds: { type: 'number', description: 'Real seconds for all steps; the steps stop when they pass. Default: 120.' },
      },
      output: {
        schema: PLAY_OUTPUT_SCHEMA,
        render: (_args, value) => {
          const head = [
            describePlayStart(value),
            ...value.issues === undefined || value.issues.length === 0 ? [] : [formatStartupIssues(value.issues, value.moreIssues ?? 0)],
            ...value.steps.map((step, index) => describePlayStep(index + 1, step)),
            describeStop(value),
          ].filter(line => line !== '').join('\n')
          const image = describePlayImage(value)
          const digest = formatDigest(value)
          // The lines about the image and the closing report keep their room: the start line and the steps give way first,
          // down to PLAY_STEPS_MIN_CHARS, and only then is the end of the text cut.
          const room = Math.max(PLAY_STEPS_MIN_CHARS, PLAY_TEXT_BUDGET - image.length - digest.length - 4)
          return [
            ...textResultWithin(PLAY_TEXT_BUDGET, within(head, room), image, digest),
            ...value.screenshot === undefined ? [] : screenshotBlocks(value.screenshot),
            ...value.sheet === undefined ? [] : imageBlocks(value.sheet.image),
          ]
        },
      },
      async execute(args, exec) {
        const steps = checkSteps(args.steps)
        const seconds = args.timeout_seconds ?? PLAY_SECONDS.default
        if (!(seconds >= PLAY_SECONDS.min && seconds <= PLAY_SECONDS.max)) {
          throw new ToolArgsError([`timeout_seconds must be from ${PLAY_SECONDS.min} to ${PLAY_SECONDS.max}.`])
        }
        const saves = steps.flatMap(step => step.shot?.save === undefined ? [] : [step.shot.save])
        const shotCount = steps.filter(step => step.shot !== undefined).length
        const ranges: StepRange[] = []
        let listed: ListedEntries | undefined
        const report = {
          clean: true,
          stepOf: (seq: number) => ranges.find(range => seq > range.from && seq <= range.to)?.step,
          // The errors that code stopped at are in its step's line.
          omit: (entry: GodotLogEntry) => isListedEntry(listed, entry),
        }
        return invoke(host, exec, async (agent, session): Promise<PlayValue> => {
          const project = await host.resolveProject(agent, args.project, exec.signal)
          // A call that fails, is cancelled, or stops before a step leaves no older image under that step's name.
          const files = await namedScreenshotFiles(project, saves)
          // A caller that receives no images still gets the text and the saved files.
          const taker = await surface.pictures(exec, agent)
          const begun = await beginPlay(host, agent, session, project, args.restart, exec.signal)
          const { run } = begun
          let issues: EntryReport | undefined
          if (begun.start !== 'kept') {
            await awaitStartupLogs(run, exec.signal)
            const failure = await endedFailure(run, session)
            if (failure !== undefined) throw restated(failure, `${describePlayStart(startValue(begun, run, steps.length, seconds))}\n${failure.message}`, exec.signal)
            issues = await startupIssues(run, session)
          }
          const base: PlayValue = {
            ...startValue(begun, run, steps.length, seconds),
            ...issues === undefined ? {} : { issues: issues.entries, ...issues.more > 0 ? { moreIssues: issues.more } : {} },
          }
          // A script that only the import step failed to load, such as an editor plugin's, leaves the game itself running.
          if (begun.start !== 'kept' && run.logs.filter(isReportedEntry)
            .some(entry => entry.source !== 'import' && entry.level === 'script_error' && LOAD_FAILURE.test(entry.message))) {
            // The start's list shows the error, so a clean closing report would contradict it.
            report.clean = false
            return { ...base, loadFailed: true }
          }
          const limit = new AbortController()
          const deadline = Date.now() + seconds * 1000
          const timer = setTimeout(() => { limit.abort(new Error(`The time limit of ${seconds} s for the steps passed.`)) }, seconds * 1000)
          const play = new Playthrough({
            run, session, taker, files, single: shotCount === 1, cancelled: exec.signal, limit: limit.signal, seconds, deadline,
          })
          const results: StepValue[] = []
          let stop: PlayValue['stop']
          let printedLeft = CALL_PRINTED_LINES
          try {
            for (const [index, step] of steps.entries()) {
              const number = index + 1
              if (limit.signal.aborted) {
                stop = { step: number, why: 'time' }
                break
              }
              const range: StepRange = { step: number, from: run.logs.lastSeq, to: Number.POSITIVE_INFINITY }
              ranges.push(range)
              const result = await play.step(step)
              range.to = run.logs.lastSeq
              const printed = printedLines(run.logs.filter(entry => entry.seq > range.from && entry.seq <= range.to),
                Math.min(STEP_PRINTED_LINES, printedLeft), STEP_PRINTED_CHARS)
              printedLeft -= printed.lines.length
              results.push({
                ...result,
                ...printed.lines.length === 0 ? {} : { printed: printed.lines },
                ...printed.more === 0 ? {} : { morePrinted: printed.more },
              })
              if (result.failure === undefined) continue
              listed = play.listed
              if (await gameEnded(run)) {
                const view = run.view()
                stop = {
                  step: number,
                  why: 'ended',
                  ...run.terminal ? { phase: view.phase } : {},
                  ...view.message === undefined ? {} : { message: view.message },
                }
              } else {
                stop = { step: number, why: 'failed' }
              }
              break
            }
          } finally {
            clearTimeout(timer)
          }
          // What the game logs after the last step that ran, until this report, belongs to that step.
          const last = ranges.at(-1)
          if (last !== undefined) last.to = Number.POSITIVE_INFINITY
          const shot = results.some(result => result.shot !== undefined)
          return { ...base, steps: results, ...stop === undefined ? {} : { stop }, ...await pictures(play, taker, shot, exec.signal) }
        }, report)
      },
    }),
  ]
}

/**
 * The fields of a result value that say how the call began and what game it plays.
 * @param begun - how the call began.
 * @param run - the game.
 * @param stepCount - the call's steps.
 * @param seconds - the time for the steps.
 * @returns the fields, with no step results yet.
 */
function startValue(begun: PlayStart, run: GodotRun, stepCount: number, seconds: number): PlayValue {
  const view = run.view()
  return {
    start: begun.start,
    reason: begun.reason,
    ...begun.phase === undefined ? {} : { phase: begun.phase },
    ...begun.changed === undefined
      ? {}
      : { changed: [...begun.changed.paths], ...begun.changed.more > 0 ? { moreChanged: begun.changed.more } : {} },
    projectDir: view.projectDir,
    ...view.projectName === undefined ? {} : { projectName: view.projectName },
    ...view.scene === undefined ? {} : { scene: view.scene },
    ...view.width === undefined || view.height === undefined ? {} : { width: view.width, height: view.height },
    stepCount,
    steps: [],
    timeoutSeconds: seconds,
  }
}

/**
 * The image fields of a result: the screenshot of one shot, or the sheet of several, stored for the callers; why the
 * sheet could not be drawn or stored; or that the callers receive no images.
 * @param play - the steps' shots.
 * @param taker - the call's pictures, or undefined when the callers receive no images.
 * @param shot - whether a step that ran had a shot.
 * @param signal - cancellation.
 * @returns the fields.
 */
async function pictures(
  play: Playthrough, taker: ScreenshotTaker | undefined, shot: boolean, signal: AbortSignal,
): Promise<Pick<PlayValue, 'screenshot' | 'sheet' | 'sheetError' | 'imagesLeftOut'>> {
  if (taker === undefined) return shot ? { imagesLeftOut: true } : {}
  if (play.screenshot !== undefined) return { screenshot: play.screenshot }
  const window = play.window
  if (play.shots.length === 0 || window === undefined) return {}
  try {
    const sheet = await drawPlaySheet(play.shots, window.width, window.height)
    const { grid } = sheet
    const image = await taker.store({ data: sheet.data, mediaType: 'image/jpeg', width: grid.width, height: grid.height, name: `godot-play-${play.frame}.jpg` }, signal)
    return {
      sheet: {
        image,
        shots: play.shots.length,
        columns: grid.columns,
        rows: grid.rows,
        tileWidth: grid.cellWidth,
        tileHeight: grid.cellHeight,
        windowWidth: window.width,
        windowHeight: window.height,
        regions: play.regions,
        ...sheet.notDrawn.length === 0 ? {} : { notDrawn: sheet.notDrawn.map(cell => ({ shot: cell.shot, reason: cell.reason })) },
      },
    }
  } catch (error) {
    signal.throwIfAborted()
    return { sheetError: error instanceof Error ? error.message : String(error) }
  }
}
