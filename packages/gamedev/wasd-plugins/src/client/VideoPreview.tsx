/**
 * Body of the video preview: the file plays in a `<video>` element with the browser's controls, from the address the
 * registration gives for the file's absolute path and version. Each content revision plays the version of the file
 * that was current when the revision started, so a later change waits for the document toolbar's reload, as it does
 * in the other previews. The body reports the revision loaded once the video's metadata arrives, and failed when the
 * element cannot play the video or the page reaches no Host route, which it says with a Retry button that starts a new
 * revision where one can help. A playing video pauses when its tab stops being visible, so a hidden tab plays no sound.
 * Below the video of a project whose music record credits a piece to ACE Music, the line "Music may be composed with
 * ACE Music" links to ACE Music, as ACE Music's license asks of every screen that plays music it composed.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-api-workspace-files/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { Button, FileTypeIcon, StateDot, classifyFileType } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './VideoPreview.module.css'

/** What the registration gives the body. */
export interface VideoPreviewInjected {
  /**
   * The address a video plays from.
   * @param path - the video's absolute path in the Host's filesystem.
   * @param version - the file's version.
   * @returns the address, or undefined where the page reaches no Host route.
   */
  readonly videoUrl: (path: string, version: string) => string | undefined
  /**
   * Whether the music record of the Godot project that holds a video credits any piece to ACE Music, so the video may
   * play music that ACE Music composed.
   * @param path - the video's absolute path in the Host's filesystem.
   * @param signal - cancellation.
   * @returns whether it does; false without a readable record.
   */
  readonly aceMusic: (path: string, signal: AbortSignal) => Promise<boolean>
}

/** ACE Music's address, which its credit links to. */
const ACE_MUSIC_URL = 'https://acemusic.ai'

/** The document body's standard props, WASD Engine Plugins' copy, and the registration's addresses. */
export type VideoPreviewProps = DocumentPreviewProps & PropsLocale<typeof NS> & InjectFace<VideoPreviewInjected>

/** The video of one content revision, and how far its loading got. */
interface RevisionVideo {
  readonly revision: number
  /** The file's absolute path when the revision started. */
  readonly path: string
  /** The file's version when the revision started. */
  readonly version: string
  /** Where the video plays from; undefined where the page reaches no Host route. */
  readonly url: string | undefined
  readonly state: 'loading' | 'ready' | 'failed'
}

/**
 * Play the previewed video.
 * @param props - the content request of the document preview, its file, and the copy.
 * @returns the video, its loading line, or its failure with the recourse it has.
 */
export function VideoPreview(props: VideoPreviewProps): ReactNode {
  const { content, resourceAddress, t, videoUrl, aceMusic } = props
  const { tab } = props.useTabInfo()
  const request = content.kind === 'renderer' ? content : undefined
  const file = props.useResource<'file'>(resourceAddress)
  const stat = file.value
  const [video, setVideo] = useState<RevisionVideo | undefined>(undefined)
  const element = useRef<HTMLVideoElement | null>(null)
  if (request !== undefined && stat !== undefined && video?.revision !== request.revision) {
    const url = videoUrl(stat.absolutePath, stat.version)
    const state = url === undefined ? 'failed' : 'loading'
    setVideo({ revision: request.revision, path: stat.absolutePath, version: stat.version, url, state })
  }
  const current = request !== undefined && video?.revision === request.revision ? video : undefined
  const unreachable = current !== undefined && current.url === undefined
  // Whether the record of the video's project credits ACE Music, for the path it was read for.
  const path = stat?.absolutePath
  const [credit, setCredit] = useState<{ readonly path: string; readonly aceMusic: boolean } | undefined>(undefined)
  useEffect(() => {
    if (path === undefined) return undefined
    const controller = new AbortController()
    void aceMusic(path, controller.signal).then(
      (credited) => { if (!controller.signal.aborted) setCredit({ path, aceMusic: credited }) },
      (_unread: unknown) => { /* A record that cannot be read credits nothing. */ },
    )
    return () => { controller.abort() }
  }, [path, aceMusic])
  const credited = credit !== undefined && credit.path === path && credit.aceMusic
  useEffect(() => {
    if (unreachable) request?.failed()
  }, [unreachable, request])
  useEffect(() => {
    if (!tab.visible) element.current?.pause()
  }, [tab.visible])
  const settle = (revision: number, state: RevisionVideo['state']): void => {
    setVideo(previous => previous?.revision === revision ? { ...previous, state } : previous)
  }
  const loading = (
    <span className={css.loading} role="status" aria-label={t('video.loading')} data-video-loading>
      <StateDot state="ongoing" size={28} />
      <span>{t('video.loading')}</span>
    </span>
  )
  if (request === undefined) return null
  // A file whose details fail to arrive shows the failure in the document preview's own line.
  if (current === undefined) return file.status === 'loading' || file.status === 'live' ? loading : null
  if (current.state === 'failed') {
    return (
      <div className={css.empty} data-video-failed>
        <FileTypeIcon kind={classifyFileType(current.path)} size={36} className={css.emptyIcon} />
        <p className={css.emptyLine}>{t(current.url === undefined ? 'video.unreachable' : 'video.unplayable')}</p>
        {current.url !== undefined && <Button size="sm" onClick={request.reload}>{t('video.retry')}</Button>}
      </div>
    )
  }
  const [before, after] = t('video.aceMusic').split('{name}')
  return (
    <div className={css.frame} data-video-preview data-ace-music-credited={credited ? '' : undefined}>
      {current.state === 'loading' && loading}
      <video
        key={current.revision}
        ref={element}
        className={css.video}
        src={current.url}
        controls
        preload="metadata"
        data-loading={current.state === 'loading' ? '' : undefined}
        onLoadedMetadata={() => {
          settle(current.revision, 'ready')
          request.loaded(current.version)
        }}
        onError={() => {
          settle(current.revision, 'failed')
          request.failed()
        }}
      />
      {credited && (
        <p className={css.credit} data-ace-music-credit="video">
          {before}
          <a className={css.creditLink} href={ACE_MUSIC_URL} target="_blank" rel="noopener noreferrer">{t('video.aceMusicName')}</a>
          {after}
        </p>
      )}
    </div>
  )
}
