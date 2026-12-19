/**
 * Failure codes of MCP tool results, a WASD Engine extension: a server may name
 * the code of an `isError` result's failure in the result's `_meta` under
 * {@link FAILURE_CODE_META_KEY}, as the Blender, GIMP, and SuperCollider
 * servers do with `WORKER_TIMEOUT` or `SCRIPT_ERROR`. The call then fails with
 * a {@link McpToolFailure} that carries the code, instead of an `McpToolError`
 * with `MCP_TOOL_ERROR`, so the tool result's error info names it. A code is a
 * capital letter followed by at most 63 capital letters, digits, and
 * underscores; the codes the harness gives cancelled calls are not taken, since
 * only the harness decides that a call was cancelled. A binding that redacts
 * secrets rebuilds error results from their redacted text; the rebuilt result
 * keeps the code only when redacting leaves it unchanged.
 *
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH } from '@deepseek-ai/dsh-tools'

/** Key, in an `isError` tool result's `_meta`, of the failure's code. */
export const FAILURE_CODE_META_KEY = 'io.github.wasdengine/failure'

/** The codes a server may name. */
const FAILURE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u

/** Failure of an MCP tool call whose server named the failure's code; the message is the result's text. */
export class McpToolFailure extends HarnessError {
  constructor(message: string, code: string) {
    super(message, code)
    this.name = 'McpToolFailure'
  }
}

/**
 * The `_meta` of an `isError` result that a redacting binding rebuilds: the code
 * the result names, when redacting leaves it unchanged, so it holds no secret.
 * @param meta - the result's `_meta`, if any.
 * @param redact - the binding's redaction of secret values.
 * @returns the fields to spread into the rebuilt result: `_meta` with the code
 * alone, or none.
 */
export function redactedFailureMeta(
  meta: { readonly [key: string]: unknown } | undefined,
  redact: (text: string) => string,
): { _meta?: { [FAILURE_CODE_META_KEY]: string } } {
  const code = meta?.[FAILURE_CODE_META_KEY]
  return typeof code === 'string' && redact(code) === code ? { _meta: { [FAILURE_CODE_META_KEY]: code } } : {}
}

/**
 * The failure of an `isError` result whose `_meta` names its code.
 * @param meta - the result's `_meta`, if any.
 * @param text - the result's text, which becomes the failure's message.
 * @returns the failure, or undefined when `_meta` names no code that a server may name.
 */
export function namedFailure(meta: { readonly [key: string]: unknown } | undefined, text: string): McpToolFailure | undefined {
  const code = meta?.[FAILURE_CODE_META_KEY]
  if (typeof code !== 'string' || !FAILURE_CODE.test(code) || code === TOOL_ABORTED || code === TOOL_ABORTED_BEFORE_DISPATCH) return undefined
  return new McpToolFailure(text, code)
}
