/**
 * The worker supervisor against real fixture workers: lazy start, serialized
 * calls, budgets and the call deadline, restarts after a stop, the lost-state
 * report for every way a worker stops, also as it answers a call, the calls
 * that declare that they run after such a stop and those that fail, also when
 * queued behind the call that the stop failed, cancellation, and close.
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { JsonLineWorker, WorkerError } from '../src/json-line-worker.ts'
import { LostState, WorkerSupervisor, type WorkerSupervisorOptions } from '../src/supervisor.ts'
import { workerError, workerSpec } from './harness.ts'

const OPTIONS: WorkerSupervisorOptions = { requestTimeoutMs: 15_000, closeGraceMs: 2_000 }

/** The end of the error of a call whose worker stopped while it ran. */
const STATE_LOST = 'its state (open files, scene, unsaved changes) was lost, and the next call starts a fresh worker'

/** The end of the error of a call that works on the state that a stop before it lost. */
const DID_NOT_RUN = 'its state (open files, scene, unsaved changes) was lost, so this call did not run. Open or rebuild what it needs, then '
  + 'call it again.'

/** The end of the notice that a call that ran after such a stop hands to its onLostState. */
const LOST = 'its state (open files, scene, unsaved changes) was lost.'

/** The notice of an exit with code 6 between calls. */
const EXITED = 'fake worker: exited with code 6 after the previous call'

/** A supervisor over fake workers that records every worker it started; teardown closes it. */
function supervise(mode = 'ready', options: WorkerSupervisorOptions = OPTIONS) {
  const workers: JsonLineWorker[] = []
  const supervisor = new WorkerSupervisor(async (signal) => {
    const worker = await JsonLineWorker.start(workerSpec(mode), signal)
    workers.push(worker)
    return worker
  }, options)
  onTestFinished(() => supervisor.close())
  return { supervisor, workers }
}

describe('WorkerSupervisor', () => {
  it('starts the worker on the first call and reuses it', async () => {
    const { supervisor, workers } = supervise()
    expect(supervisor.running).toBe(false)
    expect(workers).toHaveLength(0)
    expect(await supervisor.call('echo', { first: 1 })).toEqual({ first: 1 })
    expect(supervisor.running).toBe(true)
    expect(await supervisor.call('echo', { second: 2 })).toEqual({ second: 2 })
    expect(workers).toHaveLength(1)
  })

  it('runs calls one at a time in call order', async () => {
    const { supervisor } = supervise()
    const order: string[] = []
    await Promise.all([
      supervisor.call('sleep', { ms: 100 }).then(() => { order.push('sleep') }),
      supervisor.call('echo', {}).then(() => { order.push('echo') }),
    ])
    expect(order).toEqual(['sleep', 'echo'])
  })

  it('passes a remote error through and keeps the worker and its state', async () => {
    const { supervisor, workers } = supervise()
    expect(await workerError(supervisor.call('fail', {}))).toMatchObject({ code: 'WORKER_REMOTE', message: 'ValueError: boom' })
    expect(supervisor.running).toBe(true)
    expect(await supervisor.call('echo', { kept: true })).toEqual({ kept: true })
    expect(workers).toHaveLength(1)
  })

  it('reports a crash as lost state and starts a fresh worker on the next call', async () => {
    const { supervisor, workers } = supervise()
    const error = await workerError(supervisor.call('crash', { code: 3 }))
    expect(error.code).toBe('WORKER_EXITED')
    expect(error.message).toBe(`fake worker: exited with code 3 while handling "crash"; ${STATE_LOST}`)
    expect(error.logTail).toBe('fatal: crashing on purpose\n')
    expect(error.cause).toBeInstanceOf(WorkerError)
    expect(supervisor.running).toBe(false)
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('reports a timeout as lost state and uses the per-call budget', async () => {
    const { supervisor, workers } = supervise()
    const error = await workerError(supervisor.call('sleep', { ms: 60_000 }, { timeoutMs: 200 }))
    expect(error.code).toBe('WORKER_TIMEOUT')
    expect(error.message).toBe(`fake worker: did not answer "sleep" within 200 ms, so it was stopped; ${STATE_LOST}`)
    expect(await workers[0]!.exited).toEqual({ code: null, signal: 'SIGKILL' })
    expect(await supervisor.call('echo', {})).toEqual({})
    expect(workers).toHaveLength(2)
  })

  it('applies the default budget to calls that name none', async () => {
    const { supervisor } = supervise('ready', { requestTimeoutMs: 200, closeGraceMs: 100 })
    expect(await workerError(supervisor.call('sleep', { ms: 60_000 }))).toMatchObject({ code: 'WORKER_TIMEOUT' })
  })

  it('reports a protocol violation as lost state', async () => {
    const { supervisor } = supervise()
    const error = await workerError(supervisor.call('garbage', {}))
    expect(error.code).toBe('WORKER_PROTOCOL')
    expect(error.message).toMatch(new RegExp(`, so it was stopped; ${STATE_LOST.replaceAll(/[()]/gu, '\\$&')}$`, 'u'))
  })

  it('tells the next caller about an exit between calls, without running that call', async () => {
    const { supervisor, workers } = supervise()
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(supervisor.running).toBe(false) })
    const notice = await workerError(supervisor.call('echo', { skipped: true }))
    expect(notice).toMatchObject({ code: 'WORKER_EXITED', message: `${EXITED}; ${DID_NOT_RUN}` })
    expect(workers).toHaveLength(1)
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('calls onExit once the stop of an exit between calls is recorded, and hands the stop over once', async () => {
    const onExit = vi.fn()
    const { supervisor, workers } = supervise('ready', { ...OPTIONS, onExit })
    expect(supervisor.takeLostState()).toBeUndefined()
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(onExit).toHaveBeenCalledTimes(1) })
    expect(supervisor.running).toBe(false)
    const lost = supervisor.takeLostState()
    expect(lost).toMatchObject({ stop: EXITED })
    expect(lost?.failure()).toMatchObject({ code: 'WORKER_EXITED', message: `${EXITED}; ${DID_NOT_RUN}` })
    expect(supervisor.takeLostState()).toBeUndefined()
    // The notice went to the owner, so the next call starts a fresh worker; a worker that a call saw exit calls nothing.
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect((await workerError(supervisor.call('crash', { code: 3 }))).code).toBe('WORKER_EXITED')
    await supervisor.stop()
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(workers).toHaveLength(2)
  })

  it('stops the worker when its running call is cancelled and tells the next caller', async () => {
    const { supervisor, workers } = supervise()
    const controller = new AbortController()
    const running = supervisor.call('sleep', { ms: 60_000 }, { signal: controller.signal })
    await vi.waitFor(() => { expect(supervisor.running).toBe(true) })
    const reason = new Error('the user pressed stop')
    setTimeout(() => { controller.abort(reason) }, 50)
    await expect(running).rejects.toBe(reason)
    expect(await workers[0]!.exited).toEqual({ code: null, signal: 'SIGKILL' })
    const notice = await workerError(supervisor.call('echo', {}))
    expect(notice).toMatchObject({ code: 'WORKER_EXITED', message: `fake worker: was stopped when call "sleep" was cancelled; ${DID_NOT_RUN}` })
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('runs a call that declares run in a fresh worker after an exit between calls, and hands it the notice', async () => {
    const { supervisor, workers } = supervise()
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(supervisor.running).toBe(false) })
    const onLostState = vi.fn()
    expect(await supervisor.call('echo', { ran: true }, { afterLostState: 'run', onLostState })).toEqual({ ran: true })
    expect(onLostState).toHaveBeenCalledExactlyOnceWith(`${EXITED}; ${LOST}`)
    expect(workers).toHaveLength(2)
    // The caller was told, so the owner gets no stop to tell, and a call that works on the state runs in the fresh worker.
    expect(supervisor.takeLostState()).toBeUndefined()
    expect(await supervisor.call('echo', { told: true })).toEqual({ told: true })
    expect(workers).toHaveLength(2)
  })

  it('runs a call that declares run in a fresh worker after a cancelled running call, and hands it the notice', async () => {
    const { supervisor, workers } = supervise()
    const controller = new AbortController()
    const running = supervisor.call('sleep', { ms: 60_000 }, { signal: controller.signal })
    await vi.waitFor(() => { expect(supervisor.running).toBe(true) })
    setTimeout(() => { controller.abort(new Error('the user pressed stop')) }, 50)
    await expect(running).rejects.toThrow('the user pressed stop')
    const onLostState = vi.fn()
    expect(await supervisor.call('echo', { ran: true }, { afterLostState: 'run', onLostState })).toEqual({ ran: true })
    expect(onLostState).toHaveBeenCalledExactlyOnceWith(`fake worker: was stopped when call "sleep" was cancelled; ${LOST}`)
    expect(workers).toHaveLength(2)
  })

  it('fails every call that declares fail and was issued before the caller was told, and runs the later ones', async () => {
    const { supervisor, workers } = supervise()
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(supervisor.running).toBe(false) })
    const first = vi.fn()
    const second = vi.fn()
    const [ran, refused, alsoRan, alsoRefused] = await Promise.allSettled([
      supervisor.call('echo', { first: true }, { afterLostState: 'run', onLostState: first }),
      supervisor.call('echo', {}),
      supervisor.call('echo', { second: true }, { afterLostState: 'run', onLostState: second }),
      supervisor.call('echo', {}, { afterLostState: 'fail' }),
    ])
    // The first call that runs tells the caller; the calls issued with it act on the stop, and only it hands the notice over.
    expect(ran).toEqual({ status: 'fulfilled', value: { first: true } })
    expect(alsoRan).toEqual({ status: 'fulfilled', value: { second: true } })
    for (const result of [refused, alsoRefused]) {
      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'WORKER_EXITED', message: `${EXITED}; ${DID_NOT_RUN}` } })
    }
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
    expect(await supervisor.call('echo', { later: true })).toEqual({ later: true })
    expect(workers).toHaveLength(2)
  })

  it('leaves the stop for the next calls when a call that declares run does not get to send its request', async () => {
    const { supervisor, workers } = supervise()
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(supervisor.running).toBe(false) })
    const onLostState = vi.fn()
    // The call's deadline passed before its fresh worker started, so the call did not run.
    const late = await workerError(supervisor.call('echo', {}, { afterLostState: 'run', onLostState, deadline: performance.now() }))
    expect(late.code).toBe('WORKER_TIMEOUT')
    expect(onLostState).not.toHaveBeenCalled()
    expect(await workerError(supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_EXITED', message: `${EXITED}; ${DID_NOT_RUN}` })
    // The worker that the late call started runs the next call.
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('fails the calls that declare fail and were issued before a call failed because its worker stopped, and runs the others', async () => {
    const { supervisor, workers } = supervise()
    const onLostState = vi.fn()
    const [crashed, refused, ran] = await Promise.allSettled([
      supervisor.call('crash', { code: 3 }),
      supervisor.call('echo', {}),
      supervisor.call('echo', { ran: true }, { afterLostState: 'run', onLostState }),
    ])
    const crash = 'fake worker: exited with code 3 while handling "crash"'
    expect(crashed).toMatchObject({ status: 'rejected', reason: { code: 'WORKER_EXITED', message: `${crash}; ${STATE_LOST}` } })
    // The call queued behind the crash, which works on the state, does not run in the fresh worker.
    expect(refused).toMatchObject({
      status: 'rejected', reason: { code: 'WORKER_EXITED', message: `${crash}; ${DID_NOT_RUN}`, logTail: 'fatal: crashing on purpose\n' },
    })
    expect(ran).toEqual({ status: 'fulfilled', value: { ran: true } })
    // The crash told the caller, so no call hands the notice over, and the owner gets no stop to tell.
    expect(onLostState).not.toHaveBeenCalled()
    expect(supervisor.takeLostState()).toBeUndefined()
    expect(await supervisor.call('echo', { later: true })).toEqual({ later: true })
    expect(workers).toHaveLength(2)
  })

  it('tells the next calls about an exit that came while the call that the worker answered waited, and then calls onExit', async () => {
    const onExit = vi.fn()
    const workers: JsonLineWorker[] = []
    const supervisor = new WorkerSupervisor(async (signal) => {
      const worker = await JsonLineWorker.start(workerSpec(), signal)
      // The answer reaches the call only once the worker has exited, as when the exit and the answer come together.
      const request = worker.request.bind(worker)
      vi.spyOn(worker, 'request').mockImplementation(async (method, params, options) => {
        const result = await request(method, params, options)
        if (method === 'exit-later') await worker.exited
        return result
      })
      workers.push(worker)
      return worker
    }, { ...OPTIONS, onExit })
    onTestFinished(() => supervisor.close())
    expect(await supervisor.call('exit-later', { code: 6 })).toBeNull()
    expect(onExit).toHaveBeenCalledOnce()
    expect(supervisor.running).toBe(false)
    expect(await workerError(supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_EXITED', message: `${EXITED}; ${DID_NOT_RUN}` })
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('acts on a stop of an earlier worker that it is given, as on a stop of its own worker', async () => {
    const earlier = new LostState('The Fake worker of this conversation stopped after 30 minutes without calls')
    const refusing = supervise('ready', { ...OPTIONS, lost: earlier })
    expect(await workerError(refusing.supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_EXITED', message: `${earlier.stop}; ${DID_NOT_RUN}` })
    expect(refusing.workers).toHaveLength(0)
    const running = supervise('ready', { ...OPTIONS, lost: earlier })
    const onLostState = vi.fn()
    expect(await running.supervisor.call('echo', { ran: true }, { afterLostState: 'run', onLostState })).toEqual({ ran: true })
    expect(onLostState).toHaveBeenCalledExactlyOnceWith(`${earlier.stop}; ${LOST}`)
    // A call without onLostState runs the same way, and the notice goes nowhere.
    const unheard = supervise('ready', { ...OPTIONS, lost: earlier })
    expect(await unheard.supervisor.call('echo', { ran: true }, { afterLostState: 'run' })).toEqual({ ran: true })
    expect(await unheard.supervisor.call('echo', { told: true })).toEqual({ told: true })
    const untold = supervise('ready', { ...OPTIONS, lost: earlier })
    expect(untold.supervisor.takeLostState()).toBe(earlier)
    // An owner may hand it over later; a stop that calls already act on stays.
    untold.supervisor.addLostState(earlier)
    untold.supervisor.addLostState(new LostState('Another stop'))
    expect(await workerError(untold.supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_EXITED', message: `${earlier.stop}; ${DID_NOT_RUN}` })
    expect(await untold.supervisor.call('echo', { told: true })).toEqual({ told: true })
  })

  it('leaves the worker alone when a queued call is cancelled', async () => {
    const { supervisor, workers } = supervise()
    const running = supervisor.call('sleep', { ms: 200 })
    const controller = new AbortController()
    const queued = supervisor.call('echo', {}, { signal: controller.signal })
    controller.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    expect(await running).toEqual({ slept: 200 })
    expect(await supervisor.call('echo', { same: 'worker' })).toEqual({ same: 'worker' })
    expect(workers).toHaveLength(1)
  })

  it('counts the wait for earlier calls against a queued call, which fails without running once its budget is spent', async () => {
    const { supervisor, workers } = supervise()
    const running = supervisor.call('sleep', { ms: 400 })
    const queued = workerError(supervisor.call('echo', {}, { timeoutMs: 200 }))
    expect(await running).toEqual({ slept: 400 })
    const error = await queued
    expect(error.code).toBe('WORKER_TIMEOUT')
    expect(error.message).toMatch(/^call "echo" waited \d+ ms for earlier calls to finish, which spent its 200 ms budget; /u)
    expect(error.message).toMatch(/; it did not run, and the worker kept its state$/u)
    expect(await supervisor.call('echo', { same: 'worker' })).toEqual({ same: 'worker' })
    expect(workers).toHaveLength(1)
  })

  it('gives a queued call what is left of its budget', async () => {
    const { supervisor } = supervise()
    const running = supervisor.call('sleep', { ms: 300 })
    const queued = workerError(supervisor.call('sleep', { ms: 60_000 }, { timeoutMs: 1_000 }))
    expect(await running).toEqual({ slept: 300 })
    const error = await queued
    expect(error.code).toBe('WORKER_TIMEOUT')
    const [, granted] = /within (\d+) ms/u.exec(error.message) ?? []
    expect(Number(granted)).toBeLessThanOrEqual(700)
  })

  it('ends a request by the call\'s deadline, and refuses a call that the start left no time, keeping the worker', async () => {
    let starts = 0
    const supervisor = new WorkerSupervisor(async (signal) => {
      starts++
      await new Promise(resolve => setTimeout(resolve, 300))
      return await JsonLineWorker.start(workerSpec(), signal)
    }, OPTIONS)
    onTestFinished(() => supervisor.close())
    expect(await workerError(supervisor.call('echo', {}, { timeoutMs: 1_000, deadline: performance.now() + 200 }))).toMatchObject({
      code: 'WORKER_TIMEOUT',
      message: 'call "echo" did not run: waiting for its worker and starting it took the time that the call had; the worker keeps running '
        + 'for the next call',
    })
    expect(supervisor.running).toBe(true)
    const error = await workerError(supervisor.call('sleep', { ms: 60_000 }, { timeoutMs: 1_000, deadline: performance.now() + 400 }))
    expect(error.code).toBe('WORKER_TIMEOUT')
    const [, granted] = /within (\d+) ms/u.exec(error.message) ?? []
    expect(Number(granted)).toBeGreaterThan(0)
    expect(Number(granted)).toBeLessThanOrEqual(400)
    expect(await supervisor.call('echo', { late: true }, { deadline: performance.now() + 60_000 })).toEqual({ late: true })
    expect(starts).toBe(2)
  })

  it('rejects an already cancelled call without starting a worker', async () => {
    const { supervisor, workers } = supervise()
    await expect(supervisor.call('echo', {}, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers).toHaveLength(0)
  })

  it('keeps a worker whose start outran a cancellation', async () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers()
    let starts = 0
    const supervisor = new WorkerSupervisor(async (signal) => {
      starts++
      await release.promise
      return await JsonLineWorker.start(workerSpec(), signal.aborted ? undefined : signal)
    }, OPTIONS)
    onTestFinished(() => supervisor.close())
    // The start ignores the cancellation and finishes: the call is cancelled, the worker stays.
    const controller = new AbortController()
    const cancelled = supervisor.call('echo', {}, { signal: controller.signal })
    await vi.waitFor(() => { expect(starts).toBe(1) })
    controller.abort()
    release.resolve()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    expect(supervisor.running).toBe(true)
    expect(await supervisor.call('echo', { reused: true })).toEqual({ reused: true })
    expect(starts).toBe(1)
  })

  it('starts again after a start that failed or was cancelled, with no lost-state notice', async () => {
    let mode = 'garbage-ready'
    const supervisor = new WorkerSupervisor(signal => JsonLineWorker.start(workerSpec(mode), signal), OPTIONS)
    onTestFinished(() => supervisor.close())
    expect(await workerError(supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_START_FAILED' })
    mode = 'silent'
    const controller = new AbortController()
    const starting = supervisor.call('echo', {}, { signal: controller.signal })
    setTimeout(() => { controller.abort() }, 100)
    await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
    expect(supervisor.running).toBe(false)
    mode = 'ready'
    expect(await supervisor.call('echo', { started: true })).toEqual({ started: true })
  })

  it('stops the worker on request after the earlier calls, and the call after it starts a fresh worker without a notice', async () => {
    const { supervisor, workers } = supervise()
    const order: string[] = []
    await Promise.all([
      supervisor.call('sleep', { ms: 100 }).then(() => { order.push('sleep') }),
      supervisor.stop().then((stopped) => { order.push(`stop: ${String(stopped)}`) }),
      supervisor.call('echo', { fresh: true }).then((result) => { order.push(`echo: ${JSON.stringify(result)}`) }),
    ])
    expect(order).toEqual(['sleep', 'stop: true', 'echo: {"fresh":true}'])
    // The stop shut the worker down through the protocol.
    expect(await workers[0]!.exited).toEqual({ code: 0, signal: null })
    expect(workers).toHaveLength(2)
    expect(supervisor.running).toBe(true)
  })

  it('reports whether a worker was running, and drops the notice of an exit that no call has heard of', async () => {
    const { supervisor, workers } = supervise()
    expect(await supervisor.stop()).toBe(false)
    await supervisor.call('exit-later', { code: 6 })
    await vi.waitFor(() => { expect(supervisor.running).toBe(false) })
    expect(await supervisor.stop()).toBe(false)
    expect(supervisor.takeLostState()).toBeUndefined()
    expect(await supervisor.call('echo', { fresh: true })).toEqual({ fresh: true })
    expect(workers).toHaveLength(2)
  })

  it('leaves the worker alone when a stop is cancelled while it waits, and refuses a stop after close', async () => {
    const { supervisor, workers } = supervise()
    const running = supervisor.call('sleep', { ms: 200 })
    const controller = new AbortController()
    const stopping = supervisor.stop(controller.signal)
    controller.abort()
    await expect(stopping).rejects.toMatchObject({ name: 'AbortError' })
    expect(await running).toEqual({ slept: 200 })
    expect(await supervisor.call('echo', { same: 'worker' })).toEqual({ same: 'worker' })
    expect(workers).toHaveLength(1)
    await supervisor.close()
    expect(await workerError(supervisor.stop())).toMatchObject({ code: 'WORKER_EXITED' })
  })

  it('cancels the running call on close, shuts the worker down, and refuses later calls', async () => {
    const { supervisor, workers } = supervise()
    const running = workerError(supervisor.call('sleep', { ms: 60_000 }))
    await vi.waitFor(() => { expect(supervisor.running).toBe(true) })
    const queued = workerError(supervisor.call('echo', {}))
    const closing = supervisor.close()
    expect(supervisor.close()).toBe(closing)
    const closed = 'the worker supervisor is closed, so no further calls run'
    expect(await running).toMatchObject({ code: 'WORKER_EXITED', message: closed })
    expect(await queued).toMatchObject({ code: 'WORKER_EXITED', message: closed })
    await closing
    expect(await workers[0]!.exited).toEqual({ code: null, signal: 'SIGKILL' })
    expect(supervisor.running).toBe(false)
    expect(await workerError(supervisor.call('echo', {}))).toMatchObject({ code: 'WORKER_EXITED', message: closed })
  })

  it('shuts an idle worker down through the protocol on close', async () => {
    const { supervisor, workers } = supervise()
    await supervisor.call('echo', {})
    await supervisor.close()
    expect(await workers[0]!.exited).toEqual({ code: 0, signal: null })
  })

  it('closes without a worker', async () => {
    const { supervisor } = supervise()
    await expect(supervisor.close()).resolves.toBeUndefined()
  })

  it('shuts down a worker whose start finished after close began', async () => {
    const entered: PromiseWithResolvers<void> = Promise.withResolvers()
    const release: PromiseWithResolvers<void> = Promise.withResolvers()
    const workers: JsonLineWorker[] = []
    const supervisor = new WorkerSupervisor(async () => {
      entered.resolve()
      await release.promise
      const worker = await JsonLineWorker.start(workerSpec())
      workers.push(worker)
      return worker
    }, OPTIONS)
    const calling = supervisor.call('echo', {})
    await entered.promise
    const closing = supervisor.close()
    release.resolve()
    expect(await workerError(calling)).toMatchObject({ code: 'WORKER_EXITED' })
    await closing
    expect(await workers[0]!.exited).toEqual({ code: 0, signal: null })
  })

  it('rejects out-of-range budgets', () => {
    const start = (): Promise<JsonLineWorker> => Promise.reject(new Error('unused'))
    expect(() => new WorkerSupervisor(start, { requestTimeoutMs: 0, closeGraceMs: 0 })).toThrow('requestTimeoutMs must be a positive number')
    expect(() => new WorkerSupervisor(start, { requestTimeoutMs: 1, closeGraceMs: -1 })).toThrow('closeGraceMs must be a non-negative number')
  })

  it('rejects an out-of-range call budget', async () => {
    const { supervisor } = supervise()
    await expect(supervisor.call('echo', {}, { timeoutMs: -5 })).rejects.toThrow(RangeError)
  })
})
