/**
 * The tools that make a project and run, test, and stop its game: `unreal_project`, `unreal_run`, `unreal_play`,
 * `unreal_logs`, and `unreal_stop`.
 * @module @deepseek-ai/dsh-unreal/src/game-tools
 */
import { resolve } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GodotRunPhase, GodotSession } from '@deepseek-ai/dsh-godot'
import { ATTACHED_IMAGE_SCHEMA } from '@deepseek-ai/dsh-game-mcp/kit'
import { defineTool, ToolContextUnavailableError, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { UnrealEditors } from './editor.ts'
import { argumentError, UnrealError } from './errors.ts'
import { playedGame, startGame, unrealGame, type GameRuns } from './game.ts'
import type { ReadyUnreal } from './installation.ts'
import { runEngineName } from './own-build.ts'
import { attachShots, imageBlocks, takeShot, type PictureSurface } from './pictures.ts'
import { checkSteps, pictureSize, playSteps, STEP_RESULT_SCHEMA, STEP_SCHEMA } from './play.ts'
import { checkMap, projectMaps, readProject, type UnrealProject } from './project.ts'
import { clip, formatGameIssues, GAME_ISSUES_SCHEMA, takeIssues } from './report.ts'
import { createProject, TEMPLATES, type TemplateName } from './templates.ts'

/** The operations of the plugin that the tools call. */
export interface UnrealHost {
  /** Runs the games. */
  readonly runs: GameRuns
  /** The windowless editors. */
  readonly editors: UnrealEditors
  /**
   * The engine and WASD Engine's plugin for it.
   * @param signal - cancellation of the wait.
   * @returns both, once they are ready.
   */
  readonly require: (signal: AbortSignal) => Promise<ReadyUnreal>
  /**
   * The folder that a Session's relative paths start at.
   * @param agent - the Session's live Agent.
   * @param signal - cancellation.
   * @returns the absolute folder.
   */
  readonly folder: (agent: Agent, signal: AbortSignal) => Promise<string>
  /**
   * Find the project that a call names.
   * @param agent - the Session's live Agent.
   * @param requested - the `project` argument.
   * @param signal - cancellation.
   * @returns the project.
   */
  readonly project: (agent: Agent, requested: string | undefined, signal: AbortSignal) => Promise<UnrealProject>
  /**
   * Package a project's game for this computer's system.
   * @param project - the project.
   * @param options - the configuration, and the folder for the game; undefined puts it beside the project's.
   * @param signal - cancellation.
   * @returns the absolute app or program that starts the game.
   */
  readonly package: (
    project: UnrealProject, options: { readonly configuration: 'shipping' | 'development'; readonly folder: string | undefined }, signal: AbortSignal,
  ) => Promise<string>
}

/** The `project` argument of every tool. */
export const PROJECT = {
  type: 'string',
  description: 'Folder that holds the .uproject file, relative to the working directory. Default: the nearest one.',
} as const

/** Seconds that the steps of a play call may take. */
const PLAY_SECONDS = { fallback: 120, min: 5, max: 600 } as const

/** Most log entries of one read. */
const LOG_ENTRIES = { fallback: 50, max: 500 } as const

/** Most characters of one log entry. */
const ENTRY_CHARS = 1000

/** Most changed files that a result names. */
const CHANGED_LISTED = 5

/** The phases of a game's run, in words. */
const PHASES = {
  preparing: 'is getting ready',
  importing: 'is getting ready',
  starting: 'is starting',
  running: 'is running',
  paused: 'is paused',
  exited: 'has ended',
  crashed: 'has crashed',
  failed: 'did not start',
} as const satisfies Record<GodotRunPhase, string>

/** Why a play call started the game, in words. */
const STARTED = {
  no_game: 'Started the game.',
  ended: 'Started the game again, since it had ended.',
  asked: 'Restarted the game.',
  changed: 'Restarted the game',
} as const

/** What a play call did before its steps. */
function describeStart(started: keyof typeof STARTED | undefined, changed: readonly string[]): string[] {
  if (started === 'changed') return [`${STARTED.changed}: ${changedList(changed)} changed since it started.`]
  if (started !== undefined) return [STARTED[started]]
  return changed.length === 0 ? [] : [`The game still runs without the changes to ${changedList(changed)}.`]
}

/**
 * The live Agent of a call.
 * @param exec - the call.
 * @returns the Agent.
 * @throws {ToolContextUnavailableError} for a call without one.
 */
export function agentOf(exec: ToolRunContext): Agent {
  if (exec.agent === undefined) throw new ToolContextUnavailableError('The Unreal tools need a Session.')
  return exec.agent
}

/**
 * Join the parts of a result that say something.
 * @param parts - the parts; an empty one is left out.
 * @returns one text block, with an empty line between the parts.
 */
export function textBlock(...parts: readonly string[]): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: parts.filter(part => part !== '').join('\n\n') }]
}

/** Run a call on the Session's game, and add the new errors and warnings to the message of one that fails. */
async function onGame<T>(host: UnrealHost, exec: ToolRunContext, body: (agent: Agent, session: GodotSession) => Promise<T>): Promise<T> {
  const agent = agentOf(exec)
  const session = host.runs.session(agent)
  try {
    return await body(agent, session)
  } catch (error) {
    exec.signal.throwIfAborted()
    const issues = formatGameIssues(takeIssues(session))
    if (issues === '' || !(error instanceof UnrealError)) throw error
    throw new UnrealError(`${error.message}\n\n${issues}`, error.code, { cause: error })
  }
}

/**
 * Count things in words.
 * @param count - how many.
 * @param one - the words for one.
 * @param more - the words for any other number.
 * @returns the number and the words.
 */
export function counted(count: number, one: string, more: string): string {
  return `${count} ${count === 1 ? one : more}`
}

/**
 * Say how many calls or steps a failed one before them kept from running.
 * @param left - how many.
 * @param noun - what they are, such as `step`.
 * @returns one line, or none when all ran.
 */
export function notRun(left: number, noun: string): string[] {
  return left === 0 ? [] : [`${counted(left, noun, `${noun}s`)} did not run.`]
}

function changedList(files: readonly string[]): string {
  const more = files.length - CHANGED_LISTED
  return `${files.slice(0, CHANGED_LISTED).join(', ')}${more > 0 ? `, and ${more} more` : ''}`
}

/**
 * The tools that make a project and run, test, and stop its game.
 * @param host - plugin operations.
 * @param surface - how the callers receive pictures.
 * @returns the definitions, in catalog order.
 */
export function gameTools(host: UnrealHost, surface: PictureSurface): ToolDefinition[] {
  return [
    defineTool({
      name: 'unreal_project',
      description: 'Create an Unreal Engine project from one of Epic\'s templates, with its playable level, characters, and input already set up. Start every new '
        + 'Unreal game this way, then change it with unreal_edit and unreal_python.',
      parameters: {
        name: { type: 'string', required: true, description: 'Project name: a letter, then letters, digits, or _, at most 20 characters.' },
        template: {
          type: 'string',
          required: true,
          enum: Object.keys(TEMPLATES) as TemplateName[],
          description: 'What the game starts from: first_person and third_person have a character with a camera, top_down a character that walks where the '
            + 'player clicks, vehicle a car, and blank an empty open world.',
        },
        variant: {
          type: 'string',
          description: 'A genre for the template, whose level the game then opens: ArenaShooter or SurvivalHorror for first_person; Combat, Platforming, or '
            + 'SideScroller for third_person; Strategy or TwinStick for top_down; Timetrial or Offroad for vehicle. Default: none.',
        },
        cpp: { type: 'boolean', description: 'Write the game in C++ instead of Blueprints alone; its templates hold every variant. Default: false.' },
        project: { type: 'string', description: 'Folder for the project, which holds no project yet, relative to the working directory. Default: the working directory.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            file: { type: 'string', required: true, description: 'The absolute .uproject file.' },
            map: { type: 'string', description: 'The map that the game opens.' },
            others: { type: 'array', required: true, items: { type: 'string' }, description: 'The project\'s other maps.' },
          },
        },
        render: (_args, { file, map, others }) => textBlock([
          `Created ${file}.`,
          ...map === undefined ? [] : [`Its game opens ${map}.`],
          ...others.length === 0 ? [] : [`Its other maps: ${others.join(', ')}.`],
          'Run it with unreal_run.',
        ].join(' ')),
      },
      async execute(args, exec) {
        const folder = resolve(await host.folder(agentOf(exec), exec.signal), args.project ?? '.')
        const { engine } = await host.require(exec.signal)
        const { name, template, variant, cpp = false } = args
        const file = await createProject(engine, { name, template, variant, cpp, folder }, exec.signal)
        const { dir, map } = await readProject(file)
        const others = (await projectMaps(dir, exec.signal)).filter(other => other !== map)
        return { file, ...map === undefined ? {} : { map }, others }
      },
    }),
    defineTool({
      name: 'unreal_run',
      description: 'Start the Unreal project\'s game, or restart it, in the Game tab, where the user watches and plays it. Compiles the project\'s C++ code first. '
        + 'The first start of a project takes minutes while Unreal compiles shaders; later ones take seconds. Test with unreal_play afterwards.',
      parameters: {
        project: PROJECT,
        map: { type: 'string', description: 'Map to open instead of the project\'s default, such as /Game/Maps/Level1.' },
        width: { type: 'integer', description: 'Width of the game\'s picture in pixels; give height too. Default: 1280.' },
        height: { type: 'integer', description: 'Height of the picture. Default: 720.' },
        muted: { type: 'boolean', description: 'Run without sound. Default: usually true; false lets the user hear the game.' },
        args: { type: 'array', items: { type: 'string' }, description: 'Command-line options for the game, such as -ExecCmds=stat fps.' },
        wait: { type: 'number', description: 'Seconds of game time to let pass before the picture.' },
        shot: { type: 'boolean', description: 'Take a picture once the game runs, after wait.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            project: { type: 'string', required: true },
            map: { type: 'string' },
            width: { type: 'integer', required: true },
            height: { type: 'integer', required: true },
            engine: { type: 'string', required: true },
            muted: { type: 'boolean', required: true },
            image: ATTACHED_IMAGE_SCHEMA,
            ...GAME_ISSUES_SCHEMA,
          },
        },
        render: (_args, value) => [
          ...textBlock(
            `${value.project} runs in ${value.engine}${value.map === undefined ? '' : `, map ${value.map}`}, at ${value.width}x${value.height}${value.muted ? ', muted' : ''}.`,
            formatGameIssues(value),
          ),
          ...imageBlocks(value.image),
        ],
      },
      async execute(args, exec) {
        const { wait = 0, width, height } = args
        if ((width === undefined) !== (height === undefined)) throw argumentError('Give width and height together.')
        if (!(wait >= 0 && wait <= PLAY_SECONDS.fallback)) throw argumentError(`wait must be from 0 to ${PLAY_SECONDS.fallback} seconds.`)
        const map = args.map === undefined ? undefined : checkMap(args.map)
        return await onGame(host, exec, async (agent, session) => {
          const project = await host.project(agent, args.project, exec.signal)
          const keep = args.shot === true ? await surface.pictures(exec) : undefined
          const ready = await host.require(exec.signal)
          const run = await startGame(host.runs, agent, {
            project: project.dir,
            ...map === undefined ? {} : { scene: map },
            ...width === undefined ? {} : { width },
            ...height === undefined ? {} : { height },
            ...args.muted === undefined ? {} : { muted: args.muted },
            ...args.args === undefined ? {} : { args: args.args },
          }, exec.signal)
          if (wait > 0) await run.wait({ seconds: wait }, exec.signal)
          const image = keep === undefined ? undefined : await attachShots([await takeShot(run, pictureSize(run), 1, exec.signal)], keep)
          const view = run.view()
          return {
            project: project.name,
            ...view.scene === undefined ? {} : { map: view.scene },
            ...pictureSize(run),
            // Epic's license asks a fork of Unreal Engine to say so where it tells its version.
            engine: runEngineName(ready.engine, run.godotVersion as string),
            muted: view.muted,
            ...image === undefined ? {} : { image },
            ...takeIssues(session),
          }
        })
      },
    }),
    defineTool({
      name: 'unreal_play',
      description: 'Test the Unreal game in one call: start it, or restart it when the project\'s files changed, run steps in order as a player and as code, '
        + 'and return each step\'s value, the new errors and warnings, and one picture of all shots as numbered tiles. A failed step ends the call. '
        + 'Test a whole feature per call: set up a state with python, act with events, wait, and take a shot.',
      parameters: {
        project: PROJECT,
        steps: { type: 'array', required: true, items: STEP_SCHEMA, description: 'Steps in order; each does one of events, python, or console, then waits, then takes its shot.' },
        restart: { type: 'boolean', description: 'true restarts the game first, and false keeps it. Default: restart when files changed.' },
        timeout_seconds: { type: 'number', description: `Real seconds for all steps. Default: ${PLAY_SECONDS.fallback}.` },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            started: { type: 'string', enum: ['no_game', 'ended', 'asked', 'changed'], description: 'Why the call started the game; absent when it went on.' },
            changed: { type: 'array', required: true, items: { type: 'string' }, description: 'Project files that changed since the game started.' },
            steps: { type: 'array', required: true, items: STEP_RESULT_SCHEMA },
            left: { type: 'integer', required: true, description: 'Steps that did not run.' },
            image: ATTACHED_IMAGE_SCHEMA,
            ...GAME_ISSUES_SCHEMA,
          },
        },
        render: (_args, value) => [
          ...textBlock(
            [
              ...describeStart(value.started, value.changed),
              ...value.steps.map((step, index) => [
                `${index + 1}. ${step.label ?? 'Step'}: ${step.error === undefined ? 'done' : 'failed'}${step.shot === undefined ? '' : `, shot ${step.shot}`}`,
                ...step.value === undefined ? [] : [`   value ${step.value}`],
                ...step.printed.map(line => `   | ${line}`),
                ...step.error === undefined ? [] : [step.error.replace(/^/gmu, '   ')],
              ].join('\n')),
              ...notRun(value.left, 'step'),
            ].join('\n'),
            formatGameIssues(value) || 'No new errors or warnings.',
          ),
          ...imageBlocks(value.image),
        ],
      },
      async execute(args, exec) {
        const seconds = args.timeout_seconds ?? PLAY_SECONDS.fallback
        if (!(seconds >= PLAY_SECONDS.min && seconds <= PLAY_SECONDS.max)) {
          throw argumentError(`timeout_seconds must be from ${PLAY_SECONDS.min} to ${PLAY_SECONDS.max}.`)
        }
        checkSteps(args.steps)
        return await onGame(host, exec, async (agent, session) => {
          const project = await host.project(agent, args.project, exec.signal)
          const keep = await surface.pictures(exec)
          const { run, started, changed } = await playedGame(host.runs, agent, project, args.restart, exec.signal)
          const play = { run, pictures: keep !== undefined, deadline: Date.now() + seconds * 1000, cancelled: exec.signal }
          const { results, shots } = await playSteps(play, args.steps)
          const [first, ...rest] = shots
          const image = first === undefined || keep === undefined ? undefined : await attachShots([first, ...rest], keep)
          return {
            ...started === undefined ? {} : { started },
            changed: [...changed],
            steps: results,
            left: args.steps.length - results.length,
            ...image === undefined ? {} : { image },
            ...takeIssues(session),
          }
        })
      },
    }),
    defineTool({
      name: 'unreal_logs',
      description: 'Read the log of the Unreal game: what Blueprints and the project\'s own code printed, errors, and warnings. unreal_run and unreal_play already '
        + 'report new errors and warnings. Without since, returns the entries after the ones you last read.',
      parameters: {
        since: { type: 'integer', description: 'Return the entries after this cursor, which an earlier read returned as next; 0 starts at the beginning.' },
        level: { type: 'string', enum: ['all', 'warning', 'error'], description: 'Least severity. Default: all.' },
        limit: { type: 'integer', description: `Most entries, at most ${LOG_ENTRIES.max}. Default: ${LOG_ENTRIES.fallback}.` },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            entries: {
              type: 'array',
              required: true,
              items: {
                type: 'object', additionalProperties: false, properties: { level: { type: 'string', required: true }, message: { type: 'string', required: true } },
              },
            },
            next: { type: 'integer', required: true },
            state: { type: 'string', required: true, enum: Object.keys(PHASES) as GodotRunPhase[], description: 'The game\'s state.' },
          },
        },
        render: (_args, value) => textBlock(
          value.entries.length === 0 ? 'No new entries.' : value.entries.map(({ level, message }) => `${level === 'stdout' ? 'printed' : level}: ${message}`).join('\n'),
          `The game ${PHASES[value.state]}. Read on with since ${value.next}.`,
        ),
      },
      execute(args, exec) {
        const session = host.runs.session(agentOf(exec))
        const run = unrealGame(session)
        if (run === undefined) throw argumentError('This Session has run no Unreal game yet. Start one with unreal_run.')
        const { level = 'all', limit = LOG_ENTRIES.fallback } = args
        if (!(limit >= 1 && limit <= LOG_ENTRIES.max)) throw argumentError(`limit must be from 1 to ${LOG_ENTRIES.max}.`)
        const { entries, next } = run.logs.after(args.since ?? session.logCursor, limit, ({ level: entry }) =>
          level === 'all' || (entry !== 'stdout' && entry !== 'stderr' && (level === 'warning' || entry !== 'warning')))
        session.logCursor = next
        return Promise.resolve({
          entries: entries.map(entry => ({ level: entry.level, message: clip(entry.message, ENTRY_CHARS) })),
          next,
          state: run.view().phase,
        })
      },
    }),
    defineTool({
      name: 'unreal_stop',
      description: 'Stop the running Unreal game, and with editor true also the windowless editor that unreal_edit and unreal_python keep for the next call.',
      parameters: {
        project: PROJECT,
        editor: { type: 'boolean', description: 'Also end the project\'s windowless editor, such as before the user opens the project in Unreal Editor. Default: false.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { game: { type: 'boolean', required: true }, editor: { type: 'boolean', required: true } },
        },
        render: (_args, value) => {
          const stopped = [...value.game ? ['the game'] : [], ...value.editor ? ['the editor'] : []]
          return textBlock(stopped.length === 0 ? 'Nothing was running.' : `Stopped ${stopped.join(' and ')}.`)
        },
      },
      async execute(args, exec) {
        const agent = agentOf(exec)
        const game = unrealGame(host.runs.session(agent))?.terminal === false
        if (game) await host.runs.stopGame(agent)
        const editor = args.editor === true && await host.editors.stop((await host.project(agent, args.project, exec.signal)).file)
        return { game, editor }
      },
    }),
  ]
}
