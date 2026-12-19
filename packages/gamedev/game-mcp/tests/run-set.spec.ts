/**
 * The runner of sets of paid generations (`runSet` of the kit), on a fake clock: the order and number of the items
 * running, busy waits with narrowing and widening, the busy limits, stops, retries, the deadline, cancelling, and the
 * errors that reject a run; what a gateway status and its retry-after header mean for the runner; and which failures
 * of `fetch` never sent the request.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  createLimiter, gatewayStatusFailure, requestNeverSent, retryAfterSeconds, runSet, type RunSetOptions, type SetFailure, type SetLimiter,
  type SetRun,
} from '../src/kit.ts'

/** A clock whose time moves only when a test advances it; its sleeps end in time order and reject once aborted. */
class FakeClock {
  time = 0
  readonly #timers: Array<{ readonly at: number; readonly fire: () => void }> = []

  readonly now = (): number => this.time

  readonly sleep = async (ms: number, signal: AbortSignal): Promise<void> => {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const timer = {
        at: this.time + ms,
        fire: (): void => {
          signal.removeEventListener('abort', abort)
          resolve()
        },
      }
      const abort = (): void => {
        this.#timers.splice(this.#timers.indexOf(timer), 1)
        reject(new Error('The sleep was aborted.'))
      }
      this.#timers.push(timer)
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  /** Move the clock `ms` on, ending each sleep that falls due in time order and letting the promises run after each. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms
    for (;;) {
      await settle()
      const due = this.#timers.filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      this.#timers.splice(this.#timers.indexOf(due), 1)
      this.time = due.at
      due.fire()
    }
    this.time = end
    await settle()
  }
}

/** Let every promise callback that waits on no timer run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve))
}

/** A failed attempt that `classify` reads as its failure. */
class Answer extends Error {
  constructor(readonly failure: SetFailure, message: string) {
    super(message)
  }
}

const busy = (retryAfterSeconds?: number): Answer => new Answer({ kind: 'busy', retryAfterSeconds }, 'busy')
const retry = (afterMs: number, times: number): Answer => new Answer({ kind: 'retry', afterMs, times }, 'timed out')
const unavailable = (afterMs: number): Answer => new Answer({ kind: 'retry_then_stop', afterMs }, 'service unavailable')
const refused = (): Answer => new Answer({ kind: 'fail' }, 'refused: the prompt names a real person')
const limit = (): Answer => new Answer({ kind: 'stop' }, 'usage limit reached')

/** Reads an {@link Answer}'s failure; anything else fails its item. */
function classify(error: unknown): SetFailure {
  return error instanceof Answer ? error.failure : { kind: 'fail' }
}

/** What each attempt at an item answers, in turn; an item with no answer left is made. */
type Script = Readonly<Record<string, ReadonlyArray<Answer | string>>>

/**
 * A `make` that takes `took` milliseconds of the fake clock an attempt (1 s unless the item names another), then answers
 * from the script, and logs when each attempt starts and how many run at once.
 */
function generator(clock: FakeClock, script: Script = {}, took: Readonly<Record<string, number>> = {}) {
  const answers = new Map(Object.entries(script).map(([item, list]) => [item, [...list]]))
  const log: string[] = []
  const signals = new Map<string, AbortSignal>()
  const runningItems = new Set<string>()
  let running = 0
  let most = 0
  let twice = false
  const make = async (item: string, _index: number, signal: AbortSignal): Promise<string> => {
    log.push(`${String(clock.time / 1000)}s ${item}`)
    if (runningItems.has(item)) twice = true
    runningItems.add(item)
    signals.set(item, signal)
    running++
    most = Math.max(most, running)
    try {
      await clock.sleep(took[item] ?? 1000, signal)
      const answer = answers.get(item)?.shift()
      if (answer !== undefined) throw answer
      return item.toUpperCase()
    } finally {
      running--
      runningItems.delete(item)
    }
  }
  return { log, signals, make, most: (): number => most, twice: (): boolean => twice }
}

/** Options with room for any wait: 5 busy tries an item, 10 minutes of busy waits, a deadline an hour away. */
function options(clock: FakeClock, limiter: SetLimiter, signal = new AbortController().signal): RunSetOptions<string> {
  return {
    limiter,
    classify,
    busyRetries: 5,
    busyWaitMs: 600_000,
    deadline: 3_600_000,
    signal,
    now: clock.now,
    sleep: clock.sleep,
  }
}

/** Start a run and keep its result, so a test can advance the clock and read the result once it is in. */
function started<T>(run: Promise<SetRun<T>>): { result: () => SetRun<T> | undefined; error: () => unknown; done: Promise<unknown> } {
  let result: SetRun<T> | undefined
  let error: unknown
  const done = run.then((value) => { result = value }, (reason: unknown) => { error = reason })
  return { result: () => result, error: () => error, done }
}

describe('runSet', () => {
  it('starts items in order, at most the limiter number at once, and gives one outcome per item in item order', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c', 'd', 'e']
    const make = generator(clock, {}, { a: 3000 })
    const run = started(runSet(items, make.make, options(clock, createLimiter(2))))
    await clock.advance(10_000)
    expect(make.log).toEqual(['0s a', '0s b', '1s c', '2s d', '3s e'])
    expect(make.most()).toBe(2)
    expect(run.result()).toEqual({
      outcomes: items.map(item => ({ status: 'made', value: item.toUpperCase() })),
      waits: { count: 0, seconds: 0 },
    })
  })

  it('shares the limiter number across calls, handing each freed place to the first that asked for one', async () => {
    const clock = new FakeClock()
    const limiter = createLimiter(2)
    const make = generator(clock)
    const first = started(runSet(['a1', 'a2', 'a3'], make.make, options(clock, limiter)))
    const second = started(runSet(['b1', 'b2'], make.make, options(clock, limiter)))
    await clock.advance(10_000)
    expect(make.log).toEqual(['0s a1', '0s a2', '1s b1', '1s b2', '2s a3'])
    expect(make.most()).toBe(2)
    expect(first.result()?.outcomes.map(outcome => outcome.status)).toEqual(['made', 'made', 'made'])
    expect(second.result()?.outcomes.map(outcome => outcome.status)).toEqual(['made', 'made'])
  })

  it('on a busy answer narrows the call by one at once, waits, tries the item again, and widens after 3 successes', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    const make = generator(clock, { a: [busy(1)] }, { b: 2000 })
    const run = started(runSet(items, make.make, options(clock, createLimiter(2))))
    await clock.advance(20_000)
    // At 1 s the busy answer leaves this call one place: c waits for b, and a, back from its wait, waits for c.
    // At 4 s a has made the third success in a row since the busy answer, so two items run at once again.
    expect(make.log).toEqual(['0s a', '0s b', '2s c', '3s a', '4s d', '4s e', '5s f', '5s g'])
    expect(run.result()?.outcomes.every(outcome => outcome.status === 'made')).toBe(true)
    expect(run.result()?.waits).toEqual({ count: 1, seconds: 1 })
  })

  it('never narrows a call under one item at once, and gives a waiting item\'s place to the next item meanwhile', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b']
    const make = generator(clock, { a: [busy(1), busy(1), busy(1)] })
    const run = started(runSet(items, make.make, options(clock, createLimiter(1))))
    await clock.advance(20_000)
    expect(make.log).toEqual(['0s a', '1s b', '2s a', '4s a', '6s a'])
    expect(run.result()).toEqual({
      outcomes: [{ status: 'made', value: 'A' }, { status: 'made', value: 'B' }],
      waits: { count: 3, seconds: 3 },
    })
  })

  it('waits the retry-after of a busy answer, at most 30 s, and 2 s when it names none', async () => {
    const clock = new FakeClock()
    const make = generator(clock, { a: [busy(45), busy(), busy(Number.NaN), busy(-3), busy(0.5)] })
    const run = started(runSet(['a'], make.make, options(clock, createLimiter(1))))
    await clock.advance(60_000)
    expect(make.log).toEqual(['0s a', '31s a', '34s a', '37s a', '38s a', '39.5s a'])
    expect(run.result()).toEqual({ outcomes: [{ status: 'made', value: 'A' }], waits: { count: 5, seconds: 34.5 } })
  })

  it('gives up after busyRetries busy answers for one item: the requests in flight finish, the rest is not started, busy', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock, { a: [busy(), busy()] }, { b: 9000 })
    const run = started(runSet(items, make.make, { ...options(clock, createLimiter(2)), busyRetries: 1 }))
    await clock.advance(9500)
    expect(run.result()).toBeUndefined()
    await clock.advance(10_000)
    expect(make.log).toEqual(['0s a', '0s b', '9s a'])
    expect(run.result()).toEqual({
      outcomes: [{ status: 'not_started', reason: 'busy' }, { status: 'made', value: 'B' }, { status: 'not_started', reason: 'busy' }],
      waits: { count: 1, seconds: 2 },
    })
  })

  it('counts the busy answers of each item on its own', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b']
    const make = generator(clock, { a: [busy(), busy(), busy()], b: [busy(), busy()] })
    const run = started(runSet(items, make.make, { ...options(clock, createLimiter(1)), busyRetries: 2 }))
    await clock.advance(20_000)
    expect(make.log).toEqual(['0s a', '1s b', '3s a', '4s b', '6s a'])
    // The four 2 s waits ran from 1 s to 3 s, 2 s to 4 s, 4 s to 6 s, and 5 s to 7 s: 6 s of busy waiting.
    expect(run.result()).toEqual({
      outcomes: [{ status: 'not_started', reason: 'busy' }, { status: 'not_started', reason: 'busy' }],
      waits: { count: 4, seconds: 6 },
    })
  })

  it('lets busy answers that come at once wait together, counting their waits once against busyWaitMs', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c', 'd']
    const make = generator(clock, { a: [busy(30)], b: [busy(30)], c: [busy(30)], d: [busy(30)] })
    const run = started(runSet(items, make.make, { ...options(clock, createLimiter(4)), busyWaitMs: 60_000 }))
    await clock.advance(60_000)
    // Four busy answers narrowed the call to one item at once; three successes in a row widen it to two.
    expect(make.log).toEqual(['0s a', '0s b', '0s c', '0s d', '31s a', '32s b', '33s c', '34s d'])
    expect(run.result()).toEqual({
      outcomes: items.map(item => ({ status: 'made', value: item.toUpperCase() })),
      waits: { count: 4, seconds: 30 },
    })
  })

  it('gives up once a wait would take the call’s busy waiting past busyWaitMs', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock, { a: [busy(3), busy(3)], b: [busy(3)] })
    const run = started(runSet(items, make.make, { ...options(clock, createLimiter(2)), busyWaitMs: 5000 }))
    await clock.advance(20_000)
    // a and b waited together from 1 s to 4 s; a's second wait, from 5 s, would have made 6 s of busy waiting.
    expect(make.log).toEqual(['0s a', '0s b', '1s c', '4s a'])
    expect(run.result()).toEqual({
      outcomes: [
        { status: 'not_started', reason: 'busy' },
        { status: 'not_started', reason: 'busy' },
        { status: 'made', value: 'C' },
      ],
      waits: { count: 2, seconds: 3 },
    })
  })

  it('allows busy waiting of exactly busyWaitMs, and ends the set at once on a wait that would pass it', async () => {
    const clock = new FakeClock()
    const make = generator(clock, { a: [busy(3)], b: [busy(3)] })
    const exact = started(runSet(['a'], make.make, { ...options(clock, createLimiter(1)), busyWaitMs: 3000 }))
    const under = started(runSet(['b'], make.make, { ...options(clock, createLimiter(1)), busyWaitMs: 2999 }))
    await clock.advance(20_000)
    expect(make.log).toEqual(['0s a', '0s b', '4s a'])
    expect(exact.result()).toEqual({ outcomes: [{ status: 'made', value: 'A' }], waits: { count: 1, seconds: 3 } })
    expect(under.result()).toEqual({ outcomes: [{ status: 'not_started', reason: 'busy' }], waits: { count: 0, seconds: 0 } })
  })

  it('on a stop lets the requests in flight finish, marks its item stopped, and leaves the rest not started, stopped', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c', 'd', 'e', 'f']
    const make = generator(clock, { a: [limit()], c: [retry(5000, 1)], d: [busy()], e: [limit()] }, { b: 3000, e: 2000 })
    const run = started(runSet(items, make.make, options(clock, createLimiter(5))))
    await clock.advance(1000)
    expect(run.result()).toBeUndefined()
    await clock.advance(10_000)
    expect(make.log).toEqual(['0s a', '0s b', '0s c', '0s d', '0s e'])
    expect(make.signals.get('b')?.aborted).toBe(false)
    expect(run.result()).toEqual({
      outcomes: [
        { status: 'stopped', reason: 'usage limit reached' },
        { status: 'made', value: 'B' },
        { status: 'not_started', reason: 'stopped' },
        { status: 'not_started', reason: 'stopped' },
        { status: 'stopped', reason: 'usage limit reached' },
        { status: 'not_started', reason: 'stopped' },
      ],
      waits: { count: 0, seconds: 0 },
    })
  })

  it('tries an item again after a retry answer, at most `times` more, then fails it while the set goes on', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b']
    const make = generator(clock, { a: [retry(500, 2), retry(500, 2), retry(500, 2)], b: ['no picture in the answer'] })
    const run = started(runSet(items, make.make, options(clock, createLimiter(1))))
    await clock.advance(20_000)
    expect(make.log).toEqual(['0s a', '1s b', '2s a', '3.5s a'])
    expect(run.result()).toEqual({
      outcomes: [{ status: 'failed', reason: 'timed out' }, { status: 'failed', reason: 'no picture in the answer' }],
      waits: { count: 0, seconds: 0 },
    })
  })

  it('tries an item once more after a retry_then_stop answer, and stops the set at a second one', async () => {
    const clock = new FakeClock()
    const once = generator(clock, { a: [unavailable(2000)] })
    const recovered = started(runSet(['a', 'b'], once.make, options(clock, createLimiter(1))))
    await clock.advance(20_000)
    expect(once.log).toEqual(['0s a', '1s b', '3s a'])
    expect(recovered.result()?.outcomes.map(outcome => outcome.status)).toEqual(['made', 'made'])

    const later = new FakeClock()
    const twice = generator(later, { a: [unavailable(2000), unavailable(2000)] }, { b: 5000 })
    const stopped = started(runSet(['a', 'b', 'c'], twice.make, options(later, createLimiter(1))))
    await later.advance(20_000)
    expect(twice.log).toEqual(['0s a', '1s b', '6s a'])
    expect(stopped.result()?.outcomes).toEqual([
      { status: 'stopped', reason: 'service unavailable' },
      { status: 'made', value: 'B' },
      { status: 'not_started', reason: 'stopped' },
    ])
  })

  it('fails an item on a fail answer and goes on with the set, reading a thrown value that is not an Error as text', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b']
    const make = generator(clock, { a: [refused()] })
    const thrown = started(runSet(['x'], async () => { await Promise.resolve(); throw 'no' }, options(clock, createLimiter(1))))
    const run = started(runSet(items, make.make, options(clock, createLimiter(1))))
    await clock.advance(20_000)
    expect(run.result()?.outcomes).toEqual([
      { status: 'failed', reason: 'refused: the prompt names a real person' },
      { status: 'made', value: 'B' },
    ])
    expect(thrown.result()?.outcomes).toEqual([{ status: 'failed', reason: 'no' }])
  })

  it('starts no item at or after the deadline, and ends the items waiting for a place when it comes', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock)
    const run = started(runSet(items, make.make, { ...options(clock, createLimiter(1)), deadline: 1500 }))
    await clock.advance(1500)
    expect(run.result()).toBeUndefined()
    await clock.advance(500)
    expect(make.log).toEqual(['0s a', '1s b'])
    expect(run.result()?.outcomes).toEqual([
      { status: 'made', value: 'A' },
      { status: 'made', value: 'B' },
      { status: 'not_started', reason: 'time' },
    ])
  })

  it('starts no item at or after the deadline even before the wait for the deadline ends', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock)
    const run = started(runSet(items, make.make, {
      ...options(clock, createLimiter(1)),
      deadline: 2000,
      sleep: async (ms, signal) => clock.sleep(ms === 2000 ? 60_000 : ms, signal),
    }))
    await clock.advance(5000)
    expect(make.log).toEqual(['0s a', '1s b'])
    expect(run.result()?.outcomes).toEqual([
      { status: 'made', value: 'A' },
      { status: 'made', value: 'B' },
      { status: 'not_started', reason: 'time' },
    ])
  })

  it('cuts a busy wait at the deadline, counting the time it waited, and gives up a place in another call’s line', async () => {
    const clock = new FakeClock()
    const limiter = createLimiter(1)
    const make = generator(clock, { a: [busy(10)] }, { long: 10_000 })
    const waiting = started(runSet(['a'], make.make, { ...options(clock, limiter), deadline: 5000 }))
    const holding = started(runSet(['long'], make.make, options(clock, limiter)))
    const late = started(runSet(['late'], make.make, { ...options(clock, limiter), deadline: 3000 }))
    await clock.advance(5000)
    expect(waiting.result()).toEqual({ outcomes: [{ status: 'not_started', reason: 'time' }], waits: { count: 1, seconds: 4 } })
    expect(late.result()?.outcomes).toEqual([{ status: 'not_started', reason: 'time' }])
    expect(holding.result()).toBeUndefined()
    await clock.advance(6000)
    expect(holding.result()?.outcomes).toEqual([{ status: 'made', value: 'LONG' }])
    expect(make.log).toEqual(['0s a', '1s long'])
  })

  it('starts nothing when the deadline has passed', async () => {
    const clock = new FakeClock()
    clock.time = 10_000
    const make = generator(clock)
    const run = started(runSet(['a', 'b'], make.make, { ...options(clock, createLimiter(2)), deadline: 10_000 }))
    await clock.advance(0)
    expect(make.log).toEqual([])
    expect(run.result()?.outcomes).toEqual([{ status: 'not_started', reason: 'time' }, { status: 'not_started', reason: 'time' }])
  })

  it('on cancelling aborts the requests in flight, keeps what finished, and starts nothing more', async () => {
    const clock = new FakeClock()
    const controller = new AbortController()
    const items = ['a', 'b', 'c', 'd']
    const make = generator(clock, { c: [busy(5)] }, { a: 4000 })
    const run = started(runSet(items, make.make, options(clock, createLimiter(3), controller.signal)))
    await clock.advance(2000)
    controller.abort()
    await clock.advance(0)
    expect(make.signals.get('a')?.aborted).toBe(true)
    expect(make.log).toEqual(['0s a', '0s b', '0s c', '1s d'])
    expect(run.result()).toEqual({
      outcomes: [
        { status: 'not_started', reason: 'cancelled' },
        { status: 'made', value: 'B' },
        { status: 'not_started', reason: 'cancelled' },
        { status: 'made', value: 'D' },
      ],
      waits: { count: 1, seconds: 1 },
    })
  })

  it('keeps the value of a request that finishes although the call was cancelled', async () => {
    const clock = new FakeClock()
    const controller = new AbortController()
    const run = started(runSet(['a', 'b'], async (item) => {
      await clock.sleep(1000, new AbortController().signal)
      return item
    }, options(clock, createLimiter(1), controller.signal)))
    await clock.advance(500)
    controller.abort()
    await clock.advance(1000)
    expect(run.result()?.outcomes).toEqual([{ status: 'made', value: 'a' }, { status: 'not_started', reason: 'cancelled' }])
  })

  it('starts nothing when the call is cancelled before it runs', async () => {
    const clock = new FakeClock()
    const make = generator(clock)
    const run = started(runSet(['a'], make.make, options(clock, createLimiter(1), AbortSignal.abort())))
    await clock.advance(0)
    expect(make.log).toEqual([])
    expect(run.result()?.outcomes).toEqual([{ status: 'not_started', reason: 'cancelled' }])
  })

  it('ends a call cancelled right after it starts without waiting for a place that another call holds', async () => {
    const clock = new FakeClock()
    const limiter = createLimiter(1)
    const make = generator(clock, {}, { long: 10_000 })
    const holding = started(runSet(['long'], make.make, options(clock, limiter)))
    await clock.advance(0)
    const controller = new AbortController()
    const cancelled = started(runSet(['a'], make.make, options(clock, limiter, controller.signal)))
    controller.abort()
    await clock.advance(0)
    expect(cancelled.result()?.outcomes).toEqual([{ status: 'not_started', reason: 'cancelled' }])
    expect(holding.result()).toBeUndefined()
    await clock.advance(10_000)
    expect(holding.result()?.outcomes).toEqual([{ status: 'made', value: 'LONG' }])
    expect(make.log).toEqual(['0s long'])
  })

  it('never runs one item twice at once', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock, { a: [busy(0), retry(0, 3), busy(0)], b: [retry(0, 1)] }, { a: 1500 })
    const run = started(runSet(items, make.make, options(clock, createLimiter(3))))
    await clock.advance(20_000)
    expect(make.twice()).toBe(false)
    expect(make.log.filter(line => line.endsWith(' a'))).toHaveLength(4)
    expect(run.result()?.outcomes.map(outcome => outcome.status)).toEqual(['made', 'made', 'made'])
  })

  it('rejects the run with a throw from classify, after aborting the requests in flight and letting them end', async () => {
    const clock = new FakeClock()
    const items = ['a', 'b', 'c']
    const make = generator(clock, { a: [refused()] }, { b: 5000 })
    const broken = new Error('classify broke')
    const run = started(runSet(items, make.make, {
      ...options(clock, createLimiter(2)),
      classify: () => { throw broken },
    }))
    await clock.advance(1000)
    await run.done
    expect(run.error()).toBe(broken)
    expect(make.signals.get('b')?.aborted).toBe(true)
    expect(make.log).toEqual(['0s a', '0s b'])
  })

  it('rejects the run, starting nothing, when the wait for its deadline fails for another reason than the end of the set', async () => {
    const clock = new FakeClock()
    const broken = new Error('no timer')
    const make = generator(clock)
    const run = started(runSet(['a'], make.make, {
      ...options(clock, createLimiter(1)),
      sleep: async (ms, signal) => (ms === 3_600_000 ? Promise.reject(broken) : clock.sleep(ms, signal)),
    }))
    await clock.advance(0)
    await run.done
    expect(run.error()).toBe(broken)
    expect(make.log).toEqual([])
  })

  it('rejects the run when a pause fails for another reason than the end of the set, after aborting the requests in flight', async () => {
    const clock = new FakeClock()
    const broken = new Error('no timer')
    const make = generator(clock, { a: [retry(250, 1)] }, { b: 5000 })
    const run = started(runSet(['a', 'b'], make.make, {
      ...options(clock, createLimiter(2)),
      sleep: async (ms, signal) => (ms === 250 ? Promise.reject(broken) : clock.sleep(ms, signal)),
    }))
    await clock.advance(1000)
    await run.done
    expect(run.error()).toBe(broken)
    expect(make.signals.get('b')?.aborted).toBe(true)
  })

  it('gives make each item with its index in the set', async () => {
    const clock = new FakeClock()
    const run = await runSet(['a', 'b', 'c'], async (item, index) => `${item}${String(index)}`, options(clock, createLimiter(2)))
    expect(run.outcomes).toEqual([{ status: 'made', value: 'a0' }, { status: 'made', value: 'b1' }, { status: 'made', value: 'c2' }])
  })

  it('runs an empty set to no outcomes', async () => {
    const clock = new FakeClock()
    const run = await runSet([], generator(clock).make, options(clock, createLimiter(1)))
    expect(run).toEqual({ outcomes: [], waits: { count: 0, seconds: 0 } })
  })

  it('runs on the real clock and timers when no clock is given', async () => {
    let tries = 0
    const run = await runSet(['a'], async () => {
      tries++
      await Promise.resolve()
      if (tries === 1) throw busy(0.05)
      return 'made'
    }, {
      limiter: createLimiter(1),
      classify,
      busyRetries: 1,
      busyWaitMs: 1000,
      deadline: performance.now() + 60_000,
      signal: new AbortController().signal,
    })
    expect(run.outcomes).toEqual([{ status: 'made', value: 'made' }])
    expect(run.waits.count).toBe(1)
    // The 50 ms wait, measured in seconds; a Node timer may fire a little early on the clock.
    expect(run.waits.seconds).toBeGreaterThan(0.025)
    expect(run.waits.seconds).toBeLessThan(5)
  })
})

describe('createLimiter', () => {
  it('takes a whole number of generations at once from 1', () => {
    expect(createLimiter(4).max).toBe(4)
    for (const max of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createLimiter(max)).toThrow(RangeError)
    }
  })

  it('is the only limiter runSet takes', async () => {
    await expect(runSet(['a'], async () => 'a', { ...options(new FakeClock(), createLimiter(1)), limiter: { max: 1 } })).rejects.toThrow(
      new TypeError('runSet takes a limiter that createLimiter made.'),
    )
  })
})

describe('gatewayStatusFailure', () => {
  const pauses = { retryMs: 2000, unavailableMs: 5000 }

  it('waits on a busy gateway, tries a 502 or 504 once more, a 503 once more before it stops, and stops on a refused sign-in or the usage limit', () => {
    expect(gatewayStatusFailure(429, 7, pauses)).toEqual({ kind: 'busy', retryAfterSeconds: 7 })
    expect(gatewayStatusFailure(429, undefined, pauses)).toEqual({ kind: 'busy', retryAfterSeconds: undefined })
    expect(gatewayStatusFailure(503, undefined, pauses)).toEqual({ kind: 'retry_then_stop', afterMs: 5000 })
    for (const status of [502, 504]) expect(gatewayStatusFailure(status, undefined, pauses)).toEqual({ kind: 'retry', afterMs: 2000, times: 1 })
    for (const status of [401, 402, 403]) expect(gatewayStatusFailure(status, undefined, pauses)).toEqual({ kind: 'stop' })
  })

  it('fails the item alone for any other status and for none', () => {
    for (const status of [400, 404, 413, 422, 500, undefined]) expect(gatewayStatusFailure(status, undefined, pauses)).toEqual({ kind: 'fail' })
  })
})

describe('retryAfterSeconds', () => {
  it('reads the delay-seconds form of the header, and nothing from a date, a negative or blank value, or no header', () => {
    const answer = (value?: string): Response => new Response(null, { status: 429, headers: value === undefined ? {} : { 'retry-after': value } })
    expect(retryAfterSeconds(answer('12'))).toBe(12)
    expect(retryAfterSeconds(answer('0'))).toBe(0)
    expect(retryAfterSeconds(answer('1.5'))).toBe(1.5)
    for (const value of ['Wed, 21 Oct 2026 07:28:00 GMT', '-1', ' ', undefined]) expect(retryAfterSeconds(answer(value))).toBeUndefined()
  })
})

describe('requestNeverSent', () => {
  /** What `fetch` throws for a connection that failed with an error of this code. */
  const failed = (code: string, cause: Error = Object.assign(new Error(`connect ${code}`), { code })): TypeError => new TypeError('fetch failed', { cause })

  it('is true for a refused connection, a host name that does not resolve, and a connection that did not open in time', () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']) expect(requestNeverSent(failed(code)), code).toBe(true)
    // Connecting to each address of a name, as of localhost, fails with all of their errors under the code of the last.
    const everyAddress = Object.assign(new AggregateError([new Error('connect ECONNREFUSED ::1:80')], 'connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    expect(requestNeverSent(failed('ECONNREFUSED', everyAddress))).toBe(true)
  })

  it('is false for a failure that can come after the request was sent, and for any other error', () => {
    for (const code of ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) {
      expect(requestNeverSent(failed(code)), code).toBe(false)
    }
    expect(requestNeverSent(new TypeError('fetch failed'))).toBe(false)
    expect(requestNeverSent(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))).toBe(false)
    expect(requestNeverSent(new DOMException('This operation was aborted', 'AbortError'))).toBe(false)
  })

  it('reads what fetch throws for a refused connection and for a server that closes the connection once it read the request', async () => {
    const listening = async (server: ReturnType<typeof createServer>): Promise<number> => {
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
      return (server.address() as AddressInfo).port
    }
    const closed = createServer()
    const free = await listening(closed)
    await new Promise<void>((resolve) => { closed.close(() => { resolve() }) })
    const refused: unknown = await fetch(`http://127.0.0.1:${String(free)}/`, { method: 'POST', body: '{}' }).catch((error: unknown) => error)
    expect(requestNeverSent(refused)).toBe(true)
    const hangingUp = createServer((request) => {
      request.resume()
      request.on('end', () => { request.socket.destroy() })
    })
    onTestFinished(() => new Promise<void>((resolve) => { hangingUp.close(() => { resolve() }) }))
    const port = await listening(hangingUp)
    const dropped: unknown = await fetch(`http://127.0.0.1:${String(port)}/`, { method: 'POST', body: '{}' }).catch((error: unknown) => error)
    expect(dropped).toBeInstanceOf(TypeError)
    expect(requestNeverSent(dropped)).toBe(false)
  })
})
