/**
 * One Godot command that runs to its end with its output collected: the import step, the script check, and the Web
 * export.
 * @module @deepseek-ai/dsh-godot/src/command
 */
import type { SubprocessOutcome, SubprocessOutputReader, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

/** Parameters of one Godot command. */
export interface GodotCommandOptions {
  /** Host subprocess service. */
  readonly subprocess: SubprocessRuntime
  /** Complete command line, launcher included. */
  readonly argv: readonly string[]
  /** Working directory: the project folder. */
  readonly cwd: string
  /** Deadline of the command. */
  readonly timeoutMs: number
  /** Subprocess termination grace. */
  readonly graceMs: number
  /** Collected bytes kept per output stream. */
  readonly outputBytes: number
  /** Cancellation; it stops the command. */
  readonly signal: AbortSignal
  /** Environment entries the process gets on top of the Host's environment. */
  readonly env?: Readonly<Record<string, string>>
}

/** How a Godot command ended. */
export interface GodotCommandOutcome {
  /** Exit code and signal of the process. */
  readonly exit: SubprocessOutcome
  /** The command reached its deadline and was stopped; false after cancellation. */
  readonly timedOut: boolean
  /** Collected stdout. */
  readonly stdout: string
  /** Collected stderr. */
  readonly stderr: string
  /**
   * Milliseconds in which the process printed nothing before it ended, or before its deadline or cancellation stopped
   * it: since its last output, or since it started when it printed nothing, measured to {@link OUTPUT_CHECK_MS}.
   */
  readonly silentMs: number
}

/** Milliseconds between two looks at a command's output, which time its last output. */
const OUTPUT_CHECK_MS = 1000

/**
 * Run a Godot command until it ends, its deadline passes, or the signal aborts. The process does not inherit
 * `ELECTRON_RUN_AS_NODE`, which the Desktop Host runs with.
 * @param options - command line and limits.
 * @returns how the command ended, its collected output, and how long it printed nothing before it ended.
 * @throws the subprocess service's error when the process cannot start.
 */
export async function runGodotCommand(options: GodotCommandOptions): Promise<GodotCommandOutcome> {
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const stop = AbortSignal.any([options.signal, timeout])
  const handle = options.subprocess.spawn({
    argv: [...options.argv],
    cwd: options.cwd,
    stdio: { stdin: 'ignore', stdout: { maxBytes: options.outputBytes }, stderr: { maxBytes: options.outputBytes } },
    graceMs: options.graceMs,
    signal: stop,
    env: { ...options.env, ELECTRON_RUN_AS_NODE: undefined },
  })
  const readers = [handle.collected.stdout, handle.collected.stderr] as SubprocessOutputReader[]
  const offsets = readers.map(() => 0)
  let outputAt = Date.now()
  const look = (): void => {
    readers.forEach((reader, index) => {
      const next = reader.readFrom(offsets[index] as number).nextOffset
      if (next === offsets[index]) return
      offsets[index] = next
      outputAt = Date.now()
    })
  }
  // The silence ends where the command ends or is stopped; output while a stopped process exits does not count.
  let end: number | undefined
  const close = (): void => {
    if (end !== undefined) return
    look()
    end = Date.now()
  }
  stop.addEventListener('abort', close, { once: true })
  const timer = setInterval(look, OUTPUT_CHECK_MS)
  let exit: SubprocessOutcome
  try {
    exit = await handle.done
  } finally {
    clearInterval(timer)
    stop.removeEventListener('abort', close)
  }
  close()
  return {
    exit,
    timedOut: !options.signal.aborted && timeout.aborted,
    stdout: (readers[0] as SubprocessOutputReader).readFrom(0).text,
    stderr: (readers[1] as SubprocessOutputReader).readFrom(0).text,
    silentMs: Math.max(0, (end as number) - outputAt),
  }
}
