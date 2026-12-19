/**
 * The runner of the sets of paid generations that one tool call makes, such as a game's icons or its sound effects:
 * items start in order, at most a limiter's number at once across every set that shares it, and each item ends made,
 * failed, stopped, or not started, as the plugin's `classify` reads each failed attempt. A busy answer waits, narrows the
 * set, and tries the item again; a stop lets the requests in flight finish; no item starts at or after the deadline;
 * cancelling aborts the requests in flight. The runner holds no text for a model: each plugin words its own result.
 * @module @deepseek-ai/dsh-game-mcp/src/run-set
 */
import { setTimeout as delay } from 'node:timers/promises'

/** Seconds a busy answer waits when it names no retry-after. */
const BUSY_SECONDS = 2

/** Most seconds one busy answer waits, whatever retry-after it names. */
const MAX_BUSY_SECONDS = 30

/** Successes in a row after which a narrowed set runs one more item at once again. */
const SUCCESSES_TO_WIDEN = 3

/** Longest delay one Node timer takes; a later deadline is waited for in steps. */
const MAX_TIMER_MS = 2_147_483_647

/**
 * How many generations run at once, shared by every set of one plugin on this computer: the plugin makes one with
 * {@link createLimiter} when it starts and passes it to each {@link runSet}, so two agents that generate at the same
 * time share it. Its places go to waiting sets in the order they asked.
 */
export interface SetLimiter {
  /** Most generations that run at once. */
  readonly max: number
}

/** Why an item did not start: the set stopped, the service stayed busy, the time ran out, or the call was cancelled. */
export type NotStartedReason = 'stopped' | 'busy' | 'time' | 'cancelled'

/** What became of one item of a set. */
export type SetOutcome<T> =
  | { readonly status: 'made'; readonly value: T }
  /** This item cannot be made; the set went on. */
  | { readonly status: 'failed'; readonly reason: string }
  /** The set stopped at this item, as for the usage limit, a refused sign-in, or a service that is down. */
  | { readonly status: 'stopped'; readonly reason: string }
  | { readonly status: 'not_started'; readonly reason: NotStartedReason }

/** What a failed attempt means for the item and the set. */
export type SetFailure =
  /** Busy, as a 429: wait `retryAfterSeconds` (2 when absent, at most 30), narrow the set by one, and try again. */
  | { readonly kind: 'busy'; readonly retryAfterSeconds?: number | undefined }
  /** Try again after `afterMs`, at most `times` more times for the item; then the item fails. */
  | { readonly kind: 'retry'; readonly afterMs: number; readonly times: number }
  /** Try again once after `afterMs`, as for a 503; a second such answer stops the set. */
  | { readonly kind: 'retry_then_stop'; readonly afterMs: number }
  /** The item fails and the set goes on, as for a 400, 413, 422, or a safety block. */
  | { readonly kind: 'fail' }
  /** The set stops, as for a 401, 402, or 403. */
  | { readonly kind: 'stop' }

/** How long {@link gatewayStatusFailure} has an item wait before it is tried again. */
export interface GatewayPauses {
  /** Milliseconds before an item that met a 502 or 504 is tried once more. */
  readonly retryMs: number
  /** Milliseconds before an item that met a 503 is tried once more. */
  readonly unavailableMs: number
}

/**
 * What a WASD Engine gateway status means for the item and the set. A busy gateway (429) waits its retry-after; a 502 or
 * 504 is tried once more; a 503 once more, and then the set stops. A refused sign-in (401, 403) and the usage limit (402)
 * stop the set. Any other status, and none, fails the item alone.
 * @param status - the answer's HTTP status, or undefined when the request got none.
 * @param retryAfterSeconds - the seconds of the answer's `retry-after` header, as {@link retryAfterSeconds} reads it.
 * @param pauses - how long to wait before an item is tried again.
 * @returns what the runner does.
 */
export function gatewayStatusFailure(status: number | undefined, retryAfterSeconds: number | undefined, pauses: GatewayPauses): SetFailure {
  switch (status) {
    case 429:
      return { kind: 'busy', retryAfterSeconds }
    case 503:
      return { kind: 'retry_then_stop', afterMs: pauses.unavailableMs }
    case 502:
    case 504:
      return { kind: 'retry', afterMs: pauses.retryMs, times: 1 }
    case 401:
    case 402:
    case 403:
      return { kind: 'stop' }
    default:
      return { kind: 'fail' }
  }
}

/**
 * The seconds of an answer's `retry-after` header in its delay-seconds form.
 * @param response - the answer.
 * @returns the seconds, or undefined when the header is missing or names a date.
 */
export function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after')
  const seconds = header === null || header.trim() === '' ? Number.NaN : Number(header)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

/**
 * The codes of the connection failures that come before a request is sent: a refused connection, a host name that does
 * not resolve, for now or at all, and no connection within undici's connect timeout.
 */
const UNSENT_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])

/**
 * Whether a failed `fetch` never sent its request, so that the server cannot have made or charged anything for it: true
 * only for the `TypeError` whose cause is a refused connection, a host name that does not resolve, or a connection that
 * did not open in time. Any other failure, such as a connection reset or closed before the answer, can come after the
 * server read the request; a paid request that failed so may have been charged, and trying it again may pay for it
 * twice.
 * @param error - what `fetch` threw.
 * @returns true when the request was never sent.
 */
export function requestNeverSent(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false
  const { cause } = error
  return typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string' && UNSENT_CODES.has(cause.code)
}

/**
 * What a failed `fetch` says, with the reasons it wraps: Node's `fetch` throws a `TypeError` that says only "fetch
 * failed" and keeps the reason, such as a reset connection, a host name that does not resolve, or a file that could not
 * be read, in its `cause`. Each reason adds its code when its message lacks it.
 * @param error - what `fetch` threw, or what reading its answer threw.
 * @returns such as `fetch failed: read ECONNRESET` or `fetch failed: other side closed (UND_ERR_SOCKET)`.
 */
export function fetchFailureText(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  // Four levels hold undici's chains; a cause that loops ends there too.
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth++) {
    const message = current instanceof Error ? current.message : typeof current === 'string' ? current : ''
    const code = typeof current === 'object' && 'code' in current && typeof current.code === 'string' ? current.code : undefined
    const part = code === undefined || message.includes(code) ? message : message === '' ? code : `${message} (${code})`
    if (part !== '' && !parts.includes(part)) parts.push(part)
    current = current instanceof Error ? current.cause : undefined
  }
  return parts.join(': ')
}

/** How {@link runSet} runs a set. */
export interface RunSetOptions<I> {
  /** The plugin's limiter, from {@link createLimiter}. */
  readonly limiter: SetLimiter
  /** Maps a thrown error to what to do; the error's message becomes the reason. A throw from it rejects the whole run. */
  readonly classify: (error: unknown, item: I) => SetFailure
  /** Most times one item is tried again after busy answers. */
  readonly busyRetries: number
  /**
   * Most milliseconds of busy waiting a call: the time during which at least one of its items waits on a busy answer,
   * so that waits at the same time count once.
   */
  readonly busyWaitMs: number
  /** No item starts at or after this time, a value of the `now` clock. */
  readonly deadline: number
  /** Cancels the call: aborts the requests in flight and starts nothing more. */
  readonly signal: AbortSignal
  /** The clock in milliseconds. Default: `performance.now()`. */
  readonly now?: (() => number) | undefined
  /** Wait `ms` milliseconds, rejecting once `signal` aborts. Default: a Node timer. */
  readonly sleep?: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined
}

/** What became of a set. */
export interface SetRun<T> {
  /** One outcome per item, in item order. */
  readonly outcomes: readonly SetOutcome<T>[]
  /**
   * Busy waits of this call: how many busy answers it waited on, and the seconds that passed while at least one of its
   * items waited on one. Waits at the same time count once, and a wait that the end of the set cut counts until then.
   */
  readonly waits: { readonly count: number; readonly seconds: number }
}

/** The places of a {@link SetLimiter}: the items running, and the line of items waiting for a place. */
class Places implements SetLimiter {
  #running = 0
  readonly #line: Array<() => void> = []

  /**
   * @param max - most items that run at once.
   */
  constructor(readonly max: number) {}

  /**
   * Take a place: at once when one is free, else when one is handed on, in the order asked.
   * @param signal - gives up waiting once it aborts.
   * @returns true holding a place; false when the signal aborted first.
   */
  async take(signal: AbortSignal): Promise<boolean> {
    if (this.#running < this.max) {
      this.#running++
      return true
    }
    if (signal.aborted) return false
    return await new Promise<boolean>((resolve) => {
      const grant = (): void => {
        signal.removeEventListener('abort', leave)
        resolve(true)
      }
      const leave = (): void => {
        this.#line.splice(this.#line.indexOf(grant), 1)
        resolve(false)
      }
      this.#line.push(grant)
      signal.addEventListener('abort', leave, { once: true })
    })
  }

  /** Give a place back: to the first item in line, or free. */
  give(): void {
    const next = this.#line.shift()
    if (next === undefined) this.#running--
    else next()
  }
}

/**
 * A limiter for {@link runSet}.
 * @param max - most generations that run at once, a whole number from 1.
 * @returns the limiter.
 * @throws {RangeError} when `max` is not a whole number from 1.
 */
export function createLimiter(max: number): SetLimiter {
  if (!Number.isInteger(max) || max < 1) throw new RangeError(`A limiter runs at least 1 generation at once, not ${max}.`)
  return new Places(max)
}

/**
 * Run a set of paid generations. Items start in order, at most the limiter's number at once across every set that
 * shares it, and `make` never runs twice at once for one item. Each failed attempt goes through `classify`:
 * - `busy` lowers this call's number at once by 1 (never under 1; it rises by 1 again after 3 successes in a row), waits
 *   its retry-after (2 s when absent, at most 30 s), and tries the same item again ahead of the items still waiting, up
 *   to `busyRetries` times an item and `busyWaitMs` of busy waiting a call, the time during which at least one of its
 *   items waits on a busy answer. A busy answer past the item's `busyRetries`, or whose wait would take the call's busy
 *   waiting past `busyWaitMs` (the waits already running counted to their ends), ends the set instead: the requests in
 *   flight finish and keep their outcomes, and the item and the items not started are `not_started` with reason `busy`.
 * - `retry` and `retry_then_stop` try the item again after their pause; `fail` fails the item and the set goes on.
 * - `stop`, and a second `retry_then_stop` of one item, mark the item `stopped`; the requests in flight finish and keep
 *   their outcomes, and the items not started are `not_started` with reason `stopped`.
 *
 * An item that waits, after a busy answer or before a retry, gives up its place meanwhile, so the next item may start.
 * No attempt starts at or after `deadline`: the items left are `not_started` with reason `time`, and a wait that the
 * deadline cuts ends at once. An aborted `signal` aborts the requests in flight, whose items are `not_started` with
 * reason `cancelled` unless their request finished, and leaves the rest `not_started`, `cancelled`.
 * @param items - the items, in order.
 * @param make - makes one item; its signal aborts when the call is cancelled or the run fails.
 * @param options - the limiter, `classify`, the busy limits, the deadline, the call's signal, and the clock.
 * @returns one outcome per item, in item order, and the busy waits.
 * @throws {TypeError} when the limiter is not one that {@link createLimiter} made. A throw from `classify`, or a rejection
 * of `sleep` other than at the end of the set, fails the run: it aborts the requests in flight and, once they have ended,
 * rejects with that error.
 */
export async function runSet<I, T>(
  items: readonly I[],
  make: (item: I, index: number, signal: AbortSignal) => Promise<T>,
  options: RunSetOptions<I>,
): Promise<SetRun<T>> {
  const places = options.limiter
  if (!(places instanceof Places)) throw new TypeError('runSet takes a limiter that createLimiter made.')
  return await new SetRunner(items, make, options, places).run()
}

/** One attempt at an item: made, failed with an error, not started because the set ended, or aborted with the call. */
type Attempt<T> =
  | { readonly kind: 'made'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'ended'; readonly reason: NotStartedReason }
  | { readonly kind: 'cancelled' }

/** How often one item was tried again: after busy answers, after `retry` answers, and whether its `retry_then_stop` try is used. */
interface Tries {
  busy: number
  again: number
  lastTry: boolean
}

/** An item waiting for this call's own place, and how it learns whether it may go. */
interface Waiting {
  readonly index: number
  readonly answer: (ended: NotStartedReason | undefined) => void
}

/** A wait before an item is tried again: after a busy answer, or the pause of a retry answer. */
interface Pause {
  readonly ms: number
  readonly busy: boolean
}

/**
 * The busy waits of one call: how many began, and the time during which at least one of them ran, so that waits at the
 * same time count once.
 */
class BusyWaits {
  /** Busy waits begun. */
  count = 0
  /** Milliseconds of the spans of waiting that have ended. */
  #ended = 0
  /** Waits running now. */
  #running = 0
  /** When the span of the waits running now began. */
  #since = 0
  /** When the last of the waits running now is to end. */
  #until = 0

  /**
   * The busy waiting so far.
   * @param now - the clock now.
   * @returns the milliseconds during which at least one wait ran.
   */
  waited(now: number): number {
    return this.#ended + (this.#running > 0 ? now - this.#since : 0)
  }

  /**
   * The busy waiting once a wait that begins now has ended, if no other begins: the waiting so far, and the time until
   * the last of the waits running now, or this one, ends.
   * @param now - the clock now.
   * @param ms - the wait.
   * @returns the milliseconds.
   */
  after(now: number, ms: number): number {
    const until = this.#running > 0 ? Math.max(this.#until, now + ms) : now + ms
    return this.waited(now) + until - now
  }

  /**
   * Count a wait that begins now.
   * @param now - the clock now.
   * @param ms - the wait.
   */
  begin(now: number, ms: number): void {
    if (this.#running === 0) {
      this.#since = now
      this.#until = now
    }
    this.#until = Math.max(this.#until, now + ms)
    this.#running++
    this.count++
  }

  /**
   * Count the end of a wait, after its full time or cut short.
   * @param now - the clock now.
   */
  end(now: number): void {
    this.#running--
    if (this.#running === 0) this.#ended += now - this.#since
  }
}

/** One run of {@link runSet}: the call's own number at once, its line, its busy waits, and how it ended. */
class SetRunner<I, T> {
  readonly #items: readonly I[]
  readonly #make: (item: I, index: number, signal: AbortSignal) => Promise<T>
  readonly #options: RunSetOptions<I>
  readonly #places: Places
  readonly #now: () => number
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>
  /** Ends every wait of the set once the set ends, and the deadline's timer once the run ends. */
  readonly #quit = new AbortController()
  /** Aborts the requests in flight after an error that rejects the run. */
  readonly #broken = new AbortController()
  /** The signal of each request: the call's, or the run's failure. */
  readonly #request: AbortSignal
  #width: number
  #streak = 0
  #active = 0
  readonly #line: Waiting[] = []
  #ended: NotStartedReason | undefined
  #failure: { readonly error: unknown } | undefined
  readonly #waits = new BusyWaits()

  /**
   * @param items - the items.
   * @param make - makes one item.
   * @param options - the run's options.
   * @param places - the limiter's places.
   */
  constructor(
    items: readonly I[],
    make: (item: I, index: number, signal: AbortSignal) => Promise<T>,
    options: RunSetOptions<I>,
    places: Places,
  ) {
    this.#items = items
    this.#make = make
    this.#options = options
    this.#places = places
    this.#now = options.now ?? ((): number => performance.now())
    this.#sleep = options.sleep ?? (async (ms, signal): Promise<void> => { await delay(ms, undefined, { signal }) })
    this.#request = AbortSignal.any([options.signal, this.#broken.signal])
    this.#width = places.max
  }

  /**
   * Run every item to its outcome.
   * @returns the outcomes and the busy waits.
   */
  async run(): Promise<SetRun<T>> {
    const cancel = (): void => { this.#end('cancelled') }
    this.#options.signal.addEventListener('abort', cancel, { once: true })
    if (this.#options.signal.aborted) cancel()
    const deadline = this.#watchDeadline()
    const outcomes: Array<SetOutcome<T>> = []
    try {
      await Promise.all(this.#items.map(async (item, index) => {
        try {
          outcomes[index] = await this.#item(item, index)
        } catch (error) {
          this.#fail(error)
        }
      }))
    } finally {
      this.#options.signal.removeEventListener('abort', cancel)
      this.#quit.abort()
      await deadline
    }
    if (this.#failure !== undefined) throw this.#failure.error
    return { outcomes, waits: { count: this.#waits.count, seconds: this.#waits.waited(this.#now()) / 1000 } }
  }

  /**
   * Run one item until its outcome.
   * @param item - the item.
   * @param index - its place in the set.
   * @returns its outcome.
   */
  async #item(item: I, index: number): Promise<SetOutcome<T>> {
    const tries: Tries = { busy: 0, again: 0, lastTry: false }
    for (;;) {
      const ended = await this.#enter(index)
      if (ended !== undefined) return { status: 'not_started', reason: ended }
      let next: SetOutcome<T> | Pause
      try {
        next = await this.#step(item, index, tries)
      } finally {
        this.#leave()
      }
      if ('status' in next) return next
      const cut = await this.#pause(next)
      if (cut !== undefined) return { status: 'not_started', reason: cut }
    }
  }

  /**
   * Try an item once while it holds one of this call's places, and read what came of it, so that a busy answer narrows
   * the call before the place goes to another item.
   * @param item - the item.
   * @param index - its place in the set.
   * @param tries - how often the item was tried again so far; this step counts its own.
   * @returns the item's outcome, or the wait before it is tried again.
   */
  async #step(item: I, index: number, tries: Tries): Promise<SetOutcome<T> | Pause> {
    const attempt = await this.#attempt(item, index)
    if (attempt.kind === 'made') {
      this.#succeeded()
      return { status: 'made', value: attempt.value }
    }
    if (attempt.kind === 'ended') return { status: 'not_started', reason: attempt.reason }
    if (attempt.kind === 'cancelled') return { status: 'not_started', reason: 'cancelled' }
    this.#streak = 0
    const failure = this.#options.classify(attempt.error, item)
    const reason = attempt.error instanceof Error ? attempt.error.message : String(attempt.error)
    switch (failure.kind) {
      case 'fail':
        return { status: 'failed', reason }
      case 'stop':
        this.#end('stopped')
        return { status: 'stopped', reason }
      case 'retry_then_stop':
        if (tries.lastTry) {
          this.#end('stopped')
          return { status: 'stopped', reason }
        }
        tries.lastTry = true
        return { ms: failure.afterMs, busy: false }
      case 'retry':
        if (tries.again >= failure.times) return { status: 'failed', reason }
        tries.again++
        return { ms: failure.afterMs, busy: false }
      case 'busy':
        return this.#busy(failure.retryAfterSeconds, tries)
    }
  }

  /**
   * Read a busy answer: narrow the call by one and begin its wait, or end the set once the item has been tried enough or
   * the wait would take the call's busy waiting past its limit.
   * @param retryAfterSeconds - the wait the answer named, if any.
   * @param tries - how often the item was tried again so far; counts this answer.
   * @returns the wait, or the item's outcome when the set ends instead.
   */
  #busy(retryAfterSeconds: number | undefined, tries: Tries): SetOutcome<T> | Pause {
    if (this.#ended !== undefined) return { status: 'not_started', reason: this.#ended }
    tries.busy++
    const seconds = retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds)
      ? Math.min(MAX_BUSY_SECONDS, Math.max(0, retryAfterSeconds))
      : BUSY_SECONDS
    const ms = seconds * 1000
    const now = this.#now()
    if (tries.busy > this.#options.busyRetries || this.#waits.after(now, ms) > this.#options.busyWaitMs) {
      this.#end('busy')
      return { status: 'not_started', reason: 'busy' }
    }
    this.#width = Math.max(1, this.#width - 1)
    // Counted from the answer rather than from the sleep, so that another item's busy answer in between sees this wait.
    this.#waits.begin(now, ms)
    return { ms, busy: true }
  }

  /**
   * Take a limiter's place and make the item, unless the set ended or the deadline passed meanwhile.
   * @param item - the item.
   * @param index - its place in the set.
   * @returns what the attempt came to.
   */
  async #attempt(item: I, index: number): Promise<Attempt<T>> {
    // The limiter refuses a place only once the set has ended.
    const placed = await this.#places.take(this.#quit.signal)
    try {
      if (this.#now() >= this.#options.deadline) this.#end('time')
      if (this.#ended !== undefined) return { kind: 'ended', reason: this.#ended }
      try {
        return { kind: 'made', value: await this.#make(item, index, this.#request) }
      } catch (error) {
        return this.#request.aborted ? { kind: 'cancelled' } : { kind: 'failed', error }
      }
    } finally {
      if (placed) this.#places.give()
    }
  }

  /**
   * Wait for one of this call's own places, which go in item order.
   * @param index - the item's place in the set.
   * @returns undefined holding a place, or why the set ended first.
   */
  async #enter(index: number): Promise<NotStartedReason | undefined> {
    if (this.#ended !== undefined) return this.#ended
    return await new Promise((answer) => {
      const after = this.#line.findIndex(waiting => waiting.index > index)
      this.#line.splice(after < 0 ? this.#line.length : after, 0, { index, answer })
      this.#pump()
    })
  }

  /** Give the free places of this call to the first items in line. */
  #pump(): void {
    while (this.#ended === undefined && this.#active < this.#width) {
      const next = this.#line.shift()
      if (next === undefined) return
      this.#active++
      next.answer(undefined)
    }
  }

  /** Give back one of this call's own places. */
  #leave(): void {
    this.#active--
    this.#pump()
  }

  /** Count a success; after enough in a row, run one more item at once again, up to the limiter's number. */
  #succeeded(): void {
    this.#streak++
    if (this.#streak < SUCCESSES_TO_WIDEN) return
    this.#streak = 0
    if (this.#width < this.#places.max) {
      this.#width++
      this.#pump()
    }
  }

  /**
   * Wait before an item is tried again, giving up once the set ends; a busy wait counts until it ends.
   * @param pause - the wait.
   * @returns undefined after the wait, or why the set ended.
   */
  async #pause(pause: Pause): Promise<NotStartedReason | undefined> {
    try {
      if (this.#ended === undefined) await this.#sleep(pause.ms, this.#quit.signal)
    } catch (error) {
      if (!this.#quit.signal.aborted) throw error
    } finally {
      if (pause.busy) this.#waits.end(this.#now())
    }
    return this.#ended
  }

  /** End the set at the deadline, unless the run ends first. */
  async #watchDeadline(): Promise<void> {
    try {
      for (let left = this.#options.deadline - this.#now(); left > 0; left = this.#options.deadline - this.#now()) {
        await this.#sleep(Math.min(left, MAX_TIMER_MS), this.#quit.signal)
      }
      this.#end('time')
    } catch (error) {
      if (!this.#quit.signal.aborted) this.#fail(error)
    }
  }

  /**
   * End the set: nothing more starts, and every item waiting gets the reason. The first reason stays.
   * @param reason - why.
   */
  #end(reason: NotStartedReason): void {
    if (this.#ended !== undefined) return
    this.#ended = reason
    for (const waiting of this.#line.splice(0)) waiting.answer(reason)
    this.#quit.abort()
  }

  /**
   * Fail the run: end the set and abort the requests in flight. The first error is the one the run rejects with.
   * @param error - the error.
   */
  #fail(error: unknown): void {
    this.#failure ??= { error }
    this.#end('cancelled')
    this.#broken.abort()
  }
}
