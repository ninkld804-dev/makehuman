// @vitest-environment jsdom
/**
 * The shipped Web client composition: the setup for another agent fills the Desktop introduction's setup step and the
 * logos of its With another agent card and adds the Other agents section to Settings, the plugin opens no Remote call
 * at boot, a reveal event opens the Session it names, and the projects view shadows the conversation exactly while the
 * introduction's workflow choice is With another agent, with Playtest, Export / Share, and Create devlog among each
 * project's actions and the project folders read through the game MCP Remote for the tiles' buttons, the New game tile's
 * request for the Create game project dialog, which then offers no Open existing folder, the games as buttons in place of
 * the sidebar's Workspace browser, a sidebar without New Session, and the Connect another agent row first in the
 * sidebar foot, where a game opened from its tile or the sidebar list expands the right column of its Session; and
 * the switch between the built-in agent and the user's own agent in the conversation header's trailing seats, without a
 * Session and with one, which share its save and focus hand-off with the projects view's.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { Config as OnboardingConfig } from '@deepseek-ai/dsh-client-ui-settings-account'
import type { OnboardingWorkflow } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { GameProjectDialogInjected } from '@deepseek-ai/dsh-client-ui-workspace/src/client/wasdengine/game-project.tsx'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, vi } from 'vitest'
import { AgentProjectList, type AgentProjectListInjected } from '../src/client/AgentProjectList.tsx'
import { AgentProjects, type AgentProjectsInjected } from '../src/client/AgentProjects.tsx'
import { AgentLogoRow, AgentSetupIcon, AgentSetupSection, AgentSetupStep } from '../src/client/AgentSetup.tsx'
import { AgentSetupLink } from '../src/client/AgentSetupLink.tsx'
import { WorkflowToggle, type WorkflowToggleInjected } from '../src/client/WorkflowToggle.tsx'

const it = createClientTest({ roster: webApp })
const mounted = createClientTest({ roster: webApp }, { mount: true })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('adds the Other agents section to Settings, after General', async ({ start }) => {
  const c = await start()
  const entries = c.ctx.slots.entries('settings.section').filter(entry => entry.component === AgentSetupSection)
  expect(entries.map(entry => [entry.options.id, entry.options.order])).toEqual([['other-agents', 5]])
  const label = entries[0]?.options.label
  expect(typeof label === 'function' ? label() : label).toBe('Other agents')
  const icons = c.ctx.slots.entries('settings.section.icon').filter(entry => entry.component === AgentSetupIcon)
  expect(icons.map(entry => entry.options.id)).toEqual(['other-agents'])
}, 60_000)

it('fills the Desktop introduction\'s setup step and the logos of its With another agent card', async ({ start }) => {
  // The account plugin declares the introduction, and with it the slots, in the Desktop app only.
  vi.stubGlobal('dshDesktop', {})
  const c = await start()
  expect(c.ctx.slots.entries('settings.account.onboarding.agents').map(entry => entry.component)).toEqual([AgentSetupStep])
  expect(c.ctx.slots.entries('settings.account.onboarding.agent-logos').map(entry => entry.component)).toEqual([AgentLogoRow])
}, 60_000)

it('opens the Session that a reveal event names', async ({ start }) => {
  const c = await start()
  const workspace = c.ctx.get('uiWorkspace')
  expect(workspace).toBeDefined()
  const openSession = vi.spyOn(workspace!, 'openSession').mockImplementation(() => {})
  c.mock.streams.push('$events', { type: 'emit', event: 'game-mcp/reveal', args: [brandString<SessionId>('session-of-claude')] })
  await vi.waitFor(() => { expect(openSession).toHaveBeenCalledWith('session-of-claude') })
}, 60_000)

/** The account plugin's settings schema as the Host serializes it. */
const ONBOARDING_SCHEMA: unknown = JSON.parse(JSON.stringify(OnboardingConfig.toJSON()))

/**
 * The Host's settings with the introduction's progress, finished with the given workflow choice.
 * @param workflow - the choice.
 * @returns the `settings/describe` answer.
 */
function onboardingServed(workflow: OnboardingWorkflow) {
  return {
    ok: true as const,
    value: { writable: true, hasDocument: true, namespaces: [{
      ns: 'ui-settings-account', schema: ONBOARDING_SCHEMA, applies: 'live' as const, secrets: [] as never[], revision: 1,
      value: { version: 1, step: 'done', completion: 'completed', usage: 'compact', developerTools: false, workflow },
    }] },
  }
}

it('shows the projects view in place of the conversation while the user builds games with another agent', async ({ mock, start }) => {
  mock.unary('settings/describe', onboardingServed('agent'))
  const c = await start()
  const projects = () => c.ctx.slots.entries('main')
    .filter(entry => entry.component === AgentProjects)
    .map(entry => [entry.options.key, entry.options.priority])
  await vi.waitFor(() => { expect(projects()).toEqual([['conversation', -1]]) })
  const sidebarList = () => c.ctx.slots.entriesOfSlot('sidebar.workspaces')[0]?.component === AgentProjectList
  expect(sidebarList()).toBe(true)
  expect(c.ctx.slots.entries('sidebar.workspaces')).toHaveLength(2)
  const footer = () => c.ctx.slots.entriesOfSlot('sidebar.footer.action').map(entry => entry.options.id)
  expect(footer()[0]).toBe('game-mcp-setup')
  expect(c.ctx.slots.entries('sidebar.footer.action').find(entry => entry.options.id === 'game-mcp-setup')?.component).toBe(AgentSetupLink)
  // The conversation stays registered under it, and the view's tile slots are declared for other plugins.
  const conversation = c.ctx.slots.entries('main').filter(entry => entry.options.key === 'conversation')
  expect(conversation.map(entry => entry.component === AgentProjects)).toEqual([true, false])
  expect(c.ctx.slots.entriesOfSlot('main').find(entry => entry.options.key === 'conversation')?.component).toBe(AgentProjects)
  expect(c.ctx.slots.spec('game-mcp.projects.actions')).toBeDefined()
  const occupant = (name: 'game-mcp.projects.cover' | 'game-mcp.projects.play'): string[] => c.ctx.slots.spec(name) === undefined
    ? []
    : c.ctx.slots.entries(name).map((entry) => {
      const component: unknown = entry.component
      return typeof component === 'function' ? component.name : ''
    })
  const actions = () => c.ctx.slots.spec('game-mcp.projects.actions') === undefined
    ? []
    : c.ctx.slots.entries('game-mcp.projects.actions')
      .map(entry => ({ id: entry.options.id, order: entry.options.order ?? 0 }))
      .sort((a, b) => a.order - b.order)
  await vi.waitFor(() => {
    expect(actions()).toEqual([{ id: 'wasd-export-share', order: 10 }, { id: 'devlog-create', order: 20 }])
    expect(occupant('game-mcp.projects.cover')).toEqual(['ProjectCover'])
    expect(occupant('game-mcp.projects.play')).toEqual(['PlaytestAction'])
  })
  // The tile's buttons follow a project's folder, read through the game MCP Remote; a failed read counts as unreadable.
  const inject = c.ctx.slots.entries('main').find(entry => entry.component === AgentProjects)?.inject
  expect(inject).toBeDefined()
  const injected = inject as (() => AgentProjectsInjected) & NonNullable<typeof inject>
  mock.unary('gameMcp/projectState', { ok: true, value: 'empty' })
  await expect(injected().projectState('/Users/me/Games/Racer')).resolves.toBe('empty')
  expect(mock.log.calls('gameMcp/projectState').map(call => call.args)).toEqual([[{ projectDir: '/Users/me/Games/Racer' }]])
  mock.unary('gameMcp/projectState', () => { throw new Error('the Host went away') })
  await expect(injected().projectState('/Users/me/Games/Racer')).resolves.toBe('unreadable')
  // The New game tile asks for the Create game project dialog with the event that the Build button's first click sends,
  // and ui-workspace opens the dialog, which reads the plugin bundles for its worktree option.
  mock.unary('pluginManager/listBundles', { ok: true, value: [] })
  const requests = vi.fn()
  c.ctx.on('workspace/game-project-request', requests)
  injected().newGame()
  expect(requests).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => { expect(mock.log.calls('pluginManager/listBundles')).toHaveLength(1) })
  // The dialog follows the same choice: the game list replaced the Workspace browser, the only surface that shows the
  // folder flow of Open existing folder, so the dialog offers no Open existing folder.
  const dialog = c.ctx.slots.entries('shell.overlay').find(entry => entry.options.id === 'workspace.game-project')?.inject
  expect(dialog).toBeDefined()
  const dialogFace = (dialog as (() => GameProjectDialogInjected) & NonNullable<typeof dialog>)()
  expect(dialogFace.hooks.gameProjects.getSnapshot()).toMatchObject({ requested: true, otherAgent: true })

  mock.unary('settings/describe', onboardingServed('standalone'))
  mock.streams.push('$events', { type: 'emit', event: 'settings/document-updated', args: ['ui-settings-account', 2] })
  await vi.waitFor(() => { expect(projects()).toEqual([]) })
  expect(footer()).not.toContain('game-mcp-setup')
  expect(sidebarList()).toBe(false)
  expect(dialogFace.hooks.gameProjects.getSnapshot().otherAgent).toBe(false)
  expect(c.ctx.slots.spec('game-mcp.projects.actions')).toBeUndefined()
  expect(actions()).toEqual([])
  expect(occupant('game-mcp.projects.cover')).toEqual([])
  expect(occupant('game-mcp.projects.play')).toEqual([])
  expect(c.ctx.slots.entriesOfSlot('main').find(entry => entry.options.key === 'conversation')?.component).not.toBe(AgentProjects)
}, 60_000)

it('opens a game from its tile or from the sidebar list and expands the right column of the Session the window shows', async ({ mock, start }) => {
  mock.unary('settings/describe', onboardingServed('agent'))
  const c = await start()
  const tiles = () => c.ctx.slots.entries('main').find(entry => entry.component === AgentProjects)?.inject
  await vi.waitFor(() => { expect(tiles()).toBeDefined() })
  const tilesInject = tiles()
  const tilesFace = (tilesInject as (() => AgentProjectsInjected) & NonNullable<typeof tilesInject>)()
  const listInject = c.ctx.slots.entries('sidebar.workspaces').find(entry => entry.component === AgentProjectList)?.inject
  const listFace = (listInject as (() => AgentProjectListInjected) & NonNullable<typeof listInject>)()
  const workspace = c.ctx.get('uiWorkspace')
  const sidebar = c.ctx.get('sidebarRight')
  if (workspace === undefined || sidebar === undefined) throw new Error('the composition has no Workspace navigation or right column')
  // Opening connects the Workspace through the Host; the stand-in names the Session it opens, as a real opening does.
  const racer = brandString<SessionId>('session-racer')
  const openWorkspace = vi.spyOn(workspace, 'openWorkspace').mockImplementation(async (_workspaceId, beforeOpen) => { beforeOpen?.(racer) })
  // The window draws the Session's column, which the column's state comes with, in a render after the Session shows.
  const onScreen = vi.spyOn(sidebar.mounted, 'getSnapshot').mockReturnValue(undefined)
  let expanded = false
  const expandIn = vi.spyOn(sidebar, 'expandIn').mockImplementation(() => { expanded = true })
  vi.spyOn(sidebar, 'isExpanded').mockImplementation(() => expanded)
  const racerWorkspace = brandString<WorkspaceId>('workspace-racer')
  tilesFace.open(racerWorkspace)
  await vi.waitFor(() => { expect(openWorkspace).toHaveBeenCalledWith(racerWorkspace, expect.any(Function)) })
  expect(expandIn).not.toHaveBeenCalled()
  onScreen.mockReturnValue(racer)
  await vi.waitFor(() => { expect(expandIn).toHaveBeenCalledWith(racer) })
  // The user collapsed the column; picking the game in the sidebar expands it again.
  expanded = false
  expandIn.mockClear()
  listFace.open(racerWorkspace)
  await vi.waitFor(() => { expect(expandIn).toHaveBeenCalledExactlyOnceWith(racer) })
  expect(openWorkspace).toHaveBeenCalledTimes(2)
}, 60_000)

it('keeps the conversation for a user who builds games with WASD Engine on its own', async ({ mock, start }) => {
  mock.unary('settings/describe', onboardingServed('standalone'))
  const c = await start()
  await c.ctx.configForms.describe().ensure()
  expect(c.ctx.slots.entries('main').filter(entry => entry.component === AgentProjects)).toEqual([])
}, 60_000)

mounted('shows no New Session in the sidebar while the user builds games with another agent', async ({ mock, start }) => {
  // The settings arrive once the plugins' own Remote calls are answered, which the mock takes only after the start.
  let answer = (): void => {}
  const answered = new Promise<void>((resolve) => { answer = resolve })
  mock.unary('settings/describe', async () => {
    await answered
    return onboardingServed('agent')
  })
  await start()
  // The server waits for an agent, and the projects view's section on each part of a game lists no add-on.
  mock.stream('gameMcp/watch', (_args, stream) => {
    stream.push({ state: 'listening', url: 'http://127.0.0.1:9273/mcp', prompt: 'Set up the WASD Engine MCP server…', clients: [], outdated: [] })
  })
  mock.unary('gameAddons/catalog', { ok: true, value: { addons: [], icons: {} } })
  answer()
  await screen.findByRole('button', { name: 'Reconnect your agent' })
  // Neither the brand, a New Session button outside macOS, nor the New Session bar under it offers one.
  const newSession = () => screen.queryAllByRole('button', { name: 'New session' })
  await vi.waitFor(() => { expect(newSession()).toEqual([]) })
  mock.unary('settings/describe', onboardingServed('standalone'))
  mock.streams.push('$events', { type: 'emit', event: 'settings/document-updated', args: ['ui-settings-account', 2] })
  await vi.waitFor(() => { expect(newSession()).toHaveLength(2) })
}, 60_000)

it('puts the switch between the built-in agent and the user\'s own agent in the conversation header, with or without a Session', async ({ mock, start }) => {
  mock.unary('settings/describe', onboardingServed('standalone'))
  const c = await start()
  // The title row shows the resident header's trailing seat without a Session and the Session header's with one.
  type Seat = 'conversation.header.trailing' | 'conversation.session.header.trailing'
  const seat = (name: Seat) => c.ctx.slots.entries(name).filter(entry => entry.component === WorkflowToggle)
  await vi.waitFor(() => {
    expect(seat('conversation.header.trailing').map(entry => entry.options.id)).toEqual(['game-mcp-workflow'])
    expect(seat('conversation.session.header.trailing').map(entry => entry.options.id)).toEqual(['game-mcp-workflow'])
  })
  const faceOf = (name: Seat): WorkflowToggleInjected => {
    const inject = seat(name)[0]?.inject
    expect(inject).toBeDefined()
    return (inject as (() => WorkflowToggleInjected) & NonNullable<typeof inject>)()
  }
  const headerFace = faceOf('conversation.header.trailing')
  const sessionFace = faceOf('conversation.session.header.trailing')
  expect(sessionFace.setWorkflow).toBe(headerFace.setWorkflow)
  expect(sessionFace.focusHandoff).toBe(headerFace.focusHandoff)
  expect(sessionFace.hooks.onboarding).toBe(headerFace.hooks.onboarding)
  await c.ctx.configForms.describe().ensure()
  expect(headerFace.hooks.onboarding.getSnapshot().value?.workflow).toBe('standalone')
  // With another agent, the projects view shadows the header and shows its own switch with the same save and hand-off.
  mock.unary('settings/describe', onboardingServed('agent'))
  mock.streams.push('$events', { type: 'emit', event: 'settings/document-updated', args: ['ui-settings-account', 2] })
  const projects = () => c.ctx.slots.entries('main').find(entry => entry.component === AgentProjects)
  await vi.waitFor(() => { expect(projects()).toBeDefined() })
  const projectsInject = projects()?.inject
  const projectsFace = (projectsInject as (() => AgentProjectsInjected) & NonNullable<typeof projectsInject>)()
  expect(projectsFace.setWorkflow).toBe(headerFace.setWorkflow)
  expect(projectsFace.focusHandoff).toBe(headerFace.focusHandoff)
  expect(projectsFace.hooks.onboarding).toBe(headerFace.hooks.onboarding)
}, 60_000)
