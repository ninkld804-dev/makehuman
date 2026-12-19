// @vitest-environment jsdom
/**
 * What a Session's conversation shows of its game's history: the History button, which names the backup state and
 * opens the History tab, and the banner above the message box, which a user can dismiss for that state of that game.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en } from '../src/client/locales.ts'
import { HistoryButton, SyncBanner } from '../src/client/SessionViews.tsx'
import type { StatusEntry } from '../src/client/statuses.ts'
import { DIRECTORY, SESSION, projectStatus, statusStores, useSessionsIn, useWorkspacesAt } from './support.client.ts'

const t = makeTranslate(en)

afterEach(cleanup)

function entry(status = projectStatus()): StatusEntry {
  return { status, failed: undefined }
}

/** The History button of {@link SESSION}, whose Session runs in `directory`, or in no folder. */
function historyButton(directory: string | undefined, useStatus: ReturnType<typeof statusStores>['useStatus'], openHistory: () => void) {
  return (
    <HistoryButton
      sessionId={SESSION}
      useSessions={useSessionsIn(directory)}
      useWorkspaces={useWorkspacesAt()}
      useStatus={useStatus}
      openHistory={openHistory}
      t={t}
    />
  )
}

describe('History button', () => {
  it('names the backup state and opens the History tab', () => {
    const openHistory = vi.fn()
    const statuses = statusStores({ [DIRECTORY]: entry(projectStatus({ state: 'held-elsewhere', holder: { deviceName: 'Laptop', activeAt: 0 } })) })
    render(historyButton(DIRECTORY, statuses.useStatus, openHistory))
    const button = screen.getByRole('button', { name: 'History: open on another computer' })
    fireEvent.click(button)
    expect(openHistory).toHaveBeenCalledOnce()
    act(() => { statuses.store(DIRECTORY).set(entry(projectStatus({ state: 'signed-out' }))) })
    expect(screen.getByRole('button', { name: en['button.label'] })).toBeTruthy()
  })

  it('shows only for a folder that keeps versions', () => {
    const statuses = statusStores({ [DIRECTORY]: entry(projectStatus({ state: 'off' }, { history: 'not-a-project' })) })
    render(historyButton(DIRECTORY, statuses.useStatus, vi.fn()))
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    render(historyButton(undefined, statuses.useStatus, vi.fn()))
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('backup banner', () => {
  function renderBanner(initial: StatusEntry) {
    const statuses = statusStores({ [DIRECTORY]: initial })
    const dismissed = createSnapshotStore<ReadonlySet<string>>(new Set(), { flush: 'sync' })
    const dismiss = vi.fn((key: string) => { dismissed.set(new Set([...dismissed.getSnapshot(), key])) })
    const openHistory = vi.fn()
    render(
      <SyncBanner
        sessionId={SESSION}
        useSessions={useSessionsIn(DIRECTORY)}
        useWorkspaces={useWorkspacesAt()}
        useStatus={statuses.useStatus}
        useDismissed={bindSnapshotSelector(dismissed)}
        openHistory={openHistory}
        dismiss={dismiss}
        t={t}
      />,
    )
    return { statuses, openHistory, dismiss }
  }

  it('says the game is open on another computer, opens History, and stays away for that computer once dismissed', () => {
    const { statuses, openHistory, dismiss } = renderBanner(entry(projectStatus({ state: 'held-elsewhere', holder: { deviceName: 'Laptop', activeAt: 0 } })))
    expect(screen.getByRole('status').textContent).toContain('This game is open on “Laptop”. Sending a message continues it here.')
    fireEvent.click(screen.getByRole('button', { name: en['banner.open'] }))
    expect(openHistory).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: en['banner.dismiss'] }))
    expect(dismiss).toHaveBeenCalledOnce()
    expect(screen.queryByRole('status')).toBeNull()
    // The same game held by another computer raises the banner again.
    act(() => { statuses.store(DIRECTORY).set(entry(projectStatus({ state: 'held-elsewhere', holder: { deviceName: 'Desk', activeAt: 0 } }))) })
    expect(screen.getByRole('status').textContent).toContain('“Desk”')
  })

  it('raises nothing for a game that needs nothing of the user', () => {
    const { statuses } = renderBanner(entry(projectStatus({ state: 'up-to-date' })))
    expect(screen.queryByRole('status')).toBeNull()
    act(() => { statuses.store(DIRECTORY).set(entry(projectStatus({ state: 'error', error: 'storage-full' }))) })
    expect(screen.getByRole('status').textContent).toContain(en['banner.storageFull'])
  })
})
