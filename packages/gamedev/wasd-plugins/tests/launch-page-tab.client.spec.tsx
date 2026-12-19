// @vitest-environment jsdom
/**
 * The Launch page tab's page: a live game's page as the site shows it, under a bar with Reload, the page's address, and
 * Open launch page; the game's Web build playing in the site's frame, from the latest version or an earlier one; the page
 * before the first release; the site's page for a game taken down; the project's record while the site cannot be read;
 * and a new read on Reload, bound to the tab's refresh command, and after each change.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dateText, launchFolder, sizeText } from '../src/client/launch-view.ts'
import { LaunchPageTabTitle } from '../src/client/LaunchPageTab.tsx'
import { en } from '../src/client/locales.ts'
import { artHue, FRAME_ALLOW, FRAME_SANDBOX } from '../src/client/SitePage.tsx'
import type { WasdLaunchGame } from '../src/types.ts'
import { FOLDER, GAME, LIVE, PAGE_URL, renderLaunchTab, SESSION, t } from './launch-tab-fixture.client.tsx'

afterEach(() => { cleanup() })

const preview = renderLaunchTab

/** The page as the site shows it, without the controls under it. */
const page = () => within(screen.getByRole('region', { name: en['launch.tabTitle'] }))

async function press(name: string): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
}

const frame = (): HTMLIFrameElement | null => document.querySelector('iframe')

describe('Launch page tab', () => {
  it('reads nothing while hidden, and says so when the Session has no folder', () => {
    const { readPage } = preview({ cwd: FOLDER, visible: false })
    expect(document.body.textContent).toBe('')
    expect(readPage).not.toHaveBeenCalled()
    cleanup()
    preview()
    expect(screen.getByText(en['launch.noFolder'])).toBeTruthy()
  })

  it('reads the Workspace\'s folder when the Session names none', async () => {
    const { readPage } = preview({ workspace: FOLDER })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    expect(readPage).toHaveBeenCalledWith(FOLDER)
    expect(launchFolder('/games/a', '/games/b')).toBe('/games/a')
    expect(launchFolder(undefined, '/games/b')).toBe('/games/b')
    expect(launchFolder(undefined, undefined)).toBeUndefined()
  })

  it('shows a live game\'s page as the site does, and copies and opens its link', async () => {
    const { copyText, openPage } = preview({ cwd: FOLDER })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    expect(document.body.textContent).toContain('Explore / A game by you')
    expect(screen.getByText(GAME.description ?? '')).toBeTruthy()
    expect(page().queryByText(en['launch.site.privateLink'])).toBeNull()
    // The address as a browser's bar shows it.
    expect(screen.getByTitle(PAGE_URL).textContent).toBe('site.test/games/neon-drift-ab12')
    // The player with the game's picture, the latest version under it, and its Web build's size.
    expect(document.querySelector(`img[src="${GAME.imageUrl}"]`)).toBeTruthy()
    expect(document.querySelector(`img[src="${GAME.animationUrl}"]`)).toBeTruthy()
    expect(screen.getByText('Version 3 · Dec 3, 2026')).toBeTruthy()
    expect(screen.getByText('42.3 MB')).toBeTruthy()
    // Install with the builds that passed the malware scan.
    expect(screen.getByText(en['launch.site.install'])).toBeTruthy()
    expect(page().getByText(en['desktop.windows'])).toBeTruthy()
    expect(screen.getByText('78.0 MB')).toBeTruthy()
    expect(page().queryByText(en['desktop.macos'])).toBeNull()
    expect(screen.getByRole('heading', { name: '4 comments' })).toBeTruthy()
    // The releases, newest first, with their labels and notes.
    expect(screen.getByText('3 versions')).toBeTruthy()
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual(['Version 3', 'Version 2', 'Version 1'])
    expect(screen.getByText('03 / Dec 3, 2026')).toBeTruthy()
    expect(screen.getByText('01 / Nov 9, 2026')).toBeTruthy()
    expect(screen.getByText(en['launch.site.latest'])).toBeTruthy()
    expect(screen.getByText(en['launch.site.desktopOnly'])).toBeTruthy()
    expect(screen.getByText('Faster cars at night.')).toBeTruthy()
    await press(en['launch.site.copyLink'])
    expect(copyText).toHaveBeenCalledWith(PAGE_URL)
    expect(screen.getByRole('button', { name: en['launch.copied'] })).toBeTruthy()
    await press(en['launch.openPage'])
    expect(openPage).toHaveBeenCalledWith(SESSION, PAGE_URL)
  })

  it('plays the latest Web build in the site\'s frame, an earlier version from its row, and stops', async () => {
    preview({ cwd: FOLDER })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    await press('Play Neon Drift')
    expect(frame()?.getAttribute('src')).toBe('https://games.test/neon/3/index.html')
    expect(frame()?.getAttribute('sandbox')).toBe(FRAME_SANDBOX)
    expect(frame()?.getAttribute('allow')).toBe(FRAME_ALLOW)
    expect(frame()?.title).toBe('Neon Drift')
    expect(screen.getByText(en['launch.site.playing'])).toBeTruthy()
    // The desktop-only version has no Play.
    expect(screen.queryByRole('button', { name: 'Play version 2' })).toBeNull()
    await press('Play version 1')
    expect(frame()?.getAttribute('src')).toBe('https://games.test/neon/1/index.html')
    expect(screen.getByText('Version 1 · Nov 9, 2026')).toBeTruthy()
    expect(screen.getByText('28.6 MB')).toBeTruthy()
    await press(en['launch.site.stop'])
    expect(frame()).toBeNull()
    expect(screen.getByRole('button', { name: 'Play Neon Drift, version 1' })).toBeTruthy()
  })

  it('shows a private game\'s label, and its title on the site\'s gradient without a picture', async () => {
    const bare: WasdLaunchGame = { title: 'Neon Drift', url: PAGE_URL, visibility: 'private', version: 3, releases: GAME.releases ?? [] }
    preview({ cwd: FOLDER, reads: [{ view: { state: 'published', game: bare, source: { kind: 'site' }, releasing: false } }] })
    await page().findByText(en['launch.site.privateLink'])
    // The site picks the gradient from the CRC-32 of the title's UTF-8 bytes, as Python's zlib.crc32 computes it.
    expect(document.querySelector('[data-hue]')?.getAttribute('data-hue')).toBe('2')
    expect([artHue('Neon Drift'), artHue('霓虹漂移'), artHue('A')]).toEqual([2, 0, 3])
    expect(screen.queryByText(en['launch.site.install'])).toBeNull()
    expect(screen.getByRole('heading', { name: en['launch.site.comments'] })).toBeTruthy()
    expect(screen.getByText(en['launch.site.noComments'])).toBeTruthy()
  })

  it('shows how the page will look before the first release, and that the game left the site before', async () => {
    preview({ cwd: FOLDER, reads: [{ view: { state: 'unpublished', title: 'Neon Drift', releasing: false } }] })
    await screen.findByText(en['launch.previewDraft'])
    expect(screen.getByRole('heading', { level: 1, name: 'Neon Drift' })).toBeTruthy()
    expect(screen.getByText(en['launch.site.noReleases'])).toBeTruthy()
    expect(screen.getByText(en['launch.noAddress'])).toBeTruthy()
    expect(screen.getByRole('button', { name: en['launch.openPage'] }).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('button', { name: en['launch.site.copyLink'] })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Play Neon Drift' })).toBeNull()
    cleanup()
    preview({ cwd: FOLDER, reads: [{ view: { state: 'unpublished', removed: 'Neon Drift', releasing: true } }] })
    await page().findByText(t('launch.removed', { title: 'Neon Drift' }))
    expect(screen.getByRole('heading', { level: 1, name: en['launch.site.untitled'] })).toBeTruthy()
  })

  it('shows the site\'s page for a game WASD Engine took down', async () => {
    preview({ cwd: FOLDER, reads: [{ view: { state: 'taken-down', title: 'Neon Drift' } }] })
    await screen.findByText(t('launch.takenDown', { title: 'Neon Drift' }))
    expect(screen.getByRole('heading', { level: 1, name: en['launch.site.takenDownTitle'] })).toBeTruthy()
    expect(screen.getByText(en['launch.site.lookingTitle'])).toBeTruthy()
  })

  it('says when the page shows the project\'s record', async () => {
    const recorded: WasdLaunchGame = { title: 'Neon Drift', url: PAGE_URL, visibility: 'private', version: 3 }
    preview({ cwd: FOLDER, reads: [{ view: { state: 'published', game: recorded, source: { kind: 'signed-out' }, releasing: false } }] })
    await screen.findByText(en['launch.signedOut'])
    expect(screen.getByText('Version 3 is live.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Play Neon Drift' })).toBeNull()
    cleanup()
    const source = { kind: 'unreachable', message: 'The site did not answer.' } as const
    preview({ cwd: FOLDER, reads: [{ view: { state: 'published', game: recorded, source, releasing: false } }] })
    await screen.findByText(t('launch.unreachable', { message: 'The site did not answer.' }))
  })

  it('reads the page again on Reload, after each launch page change, and after a failed read on Try again', async () => {
    const { readPage, refresh, revision, bindCommands } = preview({
      cwd: FOLDER,
      reads: [{ error: 'The Host is not reachable.' }, { view: { state: 'unpublished', releasing: true } }, { view: LIVE }],
    })
    await screen.findByText('Could not read the launch page. The Host is not reachable.')
    await press(en['launch.retry'])
    await screen.findByText(en['launch.releasing'])
    act(() => { revision.set(revision.getSnapshot() + 1) })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    await press(en['launch.reload'])
    expect(refresh).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => { expect(readPage).toHaveBeenCalledTimes(4) })
    // The tab's refresh command reads the page again, as Reload does.
    expect(bindCommands).toHaveBeenCalledWith({ refresh })
  })

  it('writes sizes and dates as the site does', () => {
    expect(sizeText(512, t)).toBe('1 KB')
    expect(sizeText(740 * 1024, t)).toBe('740 KB')
    expect(sizeText(1023.6 * 1024, t)).toBe('1.0 MB')
    expect(sizeText(99.96 * 1024 * 1024, t)).toBe('100 MB')
    expect(sizeText(310 * 1024 * 1024, t)).toBe('310 MB')
    expect(sizeText(999.6 * 1024 * 1024, t)).toBe('1.0 GB')
    expect(sizeText(1.1 * 1024 ** 3, t)).toBe('1.1 GB')
    expect(dateText('2026-11-09T10:00:00Z', t)).toBe('Nov 9, 2026')
    expect(dateText('soon', t)).toBeUndefined()
  })

  it('names the tab in its chip', () => {
    render(<LaunchPageTabTitle t={t} />)
    expect(screen.getByText(en['launch.tabTitle'])).toBeTruthy()
  })
})
