/**
 * How the History UI reads game project statuses: once when a folder starts to show, again on each poll while the page
 * is visible, never while nothing shows it, one read at a time per folder, and never over an action's answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Outcome } from '../src/client/model.ts'
import { ProjectStatuses } from '../src/client/statuses.ts'
import type { ProjectStatusView } from '../src/types.ts'

function status(revision: number, directory = '/games/cube'): ProjectStatusView {
  return { directory, projectId: null, name: 'Cube', history: 'on', sync: { state: 'up-to-date' }, revision }
}

/** A Host whose reads the spec answers one by one. */
function host() {
  const reads: { directory: string; answer: (outcome: Outcome<ProjectStatusView>) => void }[] = []
  const read = vi.fn((directory: string) => new Promise<Outcome<ProjectStatusView>>((answer) => { reads.push({ directory, answer }) }))
  return { reads, read }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('project statuses', () => {
  it('reads a folder when it starts to show, polls it while visible, and stops when nothing shows it', async () => {
    const { reads, read } = host()
    let visible = true
    const statuses = new ProjectStatuses(read, 5000, () => visible, vi.fn())
    const observable = statuses.observe('/games/cube')
    expect(statuses.observe('/games/cube')).toBe(observable)
    expect(read).not.toHaveBeenCalled()
    const listener = vi.fn()
    const stop = observable.subscribe(listener)
    expect(reads.map(entry => entry.directory)).toEqual(['/games/cube'])
    reads[0]?.answer({ ok: true, value: status(1) })
    await vi.advanceTimersByTimeAsync(0)
    expect(observable.getSnapshot()).toEqual({ status: status(1), failed: undefined })
    expect(listener).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(5000)
    expect(reads).toHaveLength(2)
    reads[1]?.answer({ ok: true, value: status(2) })
    // A hidden page reads nothing.
    visible = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(reads).toHaveLength(2)
    visible = true
    stop()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(reads).toHaveLength(2)
    expect(observable.getSnapshot().status).toEqual(status(2))
    statuses.dispose()
  })

  it('reads a folder once at a time, then once more when asked meanwhile, and keeps the last status when a read fails', async () => {
    const { reads, read } = host()
    const statuses = new ProjectStatuses(read, 60_000, () => true, vi.fn())
    const observable = statuses.observe('/games/cube')
    observable.subscribe(() => {})
    statuses.refresh('/games/cube')
    statuses.refresh('/games/cube')
    expect(reads).toHaveLength(1)
    reads[0]?.answer({ ok: true, value: status(1) })
    await vi.advanceTimersByTimeAsync(0)
    expect(reads).toHaveLength(2)
    reads[1]?.answer({ ok: false, code: 'failed', message: 'The connection closed.' })
    await vi.advanceTimersByTimeAsync(0)
    expect(observable.getSnapshot()).toEqual({ status: status(1), failed: 'The connection closed.' })
    // A folder nothing observed has nothing to refresh.
    statuses.refresh('/games/other')
    expect(reads).toHaveLength(2)
    statuses.dispose()
  })

  it('shows an action\'s answer at once and drops a read that started before it', async () => {
    const { reads, read } = host()
    const statuses = new ProjectStatuses(read, 60_000, () => true, vi.fn())
    const observable = statuses.observe('/games/cube')
    observable.subscribe(() => {})
    statuses.set({ ...status(5), sync: { state: 'up-to-date' } })
    expect(observable.getSnapshot().status?.revision).toBe(5)
    reads[0]?.answer({ ok: true, value: { ...status(4), sync: { state: 'held-elsewhere' } } })
    await vi.advanceTimersByTimeAsync(0)
    expect(observable.getSnapshot().status).toEqual(status(5))
    statuses.refresh('/games/cube')
    reads[1]?.answer({ ok: true, value: status(6) })
    await vi.advanceTimersByTimeAsync(0)
    expect(observable.getSnapshot().status?.revision).toBe(6)
    statuses.dispose()
  })

  it('reads nothing once disposed and keeps the statuses it showed', async () => {
    const { reads, read } = host()
    const statuses = new ProjectStatuses(read, 1000, () => true, vi.fn())
    const observable = statuses.observe('/games/cube')
    observable.subscribe(() => {})
    reads[0]?.answer({ ok: true, value: status(1) })
    await vi.advanceTimersByTimeAsync(0)
    statuses.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    statuses.observe('/games/other').subscribe(() => {})
    expect(reads).toHaveLength(1)
    expect(observable.getSnapshot().status).toEqual(status(1))
  })
})
