// @vitest-environment jsdom
/**
 * The History tab: what it shows for a folder without versions, the versions by day, restoring a version or one file
 * and undoing a turn after the user confirms, the result in a toast, older pages, and reloads when versions change,
 * which list every version from the newest on and none that the project no longer has.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HistoryTab, HistoryTabTitle, type HistoryTabProps } from '../src/client/HistoryTab.tsx'
import { en } from '../src/client/locales.ts'
import type { Outcome } from '../src/client/model.ts'
import type { StatusEntry } from '../src/client/statuses.ts'
import type { HistoryPage, VersionView } from '../src/types.ts'
import {
  DIRECTORY, SESSION, projectStatus, scriptedOperations, statusStores, tabInfo, useSessionsIn, useWorkspacesAt, version,
} from './support.client.ts'

const t = makeTranslate(en)

afterEach(cleanup)

function renderTab(options: {
  readonly entry?: StatusEntry
  readonly visible?: boolean
  readonly cwd?: string | undefined
  readonly workspace?: string
  readonly operations?: ReturnType<typeof scriptedOperations>
} = {}) {
  const statuses = statusStores({ [DIRECTORY]: options.entry ?? { status: projectStatus(), failed: undefined } })
  const operations = options.operations ?? scriptedOperations()
  const props: HistoryTabProps = {
    ...operations,
    sessionId: SESSION,
    useSessions: useSessionsIn('cwd' in options ? options.cwd : DIRECTORY),
    useWorkspaces: useWorkspacesAt(options.workspace),
    useTabInfo: tabInfo(options.visible ?? true),
    useStatus: statuses.useStatus,
    t,
  }
  render(<HistoryTab {...props} />)
  return { operations, statuses }
}

async function press(name: string, within_: HTMLElement = document.body): Promise<void> {
  await act(async () => { fireEvent.click(within(within_).getByRole('button', { name })) })
}

/** The titles of the versions the tab lists, top to bottom. */
function titles(): string[] {
  return screen.queryAllByRole('listitem').map(row => row.querySelector('[title]')?.textContent ?? '')
}

/**
 * Agent turns titled by their ids, newest first, a second apart.
 * @param ids - the turns' ids, newest first.
 * @param newest - when the newest was saved.
 * @returns the versions.
 */
function turns(ids: readonly string[], newest: number): VersionView[] {
  return ids.map((id, index) => version(id, newest - index * 1000, { kind: 'turn', label: id }))
}

/**
 * Operations whose versions answer as the Host pages them: newest first, `size` to a page, each page before a time.
 * @param initial - the project's versions, newest first.
 * @param size - the versions of a page.
 * @returns the operations, a change of the project's versions, and a hold on the next read.
 */
function pagedHost(initial: readonly VersionView[], size = 2) {
  let all = initial
  const page = (before: number | null): Outcome<HistoryPage> => {
    const older = before === null ? all : all.filter(item => item.createdAt < before)
    return { ok: true, value: { versions: older.slice(0, size), more: older.length > size } }
  }
  const operations = scriptedOperations()
  operations.versions.mockImplementation(async (_directory, before) => page(before))
  return {
    operations,
    replace: (versions: readonly VersionView[]): void => { all = versions },
    /** Answer the next read with its page as the project's versions stand now, once the returned function runs. */
    holdNext: (): (() => Promise<void>) => {
      const held = Promise.withResolvers<undefined>()
      operations.versions.mockImplementationOnce(async (_directory, before) => {
        const answer = page(before)
        await held.promise
        return answer
      })
      return async () => { await act(async () => { held.resolve(undefined) }) }
    },
  }
}

/**
 * Count a change of the project's versions, as a status read would.
 * @param statuses - the folder statuses the tab reads.
 * @param revision - the new count.
 */
function changeVersions(statuses: ReturnType<typeof statusStores>, revision: number): void {
  act(() => { statuses.store(DIRECTORY).set({ status: projectStatus({ state: 'up-to-date' }, { revision }), failed: undefined }) })
}

describe('History tab', () => {
  it('reads nothing while hidden', () => {
    const { operations } = renderTab({ visible: false })
    expect(document.body.textContent).toBe('')
    expect(operations.versions).not.toHaveBeenCalled()
    expect(operations.backupSettings).not.toHaveBeenCalled()
  })

  it('shows the History of the Workspace\'s folder when the Session names none, and says so when neither does', async () => {
    const { operations } = renderTab({ cwd: undefined, workspace: DIRECTORY })
    await screen.findByText(en['list.empty'])
    expect(operations.versions).toHaveBeenCalledWith(DIRECTORY, null)
    cleanup()
    renderTab({ cwd: undefined })
    expect(screen.getByText(en['project.noFolder'])).toBeTruthy()
  })

  it('says why a folder keeps no versions', () => {
    renderTab({ entry: { status: projectStatus({ state: 'off' }, { history: 'git-missing' }), failed: undefined } })
    expect(screen.getByText(en['project.gitMissing'])).toBeTruthy()
    cleanup()
    renderTab({ entry: { status: projectStatus({ state: 'off' }, { history: 'not-a-project' }), failed: undefined } })
    expect(screen.getByText(en['project.notAProject'])).toBeTruthy()
    cleanup()
    renderTab({ entry: { status: projectStatus({ state: 'off' }, { history: 'read-only-copy' }), failed: undefined } })
    expect(screen.getByText(en['project.readOnlyCopy'])).toBeTruthy()
  })

  it('says that the files that usually hold secrets stay out of versions and backups', async () => {
    renderTab()
    expect(await screen.findByText(en['list.secrets'])).toBeTruthy()
  })

  it('offers to read the status again when it could not be read', async () => {
    const { operations } = renderTab({ entry: { status: undefined, failed: 'The connection closed.' } })
    expect(screen.getByRole('alert').textContent).toContain('Couldn\'t read History. The connection closed.')
    await press(en['project.retry'])
    expect(operations.refresh).toHaveBeenCalledWith(DIRECTORY)
  })

  it('lists versions by day with what saved each, and restores one after the user confirms', async () => {
    const now = Date.now()
    const operations = scriptedOperations([
      version('v3', now - 60_000, { kind: 'turn', label: 'Add a double jump', turnStart: version('v2', 0).id, filesChanged: 2, latest: true }),
      version('v2', now - 120_000, { kind: 'turn-start', filesChanged: 0, deviceName: 'Laptop', here: false, backedUp: false }),
    ])
    renderTab({ operations })
    const today = await screen.findByRole('region', { name: en['day.today'] })
    const rows = within(today).getAllByRole('listitem')
    expect(rows.map(row => row.textContent)).toEqual([
      expect.stringContaining('Add a double jump'),
      expect.stringContaining('Changes before an agent turn'),
    ])
    expect(rows[0]?.textContent).toContain('2 files changed')
    expect(rows[0]?.textContent).toContain(en['version.latest'])
    expect(rows[1]?.textContent).toContain('on “Laptop”')
    expect(rows[1]?.textContent).toContain(en['version.local'])
    // A turn that changed files can be undone; the changes before a turn cannot.
    expect(within(rows[0]!).getByRole('button', { name: en['action.undo'] })).toBeTruthy()
    expect(within(rows[1]!).queryByRole('button', { name: en['action.undo'] })).toBeNull()

    await press(en['action.restore'], rows[0])
    const dialog = screen.getByRole('dialog', { name: en['confirm.restoreTitle'] })
    expect(operations.restore).not.toHaveBeenCalled()
    await press(en['action.restore'], dialog)
    expect(operations.restore).toHaveBeenCalledWith(DIRECTORY, 'v3', null)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await screen.findByText('Restored. 1 file changed.'))).toBeTruthy()
  })

  it('undoes a turn, and names the later changes that keep it from being undone', async () => {
    const operations = scriptedOperations([version('v3', Date.now(), { kind: 'turn', label: '', turnStart: version('v2', 0).id })])
    operations.undoTurn.mockResolvedValueOnce({ ok: false, code: 'projectHistory/conflict', message: 'conflict', paths: ['scripts/player.gd'] })
    renderTab({ operations })
    await press(en['action.undo'], await screen.findByRole('listitem'))
    const dialog = screen.getByRole('dialog', { name: en['confirm.undoTitle'] })
    expect(within(dialog).getByText(en['confirm.undoBodyUnnamed'])).toBeTruthy()
    await press(en['action.undo'], dialog)
    expect(operations.undoTurn).toHaveBeenCalledWith(DIRECTORY, 'v3')
    expect(await screen.findByText(en['error.conflict'].replace('{files}', 'scripts/player.gd'))).toBeTruthy()
  })

  it('opens a version to the files it changed, and restores one of them after the user confirms', async () => {
    const operations = scriptedOperations([version('v1', Date.now(), { filesChanged: 2 })])
    renderTab({ operations })
    await press(en['action.showFiles'], await screen.findByRole('listitem'))
    expect(operations.changes).toHaveBeenCalledWith(DIRECTORY, 'v1')
    const file = (await screen.findByText('scripts/player.gd')).closest('li')
    assertElement(file)
    expect(file.textContent).toContain(en['change.modified'])
    // A file the version deleted has nothing to restore.
    const deleted = screen.getByText('old.png').closest('li')
    assertElement(deleted)
    expect(within(deleted).queryByRole('button')).toBeNull()
    await press(en['action.restoreFile'], file)
    const dialog = screen.getByRole('dialog', { name: 'Restore player.gd?' })
    await press(en['action.restoreFile'], dialog)
    expect(operations.restore).toHaveBeenCalledWith(DIRECTORY, 'v1', ['scripts/player.gd'])
  })

  it('cancels a restore without restoring', async () => {
    const operations = scriptedOperations([version('v1', Date.now())])
    renderTab({ operations })
    await press(en['action.restore'], await screen.findByRole('listitem'))
    await press(en['confirm.cancel'], screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(operations.restore).not.toHaveBeenCalled()
  })

  it('shows older versions on request', async () => {
    const now = Date.now()
    const operations = scriptedOperations()
    operations.versions.mockResolvedValueOnce({ ok: true, value: { versions: [version('v2', now)], more: true } })
    operations.versions.mockResolvedValueOnce({ ok: true, value: { versions: [version('v1', now - 1000, { label: '' })], more: false } })
    renderTab({ operations })
    await screen.findByRole('region')
    await press(en['list.more'])
    expect(operations.versions).toHaveBeenLastCalledWith(DIRECTORY, now)
    await vi.waitFor(() => { expect(screen.getAllByRole('listitem')).toHaveLength(2) })
    expect(screen.queryByRole('button', { name: en['list.more'] })).toBeNull()
  })

  it('reads the newest versions again when the project\'s versions change', async () => {
    const now = Date.now()
    const operations = scriptedOperations([version('v1', now)])
    const { statuses } = renderTab({ operations })
    await screen.findByRole('listitem')
    operations.versions.mockResolvedValueOnce({ ok: true, value: { versions: [version('v2', now + 1000, { kind: 'turn', label: 'Faster enemies' }), version('v1', now)], more: false } })
    act(() => { statuses.store(DIRECTORY).set({ status: projectStatus({ state: 'up-to-date' }, { revision: 2 }), failed: undefined }) })
    expect(await screen.findByText('Faster enemies')).toBeTruthy()
    expect(operations.versions).toHaveBeenCalledTimes(2)
  })

  it('lists every version after more arrive at once than a page holds, and the older ones on request', async () => {
    const now = Date.now()
    const ours = turns(['d', 'c', 'b', 'a'], now - 60_000)
    const host = pagedHost(ours)
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c', 'b', 'a']) })
    expect(screen.queryByRole('button', { name: en['list.more'] })).toBeNull()

    // A sync adopts four newer versions in one change, which fill the two pages the list shows.
    host.replace([...turns(['h', 'g', 'f', 'e'], now), ...ours])
    changeVersions(statuses, 2)
    await vi.waitFor(() => { expect(titles()).toEqual(['h', 'g', 'f', 'e']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['h', 'g', 'f', 'e', 'd', 'c']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']) })
    expect(screen.queryByRole('button', { name: en['list.more'] })).toBeNull()
  })

  it('drops the versions that the project no longer has when its versions change', async () => {
    const versions = turns(['f', 'e', 'd', 'c', 'b', 'a'], Date.now())
    const host = pagedHost(versions)
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'e']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'e', 'd', 'c']) })

    // The daily prune removed two of the versions the list shows.
    host.replace(versions.filter(item => item.label !== 'e' && item.label !== 'c'))
    changeVersions(statuses, 2)
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'd', 'b', 'a']) })
    expect(screen.queryByRole('button', { name: en['list.more'] })).toBeNull()
  })

  it('keeps the older page that Load more adds while the versions are read again', async () => {
    const now = Date.now()
    const versions = turns(['d', 'c', 'b', 'a'], now - 60_000)
    const host = pagedHost(versions)
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c']) })
    host.replace([...turns(['e'], now), ...versions])
    const release = host.holdNext()
    changeVersions(statuses, 2)
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c', 'b', 'a']) })

    // The reload reads the two pages the list shows since Load more, with the new version first.
    await release()
    await vi.waitFor(() => { expect(titles()).toEqual(['e', 'd', 'c', 'b']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['e', 'd', 'c', 'b', 'a']) })
  })

  it('drops older versions read for a list that a reload replaced, so the next ones follow the new list', async () => {
    const now = Date.now()
    const versions = turns(['d', 'c', 'b', 'a'], now - 60_000)
    const host = pagedHost(versions)
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c']) })
    const release = host.holdNext()
    await press(en['list.more'])
    host.replace([...turns(['f', 'e'], now), ...versions])
    changeVersions(statuses, 2)
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'e']) })

    // The older versions read before the reload follow 'c', not the reloaded list's 'e'.
    await release()
    await vi.waitFor(() => { expect(screen.getByRole('button', { name: en['list.more'] })).toBeTruthy() })
    expect(titles()).toEqual(['f', 'e'])
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'e', 'd', 'c']) })
  })

  it('reads no further page for a reload that a later change of the versions replaced', async () => {
    const now = Date.now()
    const versions = turns(['d', 'c', 'b', 'a'], now - 60_000)
    const host = pagedHost(versions)
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c']) })
    await press(en['list.more'])
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c', 'b', 'a']) })

    const newer = turns(['e'], now - 30_000)
    host.replace([...newer, ...versions])
    const release = host.holdNext()
    changeVersions(statuses, 2)
    host.replace([...turns(['f'], now), ...newer, ...versions])
    changeVersions(statuses, 3)
    await vi.waitFor(() => { expect(titles()).toEqual(['f', 'e', 'd', 'c']) })
    const reads = host.operations.versions.mock.calls.length
    await release()
    expect(host.operations.versions).toHaveBeenCalledTimes(reads)
    expect(titles()).toEqual(['f', 'e', 'd', 'c'])
  })

  it('says why the versions could not be read, and keeps the versions it shows when a later read fails', async () => {
    const failure: Outcome<HistoryPage> = { ok: false, code: 'failed', message: 'The connection closed.' }
    const operations = scriptedOperations()
    operations.versions.mockResolvedValueOnce(failure)
    renderTab({ operations })
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn\'t load the versions. The connection closed.')
    cleanup()

    const host = pagedHost(turns(['d', 'c', 'b', 'a'], Date.now()))
    const { statuses } = renderTab({ operations: host.operations })
    await vi.waitFor(() => { expect(titles()).toEqual(['d', 'c']) })
    host.operations.versions.mockResolvedValueOnce(failure)
    await press(en['list.more'])
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn\'t load the versions. The connection closed.')
    const reloaded = Promise.withResolvers<Outcome<HistoryPage>>()
    host.operations.versions.mockReturnValueOnce(reloaded.promise)
    changeVersions(statuses, 2)
    await act(async () => { reloaded.resolve(failure) })
    expect(host.operations.versions).toHaveBeenCalledTimes(3)
    expect(titles()).toEqual(['d', 'c'])
  })

  it('titles its chip with the clock and its name', () => {
    render(<HistoryTabTitle t={t} />)
    expect(screen.getByText(en['tab.title'])).toBeTruthy()
  })
})

function assertElement(element: Element | null): asserts element is HTMLElement {
  if (!(element instanceof HTMLElement)) throw new Error('missing element')
}
