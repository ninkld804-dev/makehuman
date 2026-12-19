/**
 * Electron fixture of WASDEngine's update restart: opens the windows that an installation finds, quits the app the way
 * the platform's updater does, and writes how long Electron took to close them to `update-quit.json` in the user data
 * folder. No window appears on screen.
 *
 * Usage: wasdengine-update-quit.mjs <lib/types folder> <renderer folder> <user data folder> <scenario>
 *
 * - `launch-install`: the launch update downloads and installs an update, beside the hidden main window.
 * - `launch-quit`: the user quits the app while the launch update shows the restart.
 * - `stubborn`: a window that is not closable, one whose close a listener prevents, and one whose page prevents its
 *   unload, with the app's guard.
 */
import { app, autoUpdater, BrowserWindow, protocol } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const VERSION = '9.9.9'
const STUCK_MS = 15_000

const [modules, renderer, userData, scenario] = process.argv.slice(2)
if (modules === undefined || renderer === undefined || userData === undefined || scenario === undefined) {
  throw new Error('expected <lib/types folder> <renderer folder> <user data folder> <scenario>')
}

if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.setPath('userData', userData)
BrowserWindow.prototype.show = () => {}
BrowserWindow.prototype.focus = () => {}
protocol.registerSchemesAsPrivileged([{ scheme: 'dsh-app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

/**
 * @param name - File name of a built Desktop module.
 * @returns The module.
 */
function load(name) { return import(pathToFileURL(join(modules, name)).href) }

let began = 0
let reported = false
/**
 * @param outcome - What Electron reached: `install`, the updater's native step, or `quit`; `stuck` when it reached neither.
 * @param code - Exit code of the process.
 */
function report(outcome, code) {
  if (reported) return
  reported = true
  const windows = BrowserWindow.getAllWindows().length
  writeFileSync(join(userData, 'update-quit.json'), JSON.stringify({ outcome, windows, elapsedMs: Date.now() - began }))
  app.exit(code)
}

/** Quit as the platform's updater does to install: Squirrel through Electron on macOS, electron-updater's installers elsewhere. */
function quitToInstall() {
  began = Date.now()
  if (process.platform === 'darwin') {
    autoUpdater.quitAndInstall()
    return
  }
  autoUpdater.emit('before-quit-for-update')
  app.quit()
}

// Without a downloaded update, macOS refuses the native step, which it reaches only once every window has closed.
autoUpdater.on('error', (error) => {
  if (!error.message.includes('quit and install')) throw error
  report('install', 0)
})
app.on('will-quit', () => { report('quit', 0) })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

/** Open the launch update window and run the launch update to the point where `quit` starts, beside the hidden main window. */
async function launchUpdate(quit) {
  const { openLaunchUpdateWindow, WasdengineLaunchUpdate } = await load('wasdengine-launch-update.js')
  await new BrowserWindow({ show: false }).loadURL('about:blank')
  const state = { phase: 'available', version: VERSION }
  const drawn = Promise.withResolvers()
  const launch = new WasdengineLaunchUpdate({
    updates: () => ({
      state, revision: 0,
      download: async () => { await drawn.promise; return { phase: 'ready', version: VERSION } },
      install: async () => { setTimeout(quit, 250); return { phase: 'installing', version: VERSION } },
    }),
    fits: () => true, config: { checkMs: 5_000 }, locale: () => 'en', productName: 'WASD Engine', userData,
    open: (view) => {
      const surface = openLaunchUpdateWindow(view)
      const window = BrowserWindow.getAllWindows().find(candidate => candidate.getTitle() === view.title)
      window.webContents.once('did-finish-load', () => { drawn.resolve() })
      return surface
    },
    log: (message) => { process.stdout.write(`${message}\n`) },
  })
  await launch.run(Promise.resolve(state))
}

/** Open one window for each way a window refuses to close, with the guard that the app installs. */
async function stubbornWindows() {
  const { closeWindowsForUpdate } = await load('wasdengine-update-quit.js')
  closeWindowsForUpdate((message) => { process.stdout.write(`${message}\n`) })
  const [fixed, prevented, unload] = [0, 1, 2].map(() => new BrowserWindow({ show: false }))
  await Promise.all([fixed, prevented, unload].map(window => window.loadURL('about:blank')))
  fixed.setClosable(false)
  prevented.on('close', (event) => { event.preventDefault() })
  // Chromium honors the handler only after a user gesture in the page.
  await unload.webContents.executeJavaScript('addEventListener("beforeunload", event => { event.preventDefault() }); undefined', true)
  quitToInstall()
}

async function run() {
  await app.whenReady()
  const { serveWebDocument } = await load('web-document.js')
  protocol.handle('dsh-app', request => serveWebDocument(request, renderer))
  began = Date.now()
  setTimeout(() => { report('stuck', 3) }, STUCK_MS)
  if (scenario === 'launch-install') await launchUpdate(quitToInstall)
  else if (scenario === 'launch-quit') await launchUpdate(() => { began = Date.now(); app.quit() })
  else if (scenario === 'stubborn') await stubbornWindows()
  else throw new Error(`unknown scenario ${scenario}`)
}

// Not awaited: Electron becomes ready only once this module has loaded.
void run().catch((error) => {
  console.error(error)
  app.exit(1)
})
