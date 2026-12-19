/**
 * The failures of the Unreal tools: one error class whose message tells the agent or the user what to do, and whose
 * code tells programs which kind of failure it is.
 * @module @deepseek-ai/dsh-unreal/src/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/** The codes of {@link UnrealError}. */
export const UNREAL_ERROR = {
  /** A call's arguments cannot be used. */
  argument: 'UNREAL_ARGUMENT',
  /** Unreal Engine is not installed, not ready yet, or cannot run on this computer. */
  unavailable: 'UNREAL_UNAVAILABLE',
  /** No usable Unreal project, or one that cannot be created. */
  project: 'UNREAL_PROJECT',
  /** The project's code did not compile, or the game was not packaged. */
  build: 'UNREAL_BUILD',
  /** The windowless editor did not start, ended, or refused a request. */
  editor: 'UNREAL_EDITOR',
  /** No Unreal game of the Session runs, or it ended while it started. */
  notRunning: 'UNREAL_NOT_RUNNING',
} as const

/** One of the {@link UNREAL_ERROR} codes. */
export type UnrealErrorCode = typeof UNREAL_ERROR[keyof typeof UNREAL_ERROR]

/** A failure of an Unreal tool; its message says what went wrong and what to do about it. */
export class UnrealError extends HarnessError {
  declare readonly code: UnrealErrorCode
}

/**
 * The failure of a call whose arguments cannot be used.
 * @param message - which argument is wrong, and how.
 * @returns the error.
 */
export function argumentError(message: string): UnrealError {
  return new UnrealError(message, UNREAL_ERROR.argument)
}
