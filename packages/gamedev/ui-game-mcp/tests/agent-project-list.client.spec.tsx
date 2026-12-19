// @vitest-environment jsdom
/**
 * The sidebar's game list while the user builds games with another agent: one button per game project, most recently
 * active first, the current one marked, opening the project's Session on a click; and each game's initial alone in the
 * rail.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { AgentProjectList, type AgentProjectListProps } from '../src/client/AgentProjectList.tsx'
import { en } from '../src/client/locales.ts'
import { project, sessionList } from './projects-fixture.client.ts'

afterEach(cleanup)

const t = makeTranslate(en)

function view(wide: boolean, items: readonly WorkspaceView[], sessions: SessionListState) {
  const workspaces: WorkspaceSnapshot = { items, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  const open = vi.fn()
  const bindScrollerRef = vi.fn()
  const props = {
    ...({} as GlobalStandardProps),
    wide, expandSidebar: () => {},
    useWorkspaces: bindSnapshotSelector(createSnapshotStore(workspaces)),
    useSessions: bindSnapshotSelector(createSnapshotStore(sessions)),
    useSectionScroller: () => ({ bindScrollerRef }),
    open, t,
  } as AgentProjectListProps
  render(<AgentProjectList {...props} />)
  return { open, bindScrollerRef }
}

it('lists the games as buttons, most recently active first, and opens the one clicked', () => {
  const { open, bindScrollerRef } = view(true, [
    project('Racer', '2026-11-10T00:00:00.000Z', ['session-r']),
    project('Asteroids', '2026-11-20T00:00:00.000Z'),
  ], sessionList([['session-r', Date.parse('2026-11-11T00:00:00.000Z'), true]]))
  const section = screen.getByRole('region', { name: en['projects.list'] })
  expect(within(section).getByRole('heading', { level: 2 }).textContent).toBe(en['projects.list'])
  const buttons = within(section).getAllByRole('button')
  expect(buttons.map(button => button.textContent)).toEqual(['AAsteroids', 'RRacer'])
  expect(buttons.map(button => button.getAttribute('aria-current'))).toEqual([null, 'true'])
  // No folder opens into Sessions: a button is the whole entry.
  expect(within(section).queryAllByRole('treeitem')).toEqual([])
  fireEvent.click(buttons[0]!)
  expect(open).toHaveBeenCalledExactlyOnceWith('workspace-Asteroids')
  expect(bindScrollerRef).toHaveBeenCalledWith(section.querySelector('ul'))
})

it('shows each game\'s initial alone in the rail', () => {
  view(false, [project('Asteroids', '2026-11-20T00:00:00.000Z')], sessionList([]))
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByRole('button', { name: 'Asteroids' }).textContent).toBe('A')
})
