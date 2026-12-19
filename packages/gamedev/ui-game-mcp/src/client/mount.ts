/**
 * Remote contribution and registrations of the game MCP browser plugin: the setup for another agent as the Desktop
 * introduction's step after its With another agent choice, whose card shows the agents' logos, and as the Other agents
 * section of Settings, with the choice of how the user builds games; while that choice is With another agent, the
 * projects view in place of the conversation, the games as buttons in place of the sidebar's folders of Sessions, and
 * the agent status row at the sidebar foot, where opening a game from the list or from its tile also expands the right
 * column of its Session; and the window opening each Session that a connected agent's call asks it to show, such as the
 * one whose game the agent started; the Session's Game tab then opens for the agent's run.
 */
import type { Context } from '@deepseek-ai/cordis'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { OnboardingSettings, OnboardingWorkflow } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-game-mcp/remote'
import type { GameMcpView } from '@deepseek-ai/dsh-game-mcp/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { AgentProjectList, type AgentProjectListInjected } from './AgentProjectList.tsx'
import { AgentProjects, type AgentProjectsInjected } from './AgentProjects.tsx'
import { AgentSetupLink } from './AgentSetupLink.tsx'
import {
  AgentLogoRow, AgentSetupIcon, AgentSetupSection, AgentSetupStep, type AgentSetupInjected, type AgentSetupSectionInjected,
} from './AgentSetup.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { openGame } from './open-game.ts'
import { createServerSource, type ServerSource } from './source.ts'
import { WorkflowToggle, type WorkflowToggleInjected } from './WorkflowToggle.tsx'

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess', 'configForms']

/** Id of the Other agents section of Settings. */
const SECTION_ID = 'other-agents'

/** Loader entry of the account plugin, whose settings hold the Desktop introduction's progress with the workflow choice. */
const ONBOARDING_ENTRY = 'ui-settings-account'

/** Key of the main column's Conversation, which the projects view shadows. */
const CONVERSATION_PANEL = 'conversation'

/** Id of the switch between the built-in agent and the user's own agent in the conversation header. */
const WORKFLOW_TOGGLE_ID = 'game-mcp-workflow'

/** Id of the agent status row at the sidebar foot. */
const SIDEBAR_SETUP_ID = 'game-mcp-setup'

/** Order of that row: first in the sidebar foot, before the rows that keep the default order. */
const SIDEBAR_SETUP_ORDER = -10

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-game-mcp: dictionaries')
  const t = ctx.locale.bind(NS)
  // The Host forwards the event only to windows that may read the Session.
  ctx.effect(() => ctx.remote.$on('game-mcp/reveal', (sessionId) => { ctx.get('uiWorkspace')?.openSession(sessionId) }), 'ui-game-mcp: reveal Sessions')
  const onboarding = ctx.configForms.get<OnboardingSettings>(ONBOARDING_ENTRY)
  /**
   * Keep a registration in a slot while the user builds games with another agent, once the slot is declared.
   * @param slot - the slot the registration waits for.
   * @param register - the registration, which returns its disposer.
   * @returns the disposer of the wait and the registration.
   */
  const whileAgentWorkflow = (
    slot: 'main' | 'sidebar.footer.action' | 'sidebar.workspaces', register: () => () => void,
  ): () => void => ctx.slots.inject(slot, () => {
    let unregister: (() => void) | undefined
    const sync = (): void => {
      const agent = onboarding.getSnapshot().value?.workflow === 'agent'
      if (agent === (unregister !== undefined)) return
      if (agent) {
        unregister = register()
        return
      }
      unregister?.()
      unregister = undefined
    }
    const unsubscribe = onboarding.subscribe(sync)
    sync()
    return () => {
      unsubscribe()
      unregister?.()
    }
  })
  // Opening a game, from the sidebar's game list or from its tile in the projects view, shows its Session and expands
  // the Session's right column, which the projects view offers no other way to open; a later opening ends the wait of
  // the one before it for its column.
  let opening: AbortController | undefined
  ctx.effect(() => () => { opening?.abort() }, 'ui-game-mcp: end the last game opening')
  const open: AgentProjectListInjected['open'] = (workspaceId) => {
    const workspace = ctx.get('uiWorkspace')
    if (workspace === undefined) return
    opening?.abort()
    const current = new AbortController()
    opening = current
    void openGame({
      open: (id, opened) => workspace.openWorkspace(id, opened),
      expand: (sessionId) => {
        const sidebar = ctx.get('sidebarRight')
        // A window without the right column has none to expand.
        if (sidebar === undefined) return true
        if (sidebar.mounted.getSnapshot() !== sessionId) return false
        sidebar.expandIn(sessionId)
        return sidebar.isExpanded()
      },
      now: () => Date.now(),
      pause: ms => new Promise((resolve) => { setTimeout(resolve, ms) }),
    }, workspaceId, current.signal).catch((error: unknown) => {
      // openWorkspace reports a refused Session creation through the Workspace notice.
      ctx.logger.warn('ui-game-mcp: opening the game project failed', error)
    })
  }
  // The sidebar lists the games as buttons in place of the Workspace browser's folders of Sessions, which stays
  // registered and shows again when the choice changes back.
  const listInjected = (): AgentProjectListInjected => ({ open })
  ctx.effect(() => whileAgentWorkflow('sidebar.workspaces', () => ctx.slots.register({
    name: 'sidebar.workspaces', priority: -1, locale: NS, inject: listInjected,
  }, AgentProjectList)), 'ui-game-mcp: sidebar game list')
  ctx.remoteAccess.whenAccess('gameMcp/watch', function* () {
    const source: ServerSource = createServerSource(() => ctx.remote.$stream<GameMcpView>({
      name: 'game MCP server',
      open: signal => ctx.remote.gameMcp.watch(signal),
      ended: () => new Error('the game MCP server stream ended'),
    }))
    yield () => { source.close() }
    const injected = (): AgentSetupInjected => ({
      hooks: { server: source.observable },
      copyText: writeClipboard,
    })
    const setWorkflow = (workflow: OnboardingWorkflow): Promise<boolean> => onboarding.set('workflow', workflow)
    // Only one switch shows at a time: the conversation header's or the projects view's.
    let focusPending = false
    const focusHandoff: WorkflowToggleInjected['focusHandoff'] = {
      request: (pending) => { focusPending = pending },
      take: () => {
        const pending = focusPending
        focusPending = false
        return pending
      },
    }
    const workflowInjected = (): WorkflowToggleInjected => ({
      hooks: { onboarding },
      setWorkflow,
      focusHandoff,
    })
    const projectsInjected = (): AgentProjectsInjected => ({
      ...injected(),
      ...workflowInjected(),
      ...listInjected(),
      hooks: { server: source.observable, onboarding },
      projectState: async (projectDir) => {
        const result = await ctx.remote.gameMcp.projectState(projectDir)
        // A read that failed offers no Start developing, as for a folder that cannot be read.
        return result.ok ? result.value : 'unreadable'
      },
      newGame: () => { ctx.emit('workspace/game-project-request') },
    })
    const sectionInjected = (): AgentSetupSectionInjected => ({
      hooks: { server: source.observable, onboarding },
      copyText: writeClipboard,
      setWorkflow,
    })
    // The introduction shows the step and the logos before a signed-out user signs in; Settings, which only a signed-in
    // user reaches, keeps the section.
    yield ctx.slots.inject('settings.account.onboarding.agents', () => ctx.slots.register({
      name: 'settings.account.onboarding.agents', locale: NS, inject: injected,
    }, AgentSetupStep))
    yield ctx.slots.inject('settings.account.onboarding.agent-logos', () => ctx.slots.register({
      name: 'settings.account.onboarding.agent-logos',
    }, AgentLogoRow))
    yield ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: SECTION_ID, order: 5, label: () => t('nav'), locale: NS, inject: sectionInjected,
    }, AgentSetupSection))
    // While the user builds games with another agent, the projects view shadows the Conversation, which stays registered
    // and shows again when the choice changes back; the view keeps the right column's Session, and so its Game tab. The
    // sidebar foot then shows the agent's status, which opens the setup prompt.
    yield whileAgentWorkflow('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action', id: SIDEBAR_SETUP_ID, order: SIDEBAR_SETUP_ORDER, locale: NS, inject: injected,
    }, AgentSetupLink))
    yield whileAgentWorkflow('main', () => ctx.slots.register({
      name: 'main', key: CONVERSATION_PANEL, priority: -1, locale: NS, inject: projectsInjected,
      children: {
        'game-mcp.projects.actions': { kind: 'list', scope: 'root' },
        'game-mcp.projects.cover': { kind: 'single', scope: 'root' },
        'game-mcp.projects.play': { kind: 'single', scope: 'root' },
        'game-mcp.projects.areas': { kind: 'single', scope: 'root' },
      },
    }, AgentProjects))
    // The Build page's switch between the built-in agent and the user's own agent: the conversation header shows it
    // while the user builds in WASD Engine's Sessions, in its title row's trailing seat without a Session and in the
    // Session header's with one, and the projects view, which shadows that header, its own.
    yield ctx.slots.inject('conversation.header.trailing', () => ctx.slots.register({
      name: 'conversation.header.trailing', id: WORKFLOW_TOGGLE_ID, locale: NS, inject: workflowInjected,
    }, WorkflowToggle))
    yield ctx.slots.inject('conversation.session.header.trailing', () => ctx.slots.register({
      name: 'conversation.session.header.trailing', id: WORKFLOW_TOGGLE_ID, locale: NS, inject: workflowInjected,
    }, WorkflowToggle))
    yield ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: SECTION_ID,
    }, AgentSetupIcon))
  })
}

/**
 * Mount the game MCP Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated game MCP Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountGameMcp(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.gameMcp', ...inject.slice(1)], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await unmountRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}
