/**
 * WASDEngine fork spec for the guard of the quit that installs an update: a window that does not close by itself is
 * destroyed, and no other window is. `wasdengine-update-quit.e2e.ts` runs the same guard in Electron. `wasdengine/FORK.md`
 * (repository root) runs this spec after every upstream merge.
 */

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWindowsForUpdate, UPDATE_QUIT_CLOSE_MS } from '../src/wasdengine-update-quit.ts'

const native = vi.hoisted(() => ({
  updater: undefined as EventEmitter | undefined,
  windows: [] as { isDestroyed(): boolean; destroy(): void }[],
}))
vi.mock('electron', () => ({
  get autoUpdater() { return native.updater },
  BrowserWindow: { getAllWindows: () => native.windows.filter(window => !window.isDestroyed()) },
}))

function makeWindow() {
  let destroyed = false
  const window = { isDestroyed: () => destroyed, destroy: vi.fn(() => { destroyed = true }) }
  native.windows.push(window)
  return window
}

const log = vi.fn()
let updater: EventEmitter

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  updater = new EventEmitter()
  native.updater = updater
  native.windows.length = 0
  closeWindowsForUpdate(log)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('closeWindowsForUpdate', () => {
  it('destroys the windows that are still open shortly after the quit began', () => {
    const stuck = [makeWindow(), makeWindow()]
    updater.emit('before-quit-for-update')
    vi.advanceTimersByTime(UPDATE_QUIT_CLOSE_MS - 1)
    for (const window of stuck) expect(window.destroy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    for (const window of stuck) expect(window.destroy).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledExactlyOnceWith('desktop update: destroying 2 windows that did not close for the installation')
  })

  it('leaves windows alone that closed by themselves or opened after the quit began', () => {
    const closed = makeWindow()
    updater.emit('before-quit-for-update')
    closed.destroy()
    closed.destroy.mockClear()
    const later = makeWindow()
    vi.advanceTimersByTime(UPDATE_QUIT_CLOSE_MS)
    expect(closed.destroy).not.toHaveBeenCalled()
    expect(later.destroy).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it('destroys nothing before an installation quits the app', () => {
    const window = makeWindow()
    vi.advanceTimersByTime(UPDATE_QUIT_CLOSE_MS * 10)
    expect(window.destroy).not.toHaveBeenCalled()
  })

  it('finishes before the Windows installer stops waiting for the app to exit', () => {
    expect(UPDATE_QUIT_CLOSE_MS).toBeLessThanOrEqual(5_000)
  })
})
