/**
 * WASD Engine's main window size (fork-owned; `wasdengine/FORK.md` lists the fork changes): the window opens maximized
 * on the display under the pointer instead of at upstream's 1280 by 820 points.
 */
import type { Rectangle } from 'electron'

/** The parts of a `BrowserWindow` that {@link openMaximized} uses. */
export interface MaximizableWindow {
  setBounds(bounds: Rectangle): void
  once(event: 'show', listener: () => void): unknown
  isDestroyed(): boolean
  maximize(): void
}

/**
 * Fill the work area of a window that is not shown yet, so that it appears at its maximized size, and maximize it when
 * it first shows, so that the platform treats it as maximized and its zoom or restore control returns it to that area.
 * @param window - the hidden main window.
 * @param workArea - the work area of the display the window opens on.
 */
export function openMaximized(window: MaximizableWindow, workArea: Rectangle): void {
  window.setBounds(workArea)
  window.once('show', () => { if (!window.isDestroyed()) window.maximize() })
}
