/**
 * The failure codes of the Godot plugin, each carried by a `HarnessError`, so that a tool result keeps what failed beside
 * the model-facing message; the error of a failure that no class of its own names; and the restated failure that keeps
 * its code.
 * @module @deepseek-ai/dsh-godot/src/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/**
 * The codes of the Godot plugin's failures, besides the `RUNTIME_*` codes of a runtime that does not resolve or install.
 */
export const GODOT_ERROR = {
  /** Code that the game ran stopped at an error: the agent's own code failed, as `execute_python` code that raises does. */
  script: 'SCRIPT_ERROR',
  /** Starting a run would exceed the number of games that may run at once. */
  tooManyRuns: 'GODOT_TOO_MANY_RUNS',
  /** The computer has too little memory available to start a Godot process; the app servers' workers use the same code. */
  lowMemory: 'LOW_MEMORY',
  /** The game sent nothing for the request time limit while requests waited, so its whole process had stopped and the run ended. */
  notResponding: 'GODOT_NOT_RESPONDING',
  /** The game spent the busy time limit in one frame without finishing it. */
  busyFrame: 'GODOT_BUSY_FRAME',
  /** The game did not answer one request within the request time limit, or refused it because its own time limit passed. */
  requestTimeout: 'GODOT_REQUEST_TIMEOUT',
  /** The game refused a request. */
  requestRefused: 'GODOT_REQUEST_REFUSED',
  /** The game that a call started ended before the call could use it. */
  gameEnded: 'GODOT_GAME_ENDED',
  /** No game takes the request: none ran in the Session, it is starting or stopping, or it ended. */
  notRunning: 'GODOT_NOT_RUNNING',
  /** The tools refused the call for an argument, such as an input event, a number outside its range, or a file it names. */
  argument: 'GODOT_ARGUMENT',
  /** No usable project for the request: no `project.godot`, or a C# project, which the Godot runtime cannot run. */
  project: 'GODOT_PROJECT',
  /** No Godot runtime resolves on this computer. */
  unavailable: 'GODOT_UNAVAILABLE',
  /** A headless script request that cannot run. */
  scriptNotRun: 'GODOT_SCRIPT_NOT_RUN',
  /** A script check that could not run or ended before reporting every script. */
  checkFailed: 'GODOT_CHECK_FAILED',
  /** A recording of the game that failed. */
  recordingFailed: 'GODOT_RECORDING_FAILED',
  /** An export that produced no playable build. */
  exportFailed: 'GODOT_EXPORT_FAILED',
  /** Export templates that cannot be downloaded or set up. */
  exportTemplate: 'GODOT_EXPORT_TEMPLATE',
  /** An Android toolchain that is missing or unusable. */
  androidToolchain: 'GODOT_ANDROID_TOOLCHAIN',
  /** A Web check that could not run or produced no result. */
  webCheckFailed: 'GODOT_WEB_CHECK_FAILED',
} as const

/** A code of {@link GODOT_ERROR}. */
export type GodotErrorCode = (typeof GODOT_ERROR)[keyof typeof GODOT_ERROR]

/** A failure of the Godot tools that no class of its own names, with one of the {@link GODOT_ERROR} codes. */
export class GodotError extends HarnessError {
  declare readonly code: GodotErrorCode
}

/**
 * The failure of a call that the Godot tools refuse for an argument.
 * @param message - what the model should change.
 * @returns a {@link GodotError} with the code `GODOT_ARGUMENT`.
 */
export function argumentError(message: string): GodotError {
  return new GodotError(message, GODOT_ERROR.argument)
}

/**
 * A failure with a new message that keeps its code: a `HarnessError` of the failure's code, or an `Error` for a failure
 * without one, either with the failure as its cause. The call's cancellation, its signal's reason or an `AbortError`,
 * comes back as it is, so that the call still ends as cancelled.
 * @param error - the failure.
 * @param message - the new message, such as the failure's own with more text.
 * @param signal - the call's cancellation.
 * @returns the failure to throw.
 */
export function restated(error: unknown, message: string, signal: AbortSignal): unknown {
  if ((signal.aborted && error === signal.reason) || (error instanceof Error && error.name === 'AbortError')) return error
  return error instanceof HarnessError ? new HarnessError(message, error.code, { cause: error }) : new Error(message, { cause: error })
}
