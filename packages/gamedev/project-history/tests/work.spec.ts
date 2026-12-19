/**
 * The count of project history's work, which the plugin's disposal ends and waits on: it waits for counted work and for
 * the work that counted work starts before it ends, counts failed work as ended without hiding its failure, tells
 * whether counted work runs, as the Desktop app's update restart asks, and ends work in order as the app closes. It
 * waits for work it does not count only for a while, and not as the app closes.
 */
import { describe, expect, it } from 'vitest'
import { Work } from '../src/history.ts'

describe('Work', () => {
  it('waits for counted work and for the work it starts before it ends', async () => {
    const work = new Work()
    const done: string[] = []
    let release!: () => void
    const first = new Promise<void>((resolve) => { release = resolve })
    void work.track(first.then(() => {
      done.push('first')
      // Work that ends starts more, as a turn's ending version starts its sync.
      void work.track(Promise.resolve().then(() => { done.push('second') }))
    }))
    const idle = work.idle().then(() => { done.push('idle') })
    release()
    await idle
    expect(done).toEqual(['first', 'second', 'idle'])
  })

  it('is busy while counted work runs', async () => {
    const work = new Work()
    expect(work.busy).toBe(false)
    let release!: () => void
    const tracked = work.track(new Promise<void>((resolve) => { release = resolve }))
    expect(work.busy).toBe(true)
    release()
    await tracked
    await work.idle()
    expect(work.busy).toBe(false)
  })

  it('ends backups at once as the app closes, lets a restore that writes files finish, and then ends the rest', async () => {
    const work = new Work()
    const events: string[] = []
    work.closing.addEventListener('abort', () => { events.push('closing') })
    const restore = Promise.withResolvers<undefined>()
    void work.track(restore.promise.then(() => { events.push('restored') }), 'whole')
    // A version saved between turns, which goes on until the stores' Git ends.
    const version = Promise.withResolvers<undefined>()
    void work.track(version.promise)
    work.stopped.addEventListener('abort', () => {
      events.push('stopped')
      version.resolve(undefined)
    })
    const closed = work.close(0).then(() => { events.push('closed') })
    await new Promise(settle => setTimeout(settle, 100))
    expect(events).toEqual(['closing'])
    restore.resolve(undefined)
    await closed
    expect(events).toEqual(['closing', 'restored', 'stopped', 'closed'])
  })

  it('waits for the version that ends a turn as the app closes, at most the time it has', async () => {
    const quick = new Work()
    const saved: string[] = []
    void quick.track(new Promise(settle => setTimeout(settle, 50)).then(() => { saved.push(quick.stopped.aborted ? 'late' : 'in time') }), 'bounded')
    await quick.close(60_000)
    expect(saved).toEqual(['in time'])
    expect(quick.stopped.aborted).toBe(true)

    const slow = new Work()
    const version = Promise.withResolvers<undefined>()
    void slow.track(version.promise, 'bounded')
    slow.stopped.addEventListener('abort', () => { version.resolve(undefined) })
    await slow.close(50)
    expect(slow.stopped.aborted).toBe(true)
  })

  it('waits for work it does not count until it ends, its time is over, or the app closes', async () => {
    const work = new Work()
    const told: string[] = []
    await work.waitFor(new Promise(settle => setTimeout(settle, 50)).then(() => { told.push('agent') }), 60_000)
    expect(told).toEqual(['agent'])

    const never = new Promise<void>(() => undefined)
    await work.waitFor(never, 50)
    const waiting = work.waitFor(never, 60_000)
    expect(work.busy).toBe(false)
    await work.close(60_000)
    await waiting
    await work.waitFor(never, 60_000)
  })

  it('counts failed work as ended and gives its failure to the caller', async () => {
    const work = new Work()
    const failed = work.track(Promise.reject(new Error('git failed')))
    await expect(failed).rejects.toThrow('git failed')
    await work.idle()
  })
})
