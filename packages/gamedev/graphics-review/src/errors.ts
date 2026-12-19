/**
 * The codes of `graphics_review`'s expected failures. Each failure is a `HarnessError` with one of these codes, so the
 * Session's tool result records its class and code beside the message for the agent:
 * - `GRAPHICS_REVIEW_ARGUMENT`: an argument the tool cannot use: a blank `subject` or `work`, a relative image path
 *   from a call without a Session, or a network path.
 * - `GRAPHICS_REVIEW_LIMIT`: a third review of one piece of work, refused before any request.
 * - `GRAPHICS_REVIEW_IMAGE`: an image file the review cannot read, the `UnreadableImage` class.
 * - `GRAPHICS_REVIEW_FAILED`: a review the account's route could not make, the `ReviewFailure` class.
 * @module @deepseek-ai/dsh-graphics-review/src/errors
 */

/** The code of each expected failure; the module documentation gives each one's meaning. */
export const GRAPHICS_REVIEW_ERROR = {
  argument: 'GRAPHICS_REVIEW_ARGUMENT',
  limit: 'GRAPHICS_REVIEW_LIMIT',
  image: 'GRAPHICS_REVIEW_IMAGE',
  review: 'GRAPHICS_REVIEW_FAILED',
} as const
