/**
 * A game's page on the WASD Engine site as the Launch page tab draws it: the site's navigation bar; the header with the
 * creator line, the title, the Private link label, the description, and Copy link; then, on the site's band, the player
 * with its picture and Play, the bar under it, the desktop downloads, the comments, and the releases. The layout follows
 * the site's at the tab's width: one column in a narrow tab, the player across the page with the comments and releases
 * side by side in a wide one. Play starts the game's Web build in the player as the site frames it, Play on a release
 * starts that version, and Copy link copies the page's link; the site's other controls are drawn without effect. Before
 * the first release the page shows the project's title on the gradient the site gives a game without a picture, and for
 * a game WASD Engine took down, the page the site shows in its place.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { IconDownloadOutlineRegular, IconFullscreenOutlineRegular, IconStopFillRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WasdDesktopPlatform, WasdLaunchGame, WasdLaunchRelease } from '../types.ts'
import { dateText, sizeText, type Translate } from './launch-view.ts'
import type { WasdPluginsUiKey } from './locales.ts'
import { PlatformLogo } from './PlatformLogo.tsx'
import css from './SitePage.module.css'

/** What the page shows: a released game, a project before its first release, or a game WASD Engine took down. */
export type SitePageContent =
  | { readonly kind: 'game'; readonly game: WasdLaunchGame }
  | { readonly kind: 'draft'; readonly title?: string }
  | { readonly kind: 'taken-down' }

/** The game frame's sandbox, as the site's page sandboxes the games it plays. */
export const FRAME_SANDBOX = 'allow-scripts allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals '
  + 'allow-downloads allow-orientation-lock allow-presentation'

/** The game frame's permissions: the site's, without the microphone, which voice chat asks for on the site alone. */
export const FRAME_ALLOW = 'fullscreen; autoplay; gamepad; clipboard-write; screen-wake-lock; xr-spatial-tracking'

/** How many gradients the site draws covers on, which a game's title picks one of. */
const ART_HUES = 8

/** How long Copy link says that the link was copied, in milliseconds. */
const COPIED_MS = 2000

const PLATFORM_NAMES: Readonly<Record<WasdDesktopPlatform, WasdPluginsUiKey>> = { windows: 'desktop.windows', macos: 'desktop.macos' }

/** CRC-32 of each byte value, for {@link artHue}. */
const CRC_TABLE: readonly number[] = Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? 0xEDB88320 ^ (crc >>> 1) : crc >>> 1
  return crc >>> 0
})

/**
 * Which of the site's gradients a game without a picture shows: the CRC-32 of its title's UTF-8 bytes, modulo the
 * gradients, as the site picks it.
 * @param title - the game's title.
 * @returns the gradient's index.
 */
export function artHue(title: string): number {
  let crc = 0xFFFFFFFF
  for (const byte of new TextEncoder().encode(title)) crc = (CRC_TABLE[(crc ^ byte) & 0xFF] ?? 0) ^ (crc >>> 8)
  return ((crc ^ 0xFFFFFFFF) >>> 0) % ART_HUES
}

/**
 * A count with its noun as the user's language writes it.
 * @param count - the count.
 * @param one - copy for a count the language calls one.
 * @param other - copy for any other count.
 * @param t - copy.
 * @returns the text.
 */
function countText(count: number, one: WasdPluginsUiKey, other: WasdPluginsUiKey, t: Translate): string {
  const locale = t('launch.locale')
  const figure = new Intl.NumberFormat(locale).format(count)
  return t(new Intl.PluralRules(locale).select(count) === 'one' ? one : other, { count: figure })
}

/**
 * Render the site's page of a game.
 * @param props.content - what the page shows.
 * @param props.copyText - puts the page's link on the clipboard.
 * @param props.t - copy.
 * @returns the page.
 */
export function SitePage({ content, copyText, t }: {
  readonly content: SitePageContent
  readonly copyText: (text: string) => Promise<boolean>
  readonly t: Translate
}): ReactNode {
  return (
    <div className={css.site}>
      <SiteNav t={t} />
      {content.kind === 'taken-down' ? <TakenDown t={t} /> : <GamePage content={content} copyText={copyText} t={t} />}
    </div>
  )
}

/**
 * The site's navigation bar: its logo and its links, drawn without effect.
 * @param props.t - copy.
 * @returns the bar.
 */
function SiteNav({ t }: { readonly t: Translate }): ReactNode {
  return (
    <div className={css.nav} aria-hidden="true">
      <span className={css.brand}>
        <svg className={css.brandMark} viewBox="0 0 29 20" width={22} height={15}>
          <rect x="10" y="0" width="9" height="9" rx="2.2" />
          <rect x="0" y="11" width="9" height="9" rx="2.2" />
          <rect x="10" y="11" width="9" height="9" rx="2.2" />
          <rect x="20" y="11" width="9" height="9" rx="2.2" />
        </svg>
        {t('launch.site.brand')}
      </span>
      <span className={css.navLinks}>
        <span>{t('launch.site.exploreGames')}</span>
        <span>{t('launch.site.account')}</span>
      </span>
    </div>
  )
}

/**
 * The page the site shows for a game WASD Engine took down.
 * @param props.t - copy.
 * @returns the page.
 */
function TakenDown({ t }: { readonly t: Translate }): ReactNode {
  return (
    <>
      <header className={css.header}>
        <div className={css.heading}>
          <p className={css.eyebrow}><span className={css.crumb}>{t('launch.site.explore')}</span> / {t('launch.site.unavailable')}</p>
          <h1 className={css.title}>{t('launch.site.takenDownTitle')}</h1>
        </div>
        <div className={css.aside}>
          <p className={css.lead}>{t('launch.site.takenDownLead')}</p>
        </div>
      </header>
      <section className={css.band}>
        <div className={css.empty}>
          <p className={css.emptyTitle}>{t('launch.site.lookingTitle')}</p>
          <p className={css.muted}>{t('launch.site.lookingBody')}</p>
          <span className={css.pillSolid}>{t('launch.site.exploreGames')}</span>
        </div>
      </section>
    </>
  )
}

/**
 * The page of a released game, or of a project before its first release.
 * @param props.content - the game or the project.
 * @param props.copyText - puts the page's link on the clipboard.
 * @param props.t - copy.
 * @returns the page.
 */
function GamePage({ content, copyText, t }: {
  readonly content: Extract<SitePageContent, { readonly kind: 'game' | 'draft' }>
  readonly copyText: (text: string) => Promise<boolean>
  readonly t: Translate
}): ReactNode {
  const game = content.kind === 'game' ? content.game : undefined
  const title = game?.title ?? (content.kind === 'draft' ? content.title : undefined) ?? t('launch.site.untitled')
  const releases = game?.releases ?? []
  const latest = releases.find(release => release.version === game?.version)
  const [selected, setSelected] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const current = releases.find(release => release.version === selected) ?? latest
  const play = useCallback((version: number) => {
    setSelected(version)
    setPlaying(true)
  }, [])
  const stop = useCallback(() => { setPlaying(false) }, [])
  // A new read of the page starts over at its latest version.
  useEffect(() => {
    setSelected(undefined)
    setPlaying(false)
  }, [game?.version, game?.url])
  return (
    <>
      <header className={css.header}>
        <div className={css.heading}>
          <p className={css.eyebrow}><span className={css.crumb}>{t('launch.site.explore')}</span> / {t('launch.site.byYou')}</p>
          <h1 className={css.title}>{title}</h1>
        </div>
        <div className={css.aside}>
          {game?.visibility === 'private' && (
            <span className={css.private}>
              <svg viewBox="0 0 24 24" width={13} height={13} className={css.glyph} aria-hidden="true">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
              {t('launch.site.privateLink')}
            </span>
          )}
          {game?.description !== undefined && <p className={css.lead}>{game.description}</p>}
          {game !== undefined && <CopyLink url={game.url} copyText={copyText} t={t} />}
        </div>
      </header>
      <section className={css.band}>
        <div className={css.layout}>
          <div className={css.playArea}>
            <Stage title={title} game={game} release={current} playing={playing} play={play} frame={frame} t={t} />
            <PlayerBar release={current} playing={playing} stop={stop} frame={frame} t={t} />
            {game !== undefined && <Downloads game={game} t={t} />}
          </div>
          <Comments count={game?.comments ?? 0} t={t} />
          <div className={css.side}>
            <Releases releases={releases} latest={game?.version} current={current?.version} playing={playing} play={play} t={t} />
          </div>
        </div>
      </section>
    </>
  )
}

/**
 * The header's Copy link, which copies the page's link and says so for a moment.
 * @param props.url - the page's link.
 * @param props.copyText - puts text on the clipboard.
 * @param props.t - copy.
 * @returns the button.
 */
function CopyLink({ url, copyText, t }: {
  readonly url: string
  readonly copyText: (text: string) => Promise<boolean>
  readonly t: Translate
}): ReactNode {
  const [copied, setCopied] = useState<'launch.copied' | 'launch.copyFailed'>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  const copy = useCallback(() => {
    void copyText(url).then((ok) => {
      clearTimeout(timer.current)
      setCopied(ok ? 'launch.copied' : 'launch.copyFailed')
      timer.current = setTimeout(() => { setCopied(undefined) }, COPIED_MS)
    })
  }, [copyText, url])
  return (
    <div className={css.actions}>
      <button type="button" className={css.pillSolid} onClick={copy}>
        <svg viewBox="0 0 24 24" width={15} height={15} className={css.glyph} aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
        {t(copied ?? 'launch.site.copyLink')}
      </button>
    </div>
  )
}

/**
 * The player: the version on screen in the site's frame while it plays, else the game's picture with Play over it for a
 * version with a Web build.
 * @param props.title - the game's title.
 * @param props.game - the game; absent before the first release.
 * @param props.release - the version on screen; absent before the first release or when the site was not read.
 * @param props.playing - whether the version plays.
 * @param props.play - plays a version.
 * @param props.frame - receives the frame while the version plays.
 * @param props.t - copy.
 * @returns the player.
 */
function Stage({ title, game, release, playing, play, frame, t }: {
  readonly title: string
  readonly game: WasdLaunchGame | undefined
  readonly release: WasdLaunchRelease | undefined
  readonly playing: boolean
  readonly play: (version: number) => void
  readonly frame: RefObject<HTMLIFrameElement | null>
  readonly t: Translate
}): ReactNode {
  const version = release?.version
  const playUrl = release?.playUrl
  const start = useCallback(() => { if (version !== undefined) play(version) }, [play, version])
  if (playing && playUrl !== undefined) {
    return (
      <div className={css.stage}>
        <iframe key={playUrl} ref={frame} src={playUrl} title={title} sandbox={FRAME_SANDBOX} allow={FRAME_ALLOW} className={css.frame} />
      </div>
    )
  }
  return (
    <div className={css.stage}>
      <Poster title={title} imageUrl={game?.imageUrl} animationUrl={game?.animationUrl} />
      {playUrl !== undefined && version !== undefined && (
        <button
          type="button"
          className={css.start}
          onClick={start}
          aria-label={version === game?.version
            ? t('launch.site.playTitle', { title })
            : t('launch.site.playVersionTitle', { title, version: String(version) })}
        >
          <span className={css.disc}>
            <svg viewBox="0 0 24 24" width={30} height={30} aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>
          </span>
        </button>
      )}
    </div>
  )
}

/**
 * The player's picture: the game's picture, or its title on the site's gradient when it has none or the picture fails,
 * under its preview animation, which fades in once it has loaded and is left out while motion is reduced.
 * @param props.title - the game's title.
 * @param props.imageUrl - the game's picture.
 * @param props.animationUrl - the game's preview animation.
 * @returns the picture.
 */
function Poster({ title, imageUrl, animationUrl }: {
  readonly title: string
  readonly imageUrl: string | undefined
  readonly animationUrl: string | undefined
}): ReactNode {
  const [failed, setFailed] = useState<string>()
  const [animated, setAnimated] = useState<string>()
  const picture = imageUrl !== undefined && failed !== imageUrl ? imageUrl : undefined
  return (
    <>
      {picture === undefined
        ? <div className={css.art} data-hue={artHue(title)}><span className={css.artTitle}>{title}</span></div>
        : <img className={css.poster} src={picture} alt="" decoding="async" draggable={false} onError={() => { setFailed(picture) }} />}
      {animationUrl !== undefined && (
        <img
          key={animationUrl}
          className={css.animation}
          src={animationUrl}
          alt=""
          decoding="async"
          draggable={false}
          data-loaded={animated === animationUrl ? '' : undefined}
          onLoad={() => { setAnimated(animationUrl) }}
        />
      )}
    </>
  )
}

/**
 * Under the player: the version on screen with its day, the size of its Web build or Desktop only, and while it plays,
 * Stop and Full screen.
 * @param props.release - the version on screen.
 * @param props.playing - whether it plays.
 * @param props.stop - stops it.
 * @param props.frame - the frame the version plays in.
 * @param props.t - copy.
 * @returns the bar, or nothing before the first release.
 */
function PlayerBar({ release, playing, stop, frame, t }: {
  readonly release: WasdLaunchRelease | undefined
  readonly playing: boolean
  readonly stop: () => void
  readonly frame: RefObject<HTMLIFrameElement | null>
  readonly t: Translate
}): ReactNode {
  const fullScreen = useCallback(() => {
    void frame.current?.requestFullscreen().catch((_refused: unknown) => {
      // A window that refuses full screen keeps the game where it is.
    })
  }, [frame])
  if (release === undefined) return null
  const date = release.releasedAt === undefined ? undefined : dateText(release.releasedAt, t)
  const label = t('launch.site.version', { version: String(release.version) })
  return (
    <div className={css.bar}>
      <span className={css.select}>
        {date === undefined ? label : t('launch.site.versionOn', { version: label, date })}
        <svg viewBox="0 0 24 24" width={14} height={14} className={css.glyph} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </span>
      {release.web
        ? release.webBytes !== undefined && <span className={css.meta}>{sizeText(release.webBytes, t)}</span>
        : <span className={css.meta}>{t('launch.site.desktopOnly')}</span>}
      <span className={css.gap} />
      {playing && (
        <>
          <button type="button" className={css.round} onClick={stop} aria-label={t('launch.site.stop')} title={t('launch.site.stop')}>
            <IconStopFillRegular size={14} />
          </button>
          <button type="button" className={css.round} onClick={fullScreen} aria-label={t('launch.site.fullScreen')} title={t('launch.site.fullScreen')}>
            <IconFullscreenOutlineRegular size={15} />
          </button>
        </>
      )}
    </div>
  )
}

/**
 * Under the player: Install with WASD Engine, drawn without effect, with the platforms and sizes of the desktop builds of
 * the latest version that passed the malware scan.
 * @param props.game - the game.
 * @param props.t - copy.
 * @returns the section, or nothing without such a build.
 */
function Downloads({ game, t }: { readonly game: WasdLaunchGame; readonly t: Translate }): ReactNode {
  const offered = (game.downloads ?? []).filter(download => download.status === 'clean')
  if (offered.length === 0) return null
  return (
    <section className={css.downloads} aria-label={t('launch.site.download')}>
      <h2 className={css.eyebrow}>{t('launch.site.download')}</h2>
      <span className={css.install}>
        <IconDownloadOutlineRegular size={15} />
        {t('launch.site.install')}
      </span>
      <span className={css.downloadList}>
        {offered.map(download => (
          <span key={download.platform} className={css.download}>
            <PlatformLogo platform={download.platform} size={14} />
            <span className={css.downloadName}>{t(PLATFORM_NAMES[download.platform])}</span>
            {download.bytes !== undefined && <span className={css.meta}>{sizeText(download.bytes, t)}</span>}
          </span>
        ))}
      </span>
    </section>
  )
}

/**
 * The comments: their count, the site's comment field, drawn without effect, and where the comments are.
 * @param props.count - how many comments the page has.
 * @param props.t - copy.
 * @returns the section.
 */
function Comments({ count, t }: { readonly count: number; readonly t: Translate }): ReactNode {
  return (
    <section className={css.comments} aria-label={t('launch.site.comments')}>
      <h2 className={css.commentsTitle}>
        {count > 0 ? countText(count, 'launch.site.commentsOne', 'launch.site.commentsOther', t) : t('launch.site.comments')}
      </h2>
      <div className={css.composer} aria-hidden="true">
        <span className={css.avatar} />
        <span className={css.field}>{t('launch.site.addComment')}</span>
      </div>
      {count > 0
        ? <p className={css.muted}>{t('launch.site.commentsOnSite')}</p>
        : (
          <div className={css.commentsEmpty}>
            <p className={css.emptyTitle}>{t('launch.site.noComments')}</p>
            <p className={css.muted}>{t('launch.site.noCommentsHint')}</p>
          </div>
        )}
    </section>
  )
}

/**
 * Every live version, newest first: its number and day over its name, Latest and Desktop only, Play or Playing at the
 * right for a version with a Web build, and its notes below; without them, the latest version's number, or before the
 * first release, where the versions will show.
 * @param props.releases - the versions; empty before the first release or when the site was not read.
 * @param props.latest - the latest version; absent before the first release.
 * @param props.current - the version on screen.
 * @param props.playing - whether the version on screen plays.
 * @param props.play - plays a version.
 * @param props.t - copy.
 * @returns the section.
 */
function Releases({ releases, latest, current, playing, play, t }: {
  readonly releases: readonly WasdLaunchRelease[]
  readonly latest: number | undefined
  readonly current: number | undefined
  readonly playing: boolean
  readonly play: (version: number) => void
  readonly t: Translate
}): ReactNode {
  const none = latest === undefined ? t('launch.site.noReleases') : t('launch.site.latestLive', { version: String(latest) })
  return (
    <section className={css.releases} aria-label={t('launch.site.releases')}>
      <div className={css.releasesHead}>
        <h2 className={css.eyebrow}>{t('launch.site.releases')}</h2>
        {releases.length > 0 && (
          <p className={css.releasesCount}>{countText(releases.length, 'launch.site.versionsOne', 'launch.site.versionsOther', t)}</p>
        )}
      </div>
      {releases.length === 0
        ? <p className={css.muted}>{none}</p>
        : (
          <div className={css.releaseList}>
            {releases.map(release => (
              <ReleaseRow
                key={release.version}
                release={release}
                latest={release.version === latest}
                current={release.version === current}
                playing={playing && release.version === current}
                play={play}
                t={t}
              />
            ))}
          </div>
        )}
    </section>
  )
}

/**
 * One release of {@link Releases}.
 * @param props.release - the version.
 * @param props.latest - whether it is the latest.
 * @param props.current - whether it is on screen.
 * @param props.playing - whether it plays.
 * @param props.play - plays a version.
 * @param props.t - copy.
 * @returns the row.
 */
function ReleaseRow({ release, latest, current, playing, play, t }: {
  readonly release: WasdLaunchRelease
  readonly latest: boolean
  readonly current: boolean
  readonly playing: boolean
  readonly play: (version: number) => void
  readonly t: Translate
}): ReactNode {
  const start = useCallback(() => { play(release.version) }, [play, release.version])
  const date = release.releasedAt === undefined ? undefined : dateText(release.releasedAt, t)
  const number = String(release.version).padStart(2, '0')
  return (
    <div className={css.release} data-current={current ? '' : undefined}>
      <div className={css.releaseTop}>
        <div className={css.releaseMain}>
          <p className={css.releaseLabel}>{date === undefined ? number : `${number} / ${date}`}</p>
          <div className={css.releaseTitle}>
            <h3 className={css.releaseName}>{t('launch.site.version', { version: String(release.version) })}</h3>
            {latest && <span className={css.chipAccent}>{t('launch.site.latest')}</span>}
            {!release.web && <span className={css.chip}>{t('launch.site.desktopOnly')}</span>}
          </div>
        </div>
        {release.playUrl !== undefined && (playing
          ? <span className={css.releaseState}><span className={css.liveDot} />{t('launch.site.playing')}</span>
          : (
            <button
              type="button"
              className={css.releasePlay}
              onClick={start}
              aria-label={t('launch.site.playVersion', { version: String(release.version) })}
            >
              <svg viewBox="0 0 24 24" width={12} height={12} aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>
              {t('launch.site.play')}
            </button>
          ))}
      </div>
      {release.notes !== undefined && <p className={css.releaseNotes}>{release.notes}</p>}
    </div>
  )
}
