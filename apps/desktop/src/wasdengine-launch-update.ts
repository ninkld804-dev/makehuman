/**
 * WASD Engine's launch update (fork-owned; `wasdengine/FORK.md` lists the fork changes). Upstream opens the workspace
 * at once and installs an update only after the user confirms Restart to Update. At launch, before the Host starts,
 * WASD Engine waits up to `checkMs` for the first feed check. When it finds an update whose download fits on the disk,
 * {@link WasdengineLaunchUpdate} downloads it in a small window that shows the progress and installs it in the `launch`
 * mode, which has nothing to stop because nothing has started, so the app restarts into the new version without
 * opening the workspace. A check that finds no update, fails, or runs past `checkMs`, a failed download or
 * installation, an installer that fails after it started, and, until the installation starts, the window's Later button
 * or close button let the launch go on. A download that Later leaves running finishes in the background, and the
 * automatic restart (`wasdengine-update-restart.ts`) installs it once the app is idle.
 *
 * A launch installs each version at most once: {@link LAUNCH_INSTALL_FILE} names the version before its installation
 * starts, so when the app did not become that version, whatever went wrong, the next launch opens the workspace, where
 * Restart to Update and the automatic restart install it.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, nativeTheme } from 'electron'
import { resolveDurationMs } from './duration-env.ts'
import type { DesktopUpdateState } from './ipc.ts'
import type { DesktopLocale } from './locale.ts'
import type { DesktopUpdateCoordinator } from './update-coordinator.ts'

/** Validated timing of the launch update. */
export interface WasdengineLaunchUpdateConfig {
  /** How long the launch waits for the first update check, in milliseconds. */
  readonly checkMs: number
}

/**
 * Resolve the launch update's timing from the Desktop process environment.
 * @param env - Desktop process environment: `WASD_DESKTOP_LAUNCH_UPDATE_CHECK_MS` (default five seconds).
 * @returns Validated durations.
 * @throws when the variable is not an integer from 1000 through 2147483647.
 */
export function resolveWasdengineLaunchUpdateConfig(env: NodeJS.ProcessEnv): WasdengineLaunchUpdateConfig {
  return { checkMs: resolveDurationMs(env, 'WASD_DESKTOP_LAUNCH_UPDATE_CHECK_MS', 5_000) }
}

/** What the launch update window shows: the download, its verification, or the restart into the new version. */
export type WasdengineLaunchUpdateStep = 'downloading' | 'verifying' | 'restarting'

/** Copy of the launch update window in one language; `{name}` stands for the product name and `{version}` for the update's version. */
export interface WasdengineLaunchUpdateCopy {
  /** Window title and heading. */
  readonly title: string
  /** Status line while the update downloads. */
  readonly downloading: string
  /** Status line while the downloaded update is verified. */
  readonly verifying: string
  /** Status line once the installation has started. */
  readonly restarting: string
  /** Line beside the Later button. */
  readonly detail: string
  /** Label of the button that lets the launch go on. */
  readonly later: string
  /** Accessible name of the progress bar. */
  readonly progress: string
}

/** The launch update window's copy in each language of the Desktop shell. */
export const WASDENGINE_LAUNCH_UPDATE_COPY: Readonly<Record<DesktopLocale['id'], WasdengineLaunchUpdateCopy>> = {
  en: {
    title: 'Updating {name}', downloading: 'Downloading version {version}…', verifying: 'Checking the download…',
    restarting: 'Restarting into version {version}…', detail: '{name} opens in the new version when the download finishes.',
    later: 'Later', progress: 'Download progress',
  },
  'zh-CN': {
    title: '正在更新 {name}', downloading: '正在下载版本 {version}…', verifying: '正在校验下载内容…',
    restarting: '正在重启到版本 {version}…', detail: '下载完成后，{name} 会以新版本打开。',
    later: '稍后', progress: '下载进度',
  },
  ja: {
    title: '{name} を更新しています', downloading: 'バージョン {version} をダウンロードしています…', verifying: 'ダウンロードを確認しています…',
    restarting: 'バージョン {version} で再起動しています…', detail: 'ダウンロードが終わると、{name} は新しいバージョンで開きます。',
    later: '後で', progress: 'ダウンロードの進行状況',
  },
  es: {
    title: 'Actualizando {name}', downloading: 'Descargando la versión {version}…', verifying: 'Comprobando la descarga…',
    restarting: 'Reiniciando en la versión {version}…', detail: '{name} se abrirá en la nueva versión cuando termine la descarga.',
    later: 'Más tarde', progress: 'Progreso de la descarga',
  },
  fr: {
    title: 'Mise à jour de {name}', downloading: 'Téléchargement de la version {version}…', verifying: 'Vérification du téléchargement…',
    restarting: 'Redémarrage dans la version {version}…', detail: '{name} s’ouvrira dans la nouvelle version à la fin du téléchargement.',
    later: 'Plus tard', progress: 'Progression du téléchargement',
  },
  de: {
    title: '{name} wird aktualisiert', downloading: 'Version {version} wird heruntergeladen…', verifying: 'Download wird geprüft…',
    restarting: 'Neustart in Version {version}…', detail: '{name} öffnet sich nach dem Download in der neuen Version.',
    later: 'Später', progress: 'Downloadfortschritt',
  },
  ru: {
    title: 'Обновление {name}', downloading: 'Загрузка версии {version}…', verifying: 'Проверка загрузки…',
    restarting: 'Перезапуск в версии {version}…', detail: 'После загрузки {name} откроется в новой версии.',
    later: 'Позже', progress: 'Ход загрузки',
  },
  pt: {
    title: 'Atualizando o {name}', downloading: 'Baixando a versão {version}…', verifying: 'Verificando o download…',
    restarting: 'Reiniciando na versão {version}…', detail: 'O {name} abrirá na nova versão quando o download terminar.',
    later: 'Mais tarde', progress: 'Progresso do download',
  },
}

/** What the launch update page draws; the main process composes every string. */
export interface WasdengineLaunchUpdateView {
  /** Language of the strings, for the page's `lang` and its percent format. */
  readonly locale: DesktopLocale['id']
  readonly title: string
  readonly status: string
  readonly detail: string
  readonly later: string
  readonly progressLabel: string
  /** Download progress from 0 through 100; absent while the step has no measure, which draws a moving bar. */
  readonly percent?: number
  /** Whether the installation has started, which removes Later. */
  readonly restarting: boolean
}

/**
 * Compose what the launch update page draws.
 * @param locale - Language of the copy.
 * @param productName - Name that replaces `{name}`.
 * @param step - What the window shows.
 * @param version - Version of the update, which replaces `{version}`.
 * @param percent - Download progress; read only while downloading and clamped to 0 through 100.
 * @returns The view.
 */
export function launchUpdateView(locale: DesktopLocale['id'], productName: string, step: WasdengineLaunchUpdateStep,
  version: string, percent?: number): WasdengineLaunchUpdateView {
  const copy = WASDENGINE_LAUNCH_UPDATE_COPY[locale]
  const fill = (text: string): string => text.replaceAll('{name}', productName).replaceAll('{version}', version)
  return {
    locale, title: fill(copy.title), status: fill(copy[step]), detail: fill(copy.detail), later: copy.later,
    progressLabel: copy.progress,
    ...(step === 'downloading' && percent !== undefined && Number.isFinite(percent)
      ? { percent: Math.min(100, Math.max(0, percent)) } : {}),
    restarting: step === 'restarting',
  }
}

/** The window that shows the launch update; {@link openLaunchUpdateWindow} opens the app's. */
export interface WasdengineLaunchUpdateSurface {
  /**
   * Draw a view; the last view drawn before the page loads appears once it has.
   * @param view - The view.
   */
  render(view: WasdengineLaunchUpdateView): void
  /** Bring the window to the front. */
  focus(): void
  /** Close the window. */
  close(): void
  /**
   * Run `listener` once when the window closes, whether the user, the page's Later button, a failed load, or
   * {@link close} closed it.
   * @param listener - Receives the close.
   */
  onClosed(listener: () => void): void
}

/** File in Electron's userData folder that names the last version whose installation a launch started. */
export const LAUNCH_INSTALL_FILE = 'wasdengine-launch-update.json'

/**
 * Record that a launch starts to install a version.
 * @param userData - Electron's userData folder.
 * @param version - The version.
 * @throws when the file cannot be written.
 */
export function writeLaunchInstall(userData: string, version: string): void {
  writeFileSync(join(userData, LAUNCH_INSTALL_FILE), `${JSON.stringify({ version })}\n`, { mode: 0o600 })
}

/**
 * Read the last version whose installation a launch started.
 * @param userData - Electron's userData folder.
 * @returns the version, or undefined when no launch has installed one or the file cannot be read.
 */
export function readLaunchInstall(userData: string): string | undefined {
  let text: string
  try {
    text = readFileSync(join(userData, LAUNCH_INSTALL_FILE), 'utf8')
  } catch {
    // No launch has installed an update yet. A file that exists but cannot be read cannot be replaced either, which
    // keeps the launch from installing.
    return undefined
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // A file cut off by a crash counts as none; the next installation replaces it.
    return undefined
  }
  if (typeof value !== 'object' || value === null || !('version' in value) || typeof value.version !== 'string') return undefined
  return value.version
}

/** How a launch update ended: the app quits, to install the update or because the user quit it, or the launch goes on. */
export type WasdengineLaunchUpdateOutcome = 'restarting' | 'continued'

/** What the launch update reads and does in the shell. */
export interface WasdengineLaunchUpdateOptions {
  /**
   * Reads the coordinator that the launch check runs on; read when {@link WasdengineLaunchUpdate.run} continues after the
   * check, so the shell can build the coordinator after this object, whose `published` its publication callback calls.
   */
  readonly updates: () => Pick<DesktopUpdateCoordinator, 'state' | 'revision' | 'download' | 'install'>
  /** Whether the download of a version fits on the disk, as the automatic downloads measured it. */
  readonly fits: (version: string) => boolean
  /** Validated timing. */
  readonly config: WasdengineLaunchUpdateConfig
  /** Reads the language of the shell's copy. */
  readonly locale: () => DesktopLocale['id']
  /** Product name in the copy. */
  readonly productName: string
  /** Electron's userData folder, which keeps {@link LAUNCH_INSTALL_FILE}. */
  readonly userData: string
  /** Opens the window with its first view. */
  readonly open: (view: WasdengineLaunchUpdateView) => WasdengineLaunchUpdateSurface
  /** Receives one line per launch that goes on without the update and per installation. */
  readonly log: (message: string) => void
}

/**
 * Runs the launch update that the module describes. The shell passes each published state to {@link published}, which
 * draws the download's progress and reports an installer failure, and stops startup when {@link run} resolves
 * `restarting`.
 */
export class WasdengineLaunchUpdate {
  private surface: WasdengineLaunchUpdateSurface | undefined
  private version: string | undefined
  private finish: (() => void) | undefined
  /** Ends the wait for the app to quit after the installer started: `failed` on an installer failure, `quit` on dispose. */
  private restartEnd: ((end: 'failed' | 'quit') => void) | undefined
  private started = false
  private disposed = false

  /** @param options - The shell's reads and the coordinator. */
  constructor(private readonly options: WasdengineLaunchUpdateOptions) {}

  /** Whether the window is open. */
  get open(): boolean { return this.surface !== undefined }

  /**
   * Bring the window to the front, as activating the app does while it is open.
   * @returns whether a window was open.
   */
  focus(): boolean {
    this.surface?.focus()
    return this.surface !== undefined
  }

  /**
   * Draw the progress of the download that the window shows, and end the wait of an installation whose installer failed.
   * @param state - State that the coordinator just published.
   */
  published(state: DesktopUpdateState): void {
    if (state.phase === 'error' && state.failedOperation === 'install') this.restartEnd?.('failed')
    if (this.surface === undefined || state.version !== this.version || this.version === undefined) return
    if (state.phase === 'downloading' || state.phase === 'verifying') this.draw(state.phase, this.version, state.percent)
  }

  /**
   * Wait for the launch check and, when it finds an update that fits on the disk, download and install it as the module
   * describes. Runs once.
   * @param check - The launch's first feed check, already started.
   * @returns `restarting` once the installation has started and the app quits, which {@link dispose} reports; otherwise
   *   `continued`, also when the installer fails after it started.
   * @throws when called a second time.
   */
  async run(check: Promise<DesktopUpdateState>): Promise<WasdengineLaunchUpdateOutcome> {
    if (this.started) throw new Error('desktop update: the launch update runs once')
    this.started = true
    const { config, log, userData } = this.options
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => { resolve('late') }, config.checkMs) })
    // A failed check counts as one that found nothing: the coordinator keeps its last state.
    const checked = await Promise.race([check.then(() => 'checked' as const, () => 'checked' as const), late])
    clearTimeout(timer)
    if (this.stopped()) return 'continued'
    if (checked === 'late') {
      log(`desktop update: the launch goes on, because the update check took longer than ${String(config.checkMs / 1000)} seconds`)
      return 'continued'
    }
    const updates = this.options.updates()
    const state = updates.state
    const revision = updates.revision
    if (state.phase !== 'available' || state.version === undefined) return 'continued'
    const version = state.version
    if (!this.options.fits(version)) {
      log(`desktop update: the launch goes on without ${version}, whose download does not fit on the disk`)
      return 'continued'
    }
    if (readLaunchInstall(userData) === version) {
      log(`desktop update: the launch goes on without ${version}, whose installation at an earlier launch did not finish`)
      return 'continued'
    }
    this.version = version
    const surface = this.options.open(this.view('downloading', version, 0))
    this.surface = surface
    const closed = new Promise<'closed'>((resolve) => { this.finish = () => { resolve('closed') } })
    surface.onClosed(() => {
      if (this.surface === surface) this.surface = undefined
      this.finish?.()
    })
    // The automatic downloads start the same download; the coordinator joins the two requests.
    const download = updates.download(version, revision).catch((error: unknown) => {
      log(`desktop update: the launch download of ${version} did not start: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    })
    const downloaded = await Promise.race([download, closed])
    if (downloaded === 'closed' || this.stopped()) {
      if (!this.stopped()) log(`desktop update: the launch goes on while ${version} downloads in the background`)
      this.close()
      return 'continued'
    }
    if (downloaded?.phase !== 'ready' || downloaded.version !== version || updates.revision !== revision) {
      log(`desktop update: the launch goes on, because the download of ${version} did not finish`)
      this.close()
      return 'continued'
    }
    try {
      writeLaunchInstall(userData, version)
    } catch (error) {
      log(`desktop update: the launch goes on without installing ${version}, because it could not record the installation: ${error instanceof Error ? error.message : String(error)}`)
      this.close()
      return 'continued'
    }
    // The window must stay closable: the installation waits until every window has closed.
    this.draw('restarting', version)
    log(`desktop update: installing ${version} at launch`)
    // Waits from before the installation starts, so an installer failure published during the handoff counts.
    const restart = new Promise<'failed' | 'quit'>((resolve) => { this.restartEnd = resolve })
    let installed: DesktopUpdateState | undefined
    try {
      installed = await updates.install(version, revision, 'launch')
    } catch (error) {
      log(`desktop update: the launch installation of ${version} did not start: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (installed?.phase !== 'installing') {
      this.restartEnd = undefined
      this.close()
      return 'continued'
    }
    // The installer quits the app; until then the window shows the restart, even when its page goes away.
    const end = this.stopped() ? 'quit' : await restart
    this.restartEnd = undefined
    if (end === 'quit') return 'restarting'
    log(`desktop update: the launch goes on, because the installer of ${version} failed`)
    this.close()
    return 'continued'
  }

  /** Close the window, as the app quits; a {@link run} still waiting resolves, `restarting` once the installer started. */
  dispose(): void {
    this.disposed = true
    this.finish?.()
    this.restartEnd?.('quit')
    this.close()
  }

  /** Whether {@link dispose} ran; a method, so a read after an `await` sees a disposal during it. */
  private stopped(): boolean { return this.disposed }

  private view(step: WasdengineLaunchUpdateStep, version: string, percent?: number): WasdengineLaunchUpdateView {
    return launchUpdateView(this.options.locale(), this.options.productName, step, version, percent)
  }

  private draw(step: WasdengineLaunchUpdateStep, version: string, percent?: number): void {
    this.surface?.render(this.view(step, version, percent))
  }

  private close(): void {
    const surface = this.surface
    this.surface = undefined
    surface?.close()
  }
}

// main.ts's protocol.handle shell route serves this document and its renderer assets.
const LAUNCH_UPDATE_PAGE = 'dsh-app://shell/launch-update.html'

/**
 * Open the launch update window: a small sandboxed window without a preload, so its page has no channel to the main
 * process. The main process draws each view by dispatching a `launch-update` event that carries it, and the page's
 * Later button closes the window, which counts as closing it from its title bar. A page that fails to load closes the
 * window.
 * @param view - First view; the window appears once the page has drawn it.
 * @returns The window's surface.
 */
export function openLaunchUpdateWindow(view: WasdengineLaunchUpdateView): WasdengineLaunchUpdateSurface {
  const window = new BrowserWindow({
    width: 420, height: 176, useContentSize: true, center: true, show: false, title: view.title,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false, autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#232324' : '#ffffff',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      webviewTag: false, spellcheck: false },
  })
  if (process.platform !== 'darwin') window.setMenu(null)
  let current = view
  let loaded = false
  const draw = async (): Promise<void> => {
    if (!loaded || window.isDestroyed()) return
    try {
      await window.webContents.executeJavaScript(
        `document.dispatchEvent(new CustomEvent('launch-update', { detail: ${JSON.stringify(current)} }))`)
    } catch (error) {
      console.error('desktop update: the launch update window did not draw', error)
    }
  }
  const contents = window.webContents
  window.on('page-title-updated', (event) => { event.preventDefault() })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => { event.preventDefault() })
  contents.on('will-redirect', (event) => { event.preventDefault() })
  contents.on('will-attach-webview', (event) => { event.preventDefault() })
  const failed = (): void => { if (!window.isDestroyed()) window.destroy() }
  contents.on('render-process-gone', failed)
  contents.once('did-finish-load', () => {
    loaded = true
    void draw().then(() => { if (!window.isDestroyed()) window.show() })
  })
  void window.loadURL(LAUNCH_UPDATE_PAGE).catch(failed)
  return {
    render: (next) => {
      current = next
      if (!window.isDestroyed()) window.setTitle(next.title)
      void draw()
    },
    focus: () => {
      if (window.isDestroyed() || !loaded) return
      window.show()
      window.focus()
    },
    close: () => { if (!window.isDestroyed()) window.destroy() },
    onClosed: (listener) => {
      if (window.isDestroyed()) listener()
      else window.once('closed', listener)
    },
  }
}
