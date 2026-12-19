/**
 * Window half of the agent's Browser: it follows the agents' Browser commands, takes those it can carry out, and acts
 * on a Desktop Browser tab in the right Sidebar. A window takes a command for a Session while the Session is on screen,
 * or while it holds that Session's agent tab, which keeps working when the user turns to another Session. The agent tab
 * is the Browser tab `browser_open` opened; the window clicks and types only there. Without one, a read or a screenshot
 * looks at the Browser tab the user has open at that moment, which the window never acts in and keeps no hold on, and
 * `browser_open` opens a tab of the agent's own. A window claims each command it takes at once, through the command
 * stream it follows, and carries out one Session's commands in order. Every operation on the page has the command's
 * time limit, and a command whose tool call ended, by its timeout or its cancellation, stops before its next action on
 * the page, so the Session's next command runs. Values a page script returns come from the page, so the window checks
 * them before use, and the window types into no password or payment field. A screenshot of a tab that is not on
 * screen, such as one of a Session in the background, fails at once, and a capture that Electron dropped, as while the
 * GPU process restarts, is taken again once.
 */
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type {
  BrowserAddressFailure, BrowserCapture, BrowserInputEvent, SidebarBrowserAutomation, SidebarBrowserTab,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WasdBrowserImage, WasdBrowserLimits, WasdBrowserOutcome, WasdBrowserRequest, WasdBrowserRequests } from '../types.ts'
import {
  clickControl, focusedSecretField, locateControl, pageScript, prepareField, SECRET_FIELDS, snapshotPage, viewportSize,
  type ControlLocation, type FieldPreparation, type PageSnapshot,
} from './page.ts'

/** Kind of the right Sidebar's Browser tabs. */
export const BROWSER_KIND = 'browser'

/** Pause after an action before checking whether it started loading a page, in milliseconds. */
const ACTION_SETTLE_MS = 300

/** Pause after a page finished loading, for its scripts to fill it in, in milliseconds. */
const RENDER_SETTLE_MS = 500

/** Interval between checks of a loading page or a mounting tab, in milliseconds. */
const POLL_MS = 100

/** Pause before a dropped capture is taken again, for the GPU process to restart, in milliseconds. */
const CAPTURE_RETRY_MS = 1000

/** Longest wait for a tab the window opened to mount its page, in milliseconds. */
const TAB_MOUNT_MS = 5000

/** Most elements a page text visits. */
const MAX_ELEMENTS = 30_000

/** JPEG quality of screenshots. */
const SCREENSHOT_QUALITY = 0.85

/** One item of the followed command stream. */
export interface BrowserRequestDelivery {
  /** The waiting commands. */
  readonly value: WasdBrowserRequests
  /** Mark the item as applied. */
  accept(): void
}

/** The logical stream of waiting commands, which reopens itself across carrier losses. */
export interface BrowserRequestStream extends AsyncIterable<BrowserRequestDelivery> {
  /** Stop the stream for good. @returns once nothing can still deliver. */
  dispose(): Promise<void>
}

/** A tab of the right Sidebar. */
export interface SidebarTabRecord {
  /** Tab id. */
  readonly id: TabId
  /** Tab kind. */
  readonly kind: string
}

/** The right Sidebar operations the window half uses. */
export interface BrowserSidebar {
  /** The Session on screen. */
  readonly mounted: { getSnapshot(): SessionId | undefined; subscribe(listener: () => void): () => void }
  /** Open a new tab of a kind in a Session whose layout the window adopted. */
  openTabIn(sessionId: SessionId, kind: string): void
  /** @returns the open tabs of a Session whose layout the window adopted. */
  tabsIn(sessionId: SessionId): readonly SidebarTabRecord[]
  /** @returns the active tab of the Session on screen. */
  active(): SidebarTabRecord | undefined
  /** Focus a tab of the Session on screen. */
  focus(tabId: TabId): void
  /** Expand the docked column of a Session whose layout the window adopted, leaving the input focus where it is. */
  expandIn(sessionId: SessionId): void
}

/** What the window half needs. */
export interface BrowserDriverServices {
  /** Open the logical stream of waiting commands. */
  readonly follow: () => BrowserRequestStream
  /**
   * Take a command through the command stream this window follows.
   * @returns whether this window took the command.
   */
  readonly claim: (id: string, follower: string) => Promise<boolean>
  /** End a command this window took. */
  readonly settle: (id: string, outcome: WasdBrowserOutcome) => Promise<void>
  /** The right Sidebar. */
  readonly sidebar: BrowserSidebar
  /** The Desktop Browser tabs. */
  readonly automation: SidebarBrowserAutomation
  /** Report a failure that no tool call receives. */
  readonly warn: (message: string, error: unknown) => void
}

/** A command that cannot be carried out, with the message the agent reads. */
class BrowserCommandError extends Error {
  override name = 'BrowserCommandError'
}

/** A Browser tab and its face. */
interface AgentTab {
  readonly id: TabId
  readonly face: SidebarBrowserTab
}

/** One command as the window carries it out: its limits, and its cancellation when its tool call ends. */
interface Run {
  readonly limits: WasdBrowserLimits
  readonly signal: AbortSignal
}

/**
 * The reason a cancelled command stops with.
 * @param signal - the command's cancellation.
 * @returns the signal's reason when it is an error, else an error that carries it as its cause.
 */
function cancellation(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('The Browser command was cancelled.', { cause: signal.reason })
}

/**
 * Whether a command was cancelled. A call rather than a property read, because an await may change the answer.
 * @param signal - the command's cancellation.
 * @returns whether it fired.
 */
function cancelled(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Wait, unless the command is cancelled first.
 * @param ms - the wait in milliseconds.
 * @param signal - the command's cancellation.
 * @returns after the wait.
 * @throws the cancellation's reason once the command is cancelled.
 */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer)
      reject(cancellation(signal))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

/** A duration for the agent to read, such as `10 seconds`. */
function seconds(ms: number): string {
  const value = Math.round(ms / 100) / 10
  return `${String(value)} ${value === 1 ? 'second' : 'seconds'}`
}

/**
 * Carry out one operation on the page for a command. A cancelled command starts none, and the window stops waiting
 * for one that the command's cancellation interrupts or that does not answer within the command's operation limit,
 * such as a script on a page whose main thread is blocked.
 * @param run - the command.
 * @param late - the failure message when the operation does not answer in time, read when the limit passes.
 * @param operation - starts the operation.
 * @returns the operation's result.
 * @throws {BrowserCommandError} when the page does not answer in time; the cancellation's reason once cancelled.
 */
function operate<T>(run: Run, late: () => string, operation: () => Promise<T>): Promise<T> {
  run.signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const finish = (): void => {
      clearTimeout(timer)
      run.signal.removeEventListener('abort', stop)
    }
    const stop = (): void => {
      finish()
      reject(cancellation(run.signal))
    }
    const timer = setTimeout(() => {
      finish()
      reject(new BrowserCommandError(late()))
    }, run.limits.operationTimeoutMs)
    run.signal.addEventListener('abort', stop, { once: true })
    let started: Promise<T>
    try {
      started = operation()
    } catch (error) {
      finish()
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    started.then((value) => {
      finish()
      resolve(value)
    }, (error: unknown) => {
      finish()
      reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

/**
 * The failure message of a page operation that does not answer in time.
 * @param run - the command.
 * @param action - what the Browser did, completing "while the Browser ...".
 * @returns the message's builder for {@link operate}.
 */
function pageLate(run: Run, action: string): () => string {
  return () => `The page did not answer within ${seconds(run.limits.operationTimeoutMs)} while the Browser ${action}; `
    + 'it may be busy or frozen. Call browser_read to try again, or browser_open to load a page.'
}

/**
 * The failure message of a capture that does not answer in time, which says whether the WASD Engine window was
 * minimized or covered then, as `document.visibilityState` reports it.
 * @param run - the command.
 * @returns the message's builder for {@link operate}.
 */
function captureLate(run: Run): () => string {
  return () => `The Browser got no picture of the page within ${seconds(run.limits.operationTimeoutMs)}`
    + (document.visibilityState === 'hidden' ? ', while the WASD Engine window was minimized or covered by other windows. ' : '. ')
    + 'Take the screenshot again later, or read the page with browser_read.'
}

/**
 * Whether a rejection of the automation face is its error class of a name, matched by `name` because the classes come
 * from another client bundle.
 * @param error - the rejection.
 * @param name - the class's `name`.
 * @returns whether it matches.
 */
function named(error: unknown, name: 'BrowserPageHiddenError' | 'BrowserCaptureFailedError'): boolean {
  return error instanceof Error && error.name === name
}

const ADDRESS_FAILURES: Record<BrowserAddressFailure, string> = {
  'empty': 'The address is empty.',
  'invalid': 'The address is not a valid URL.',
  'protocol': 'The Browser opens only http and https addresses.',
  'credentials': 'The Browser does not open addresses that hold a user name or password.',
  'application-origin': 'The Browser does not open WASD Engine\'s own pages.',
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

function pageSnapshotOf(value: unknown): PageSnapshot {
  const fields = record(value)
  if (fields === undefined || typeof fields.title !== 'string' || typeof fields.url !== 'string'
    || typeof fields.text !== 'string' || typeof fields.truncated !== 'boolean') {
    throw new BrowserCommandError('The page did not let the Browser read it.')
  }
  return { title: fields.title, url: fields.url, text: fields.text, truncated: fields.truncated }
}

function locationOf(value: unknown): ControlLocation {
  const fields = record(value)
  if (fields?.found === false && (fields.reason === 'missing' || fields.reason === 'hidden')) return { found: false, reason: fields.reason }
  if (fields?.found !== true || typeof fields.x !== 'number' || typeof fields.y !== 'number' || !Number.isFinite(fields.x)
    || !Number.isFinite(fields.y) || typeof fields.select !== 'boolean') {
    throw new BrowserCommandError('The page did not let the Browser find the element.')
  }
  return { found: true, x: fields.x, y: fields.y, select: fields.select,
    ...typeof fields.covered === 'string' ? { covered: fields.covered.slice(0, 100) } : {} }
}

function preparationOf(value: unknown): FieldPreparation {
  const fields = record(value)
  if (fields?.ready === false && (fields.reason === 'missing' || fields.reason === 'not-a-field' || fields.reason === 'no-such-option'
    || fields.reason === 'secret')) {
    return { ready: false, reason: fields.reason }
  }
  if (fields?.ready === true && fields.mode === 'insert') return { ready: true, mode: 'insert' }
  if (fields?.ready === true && fields.mode === 'chosen' && typeof fields.choice === 'string') {
    return { ready: true, mode: 'chosen', choice: fields.choice.slice(0, 100) }
  }
  throw new BrowserCommandError('The page did not let the Browser use the field.')
}

function viewportOf(value: unknown): { readonly width: number; readonly height: number } {
  const fields = record(value)
  if (typeof fields?.width !== 'number' || typeof fields.height !== 'number' || !(fields.width > 0) || !(fields.height > 0)) {
    throw new BrowserCommandError('The page did not report its size.')
  }
  return { width: fields.width, height: fields.height }
}

function missingElement(element: number): BrowserCommandError {
  return new BrowserCommandError(`Element ${String(element)} is not on the page now; call browser_read for the current numbers.`)
}

function secretField(element: number): BrowserCommandError {
  return new BrowserCommandError(`Element ${String(element)} is a password or payment field, which the Browser never fills in; `
    + 'ask the user to fill it in.')
}

/** What a click or typing fails with when the agent has no Browser tab of its own. */
const NOT_OWN_TAB = 'The Browser clicks and types only in a tab you opened, and you have none now; it never acts in a tab '
  + 'the user opened. Open the page with browser_open, which loads it in a tab of your own, signed in to the same sites '
  + 'as the user\'s tabs, then click or type there.'

/** What a command that ended in the window stops with; its tool call already ended, so nobody reads the message. */
const ENDED = 'The tool call of this Browser command ended.'

/** What a screenshot fails with while its tab is not on screen. */
const TAB_HIDDEN = 'The Browser tab is not on screen now, because the user is looking at another conversation or another '
  + 'part of WASD Engine, and the Browser takes screenshots only of a page on screen. Read the page with browser_read, '
  + 'and take the screenshot later or ask the user to show this conversation.'

/** What a screenshot fails with when Electron dropped both of its captures. */
const CAPTURE_DROPPED = 'The Browser could not draw the page for the screenshot, as happens while WASD Engine\'s graphics '
  + 'restart. Take the screenshot again in a moment, or read the page with browser_read.'

/** The note of a screenshot taken again after Electron dropped its first capture. */
const CAPTURE_RETRIED = 'The first capture of this screenshot was dropped, as happens when WASD Engine\'s graphics restart. '
  + 'A restart loses what WebGL canvases drew, so a canvas that shows blank or black here may need the page loaded again '
  + 'with browser_open; if it stays blank after that, WebGL may be off until the user restarts WASD Engine.'

/**
 * Encode a PNG `data:` URL as a JPEG, which keeps screenshots of photos and art small.
 * @param dataUrl - the PNG.
 * @returns the JPEG's base64 data, or undefined where the window cannot encode one.
 */
async function jpegOf(dataUrl: string): Promise<string | undefined> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return undefined
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')
    if (context === null) return undefined
    context.drawImage(bitmap, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: SCREENSHOT_QUALITY })
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result)
        else reject(new Error('The screenshot could not be encoded.'))
      }
      reader.onerror = () => { reject(reader.error ?? new Error('The screenshot could not be encoded.')) }
      reader.readAsDataURL(blob)
    })
    return encoded.slice(encoded.indexOf(',') + 1)
  } finally {
    bitmap.close()
  }
}

/**
 * Follow the agents' Browser commands and carry out those this window can.
 * @param services - the Remote calls, the right Sidebar, and the Desktop Browser tabs.
 * @returns the disposer that stops following; commands already taken still settle.
 */
export function followBrowserRequests(services: BrowserDriverServices): () => void {
  const { sidebar, automation } = services
  const key = `__wasdBrowserControls${Math.random().toString(36).slice(2)}`
  const taken = new Set<string>()
  // The Browser tab `browser_open` opened for each Session's agent.
  const agentTabs = new Map<SessionId, TabId>()
  const queues = new Map<SessionId, Promise<void>>()
  // The cancellation of each command this window took, until the command ends here.
  const commands = new Map<string, AbortController>()
  let waiting: readonly WasdBrowserRequest[] = []
  // The id of the command stream that delivered `waiting`, through which this window takes commands.
  let follower: string | undefined
  const lifetime = new AbortController()

  const onScreen = (sessionId: SessionId): boolean => sidebar.mounted.getSnapshot() === sessionId
  /** The Session's agent tab while its body is mounted. */
  const agentTab = (sessionId: SessionId): AgentTab | undefined => {
    const id = agentTabs.get(sessionId)
    const face = id === undefined ? undefined : automation.tab(sessionId, id)
    return id === undefined || face === undefined ? undefined : { id, face }
  }
  const canServe = (request: WasdBrowserRequest): boolean => agentTab(request.sessionId) !== undefined || onScreen(request.sessionId)

  /** Show a tab of the Session on screen, expanding the column; the user's typing, as in the composer, keeps its focus. */
  const reveal = (sessionId: SessionId, tabId: TabId, run: Run): void => {
    run.signal.throwIfAborted()
    if (!onScreen(sessionId)) return
    sidebar.focus(tabId)
    sidebar.expandIn(sessionId)
  }

  const mounted = async (sessionId: SessionId, tabId: TabId, run: Run): Promise<SidebarBrowserTab> => {
    const deadline = Date.now() + TAB_MOUNT_MS
    for (;;) {
      const face = automation.tab(sessionId, tabId)
      if (face !== undefined) return face
      if (Date.now() >= deadline) {
        throw new BrowserCommandError('The Browser tab did not open in the right panel; ask the user to show this conversation in WASD Engine.')
      }
      await pause(POLL_MS, run.signal)
    }
  }

  /** A new agent tab in the Session on screen. */
  const openTab = async (sessionId: SessionId, run: Run): Promise<AgentTab> => {
    run.signal.throwIfAborted()
    if (!onScreen(sessionId)) {
      throw new BrowserCommandError('This conversation is not on screen in WASD Engine, so the Browser cannot open. Ask the user to show it, or use web_search and web_fetch.')
    }
    const before = new Set(sidebar.tabsIn(sessionId).filter(tab => tab.kind === BROWSER_KIND).map(tab => tab.id))
    sidebar.openTabIn(sessionId, BROWSER_KIND)
    const opened = sidebar.tabsIn(sessionId).find(tab => tab.kind === BROWSER_KIND && !before.has(tab.id))
    if (opened === undefined) throw new BrowserCommandError('The Browser tab did not open in the right panel.')
    agentTabs.set(sessionId, opened.id)
    return { id: opened.id, face: await mounted(sessionId, opened.id, run) }
  }

  /**
   * The Browser tab the user has open in the Session on screen at this moment: the active one, else the newest. The
   * window only reads it, and asks again at each read.
   */
  const userTab = (sessionId: SessionId): AgentTab | undefined => {
    if (!onScreen(sessionId)) return undefined
    const active = sidebar.active()
    const id = active?.kind === BROWSER_KIND ? active.id : sidebar.tabsIn(sessionId).filter(tab => tab.kind === BROWSER_KIND).at(-1)?.id
    const face = id === undefined ? undefined : automation.tab(sessionId, id)
    return id === undefined || face === undefined ? undefined : { id, face }
  }

  /** The tab a read or a screenshot looks at: the agent tab, else the Browser tab the user has open. */
  const readTab = (sessionId: SessionId): AgentTab => {
    const tab = agentTab(sessionId) ?? userTab(sessionId)
    if (tab === undefined) throw new BrowserCommandError('No page is open in the Browser; call browser_open first.')
    return tab
  }

  /** The tab a click or typing acts on: only the agent tab. */
  const actTab = (sessionId: SessionId): AgentTab => {
    const tab = agentTab(sessionId)
    if (tab === undefined) throw new BrowserCommandError(NOT_OWN_TAB)
    return tab
  }

  /** Wait until an action's page load, if it started one, ended, and the page's scripts had a moment. */
  const settlePage = async (tab: SidebarBrowserTab, run: Run): Promise<void> => {
    await pause(ACTION_SETTLE_MS, run.signal)
    const deadline = Date.now() + run.limits.loadTimeoutMs
    while ((tab.state().loading || !tab.page.ready()) && Date.now() < deadline) await pause(POLL_MS, run.signal)
    if (!tab.state().loading) await pause(RENDER_SETTLE_MS, run.signal)
  }

  /** Run a page script for a command. */
  const evaluate = (tab: SidebarBrowserTab, run: Run, code: string): Promise<unknown> =>
    operate(run, pageLate(run, 'ran a script in the page'), () => tab.page.evaluate(code))

  /** Send one trusted input event for a command. */
  const input = (tab: SidebarBrowserTab, run: Run, event: BrowserInputEvent): Promise<void> =>
    operate(run, pageLate(run, 'sent input to the page'), () => tab.page.sendInput(event))

  const pageOutcome = async (tab: SidebarBrowserTab, run: Run, note?: string): Promise<WasdBrowserOutcome> => {
    const { limits } = run
    const state = tab.state()
    const error = state.error === undefined ? undefined
      : state.error.description === undefined ? 'the page failed to load' : `${state.error.description} (${String(state.error.code)})`
    const snapshot = tab.page.ready()
      ? pageSnapshotOf(await evaluate(tab, run, pageScript(snapshotPage,
        { key, maxChars: limits.maxChars, maxElements: MAX_ELEMENTS, layout: true, secret: SECRET_FIELDS })))
      : { title: state.target?.title ?? '', url: state.target?.url ?? '', text: '', truncated: false }
    const text = snapshot.text.slice(0, limits.maxChars)
    return {
      ok: true,
      page: {
        url: snapshot.url.slice(0, 16 * 1024), title: snapshot.title.slice(0, 1000), text,
        truncated: snapshot.truncated || text.length < snapshot.text.length, loading: state.loading,
        ...error === undefined ? {} : { error },
      },
      ...note === undefined ? {} : { note },
    }
  }

  const locate = async (tab: SidebarBrowserTab, run: Run, element: number): Promise<Extract<ControlLocation, { found: true }>> => {
    const location = locationOf(await evaluate(tab, run, pageScript(locateControl, { key, element })))
    if (location.found) return location
    if (location.reason === 'missing') throw missingElement(element)
    throw new BrowserCommandError(`Element ${String(element)} is not visible on the page.`)
  }

  const click = async (tab: SidebarBrowserTab, run: Run, x: number, y: number): Promise<void> => {
    await input(tab, run, { type: 'mouseMove', x, y })
    await input(tab, run, { type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    await input(tab, run, { type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  }

  /** Capture the tab's page, refusing a tab that is not on screen. */
  const capture = async (tab: SidebarBrowserTab, run: Run): Promise<BrowserCapture> => {
    try {
      return await operate(run, captureLate(run), () => tab.page.capture(run.limits.screenshotWidth))
    } catch (error) {
      if (named(error, 'BrowserPageHiddenError')) throw new BrowserCommandError(TAB_HIDDEN)
      throw error
    }
  }

  /**
   * Take a screenshot of the tab's page. A capture that Electron dropped, as while the GPU process restarts, is taken
   * again once after a pause, and the screenshot then carries a note about the WebGL canvases that restart cleared.
   */
  const screenshot = async (tab: SidebarBrowserTab, run: Run): Promise<{ readonly image: WasdBrowserImage; readonly note?: string }> => {
    let picture: BrowserCapture
    let note: string | undefined
    try {
      picture = await capture(tab, run)
    } catch (error) {
      if (!named(error, 'BrowserCaptureFailedError')) throw error
      await pause(CAPTURE_RETRY_MS, run.signal)
      try {
        picture = await capture(tab, run)
      } catch (retried) {
        throw named(retried, 'BrowserCaptureFailedError') ? new BrowserCommandError(CAPTURE_DROPPED) : retried
      }
      note = CAPTURE_RETRIED
    }
    const viewport = viewportOf(await evaluate(tab, run, pageScript(viewportSize)))
    let jpeg: string | undefined
    try {
      jpeg = await jpegOf(picture.dataUrl)
    } catch (error) {
      services.warn('wasd-plugins: a Browser screenshot stays a PNG, because encoding it as a JPEG failed', error)
    }
    const image: WasdBrowserImage = {
      data: jpeg ?? picture.dataUrl.slice(picture.dataUrl.indexOf(',') + 1),
      mediaType: jpeg === undefined ? 'image/png' : 'image/jpeg',
      width: picture.width,
      height: picture.height,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    }
    return note === undefined ? { image } : { image, note }
  }

  const carryOut = async ({ sessionId, command, limits }: WasdBrowserRequest, signal: AbortSignal): Promise<WasdBrowserOutcome> => {
    const run: Run = { limits, signal }
    switch (command.kind) {
      case 'open': {
        // A tab the user opened stays theirs: the agent loads pages only into a tab of its own.
        const tab = agentTab(sessionId) ?? await openTab(sessionId, run)
        signal.throwIfAborted()
        const refused = tab.face.load(command.url)
        if (refused !== undefined) throw new BrowserCommandError(ADDRESS_FAILURES[refused])
        reveal(sessionId, tab.id, run)
        await settlePage(tab.face, run)
        return await pageOutcome(tab.face, run)
      }
      case 'read': {
        const tab = readTab(sessionId)
        if (tab.face.state().loading || !tab.face.page.ready()) await settlePage(tab.face, run)
        return await pageOutcome(tab.face, run)
      }
      case 'click': {
        const tab = actTab(sessionId)
        let note: string | undefined
        if (command.element !== undefined) {
          const location = await locate(tab.face, run, command.element)
          if (location.covered === undefined && !location.select) await click(tab.face, run, location.x, location.y)
          else {
            const clicked = await evaluate(tab.face, run, pageScript(clickControl, { key, element: command.element }))
            if (clicked !== true) throw missingElement(command.element)
            if (location.covered !== undefined) {
              note = `Element ${String(command.element)} was clicked by script, because ${location.covered} covers it; check whether that matters.`
            }
          }
        } else if (command.x !== undefined && command.y !== undefined) await click(tab.face, run, command.x, command.y)
        else throw new BrowserCommandError('Give element, or both x and y.')
        await settlePage(tab.face, run)
        return await pageOutcome(tab.face, run, note)
      }
      case 'type': {
        const tab = actTab(sessionId)
        const location = await locate(tab.face, run, command.element)
        if (location.covered === undefined && !location.select) await click(tab.face, run, location.x, location.y)
        const script = pageScript(prepareField, { key, element: command.element, text: command.text, secret: SECRET_FIELDS })
        const field = preparationOf(await evaluate(tab.face, run, script))
        if (!field.ready) {
          if (field.reason === 'missing') throw missingElement(command.element)
          if (field.reason === 'secret') throw secretField(command.element)
          throw new BrowserCommandError(field.reason === 'no-such-option'
            ? `Element ${String(command.element)} has no option "${command.text}".`
            : `Element ${String(command.element)} is not a field you can type into.`)
        }
        if (field.mode === 'insert') {
          // The text goes where the page's focus is, which a page script may move after the field was prepared.
          if (await evaluate(tab.face, run, pageScript(focusedSecretField, { secret: SECRET_FIELDS })) !== false) {
            throw new BrowserCommandError('The page moved the focus to a password or payment field, so the Browser typed nothing; '
              + 'call browser_read and try again, or ask the user to fill in the field.')
          }
          await operate(run, pageLate(run, 'typed into the page'), () => tab.face.page.insertText(command.text))
        }
        if (command.submit) {
          await input(tab.face, run, { type: 'keyDown', keyCode: 'Enter' })
          await input(tab.face, run, { type: 'char', keyCode: '\r' })
          await input(tab.face, run, { type: 'keyUp', keyCode: 'Enter' })
        }
        await settlePage(tab.face, run)
        return await pageOutcome(tab.face, run, field.mode === 'chosen' ? `Chose "${field.choice}".` : undefined)
      }
      case 'screenshot': {
        const tab = readTab(sessionId)
        reveal(sessionId, tab.id, run)
        if (command.element !== undefined) await locate(tab.face, run, command.element)
        if (tab.face.state().loading || !tab.face.page.ready()) await settlePage(tab.face, run)
        else await pause(ACTION_SETTLE_MS, signal)
        const { image, note } = await screenshot(tab.face, run)
        const state = tab.face.state()
        return {
          ok: true,
          page: { url: state.target?.url ?? '', title: state.target?.title ?? '', text: '', truncated: false, loading: state.loading },
          image,
          ...note === undefined ? {} : { note },
        }
      }
      default: {
        const unknown: never = command
        throw new BrowserCommandError(`The Browser does not know the command ${JSON.stringify(unknown)}.`)
      }
    }
  }

  /** Carry out a command once the Session's earlier commands ended here, unless its tool call ended meanwhile. */
  const serve = async (request: WasdBrowserRequest, claimed: Promise<boolean>, signal: AbortSignal): Promise<void> => {
    if (!await claimed || cancelled(signal)) return
    let result: WasdBrowserOutcome
    try {
      result = await carryOut(request, signal)
    } catch (error) {
      result = { ok: false, message: error instanceof BrowserCommandError ? error.message : `The Browser failed: ${messageOf(error)}` }
    }
    // The call that waited for this command ended; nothing reads an outcome now.
    if (cancelled(signal)) return
    await services.settle(request.id, result)
  }

  const consider = (): void => {
    if (follower === undefined) return
    for (const request of waiting) {
      if (taken.has(request.id) || !canServe(request)) continue
      taken.add(request.id)
      // Claimed at once, so a command that waits behind the Session's earlier ones is not taken for unclaimed. After a
      // refused claim, such as one through a stream that ended meanwhile, a later list offers the command again; one
      // that a reopened stream delivered before the refusal came back is considered at once.
      const through = follower
      const claimed = services.claim(request.id, through).catch((error: unknown) => {
        services.warn('wasd-plugins: a window could not take a Browser command', error)
        return false
      }).then((took) => {
        if (!took) {
          taken.delete(request.id)
          if (follower !== through) consider()
        }
        return took
      })
      const controller = new AbortController()
      commands.set(request.id, controller)
      const next = (queues.get(request.sessionId) ?? Promise.resolve())
        .then(() => serve(request, claimed, controller.signal))
        .catch((error: unknown) => {
          services.warn('wasd-plugins: a Browser command failed in the window', error)
        })
        // A refused claim's attempt ends after the window may have taken the command again under a new controller,
        // which stays registered, so the end of its tool call still stops it.
        .finally(() => { if (commands.get(request.id) === controller) commands.delete(request.id) })
      queues.set(request.sessionId, next)
      void next.then(() => { if (queues.get(request.sessionId) === next) queues.delete(request.sessionId) })
    }
  }

  /** Stop the commands this window took whose tool calls ended: they are in neither list the Host follows. */
  const stopEnded = (requests: WasdBrowserRequests): void => {
    const live = new Set([...requests.requests.map(request => request.id), ...requests.claimed])
    for (const [id, controller] of commands) if (!live.has(id)) controller.abort(new BrowserCommandError(ENDED))
  }

  const stream = services.follow()
  const unsubscribe = sidebar.mounted.subscribe(consider)
  void (async () => {
    for await (const delivery of stream) {
      if (lifetime.signal.aborted) return
      delivery.accept()
      waiting = delivery.value.requests
      follower = delivery.value.follower
      const current = new Set(waiting.map(request => request.id))
      for (const id of [...taken]) if (!current.has(id)) taken.delete(id)
      stopEnded(delivery.value)
      consider()
    }
  })().catch((error: unknown) => {
    if (!lifetime.signal.aborted) services.warn('wasd-plugins: the Browser command stream stopped', error)
  })
  return () => {
    lifetime.abort()
    unsubscribe()
    void stream.dispose()
  }
}
