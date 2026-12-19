/**
 * What the parts of the right Sidebar's Launch page tab share: the face its registration gives it, the folder whose
 * launch page a Session's tab shows, the read of that page ({@link useLaunchPage}), and the site's way of writing dates
 * and sizes. The tab reads the page while it shows, again after each launch page change on this computer, such as a
 * release that began or ended, and after Reload.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WasdLaunchPageView, WasdVisibility, WasdVisibilityChange } from '../types.ts'
import type { ReleaseTarget } from './ExportShareButton.tsx'
import type { NS } from './locales.ts'

/** Kind of the Launch page tab, which shows the game's page as the site shows it, with its controls under it. */
export const LAUNCH_TAB_KIND = 'launch-page'

/** A read of a launch page: the page, or why it could not be read. */
export type LaunchPageRead = { readonly view: WasdLaunchPageView } | { readonly error: string }

/** Registration-side face of the Launch page tab of one Session. */
export interface LaunchTabInjected {
  /** The Session whose project the tab shows. */
  readonly sessionId: SessionId
  readonly hooks: {
    /** Grows with each launch page change on this computer and each Reload; the Launch page tabs read their page again then. */
    readonly revision: ObservableSnapshot<number>
  }
  /**
   * Read the launch page of the game project in a folder.
   * @param folder - the Session's folder.
   * @returns the page, or why it could not be read.
   */
  readonly readPage: (folder: string) => Promise<LaunchPageRead>
  /**
   * Change who can find the game of the project in a folder.
   * @param folder - the Session's folder.
   * @param visibility - `public` lists the game on Explore; `private` keeps it to its link.
   * @returns the page as it is then, or why nothing changed.
   */
  readonly setVisibility: (folder: string, visibility: WasdVisibility) => Promise<WasdVisibilityChange>
  /**
   * Ask the Session's agent to release the game.
   * @param sessionId - the Session.
   * @param visibility - who can find the game from that release on.
   * @param target - the project's game, or a new game.
   * @returns undefined once the prompt is queued, else why it was not.
   */
  readonly publish: (sessionId: SessionId, visibility: WasdVisibility, target: ReleaseTarget) => Promise<string | undefined>
  /**
   * Open the game's page beside the Session, or in the system browser where the window has no Browser tab.
   * @param sessionId - the Session.
   * @param url - the page.
   */
  readonly openPage: (sessionId: SessionId, url: string) => void
  /**
   * Put text on the clipboard.
   * @param text - the text.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
  /** Read every launch page that this window's Launch page tabs show again. */
  readonly refresh: () => void
}

/** Props of the Launch page tab's body and its parts. */
export type LaunchTabProps =
  & Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useTabInfo' | 'useSessions' | 'useWorkspaces'>
  & InjectFace<LaunchTabInjected>
  & PropsLocale<typeof NS>

/** Copy of the Launch page tab. */
export type Translate = LaunchTabProps['t']

/** A launch page as the tab holds it: loading, read, or failed; a read page stays while the tab reads it again. */
export type LoadedPage =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly view: WasdLaunchPageView }
  | { readonly state: 'failed'; readonly message: string }

/**
 * The folder whose launch page a Session shows: its working folder, or else its Workspace's folder.
 * @param cwd - the Session's working folder, if known.
 * @param workspacePath - its Workspace's folder, if any.
 * @returns the folder, or undefined when the Session names none.
 */
export function launchFolder(cwd: string | undefined, workspacePath: string | undefined): string | undefined {
  return cwd ?? workspacePath
}

/**
 * The folder whose launch page a Session's Launch page tab shows.
 * @param props - the tab's seats and the Session.
 * @returns the folder, or undefined when the Session names none.
 */
export function useLaunchFolder(props: Pick<LaunchTabProps, 'sessionId' | 'useSessions' | 'useWorkspaces'>): string | undefined {
  const { sessionId, useSessions, useWorkspaces } = props
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const workspacePath = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  return launchFolder(cwd, workspacePath)
}

/** A launch page as the tab reads it, with the read's controls. */
export interface LaunchPageState {
  /** The page as last read. */
  readonly loaded: LoadedPage
  /** Whether a read is under way. */
  readonly reading: boolean
  /** Read the page again. */
  readonly read: () => void
  /** Show a page that an operation returned, in place of any read under way. */
  readonly show: (view: WasdLaunchPageView) => void
}

/**
 * Read one folder's launch page while the tab shows, and again whenever the revision grows; a later read wins.
 * @param props - the folder, the read, and the revision.
 * @returns the page and the read's controls.
 */
export function useLaunchPage(props: Pick<LaunchTabProps, 'readPage' | 'useRevision'> & { readonly folder: string }): LaunchPageState {
  const { folder, readPage, useRevision } = props
  const revision = useRevision(value => value)
  const [loaded, setLoaded] = useState<LoadedPage>({ state: 'loading' })
  const [reading, setReading] = useState(false)
  const latest = useRef(0)
  const read = useCallback(() => {
    const seq = ++latest.current
    setReading(true)
    void readPage(folder).then((answer) => {
      if (seq !== latest.current) return
      setReading(false)
      setLoaded('view' in answer ? { state: 'ready', view: answer.view } : { state: 'failed', message: answer.error })
    })
  }, [folder, readPage])
  // Each change on this computer, and each Reload, may have changed the page.
  useEffect(() => { read() }, [read, revision])
  useEffect(() => () => { latest.current += 1 }, [])
  const show = useCallback((view: WasdLaunchPageView) => {
    latest.current += 1
    setReading(false)
    setLoaded({ state: 'ready', view })
  }, [])
  return { loaded, reading, read, show }
}

/**
 * The date of an instant the site wrote, as the user's language writes it.
 * @param at - an ISO 8601 instant.
 * @param t - copy, whose `launch.locale` is the language.
 * @returns the date, or undefined for text that names no instant.
 */
export function dateText(at: string, t: Translate): string | undefined {
  const time = Date.parse(at)
  if (Number.isNaN(time)) return undefined
  return new Intl.DateTimeFormat(t('launch.locale'), { dateStyle: 'medium' }).format(time)
}

/**
 * A build's size as the site writes it: `740 KB`, `42.3 MB`, `310 MB`, `1.1 GB`; the figure as it is rounded picks the
 * unit and the decimals, so none reads `1024 KB`, `100.0 MB`, or `1000 MB`.
 * @param bytes - the size.
 * @param t - copy, whose `launch.locale` writes the figure.
 * @returns the size.
 */
export function sizeText(bytes: number, t: Translate): string {
  const number = (value: number, digits: number): string => new Intl.NumberFormat(t('launch.locale'), {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(value)
  const kilobytes = bytes / 1024
  const megabytes = kilobytes / 1024
  if (Math.round(kilobytes) < 1024) return t('launch.sizeKb', { size: number(Math.max(1, Math.round(kilobytes)), 0) })
  if (Math.round(megabytes) >= 1000) return t('launch.sizeGb', { size: number(megabytes / 1024, 1) })
  return t('launch.sizeMb', { size: number(megabytes, Math.round(megabytes * 10) / 10 < 100 ? 1 : 0) })
}
