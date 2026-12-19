/**
 * The watcher of a project's add-on folders when the system refuses to watch one of them, as for a folder without read
 * permission or a system out of watches: the project stays unwatched until the next call, and no event ends the Host.
 */
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectWatcher } from '../src/skills.ts'

/** The watchers that `node:fs` made, with their folders and close calls, and the folders whose watch fails with a code. */
const fs = vi.hoisted(() => ({
  made: [] as Array<{ readonly folder: string; readonly emitter: import('node:events').EventEmitter; readonly close: () => void }>,
  refused: new Map<string, string>(),
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    watch: (folder: string, _options: unknown, listener: (event: string, name: string | null) => void) => {
      const code = fs.refused.get(folder)
      if (code !== undefined) throw Object.assign(new Error(`${code}: cannot watch '${folder}'`), { code })
      const emitter = new EventEmitter().on('change', listener)
      const close = vi.fn()
      fs.made.push({ folder, emitter, close })
      return Object.assign(emitter, { close })
    },
  }
})

const PROJECT = join('/games', 'farm')
const STATE = join(PROJECT, '.wasdengine')

afterEach(() => {
  fs.made.length = 0
  fs.refused.clear()
  vi.useRealTimers()
})

/** The folders of the watchers made so far that are still open. */
function open(): string[] {
  return fs.made.filter(item => vi.mocked(item.close).mock.calls.length === 0).map(item => item.folder)
}

describe('ProjectWatcher', () => {
  it('leaves a project whose folder the system refuses to watch unwatched, closing what it watched, and tries again later', () => {
    const watcher = new ProjectWatcher(() => {})
    fs.refused.set(STATE, 'EACCES')
    expect(() => { watcher.watch(PROJECT) }).not.toThrow()
    expect(fs.made.map(item => item.folder)).toEqual([PROJECT, join(PROJECT, 'addons')])
    expect(open()).toEqual([])
    // A folder that does not exist yet is no refusal: its parent's events show it.
    fs.refused.set(STATE, 'ENOENT')
    watcher.watch(PROJECT)
    expect(open()).toEqual([PROJECT, join(PROJECT, 'addons')])
    watcher.dispose()
    expect(open()).toEqual([])
  })

  it('asks for a refresh without throwing when an event rearms a project that the system then refuses to watch', () => {
    vi.useFakeTimers()
    const refresh = vi.fn()
    const watcher = new ProjectWatcher(refresh)
    watcher.watch(PROJECT)
    expect(open()).toEqual([PROJECT, join(PROJECT, 'addons'), STATE])
    fs.refused.set(STATE, 'ENOSPC')
    // `addons` appeared or left: the watcher watches the project's folders again, and the system has no watch left.
    const projectFolder = fs.made[0] as (typeof fs.made)[number]
    expect(() => projectFolder.emitter.emit('change', 'rename', 'addons')).not.toThrow()
    expect(open()).toEqual([])
    vi.advanceTimersByTime(200)
    expect(refresh).toHaveBeenCalledTimes(1)
    // The next listing watches the project again once the system lets it.
    fs.refused.clear()
    watcher.watch(PROJECT)
    expect(open()).toEqual([PROJECT, join(PROJECT, 'addons'), STATE])
    watcher.dispose()
  })
})
