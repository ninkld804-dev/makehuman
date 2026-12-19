/**
 * The picture of a game project's tile in the projects view, which replaces the conversation while the user builds
 * games with another agent: the devlog's latest clip, a video that plays muted on a loop or an image such as a GIF. It
 * shows nothing while the devlog has no clip, while the clip loads, or when it does not load, so the view's placeholder
 * shows instead. The devlog is read when the tile mounts and again whenever the window regains focus or becomes
 * visible, such as after the other agent recorded a clip.
 */
import { useEffect, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DevlogMediaView, DevlogProjectView } from '../types.ts'
import type { ProjectCreateDevlogInjected } from './CreateDevlogButton.tsx'
import css from './ProjectCover.module.css'

/** Registration-side operations of {@link ProjectCover}. */
export type ProjectCoverInjected = Pick<ProjectCreateDevlogInjected, 'readDevlog' | 'mediaUrl'>

/** Props of {@link ProjectCover}: one project of the projects view. */
export type ProjectCoverProps = PropsRuntime<'game-mcp.projects.cover'> & InjectFace<ProjectCoverInjected>

/**
 * The devlog's latest clip: the last file that is there of the newest entry that links one.
 * @param view - the project's devlog, whose entries are oldest first.
 * @returns the clip, or undefined while the devlog links no file that is there.
 */
export function latestClip(view: DevlogProjectView): DevlogMediaView | undefined {
  for (const entry of view.entries.toReversed()) {
    const clip = entry.media.findLast(file => file.exists)
    if (clip !== undefined) return clip
  }
  return undefined
}

/** Whether the user asked for reduced motion, in which case a video shows its first frame instead of playing. */
function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Render the tile's picture.
 * @param props - the project, and the devlog's reader and preview addresses.
 * @returns the clip, or null while the devlog has none.
 */
export function ProjectCover({ projectDir, readDevlog, mediaUrl }: ProjectCoverProps) {
  const [clip, setClip] = useState<DevlogMediaView>()
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    let current = true
    let reading = 0
    const read = (): void => {
      const turn = ++reading
      void readDevlog(projectDir).then((result) => {
        // A failed read keeps the clip already shown; only the latest read applies.
        if (current && turn === reading && 'view' in result) setClip(latestClip(result.view))
      }, () => { /* A devlog that cannot be read leaves the tile as it is; the next focus reads it again. */ })
    }
    const visible = (): void => { if (document.visibilityState === 'visible') read() }
    read()
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', visible)
    return () => {
      current = false
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [projectDir, readDevlog])
  const url = clip === undefined ? undefined : mediaUrl(projectDir, clip.path)
  if (clip === undefined || url === undefined || failed === url) return null
  const shown = loaded === url ? '' : undefined
  if (clip.kind === 'image') {
    return <img key={url} className={css.cover} data-loaded={shown} src={url} alt="" draggable={false} decoding="async"
      onLoad={() => { setLoaded(url) }} onError={() => { setFailed(url) }} />
  }
  return <video key={url} className={css.cover} data-loaded={shown} src={url} aria-hidden="true" muted loop playsInline
    autoPlay={!reducedMotion()} preload="auto"
    onLoadedData={() => { setLoaded(url) }} onError={() => { setFailed(url) }} />
}
