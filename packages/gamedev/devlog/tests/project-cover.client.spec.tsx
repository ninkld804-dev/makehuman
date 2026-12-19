// @vitest-environment jsdom
/**
 * The picture of a project's tile in the projects view: the devlog's latest clip that is there, a video that plays
 * muted on a loop or an image, shown once it loads; nothing while the devlog has no clip or the clip does not load; and
 * a fresh read whenever the window regains focus.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { latestClip, ProjectCover, type ProjectCoverProps } from '../src/client/ProjectCover.tsx'
import type { DevlogEntryView, DevlogMediaView, DevlogProjectView } from '../src/types.ts'

afterEach(cleanup)

const ROOT = '/Users/me/Games/Asteroids'

function media(path: string, exists = true): DevlogMediaView {
  return { path, kind: path.endsWith('.mp4') ? 'video' : 'image', exists }
}

function entry(title: string, files: readonly DevlogMediaView[]): DevlogEntryView {
  return { date: '2026-12-01', title, occurrence: 1, summary: '', media: files }
}

function devlog(entries: readonly DevlogEntryView[]): DevlogProjectView {
  return { projectDir: ROOT, entries, episodes: [] }
}

async function view(readDevlog: ProjectCoverProps['readDevlog']) {
  const props = {
    ...({} as GlobalStandardProps),
    workspaceId: brandString<WorkspaceId>('workspace-asteroids'), projectDir: ROOT, title: 'Asteroids',
    readDevlog, mediaUrl: (root: string, path: string) => `media:${root}/${path}`,
  } as ProjectCoverProps
  const rendered = render(<div data-cover><ProjectCover {...props} /></div>)
  await act(async () => { await Promise.resolve() })
  return rendered.container.querySelector('[data-cover]')
}

it('takes the last file that is there of the newest entry that links one', () => {
  expect(latestClip(devlog([]))).toBeUndefined()
  expect(latestClip(devlog([
    entry('Ship', [media('devlog/videos/ship.mp4'), media('devlog/images/ship.gif')]),
    entry('Asteroids', [media('devlog/videos/rocks.mp4'), media('devlog/videos/gone.mp4', false)]),
    entry('Notes', []),
  ]))?.path).toBe('devlog/videos/rocks.mp4')
})

it('shows nothing while the devlog has no clip, and the latest clip once it loads', async () => {
  const readDevlog = vi.fn(async () => ({ view: devlog([entry('Ship', [])]) }))
  const cover = await view(readDevlog)
  expect(cover?.innerHTML).toBe('')
  readDevlog.mockResolvedValue({ view: devlog([entry('Ship', [media('devlog/videos/ship.mp4')])]) })
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  const video = cover?.querySelector('video')
  expect(video?.getAttribute('src')).toBe(`media:${ROOT}/devlog/videos/ship.mp4`)
  expect(video?.muted).toBe(true)
  expect(video?.loop).toBe(true)
  expect(video?.hasAttribute('data-loaded')).toBe(false)
  fireEvent.loadedData(video as HTMLVideoElement)
  expect(video?.hasAttribute('data-loaded')).toBe(true)
  expect(readDevlog).toHaveBeenCalledTimes(2)
})

it('shows an image clip such as a GIF, and nothing once it fails to load', async () => {
  const cover = await view(async () => ({ view: devlog([entry('Ship', [media('devlog/images/ship.gif')])]) }))
  const image = cover?.querySelector('img')
  expect(image?.getAttribute('src')).toBe(`media:${ROOT}/devlog/images/ship.gif`)
  fireEvent.error(image as HTMLImageElement)
  expect(cover?.innerHTML).toBe('')
})

it('keeps the clip it shows when a later read fails', async () => {
  const readDevlog = vi.fn<ProjectCoverProps['readDevlog']>(async () => ({ view: devlog([entry('Ship', [media('devlog/images/ship.gif')])]) }))
  const cover = await view(readDevlog)
  readDevlog.mockResolvedValue({ error: 'the folder is gone' })
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(cover?.querySelector('img')).not.toBeNull()
})
