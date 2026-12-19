/**
 * The launch page's controls, which the Launch page tab keeps in a bar under the page, at most two inches tall. Before
 * the project's first release, and after WASD Engine took its game down, the bar offers the two ways to publish the game,
 * on the Explore page or with a private link, each a button that asks the Session's agent for a release. Once the game is
 * live, it moves the game between Explore and a private link after the user confirms in the bar what that does to the
 * link, lists where the latest version's builds stand, and asks the agent for a new version. While a release runs, the
 * bar says so in place of its buttons' outcome.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  Button, IconGlobeOutlineRegular, IconLinkOutlineRegular, IconLoadingOutlineRegular, IconSendOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  WasdDesktopPlatform, WasdDownloadStatus, WasdLaunchGame, WasdLaunchPageView, WasdLaunchSource, WasdVisibility, WasdVisibilityRefusal,
} from '../types.ts'
import type { ReleaseTarget } from './ExportShareButton.tsx'
import type { LaunchTabProps, Translate } from './launch-view.ts'
import type { WasdPluginsUiKey } from './locales.ts'
import { PlatformLogo } from './PlatformLogo.tsx'
import css from './LaunchControls.module.css'

/** A launch page the controls act on: one that can be published, or a live game. */
export type ControlledPage = Extract<WasdLaunchPageView, { readonly state: 'unpublished' | 'taken-down' | 'published' }>

/** Props of the controls and their parts. */
type ControlsProps = LaunchTabProps & {
  /** The folder whose game the controls change. */
  readonly folder: string
  /** The page. */
  readonly view: ControlledPage
  /** Show a page that a change returned, in place of the page as last read. */
  readonly show: (view: WasdLaunchPageView) => void
}

/** The desktop platforms whose builds the latest version lists, in the order a release builds them. */
const PLATFORMS: readonly WasdDesktopPlatform[] = ['windows', 'macos']

const PLATFORM_NAMES: Readonly<Record<WasdDesktopPlatform, WasdPluginsUiKey>> = { windows: 'desktop.windows', macos: 'desktop.macos' }

const DOWNLOAD_STATES: Readonly<Record<WasdDownloadStatus, WasdPluginsUiKey>> = {
  clean: 'launch.downloadClean',
  pending: 'launch.downloadPending',
  flagged: 'launch.downloadFlagged',
  failed: 'launch.downloadFailed',
}

const REFUSALS: Readonly<Record<Exclude<WasdVisibilityRefusal['reason'], 'failed'>, WasdPluginsUiKey>> = {
  'signed-out': 'launch.refusedSignedOut',
  expired: 'launch.refusedExpired',
  releasing: 'launch.refusedReleasing',
  gone: 'launch.refusedGone',
}

/**
 * Render the bar of controls under a launch page.
 * @param props - the page, its folder, the tab's face, and copy.
 * @returns the bar.
 */
export function LaunchControls(props: ControlsProps): ReactNode {
  const { view, t } = props
  let content: ReactNode
  switch (view.state) {
    case 'unpublished': {
      const heading = view.title === undefined ? t('launch.publishTitle') : t('launch.publishTitleNamed', { title: view.title })
      content = <PublishControls {...props} heading={heading} releasing={view.releasing} target="linked" />
      break
    }
    case 'taken-down':
      content = <PublishControls {...props} heading={t('launch.takenDownNew')} releasing={false} target="new" />
      break
    case 'published':
      content = <LiveControls {...props} game={view.game} source={view.source} releasing={view.releasing} />
      break
  }
  return <section className={css.controls} aria-label={t('launch.controls')}>{content}</section>
}

/** What a request to the Session's agent came to: none yet, queued, or why it was not sent. */
type Asked = { readonly state: 'idle' | 'sending' | 'sent' } | { readonly state: 'failed'; readonly message: string }

/**
 * Ask the Session's agent for a release and follow the request.
 * @param publish - sends the request.
 * @param sessionId - the Session.
 * @returns the request's state and the function that sends one.
 */
function useAsk(publish: LaunchTabProps['publish'], sessionId: LaunchTabProps['sessionId']) {
  const [asked, setAsked] = useState<Asked>({ state: 'idle' })
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const ask = useCallback((visibility: WasdVisibility, target: ReleaseTarget) => {
    setAsked({ state: 'sending' })
    void publish(sessionId, visibility, target).then((failure) => {
      if (mounted.current) setAsked(failure === undefined ? { state: 'sent' } : { state: 'failed', message: failure })
    })
  }, [publish, sessionId])
  return { asked, ask }
}

/** One way to publish: who finds the game, and its copy. */
interface PublishChoice {
  readonly visibility: WasdVisibility
  readonly icon: typeof IconGlobeOutlineRegular
  readonly button: WasdPluginsUiKey
  readonly hint: WasdPluginsUiKey
}

/** The two ways to publish. */
const PUBLISH_CHOICES: readonly PublishChoice[] = [
  { visibility: 'public', icon: IconGlobeOutlineRegular, button: 'share.confirmExplore', hint: 'launch.exploreHint' },
  { visibility: 'private', icon: IconLinkOutlineRegular, button: 'share.confirmPrivate', hint: 'launch.privateHint' },
]

/**
 * A project without a live game: a heading, then the two ways to publish, each a button over what it means; while a
 * release runs, that it does.
 * @param props - the heading, whether a release runs, the game a release goes to, and the tab's face.
 * @returns the bar's content.
 */
function PublishControls(props: ControlsProps & {
  readonly heading: string
  readonly releasing: boolean
  readonly target: ReleaseTarget
}): ReactNode {
  const { heading, releasing, target, publish, sessionId, t } = props
  const { asked, ask } = useAsk(publish, sessionId)
  return (
    <>
      <p className={css.heading}>{heading}</p>
      {releasing
        ? <Status label={t('launch.releasing')} />
        : (
          <div className={css.options}>
            {PUBLISH_CHOICES.map(choice => (
              <PublishOption key={choice.visibility} choice={choice} target={target} busy={asked.state === 'sending'} ask={ask} t={t} />
            ))}
          </div>
        )}
      {!releasing && asked.state === 'sent' && <p className={css.notice} role="status">{t('launch.asked')}</p>}
      {asked.state === 'failed' && <p className={css.warning} role="alert">{t('launch.askFailed', { message: asked.message })}</p>}
    </>
  )
}

/**
 * One way to publish: its button, which asks the Session's agent for a release, over what it means.
 * @param props - the way, the game a release goes to, whether a request is under way, the request, and copy.
 * @returns the option.
 */
function PublishOption({ choice, target, busy, ask, t }: {
  readonly choice: PublishChoice
  readonly target: ReleaseTarget
  readonly busy: boolean
  readonly ask: (visibility: WasdVisibility, target: ReleaseTarget) => void
  readonly t: Translate
}): ReactNode {
  const { visibility, icon: Icon, button, hint } = choice
  const id = useId()
  const choose = useCallback(() => { ask(visibility, target) }, [ask, visibility, target])
  return (
    <div className={css.option}>
      <Button
        variant={visibility === 'public' ? 'primary' : 'outline'}
        size="sm"
        icon={<Icon size={14} />}
        disabled={busy}
        onClick={choose}
        aria-describedby={id}
      >
        {t(button)}
      </Button>
      <span id={id} className={css.hint}>{t(hint)}</span>
    </div>
  )
}

/**
 * A spinner with what is under way.
 * @param props.label - what is under way.
 * @returns the status line.
 */
function Status({ label }: { readonly label: string }): ReactNode {
  return <p className={css.status} role="status"><IconLoadingOutlineRegular size={14} className={css.spinner} />{label}</p>
}

/** What the last visibility change came to. */
type ChangeOutcome =
  | { readonly state: 'changed'; readonly visibility: WasdVisibility; readonly title: string }
  | ({ readonly state: 'refused' } & WasdVisibilityRefusal)

/** The two visibilities, as the bar offers them, with what each means. */
const VISIBILITY_CHOICES: ReadonlyArray<{
  readonly visibility: WasdVisibility
  readonly icon: typeof IconGlobeOutlineRegular
  readonly label: WasdPluginsUiKey
  readonly hint: WasdPluginsUiKey
}> = [
  { visibility: 'public', icon: IconGlobeOutlineRegular, label: 'share.onExplore', hint: 'launch.exploreHint' },
  { visibility: 'private', icon: IconLinkOutlineRegular, label: 'share.isPrivate', hint: 'launch.privateLiveHint' },
]

/**
 * A live game's controls: who can find it, as a choice between Explore and a private link that the user confirms in
 * the bar since a game made private gets a new link, with Release a new version beside it; under them what the chosen
 * visibility means, or what a change or request came to; then, while no change waits for the user to confirm it, where
 * the latest version's builds stand. The choice is closed while a release runs and while the page is the project's
 * record rather than the site's.
 * @param props - the game, where its view came from, whether a release runs, and the tab's face.
 * @returns the bar's content.
 */
function LiveControls(props: ControlsProps & {
  readonly game: WasdLaunchGame
  readonly source: WasdLaunchSource
  readonly releasing: boolean
}): ReactNode {
  const { game, source, releasing, folder, setVisibility, show, publish, sessionId, t } = props
  const id = useId()
  const { asked, ask } = useAsk(publish, sessionId)
  const [chosen, setChosen] = useState<WasdVisibility>()
  const [changing, setChanging] = useState(false)
  const [outcome, setOutcome] = useState<ChangeOutcome>()
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const blocked = source.kind !== 'site' || releasing
  const pending = chosen !== undefined && chosen !== game.visibility && !blocked ? chosen : undefined
  const selected = pending ?? game.visibility
  const cancel = useCallback(() => { setChosen(undefined) }, [])
  const confirm = useCallback(() => {
    if (pending === undefined) return
    setChanging(true)
    setOutcome(undefined)
    void setVisibility(folder, pending).then((change) => {
      if (!mounted.current) return
      setChanging(false)
      setChosen(undefined)
      if (change.ok) {
        show(change.view)
        setOutcome({ state: 'changed', visibility: pending, title: game.title })
        return
      }
      setOutcome(change.reason === 'failed'
        ? { state: 'refused', reason: 'failed', message: change.message }
        : { state: 'refused', reason: change.reason })
    })
  }, [folder, game.title, pending, setVisibility, show])
  const releaseNew = useCallback(() => { ask(game.visibility, 'linked') }, [ask, game.visibility])
  const disabled = blocked || changing
  const lines: ReactNode[] = []
  if (changing) lines.push(<Status key="changing" label={t('launch.changing')} />)
  else if (outcome !== undefined) lines.push(<ChangeOutcomeLine key="outcome" outcome={outcome} t={t} />)
  if (releasing) lines.push(<Status key="releasing" label={t('launch.releasingUpdate')} />)
  else if (asked.state === 'sent') lines.push(<p key="asked" className={css.notice} role="status">{t('launch.askedUpdate')}</p>)
  if (asked.state === 'failed') {
    lines.push(<p key="failed" className={css.warning} role="alert">{t('launch.askFailed', { message: asked.message })}</p>)
  }
  const hint = VISIBILITY_CHOICES.find(choice => choice.visibility === selected)?.hint
  // Under the choice: the confirmation of a change, else what a change or request came to, else what the choice means.
  let under: ReactNode = null
  if (pending !== undefined) {
    under = <ConfirmChange visibility={pending} title={game.title} changing={changing} cancel={cancel} confirm={confirm} t={t} />
  } else if (lines.length > 0) {
    under = lines
  } else if (hint !== undefined) {
    under = <p className={css.hint}>{t(hint)}</p>
  }
  return (
    <>
      <div className={css.row}>
        <span id={`${id}-label`} className={css.label}>{t('launch.visibility')}</span>
        <div className={css.segments} role="radiogroup" aria-labelledby={`${id}-label`}>
          {VISIBILITY_CHOICES.map(({ visibility, icon: Icon, label }) => (
            <label
              key={visibility}
              className={css.segment}
              data-selected={selected === visibility ? '' : undefined}
              data-disabled={disabled ? '' : undefined}
            >
              <input
                type="radio"
                name={`${id}-visibility`}
                className={css.radio}
                value={visibility}
                checked={selected === visibility}
                disabled={disabled}
                onChange={() => {
                  setChosen(visibility)
                  setOutcome(undefined)
                }}
              />
              <Icon size={14} className={css.segmentIcon} />
              {t(label)}
            </label>
          ))}
        </div>
        <Button
          className={css.release}
          variant="outline"
          size="sm"
          icon={<IconSendOutlineRegular size={14} />}
          disabled={releasing || asked.state === 'sending'}
          onClick={releaseNew}
        >
          {t('launch.releaseNew')}
        </Button>
      </div>
      {under}
      {pending === undefined && <Builds game={game} t={t} />}
    </>
  )
}

/**
 * What a change of who can find the game does to it, with Cancel and the button that makes the change.
 * @param props.visibility - the visibility the user chose.
 * @param props.title - the game's title.
 * @param props.changing - whether the change is under way.
 * @param props.cancel - keeps the game as it is.
 * @param props.confirm - makes the change.
 * @param props.t - copy.
 * @returns the confirmation.
 */
function ConfirmChange({ visibility, title, changing, cancel, confirm, t }: {
  readonly visibility: WasdVisibility
  readonly title: string
  readonly changing: boolean
  readonly cancel: () => void
  readonly confirm: () => void
  readonly t: Translate
}): ReactNode {
  return (
    <div className={css.confirm} role="group" aria-label={t('launch.visibility')}>
      <p className={css.confirmText}>{t(visibility === 'private' ? 'launch.confirmPrivate' : 'launch.confirmPublic', { title })}</p>
      <span className={css.confirmButtons}>
        <Button variant="ghost" size="sm" onClick={cancel} disabled={changing}>{t('share.cancel')}</Button>
        <Button
          variant="primary"
          size="sm"
          onClick={confirm}
          disabled={changing}
          icon={changing ? <IconLoadingOutlineRegular size={14} className={css.spinner} /> : undefined}
        >
          {t(visibility === 'private' ? 'launch.makePrivate' : 'share.confirmExplore')}
        </Button>
      </span>
    </div>
  )
}

/**
 * What the last visibility change came to.
 * @param props.outcome - the outcome.
 * @param props.t - copy.
 * @returns the line.
 */
function ChangeOutcomeLine({ outcome, t }: { readonly outcome: ChangeOutcome; readonly t: Translate }): ReactNode {
  if (outcome.state === 'changed') {
    const key = outcome.visibility === 'private' ? 'launch.nowPrivate' : 'launch.nowPublic'
    return <p className={css.notice} role="status">{t(key, { title: outcome.title })}</p>
  }
  const message = outcome.reason === 'failed' ? t('launch.refusedFailed', { message: outcome.message }) : t(REFUSALS[outcome.reason])
  return <p className={css.warning} role="alert">{message}</p>
}

/**
 * The latest version's number and builds as text that wraps between builds: whether it plays in browsers and where each
 * desktop build stands in the malware scan; only what the site said, so nothing for a view of the project's record.
 * @param props.game - the game.
 * @param props.t - copy.
 * @returns the line.
 */
function Builds({ game, t }: { readonly game: WasdLaunchGame; readonly t: Translate }): ReactNode {
  const { downloads, releases } = game
  if (downloads === undefined && releases === undefined) return null
  const latest = releases?.find(release => release.version === game.version)
  return (
    <div className={css.builds}>
      <span className={css.version}>{t('launch.version', { version: String(game.version) })}</span>
      <ul className={css.buildList} aria-label={t('launch.latest')}>
        {latest?.web === true && (
          <li className={css.build}>
            <PlatformLogo platform="web" size={14} className={css.buildLogo} />
            <span className={css.buildName}>{t('share.web')}</span>
            <span className={css.buildState}>{t('launch.web')}</span>
          </li>
        )}
        {PLATFORMS.map((platform) => {
          const status = downloads?.find(download => download.platform === platform)?.status
          return (
            <li key={platform} className={css.build} data-status={status ?? 'none'}>
              <PlatformLogo platform={platform} size={14} className={css.buildLogo} />
              <span className={css.buildName}>{t(PLATFORM_NAMES[platform])}</span>
              <span className={css.buildState}>{t(status === undefined ? 'launch.downloadNone' : DOWNLOAD_STATES[status])}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
