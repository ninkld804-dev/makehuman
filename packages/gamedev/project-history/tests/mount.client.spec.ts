// @vitest-environment jsdom
/**
 * Registration of project history's browser half: the `projectHistory` Remote, then, while the Peer may read statuses,
 * the History tab type with its guide entry, its body and chip title, the header's History button, the banner above the
 * message box, the Continue a game and read-only copy dialogs, the Continue a game button of the Create game project
 * dialog, and, in the Desktop app, the following of its read-only copy links; disposing the plugin withdraws all of them
 * before the Remote.
 */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { StaticRemoteAccess, TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  ContinueButton, ContinueDialog, CopyDialog, type ContinueButtonInjected, type ContinueDialogInjected, type CopyDialogInjected,
} from '../src/client/AccountDialogs.tsx'
import { HistoryTab, HistoryTabTitle, type HistoryTabInjected } from '../src/client/HistoryTab.tsx'
import { en, NS } from '../src/client/locales.ts'
import { inject, mountProjectHistory, TAB_ID, TAB_KIND } from '../src/client/mount.ts'
import { HistoryButton, SyncBanner, type HistoryButtonInjected } from '../src/client/SessionViews.tsx'
import { DIRECTORY, SESSION, SIGNED_IN, projectStatus } from './support.client.ts'

const contribution: TypertRemoteContribution = { package: '@deepseek-ai/dsh-project-history', descriptors: [] }

/** The Remote double, accepting the generated `projectHistory` contribution as the Client Remote service would. */
class MountingRemote extends TestRemote {
  readonly steps: string[] = []

  override $mount(value?: TypertRemoteContribution): Promise<() => Promise<void>> {
    this.steps.push(`mounted ${value?.package ?? ''}`)
    return Promise.resolve(async () => { this.steps.push('unmounted') })
  }
}

const SLOTS = [
  'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'conversation.session.header.utilities', 'conversation.input.dock', 'shell.overlay',
  'workspace.game-project.actions',
] as const

async function bench(allows: (action: string) => boolean = () => true) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  new StaticRemoteAccess(ctx, allows)
  const projectHistory = {
    status: vi.fn(async (directory: string) => ({ ok: true as const, value: projectStatus({ state: 'up-to-date' }, { directory }) })),
    backupSettings: vi.fn(async () => ({ ok: true as const, value: SIGNED_IN })),
    accountProjects: vi.fn(async () => ({ ok: true as const, value: { signedIn: true, projects: [] } })),
    download: vi.fn(async () => ({ ok: true as const, value: { directory: '/games/racer', workspaceId: 'workspace-9' } })),
    downloadCopy: vi.fn(async () => ({ ok: true as const, value: { directory: '/games/racer 2', workspaceId: 'workspace-copy' } })),
    restoreBackup: vi.fn(async () => ({ ok: true as const, value: undefined })),
  }
  const gameProject = { defaults: vi.fn(async () => ({ ok: true as const, value: { directory: '/Users/me/Documents/WASD Engine', required: false } })) }
  const remote = new MountingRemote(ctx, { projectHistory, gameProject })
  const kinds = new Map<string, SidebarRightTabDefinition>()
  ctx.provide('sidebarRightTabs', {
    register: (definition: SidebarRightTabDefinition) => {
      kinds.set(definition.kind, definition)
      return () => { kinds.delete(definition.kind) }
    },
  } as never)
  const openTab = vi.fn()
  ctx.provide('sidebarRight', { openTab } as never)
  const create = vi.fn(async ({ path }: { path: string }) => ({ workspaceId: `workspace-of-${path}` }))
  ctx.provide('workspaces', { create } as never)
  const openWorkspace = vi.fn(async () => {})
  ctx.provide('uiWorkspace', { openWorkspace } as never)
  ctx.slots.register({
    name: 'root',
    children: {
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
      'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session' },
      'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
      'conversation.input.dock': { kind: 'list', scope: 'session' },
      'shell.overlay': { kind: 'list', scope: 'root' },
      'workspace.game-project.actions': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply: (child: Context) => mountProjectHistory(child, contribution) })
  await fiber.await()
  const entries = (slot: (typeof SLOTS)[number]) => ctx.slots.entries(slot)
  return { ctx, fiber, remote, projectHistory, kinds, openTab, create, openWorkspace, entries, locale }
}

function face(value: object | undefined): object {
  if (value === undefined) throw new Error('slot entry injected no face')
  return value
}

describe('project history browser plugin', () => {
  it('declares the browser services it needs', () => {
    expect(inject).toEqual(['remote', 'slots', 'locale', 'remoteAccess', 'sidebarRightTabs', 'sidebarRight', 'workspaces', 'uiWorkspace'])
  })

  it('mounts its Remote, registers the History UI, and withdraws it all before the Remote', async () => {
    const f = await bench()
    expect(f.remote.steps).toEqual(['mounted @deepseek-ai/dsh-project-history'])
    const type = f.kinds.get(TAB_KIND)
    expect(type).toMatchObject({ id: TAB_ID, kind: 'history', priority: 'builtin' })
    expect(type?.title('sidebar://history')).toBe(en['tab.title'])
    expect(type?.guide?.[0]).toMatchObject({ id: 'history' })
    expect(type?.guide?.[0]?.description?.()).toBe(en['guide.description'])

    const [tab] = f.entries('sidebar.right.pane.tab')
    expect(tab).toMatchObject({ component: HistoryTab, locale: NS })
    expect(tab?.options.key).toBe(TAB_ID)
    expect(f.entries('sidebar.right.pane.tab.title')[0]).toMatchObject({ component: HistoryTabTitle, locale: NS })
    expect(f.entries('conversation.session.header.utilities')[0]).toMatchObject({ component: HistoryButton, locale: NS })
    expect(f.entries('conversation.input.dock')[0]).toMatchObject({ component: SyncBanner, locale: NS })
    expect(f.entries('shell.overlay').map(entry => entry.component)).toEqual([ContinueDialog, CopyDialog])
    expect(f.entries('workspace.game-project.actions')[0]).toMatchObject({ component: ContinueButton, locale: NS })

    // The tab's face reads the Session's folder status through the Remote, and the button opens the tab.
    const tabFace = face(tab?.inject?.(SESSION as never)) as HistoryTabInjected
    expect(tabFace.sessionId).toBe(SESSION)
    const unsubscribe = tabFace.keyedHooks.status(DIRECTORY).subscribe(() => {})
    await vi.waitFor(() => { expect(f.projectHistory.status).toHaveBeenCalledWith(DIRECTORY) })
    unsubscribe()
    const button = face(f.entries('conversation.session.header.utilities')[0]?.inject?.()) as HistoryButtonInjected
    button.openHistory()
    expect(f.openTab).toHaveBeenCalledWith(TAB_KIND)

    await f.fiber.dispose()
    for (const slot of SLOTS) expect(f.entries(slot), slot).toEqual([])
    expect(f.kinds.size).toBe(0)
    expect(f.remote.steps).toEqual(['mounted @deepseek-ai/dsh-project-history', 'unmounted'])
    expect(f.locale.bind(NS)('tab.title')).toBe('tab.title')
  })

  it('downloads a game from Continue a game into the folder the Create game project dialog suggests, and opens its Workspace', async () => {
    const f = await bench()
    const button = face(f.entries('workspace.game-project.actions')[0]?.inject?.()) as ContinueButtonInjected
    const dialog = face(f.entries('shell.overlay')[0]?.inject?.()) as ContinueDialogInjected
    button.openContinue()
    expect(dialog.hooks.continue.getSnapshot().open).toBe(true)
    dialog.download('id-racer')
    await vi.waitFor(() => { expect(f.openWorkspace).toHaveBeenCalledWith('workspace-9') })
    expect(f.projectHistory.download).toHaveBeenCalledWith('id-racer', '/Users/me/Documents/WASD Engine')
    expect(dialog.hooks.continue.getSnapshot().open).toBe(false)
    dialog.openHere('id-cube', DIRECTORY)
    await vi.waitFor(() => { expect(f.openWorkspace).toHaveBeenLastCalledWith(`workspace-of-${DIRECTORY}`) })
    expect(f.create).toHaveBeenCalledWith({ path: DIRECTORY })
  })

  it('follows the Desktop app\'s read-only copy links, opens a copy in the games folder after asking, and stops when withdrawn', async () => {
    const project = '0b9c7a52-3f1e-4c8d-9a6b-2e5f7d1c4a90'
    const waiting = [`wasdengine://playtest/${project}`]
    const listeners = new Set<() => void>()
    const wasdLinks = {
      takePlaytests: vi.fn(async () => waiting.splice(0)),
      subscribe: vi.fn((listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }),
    }
    vi.stubGlobal('dshDesktop', { wasdLinks })
    onTestFinished(() => { vi.unstubAllGlobals() })
    const f = await bench()
    const dialog = face(f.entries('shell.overlay')[1]?.inject?.()) as CopyDialogInjected
    await vi.waitFor(() => { expect(dialog.hooks.copy.getSnapshot().projectId).toBe(project) })
    dialog.open()
    await vi.waitFor(() => { expect(f.openWorkspace).toHaveBeenCalledWith('workspace-copy') })
    expect(f.projectHistory.downloadCopy).toHaveBeenCalledWith(project, '/Users/me/Documents/WASD Engine')
    expect(dialog.hooks.copy.getSnapshot().projectId).toBeUndefined()
    expect(listeners.size).toBe(1)
    await f.fiber.dispose()
    expect(listeners.size).toBe(0)
  })

  it('registers no UI while the Peer may not read statuses', async () => {
    const f = await bench(action => action !== 'projectHistory/status')
    for (const slot of SLOTS) expect(f.entries(slot), slot).toEqual([])
    expect(f.kinds.size).toBe(0)
    expect(f.projectHistory.backupSettings).not.toHaveBeenCalled()
  })

  it('loads the browser entry through its generated Remote contribution', async () => {
    vi.doMock('@deepseek-ai/dsh-project-history/remote', () => ({ default: contribution }))
    onTestFinished(() => { vi.doUnmock('@deepseek-ai/dsh-project-history/remote') })
    const browser = await import('../src/client/index.ts')
    expect(browser.inject).toEqual(inject)
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(SlotRegistry).await()
    ctx.provide('locale', new LocaleRuntime(ctx))
    new StaticRemoteAccess(ctx, () => false)
    const remote = new MountingRemote(ctx, { projectHistory: {} })
    for (const name of ['sidebarRightTabs', 'sidebarRight', 'workspaces', 'uiWorkspace']) ctx.provide(name, {} as never)
    const fiber = ctx.plugin({ inject: [...browser.inject], apply: browser.apply })
    await fiber.await()
    expect(remote.steps).toEqual(['mounted @deepseek-ai/dsh-project-history'])
    await fiber.dispose()
    expect(remote.steps).toEqual(['mounted @deepseek-ai/dsh-project-history', 'unmounted'])
  })
})
