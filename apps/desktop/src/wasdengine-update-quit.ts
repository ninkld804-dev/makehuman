/**
 * WASD Engine's guard of the quit that installs an update (fork-owned; `wasdengine/FORK.md` lists the fork changes).
 * An installation waits for the app to exit, which Electron does once every window has closed. A window that refuses to
 * close, because it is not closable, a `close` listener prevents it, or a page in it prevents its unload, cancels that
 * quit without an error: on macOS the app goes on showing the restart and never installs, and on Windows the installer
 * gives up after ten seconds. The preparation of an installation has stopped the Host by then, so no window holds
 * anything that its close would save, and {@link closeWindowsForUpdate} destroys each one that is still open shortly
 * after the quit began. Electron then goes on with the installation.
 */
import { autoUpdater, BrowserWindow } from 'electron'

/**
 * How long the windows may take to close by themselves once the quit began, in milliseconds. The Windows installer waits
 * ten seconds for the app to exit (`scripts/installer.nsh`).
 */
export const UPDATE_QUIT_CLOSE_MS = 3_000

/**
 * Keep a window that refuses to close from holding up the installation of an update, for the rest of the process.
 * @param log - Receives one line when windows had to be destroyed.
 */
export function closeWindowsForUpdate(log: (message: string) => void): void {
  autoUpdater.on('before-quit-for-update', () => {
    // When the installer fails after all, the app goes on with new windows, which stay open.
    const windows = BrowserWindow.getAllWindows()
    setTimeout(() => {
      const open = windows.filter(window => !window.isDestroyed())
      if (open.length === 0) return
      log(`desktop update: destroying ${String(open.length)} windows that did not close for the installation`)
      for (const window of open) window.destroy()
    }, UPDATE_QUIT_CLOSE_MS)
  })
}
