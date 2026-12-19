// @vitest-environment jsdom
/**
 * The shipped Web client composition: WASD Engine Plugins registers the Export / Share button among the Session header actions
 * and among the New Session options, which a blank Session shows while its header has no actions, the Play and Build
 * switch in the sidebar's mode seat with the Play page as its main panel, the first build tip among the model seat's
 * callouts, which learns from the account settings plugin when the AI usage is used up, the Chat Definition that leaves
 * the new game guidance out of the conversation, and the share card's body, whose Share on Explore asks the Session's
 * agent to release the game, the right Sidebar's video preview, and its Launch page tab with the tab's guide card, which a
 * Session's own finished release opens; unloading the plugin removes all of them. A Desktop
 * window opens on the Play page when it starts, and a Web window on the Conversation. A Desktop window installs a game
 * from the site's Install button in the Play page without loading the page again, and opens the game's page for every
 * other game link.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LayoutController } from '@deepseek-ai/dsh-client-ui-layout/client'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { afterEach, expect, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ActionCardId } from '@deepseek-ai/dsh-action-cards/types'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DesktopWasdLink, DesktopWasdLinksBridge } from '../src/types.ts'
import { PLAY_PANEL } from '../src/client/play.ts'
import { PlayBuildToggle } from '../src/client/PlayBuildToggle.tsx'
import { PlayPage, type PlayPageInjected } from '../src/client/PlayPage.tsx'
import { FirstBuildTip, type FirstBuildTipInjected } from '../src/client/FirstBuildTip.tsx'
import { ExportShareButton } from '../src/client/ExportShareButton.tsx'
import { newGameGuidanceDefinition } from '../src/client/new-game-guidance.ts'
import { en } from '../src/client/locales.ts'
import { SHARE_CARD_ACTION } from '../src/client/ShareCard.tsx'
import { VIDEO_PREVIEW_ID } from '../src/client/video.ts'
import { VideoPreview } from '../src/client/VideoPreview.tsx'
import { LAUNCH_TAB_ID, LAUNCH_TAB_KIND } from '../src/client/mount.ts'
import type { LaunchTabInjected } from '../src/client/launch-view.ts'
import { LaunchPageTab, LaunchPageTabTitle } from '../src/client/LaunchPageTab.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'

const it = createClientTest({ roster: webApp })

const SELF = '@deepseek-ai/dsh-wasd-plugins'

// Whether a `main` entry's injected face is the Play page's, which the plugin registers with its `hooks`.
function isPlayPageFace(face: unknown): face is PlayPageInjected {
  return typeof face === 'object' && face !== null && 'hooks' in face
}

// Whether a right Sidebar tab body's injected face is the Launch page tab's.
function isLaunchFace(face: unknown): face is LaunchTabInjected {
  return typeof face === 'object' && face !== null && 'readPage' in face
}

// Whether a model seat callout's injected face is the first build tip's.
function isTipFace(face: unknown): face is FirstBuildTipInjected {
  return typeof face === 'object' && face !== null && 'watchFolder' in face
}

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('registers the Export / Share button, the Play page and its switch, the first build tip, and the new game guidance Definition, and removes them on unload', async ({ mock, start }) => {
  // The tier proxies a Remote namespace that a roster module injects or the mock answers; the first build tip
  // waits for Agent Teams' namespace, which no roster module injects.
  mock.unary('agentTeams/setEnabled', undefined)
  const c = await start()
  const placements = () => (['conversation.session.header.actions', 'conversation.hero.options'] as const).map(slot => c.ctx.slots.entries(slot)
    .filter(entry => entry.component === ExportShareButton)
    .map((entry) => {
      const face: unknown = typeof entry.inject === 'function' ? entry.inject() : undefined
      return [slot, entry.options.id, entry.options.order, typeof face === 'object' && face !== null && 'placement' in face ? face.placement : undefined]
    }))
  expect(placements()).toEqual([
    [['conversation.session.header.actions', 'wasd-export-share', -9, 'header']],
    [['conversation.hero.options', 'wasd-export-share', -9, 'newSession']],
  ])
  const play = () => [
    ...c.ctx.slots.entries('sidebar.mode').filter(entry => entry.component === PlayBuildToggle).map(() => 'switch'),
    ...c.ctx.slots.entries('main').filter(entry => entry.component === PlayPage).map(entry => entry.options.key),
  ]
  expect(play()).toEqual(['switch', PLAY_PANEL])
  expect(c.ctx.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  const tips = () => c.ctx.slots.entries('conversation.input.model.callout')
    .filter(entry => entry.component === FirstBuildTip)
    .map(entry => entry.options.id)
  expect(tips()).toEqual(['wasd-first-build'])
  const guidance = () => c.ctx.uiConversation.events.entries()
    .filter(definition => definition.kind === newGameGuidanceDefinition.kind)
    .map(definition => definition.target)
  expect(guidance()).toEqual(['chat'])

  await c.unload(SELF)
  expect(placements()).toEqual([[], []])
  expect(play()).toEqual([])
  expect(tips()).toEqual([])
  expect(guidance()).toEqual([])
}, 60_000)

it('tells the first build tip when the account\'s AI usage is used up, until the account settings plugin unloads', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const c = await start()
  // The tip's model directory needs an open Session, which this client has none of.
  vi.spyOn(c.ctx.modelDirectories, 'directoryFor').mockReturnValue({} as never)
  const entry = c.ctx.slots.entries('conversation.input.model.callout').find(item => item.component === FirstBuildTip)
  const face: unknown = entry?.inject?.(brandString<SessionId>('session-1') as never)
  if (!isTipFace(face)) throw new Error('the first build tip is not registered')
  const usedUp = () => face.hooks.usedUp.getSnapshot()
  expect(usedUp()).toBe(false)
  c.mock.remote.account.getBalance.mockResolvedValue({
    ok: true,
    value: {
      status: 'ready', value: [], bonusWallets: [], allowance: { remainingPercent: 0, remainingShare: 0, plan: 'free', usedUp: true },
    },
  })
  c.mock.streams.push('account/watch', {
    type: 'snapshot',
    state: { status: 'credential-stored', attempt: null, links: { usageUrl: 'https://site.test/usage', topUpUrl: 'https://site.test/top_up' } },
  })
  await vi.waitFor(() => { expect(usedUp()).toBe(true) })
  await c.unload('@deepseek-ai/dsh-client-ui-settings-account')
  expect(usedUp()).toBe(false)
}, 60_000)

it('previews MP4, M4V, MOV, and WebM files in the right Sidebar, and stops on unload', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  const c = await start()
  const chosen = () => ['clip.mp4', 'clip.M4V', 'clip.mov', 'clip.webm'].map(path => c.ctx.documentPreviews.candidates(path)[0]?.id)
  expect(chosen()).toEqual([VIDEO_PREVIEW_ID, VIDEO_PREVIEW_ID, VIDEO_PREVIEW_ID, VIDEO_PREVIEW_ID])
  expect(c.ctx.documentPreviews.candidates('clip.mp4')[0]?.title()).toBe('Video')
  const bodies = () => c.ctx.slots.entries('sidebar.right.tab.document')
    .filter(entry => entry.component === VideoPreview)
    .map(entry => entry.options.key)
  expect(bodies()).toEqual([VIDEO_PREVIEW_ID])
  await c.unload(SELF)
  expect(chosen()).toEqual([undefined, undefined, undefined, undefined])
  expect(bodies()).toEqual([])
}, 60_000)

it('opens a Desktop window on the Play page once, behind the navigation under way, and leaves later choices alone', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  const links: DesktopWasdLinksBridge = {
    take: () => Promise.resolve([]), takePlaytests: () => Promise.resolve([]), subscribe: () => () => {},
  }
  vi.stubGlobal('dshDesktop', { wasdLinks: links })
  const select = vi.spyOn(LayoutController.prototype, 'selectPanel')
  const c = await start()
  expect(c.ctx.layout.panelInfo.getSnapshot().activePanelId).toBe(PLAY_PANEL)
  expect(select.mock.calls).toContainEqual([PLAY_PANEL, { supersede: false }])
  // The user goes to Build; the page registers again in the layout that returns after a reload, and stays behind.
  c.ctx.layout.selectPanel(null)
  await c.reload('@deepseek-ai/dsh-client-ui-layout')
  expect(c.ctx.slots.entries('main').filter(entry => entry.component === PlayPage).map(entry => entry.options.key)).toEqual([PLAY_PANEL])
  expect(c.ctx.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
}, 60_000)

it('installs from the site\'s Install button in the Play page without loading the page again, and opens the game\'s page for every other link', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  mock.unary('wasdPlugins/links', { ok: true, value: { explore: 'https://site.test/explore' } })
  mock.unary('wasdPlugins/installGame', { ok: true, value: { ok: true } })
  const waiting: DesktopWasdLink[][] = [[{ url: 'wasdengine://games/sky-keep?install=1', source: { kind: 'play', origin: 'https://site.test' } }]]
  let notify = (): void => {}
  const links: DesktopWasdLinksBridge = {
    take: () => Promise.resolve(waiting.shift() ?? []),
    takePlaytests: () => Promise.resolve([]),
    subscribe: (listener) => {
      notify = listener
      return () => { notify = () => {} }
    },
  }
  vi.stubGlobal('dshDesktop', { wasdLinks: links })
  const c = await start()
  // The address the Play page was last asked to show.
  const shown = () => {
    const entry = c.ctx.slots.entries('main').find(item => item.component === PlayPage)
    const face: unknown = typeof entry?.inject === 'function' ? entry.inject() : undefined
    if (!isPlayPageFace(face)) throw new Error('the Play page is not registered')
    return face.hooks.navigation.getSnapshot()?.url
  }
  const installs = () => mock.log.calls('wasdPlugins/installGame').map(call => call.args)
  await vi.waitFor(() => { expect(installs()).toEqual([[{ slug: 'sky-keep', version: 0 }]]) })
  // The Play page stays at the page the player clicked Install on.
  expect(shown()).toBeUndefined()
  // A link from the system browser opens the game's page, where the player chooses Install.
  waiting.push([{ url: 'wasdengine://games/sky-keep?install=1&v=2', source: { kind: 'system' } }])
  notify()
  await vi.waitFor(() => { expect(shown()).toBe('https://site.test/games/sky-keep?v=2') })
  expect(installs()).toHaveLength(1)
}, 60_000)

it('registers the share card\'s body, whose Share on Explore asks the Session\'s agent to release the game, and removes it on unload', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  const c = await start()
  const body = () => c.ctx.actionCards.source.getSnapshot().get(SHARE_CARD_ACTION)
  const registered = body()
  if (registered === undefined) throw new Error('the share card has no body')
  expect(registered.locale).toBe('wasdPlugins')
  const sessionId = brandString<SessionId>('session-1')
  const send = vi.fn((_text: string) => Promise.resolve())
  vi.spyOn(c.ctx.sessions, 'scope').mockImplementation(id => id === sessionId ? { get: () => ({ send }) } as never : undefined)
  const actCard = vi.fn(() => Promise.resolve(undefined))
  const proposal = {
    cardId: brandString<ActionCardId>('answer-1'), turn: 1, action: SHARE_CARD_ACTION, title: 'Share Neon Drift', brief: 'Get a link anyone can play.', details: {},
  }
  // Bound as the card frame binds a body's locale.
  render(<>{registered.render({
    proposal, decision: undefined, sessionId, summary: proposal.title, fallback: null, Folded: () => null, act: actCard,
  }, c.ctx.locale.bind(registered.locale))}</>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['share.explore'] })) })
  // The prompt the Export / Share dialog sends for a share on Explore of the project's game, without notes, with the Web build.
  expect(send).toHaveBeenCalledWith(en['share.prompt'].replace('{arguments}', JSON.stringify({ visibility: 'public', web: true })))
  expect(actCard).toHaveBeenCalledWith('share', { visibility: 'public' })
  await c.unload(SELF)
  expect(body()).toBeUndefined()
}, 60_000)

it('registers the Launch page tab with its guide card, opens it for a Session\'s own release, and removes it on unload', async ({ mock, start }) => {
  mock.unary('agentTeams/setEnabled', undefined)
  const sessionId = brandString<SessionId>('session-1')
  // A release that finished before the window followed opens nothing.
  mock.stream('wasdPlugins/launchPageChanges', (_args, stream) => { stream.push({ revision: 2, released: { revision: 2, sessionId } }) })
  const c = await start()
  const registered = () => c.ctx.sidebarRightTabs.get(LAUNCH_TAB_KIND)?.id
  const guide = () => c.ctx.sidebarRightTabs.guide()
    .filter(box => box.kind === LAUNCH_TAB_KIND)
    .map(box => [box.id, box.order, box.title(), box.description?.()])
  const bodies = () => c.ctx.slots.entries('sidebar.right.pane.tab').filter(entry => entry.component === LaunchPageTab)
  const seats = () => [
    ...bodies().map(entry => entry.options.key),
    ...c.ctx.slots.entries('sidebar.right.pane.tab.title').filter(entry => entry.component === LaunchPageTabTitle).map(entry => entry.options.key),
  ]
  expect(registered()).toBe(LAUNCH_TAB_ID)
  expect(c.ctx.sidebarRightTabs.get(LAUNCH_TAB_KIND)?.title(`sidebar://${LAUNCH_TAB_KIND}`)).toBe(en['launch.tabTitle'])
  expect(guide()).toEqual([['launch-page', 4, en['launch.guideTitle'], en['launch.guideDescription']]])
  expect(seats()).toEqual([LAUNCH_TAB_ID, LAUNCH_TAB_ID])
  const opened = vi.spyOn(c.ctx.sidebarRight, 'openTabIn')
  // A change that is no release opens nothing; a release that finishes while the window follows opens the page.
  c.mock.streams.push('wasdPlugins/launchPageChanges', { revision: 3, released: { revision: 2, sessionId } })
  c.mock.streams.push('wasdPlugins/launchPageChanges', { revision: 4, released: { revision: 4, sessionId } })
  await vi.waitFor(() => { expect(opened).toHaveBeenCalledWith(sessionId, LAUNCH_TAB_KIND) })
  expect(opened).toHaveBeenCalledTimes(1)
  // The tab gets the Session's face; Reload reads every Launch page tab again.
  const face: unknown = bodies()[0]?.inject?.(sessionId as never)
  if (!isLaunchFace(face)) throw new Error('the Launch page tab is not registered')
  expect(face.sessionId).toBe(sessionId)
  const before = face.hooks.revision.getSnapshot()
  face.refresh()
  expect(face.hooks.revision.getSnapshot()).toBe(before + 1)
  await c.unload(SELF)
  expect(registered()).toBeUndefined()
  expect(guide()).toEqual([])
  expect(seats()).toEqual([])
}, 60_000)
