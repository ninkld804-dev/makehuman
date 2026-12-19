/**
 * The failure codes of the ElevenLabs tools, each carried by a `HarnessError`, so that a tool result keeps what failed
 * beside the model-facing message.
 * @module @deepseek-ai/dsh-elevenlabs/src/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/** The codes of the ElevenLabs tools' failures. */
export const ELEVENLABS_ERROR = {
  /** The tool refused the call before any request, for an argument or for a file that the call names. */
  argument: 'ELEVENLABS_ARGUMENT',
  /** WASD Engine is signed out, or the API refused the signed-in account (HTTP 401 or 403). */
  account: 'ELEVENLABS_ACCOUNT',
  /** The account's AI usage and credits are used up (HTTP 402). */
  usageLimit: 'ELEVENLABS_USAGE_LIMIT',
  /** ElevenLabs was busy (HTTP 429), or stayed busy until no sound could start. */
  busy: 'ELEVENLABS_BUSY',
  /** ElevenLabs declined the request (HTTP 422), as for a prompt or text that it rejects. */
  declined: 'ELEVENLABS_DECLINED',
  /** WASD Engine, or a server on the way to it, failed to answer the request (HTTP 5xx). */
  unavailable: 'ELEVENLABS_UNAVAILABLE',
  /**
   * Any other failed request: a connection that failed, an answer without audio or with unexpected fields, audio whose
   * download broke off, or another refusal of the request, such as of a voice that does not exist.
   */
  request: 'ELEVENLABS_REQUEST',
  /** No answer came within the time limit of one generation. */
  generationTimeout: 'ELEVENLABS_GENERATION_TIMEOUT',
} as const

/** One of {@link ELEVENLABS_ERROR}'s codes. */
export type ElevenLabsErrorCode = (typeof ELEVENLABS_ERROR)[keyof typeof ELEVENLABS_ERROR]

/**
 * A failure of the ElevenLabs tools other than a failed request, whose message says what happened and what to do, with
 * one of {@link ELEVENLABS_ERROR}'s codes.
 */
export class ElevenLabsError extends HarnessError {}

/**
 * A refusal of the call's arguments, before any request.
 * @param message - what is wrong and what to pass instead.
 * @returns the error, with code `ELEVENLABS_ARGUMENT`.
 */
export function argumentError(message: string): ElevenLabsError {
  return new ElevenLabsError(message, ELEVENLABS_ERROR.argument)
}

/**
 * Run a step that checks the files a call names before any request, such as resolving a path or reading a recording.
 * A failure keeps its message: a `HarnessError` as it is, anything else as an {@link ElevenLabsError} with code
 * `ELEVENLABS_ARGUMENT` and the failure as its cause; a cancelled call ends with its cancellation.
 * @param signal - the call's cancellation.
 * @param step - the check.
 * @returns what the step returns.
 */
export async function checkedFiles<T>(signal: AbortSignal, step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof HarnessError) throw error
    throw new ElevenLabsError(error instanceof Error ? error.message : String(error), ELEVENLABS_ERROR.argument, { cause: error })
  }
}
