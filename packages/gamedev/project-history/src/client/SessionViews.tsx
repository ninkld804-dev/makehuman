/**
 * What a Session's conversation shows of its game's history: the History button among the header's utilities, a clock
 * with a dot for the backup state that opens the History tab, and the banner above the message box when the game needs
 * the user: it is open on another computer, it changed on two computers, another account backs it up, or the backup
 * storage is full. A dismissed banner stays away for that state of that game until the app restarts.
 */
import type { ReactNode } from 'react'
import { Button, IconClockOutlineRegular, IconCloseOutlineRegular, IconWarningOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ProjectStatusView, SyncState } from '../types.ts'
import { projectFolder, type StatusHooks } from './HistoryTab.tsx'
import type { NS } from './locales.ts'
import { syncDot, type Translate } from './model.ts'
import css from './SessionViews.module.css'

/** Registration-side face of the History button. */
export interface HistoryButtonInjected {
  readonly keyedHooks: StatusHooks
  /** Open the History tab of the Session on screen. */
  readonly openHistory: () => void
}

/** Props of {@link HistoryButton}. */
export type HistoryButtonProps =
  & Pick<PropsRuntime<'conversation.session.header.utilities'>, 'sessionId' | 'useSessions' | 'useWorkspaces'>
  & InjectFace<HistoryButtonInjected>
  & PropsLocale<typeof NS>

/**
 * Render the History button of a Session whose folder keeps versions.
 * @param props - the Session, the statuses, the tab opener, and copy.
 * @returns the button, or null for a folder without versions.
 */
export function HistoryButton({ sessionId, useSessions, useWorkspaces, useStatus, openHistory, t }: HistoryButtonProps): ReactNode {
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const workspacePath = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const directory = projectFolder(cwd, workspacePath)
  if (directory === undefined) return null
  return <StatusButton directory={directory} useStatus={useStatus} openHistory={openHistory} t={t} />
}

function StatusButton({ directory, useStatus, openHistory, t }: {
  readonly directory: string
  readonly useStatus: HistoryButtonProps['useStatus']
  readonly openHistory: () => void
  readonly t: Translate
}): ReactNode {
  const status = useStatus(directory, entry => entry?.status)
  if (status?.history !== 'on') return null
  const dot = syncDot(status.sync)
  const state = stateWord(status.sync.state, t)
  const label = dot === undefined || state === undefined ? t('button.label') : t('button.labelState', { state })
  return (
    <button type="button" className={css.button} aria-label={label} title={label} onClick={openHistory}>
      <IconClockOutlineRegular size={16} />
      {dot !== undefined && <StateDot state={dot} size={7} className={css.dot} />}
    </button>
  )
}

/**
 * A few words for a backup state, for the History button's label.
 * @param state - the state.
 * @param t - project history's copy.
 * @returns the words, or undefined for a state the button does not name.
 */
function stateWord(state: SyncState, t: Translate): string | undefined {
  switch (state) {
    case 'checking': return t('state.checking')
    case 'uploading': return t('state.uploading')
    case 'up-to-date': return t('state.upToDate')
    case 'newer': return t('state.newer')
    case 'diverged': return t('state.diverged')
    case 'held-elsewhere': return t('state.heldElsewhere')
    case 'other-account': return t('state.otherAccount')
    case 'deleted': return t('state.deleted')
    case 'error': return t('state.error')
    default: return undefined
  }
}

/** Registration-side face of the backup banner. */
export interface SyncBannerInjected {
  readonly keyedHooks: StatusHooks
  readonly hooks: {
    /** The keys of the banners the user dismissed, as {@link bannerOf} gives them; bound as `useDismissed`. */
    readonly dismissed: HostObservable<ReadonlySet<string>>
  }
  /** Open the History tab of the Session on screen. */
  readonly openHistory: () => void
  /**
   * Keep a banner away.
   * @param key - its key, as {@link bannerOf} gives it.
   */
  readonly dismiss: (key: string) => void
}

/** Props of {@link SyncBanner}. */
export type SyncBannerProps =
  & Pick<PropsRuntime<'conversation.input.dock'>, 'sessionId' | 'useSessions' | 'useWorkspaces'>
  & InjectFace<SyncBannerInjected>
  & PropsLocale<typeof NS>

/**
 * The banner a game's status calls for, or undefined when it calls for none.
 * @param status - the game's status.
 * @param t - project history's copy.
 * @returns the banner's key, which a dismissal keeps, and its text.
 */
export function bannerOf(status: ProjectStatusView, t: Translate): { readonly key: string; readonly text: string } | undefined {
  const { sync } = status
  const key = (state: string, detail = ''): string => `${status.directory}\n${state}\n${detail}`
  switch (sync.state) {
    case 'held-elsewhere':
      return sync.holder === undefined
        ? { key: key(sync.state), text: t('banner.heldElsewhereUnnamed') }
        : { key: key(sync.state, sync.holder.deviceName), text: t('banner.heldElsewhere', { device: sync.holder.deviceName }) }
    case 'diverged':
      return { key: key(sync.state, sync.latest?.id ?? ''), text: t('banner.diverged', { device: sync.latest?.deviceName ?? '' }) }
    case 'other-account':
      return { key: key(sync.state), text: t('banner.otherAccount') }
    case 'error':
      if (sync.error === 'storage-full') return { key: key(sync.state, sync.error), text: t('banner.storageFull') }
      return sync.error === 'no-space' ? { key: key(sync.state, sync.error), text: t('banner.noSpace') } : undefined
    default:
      return undefined
  }
}

/**
 * Render the backup banner of a Session's game.
 * @param props - the Session, the statuses and dismissals, the tab opener, and copy.
 * @returns the banner, or null when the game needs nothing of the user.
 */
export function SyncBanner({
  sessionId, useSessions, useWorkspaces, useStatus, useDismissed, openHistory, dismiss, t,
}: SyncBannerProps): ReactNode {
  const cwd = useSessions(state => state.byId[sessionId]?.cwd)
  const workspacePath = useWorkspaces(state => state.items.find(workspace => workspace.sessionIds.includes(sessionId))?.path)
  const directory = projectFolder(cwd, workspacePath)
  const dismissed = useDismissed(keys => keys)
  if (directory === undefined) return null
  return <Banner directory={directory} useStatus={useStatus} dismissed={dismissed} openHistory={openHistory} dismiss={dismiss} t={t} />
}

function Banner({ directory, useStatus, dismissed, openHistory, dismiss, t }: {
  readonly directory: string
  readonly useStatus: SyncBannerProps['useStatus']
  readonly dismissed: ReadonlySet<string>
  readonly openHistory: () => void
  readonly dismiss: (key: string) => void
  readonly t: Translate
}): ReactNode {
  const status = useStatus(directory, entry => entry?.status)
  const banner = status?.history === 'on' ? bannerOf(status, t) : undefined
  if (banner === undefined || dismissed.has(banner.key)) return null
  return (
    <div className={css.dock}>
      <div className={css.banner} role="status">
        <IconWarningOutlineRegular size={16} className={css.warning} />
        <span className={css.text}>{banner.text}</span>
        <Button variant="outline" size="sm" onClick={openHistory}>{t('banner.open')}</Button>
        <button type="button" className={css.close} aria-label={t('banner.dismiss')} title={t('banner.dismiss')} onClick={() => { dismiss(banner.key) }}>
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
    </div>
  )
}
