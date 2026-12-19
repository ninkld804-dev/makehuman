/**
 * The failures of the image tool: each one a `HarnessError` with a stable code, so that a tool result keeps what
 * failed beside the model-facing message.
 * @module @deepseek-ai/dsh-image-generation/src/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/** The codes of the image tool's failures. */
export const IMAGE_ERROR = {
  /** The call was refused before any image was paid for: an argument, a file, or an image it names. */
  refused: 'IMAGE_REFUSED',
  /** WASD Engine is signed out, or the API refused the signed-in account. */
  account: 'IMAGE_ACCOUNT',
  /** The account's AI usage and credits are used up. */
  usageLimit: 'IMAGE_USAGE_LIMIT',
  /** The image service stayed busy. */
  busy: 'IMAGE_BUSY',
  /** The API declined to make the image (HTTP 422), as for Google's safety filters or an answer without an image. */
  declined: 'IMAGE_DECLINED',
  /** WASD Engine, or a server on the way to it, failed to answer the request (HTTP 5xx). */
  unavailable: 'IMAGE_UNAVAILABLE',
  /**
   * Any other failed request: a connection that failed, no answer in the generation's time limit, an answer without an
   * image file, or another refusal of the request.
   */
  request: 'IMAGE_REQUEST',
  /** An image was made, and charged, but could not be saved. */
  notSaved: 'IMAGE_NOT_SAVED',
  /** No image of the call was made, for a reason none of the other codes names, or for several. */
  notMade: 'IMAGE_NOT_MADE',
  /** The data folder could not take a folder for a call's images as generated. */
  dataFolder: 'IMAGE_DATA_FOLDER',
} as const

/** One of {@link IMAGE_ERROR}'s codes. */
export type ImageErrorCode = (typeof IMAGE_ERROR)[keyof typeof IMAGE_ERROR]

/** A failure of the image tool, whose message says what happened and what to do. */
export class ImageGenerationError extends HarnessError {}

/**
 * The code a failure carries: a `HarnessError`'s own, else the code given.
 * @param error - the failure.
 * @param code - the code of a failure without one.
 * @returns the code.
 */
export function codeOf(error: unknown, code: ImageErrorCode): string {
  return error instanceof HarnessError ? error.code : code
}

/**
 * A failure as the tool reports it: a `HarnessError` as it is, anything else as an {@link ImageGenerationError} with its
 * message, the code given, and the failure as its cause.
 * @param error - the failure.
 * @param code - the code of a failure without one.
 * @returns the error to throw.
 */
export function imageError(error: unknown, code: ImageErrorCode): HarnessError {
  if (error instanceof HarnessError) return error
  return new ImageGenerationError(error instanceof Error ? error.message : String(error), code, { cause: error })
}
