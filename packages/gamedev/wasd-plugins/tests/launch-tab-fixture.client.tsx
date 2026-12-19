/**
 * Test setting of the right Sidebar's Launch page tab: a Session with a folder, the launch page reads the tab gets, the
 * face the registration gives the tab, and the tab information its body reads.
 */
import { render } from '@testing-library/react'
import { vi, type Mock } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate, workspaceSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { PaneId, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LaunchPageRead, LaunchTabInjected } from '../src/client/launch-view.ts'
import { LaunchPageTab } from '../src/client/LaunchPageTab.tsx'
import { en } from '../src/client/locales.ts'
import type { WasdLaunchGame, WasdLaunchPageView, WasdVisibilityChange } from '../src/types.ts'

/** English copy. */
export const t = makeTranslate(en)
/** The Session whose tab a test renders. */
export const SESSION = brandString<SessionId>('session-1')
/** The Session's folder. */
export const FOLDER = '/games/neon'
/** The game's launch page. */
export const PAGE_URL = 'https://site.test/games/neon-drift-ab12'

/** A live game with three versions: the latest plays in browsers, the second is desktop only, the first plays too. */
export const GAME: WasdLaunchGame = {
  title: 'Neon Drift',
  url: PAGE_URL,
  visibility: 'public',
  version: 3,
  description: 'Race the neon city before the lights go out.',
  imageUrl: 'https://files.test/cover.png',
  animationUrl: 'https://files.test/preview.webp',
  comments: 4,
  releases: [
    {
      version: 3, web: true, releasedAt: '2026-12-03T10:00:00Z', notes: 'Faster cars at night.', playUrl: 'https://games.test/neon/3/index.html',
      webBytes: 44_354_765,
    },
    { version: 2, web: false, releasedAt: '2026-11-20T10:00:00Z' },
    { version: 1, web: true, releasedAt: '2026-11-09T10:00:00Z', playUrl: 'https://games.test/neon/1/index.html', webBytes: 30_000_000 },
  ],
  downloads: [{ platform: 'windows', status: 'clean', bytes: 81_788_928 }, { platform: 'macos', status: 'pending' }],
}

/** The page of {@link GAME} as the site answered for it. */
export const LIVE: Extract<WasdLaunchPageView, { state: 'published' }> = {
  state: 'published', game: GAME, source: { kind: 'site' }, releasing: false,
}

/** What a rendered tab starts with. */
export interface LaunchTabOptions {
  /** The reads the tab gets in turn; the last repeats. */
  readonly reads?: readonly LaunchPageRead[]
  readonly visible?: boolean
  readonly cwd?: string
  readonly workspace?: string
  /** What a visibility change answers. */
  readonly change?: WasdVisibilityChange
  /** What a request to the agent answers: undefined once queued, else why not. */
  readonly publish?: string
}

/** A rendered Launch page tab: the face's operations as mocks, and the tab's command binding. */
export interface RenderedLaunchTab {
  readonly readPage: Mock<LaunchTabInjected['readPage']>
  readonly setVisibility: Mock<LaunchTabInjected['setVisibility']>
  readonly publish: Mock<LaunchTabInjected['publish']>
  readonly openPage: Mock<LaunchTabInjected['openPage']>
  readonly copyText: Mock<LaunchTabInjected['copyText']>
  /** Counts into {@link RenderedLaunchTab.revision}, as the registration does. */
  readonly refresh: Mock<LaunchTabInjected['refresh']>
  readonly bindCommands: Mock<SidebarRightTabInfo['tab']['actions']['bindCommands']>
  /** The launch page revision that the registration grows after each change. */
  readonly revision: SnapshotStore<number>
}

/**
 * Render the Launch page tab's body for {@link SESSION}.
 * @param options - the Session's folder, the reads, and the tab's state.
 * @returns the face's operations, and the revision the registration grows.
 */
export function renderLaunchTab(options: LaunchTabOptions = {}): RenderedLaunchTab {
  const sessions: SessionListState = {
    ids: [SESSION],
    byId: {
      [SESSION]: {
        id: SESSION, displayTitle: 'Neon', running: false, blank: false, updatedAt: 0, retainedBy: {},
        ...options.cwd === undefined ? {} : { cwd: options.cwd },
      },
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const empty = workspaceSnapshot()
  const workspaces = options.workspace === undefined ? empty : {
    ...empty,
    items: [{ workspaceId: brandString<WorkspaceId>('w1'), path: options.workspace, title: 'Neon', sessionIds: [SESSION], createdAt: '', updatedAt: '' }],
  }
  const revision = createSnapshotStore(0, { flush: 'sync' })
  const reads = [...options.reads ?? [{ view: LIVE }]]
  const next = (): LaunchPageRead => (reads.length > 1 ? reads.shift() : reads[0]) ?? { view: LIVE }
  const readPage = vi.fn<LaunchTabInjected['readPage']>(() => Promise.resolve(next()))
  const setVisibility = vi.fn<LaunchTabInjected['setVisibility']>(() => Promise.resolve(options.change ?? { ok: false, reason: 'gone' }))
  const publish = vi.fn<LaunchTabInjected['publish']>(() => Promise.resolve(options.publish))
  const openPage = vi.fn<LaunchTabInjected['openPage']>()
  const copyText = vi.fn<LaunchTabInjected['copyText']>(() => Promise.resolve(true))
  // As the registration counts each Reload into the revision.
  const refresh = vi.fn<LaunchTabInjected['refresh']>(() => { revision.set(revision.getSnapshot() + 1) })
  const bindCommands = vi.fn<SidebarRightTabInfo['tab']['actions']['bindCommands']>(() => () => {})
  const info: SidebarRightTabInfo = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: brandString<PaneId>('pane-1'), isFloating: false },
    tab: {
      id: brandString<TabId>('tab-1'),
      kind: 'launch-page',
      contentId: 'launch-page',
      title: 'Launch page',
      visible: options.visible ?? true,
      navigation: { address: 'sidebar://launch-page', params: undefined, revision: 0 },
      signal: new AbortController().signal,
      actions: { bindCommands, openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() },
    },
  }
  render(
    <LaunchPageTab
      sessionId={SESSION}
      useSessions={bindSnapshotSelector(createSnapshotStore(sessions))}
      useWorkspaces={bindSnapshotSelector(createSnapshotStore(workspaces))}
      useTabInfo={() => info}
      useRevision={bindSnapshotSelector(revision)}
      readPage={readPage}
      setVisibility={setVisibility}
      publish={publish}
      openPage={openPage}
      copyText={copyText}
      refresh={refresh}
      t={t}
    />,
  )
  return { readPage, setVisibility, publish, openPage, copyText, refresh, bindCommands, revision }
}
