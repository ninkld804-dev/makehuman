/**
 * Remote contribution and registrations of project history's browser half: the right Sidebar's History tab with its
 * guide entry, the History button among each Session header's utilities, the backup banner above the message box, the
 * Continue a game button of the Create game project dialog with its dialog, and, in the Desktop app, the dialog that
 * opens a read-only copy of a game from a link. They exist while the Peer may read the `projectHistory` Remote's
 * statuses; LiveShare keeps them for the owner.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-project-history/remote'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import {
  ContinueButton, ContinueDialog, CopyDialog,
  type ContinueButtonInjected, type ContinueDialogInjected, type CopyDialogInjected,
} from './AccountDialogs.tsx'
import { ContinueGames } from './continue.ts'
import { CopyLinks, type DesktopCopyLinks } from './copy-links.ts'
import { HistoryTab, HistoryTabTitle, type HistoryTabInjected, type StatusHooks } from './HistoryTab.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { historyOperations, outcome, type ProjectHistoryRemote } from './operations.ts'
import { HistoryButton, SyncBanner, type HistoryButtonInjected, type SyncBannerInjected } from './SessionViews.tsx'
import { ProjectStatuses } from './statuses.ts'

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess', 'sidebarRightTabs', 'sidebarRight', 'workspaces', 'uiWorkspace']

/** Registry id of the History tab type, also its slot key. */
export const TAB_ID = '@deepseek-ai/dsh-project-history'

/** Kind of the History tab. */
export const TAB_KIND = 'history'

/** Order of the History button: left of the Schedule catalog (-5), right of the header's leading utilities (-10). */
export const HISTORY_BUTTON_ORDER = -6

/** Order of the backup banner among the cards above the message box. */
export const BANNER_ORDER = 4

/** Order of the Continue a game button among the Create game project dialog's other ways to start. */
export const CONTINUE_ORDER = 10

/**
 * Milliseconds between reads of a shown game's status: often enough that a sync, a hand-over, or a version from
 * another computer shows within seconds, while each read stays on this computer.
 */
const STATUS_POLL_MS = 5000

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'project-history: dictionaries')
  const t = ctx.locale.bind(NS)
  const remote: ProjectHistoryRemote = ctx.remote.projectHistory
  const warn = (message: string, error: unknown): void => { ctx.logger.warn(message, error) }
  const statuses = new ProjectStatuses(
    directory => outcome(() => remote.status(directory)),
    STATUS_POLL_MS,
    () => document.visibilityState === 'visible',
    warn,
  )
  ctx.effect(() => () => { statuses.dispose() }, 'project-history: statuses')
  const operations = historyOperations(remote, (status) => { statuses.set(status) }, (directory) => { statuses.refresh(directory) })
  const keyedHooks: StatusHooks = { status: directory => statuses.observe(directory) }
  const openHistory = (): void => { ctx.sidebarRight.openTab(TAB_KIND) }

  const dismissed = createSnapshotStore<ReadonlySet<string>>(new Set())
  const dismiss = (key: string): void => { dismissed.set(new Set([...dismissed.getSnapshot(), key])) }

  const gamesFolder = async (): Promise<string | undefined> => {
    const answer = await outcome(() => ctx.remote.gameProject.defaults())
    return answer.ok ? answer.value.directory ?? undefined : undefined
  }
  const openWorkspace = (workspaceId: WorkspaceId): Promise<void> => ctx.uiWorkspace.openWorkspace(workspaceId)
  const continueGames = new ContinueGames({
    accountProjects: () => outcome(() => remote.accountProjects()),
    backupSettings: operations.backupSettings,
    gamesFolder,
    download: (projectId, parent) => outcome(() => remote.download(projectId, parent)),
    restoreBackup: async (projectId) => {
      const answer = await outcome(() => remote.restoreBackup(projectId))
      return answer.ok ? { ok: true, value: null } : answer
    },
    workspaceOf: async directory => (await ctx.workspaces.create({ path: directory })).workspaceId,
    openWorkspace,
  })
  const copyLinks = new CopyLinks({
    gamesFolder,
    downloadCopy: (projectId, parent) => outcome(() => remote.downloadCopy(projectId, parent)),
    openWorkspace,
    warn,
  })

  ctx.remoteAccess.whenAccess('projectHistory/status', function* () {
    yield ctx.sidebarRightTabs.register({
      id: TAB_ID,
      kind: TAB_KIND,
      priority: 'builtin',
      title: () => t('tab.title'),
      guide: [{ id: 'history', order: 3, title: () => t('guide.title'), description: () => t('guide.description'), icon: IconClockOutlineRegular }],
    })
    yield ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: TAB_ID,
      locale: NS,
      inject: (scopeKey: string): HistoryTabInjected => ({ ...operations, sessionId: brandString<SessionId>(scopeKey), keyedHooks }),
    }, HistoryTab))
    yield ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab.title',
      key: TAB_ID,
      locale: NS,
    }, HistoryTabTitle))
    yield ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
      name: 'conversation.session.header.utilities',
      id: 'project-history',
      order: HISTORY_BUTTON_ORDER,
      locale: NS,
      inject: (): HistoryButtonInjected => ({ keyedHooks, openHistory }),
    }, HistoryButton))
    yield ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'project-history',
      order: BANNER_ORDER,
      locale: NS,
      inject: (): SyncBannerInjected => ({ keyedHooks, hooks: { dismissed }, openHistory, dismiss }),
    }, SyncBanner))
    yield ctx.slots.inject('workspace.game-project.actions', () => ctx.slots.register({
      name: 'workspace.game-project.actions',
      id: 'project-history.continue',
      order: CONTINUE_ORDER,
      locale: NS,
      inject: (): ContinueButtonInjected => ({
        hooks: { offer: continueGames.offer },
        readOffer: () => { continueGames.readOffer() },
        openContinue: () => { continueGames.open() },
      }),
    }, ContinueButton))
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'project-history.continue',
      locale: NS,
      inject: (): ContinueDialogInjected => ({
        hooks: { continue: continueGames.state },
        close: () => { continueGames.close() },
        reload: () => { continueGames.reload() },
        openHere: (projectId, directory) => { continueGames.openHere(projectId, directory) },
        download: (projectId) => { continueGames.download(projectId) },
        restore: (projectId) => { continueGames.restore(projectId) },
      }),
    }, ContinueDialog))
    yield ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'project-history.copy',
      locale: NS,
      inject: (): CopyDialogInjected => ({
        hooks: { copy: copyLinks.state },
        open: () => { copyLinks.open() },
        close: () => { copyLinks.close() },
      }),
    }, CopyDialog))
    yield copyLinks.follow(desktopCopyLinks())
  })
}

/**
 * The Desktop app's read-only copy links, which only its application page has.
 * @returns them, or undefined outside the Desktop app.
 */
function desktopCopyLinks(): DesktopCopyLinks | undefined {
  return (globalThis as typeof globalThis & { dshDesktop?: { readonly wasdLinks?: DesktopCopyLinks } }).dshDesktop?.wasdLinks
}

/**
 * Mount the `projectHistory` Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated `projectHistory` Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountProjectHistory(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.projectHistory', ...inject.slice(1)], registerUi)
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
