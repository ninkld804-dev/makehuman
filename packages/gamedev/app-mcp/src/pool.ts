/**
 * One application worker per Session scope. Each scope gets its own
 * `WorkerSupervisor`, so calls of one Session run one at a time while calls
 * of different Sessions run at the same time, and no Session sees another's
 * open files, scene, or variables. Workers start one at a time across
 * scopes, so first-use setup never runs twice at once, and each start waits
 * until the workers that the pool stopped before it have exited, so that a
 * worker never starts beside the one whose place it took. A worker that has had
 * no call for `idleTimeoutMs` stops. At most `maxWorkers` scopes hold a
 * worker's place at once; a call of another scope waits, in arrival order,
 * until a place is free: a scope with no call running whose worker is not
 * running, because it never started, exited, or was stopped at the request of
 * the scope's caller with `stopWorker`, gives its place up, and so does, to a
 * waiting call, the least recently used scope whose worker has had no call
 * for `reclaimIdleMs`, which stops that worker as the idle stop does. The wait
 * may last what the call's budget leaves of `maxTimeoutMs`, so a call that
 * gets a place runs with its whole budget; a wait that runs out fails with
 * `WORKER_TIMEOUT` without running, and no worker that runs a call or ran one
 * within `reclaimIdleMs` is stopped to make room for another scope. A worker
 * start comes on top of the budget, but the worker must answer within
 * `callDeadlineMs` of the call's arrival: a request that the waits and the
 * start leave less time runs with what is left, and a call that they leave no
 * time fails with `WORKER_TIMEOUT` without running. Each start
 * first checks the memory the computer has available: while it is below
 * `minAvailableMemoryBytes`, the start stops the least recently used running
 * worker of another scope that has no call running, and fails with
 * `LOW_MEMORY` when none is left. A scope whose worker stopped that way, by
 * the idle stop, for a waiting call, or by itself is told on its next calls
 * that the state was lost, also after it gave its place up, as
 * {@link WorkerSupervisor} describes: a call that declares
 * `afterLostState: 'run'` runs in a fresh worker, and any other call fails
 * without running, at once when the scope holds no place, and so does every
 * such call issued together with it. The
 * workers' folders sit in a folder named after the pool's process id, so two
 * server processes with one data directory, such as an old server that is
 * still shutting down and its replacement, never delete each other's folders.
 *
 * @module
 */

import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { abortError, assertDelay, WorkerError, type JsonLineWorker } from './json-line-worker.ts'
import { lowMemoryMessage, memoryShortage } from './machine.ts'
import { LostState, untilTurn, WorkerSupervisor, type WorkerCallOptions } from './supervisor.ts'
import type { JsonObject, JsonValue } from './types.ts'

/** Scope of the calls that name no Session; they share one worker. */
export const SHARED_SCOPE = 'shared'

/** Scopes whose stop waits to be told on their next calls; older ones are forgotten first. */
const MAX_NOTICES = 256

/** Name of a server process's folder in the pool root: a positive process id. */
const PROCESS_FOLDER = /^[1-9]\d{0,9}$/

/** Largest process id that a signal probe accepts. */
const MAX_PROCESS_ID = 0x7fffffff

/** A stop of the worker of a scope that holds no place, which no call has told the scope about. */
interface Notice {
  readonly state: LostState
  /** Calls that found the stop and that do not declare `afterLostState: 'run'`, which fail once they have decided to. */
  deciding: number
}

/** The worker that a pool starts for one scope. */
export interface AppWorkerScope {
  /** `session:<id>` for a Session's calls, or {@link SHARED_SCOPE}. */
  readonly key: string
  /**
   * Absolute directory for this worker's own files, such as its working directory and application settings; it exists
   * before the start and is deleted after the worker stops.
   */
  readonly directory: string
}

/** File-system effects of a {@link WorkerPool}. */
export interface WorkerPoolFiles {
  /** Create a directory and its parents. */
  readonly makeDirectory: (path: string) => Promise<void>
  /** Delete a directory with its contents; a missing directory is not an error. */
  readonly removeDirectory: (path: string) => Promise<void>
  /** Names of a directory's entries; a missing directory has none. */
  readonly listDirectory: (path: string) => Promise<readonly string[]>
}

/** Node's file system for a {@link WorkerPool}. */
export const NODE_POOL_FILES: WorkerPoolFiles = {
  makeDirectory: async (path) => { await mkdir(path, { recursive: true }) },
  removeDirectory: async (path) => { await rm(path, { recursive: true, force: true }) },
  listDirectory: async (path) => {
    try {
      return await readdir(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  },
}

/** Whether a signal probe finds no process with this id; a process of another user counts as running. */
function processExited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    // EPERM means that the process exists under another user.
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

/** What a {@link WorkerPool} needs. */
export interface WorkerPoolOptions {
  /** Application name in the pool's messages, such as `Blender`. */
  readonly app: string
  /**
   * Absolute directory that holds a folder for each server process, named by its process id, with a numbered
   * folder for each of its workers; the pool owns the folder of its own process and those of exited processes.
   */
  readonly root: string
  /** Start one worker for a scope; the signal aborts when the starting call is cancelled or the pool closes. */
  readonly start: (signal: AbortSignal, scope: AppWorkerScope) => Promise<JsonLineWorker>
  /** The application's setup notes since the previous read; the pool reads them right after each start. */
  readonly takeNotes: () => readonly string[]
  /** Most scopes that hold a worker at once, at least 1; a call of another scope waits until one of them is gone. */
  readonly maxWorkers: number
  /**
   * Bytes of memory that the computer must have available when a worker starts; while it has less, the start
   * stops idle workers of other scopes, then fails with `LOW_MEMORY`. 0 starts workers whatever memory is available.
   */
  readonly minAvailableMemoryBytes: number
  /** Milliseconds without a call after which a scope's worker stops. */
  readonly idleTimeoutMs: number
  /**
   * Milliseconds without a call after which a call of another scope that waits for a place may take a scope's place,
   * which stops the scope's worker as the idle stop does.
   */
  readonly reclaimIdleMs: number
  /** Default budget of one call, in milliseconds, at most `maxTimeoutMs`. */
  readonly requestTimeoutMs: number
  /**
   * Longest budget, in milliseconds, that a call may name. A call's wait for a place may last what its budget leaves of
   * this, so the wait and the call's budget together come to at most this; the start of the scope's worker, which such
   * a call needs, comes on top, up to `callDeadlineMs`.
   */
  readonly maxTimeoutMs: number
  /**
   * Milliseconds after a call reaches the pool within which its worker must answer, at least `maxTimeoutMs`; a server
   * sets what the client allows a whole tool call less the time that returning the result takes. When the call's waits
   * and a start of the scope's worker, with the earlier starts and stops that the start waits for, leave less than the
   * call's budget, its request runs with what is left, and a call that they leave no time fails with `WORKER_TIMEOUT`
   * without running, its worker kept for the scope's next call. Omission sets no such time.
   */
  readonly callDeadlineMs?: number | undefined
  /** Milliseconds each step of a worker shutdown waits before escalating. */
  readonly closeGraceMs: number
  /** File-system effects; omission uses Node's. */
  readonly files?: WorkerPoolFiles | undefined
  /** Milliseconds since an arbitrary origin; omission uses `performance.now`. */
  readonly now?: (() => number) | undefined
  /** Id of the process that runs the pool, which names its folder in `root`; omission uses `process.pid`. */
  readonly processId?: number | undefined
  /** Whether no process with this id runs; omission probes the process with signal 0. */
  readonly processExited?: ((pid: number) => boolean) | undefined
  /** Bytes of memory the computer has available now; omission uses `process.availableMemory`. */
  readonly availableMemory?: (() => number) | undefined
}

interface Entry {
  readonly scope: AppWorkerScope
  readonly supervisor: WorkerSupervisor
  /** Setup notes of this scope's worker starts that no tool result reported yet. */
  readonly notes: string[]
  /** Calls running or waiting on this scope's worker. */
  active: number
  lastUsed: number
  idle: ReturnType<typeof setTimeout> | undefined
  /** Ends `reclaimIdleMs` after the scope's last call, when the entry becomes {@link Entry.reclaimable}. */
  reclaim: ReturnType<typeof setTimeout> | undefined
  /** Whether the scope has had no call for `reclaimIdleMs`, so that a waiting call of another scope may take its place. */
  reclaimable: boolean
}

/** A call that waits for a worker for its scope. */
interface Waiter {
  readonly key: string
  /** Ends the wait with the scope's entry, which then counts the call. */
  readonly admit: (entry: Entry) => void
  /** Ends the wait with an error. */
  readonly refuse: (error: Error) => void
}

/**
 * A count of things for a message, such as `2 Blender workers` or `1 Blender worker`.
 * @param count - how many.
 * @param noun - the singular noun.
 * @returns the count and the noun, plural unless the count is 1.
 */
function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** A duration for a message, such as `10 minutes` or `45 seconds`. */
function describeDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes >= 1) return minutes === 1 ? '1 minute' : `${minutes} minutes`
  const seconds = Math.max(1, Math.round(ms / 1000))
  return seconds === 1 ? '1 second' : `${seconds} seconds`
}

/** @throws RangeError when `value` exceeds `maxTimeoutMs`. */
function assertWithin(name: string, value: number, maxTimeoutMs: number): void {
  if (value > maxTimeoutMs) throw new RangeError(`${name} must be at most maxTimeoutMs (${String(maxTimeoutMs)}); got ${String(value)}`)
}

/** Keeps one worker per Session scope; see the module documentation. */
export class WorkerPool {
  private readonly options: WorkerPoolOptions
  private readonly files: WorkerPoolFiles
  private readonly now: () => number
  private readonly processId: number
  private readonly processExited: (pid: number) => boolean
  private readonly availableMemory: () => number
  /** This process's folder in `root`, which holds the folders of its workers. */
  private readonly folder: string
  private readonly entries = new Map<string, Entry>()
  /** Calls that wait for a worker for their scope, in arrival order. */
  private readonly waiting: Waiter[] = []
  /**
   * Stops of the workers of scopes that hold no place, which no call has told the scope about; a scope's next call that
   * gets a place hands its stop to the scope's new supervisor, unless calls that fail because of the stop are deciding.
   */
  private readonly notices = new Map<string, Notice>()
  /** Stops of released workers that have not finished yet. */
  private readonly stopping = new Set<Promise<void>>()
  /**
   * Settles when every worker start begun so far, and every stop that the pool began when it released a worker, has
   * settled; it never rejects.
   */
  private starting: Promise<void> = Promise.resolve()
  private serial = 0
  private closed = false

  /**
   * @param options - application, worker folder root, worker start, limits, and budgets.
   * @throws RangeError when `maxWorkers` is not a whole number of at least 1, `minAvailableMemoryBytes` is not a
   *   whole number of at least 0, a budget is out of range, `requestTimeoutMs` exceeds `maxTimeoutMs`, or
   *   `callDeadlineMs` is below it.
   */
  constructor(options: WorkerPoolOptions) {
    if (!Number.isInteger(options.maxWorkers) || options.maxWorkers < 1) {
      throw new RangeError(`maxWorkers must be a whole number of at least 1, got ${String(options.maxWorkers)}`)
    }
    if (!Number.isSafeInteger(options.minAvailableMemoryBytes) || options.minAvailableMemoryBytes < 0) {
      throw new RangeError(`minAvailableMemoryBytes must be a whole number of at least 0, got ${String(options.minAvailableMemoryBytes)}`)
    }
    assertDelay('idleTimeoutMs', options.idleTimeoutMs)
    assertDelay('reclaimIdleMs', options.reclaimIdleMs)
    assertDelay('requestTimeoutMs', options.requestTimeoutMs)
    assertDelay('maxTimeoutMs', options.maxTimeoutMs)
    assertWithin('requestTimeoutMs', options.requestTimeoutMs, options.maxTimeoutMs)
    if (options.callDeadlineMs !== undefined) {
      assertDelay('callDeadlineMs', options.callDeadlineMs)
      if (options.callDeadlineMs < options.maxTimeoutMs) {
        throw new RangeError(`callDeadlineMs must be at least maxTimeoutMs (${String(options.maxTimeoutMs)}); got ${String(options.callDeadlineMs)}`)
      }
    }
    assertDelay('closeGraceMs', options.closeGraceMs, true)
    this.options = options
    this.files = options.files ?? NODE_POOL_FILES
    this.now = options.now ?? (() => performance.now())
    this.processId = options.processId ?? process.pid
    this.processExited = options.processExited ?? processExited
    this.availableMemory = options.availableMemory ?? (() => process.availableMemory())
    this.folder = join(options.root, String(this.processId))
  }

  /**
   * Delete the folders in `root` of server processes that have exited, and a folder of this process's id, which a
   * former process with the same id left behind. Call it once, before the first call.
   */
  async prepare(): Promise<void> {
    const names = await this.files.listDirectory(this.options.root)
    await Promise.all(names.filter(name => this.leftBehind(name)).map(async (name) => {
      await this.files.removeDirectory(join(this.options.root, name))
    }))
  }

  /**
   * Run one worker method on a scope's worker, starting one when the scope has none. A scope without a worker waits,
   * in arrival order, until it has a place among the `maxWorkers` that the pool keeps, for at most what the call's
   * budget leaves of `maxTimeoutMs`; it may take the place of a scope whose worker has had no call for
   * `reclaimIdleMs`, which stops that worker. The call then runs with its whole budget, which the wait for the
   * scope's earlier calls spends and a start of the scope's worker does not, unless the start leaves less of
   * `callDeadlineMs` since the call's arrival: the call then runs with what is left. After a stop of the scope's worker
   * that lost its state and that the scope was not told about, a call that declares `afterLostState: 'run'` runs in a
   * fresh worker, the first such call handing the notice to its `onLostState`, as {@link WorkerSupervisor} describes.
   * @param scope - `session:<id>` or {@link SHARED_SCOPE}.
   * @param method - worker method name.
   * @param params - method parameters.
   * @param options - budget, cancellation, and what the call does after a stop that lost the worker's state.
   * @returns the worker's result.
   * @throws WorkerError `WORKER_EXITED` without running, for a call that does not declare `afterLostState: 'run'`,
   *   after the scope's worker stopped without a running call and before the scope was told, also when the call was
   *   issued together with the call that told it, and when the pool closes;
   *   `WORKER_TIMEOUT` without running when the wait for a place runs out, or when the waits and a start of the scope's
   *   worker leave no time before `callDeadlineMs`; `LOW_MEMORY` when a start finds less than `minAvailableMemoryBytes`
   *   available after stopping the idle workers of other scopes; the errors of {@link WorkerSupervisor.call}. A
   *   cancellation while the call waits rejects with the abort reason.
   * @throws RangeError when `timeoutMs` is out of range or exceeds `maxTimeoutMs`.
   */
  async call(
    scope: string, method: string, params: JsonObject,
    options: Pick<WorkerCallOptions, 'timeoutMs' | 'signal' | 'afterLostState' | 'onLostState'> = {},
  ): Promise<JsonValue> {
    if (this.closed) throw new WorkerError('WORKER_EXITED', `The ${this.options.app} server is shutting down.`)
    // The supervisor compares the deadline with `performance.now()`, which the `now` option does not replace.
    const arrived = performance.now()
    const timeoutMs = options.timeoutMs ?? this.options.requestTimeoutMs
    assertDelay('timeoutMs', timeoutMs)
    assertWithin('timeoutMs', timeoutMs, this.options.maxTimeoutMs)
    // A scope with a stop to tell holds no place; a call that cannot run after it fails without waiting for one.
    const notice = this.notices.get(scope)
    if (notice !== undefined && options.afterLostState !== 'run') await this.failAfterStop(scope, notice, options.signal)
    const existing = this.entries.get(scope)
    const entry = existing === undefined
      ? await this.waitForPlace(scope, method, timeoutMs, options.timeoutMs !== undefined, options.signal)
      : this.enter(existing)
    const { callDeadlineMs } = this.options
    try {
      return await entry.supervisor.call(method, params, {
        signal: options.signal, timeoutMs, deadline: callDeadlineMs === undefined ? undefined : arrived + callDeadlineMs,
        afterLostState: options.afterLostState, onLostState: options.onLostState,
      })
    } finally {
      this.leave(entry)
    }
  }

  /**
   * Stop a scope's worker at the request of the scope's caller, in turn after the scope's earlier calls. The scope
   * then gives its place up to a waiting call; its next call starts a fresh worker, and neither that call nor a later
   * one is told that the state was lost, nor about a stop of the scope's worker that the scope had not heard of yet.
   * @param scope - `session:<id>` or {@link SHARED_SCOPE}.
   * @param signal - cancels the wait for the scope's earlier calls; a stop that began finishes.
   * @returns whether the scope's worker was running.
   * @throws WorkerError `WORKER_EXITED` when the pool closes. A cancellation while the stop waits rejects with the abort
   *   reason.
   */
  async stopWorker(scope: string, signal?: AbortSignal): Promise<boolean> {
    if (this.closed) throw new WorkerError('WORKER_EXITED', `The ${this.options.app} server is shutting down.`)
    this.notices.delete(scope)
    const entry = this.entries.get(scope)
    if (entry === undefined) return false
    this.enter(entry)
    try {
      return await entry.supervisor.stop(signal)
    } finally {
      this.leave(entry)
    }
  }

  /**
   * Hand over a scope's setup notes, such as the version of a worker that started.
   * @param scope - the scope.
   * @returns the notes not yet reported, oldest first; each note is handed over once.
   */
  takeNotes(scope: string): readonly string[] {
    const entry = this.entries.get(scope)
    return entry === undefined ? [] : entry.notes.splice(0)
  }

  /** Refuse the calls that wait for a worker, stop every worker, wait for them, and delete this process's folder. */
  async close(): Promise<void> {
    this.closed = true
    for (const waiter of [...this.waiting]) waiter.refuse(new WorkerError('WORKER_EXITED', `The ${this.options.app} server is shutting down.`))
    const entries = [...this.entries.values()]
    this.entries.clear()
    for (const entry of entries) this.disarm(entry)
    await Promise.all([...entries.map(async (entry) => { await entry.supervisor.close() }), ...this.stopping])
    await this.files.removeDirectory(this.folder)
  }

  /**
   * Fail a call of a scope that holds `notice` and that does not declare `afterLostState: 'run'`; the failure tells the
   * scope about the stop. As a supervisor's call acts on a stop in its turn, the call decides only after the code that
   * issued it yielded, so the calls issued together with it find the stop as well and fail the same way, while the
   * calls issued after it failed do not.
   * @throws WorkerError `WORKER_EXITED` with the stop's failure; the abort reason when `signal` aborted first, which
   *   tells the scope nothing and leaves the stop to its other calls.
   */
  private async failAfterStop(scope: string, notice: Notice, signal: AbortSignal | undefined): Promise<never> {
    notice.deciding += 1
    await Promise.resolve()
    notice.deciding -= 1
    const untold = this.notices.get(scope) === notice
    if (signal?.aborted === true) {
      const entry = this.entries.get(scope)
      // The entry of a call issued meanwhile came without the stop, as this call was to tell the scope about it.
      if (untold && notice.deciding === 0 && entry !== undefined) {
        this.notices.delete(scope)
        entry.supervisor.addLostState(notice.state)
      }
      throw abortError(signal)
    }
    if (untold) this.notices.delete(scope)
    throw notice.state.failure()
  }

  private leftBehind(name: string): boolean {
    if (!PROCESS_FOLDER.test(name)) return false
    const pid = Number(name)
    return pid === this.processId || (pid <= MAX_PROCESS_ID && this.processExited(pid))
  }

  /** Count one more call on an entry, which keeps its worker from the idle stop and its place from waiting calls. */
  private enter(entry: Entry): Entry {
    entry.active += 1
    entry.reclaimable = false
    this.disarm(entry)
    return entry
  }

  /** Clear an entry's idle stop and its wait for {@link Entry.reclaimable}. */
  private disarm(entry: Entry): void {
    if (entry.idle !== undefined) clearTimeout(entry.idle)
    if (entry.reclaim !== undefined) clearTimeout(entry.reclaim)
    entry.idle = undefined
    entry.reclaim = undefined
  }

  /**
   * Count one call less on an entry. Once it has none and is still its scope's entry, its idle stop and its wait for
   * {@link Entry.reclaimable} are armed, and when its worker is not running, a waiting call may take its place.
   */
  private leave(entry: Entry): void {
    entry.active -= 1
    entry.lastUsed = this.now()
    if (entry.active === 0 && this.entries.get(entry.scope.key) === entry) {
      this.armIdle(entry)
      if (!entry.supervisor.running) this.admitWaiting()
    }
  }

  /**
   * Wait until the scope has a place among the pool's workers, behind the calls that waited before.
   * @param key - the scope.
   * @param method - the waiting call's method, which the timeout error names.
   * @param timeoutMs - the call's budget; the wait may last what it leaves of `maxTimeoutMs`.
   * @param named - whether the call named its budget, which the timeout error then says to shorten.
   * @param signal - cancels the wait.
   * @returns the scope's entry, which counts the call.
   * @throws WorkerError `WORKER_TIMEOUT` when the wait runs out first, `WORKER_EXITED` when the pool closes; the
   *   abort reason when `signal` aborts.
   */
  private waitForPlace(key: string, method: string, timeoutMs: number, named: boolean, signal: AbortSignal | undefined): Promise<Entry> {
    if (signal?.aborted === true) return Promise.reject(abortError(signal))
    const called = this.now()
    const { promise, resolve, reject } = Promise.withResolvers<Entry>()
    // Aborted when the wait ends, which clears the budget's timer and removes the cancellation listener.
    const ended = new AbortController()
    const waiter: Waiter = {
      key,
      admit: (entry) => {
        this.dequeue(waiter, ended)
        resolve(this.enter(entry))
      },
      refuse: (error) => {
        this.dequeue(waiter, ended)
        reject(error)
      },
    }
    const timer = setTimeout(() => {
      waiter.refuse(this.waitExpired(method, Math.round(this.now() - called), timeoutMs, named))
    }, this.options.maxTimeoutMs - timeoutMs)
    ended.signal.addEventListener('abort', () => { clearTimeout(timer) }, { once: true })
    if (signal !== undefined) signal.addEventListener('abort', () => { waiter.refuse(abortError(signal)) }, { once: true, signal: ended.signal })
    this.waiting.push(waiter)
    this.admitWaiting()
    return promise
  }

  /** Take a waiter out of the queue and end its wait's timer and listener. */
  private dequeue(waiter: Waiter, ended: AbortController): void {
    this.waiting.splice(this.waiting.indexOf(waiter), 1)
    ended.abort()
  }

  /**
   * Admit the waiting calls that can go ahead, in arrival order: each whose scope has an entry, and each that finds a
   * place, below `maxWorkers`, that of a scope whose worker is not running and that has no call running, or that of
   * the least recently used scope whose worker has had no call for `reclaimIdleMs`.
   */
  private admitWaiting(): void {
    let index = 0
    while (!this.closed && index < this.waiting.length) {
      const waiter = this.waiting[index] as Waiter
      const entry = this.entries.get(waiter.key) ?? this.place(waiter.key)
      if (entry === undefined) index += 1
      else waiter.admit(entry)
    }
  }

  /**
   * A new entry for a scope when a place is free, once a scope with no call running and no running worker gave its
   * place up, or else once the least recently used scope whose worker has had no call for `reclaimIdleMs` gave its
   * place up, which stops its worker as the idle stop does.
   */
  private place(key: string): Entry | undefined {
    if (this.entries.size >= this.options.maxWorkers) {
      const free = [...this.entries.values()].find(entry => !entry.supervisor.running && entry.active === 0)
      if (free !== undefined) void this.retire(free, undefined)
      else {
        const idle = this.leastRecentlyUsedIdle(entry => entry.reclaimable)
        if (idle === undefined) return undefined
        void this.retire(idle, `The ${this.options.app} worker of this conversation was stopped after `
          + `${describeDuration(this.now() - idle.lastUsed)} without calls to make room for another conversation`)
      }
    }
    return this.createEntry(key)
  }

  /**
   * The error of a call whose wait for a place ran out. A call that named its budget, as the tools do from their
   * `timeout_seconds`, is told that a shorter one lets it wait longer.
   */
  private waitExpired(method: string, waited: number, timeoutMs: number, named: boolean): WorkerError {
    const { app, maxWorkers, idleTimeoutMs, reclaimIdleMs, maxTimeoutMs } = this.options
    return new WorkerError('WORKER_TIMEOUT', `This computer runs ${counted(maxWorkers, `${app} worker`)} at once, and `
      + `${maxWorkers === 1 ? 'another conversation holds it' : 'other conversations hold them'}; a worker is freed for a `
      + `waiting call after ${describeDuration(Math.min(idleTimeoutMs, reclaimIdleMs))} without calls. Call "${method}" waited `
      + `${String(waited)} ms for a free one, as long as its ${String(timeoutMs)} ms budget leaves of the ${String(maxTimeoutMs)} ms `
      + `that a call may take, so it did not run. ${named ? 'Pass a shorter timeout_seconds to let the call wait longer, call' : 'Call'} `
      + `the tool again later, or have fewer agents use ${app} at the same time.`)
  }

  /**
   * A new entry for a scope, whose supervisor takes over the stop that the scope's calls have not been told about,
   * unless calls that fail because of it are about to tell the scope.
   */
  private createEntry(key: string): Entry {
    this.serial += 1
    const scope: AppWorkerScope = { key, directory: join(this.folder, String(this.serial)) }
    const notes: string[] = []
    const notice = this.notices.get(key)
    const lost = notice === undefined || notice.deciding > 0 ? undefined : notice.state
    if (lost !== undefined) this.notices.delete(key)
    const entry: Entry = {
      scope,
      notes,
      supervisor: new WorkerSupervisor(async signal => await this.startScoped(scope, notes, signal), {
        requestTimeoutMs: this.options.requestTimeoutMs,
        closeGraceMs: this.options.closeGraceMs,
        // The scope keeps its place while a call runs; otherwise a waiting call may take it now.
        onExit: () => { this.admitWaiting() },
        lost,
      }),
      active: 0,
      lastUsed: this.now(),
      idle: undefined,
      reclaim: undefined,
      reclaimable: false,
    }
    this.entries.set(key, entry)
    return entry
  }

  private async startScoped(scope: AppWorkerScope, notes: string[], signal: AbortSignal): Promise<JsonLineWorker> {
    const previous = this.starting
    const turn = Promise.withResolvers<void>()
    // The next start waits for this one and for the starts before it, also when this one is cancelled while it waits.
    this.starting = previous.then(() => turn.promise)
    try {
      await untilTurn(previous, signal)
      try {
        await this.freeMemory(scope.key, signal)
        await this.files.makeDirectory(scope.directory)
        return await this.options.start(signal, scope)
      } finally {
        // Starts run one at a time, so the notes gathered now belong to this scope's start.
        notes.push(...this.options.takeNotes())
      }
    } finally {
      turn.resolve()
    }
  }

  /**
   * Stop the least recently used running workers of other scopes that have no call running, one at a time, until
   * the computer has `minAvailableMemoryBytes` available.
   * @throws WorkerError `LOW_MEMORY` when memory is still short and no such worker is left.
   */
  private async freeMemory(key: string, signal: AbortSignal): Promise<void> {
    for (;;) {
      const shortage = memoryShortage(this.options.minAvailableMemoryBytes, this.availableMemory)
      if (shortage === undefined) return
      const idle = this.leastRecentlyUsedIdle(entry => entry.scope.key !== key && entry.supervisor.running)
      if (idle === undefined) throw new WorkerError('LOW_MEMORY', lowMemoryMessage(`a ${this.options.app} worker`, shortage))
      await untilTurn(this.release(idle, `The ${this.options.app} worker of this conversation was stopped to free memory for another `
        + 'conversation'), signal)
    }
  }

  /** The least recently used entry that has no call running and that `eligible` accepts. */
  private leastRecentlyUsedIdle(eligible: (entry: Entry) => boolean): Entry | undefined {
    let oldest: Entry | undefined
    for (const entry of this.entries.values()) {
      if (entry.active === 0 && eligible(entry) && (oldest === undefined || entry.lastUsed < oldest.lastUsed)) oldest = entry
    }
    return oldest
  }

  /**
   * Arm an entry's idle stop, and its wait of `reclaimIdleMs`, after which the entry is {@link Entry.reclaimable} and
   * the waiting calls that its place lets go ahead are admitted.
   */
  private armIdle(entry: Entry): void {
    entry.idle = setTimeout(() => {
      entry.idle = undefined
      if (entry.active === 0 && this.entries.get(entry.scope.key) === entry) {
        void this.release(entry, `The ${this.options.app} worker of this conversation stopped after ${describeDuration(this.options.idleTimeoutMs)} `
          + 'without calls')
      }
    }, this.options.idleTimeoutMs)
    entry.idle.unref()
    entry.reclaim = setTimeout(() => {
      entry.reclaim = undefined
      if (entry.active === 0 && this.entries.get(entry.scope.key) === entry) {
        entry.reclaimable = true
        this.admitWaiting()
      }
    }, this.options.reclaimIdleMs)
    entry.reclaim.unref()
  }

  /**
   * Remove a scope's entry, stop its worker in the background, and admit the waiting calls that its place lets go
   * ahead; the scope's next calls are told about the stop as {@link WorkerPool.retire} describes.
   * @param notice - what stopped the worker, which the scope is told.
   * @returns settles once the worker stopped and its folder is gone; it never rejects.
   */
  private release(entry: Entry, notice: string): Promise<void> {
    const stop = this.retire(entry, notice)
    this.admitWaiting()
    return stop
  }

  /**
   * Remove a scope's entry and stop its worker in the background. The scope's next calls are told about a stop of the
   * worker that no call has told the scope about yet, such as an exit between calls, or else, when the worker is
   * running, about this stop, which `notice` names.
   * @param notice - what stops the worker, such as an idle stop, or `undefined` for a scope that gives its place up.
   * @returns settles once the worker stopped and its folder is gone; it never rejects.
   */
  private retire(entry: Entry, notice: string | undefined): Promise<void> {
    this.entries.delete(entry.scope.key)
    this.disarm(entry)
    const lost = entry.supervisor.takeLostState()
      ?? (entry.supervisor.running && notice !== undefined ? new LostState(notice) : undefined)
    if (lost !== undefined) {
      this.notices.delete(entry.scope.key)
      this.notices.set(entry.scope.key, { state: lost, deciding: 0 })
      while (this.notices.size > MAX_NOTICES) this.notices.delete(this.notices.keys().next().value as string)
    }
    const stop = (async () => {
      await entry.supervisor.close()
      await this.files.removeDirectory(entry.scope.directory)
    })().catch((error: unknown) => {
      // The worker has stopped; a folder that could not be deleted goes when the next server process prepares the pool.
      void error
    })
    this.stopping.add(stop)
    void stop.finally(() => { this.stopping.delete(stop) })
    // The next start, such as that of the waiting call that takes the place, waits until this worker has exited.
    this.starting = Promise.all([this.starting, stop]).then(() => undefined)
    return stop
  }
}
