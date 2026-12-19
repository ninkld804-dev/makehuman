/**
 * WASDEngine fork spec for the launch update: at launch, an update that the first check finds and that fits on the disk
 * downloads in a small window and installs in the `launch` mode, once per version, and every other outcome lets the
 * launch go on. `wasdengine-update-quit.e2e.ts` runs the window in Electron. `wasdengine/FORK.md` (repository root) runs
 * this spec after every upstream merge.
 */

import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import type { BrowserWindowConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopUpdateState } from '../src/ipc.ts'
import type { DesktopUpdateInstallMode } from '../src/update-coordinator.ts'
import {
  LAUNCH_INSTALL_FILE, WASDENGINE_LAUNCH_UPDATE_COPY, WasdengineLaunchUpdate, launchUpdateView, openLaunchUpdateWindow,
  readLaunchInstall, resolveWasdengineLaunchUpdateConfig, writeLaunchInstall, type WasdengineLaunchUpdateSurface,
  type WasdengineLaunchUpdateView,
} from '../src/wasdengine-launch-update.ts'

const native = vi.hoisted(() => ({ create: vi.fn<(options: BrowserWindowConstructorOptions) => object>(), dark: false }))
vi.mock('electron', () => ({
  BrowserWindow: function (options: BrowserWindowConstructorOptions) { return native.create(options) },
  nativeTheme: { get shouldUseDarkColors() { return native.dark } },
}))

const VERSION = '1.2.0'
const CONFIG = { checkMs: 5_000 }

let state: DesktopUpdateState
let revision: number
let fits: boolean
let userData: string
const download = vi.fn(async (_version: string, _revision?: number): Promise<DesktopUpdateState> => state)
const install = vi.fn(async (_version: string, _revision?: number, _mode?: DesktopUpdateInstallMode): Promise<DesktopUpdateState> => state)
const log = vi.fn()
const updates = { get state() { return state }, get revision() { return revision }, download, install }

/** A surface that records what the launch update draws and closes like the window. */
function makeSurface() {
  const closed = new EventEmitter()
  let open = true
  const surface = {
    views: [] as WasdengineLaunchUpdateView[],
    render: vi.fn((view: WasdengineLaunchUpdateView) => { surface.views.push(view) }),
    focus: vi.fn(),
    close: vi.fn(() => { if (open) { open = false; closed.emit('closed') } }),
    onClosed: (listener: () => void) => { closed.once('closed', listener) },
    get open() { return open },
  }
  return surface
}
let surface: ReturnType<typeof makeSurface>
const open = vi.fn((view: WasdengineLaunchUpdateView): WasdengineLaunchUpdateSurface => {
  surface.views.push(view)
  return surface
})

function create(): WasdengineLaunchUpdate {
  return new WasdengineLaunchUpdate({ updates: () => updates, fits: () => fits, config: CONFIG, locale: () => 'en',
    productName: 'WASD Engine', userData, open, log })
}

/** Publish one state as the coordinator does: the shell passes it on to the launch update. */
function publish(launch: WasdengineLaunchUpdate, next: DesktopUpdateState): void {
  state = next
  launch.published(next)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  state = { phase: 'idle' }
  revision = 0
  fits = true
  userData = mkdtempSync(join(tmpdir(), 'wasd-launch-update-'))
  surface = makeSurface()
  download.mockImplementation(async () => state)
  install.mockImplementation(async () => state)
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(userData, { recursive: true, force: true })
})

describe('resolveWasdengineLaunchUpdateConfig', () => {
  it('waits five seconds for the launch check unless the environment says otherwise', () => {
    expect(resolveWasdengineLaunchUpdateConfig({})).toEqual({ checkMs: 5_000 })
    expect(resolveWasdengineLaunchUpdateConfig({ WASD_DESKTOP_LAUNCH_UPDATE_CHECK_MS: '2000' })).toEqual({ checkMs: 2_000 })
    expect(() => resolveWasdengineLaunchUpdateConfig({ WASD_DESKTOP_LAUNCH_UPDATE_CHECK_MS: 'soon' })).toThrow('WASD_DESKTOP_LAUNCH_UPDATE_CHECK_MS')
  })
})

describe('copy', () => {
  it('has every string in every language, with the placeholders the English copy uses', () => {
    const english = WASDENGINE_LAUNCH_UPDATE_COPY.en
    for (const [locale, copy] of Object.entries(WASDENGINE_LAUNCH_UPDATE_COPY)) {
      for (const key of Object.keys(english) as (keyof typeof english)[]) {
        expect(copy[key], `${locale}.${key}`).not.toBe('')
        for (const placeholder of ['{name}', '{version}']) {
          expect(copy[key].includes(placeholder), `${locale}.${key} ${placeholder}`).toBe(english[key].includes(placeholder))
        }
      }
    }
    expect(Object.keys(WASDENGINE_LAUNCH_UPDATE_COPY).sort()).toEqual(['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh-CN'])
  })

  it('composes each step, with a measured bar only while downloading', () => {
    expect(launchUpdateView('en', 'WASD Engine', 'downloading', VERSION, 140)).toEqual({
      locale: 'en', title: 'Updating WASD Engine', status: 'Downloading version 1.2.0…',
      detail: 'WASD Engine opens in the new version when the download finishes.', later: 'Later',
      progressLabel: 'Download progress', percent: 100, restarting: false,
    })
    expect(launchUpdateView('en', 'WASD Engine', 'downloading', VERSION, -3).percent).toBe(0)
    expect(launchUpdateView('en', 'WASD Engine', 'downloading', VERSION, Number.NaN)).not.toHaveProperty('percent')
    expect(launchUpdateView('en', 'WASD Engine', 'verifying', VERSION, 100)).not.toHaveProperty('percent')
    expect(launchUpdateView('zh-CN', 'WASD Engine', 'restarting', VERSION)).toMatchObject({
      title: '正在更新 WASD Engine', status: '正在重启到版本 1.2.0…', restarting: true })
  })
})

describe('WasdengineLaunchUpdate', () => {
  it('downloads an update that the launch check finds, shows its progress, and installs it in the launch mode', async () => {
    const launch = create()
    const downloaded = Promise.withResolvers<DesktopUpdateState>()
    download.mockReturnValueOnce(downloaded.promise)
    install.mockImplementationOnce(async () => { state = { phase: 'installing', version: VERSION }; return state })
    state = { phase: 'available', version: VERSION }
    revision = 4
    const outcome = launch.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledOnce()
    expect(surface.views.at(-1)).toMatchObject({ status: 'Downloading version 1.2.0…', percent: 0, restarting: false })
    expect(download).toHaveBeenCalledExactlyOnceWith(VERSION, 4)
    expect(launch.open).toBe(true)
    publish(launch, { phase: 'downloading', version: VERSION, percent: 42 })
    expect(surface.views.at(-1)).toMatchObject({ percent: 42 })
    publish(launch, { phase: 'verifying', version: VERSION, percent: 100 })
    expect(surface.views.at(-1)).toMatchObject({ status: 'Checking the download…' })
    expect(surface.views.at(-1)).not.toHaveProperty('percent')
    publish(launch, { phase: 'downloading', version: '9.9.9', percent: 7 })
    expect(surface.views.at(-1)).toMatchObject({ status: 'Checking the download…' })
    downloaded.resolve({ phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(0)
    expect(install).toHaveBeenCalledExactlyOnceWith(VERSION, 4, 'launch')
    expect(surface.views.at(-1)).toMatchObject({ status: 'Restarting into version 1.2.0…', restarting: true })
    expect(surface.close).not.toHaveBeenCalled()
    // The launch waits for the installer to quit the app, also when the window's page goes away.
    let settled = false
    void outcome.then(() => { settled = true })
    surface.close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    launch.dispose()
    await expect(outcome).resolves.toBe('restarting')
  })

  it('installs a version at one launch only, whether or not the app became that version', async () => {
    const available: DesktopUpdateState = { phase: 'available', version: VERSION }
    download.mockImplementation(async version => ({ phase: 'ready', version }))
    install.mockImplementation(async (version) => {
      // The record exists before the installer takes over.
      expect(readLaunchInstall(userData)).toBe(version)
      return { phase: 'installing', version }
    })
    state = available
    const first = create()
    const outcome = first.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    expect(install).toHaveBeenCalledOnce()
    first.dispose()
    await expect(outcome).resolves.toBe('restarting')

    // The app still runs the older version, so the installation did not finish: the next launch opens the workspace.
    open.mockClear()
    download.mockClear()
    install.mockClear()
    await expect(create().run(Promise.resolve(available))).resolves.toBe('continued')
    expect(open).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
    expect(log).toHaveBeenLastCalledWith('desktop update: the launch goes on without 1.2.0, whose installation at an earlier launch did not finish')

    state = { phase: 'available', version: '1.2.1' }
    surface = makeSurface()
    const newer = create()
    const later = newer.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    expect(install).toHaveBeenCalledExactlyOnceWith('1.2.1', 0, 'launch')
    newer.dispose()
    await expect(later).resolves.toBe('restarting')
  })

  it('goes on without installing when it cannot record the installation', async () => {
    mkdirSync(join(userData, LAUNCH_INSTALL_FILE))
    download.mockImplementation(async () => ({ phase: 'ready', version: VERSION }))
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('could not record the installation'))
  })

  it('goes on when the installer fails after it started, also when it fails during the handoff', async () => {
    const failure: DesktopUpdateState = { phase: 'error', version: VERSION, failedOperation: 'install', message: 'installer could not start' }
    state = { phase: 'available', version: VERSION }
    download.mockImplementation(async () => ({ phase: 'ready', version: VERSION }))
    const later = create()
    install.mockImplementationOnce(async () => ({ phase: 'installing', version: VERSION }))
    const outcome = later.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    expect(install).toHaveBeenCalledOnce()
    publish(later, { phase: 'installing', version: VERSION })
    publish(later, failure)
    await expect(outcome).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalledOnce()
    expect(log).toHaveBeenLastCalledWith('desktop update: the launch goes on, because the installer of 1.2.0 failed')

    surface = makeSurface()
    rmSync(join(userData, LAUNCH_INSTALL_FILE))
    state = { phase: 'available', version: VERSION }
    const during = create()
    install.mockImplementationOnce(async () => {
      during.published(failure)
      return { phase: 'installing', version: VERSION }
    })
    await expect(during.run(Promise.resolve(state))).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalledOnce()
  })

  it('reports the restart when the app quits while the installation starts', async () => {
    state = { phase: 'available', version: VERSION }
    download.mockImplementation(async () => ({ phase: 'ready', version: VERSION }))
    const launch = create()
    install.mockImplementationOnce(async () => {
      launch.dispose()
      return { phase: 'installing', version: VERSION }
    })
    await expect(launch.run(Promise.resolve(state))).resolves.toBe('restarting')
  })

  it.each([
    ['finds no update', { phase: 'idle' }],
    ['fails', { phase: 'error', failedOperation: 'check', message: 'offline' }],
    ['finds an update without a version', { phase: 'available' }],
  ] satisfies [string, DesktopUpdateState][])('goes on without a window when the check %s', async (_name, result) => {
    state = result
    await expect(create().run(Promise.resolve(result))).resolves.toBe('continued')
    expect(open).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('goes on when the check rejects', async () => {
    await expect(create().run(Promise.reject(new Error('desktop update: polling is disposed')))).resolves.toBe('continued')
    expect(open).not.toHaveBeenCalled()
  })

  it('goes on without waiting longer than the check time', async () => {
    const outcome = create().run(new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(CONFIG.checkMs)
    await expect(outcome).resolves.toBe('continued')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('took longer than 5 seconds'))
    expect(open).not.toHaveBeenCalled()
  })

  it('goes on without a window when the update does not fit on the disk', async () => {
    fits = false
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(open).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('does not fit on the disk'))
  })

  it('goes on when the user chooses Later, leaving the download running', async () => {
    const launch = create()
    const downloaded = Promise.withResolvers<DesktopUpdateState>()
    download.mockReturnValueOnce(downloaded.promise)
    state = { phase: 'available', version: VERSION }
    const outcome = launch.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    surface.close()
    await expect(outcome).resolves.toBe('continued')
    expect(launch.open).toBe(false)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('downloads in the background'))
    downloaded.resolve({ phase: 'ready', version: VERSION })
    await vi.advanceTimersByTimeAsync(0)
    expect(install).not.toHaveBeenCalled()
  })

  it.each([
    ['the download fails', { phase: 'error', failedOperation: 'download', version: VERSION, message: 'net::ERR_CONNECTION_RESET' }],
    ['another version downloads', { phase: 'ready', version: '1.3.0' }],
  ] satisfies [string, DesktopUpdateState][])('closes the window and goes on when %s', async (_name, result) => {
    download.mockResolvedValueOnce(result)
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
  })

  it('closes the window and goes on when the download does not start', async () => {
    download.mockRejectedValueOnce(new Error('desktop update: download confirmation is stale'))
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('download confirmation is stale'))
  })

  it('closes the window and goes on when another check replaced the update during the download', async () => {
    download.mockImplementationOnce(async () => { revision = 1; return { phase: 'ready', version: VERSION } })
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(install).not.toHaveBeenCalled()
  })

  it.each([
    ['returns the update to ready', async () => ({ phase: 'ready', version: VERSION }) satisfies DesktopUpdateState],
    ['fails', async () => ({ phase: 'error', failedOperation: 'install', version: VERSION, message: 'busy' }) satisfies DesktopUpdateState],
    ['throws', async (): Promise<DesktopUpdateState> => { throw new Error('desktop update: confirmed target is not ready') }],
  ])('closes the window and goes on when the installation %s', async (_name, result) => {
    download.mockResolvedValueOnce({ phase: 'ready', version: VERSION })
    install.mockImplementationOnce(result)
    state = { phase: 'available', version: VERSION }
    await expect(create().run(Promise.resolve(state))).resolves.toBe('continued')
    expect(install).toHaveBeenCalledWith(VERSION, 0, 'launch')
    expect(surface.close).toHaveBeenCalled()
  })

  it('goes on when disposed while the check runs or while the update downloads', async () => {
    const waiting = create()
    const check = Promise.withResolvers<DesktopUpdateState>()
    const first = waiting.run(check.promise)
    waiting.dispose()
    state = { phase: 'available', version: VERSION }
    check.resolve(state)
    await expect(first).resolves.toBe('continued')
    expect(open).not.toHaveBeenCalled()

    const downloading = create()
    download.mockReturnValueOnce(new Promise(() => {}))
    const second = downloading.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    downloading.dispose()
    await expect(second).resolves.toBe('continued')
    expect(surface.close).toHaveBeenCalled()
  })

  it('brings an open window to the front and runs once', async () => {
    const launch = create()
    expect(launch.focus()).toBe(false)
    download.mockReturnValueOnce(new Promise(() => {}))
    state = { phase: 'available', version: VERSION }
    void launch.run(Promise.resolve(state))
    await vi.advanceTimersByTimeAsync(0)
    expect(launch.focus()).toBe(true)
    expect(surface.focus).toHaveBeenCalledOnce()
    await expect(launch.run(Promise.resolve(state))).rejects.toThrow('runs once')
    launch.dispose()
  })
})

describe('the record of a launch installation', () => {
  it('keeps the last version, in a file that only the user reads', () => {
    expect(readLaunchInstall(userData)).toBeUndefined()
    writeLaunchInstall(userData, '1.2.0')
    writeLaunchInstall(userData, '1.2.1')
    expect(readLaunchInstall(userData)).toBe('1.2.1')
    if (process.platform !== 'win32') expect(statSync(join(userData, LAUNCH_INSTALL_FILE)).mode & 0o777).toBe(0o600)
  })

  it.each(['', '{"version": "1.2', 'null', '"1.2.0"', '{}', '{"version": 120}'])('counts a file that holds %j as none', (text) => {
    writeFileSync(join(userData, LAUNCH_INSTALL_FILE), text)
    expect(readLaunchInstall(userData)).toBeUndefined()
  })
})

describe('openLaunchUpdateWindow', () => {
  function makeWindow() {
    let destroyed = false
    const contents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn<(handler: () => { action: string }) => void>(),
      executeJavaScript: vi.fn(async (_code: string) => undefined),
    })
    const window = Object.assign(new EventEmitter(), {
      webContents: contents, show: vi.fn(), focus: vi.fn(), setMenu: vi.fn(), setTitle: vi.fn(),
      loadURL: vi.fn(async (_url: string) => {}), isDestroyed: () => destroyed,
      destroy: () => { if (!destroyed) { destroyed = true; window.emit('closed') } },
    })
    return window
  }
  const view = launchUpdateView('en', 'WASD Engine', 'downloading', VERSION, 0)

  /** The view that one `executeJavaScript` call dispatches to the page. */
  function dispatched(code: string): unknown {
    const match = /detail: (.*) \}\)\)$/su.exec(code)
    if (match === null) throw new Error(`no launch-update event in ${code}`)
    return JSON.parse(match[1]!)
  }

  it('opens a small sandboxed window without a preload on the shell page and shows it after the first view', async () => {
    const window = makeWindow()
    native.create.mockReturnValue(window)
    const opened = openLaunchUpdateWindow(view)
    const options = native.create.mock.calls[0]![0]
    expect(options).toMatchObject({ show: false, title: 'Updating WASD Engine', resizable: false, minimizable: false,
      maximizable: false, fullscreenable: false, backgroundColor: '#ffffff',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false } })
    expect(options.webPreferences).not.toHaveProperty('preload')
    // Electron installs an update only once every window has closed, and it never closes one that is not closable.
    expect(options).not.toHaveProperty('closable')
    expect(window.loadURL).toHaveBeenCalledWith('dsh-app://shell/launch-update.html')
    opened.render({ ...view, percent: 10 })
    expect(window.webContents.executeJavaScript).not.toHaveBeenCalled()
    window.webContents.emit('did-finish-load')
    await vi.advanceTimersByTimeAsync(0)
    expect(dispatched(window.webContents.executeJavaScript.mock.calls[0]![0])).toEqual({ ...view, percent: 10 })
    expect(window.show).toHaveBeenCalledOnce()
    opened.render({ ...view, percent: 60 })
    expect(dispatched(window.webContents.executeJavaScript.mock.calls[1]![0])).toEqual({ ...view, percent: 60 })
    opened.focus()
    expect(window.focus).toHaveBeenCalledOnce()
    const closed = vi.fn()
    opened.onClosed(closed)
    opened.close()
    expect(closed).toHaveBeenCalledOnce()
    opened.onClosed(closed)
    expect(closed).toHaveBeenCalledTimes(2)
  })

  it('blocks navigation, new windows, and title changes, and closes when the page cannot load', async () => {
    const window = makeWindow()
    window.loadURL.mockRejectedValueOnce(new Error('ERR_FILE_NOT_FOUND'))
    native.create.mockReturnValue(window)
    native.dark = true
    const opened = openLaunchUpdateWindow(view)
    native.dark = false
    expect(native.create.mock.calls.at(-1)![0]).toMatchObject({ backgroundColor: '#232324' })
    expect(window.webContents.setWindowOpenHandler.mock.calls[0]![0]()).toEqual({ action: 'deny' })
    for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
      const event = { preventDefault: vi.fn() }
      window.webContents.emit(name, event, 'https://example.com/')
      expect(event.preventDefault, name).toHaveBeenCalled()
    }
    const title = { preventDefault: vi.fn() }
    window.emit('page-title-updated', title)
    expect(title.preventDefault).toHaveBeenCalled()
    const closed = vi.fn()
    opened.onClosed(closed)
    await vi.advanceTimersByTimeAsync(0)
    expect(closed).toHaveBeenCalledOnce()
  })
})

describe('launch-update page', () => {
  const file = join(import.meta.dirname, '../renderer/launch-update.html')

  /** Load the page with its scripts, as the shell route serves it, and dispatch views the way the window does. */
  function load() {
    const dom = new JSDOM(readFileSync(file, 'utf8'), { url: pathToFileURL(file).href, runScripts: 'outside-only' })
    const { window } = dom
    // jsdom has no matchMedia; the shell theme script reads the light palette from this one.
    window.matchMedia = (query: string) => Object.assign(new window.EventTarget(), {
      matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {} })
    for (const script of ['shell-theme.js', 'launch-update.js']) {
      window.eval(readFileSync(join(import.meta.dirname, '../renderer', script), 'utf8'))
    }
    const close = vi.fn()
    window.close = close
    const draw = (next: WasdengineLaunchUpdateView): void => {
      window.document.dispatchEvent(new window.CustomEvent('launch-update', { detail: next }))
    }
    return { document: window.document, window, draw, close }
  }

  it('stays hidden until the first view and draws the download with a localized percent', () => {
    const { document, draw } = load()
    expect(document.getElementById('content')?.hidden).toBe(true)
    draw(launchUpdateView('fr', 'WASD Engine', 'downloading', VERSION, 42.4))
    expect(document.getElementById('content')?.hidden).toBe(false)
    expect(document.documentElement.lang).toBe('fr')
    expect(document.title).toBe('Mise à jour de WASD Engine')
    expect(document.getElementById('status')?.textContent).toBe('Téléchargement de la version 1.2.0…')
    expect(document.getElementById('percent')?.textContent).toBe(new Intl.NumberFormat('fr', { style: 'percent' }).format(0.424))
    const bar = document.getElementById('bar')!
    expect(bar.getAttribute('aria-valuenow')).toBe('42')
    expect(bar.getAttribute('aria-label')).toBe('Progression du téléchargement')
    expect(bar.classList.contains('indeterminate')).toBe(false)
    expect(document.getElementById('fill')?.style.width).toBe('42.4%')
  })

  it('draws a moving bar without a percent while verifying, and removes Later once the restart began', () => {
    const { document, draw, close } = load()
    draw(launchUpdateView('en', 'WASD Engine', 'verifying', VERSION))
    const bar = document.getElementById('bar')!
    expect(bar.classList.contains('indeterminate')).toBe(true)
    expect(bar.hasAttribute('aria-valuenow')).toBe(false)
    expect(document.getElementById('percent')?.textContent).toBe('')
    draw(launchUpdateView('en', 'WASD Engine', 'restarting', VERSION))
    expect(document.getElementById('footer')?.hidden).toBe(true)
    document.getElementById('later')!.click()
    document.dispatchEvent(new document.defaultView!.KeyboardEvent('keydown', { key: 'Escape' }))
    expect(close).not.toHaveBeenCalled()
  })

  it('closes the window from Later and from Escape while the download runs', () => {
    const { document, draw, close } = load()
    draw(launchUpdateView('en', 'WASD Engine', 'downloading', VERSION, 5))
    expect(document.getElementById('later')?.textContent).toBe('Later')
    document.getElementById('later')!.click()
    document.dispatchEvent(new document.defaultView!.KeyboardEvent('keydown', { key: 'Escape' }))
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('reaches nothing outside the shell', () => {
    const policy = new JSDOM(readFileSync(file, 'utf8')).window.document
      .querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? ''
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("connect-src 'none'")
    expect(policy).not.toContain('http')
    expect(policy).not.toContain('unsafe')
  })
})
