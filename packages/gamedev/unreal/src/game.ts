/**
 * The Session's running Unreal game, which the Game tab shows: starting it, keeping it or starting it again when the
 * project changed, and running code in it.
 * @module @deepseek-ai/dsh-unreal/src/game
 */
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GodotRun, GodotRunRequest, GodotSession } from '@deepseek-ai/dsh-godot'
import { z } from 'zod'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { changedFiles, type UnrealProject } from './project.ts'

/** The operations of the Godot plugin that run another engine's game. */
export type GameRuns = Pick<Context['godot'], 'session' | 'startGame' | 'stopGame'>

/** How long a game that closed its connection may take to end before a failure reports it as it is, in milliseconds. */
const END_WAIT_MS = 3000

const CodeReply = z.object({ value: z.json(), output: z.array(z.string()), error: z.string().optional() })

/** What code in the game returned. */
export type CodeReply = z.infer<typeof CodeReply>

/**
 * The Session's Unreal game.
 * @param session - the Session's game state.
 * @returns the current or most recent game, or undefined when it has none or another engine's.
 */
export function unrealGame(session: GodotSession): GodotRun | undefined {
  return session.run?.runtimeKind === 'unreal' ? session.run : undefined
}

/**
 * The Session's running Unreal game.
 * @param session - the Session's game state.
 * @returns the game.
 * @throws {UnrealError} `UNREAL_NOT_RUNNING` when none runs.
 */
export function runningGame(session: GodotSession): GodotRun {
  const run = unrealGame(session)
  if (run?.connected !== true) throw new UnrealError('No Unreal game is running. Start it with unreal_run.', UNREAL_ERROR.notRunning)
  return run
}

/**
 * The failure of a request to a game: why the game ended when it did, and the request's own error otherwise.
 * @param run - the game.
 * @param error - what the request threw.
 * @returns the error to report.
 */
export async function gameFailure(run: GodotRun, error: unknown): Promise<unknown> {
  if (!run.connected) await Promise.race([run.whenEnded(), delay(END_WAIT_MS, undefined, { ref: false })])
  if (!run.terminal) return error
  const { message } = run.view()
  return new UnrealError(message ?? 'The game ended.', UNREAL_ERROR.notRunning, { cause: error })
}

/**
 * Start or restart the Session's game and wait until its map shows the first frame.
 * @param runs - runs the game.
 * @param agent - the Session's live Agent.
 * @param request - the project, the map, and the picture.
 * @param signal - cancellation of the wait; the game goes on.
 * @returns the running game.
 * @throws {UnrealError} `UNREAL_NOT_RUNNING` with the reason when it did not start, or the preparation's error.
 */
export async function startGame(runs: GameRuns, agent: Agent, request: GodotRunRequest, signal: AbortSignal): Promise<GodotRun> {
  const run = await runs.startGame(agent, 'unreal', request, signal)
  try {
    await run.wait({ frames: 1 }, signal)
  } catch (error) {
    signal.throwIfAborted()
    throw await gameFailure(run, error)
  }
  return run
}

/** How a call that tests the game got it. */
export interface PlayedGame {
  /** The running game. */
  readonly run: GodotRun
  /** Whether the call started it, and why: undefined for a game that went on. */
  readonly started?: 'no_game' | 'ended' | 'asked' | 'changed'
  /** The project's files that changed since the game started, when it started again or went on because of `restart`. */
  readonly changed: readonly string[]
}

/**
 * Get the Session's game for a test: the running one, started again when the project's files changed since it started.
 * @param runs - runs the game.
 * @param agent - the Session's live Agent.
 * @param project - the project to play.
 * @param restart - true starts it again, and false keeps it although files changed; undefined decides by the files.
 * @param signal - cancellation.
 * @returns the running game and how the call got it.
 */
export async function playedGame(
  runs: GameRuns, agent: Agent, project: UnrealProject, restart: boolean | undefined, signal: AbortSignal,
): Promise<PlayedGame> {
  const current = unrealGame(runs.session(agent))
  if (current === undefined || current.project.dir !== project.dir) {
    return { run: await startGame(runs, agent, { project: project.dir }, signal), started: 'no_game', changed: [] }
  }
  const { launch, muted } = current.view()
  const again = async (started: 'ended' | 'asked' | 'changed', changed: readonly string[]): Promise<PlayedGame> => ({
    run: await startGame(runs, agent, { ...launch, project: project.dir, muted }, signal),
    started,
    changed,
  })
  if (!current.connected) return await again('ended', [])
  if (restart === true) return await again('asked', [])
  // A connected game has a process.
  const changed = await changedFiles(project, current.spawnedAt as number, signal)
  return changed.length > 0 && restart === undefined ? await again('changed', changed) : { run: current, changed }
}

/**
 * Run Python code in the game.
 * @param run - the game.
 * @param code - the code, in which `unreal` is the engine's module and `world` the game's world; its last expression is
 *   its value.
 * @param timeoutMs - the deadline.
 * @param signal - cancellation of the wait.
 * @returns the value, what the code printed, and the error that ended it.
 */
export async function runGamePython(run: GodotRun, code: string, timeoutMs: number, signal: AbortSignal): Promise<CodeReply> {
  return CodeReply.parse((await run.runCode(code, undefined, timeoutMs, signal)).value)
}

/**
 * Run a console command in the game.
 * @param run - the game.
 * @param command - the command, such as `stat unit`.
 * @param signal - cancellation of the wait.
 * @returns what the command printed, and why it was refused.
 */
export async function runConsole(run: GodotRun, command: string, signal: AbortSignal): Promise<CodeReply> {
  return CodeReply.parse((await run.evaluate(command, undefined, signal)).value)
}
