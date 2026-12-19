// @vitest-environment jsdom
/**
 * The projects view that replaces the conversation while the user builds games with another agent: the Your games
 * heading over the game projects, most recently active first, as tiles that other plugins fill with a picture, a Play
 * pill, and the actions under the title, over a placeholder with the title's first letter, with Start developing alone
 * in the tile's middle while a project's folder holds no game, and the Play pill and Keep developing once it holds one;
 * while no project exists, the New game tile that asks for the Create game project dialog, with the untitled box of the
 * prompt and what to ask the agent beside it; under either, the section that another plugin fills; and in the top strip,
 * the switch back to the built-in agent. A click on a tile's square outside its pills opens the project.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameMcpView, GameProjectState } from '@deepseek-ai/dsh-game-mcp/types'
import { AgentProjects, type AgentProjectsProps } from '../src/client/AgentProjects.tsx'
import { en } from '../src/client/locales.ts'
import type { AgentProjectOwner } from '../src/client/projects.ts'
import type { ServerSnapshot } from '../src/client/source.ts'
import { project, sessionList } from './projects-fixture.client.ts'

afterEach(cleanup)

// jsdom lays nothing out, so it has no scrolling; the view scrolls its current tile into view.
const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView

const t = makeTranslate(en)

function server(clients: GameMcpView['clients'] = []): ServerSnapshot {
  return {
    view: { state: 'listening', url: 'http://127.0.0.1:9273/mcp', prompt: 'Set up the WASD Engine MCP server…', clients, outdated: [] },
    disconnected: false,
  }
}

function workspaces(items: readonly WorkspaceView[]): WorkspaceSnapshot {
  return { items, archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
}

function view(
  items: readonly WorkspaceView[], sessions: SessionListState, snapshot: ServerSnapshot = server(),
  states: Readonly<Record<string, GameProjectState>> = {},
) {
  const serverStore = createSnapshotStore<ServerSnapshot>(snapshot)
  const workspaceStore = createSnapshotStore<WorkspaceSnapshot>(workspaces(items))
  const sessionStore = createSnapshotStore<SessionListState>(sessions)
  const onboardingStore = createSnapshotStore<ConfigFormSnapshot<OnboardingSettings>>({
    status: 'ready', writable: true, base: {}, user: {}, revision: 1,
    value: { version: 1, step: 'done', usage: 'compact', developerTools: false, workflow: 'agent' },
  })
  const setWorkflow = vi.fn(async () => true)
  const owners: AgentProjectOwner[] = []
  const newGame = vi.fn()
  const open = vi.fn()
  const renderSlot = vi.fn((name: string, owner: AgentProjectOwner) => {
    if (name === 'game-mcp.projects.areas') return <section aria-label="Parts of a game" />
    owners.push(owner)
    if (name === 'game-mcp.projects.cover') return null
    return <button type="button">{name === 'game-mcp.projects.play' ? 'Play' : 'Share'} {owner.title}</button>
  })
  const props = {
    ...({} as GlobalStandardProps),
    useServer: bindSnapshotSelector(serverStore),
    useWorkspaces: bindSnapshotSelector(workspaceStore),
    useSessions: bindSnapshotSelector(sessionStore),
    useOnboarding: bindSnapshotSelector(onboardingStore),
    copyText: async () => true,
    // A folder whose state a spec does not set is never read to the end, so its tile's middle stays empty.
    projectState: (projectDir: string) => {
      const state = states[projectDir]
      return state === undefined ? new Promise<GameProjectState>(() => {}) : Promise.resolve(state)
    },
    newGame,
    open,
    setWorkflow,
    focusHandoff: { request: () => {}, take: () => false },
    renderSlot,
    t,
  } as AgentProjectsProps
  render(<AgentProjects {...props} />)
  return { serverStore, workspaceStore, sessionStore, owners, renderSlot, newGame, open, setWorkflow }
}

it('titles the main column and lists the projects most recently active first, each as a tile', async () => {
  const { owners, renderSlot } = view([
    project('Racer', '2026-11-10T00:00:00.000Z', ['session-r']),
    project('Asteroids', '2026-11-20T00:00:00.000Z'),
  ], sessionList([['session-r', Date.parse('2026-11-11T00:00:00.000Z'), true]]), server(), {
    '/Users/me/Games/Racer': 'started',
    '/Users/me/Games/Asteroids': 'started',
  })
  expect(screen.getByRole('heading', { level: 1, name: 'Your games' })).toBeTruthy()
  // The setup prompt lives at the sidebar foot once a project exists.
  expect(screen.queryByRole('textbox')).toBeNull()
  await screen.findAllByRole('button', { name: /^Keep developing / })
  const items = within(screen.getByRole('list', { name: en['projects.list'] })).getAllByRole('listitem')
  // The placeholder's letter, the Play pill and Keep developing over the picture, then the title and folder over the
  // actions.
  expect(items.map(item => item.textContent)).toEqual([
    'APlay AsteroidsKeep developingAsteroids/Users/me/Games/AsteroidsShare Asteroids',
    'RPlay RacerKeep developingRacer/Users/me/Games/RacerShare Racer',
  ])
  expect(items.map(item => item.hasAttribute('data-current'))).toEqual([false, true])
  expect(scrollIntoView.mock.contexts.at(-1)).toBe(items[1])
  expect(renderSlot.mock.calls.slice(-7).map(([name]) => name)).toEqual([
    'game-mcp.projects.cover', 'game-mcp.projects.play', 'game-mcp.projects.actions',
    'game-mcp.projects.cover', 'game-mcp.projects.play', 'game-mcp.projects.actions',
    'game-mcp.projects.areas',
  ])
  // The section follows the projects, in the view's column.
  const section = screen.getByRole('region', { name: 'Parts of a game' })
  expect(section.previousElementSibling).toBe(screen.getByRole('list', { name: en['projects.list'] }))
  expect(renderSlot).toHaveBeenLastCalledWith('game-mcp.projects.areas', {})
  expect(owners.slice(-6).filter((_, index) => index % 3 === 0)).toEqual([
    { workspaceId: 'workspace-Asteroids', projectDir: '/Users/me/Games/Asteroids', title: 'Asteroids' },
    { workspaceId: 'workspace-Racer', projectDir: '/Users/me/Games/Racer', title: 'Racer' },
  ])
})

it('shows the prompt and what to ask the agent while no project exists', async () => {
  const { serverStore, workspaceStore, renderSlot } = view([], sessionList([]), server(), { '/Users/me/Games/Asteroids': 'started' })
  // The box has no heading: what to ask the agent comes first, then the agents' logos and the prompt, whose box fills
  // the height that the New game tile's square sets.
  const setup = screen.getByRole('region', { name: en.title })
  expect(within(setup).queryByRole('heading')).toBeNull()
  expect(setup.firstElementChild?.textContent).toBe(en['projects.emptyHint'])
  expect(within(setup).getByRole('list', { name: en['logos.label'] })).toBeTruthy()
  expect(within(setup).getByRole('textbox', { name: en['prompt.label'] }).parentElement?.hasAttribute('data-fill')).toBe(true)
  act(() => { serverStore.set(server([{ id: 'codex', title: 'Codex', lastSeen: 1 }])) })
  expect(setup.firstElementChild?.textContent).toBe(en['projects.emptyConnected'])
  // No tile exists, so the only slot is the section under the prompt.
  expect(new Set(renderSlot.mock.calls.map(([name]) => name))).toEqual(new Set(['game-mcp.projects.areas']))
  // The section follows the row of the New game tile and the prompt.
  const row = screen.getByRole('region', { name: 'Parts of a game' }).previousElementSibling
  expect(row?.contains(setup)).toBe(true)
  expect(row?.contains(screen.getByRole('button', { name: en['projects.newTitle'] }))).toBe(true)
  act(() => { workspaceStore.set(workspaces([project('Asteroids', '2026-11-20T00:00:00.000Z')])) })
  expect(screen.queryByRole('region', { name: en.title })).toBeNull()
  expect(await screen.findByRole('button', { name: 'Play Asteroids' })).toBeTruthy()
})

it('offers the New game tile before the prompt while no project exists, which asks for the Create game project dialog', () => {
  const { workspaceStore, newGame } = view([], sessionList([]))
  const tile = screen.getByRole('button', { name: en['projects.newTitle'], description: en['projects.newHint'] })
  // The tile shows the pill that a project's tile shows for its next step, and comes before the setup prompt.
  expect(within(tile).getByText(en['projects.new'])).toBeTruthy()
  const prompt = screen.getByRole('region', { name: en.title })
  expect(tile.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.queryByRole('list', { name: en['projects.list'] })).toBeNull()
  fireEvent.click(tile)
  expect(newGame).toHaveBeenCalledTimes(1)
  act(() => { workspaceStore.set(workspaces([project('Asteroids', '2026-11-20T00:00:00.000Z')])) })
  expect(screen.queryByRole('button', { name: en['projects.newTitle'] })).toBeNull()
})

it('offers Start developing alone while a folder holds no game, and Play with Keep developing once it holds one', async () => {
  view([
    project('Racer', '2026-11-10T00:00:00.000Z'),
    project('Asteroids', '2026-11-20T00:00:00.000Z'),
  ], sessionList([]), server([{ id: 'claude-code', title: 'Claude Code', lastSeen: 1 }]), {
    '/Users/me/Games/Racer': 'empty',
    '/Users/me/Games/Asteroids': 'started',
  })
  const start = await screen.findByRole('button', { name: 'Start developing Racer' })
  const keep = await screen.findByRole('button', { name: 'Keep developing Asteroids' })
  expect(screen.queryByRole('button', { name: 'Play Racer' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Keep developing Racer' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start developing Asteroids' })).toBeNull()
  // In the tile's middle, after the Play slot.
  expect(keep.previousElementSibling?.textContent).toBe('Play Asteroids')
  fireEvent.click(start)
  const startDialog = screen.getByRole('dialog', { name: 'Start developing Racer' })
  expect(startDialog.textContent).toContain('paste it into Claude Code')
  fireEvent.click(within(startDialog).getAllByRole('button', { name: en['develop.close'] })[0]!)
  fireEvent.click(keep)
  expect(screen.getByRole('dialog', { name: 'Keep developing Asteroids' }).textContent).toContain('paste it into Claude Code')
})

it('opens a project when its square is clicked outside its pills, and marks the current project\'s square', async () => {
  const { open } = view([
    project('Racer', '2026-11-10T00:00:00.000Z', ['session-r']),
    project('Asteroids', '2026-11-20T00:00:00.000Z'),
  ], sessionList([['session-r', Date.parse('2026-11-11T00:00:00.000Z'), true]]), server(), {
    '/Users/me/Games/Asteroids': 'started',
  })
  const keep = await screen.findByRole('button', { name: 'Keep developing Asteroids' })
  fireEvent.click(keep)
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Keep developing Asteroids' })).getAllByRole('button', { name: en['develop.close'] })[0]!)
  expect(open).not.toHaveBeenCalled()
  const squares = ['Asteroids', 'Racer'].map(title => screen.getByRole('button', { name: `Open ${title}` }))
  expect(squares.map(square => square.getAttribute('aria-current'))).toEqual([null, 'true'])
  // The square's button holds no text, so the title and folder under it keep their own tooltips and selection.
  expect(squares.map(square => square.textContent)).toEqual(['', ''])
  fireEvent.click(squares[0]!)
  expect(open).toHaveBeenCalledExactlyOnceWith('workspace-Asteroids')
})

it('names an agent that the Host does not recognize with the copy\'s stand-in', async () => {
  view([project('Racer', '2026-11-10T00:00:00.000Z')], sessionList([]), server([{ id: 'agent', title: 'Connected agent', lastSeen: 1 }]),
    { '/Users/me/Games/Racer': 'empty' })
  fireEvent.click(await screen.findByRole('button', { name: 'Start developing Racer' }))
  expect(screen.getByRole('dialog', { name: 'Start developing Racer' }).textContent).toContain('paste it into your agent')
})

it('shows the switch back to the built-in agent in its top strip, which saves the choice', () => {
  const { setWorkflow } = view([project('Racer', '2026-11-10T00:00:00.000Z')], sessionList([]))
  const toggle = screen.getByRole('radiogroup', { name: en['workflow.label'] })
  // The switch sits in the draggable strip above the heading.
  expect(toggle.closest('[data-window-drag]')?.nextElementSibling?.contains(screen.getByRole('heading', { level: 1 }))).toBe(true)
  expect(within(toggle).getByRole('radio', { name: en['workflow.switch.agent'] }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(within(toggle).getByRole('radio', { name: en['workflow.switch.builtIn'] }))
  expect(setWorkflow).toHaveBeenCalledExactlyOnceWith('standalone')
})
