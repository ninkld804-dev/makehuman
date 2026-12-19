/**
 * The windowless Unreal editors that run the editor tools: one per project, started on first use and kept for the next
 * call, since a start takes a while. A call that finds the project's code or settings changed behind the editor's back
 * starts it again, and an editor that nobody used for a while ends.
 * @module @deepseek-ai/dsh-unreal/src/editor
 */
import { randomBytes } from 'node:crypto'
import type { SubprocessHandle, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import { z } from 'zod'
import { untilAborted, type CommandHost } from './command.ts'
import { EditorConnection, type EditorLogEntry, type EditorMessage } from './connection.ts'
import { UNREAL_ERROR, UnrealError } from './errors.ts'
import { failureLines } from './log.ts'
import { readProject, startFilesChanged, type UnrealProject } from './project.ts'

/** The limits of the editors. */
export interface EditorLimits {
  /** Deadline from the start of an editor until it takes calls, in milliseconds. */
  readonly startTimeoutMs: number
  /** Deadline of one call, in milliseconds. */
  readonly callTimeoutMs: number
  /** How long an unused editor stays, in milliseconds. */
  readonly idleMs: number
  /** Most editors at once. */
  readonly maxEditors: number
}

/** How an editor starts. */
export interface EditorCommand {
  /**
   * The command.
   * @param port - loopback port that WASD Engine's plugin connects to.
   * @param token - token that the plugin presents.
   * @returns the argv.
   */
  readonly argv: (port: number, token: string) => readonly string[]
  /** Changes to the environment of the Host. */
  readonly env: Readonly<Record<string, string | undefined>>
}

/** What the editors need from the plugin. */
export interface EditorsOptions extends EditorLimits {
  /** Runs the processes. */
  readonly commands: CommandHost
  /**
   * Get a project ready for its editor: find the engine and compile the project's code.
   * @param project - the project.
   * @param signal - cancellation.
   * @returns how the editor starts.
   */
  readonly prepare: (project: UnrealProject, signal: AbortSignal) => Promise<EditorCommand>
}

/** Most lines that the failure of an editor quotes from its log. */
const FAILURE_LINES = 12

/** Most errors and warnings of the editor that wait for the next report. */
const MAX_LOG_ENTRIES = 200

const ToolResult = z.object({ value: z.string() })

const PythonResult = z.object({
  value: z.object({ value: z.json(), output: z.array(z.string()), error: z.string().optional() }),
})

/** What a Python script returned. */
export type PythonReply = z.infer<typeof PythonResult>['value']

const ToolList = z.object({
  toolsets: z.array(z.object({
    name: z.string(),
    description: z.string().default(''),
    tools: z.array(z.object({
      name: z.string(),
      description: z.string().default(''),
      inputSchema: z.record(z.string(), z.json()).default({}),
      outputSchema: z.record(z.string(), z.json()).optional(),
    })).default([]),
  })),
})

/** A group of the editor's tools, as the editor describes it. */
export type EditorToolset = z.infer<typeof ToolList>['toolsets'][number]

/** One of the editor's tools, as the editor describes it. */
export type EditorTool = EditorToolset['tools'][number]

type ResultMessage = Extract<EditorMessage, { readonly type: 'result' }>

/** A running windowless editor. */
export class UnrealEditor {
  private readonly started = Promise.withResolvers<undefined>()
  private readonly ended = Promise.withResolvers<undefined>()
  private readonly replies = new Map<number, (result: ResultMessage | Error) => void>()
  private log: EditorLogEntry[] = []
  private nextId = 1
  private connection: EditorConnection | undefined
  private process: SubprocessHandle | undefined
  private failure: UnrealError | undefined
  private tools: Promise<readonly EditorToolset[]> | undefined

  /**
   * @param project - the project it edits.
   * @param commands - runs the process.
   * @param limits - the deadlines.
   */
  constructor(readonly project: UnrealProject, private readonly commands: CommandHost, private readonly limits: EditorLimits) {
    // The caller of `start` hears of a failed start; later calls find it in `failure`.
    this.started.promise.catch(() => {})
  }

  /**
   * Whether the editor can still be used.
   * @returns true once it ended or is ending.
   */
  get over(): boolean {
    return this.failure !== undefined
  }

  /**
   * Start the process.
   * @param command - the command for a port and a token, and its environment.
   * @returns once the editor takes calls.
   * @throws {UnrealError} `UNREAL_EDITOR` when it ended or did not get ready in time.
   */
  async start(command: EditorCommand): Promise<void> {
    const token = randomBytes(24).toString('hex')
    const connection = await EditorConnection.listen(token, {
      message: (message) => { this.receive(message) },
      closed: () => { this.end('The Unreal editor closed its connection.') },
    })
    if (this.failure !== undefined) {
      // Stopped before there was a process to end.
      connection.close()
      throw this.failure
    }
    this.connection = connection
    const output = { maxBytes: this.commands.outputBytes }
    this.process = this.commands.subprocess.spawn({
      argv: command.argv(connection.port, token),
      cwd: this.project.dir,
      stdio: { stdin: 'ignore', stdout: output, stderr: output },
      graceMs: this.commands.graceMs,
      env: command.env,
    })
    this.process.done.then(
      (outcome) => { this.end(`The Unreal editor of ${this.project.name} ended${outcome.exitCode === null ? '' : ` with exit code ${outcome.exitCode}`}.`) },
      (error: unknown) => { this.end(`The Unreal editor could not start: ${(error as Error).message}`) },
    ).finally(() => { this.ended.resolve(undefined) })
    const deadline = setTimeout(() => {
      this.end(`The Unreal editor of ${this.project.name} did not get ready within ${Math.round(this.limits.startTimeoutMs / 1000)} seconds.`)
    }, this.limits.startTimeoutMs)
    try {
      await this.started.promise
    } finally {
      clearTimeout(deadline)
    }
  }

  /**
   * List the editor's tools; the editor answers once, and later calls get the same list.
   * @param signal - cancellation of the wait.
   * @returns the tools by their groups.
   */
  async listTools(signal: AbortSignal): Promise<readonly EditorToolset[]> {
    this.tools ??= this.request('tools', {}).then(reply => ToolList.parse(reply).toolsets)
    return await untilAborted(this.tools, signal)
  }

  /**
   * Run one of the editor's tools.
   * @param tool - the tool's full name.
   * @param input - its arguments.
   * @param signal - cancellation of the wait; the editor finishes the call.
   * @returns the tool's result, as JSON text.
   * @throws {UnrealError} `UNREAL_EDITOR` with the tool's own message.
   */
  async callTool(tool: string, input: object, signal: AbortSignal): Promise<string> {
    return ToolResult.parse(await untilAborted(this.request('tool', { tool, input: JSON.stringify(input) }), signal)).value
  }

  /**
   * Run Python code in the editor.
   * @param code - the code; its last expression is its value.
   * @param signal - cancellation of the wait; the editor finishes the code.
   * @returns the value, what the code printed, and the error that ended it.
   */
  async python(code: string, signal: AbortSignal): Promise<PythonReply> {
    return PythonResult.parse(await untilAborted(this.request('eval', { code }), signal)).value
  }

  /**
   * Take what the editor reported.
   * @returns the errors and warnings that it logged since the last call of this.
   */
  takeLog(): readonly EditorLogEntry[] {
    const { log } = this
    this.log = []
    return log
  }

  /**
   * End the editor; its unsaved changes are lost.
   * @returns once the process ended.
   */
  async stop(): Promise<void> {
    this.end('The Unreal editor was stopped.')
    if (this.process !== undefined) await this.ended.promise
  }

  private async request(type: string, fields: object): Promise<ResultMessage> {
    const id = this.nextId++
    const reply = Promise.withResolvers<ResultMessage | Error>()
    this.replies.set(id, reply.resolve)
    if (this.failure === undefined) this.connection?.send({ type, id, ...fields })
    else reply.resolve(this.failure)
    const deadline = setTimeout(() => {
      this.end(`The Unreal editor did not answer within ${Math.round(this.limits.callTimeoutMs / 1000)} seconds, so WASD Engine ended it. The next call starts it again.`)
    }, this.limits.callTimeoutMs)
    try {
      const result = await reply.promise
      if (result instanceof Error) throw result
      if (!result.ok) throw new UnrealError(result.error ?? 'The Unreal editor refused the call.', UNREAL_ERROR.editor)
      return result
    } finally {
      clearTimeout(deadline)
      this.replies.delete(id)
    }
  }

  private receive(message: EditorMessage): void {
    switch (message.type) {
      case 'status':
        if (message.ready) this.started.resolve(undefined)
        break
      case 'logs':
        this.log = [...this.log, ...message.entries].slice(-MAX_LOG_ENTRIES)
        break
      case 'result':
        this.replies.get(message.id)?.(message)
        break
      case 'busy':
      case 'exit':
        break
    }
  }

  /** Fail everything that waits for the editor, and end its process: at first by asking it to quit. */
  private end(reason: string): void {
    if (this.failure !== undefined) return
    const { process } = this
    const output = process === undefined ? '' : (process.collected.stdout as SubprocessOutputReader).readFrom(0).text
    const lines = failureLines(output, FAILURE_LINES)
    this.failure = new UnrealError(lines === '' ? reason : `${reason} Its log ends with:\n${lines}`, UNREAL_ERROR.editor)
    this.started.reject(this.failure)
    for (const settle of this.replies.values()) settle(this.failure)
    this.connection?.send({ type: 'quit', id: 0, exitCode: 0 })
    const force = setTimeout(() => { process?.terminate() }, this.commands.graceMs)
    void this.ended.promise.then(() => {
      clearTimeout(force)
      this.connection?.close()
    })
  }
}

/** The editor of one project and who uses it. */
interface Desk {
  editor?: UnrealEditor
  /** The calls of the project, one after another. */
  queue: Promise<unknown>
  /** Calls that run or wait. */
  calls: number
  /** When the last call ended, in milliseconds since the epoch. */
  usedAt: number
  /** Ends the unused editor. */
  idle?: NodeJS.Timeout
}

/** Every windowless editor of this app. */
export class UnrealEditors {
  private readonly desks = new Map<string, Desk>()
  private closed = false

  /** @param options - the limits, and how to start an editor. */
  constructor(private readonly options: EditorsOptions) {}

  /**
   * Use a project's editor, which starts when it does not run; calls for one project wait for each other.
   * @param file - the absolute project file.
   * @param signal - cancellation.
   * @param operation - what to do with the editor.
   * @returns the operation's result.
   * @throws {UnrealError} `UNREAL_EDITOR` when the editor cannot start, or the preparation's error.
   */
  async use<T>(file: string, signal: AbortSignal, operation: (editor: UnrealEditor) => Promise<T>): Promise<T> {
    const desk = this.desks.get(file) ?? { queue: Promise.resolve(), calls: 0, usedAt: 0 }
    this.desks.set(file, desk)
    clearTimeout(desk.idle)
    desk.calls++
    const call = desk.queue.then(async () => {
      signal.throwIfAborted()
      return await operation(await this.open(desk, file, signal))
    })
    // The caller receives the failure; the queue only orders the calls.
    desk.queue = call.catch(() => {})
    try {
      return await call
    } finally {
      desk.calls--
      desk.usedAt = Date.now()
      if (desk.calls === 0 && !this.closed) desk.idle = setTimeout(() => { void desk.editor?.stop() }, this.options.idleMs).unref()
    }
  }

  /**
   * End a project's editor when the project's code, settings, or plugins changed since its last call, after the calls
   * that run or wait. The next call starts it again anyway, and Windows lets no build replace the libraries of a running
   * editor.
   * @param project - the project.
   * @param signal - cancellation of the wait.
   * @returns once no outdated editor runs.
   */
  async endOutdated(project: UnrealProject, signal: AbortSignal): Promise<void> {
    const desk = this.desks.get(project.file)
    if (desk === undefined) return
    const check = desk.queue.then(async () => { await this.upToDate(desk, project, signal) })
    desk.queue = check.catch(() => {})
    await untilAborted(check, signal)
  }

  /**
   * End a project's editor.
   * @param file - the absolute project file.
   * @returns whether one ran, once it ended.
   */
  async stop(file: string): Promise<boolean> {
    const editor = this.desks.get(file)?.editor
    if (editor === undefined || editor.over) return false
    await editor.stop()
    return true
  }

  /**
   * End every editor; later calls fail.
   * @returns once all ended.
   */
  async dispose(): Promise<void> {
    this.closed = true
    for (const desk of this.desks.values()) clearTimeout(desk.idle)
    await Promise.all([...this.desks.values()].flatMap(({ editor }) => editor === undefined ? [] : [editor.stop()]))
  }

  /** The project's running editor; one behind whose back the project changed ends instead. */
  private async upToDate(desk: Desk, project: UnrealProject, signal: AbortSignal): Promise<UnrealEditor | undefined> {
    const { editor } = desk
    if (editor === undefined || editor.over) return undefined
    if (!await startFilesChanged(project, desk.usedAt, signal)) return editor
    await editor.stop()
    return undefined
  }

  /** The project's running editor, or a new one. */
  private async open(desk: Desk, file: string, signal: AbortSignal): Promise<UnrealEditor> {
    const project = await readProject(file)
    const running = await this.upToDate(desk, project, signal)
    if (running !== undefined) return running
    await this.makeRoom(desk)
    const command = await this.options.prepare(project, signal)
    if (this.closed) throw new UnrealError('WASD Engine is closing, so no Unreal editor starts.', UNREAL_ERROR.editor)
    const editor = new UnrealEditor(project, this.options.commands, this.options)
    desk.editor = editor
    // Cancelling the call that starts the editor leaves no half-started one behind.
    const cancel = (): void => { void editor.stop() }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await editor.start(command)
    } catch (error) {
      signal.throwIfAborted()
      throw error
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    return editor
  }

  /** End the unused editor of another project when as many run as may. */
  private async makeRoom(own: Desk): Promise<void> {
    const running = [...this.desks.values()].filter(desk => desk !== own && desk.editor?.over === false)
    if (running.length < this.options.maxEditors) return
    const [unused] = running.filter(desk => desk.calls === 0).sort((left, right) => left.usedAt - right.usedAt)
    if (unused === undefined) {
      throw new UnrealError(`${running.length} Unreal editors are at work for other projects, as many as this computer runs at once. Try again once one is done.`, UNREAL_ERROR.editor)
    }
    await unused.editor?.stop()
  }
}
