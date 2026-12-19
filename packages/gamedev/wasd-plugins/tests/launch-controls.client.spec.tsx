// @vitest-environment jsdom
/**
 * The Launch page tab's controls, in a bar under the page: before a game's first release, the two ways to publish it,
 * whose buttons ask the Session's agent; a live game's choice between Explore and a private link, which changes only once
 * the user confirms and shows its result in the page above, and why a change did not happen; the choice closed while the
 * page is the project's record or a release runs; the latest version's builds, out of the way while the user confirms a
 * change; and a request for a new version.
 */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'
import type { WasdLaunchGame } from '../src/types.ts'
import { FOLDER, GAME, LIVE, PAGE_URL, renderLaunchTab, SESSION, t } from './launch-tab-fixture.client.tsx'

afterEach(() => { cleanup() })

/** The bar of controls. */
const bar = () => within(screen.getByRole('region', { name: en['launch.controls'] }))

/** Wait until the page was read and the bar of controls shows the text. */
async function barShows(text: string): Promise<void> {
  await within(await screen.findByRole('region', { name: en['launch.controls'] })).findByText(text)
}

async function press(name: string): Promise<void> {
  await act(async () => { fireEvent.click(bar().getByRole('button', { name })) })
}

async function choose(name: string): Promise<void> {
  await act(async () => { fireEvent.click(bar().getByRole('radio', { name })) })
}

describe('Launch page controls', () => {
  it('keeps the controls in a bar under the page, and shows none while there is nothing to publish', async () => {
    renderLaunchTab({ cwd: FOLDER })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    const page = screen.getByRole('region', { name: en['launch.tabTitle'] })
    const controls = screen.getByRole('region', { name: en['launch.controls'] })
    expect(page.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(page.contains(controls)).toBe(false)
    cleanup()
    renderLaunchTab({ cwd: FOLDER, reads: [{ view: { state: 'no-project' } }] })
    await screen.findByText(en['launch.noProject'])
    expect(screen.queryByRole('region', { name: en['launch.controls'] })).toBeNull()
    cleanup()
    renderLaunchTab({ cwd: FOLDER, reads: [{ error: 'The Host is not reachable.' }] })
    await screen.findByText('Could not read the launch page. The Host is not reachable.')
    expect(screen.queryByRole('region', { name: en['launch.controls'] })).toBeNull()
  })

  it('offers the two ways to publish a game, and asks the Session\'s agent for the release the user chose', async () => {
    const { publish } = renderLaunchTab({ cwd: FOLDER, reads: [{ view: { state: 'unpublished', title: 'Neon Drift', releasing: false } }] })
    await barShows('Publish Neon Drift')
    expect(bar().getByRole('button', { name: en['share.confirmExplore'], description: en['launch.exploreHint'] })).toBeTruthy()
    expect(bar().getByRole('button', { name: en['share.confirmPrivate'], description: en['launch.privateHint'] })).toBeTruthy()
    await press(en['share.confirmPrivate'])
    expect(publish).toHaveBeenCalledWith(SESSION, 'private', 'linked')
    expect(bar().getByText(en['launch.asked'])).toBeTruthy()
    await press(en['share.confirmExplore'])
    expect(publish).toHaveBeenLastCalledWith(SESSION, 'public', 'linked')
  })

  it('says why the agent was not asked, and that a release is under way', async () => {
    renderLaunchTab({ cwd: FOLDER, publish: 'The Session is not open.', reads: [{ view: { state: 'unpublished', releasing: false } }] })
    await barShows(en['launch.publishTitle'])
    await press(en['share.confirmExplore'])
    expect(bar().getByRole('alert').textContent).toBe('Could not ask the agent. The Session is not open.')
    cleanup()
    renderLaunchTab({ cwd: FOLDER, reads: [{ view: { state: 'unpublished', title: 'Neon Drift', releasing: true } }] })
    await barShows(en['launch.releasing'])
    expect(bar().queryByRole('button')).toBeNull()
  })

  it('offers a new game for a game WASD Engine took down', async () => {
    const { publish } = renderLaunchTab({ cwd: FOLDER, reads: [{ view: { state: 'taken-down', title: 'Neon Drift' } }] })
    await barShows(en['launch.takenDownNew'])
    await press(en['share.confirmExplore'])
    expect(publish).toHaveBeenCalledWith(SESSION, 'public', 'new')
  })

  it('shows who can find a live game and its latest version\'s builds, and asks for a new version', async () => {
    const { publish } = renderLaunchTab({ cwd: FOLDER })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    expect(bar().getByRole('radiogroup', { name: en['launch.visibility'] })).toBeTruthy()
    expect(bar().getByRole('radio', { name: en['share.onExplore'], checked: true })).toBeTruthy()
    expect(bar().getByText(en['launch.exploreHint'])).toBeTruthy()
    expect(bar().getByText('Version 3')).toBeTruthy()
    const builds = within(bar().getByRole('list', { name: en['launch.latest'] }))
    expect(builds.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      `${en['share.web']}${en['launch.web']}`,
      `${en['desktop.windows']}${en['launch.downloadClean']}`,
      `${en['desktop.macos']}${en['launch.downloadPending']}`,
    ])
    await press(en['launch.releaseNew'])
    expect(publish).toHaveBeenCalledWith(SESSION, 'public', 'linked')
    expect(bar().getByText(en['launch.askedUpdate'])).toBeTruthy()
  })

  it('leaves out Plays in the browser when the latest version is desktop only', async () => {
    const desktop: WasdLaunchGame = { ...GAME, version: 2, releases: [{ version: 2, web: false, releasedAt: '2026-11-20T10:00:00Z' }] }
    renderLaunchTab({ cwd: FOLDER, reads: [{ view: { ...LIVE, game: desktop } }] })
    await barShows('Version 2')
    expect(bar().queryByText(en['launch.web'])).toBeNull()
  })

  it('makes a game private once the user confirms, and shows its new link in the page', async () => {
    const privateUrl = `${PAGE_URL}-k3v9q2x7m4p8`
    const { setVisibility } = renderLaunchTab({
      cwd: FOLDER,
      change: { ok: true, view: { ...LIVE, game: { ...GAME, url: privateUrl, visibility: 'private' } } },
    })
    await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
    await choose(en['share.isPrivate'])
    expect(bar().getByText(t('launch.confirmPrivate', { title: 'Neon Drift' }))).toBeTruthy()
    // The confirmation takes the builds' line, so the bar stays short.
    expect(bar().queryByRole('list', { name: en['launch.latest'] })).toBeNull()
    await press(en['share.cancel'])
    expect(bar().queryByText(t('launch.confirmPrivate', { title: 'Neon Drift' }))).toBeNull()
    expect(bar().getByRole('list', { name: en['launch.latest'] })).toBeTruthy()
    expect(bar().getByRole('radio', { name: en['share.onExplore'], checked: true })).toBeTruthy()
    expect(setVisibility).not.toHaveBeenCalled()
    await choose(en['share.isPrivate'])
    await press(en['launch.makePrivate'])
    expect(setVisibility).toHaveBeenCalledWith(FOLDER, 'private')
    expect(bar().getByText(t('launch.nowPrivate', { title: 'Neon Drift' }))).toBeTruthy()
    expect(bar().getByRole('radio', { name: en['share.isPrivate'], checked: true })).toBeTruthy()
    // The page above shows the change at once: the new link and the private label.
    expect(screen.getByTitle(privateUrl)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: en['launch.tabTitle'] })).getByText(en['launch.site.privateLink'])).toBeTruthy()
  })

  it('asks before putting a private game on Explore', async () => {
    const { setVisibility } = renderLaunchTab({
      cwd: FOLDER,
      reads: [{ view: { ...LIVE, game: { ...GAME, visibility: 'private' } } }],
      change: { ok: true, view: LIVE },
    })
    await barShows(en['launch.privateLiveHint'])
    await choose(en['share.onExplore'])
    expect(bar().getByText(t('launch.confirmPublic', { title: 'Neon Drift' }))).toBeTruthy()
    await press(en['share.confirmExplore'])
    expect(setVisibility).toHaveBeenCalledWith(FOLDER, 'public')
    expect(bar().getByText(t('launch.nowPublic', { title: 'Neon Drift' }))).toBeTruthy()
  })

  it('says why who can find the game did not change', async () => {
    const choosePrivate = async () => {
      await screen.findByRole('heading', { level: 1, name: 'Neon Drift' })
      await choose(en['share.isPrivate'])
      await press(en['launch.makePrivate'])
    }
    renderLaunchTab({ cwd: FOLDER, change: { ok: false, reason: 'releasing' } })
    await choosePrivate()
    expect(bar().getByRole('alert').textContent).toBe(en['launch.refusedReleasing'])
    expect(bar().getByRole('radio', { name: en['share.onExplore'], checked: true })).toBeTruthy()
    cleanup()
    renderLaunchTab({ cwd: FOLDER, change: { ok: false, reason: 'failed', message: 'WASD Engine could not change who can find the game: Too often today.' } })
    await choosePrivate()
    expect(bar().getByRole('alert').textContent).toBe('Nothing changed. WASD Engine could not change who can find the game: Too often today.')
  })

  it('closes the choice while the page is the project\'s record or a release runs', async () => {
    const recorded: WasdLaunchGame = { title: 'Neon Drift', url: PAGE_URL, visibility: 'private', version: 3 }
    renderLaunchTab({ cwd: FOLDER, reads: [{ view: { state: 'published', game: recorded, source: { kind: 'signed-out' }, releasing: false } }] })
    await screen.findByText(en['launch.signedOut'])
    expect(bar().getByRole('radio', { name: en['share.isPrivate'], checked: true })).toBeTruthy()
    for (const radio of bar().getAllByRole('radio')) expect(radio.hasAttribute('disabled')).toBe(true)
    expect(bar().queryByRole('list', { name: en['launch.latest'] })).toBeNull()
    cleanup()
    renderLaunchTab({ cwd: FOLDER, reads: [{ view: { ...LIVE, releasing: true } }] })
    await barShows(en['launch.releasingUpdate'])
    for (const radio of bar().getAllByRole('radio')) expect(radio.hasAttribute('disabled')).toBe(true)
    expect(bar().getByRole('button', { name: en['launch.releaseNew'] }).hasAttribute('disabled')).toBe(true)
  })
})
