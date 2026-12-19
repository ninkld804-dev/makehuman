/**
 * The Launch page tab of the right Sidebar: the page on the WASD Engine site of the game that a Session's project
 * released, its launch page, drawn as the site shows it ({@link SitePage}) between a bar like a browser's, with Reload,
 * the page's address, and Open launch page, and the page's controls ({@link LaunchControls}), a bar at the bottom that
 * publishes the game and changes who can find it. Before the first release the tab shows how the page will look; banners
 * over the page say that it is not published yet, that the project's game left the site, or that it shows the project's
 * record because the app is signed out, its sign-in expired, or the site could not be read. The folder is the Session's
 * working folder, or else its Workspace's folder.
 */
import { useCallback, useEffect, type ReactNode } from 'react'
import {
  Button, IconGlobeOutlineRegular, IconInfoOutlineRegular, IconLoadingOutlineRegular, IconRefreshOutlineRegular, IconShareOutlineRegular,
  IconWarningOutlineRegular, IconWindowOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WasdLaunchPageView, WasdLaunchSource } from '../types.ts'
import { LaunchControls } from './LaunchControls.tsx'
import { useLaunchFolder, useLaunchPage, type LaunchTabProps, type Translate } from './launch-view.ts'
import type { NS, WasdPluginsUiKey } from './locales.ts'
import { SitePage, type SitePageContent } from './SitePage.tsx'
import css from './LaunchPageTab.module.css'

/** Props of the parts of one folder's page. */
type PreviewProps = LaunchTabProps & { readonly folder: string }

/** What a banner over the page says. */
interface BannerLine {
  readonly tone: 'info' | 'warning'
  readonly text: string
}

const SOURCE_NOTES: Readonly<Record<Exclude<WasdLaunchSource['kind'], 'site' | 'unreachable'>, WasdPluginsUiKey>> = {
  'signed-out': 'launch.signedOut',
  expired: 'launch.expired',
}

/**
 * Render the Launch page tab of a Session; it reads only while it shows.
 * @param props - the tab's seats, the Session's face, and copy.
 * @returns the tab body.
 */
export function LaunchPageTab(props: LaunchTabProps): ReactNode {
  const { useTabInfo, refresh, t } = props
  const folder = useLaunchFolder(props)
  const { visible, actions } = useTabInfo().tab
  useEffect(() => actions.bindCommands({ refresh }), [actions, refresh])
  if (folder === undefined) {
    return (
      <div className={css.tab}>
        <p className={css.message}>{t('launch.noFolder')}</p>
      </div>
    )
  }
  if (!visible) return null
  return (
    <div className={css.tab}>
      <LaunchPreview key={folder} folder={folder} {...props} />
    </div>
  )
}

/**
 * The bar, the page, and the controls of one folder, read again after each change on this computer and on Reload.
 * @param props - the folder, the operations, and copy.
 * @returns the tab's content.
 */
function LaunchPreview(props: PreviewProps): ReactNode {
  const { sessionId, refresh, openPage, copyText, t } = props
  const { loaded, reading, read, show } = useLaunchPage(props)
  const view = loaded.state === 'ready' ? loaded.view : undefined
  const url = view?.state === 'published' ? view.game.url : undefined
  const controlled = view !== undefined && view.state !== 'no-project' && view.state !== 'unreadable' ? view : undefined
  const open = useCallback(() => { if (url !== undefined) openPage(sessionId, url) }, [openPage, sessionId, url])
  let body: ReactNode
  if (loaded.state === 'loading') {
    body = <p className={css.message} role="status"><IconLoadingOutlineRegular size={14} className={css.spinner} />{t('launch.loading')}</p>
  } else if (loaded.state === 'failed') {
    body = (
      <div className={css.message} role="alert">
        <p>{t('launch.loadFailed', { message: loaded.message })}</p>
        <Button variant="outline" size="sm" onClick={read} disabled={reading}>{t('launch.retry')}</Button>
      </div>
    )
  } else {
    body = <PreviewBody view={loaded.view} copyText={copyText} t={t} />
  }
  return (
    <>
      <div className={css.toolbar}>
        <Button
          variant="ghost"
          size="sm"
          onClick={refresh}
          disabled={reading}
          aria-label={t('launch.reload')}
          title={t('launch.reload')}
          icon={<IconRefreshOutlineRegular size={14} className={reading ? css.spinner : undefined} />}
        />
        <Address url={url} t={t} />
        <Button
          variant="ghost"
          size="sm"
          onClick={open}
          disabled={url === undefined}
          aria-label={t('launch.openPage')}
          title={t('launch.openPage')}
          icon={<IconWindowOutlineRegular size={14} />}
        />
      </div>
      <div className={css.viewport} role="region" aria-label={t('launch.tabTitle')}>{body}</div>
      {controlled !== undefined && <LaunchControls {...props} view={controlled} show={show} />}
    </>
  )
}

/**
 * The page's address as a browser's bar shows it: the site's host, then the path, or a note while there is no page.
 * @param props.url - the page's link; absent while there is none.
 * @param props.t - copy.
 * @returns the address.
 */
function Address({ url, t }: { readonly url: string | undefined; readonly t: Translate }): ReactNode {
  if (url === undefined) return <span className={css.address}><span className={css.addressNone}>{t('launch.noAddress')}</span></span>
  let parsed: URL | undefined
  try {
    parsed = new URL(url)
  } catch (_notAUrl) {
    // A link that is not an address shows as it is.
  }
  const host = parsed?.host ?? url
  const path = parsed === undefined ? '' : `${parsed.pathname}${parsed.search}`
  return (
    <span className={css.address} title={url}>
      <IconGlobeOutlineRegular size={12} className={css.addressIcon} />
      <span className={css.addressText}>
        <span className={css.host}>{host}</span>
        {path}
      </span>
    </span>
  )
}

/**
 * The page as the site shows it, with the banners that say what the page cannot show.
 * @param props.view - the launch page.
 * @param props.copyText - puts text on the clipboard.
 * @param props.t - copy.
 * @returns the page.
 */
function PreviewBody({ view, copyText, t }: {
  readonly view: WasdLaunchPageView
  readonly copyText: (text: string) => Promise<boolean>
  readonly t: Translate
}): ReactNode {
  const banners: BannerLine[] = []
  let content: SitePageContent
  switch (view.state) {
    case 'no-project': return <p className={css.message}>{t('launch.noProject')}</p>
    case 'unreadable': return <p className={css.warning} role="alert">{t('launch.unreadable', { message: view.message })}</p>
    case 'unpublished':
      banners.push({ tone: 'info', text: t('launch.previewDraft') })
      if (view.removed !== undefined) banners.push({ tone: 'info', text: t('launch.removed', { title: view.removed }) })
      content = { kind: 'draft', ...view.title === undefined ? {} : { title: view.title } }
      break
    case 'taken-down':
      banners.push({ tone: 'warning', text: t('launch.takenDown', { title: view.title }) })
      content = { kind: 'taken-down' }
      break
    case 'published': {
      const { source } = view
      if (source.kind === 'unreachable') banners.push({ tone: 'warning', text: t('launch.unreachable', { message: source.message }) })
      else if (source.kind !== 'site') banners.push({ tone: 'warning', text: t(SOURCE_NOTES[source.kind]) })
      content = { kind: 'game', game: view.game }
      break
    }
  }
  return (
    <>
      {banners.map(banner => (
        <div key={banner.text} className={css.banner} data-tone={banner.tone} role={banner.tone === 'warning' ? 'alert' : 'status'}>
          {banner.tone === 'warning'
            ? <IconWarningOutlineRegular size={14} className={css.bannerIcon} />
            : <IconInfoOutlineRegular size={14} className={css.bannerIcon} />}
          <span className={css.bannerText}>{banner.text}</span>
        </div>
      ))}
      <SitePage content={content} copyText={copyText} t={t} />
    </>
  )
}

/**
 * Render the Launch page tab's chip title.
 * @param props - copy.
 * @returns the share glyph and the tab's name.
 */
export function LaunchPageTabTitle({ t }: PropsLocale<typeof NS>): ReactNode {
  return (
    <>
      <IconShareOutlineRegular size={16} />
      <span className={css.chipTitle}>{t('launch.tabTitle')}</span>
    </>
  )
}
