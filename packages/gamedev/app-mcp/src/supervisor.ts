/**
 * Owns the application worker of one MCP server process: it starts the worker
 * on the first call, runs calls one at a time, starts a fresh worker after the
 * previous one stopped, stops it when a caller asks, and makes sure a caller
 * learns when a stop it did not ask for lost the worker's state.
 *
 * @module
 */

import { abortError, assertDelay, describeExit, WorkerError, type JsonLineWorker, type WorkerExit } from './json-line-worker.ts'
import type { JsonObject, JsonValue } from './types.ts'

/** What a caller is told when a worker stopped: the state it held is gone. */
export const STATE_LOST = 'its state (open files, scene, unsaved changes) was lost'

/**
 * What a call does when the worker stopped and lost its state since its caller was last told: `fail` fails without
 * running, for a call that works on that state; `run` runs in a fresh worker, for a call that needs none of it.
 */
export type AfterLostState = 'fail' | 'run'

/** A stop of a worker that lost the state it held and that its caller did not ask for. */
export class LostState {
  /**
   * @param stop - what stopped the worker, such as `blender worker: exited with code 1 after the previous call`.
   * @param logTail - recent output of a worker that exited by itself.
   */
  constructor(readonly stop: string, readonly logTail?: string) {}

  /**
   * The error of a call that works on the lost state, which therefore does not run.
   * @returns a `WORKER_EXITED` error that says what stopped the worker and what the caller restores before calling again.
   */
  failure(): WorkerError {
    return new WorkerError('WORKER_EXITED', `${this.stop}; ${STATE_LOST}, so this call did not run. Open or rebuild what it needs, then call it again.`,
      { logTail: this.logTail })
  }

  /**
   * The text that starts the result of a call that ran in a fresh worker after the stop.
   * @returns what stopped the worker and that its state was lost.
   */
  notice(): string {
    return `${this.stop}; ${STATE_LOST}.`
  }
}

/** Budgets of a {@link WorkerSupervisor}. */
export interface WorkerSupervisorOptions {
  /** Milliseconds a call may run when it names no budget of its own. */
  readonly requestTimeoutMs: number
  /** Milliseconds each step of a worker shutdown waits before escalating. */
  readonly closeGraceMs: number
  /**
   * Called when the worker exits by itself and no call fails because of the exit, once the stop is recorded for the
   * next calls: at once while no call waits on the worker, or else once the call that waits on it ends; omission calls
   * nothing.
   */
  readonly onExit?: (() => void) | undefined
  /**
   * A stop of an earlier worker of the same caller that no call has told the caller about; the supervisor's first calls
   * act on it as on a stop of its own worker. Omission means none.
   */
  readonly lost?: LostState | undefined
}

/** Budget, deadline, and cancellation of one supervised call. */
export interface WorkerCallOptions {
  /**
   * Milliseconds the call may take, counted from the call like the MCP client's own tool-call budget, so time spent
   * waiting for earlier calls is spent; the start of a worker for the call is not, and comes on top, up to `deadline`.
   * Defaults to the supervisor's `requestTimeoutMs`.
   */
  readonly timeoutMs?: number | undefined
  /**
   * Time, on the clock of `performance.now()`, by which the worker must have answered, so that a start of a worker for
   * the call cannot push the answer past it: a request that the time before it leaves less than its budget runs with
   * what is left, and a call that it leaves no time fails with `WORKER_TIMEOUT` without running, and the worker keeps
   * running. Omission sets no such time.
   */
  readonly deadline?: number | undefined
  /** Cancels the call; once the worker runs it, cancelling stops the worker. */
  readonly signal?: AbortSignal | undefined
  /**
   * What the call does when the worker stopped and lost its state, a stop the caller did not ask for and has not been
   * told about, as {@link WorkerSupervisor} describes. Omission fails.
   */
  readonly afterLostState?: AfterLostState | undefined
  /**
   * Receives the notice of such a stop when this call, which declares `run`, is the one that tells the caller about it:
   * as the call's request goes to the fresh worker. Omission drops the notice.
   */
  readonly onLostState?: ((notice: string) => void) | undefined
}

/** A recorded {@link LostState} and how far its telling reached. */
interface Lost {
  readonly state: LostState
  /**
   * Number of the last call issued before a call told the caller about the stop, or `Infinity` while none has; the
   * calls up to it act on the stop by their {@link AfterLostState}.
   */
  toldAfter: number
}

/**
 * Wait for `turn`, or reject as soon as `signal` aborts.
 * @param turn - settles when the caller's turn comes; it never rejects.
 * @param signal - cancels the wait.
 * @returns once the turn came.
 */
export function untilTurn(turn: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = (): void => { reject(abortError(signal)) }
    signal.addEventListener('abort', onAbort, { once: true })
    void turn.then(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    })
  })
}

/**
 * Starts and restarts one worker and serializes calls to it. A call that
 * fails because the worker stopped (timeout, protocol violation, exit) says
 * the worker's state was lost, which tells the caller about the stop. When the
 * worker stops while idle, also right after it answered a call, or because a
 * caller cancelled a running call, the first later call that fails or runs
 * because of the stop tells the caller about it, unless the owner took the stop
 * with `takeLostState`: a call that declares `afterLostState: 'fail'` fails
 * with `WORKER_EXITED` without running, and a call that declares `run` runs in
 * a fresh worker and hands the notice to its `onLostState` as its request goes
 * out. Every `fail` call issued before the caller was told fails the same way,
 * also those queued behind a call that failed because the worker stopped, and
 * the `run` calls run in the fresh worker. A stop that a caller requests runs
 * in turn with the calls, and no call is told about it.
 */
export class WorkerSupervisor {
  private readonly startWorker: (signal: AbortSignal) => Promise<JsonLineWorker>
  private readonly requestTimeoutMs: number
  private readonly closeGraceMs: number
  private readonly onExit: (() => void) | undefined
  /** Aborted by {@link WorkerSupervisor.close}: cancels the running call and refuses later ones. */
  private readonly lifetime = new AbortController()
  private worker: JsonLineWorker | undefined
  /** Whether a call is waiting on the current worker; that call reports a stop that fails it. */
  private calling = false
  /**
   * How the current worker exited while a call waited on it. The call reports the exit when it fails because of it; a
   * call whose answer came first leaves the exit to the calls after it, as an exit between calls.
   */
  private exitDuringCall: WorkerExit | undefined
  /** Calls issued so far, which numbers each call; calls run in that order. */
  private issued = 0
  /** A stop that lost the worker's state and that calls still act on. */
  private lost: Lost | undefined
  /** Settles when every call issued so far has settled; it never rejects. */
  private tail: Promise<void> = Promise.resolve()
  /** Calls issued and not yet settled; a call that finds one waits for its turn. */
  private unsettled = 0
  private closing: Promise<void> | undefined

  /**
   * @param start - starts a worker; the signal aborts when the starting call
   *   is cancelled or the supervisor closes.
   * @param options - default call budget, shutdown grace, and the exit callback.
   * @throws RangeError when a budget is out of range.
   */
  constructor(start: (signal: AbortSignal) => Promise<JsonLineWorker>, options: WorkerSupervisorOptions) {
    assertDelay('requestTimeoutMs', options.requestTimeoutMs)
    assertDelay('closeGraceMs', options.closeGraceMs, true)
    this.startWorker = start
    this.requestTimeoutMs = options.requestTimeoutMs
    this.closeGraceMs = options.closeGraceMs
    this.onExit = options.onExit
    this.lost = options.lost === undefined ? undefined : { state: options.lost, toldAfter: Infinity }
  }

  /** Whether a started worker is running. */
  get running(): boolean {
    return this.worker !== undefined
  }

  /**
   * Hand over a stop that no call has told the caller about yet, which the next calls would otherwise act on, so that
   * an owner who discards this supervisor can tell the caller instead.
   * @returns the stop, or `undefined` when there is none; the supervisor keeps no copy.
   */
  takeLostState(): LostState | undefined {
    if (this.lost === undefined || this.lost.toldAfter !== Infinity) return undefined
    const { state } = this.lost
    this.lost = undefined
    return state
  }

  /**
   * Act on a stop of an earlier worker of the same caller as on the `lost` option, for an owner that learns only after
   * it created the supervisor that no call tells the caller about the stop. A stop that calls already act on stays.
   * @param state - the stop.
   */
  addLostState(state: LostState): void {
    this.lost ??= { state, toldAfter: Infinity }
  }

  /**
   * Run one worker method, starting the worker first when none is running.
   * Calls run one at a time in call order.
   * @param method - worker method name.
   * @param params - method parameters.
   * @param options - answer budget, the time by which the worker must answer, cancellation, and what the call does
   *   after a stop that lost the worker's state.
   * @returns the worker's result.
   * @throws WorkerError `WORKER_REMOTE` for an exception the worker reported;
   *   `WORKER_START_FAILED` when the worker could not start; `WORKER_TIMEOUT`,
   *   `WORKER_PROTOCOL`, or `WORKER_EXITED` when the worker stopped, with a
   *   message saying its state was lost; `WORKER_EXITED` without running for a
   *   call that does not declare `afterLostState: 'run'` after a stop that the
   *   caller had not been told about when it issued the call; `WORKER_TIMEOUT`
   *   without running, the worker untouched, when waiting for earlier calls spent
   *   the whole budget, and with the worker running when waiting and a worker
   *   start reached `deadline`; `WORKER_EXITED` after {@link WorkerSupervisor.close}.
   *   A cancellation rejects with the abort reason.
   * @throws RangeError when `timeoutMs` is out of range.
   */
  async call(method: string, params: JsonObject, options: WorkerCallOptions = {}): Promise<JsonValue> {
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs
    assertDelay('timeoutMs', timeoutMs)
    const called = performance.now()
    const queued = this.unsettled > 0
    this.issued += 1
    const number = this.issued
    return await this.inTurn(options.signal, async (signal) => {
      const waited = queued ? Math.round(performance.now() - called) : 0
      if (waited >= timeoutMs) {
        throw new WorkerError('WORKER_TIMEOUT', `call "${method}" waited ${waited} ms for earlier calls to finish, which spent `
          + `its ${timeoutMs} ms budget; it did not run, and the worker kept its state`)
      }
      return await this.run(method, params, number, timeoutMs - waited, options, signal)
    })
  }

  /**
   * Stop the worker at the caller's request, in turn after the calls issued before, and drop a stop that calls would
   * act on; the next call starts a fresh worker and is not told that the state was lost.
   * @param signal - cancels the wait for earlier calls; a stop that began finishes.
   * @returns whether a worker was running.
   * @throws WorkerError `WORKER_EXITED` after {@link WorkerSupervisor.close}. A cancellation rejects with the abort reason.
   */
  async stop(signal?: AbortSignal): Promise<boolean> {
    return await this.inTurn(signal, async () => {
      this.lost = undefined
      const worker = this.worker
      if (worker === undefined) return false
      this.worker = undefined
      await worker.close(this.closeGraceMs)
      return true
    })
  }

  /**
   * Refuse further calls, cancel the running one, and shut the worker down.
   * Later calls join the first close.
   * @returns once every call settled and the worker process exited.
   */
  close(): Promise<void> {
    this.closing ??= this.shutdown()
    return this.closing
  }

  private async shutdown(): Promise<void> {
    this.lifetime.abort(new WorkerError('WORKER_EXITED', 'the worker supervisor is closed, so no further calls run'))
    await this.tail
    const worker = this.worker
    this.worker = undefined
    await worker?.close(this.closeGraceMs)
  }

  /**
   * Run `operation` once every call issued before has settled, and hold later calls until it settles.
   * @param callerSignal - cancels the wait; `operation` gets it joined with the supervisor's lifetime.
   * @param operation - the work to do in turn.
   * @returns what `operation` returns.
   */
  private async inTurn<T>(callerSignal: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.unsettled++
    const signal = callerSignal === undefined ? this.lifetime.signal : AbortSignal.any([this.lifetime.signal, callerSignal])
    const previous = this.tail
    const turn = Promise.withResolvers<void>()
    this.tail = previous.then(() => turn.promise)
    try {
      await untilTurn(previous, signal)
      return await operation(signal)
    } finally {
      this.unsettled--
      turn.resolve()
    }
  }

  /**
   * Run call `number` in its turn. A stop that the call acts on and that no call has told the caller about yet is told
   * by this call when it fails because of the stop or as its request goes out; a call that fails or is cancelled before
   * either leaves the stop to the next calls.
   */
  private async run(
    method: string, params: JsonObject, number: number, timeoutMs: number, options: WorkerCallOptions, signal: AbortSignal,
  ): Promise<JsonValue> {
    const lost = this.untold(number)
    if (lost !== undefined && options.afterLostState !== 'run') {
      this.tell(lost)
      throw lost.state.failure()
    }
    const worker = this.worker ?? await this.launch(signal)
    // An abort before dispatch leaves the worker untouched; only a dispatched request stops it.
    if (signal.aborted) throw abortError(signal)
    const { deadline } = options
    const budget = deadline === undefined ? timeoutMs : Math.min(timeoutMs, Math.floor(deadline - performance.now()))
    if (budget <= 0) {
      throw new WorkerError('WORKER_TIMEOUT', `call "${method}" did not run: waiting for its worker and starting it took the time `
        + 'that the call had; the worker keeps running for the next call')
    }
    if (lost?.toldAfter === Infinity) {
      this.tell(lost)
      options.onLostState?.(lost.state.notice())
    }
    this.calling = true
    try {
      return await worker.request(method, params, { timeoutMs: budget, signal })
    } catch (error) {
      if (error instanceof WorkerError && error.code === 'WORKER_REMOTE') throw error
      // Every other failure stopped the worker; wait until its process is gone.
      this.worker = undefined
      await worker.close(this.closeGraceMs)
      throw this.stopFailure(worker, method, error)
    } finally {
      this.calling = false
      const exit = this.exitDuringCall
      this.exitDuringCall = undefined
      // The worker answered and exited before the answer reached this call, which then did not see the exit.
      if (exit !== undefined && this.worker === worker) this.lose(worker, exit)
    }
  }

  /**
   * The recorded stop when call `number` was issued before a call told the caller about it; a stop that every such
   * call has passed is forgotten.
   */
  private untold(number: number): Lost | undefined {
    const lost = this.lost
    if (lost === undefined || number <= lost.toldAfter) return lost
    this.lost = undefined
    return undefined
  }

  /** Record that a call tells the caller about `lost` now: the calls issued from now on do not act on it. */
  private tell(lost: Lost): void {
    lost.toldAfter = Math.min(lost.toldAfter, this.issued)
  }

  private async launch(signal: AbortSignal): Promise<JsonLineWorker> {
    const worker = await this.startWorker(signal)
    if (this.lifetime.signal.aborted) {
      // The start finished after close() began: nobody owns this worker anymore.
      await worker.close(this.closeGraceMs)
      throw abortError(this.lifetime.signal)
    }
    this.worker = worker
    void worker.exited.then((exit) => {
      // The supervisor retired this worker itself.
      if (this.worker !== worker) return
      // The waiting call reports the exit when it fails because of it, or leaves it to the calls after it.
      if (this.calling) {
        this.exitDuringCall = exit
        return
      }
      this.lose(worker, exit)
    })
    return worker
  }

  /**
   * Retire a worker that exited by itself without failing a call, record the stop for the next calls, and call
   * `onExit`.
   */
  private lose(worker: JsonLineWorker, exit: WorkerExit): void {
    this.worker = undefined
    this.lost = {
      state: new LostState(`${worker.ready.app} worker: exited ${describeExit(exit)} after the previous call`, worker.logTail()),
      toldAfter: Infinity,
    }
    this.onExit?.()
  }

  /**
   * The error for a call whose worker stopped. A call that failed with a {@link WorkerError} tells its caller that the
   * state was lost, and the calls issued before then act on the stop by their {@link AfterLostState}; a cancelled
   * call rejects with its abort reason and records the stop for the next calls, which tell the caller. After close()
   * began, the failure passes through unchanged.
   */
  private stopFailure(worker: JsonLineWorker, method: string, error: unknown): unknown {
    if (this.lifetime.signal.aborted) return error
    if (error instanceof WorkerError) {
      this.lost = { state: new LostState(error.message, error.logTail), toldAfter: this.issued }
      return new WorkerError(error.code, `${error.message}; ${STATE_LOST}, and the next call starts a fresh worker`,
        { logTail: error.logTail, cause: error })
    }
    this.lost = { state: new LostState(`${worker.ready.app} worker: was stopped when call "${method}" was cancelled`), toldAfter: Infinity }
    return error
  }
}
