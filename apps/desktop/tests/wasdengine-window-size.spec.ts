/**
 * WASD Engine's main window size (fork-owned drift spec; `wasdengine/FORK.md` lists the fork changes): the window
 * fills the work area before it shows and maximizes once it first shows.
 */
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { openMaximized } from '../src/wasdengine-window-size.ts'

class FakeWindow extends EventEmitter {
  destroyed = false
  readonly setBounds = vi.fn()
  readonly maximize = vi.fn()
  isDestroyed() { return this.destroyed }
}

const workArea = { x: 0, y: 25, width: 1512, height: 920 }

it('fills the work area before the window shows, and maximizes it on its first show only', () => {
  const window = new FakeWindow()
  openMaximized(window, workArea)
  expect(window.setBounds).toHaveBeenCalledExactlyOnceWith(workArea)
  expect(window.maximize).not.toHaveBeenCalled()
  window.emit('show')
  window.emit('show')
  expect(window.maximize).toHaveBeenCalledOnce()
})

it('leaves a window that was destroyed before it showed alone', () => {
  const window = new FakeWindow()
  openMaximized(window, workArea)
  window.destroyed = true
  window.emit('show')
  expect(window.maximize).not.toHaveBeenCalled()
})
