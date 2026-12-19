// @vitest-environment jsdom
/**
 * The account's dialogs: Continue a game, which opens a game this computer holds, downloads one it lacks, or restores a
 * deleted one, one at a time also after the dialog closes, and which the Create game project dialog offers while the
 * account backs up games; and the dialog that asks before it downloads and opens a read-only copy of a game that a
 * Desktop link names.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { fileSizeText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContinueButton, ContinueDialog, CopyDialog } from '../src/client/AccountDialogs.tsx'
import { ContinueGames, type ContinueDependencies } from '../src/client/continue.ts'
import { CopyLinks, copyLinkProject, type CopyDependencies, type DesktopCopyLinks } from '../src/client/copy-links.ts'
import { en } from '../src/client/locales.ts'
import type { Outcome } from '../src/client/model.ts'
import type { AccountProjectView, AccountProjectsView, BackupSettingsView, DownloadedProjectView, ProjectId, VersionId } from '../src/types.ts'
import { SIGNED_IN } from './support.client.ts'

const t = makeTranslate(en)

afterEach(cleanup)

const LATEST = { id: brandString<VersionId>('v9'), label: 'Boss fight', createdAt: Date.now() - 60 * 60_000, deviceName: 'Laptop' }

function game(name: string, overrides: Partial<AccountProjectView> = {}): AccountProjectView {
  return {
    id: brandString<ProjectId>(`id-${name}`), name, bytes: 3 * 1024 * 1024, latest: LATEST, directory: null, deletedAt: null, purgeAt: null,
    waiting: [], ...overrides,
  }
}

describe('Continue a game', () => {
  function bench(view: AccountProjectsView, overrides: Partial<ContinueDependencies> = {}) {
    const dependencies = {
      accountProjects: vi.fn(async (): Promise<Outcome<AccountProjectsView>> => ({ ok: true, value: view })),
      backupSettings: vi.fn(async (): Promise<Outcome<BackupSettingsView>> => ({ ok: true, value: SIGNED_IN })),
      gamesFolder: vi.fn(async (): Promise<string | undefined> => '/Users/me/Documents/WASD Engine'),
      download: vi.fn(async (projectId: string): Promise<Outcome<DownloadedProjectView>> => ({ ok: true, value: { directory: `/games/${projectId}`, workspaceId: brandString<WorkspaceId>('workspace-9') } })),
      restoreBackup: vi.fn(async (): Promise<Outcome<null>> => ({ ok: true, value: null })),
      workspaceOf: vi.fn(async () => brandString<WorkspaceId>('workspace-1')),
      openWorkspace: vi.fn(async () => {}),
      ...overrides,
    }
    const games = new ContinueGames(dependencies)
    render(
      <ContinueDialog
        useContinue={bindSnapshotSelector(games.state)}
        close={() => { games.close() }}
        reload={() => { games.reload() }}
        openHere={(projectId, directory) => { games.openHere(projectId, directory) }}
        download={(projectId) => { games.download(projectId) }}
        restore={(projectId) => { games.restore(projectId) }}
        t={t}
      />,
    )
    return { games, dependencies }
  }

  async function openDialog(games: ContinueGames): Promise<HTMLElement> {
    act(() => { games.open() })
    return await screen.findByRole('dialog', { name: en['continue.title'] })
  }

  function row(name: string): HTMLElement {
    const item = screen.getByText(name).closest('li')
    if (!(item instanceof HTMLElement)) throw new Error(`no row for ${name}`)
    return item
  }

  it('lists the account\'s games with their latest version, where each is, and the changes other computers have not uploaded', async () => {
    const { games } = bench({
      signedIn: true,
      projects: [
        game('Cube', { directory: '/games/cube' }),
        game('Racer', { waiting: [{ deviceName: 'Desk', bytes: 2048, since: Date.now() - 2 * 60 * 60_000 }] }),
        game('Old', { deletedAt: Date.now(), purgeAt: new Date(2027, 0, 10).getTime(), latest: null }),
      ],
    })
    await openDialog(games)
    await screen.findByText('Cube')
    expect(row('Cube').textContent).toContain(en['continue.here'])
    expect(row('Cube').textContent).toContain('“Boss fight”, 1 hour ago on “Laptop”')
    expect(within(row('Cube')).getByRole('button', { name: en['continue.open'] })).toBeTruthy()
    expect(row('Racer').textContent).toContain(`“Desk” has ${fileSizeText(2048)} of changes from 2 hours ago that haven't uploaded.`)
    expect(within(row('Racer')).getByRole('button', { name: en['continue.download'] })).toBeTruthy()
    expect(within(row('Old')).getByRole('button', { name: en['continue.restore'] })).toBeTruthy()
  })

  it('opens a game this computer holds in its Workspace and closes', async () => {
    const { games, dependencies } = bench({ signedIn: true, projects: [game('Cube', { directory: '/games/cube' })] })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.open'] })) })
    expect(dependencies.workspaceOf).toHaveBeenCalledWith('/games/cube')
    expect(dependencies.openWorkspace).toHaveBeenCalledWith('workspace-1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('downloads a game into the games folder, opens it, and closes', async () => {
    const { games, dependencies } = bench({ signedIn: true, projects: [game('Racer')] })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.download'] })) })
    expect(dependencies.download).toHaveBeenCalledWith('id-Racer', '/Users/me/Documents/WASD Engine')
    expect(dependencies.openWorkspace).toHaveBeenCalledWith('workspace-9')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says why a download failed on the game\'s row and keeps the dialog open', async () => {
    const download = vi.fn(async (): Promise<Outcome<DownloadedProjectView>> => ({ ok: false, code: 'projectHistory/no-space', message: 'no space' }))
    const { games } = bench({ signedIn: true, projects: [game('Racer')] }, { download })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.download'] })) })
    expect(within(row('Racer')).getByRole('alert').textContent).toBe(en['continue.noSpace'])
    cleanup()
    const noFolder = bench({ signedIn: true, projects: [game('Racer')] }, { gamesFolder: async () => undefined })
    await openDialog(noFolder.games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.download'] })) })
    expect(screen.getByRole('alert').textContent).toBe(en['continue.noFolder'])
    expect(noFolder.dependencies.download).not.toHaveBeenCalled()
  })

  it('keeps a download running after the dialog closes and shows it running when the dialog opens again, so it starts once', async () => {
    const downloaded = Promise.withResolvers<Outcome<DownloadedProjectView>>()
    const download = vi.fn(async (): Promise<Outcome<DownloadedProjectView>> => await downloaded.promise)
    const { games, dependencies } = bench({ signedIn: true, projects: [game('Racer'), game('Cube', { directory: '/games/cube' })] }, { download })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.download'] })) })
    expect(within(row('Racer')).getByRole('button', { name: en['continue.downloading'] })).toHaveProperty('disabled', true)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['continue.close'] })) })
    expect(screen.queryByRole('dialog')).toBeNull()

    await openDialog(games)
    await screen.findByText('Racer')
    expect(within(row('Racer')).getByRole('button', { name: en['continue.downloading'] })).toHaveProperty('disabled', true)
    expect(within(row('Cube')).getByRole('button', { name: en['continue.open'] })).toHaveProperty('disabled', true)
    act(() => { games.download('id-Racer') })
    expect(download).toHaveBeenCalledOnce()

    await act(async () => { downloaded.resolve({ ok: true, value: { directory: '/games/Racer', workspaceId: brandString<WorkspaceId>('workspace-9') } }) })
    expect(dependencies.openWorkspace).toHaveBeenCalledWith('workspace-9')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says why a download failed while the dialog was closed once it opens again, until it closes', async () => {
    const downloaded = Promise.withResolvers<Outcome<DownloadedProjectView>>()
    const download = vi.fn(async (): Promise<Outcome<DownloadedProjectView>> => await downloaded.promise)
    const { games } = bench({ signedIn: true, projects: [game('Racer')] }, { download })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.download'] })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['continue.close'] })) })
    await act(async () => { downloaded.resolve({ ok: false, code: 'projectHistory/no-space', message: 'no space' }) })

    await openDialog(games)
    await screen.findByText('Racer')
    expect(within(row('Racer')).getByRole('alert').textContent).toBe(en['continue.noSpace'])
    expect(within(row('Racer')).getByRole('button', { name: en['continue.download'] })).toHaveProperty('disabled', false)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['continue.close'] })) })
    await openDialog(games)
    await screen.findByText('Racer')
    expect(within(row('Racer')).queryByRole('alert')).toBeNull()
  })

  it('restores a deleted game and reads the list again', async () => {
    const { games, dependencies } = bench({ signedIn: true, projects: [game('Old', { deletedAt: 1, purgeAt: Date.now() + 86_400_000 })] })
    await openDialog(games)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: en['continue.restore'] })) })
    expect(dependencies.restoreBackup).toHaveBeenCalledWith('id-Old')
    await vi.waitFor(() => { expect(dependencies.accountProjects).toHaveBeenCalledTimes(2) })
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('says when no account is signed in or the account backs up no games, and offers to read the list again after a failure', async () => {
    const signedOut = bench({ signedIn: false, projects: [] })
    await openDialog(signedOut.games)
    expect(await screen.findByText(en['continue.signedOut'])).toBeTruthy()
    cleanup()
    const empty = bench({ signedIn: true, projects: [] })
    await openDialog(empty.games)
    expect(await screen.findByText(en['continue.empty'])).toBeTruthy()
    cleanup()
    const failing = bench({ signedIn: true, projects: [] }, { accountProjects: vi.fn(async (): Promise<Outcome<AccountProjectsView>> => ({ ok: false, code: 'failed', message: 'Offline.' })) })
    await openDialog(failing.games)
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn\'t load your games. Offline.')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['project.retry'] })) })
    expect(failing.dependencies.accountProjects).toHaveBeenCalledTimes(2)
  })

  it('is offered in the Create game project dialog while the account backs up games, and leaves that dialog for its own', async () => {
    const backupSettings = vi.fn(async (): Promise<Outcome<BackupSettingsView>> => ({ ok: true, value: SIGNED_IN }))
    const { games } = bench({ signedIn: true, projects: [] }, { backupSettings })
    const close = vi.fn()
    const openContinue = vi.fn(() => { games.open() })
    const useOffer = bindSnapshotSelector(games.offer)
    const readOffer = (): void => { games.readOffer() }
    const { rerender } = render(
      <ContinueButton close={close} busy={false} useOffer={useOffer} readOffer={readOffer} openContinue={openContinue} t={t} />,
    )
    await vi.waitFor(() => { expect(screen.getByRole('button', { name: en['continue.button'] })).toBeTruthy() })
    expect(backupSettings).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: en['continue.button'] }))
    expect(close).toHaveBeenCalledOnce()
    expect(openContinue).toHaveBeenCalledOnce()
    // An account that backs up nothing is not offered it.
    backupSettings.mockResolvedValueOnce({ ok: true, value: { ...SIGNED_IN, usedBytes: 0 } })
    act(() => { games.readOffer() })
    await vi.waitFor(() => { expect(screen.queryByRole('button', { name: en['continue.button'] })).toBeNull() })
    rerender(<></>)
  })
})

describe('read-only copy dialog', () => {
  const FIRST = '0b9c7a52-3f1e-4c8d-9a6b-2e5f7d1c4a90'
  const SECOND = '5d2e8f41-7a3b-4c6d-8e9f-0a1b2c3d4e5f'

  /** Desktop links that wait until taken, and the listeners told when more arrive. */
  function desktopLinks(...waiting: string[]) {
    const listeners = new Set<() => void>()
    const takePlaytests = vi.fn(async () => waiting.splice(0))
    const links: DesktopCopyLinks = {
      takePlaytests,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }
    const arrive = (...more: string[]): void => {
      waiting.push(...more)
      for (const listener of listeners) listener()
    }
    return { links, takePlaytests, arrive, listeners }
  }

  function copies(downloadCopy: CopyDependencies['downloadCopy'] = async () => ({ ok: true, value: { directory: '/games/Space Frogs', workspaceId: brandString<WorkspaceId>('workspace-copy') } })) {
    const dependencies = {
      gamesFolder: vi.fn(async (): Promise<string | undefined> => '/Users/me/Documents/WASD Engine'),
      downloadCopy: vi.fn(downloadCopy),
      openWorkspace: vi.fn(async (_workspaceId: string) => {}),
      warn: vi.fn(),
    }
    const controller = new CopyLinks(dependencies)
    const open = (): void => { controller.open() }
    const close = (): void => { controller.close() }
    const show = () => render(<CopyDialog useCopy={bindSnapshotSelector(controller.state)} open={open} close={close} t={t} />)
    return { controller, dependencies, show }
  }

  it('reads the project of a read-only copy link and nothing else', () => {
    expect(copyLinkProject(`wasdengine://playtest/${FIRST}`)).toBe(FIRST)
    expect(copyLinkProject(`wasdengine://play/${FIRST}`)).toBeUndefined()
    expect(copyLinkProject('wasdengine://playtest/not-a-project')).toBeUndefined()
    expect(copyLinkProject(`wasdengine://playtest/${FIRST.toUpperCase()}`)).toBeUndefined()
    expect(copyLinkProject('not a link')).toBeUndefined()
  })

  it('asks before it downloads a linked game into the games folder, then opens it and shows the next link', async () => {
    const { controller, dependencies, show } = copies()
    const { links, takePlaytests, arrive } = desktopLinks(`wasdengine://playtest/${FIRST}`)
    const stop = controller.follow(links)
    await vi.waitFor(() => { expect(controller.state.getSnapshot().projectId).toBe(FIRST) })
    // A link for the game shown, or for one that already waits, shows once.
    arrive(`wasdengine://playtest/${SECOND}`, `wasdengine://playtest/${FIRST}`, `wasdengine://playtest/${SECOND}`)
    await vi.waitFor(() => { expect(takePlaytests).toHaveBeenCalledTimes(2) })
    show()
    const dialog = screen.getByRole('dialog', { name: en['copy.title'] })
    expect(dialog.textContent).toContain(en['copy.details'])
    expect(dependencies.downloadCopy).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en['copy.open'] })) })
    await vi.waitFor(() => { expect(dependencies.openWorkspace).toHaveBeenCalledWith('workspace-copy') })
    expect(dependencies.downloadCopy).toHaveBeenCalledWith(FIRST, '/Users/me/Documents/WASD Engine')
    expect(controller.state.getSnapshot()).toEqual({ projectId: SECOND, working: false, failed: undefined })
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en['confirm.cancel'] })) })
    expect(controller.state.getSnapshot().projectId).toBeUndefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(dependencies.downloadCopy).toHaveBeenCalledTimes(1)
    stop()
  })

  it('says why a copy failed and keeps the dialog open', async () => {
    const answers: Outcome<DownloadedProjectView>[] = [
      { ok: false, code: 'projectHistory/not-found', message: 'No such project.' },
      { ok: false, code: 'projectHistory/signed-out', message: 'Sign in.' },
      { ok: false, code: 'projectHistory/no-space', message: 'The disk is full.' },
    ]
    const { controller, show } = copies(async () => answers.shift() ?? { ok: false, code: 'projectHistory/account', message: 'Try again.' })
    const { links } = desktopLinks(`wasdengine://playtest/${FIRST}`)
    controller.follow(links)
    await vi.waitFor(() => { expect(controller.state.getSnapshot().projectId).toBe(FIRST) })
    show()
    for (const text of [en['copy.notFound'], en['copy.signedOut'], en['continue.noSpace'], 'Something went wrong. Try again.']) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['copy.open'] })) })
      await vi.waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(text) })
      expect(screen.getByRole('dialog', { name: en['copy.title'] })).toBeTruthy()
    }
  })

  it('says when the Host names no folder for games', async () => {
    const { controller, dependencies, show } = copies()
    dependencies.gamesFolder.mockResolvedValue(undefined)
    controller.follow(desktopLinks(`wasdengine://playtest/${FIRST}`).links)
    await vi.waitFor(() => { expect(controller.state.getSnapshot().projectId).toBe(FIRST) })
    show()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['copy.open'] })) })
    await vi.waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['continue.noFolder']) })
    expect(dependencies.downloadCopy).not.toHaveBeenCalled()
  })

  it('stops following links when told, and follows none outside the Desktop app', async () => {
    const { controller, dependencies } = copies()
    const { links, takePlaytests, arrive, listeners } = desktopLinks()
    const stop = controller.follow(links)
    await vi.waitFor(() => { expect(takePlaytests).toHaveBeenCalledTimes(1) })
    stop()
    expect(listeners.size).toBe(0)
    arrive(`wasdengine://playtest/${FIRST}`)
    expect(takePlaytests).toHaveBeenCalledTimes(1)
    expect(controller.state.getSnapshot().projectId).toBeUndefined()
    controller.follow(undefined)()
    takePlaytests.mockRejectedValueOnce(new Error('the app is closing'))
    const again = controller.follow(links)
    await vi.waitFor(() => { expect(dependencies.warn).toHaveBeenCalledWith('project-history: read-only copy links could not be taken', expect.any(Error)) })
    again()
  })
})
