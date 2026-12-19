// @vitest-environment jsdom
/**
 * The backup card: the action each backup state offers, the failure an action reports, the account's storage, and
 * Delete backup, which asks first; nothing turns backups off.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { fileSizeText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupCard } from '../src/client/BackupCard.tsx'
import { en } from '../src/client/locales.ts'
import type { BackupSettingsView, SyncView, VersionId } from '../src/types.ts'
import { DIRECTORY, PROJECT, SIGNED_IN, projectStatus, scriptedOperations } from './support.client.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const t = makeTranslate(en)
const LATEST = { id: brandString<VersionId>('v9'), label: 'Boss fight', createdAt: 0, deviceName: 'Laptop' }

afterEach(cleanup)

function renderCard(sync: SyncView, settings: BackupSettingsView | undefined = SIGNED_IN, projectId: typeof PROJECT | null = PROJECT) {
  const operations = scriptedOperations()
  const status = projectStatus(sync, { projectId })
  render(<BackupCard status={status} settings={settings} operations={operations} t={t} />)
  return { operations }
}

async function press(name: string, scope: HTMLElement = document.body): Promise<void> {
  await act(async () => { fireEvent.click(within(scope).getByRole('button', { name })) })
}

describe('backup card', () => {
  it('shows a backed-up game with the account\'s storage, and no switch or button that turns backups off', () => {
    renderCard({ state: 'up-to-date' })
    expect(screen.getByRole('status').textContent).toBe(en['sync.upToDate'])
    expect(screen.getByText(`${fileSizeText(SIGNED_IN.usedBytes)} of ${fileSizeText(SIGNED_IN.quotaBytes)} used`)).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([en['sync.deleteBackup']])
  })

  it('offers no action to a signed-out account', () => {
    renderCard({ state: 'signed-out' }, { ...SIGNED_IN, signedIn: false })
    expect(screen.getByRole('status').textContent).toBe(en['sync.signedOut'])
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('offers to keep mine, use theirs, or combine a game changed on two computers, and names the files a combine cannot join', async () => {
    const { operations } = renderCard({ state: 'diverged', latest: LATEST, canCombine: true })
    expect(screen.getByText('The files here change to the version from “Laptop”.')).toBeTruthy()
    expect(screen.getByText(en['sync.keepMineHint'])).toBeTruthy()
    operations.resolve.mockResolvedValueOnce({ ok: false, code: 'projectHistory/conflict', message: 'conflict', paths: ['main.tscn'] })
    await press(en['sync.combine'])
    expect(operations.resolve).toHaveBeenCalledWith(DIRECTORY, 'combine')
    expect(screen.getByRole('alert').textContent).toBe(en['error.combineConflict'].replace('{files}', 'main.tscn'))
    await press(en['sync.keepMine'])
    expect(operations.resolve).toHaveBeenLastCalledWith(DIRECTORY, 'keep-mine')
    expect(screen.queryByRole('alert')).toBeNull()
    cleanup()
    renderCard({ state: 'diverged', latest: LATEST, canCombine: false })
    expect(screen.queryByRole('button', { name: en['sync.combine'] })).toBeNull()
    expect(screen.getByRole('button', { name: en['sync.useLatest'] })).toBeTruthy()
  })

  it('continues here a game another computer holds, updates to a newer version, and backs up another account\'s game as mine', async () => {
    const held = renderCard({ state: 'held-elsewhere', holder: { deviceName: 'Laptop', activeAt: 0 } })
    await press(en['sync.takeOver'])
    expect(held.operations.takeOver).toHaveBeenCalledWith(DIRECTORY)
    cleanup()
    const newer = renderCard({ state: 'newer', latest: LATEST })
    await press(en['sync.updateNow'])
    expect(newer.operations.syncNow).toHaveBeenCalledWith(DIRECTORY)
    cleanup()
    const other = renderCard({ state: 'other-account' })
    await press(en['sync.backUpAsMine'])
    expect(other.operations.backUpAsMine).toHaveBeenCalledWith(DIRECTORY)
  })

  it('restores a deleted backup while the account\'s trash holds it, and backs the game up again once it is purged', async () => {
    const purgeAt = new Date(2027, 0, 10).getTime()
    const trashed = renderCard({ state: 'deleted', purgeAt })
    await press(en['sync.restoreBackup'])
    expect(trashed.operations.trashBackup).toHaveBeenCalledWith(DIRECTORY, PROJECT, false)
    cleanup()
    const purged = renderCard({ state: 'deleted' })
    await press(en['sync.backUpAgain'])
    expect(purged.operations.backUpAgain).toHaveBeenCalledWith(DIRECTORY)
  })

  it('tries a failed backup again, and shows the storage use, unfinished uploads included, when the storage is full', async () => {
    const pendingBytes = 4 * 1024 ** 3
    const { operations } = renderCard({ state: 'error', error: 'storage-full' }, { ...SIGNED_IN, pendingBytes })
    expect(screen.getByRole('status').textContent).toBe(en['sync.error.storage-full'])
    expect(screen.getByText(`${fileSizeText(SIGNED_IN.usedBytes + pendingBytes)} of ${fileSizeText(SIGNED_IN.quotaBytes)} used`)).toBeTruthy()
    await press(en['sync.retry'])
    expect(operations.syncNow).toHaveBeenCalledWith(DIRECTORY)
  })

  it('deletes a game\'s backup after the user confirms', async () => {
    const { operations } = renderCard({ state: 'up-to-date' })
    await press(en['sync.deleteBackup'])
    await press(en['confirm.cancel'], screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await press(en['sync.deleteBackup'])
    const dialog = screen.getByRole('dialog', { name: en['sync.deleteTitle'] })
    expect(operations.trashBackup).not.toHaveBeenCalled()
    await press(en['sync.delete'], dialog)
    expect(operations.trashBackup).toHaveBeenCalledWith(DIRECTORY, PROJECT, true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers no Delete backup for a game the account lacks', () => {
    renderCard({ state: 'uploading', waitingBytes: 10 }, SIGNED_IN, null)
    expect(screen.queryByRole('button', { name: en['sync.deleteBackup'] })).toBeNull()
  })
})
