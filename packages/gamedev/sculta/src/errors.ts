/**
 * The expected failures of the Sculta tools. `ScultaError` is the plugin's class, so a tool result records it with a
 * code that names what comes next:
 * - `SCULTA_UNSUPPORTED_PLATFORM`: the release manifest lists no Sculta build for this operating system and processor;
 *   set `binaryPath` to a Sculta executable built for it.
 * - `SCULTA_PLATFORM_UNAVAILABLE`: the plugin pins no SHA-256 for this platform's build yet, so nothing downloads or runs
 *   there; set `binaryPath` to a Sculta executable built for it.
 * - `SCULTA_RUNTIME_MANIFEST`: the release manifest cannot be used: it is not valid, names another runtime version,
 *   upstream commit, or SHA-256 than the plugin pins, or lists a URL that is not https.
 * - `SCULTA_DOWNLOAD_FAILED`: Sculta could not be downloaded, because the network or the server failed; nothing was
 *   installed, so try again later.
 * - `SCULTA_INTEGRITY`: the download or the installed executable has a size or SHA-256 other than the manifest
 *   declares; nothing was installed, or the damaged executable was removed.
 * - `SCULTA_DISK_FAILED`: a file or folder of the install, a script, or a result could not be made, read, written, or
 *   moved; `cause` holds the file system's error.
 * - `SCULTA_START_FAILED`: the Sculta executable could not start, as when `binaryPath` names no executable.
 * - `SCULTA_SCRIPT_FAILED`: Sculta ran and refused the script, a file, or an output (exit code 1); the message holds
 *   Sculta's own text, which names the line.
 * - `SCULTA_STRICT_FAILED`: strict evaluation rejected the result as not watertight, or as an approximate Boolean (exit
 *   code 3); the message holds Sculta's report. No output was written.
 * - `SCULTA_USAGE`: Sculta rejected the arguments (exit code 2); a bug of the plugin or an unsupported option.
 * - `SCULTA_TIMED_OUT`: Sculta ran longer than `commandTimeoutMs` and was ended.
 * - `SCULTA_OUTPUT_TOO_LARGE`: Sculta printed more than `maxOutputBytes` and was ended.
 *
 * An argument that breaks a rule the parameter schema cannot state, such as an unsupported file extension, throws
 * `ToolArgsError` (`INVALID_ARGS`) instead.
 * @module @deepseek-ai/dsh-sculta/src/errors
 */
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Every code of a Sculta failure; the module documentation gives each one's meaning. */
export const SCULTA_ERROR_CODES = [
  'SCULTA_UNSUPPORTED_PLATFORM',
  'SCULTA_PLATFORM_UNAVAILABLE',
  'SCULTA_RUNTIME_MANIFEST',
  'SCULTA_DOWNLOAD_FAILED',
  'SCULTA_INTEGRITY',
  'SCULTA_DISK_FAILED',
  'SCULTA_START_FAILED',
  'SCULTA_SCRIPT_FAILED',
  'SCULTA_STRICT_FAILED',
  'SCULTA_USAGE',
  'SCULTA_TIMED_OUT',
  'SCULTA_OUTPUT_TOO_LARGE',
] as const

/** One code of {@link SCULTA_ERROR_CODES}. */
export type ScultaErrorCode = typeof SCULTA_ERROR_CODES[number]

/** A failure of a Sculta tool, with a message for the model. */
export class ScultaError extends HarnessError {
  override readonly code: ScultaErrorCode

  /**
   * @param message - what failed and what to do next.
   * @param code - the failure's code.
   * @param options - the failure's cause.
   */
  constructor(message: string, code: ScultaErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'ScultaError'
    this.code = code
  }
}
