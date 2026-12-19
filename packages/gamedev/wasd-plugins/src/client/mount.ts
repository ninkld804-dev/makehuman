/**
 * Remote contribution and registrations of WASD Engine Plugins' browser half: the Export / Share button after the agent
 * preset label of each Session header, in the New Session row of a blank Session, and among each project's actions in
 * the projects view that replaces the conversation while the user builds games with another agent, where its dialog
 * writes the prompt for that agent from fixed rules instead of asking a Session's agent, the body of the share card
 * that the Session's agent offers below its answer, whose choices ask that agent to release the game, the Multiplayer
 * button after Export / Share and Add-ons in the header, the Play and Build switch in the sidebar's mode seat with the
 * Play page as the main panel {@link PLAY_PANEL} and the game library it shows, the first build tip beside the
 * composer's model seat, the Chat Definition that leaves the new game guidance after a game's first prompt out of the
 * conversation, the right Sidebar's preview of MP4, M4V, MOV, and WebM videos while the document preview runs
 * (`video.ts`), the right Sidebar's Launch page tab with its guide card, which shows the game page of a Session's
 * project as the WASD Engine site shows it, or how it will look before the game's first release, with a bar under it
 * that publishes the game and changes who can find it, and opens in a Session whose own agent finished a release
 * (`launch-page.ts`), and, where the Desktop Browser tabs can be driven, the window half
 * of the agent's Browser. A Desktop window also opens the confirmation pages the multiplayer tools ask for, and opens
 * the game links the shell hands the app in the Play page, where the Play button of a game's page installs the game
 * when needed and starts it. The Export / Share button and the share card's body exist while the Peer may read the
 * `wasdPlugins` Remote's project views, the body also only while the action card frame does, the Multiplayer button
 * while the Peer may read its multiplayer views, the Launch page tab while it may read launch pages, the Play page and
 * its switch while it may read the site links, the agent's Browser while it may follow the Browser commands, and the
 * link follower while it may follow the links; LiveShare keeps all of them for the owner. The first build tip exists
 * while the model seat, Agent Teams, and the workspace file Remote do. A Desktop window opens on the Play page once,
 * when it starts.
 */
import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { IconShareOutlineRegular, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-action-cards/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-wasd-plugins/remote'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type {
  WasdBrowserRequests, WasdDesktopPlatform, WasdLaunchPageChanges, WasdLibraryOutcome, WasdLibraryView, WasdLinkRequests,
  WasdMobilePlatform,
} from '../types.ts'
import { followBrowserRequests } from './browser.ts'
import { createDismissedProjects, dismissProject, FIRST_BUILD_EFFORT, watchHoldsNothing } from './first-build.ts'
import { FirstBuildTip, type FirstBuildTipInjected } from './FirstBuildTip.tsx'
import { desktopBridges, followGameLinks, followLibrary } from './library.ts'
import { followLaunchPageChanges } from './launch-page.ts'
import { LaunchPageTab, LaunchPageTabTitle } from './LaunchPageTab.tsx'
import { LAUNCH_TAB_KIND, type LaunchTabInjected } from './launch-view.ts'
import { followLinkRequests } from './links.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh, type WasdPluginsUiKey } from './locales.ts'
import { newGameGuidanceDefinition } from './new-game-guidance.ts'
import {
  ExportShareButton, ProjectExportShareButton, type ExportPlatform, type ExportShareAction, type ExportShareInjected,
  type ExportSharePlacement, type ProjectExportShareInjected, type ReleaseTarget, type ShareRequest,
} from './ExportShareButton.tsx'
import { MultiplayerButton, type MultiplayerButtonInjected, type MultiplayerRequest } from './MultiplayerButton.tsx'
import { createPlayNavigator, gamePage, PLAY_PANEL, type GameLink, type PlayRequest } from './play.ts'
import type { LaunchFailure } from './PlayLibrary.tsx'
import { PlayBuildToggle, type PlayBuildToggleInjected } from './PlayBuildToggle.tsx'
import { PlayPage, type PlayPageInjected } from './PlayPage.tsx'
import { SHARE_CARD_ACTION, ShareCardBody } from './ShareCard.tsx'
import { registerVideoPreview } from './video.ts'

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess', 'sessions']

/**
 * Order of the Export / Share button: right after the agent preset label (-10) in the header actions, and before the
 * branch and New worktree controls (0) in the New Session options.
 */
export const EXPORT_SHARE_ORDER = -9

/** Order of the Multiplayer button: after Export / Share (-9) and the game add-ons' Add-ons button (-8). */
export const MULTIPLAYER_ORDER = -7

/** Order of the Export / Share button among the actions beside a project's title in the projects view: first. */
export const PROJECT_EXPORT_SHARE_ORDER = 10

/** Registry id of the right Sidebar's Launch page tab type, also its slot key. */
export const LAUNCH_TAB_ID = '@deepseek-ai/dsh-wasd-plugins/launch-page'

export { LAUNCH_TAB_KIND }

/** Kind of the right Sidebar's Browser tab, where a Launch page tab opens the game's page when the window has one. */
const BROWSER_TAB_KIND = 'browser'

/** The prompt each Multiplayer dialog button sends. */
const MULTIPLAYER_PROMPTS: Readonly<Record<MultiplayerRequest, WasdPluginsUiKey>> = {
  setup: 'multiplayer.promptSetup',
  test: 'multiplayer.promptTest',
  server: 'multiplayer.promptServer',
}

/** The share prompt of each target, without and with the user's notes. */
const SHARE_PROMPTS = {
  linked: ['share.prompt', 'share.promptWithNotes'],
  same: ['share.promptSameGame', 'share.promptSameGameWithNotes'],
  new: ['share.promptNewGame', 'share.promptNewGameWithNotes'],
} as const satisfies Record<ReleaseTarget, readonly [WasdPluginsUiKey, WasdPluginsUiKey]>

/**
 * The `wasd_release_game` arguments a share asks for, as the prompt quotes them: the game project's folder in a prompt
 * for an agent outside WASD Engine, the visibility and whether the share adds the Web build, both named every time since
 * the agent asks the user for a choice that a request leaves out, and the game choice of a project that has a game. The
 * release builds Windows and macOS every time.
 * @param request - the share.
 * @param project - absolute game project folder, which another agent passes to WASD Engine's tools; absent for the
 * agent of the project's Session, whose tools know it.
 * @returns the arguments as one JSON object.
 */
export function shareArguments(request: ShareRequest, project?: string): string {
  return JSON.stringify({
    ...project === undefined ? {} : { project },
    visibility: request.visibility,
    web: request.web,
    ...request.target === 'linked' ? {} : { new_game: request.target === 'new' },
  })
}

/**
 * The tool calls an export asks for, as the prompt lists them, one per line: `wasd_export_desktop` for Windows and
 * macOS, `wasd_export_web` with its ZIP file for the Web, and `wasd_export_mobile` for Android and iOS, each with its
 * arguments as one JSON object, which starts with the game project's folder in a prompt for an agent outside WASD Engine.
 * @param platforms - the platforms, in the order the dialog lists them.
 * @param project - absolute game project folder, as {@link shareArguments} takes it.
 * @returns the lines.
 */
export function exportCalls(platforms: readonly ExportPlatform[], project?: string): string {
  const desktop = platforms.filter((platform): platform is WasdDesktopPlatform => platform === 'windows' || platform === 'macos')
  const mobile = platforms.filter((platform): platform is WasdMobilePlatform => platform === 'android' || platform === 'ios')
  const folder = project === undefined ? {} : { project }
  return [
    ...desktop.length === 0 ? [] : [`- \`wasd_export_desktop\` ${JSON.stringify({ ...folder, platforms: desktop })}`],
    ...platforms.includes('web') ? [`- \`wasd_export_web\` ${JSON.stringify({ ...folder, zip: true })}`] : [],
    ...mobile.length === 0 ? [] : [`- \`wasd_export_mobile\` ${JSON.stringify({ ...folder, platforms: mobile })}`],
  ].join('\n')
}

/** Translate one key of WASD Engine Plugins' copy. */
type Translate = (key: WasdPluginsUiKey, values?: Record<string, string>) => string

/**
 * The prompt of a dialog choice: the share of its target game with the notes, if any, or the export's tool calls.
 * @param t - the copy in the user's language.
 * @param action - the share or the export.
 * @param project - absolute game project folder, as {@link shareArguments} takes it.
 * @returns the prompt.
 */
function actionPrompt(t: Translate, action: ExportShareAction, project?: string): string {
  if (action.kind === 'export') return t('export.prompt', { calls: exportCalls(action.platforms, project) })
  const { request } = action
  const [prompt, withNotes] = SHARE_PROMPTS[request.target]
  const values = { arguments: shareArguments(request, project) }
  return request.notes === '' ? t(prompt, values) : t(withNotes, { ...values, notes: request.notes })
}

/**
 * The prompt for an agent outside WASD Engine that builds the game through WASD Engine's MCP server: the game
 * project's folder, then what the dialog asks the agent of a project's Session, with the folder among the tools'
 * arguments. Fixed rules write it from the choice; no model takes part.
 * @param t - the copy in the user's language.
 * @param projectDir - absolute game project folder.
 * @param action - the share or the export.
 * @returns the prompt.
 */
export function agentPrompt(t: Translate, projectDir: string, action: ExportShareAction): string {
  return `${t('agent.intro', { folder: projectDir })}\n\n${actionPrompt(t, action, projectDir)}`
}

/** Whether the window has yet to open on the Play page, as a Desktop window does once, when it starts. */
interface PlayAtStart {
  pending: boolean
}

function registerUi(ctx: Context, start: PlayAtStart): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'wasd-plugins: dictionaries')
  const t = ctx.locale.bind(NS)
  const remote = ctx.remote.wasdPlugins
  const send = async (sessionId: SessionId, text: string): Promise<string | undefined> => {
    const conversation = ctx.sessions.scope(sessionId)?.get('conversation')
    if (conversation === undefined) return 'The Session is not open.'
    try {
      await conversation.send(text)
      return undefined
    } catch (error) {
      return (error as Error).message
    }
  }
  ctx.remoteAccess.whenAccess('wasdPlugins/project', function* () {
    const readProject: ExportShareInjected['readProject'] = async (projectDir) => {
      const result = await remote.project(projectDir)
      return result.ok ? { view: result.value } : { error: result.error.message }
    }
    const injected = (placement: ExportSharePlacement) => (): ExportShareInjected => ({
      placement,
      readProject,
      startShare(sessionId: SessionId, request: ShareRequest) {
        return send(sessionId, actionPrompt(t, { kind: 'share', request }))
      },
      startExport(sessionId: SessionId, platforms: readonly ExportPlatform[]) {
        return send(sessionId, actionPrompt(t, { kind: 'export', platforms }))
      },
    })
    yield ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'wasd-export-share',
      order: EXPORT_SHARE_ORDER,
      locale: NS,
      inject: injected('header'),
    }, ExportShareButton))
    // The header shows no actions until a Session's first prompt, so a blank Session offers Export / Share in this row.
    yield ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
      name: 'conversation.hero.options',
      id: 'wasd-export-share',
      order: EXPORT_SHARE_ORDER,
      locale: NS,
      inject: injected('newSession'),
    }, ExportShareButton))
    // The projects view, which replaces the conversation while the user builds games with another agent, offers the
    // dialog for each project, and the dialog writes the prompt for that agent.
    yield ctx.slots.inject('game-mcp.projects.actions', () => ctx.slots.register({
      name: 'game-mcp.projects.actions',
      id: 'wasd-export-share',
      order: PROJECT_EXPORT_SHARE_ORDER,
      locale: NS,
      inject: (): ProjectExportShareInjected => ({
        readProject,
        prompt: (projectDir, action) => agentPrompt(t, projectDir, action),
        copyText: writeClipboard,
      }),
    }, ProjectExportShareButton))
  })
  // The share card that the Session's agent offers below its answer asks that agent to release the game, as the
  // Export / Share dialog does for the project's game, while the dialog exists; without the body the card offers Not now.
  ctx.inject(['actionCards'], (inner) => {
    inner.remoteAccess.whenAccess('wasdPlugins/project', () => inner.actionCards.register({
      action: SHARE_CARD_ACTION,
      locale: NS,
      Body: props => createElement(ShareCardBody, {
        ...props,
        share: (sessionId, visibility) => send(sessionId, actionPrompt(t, {
          kind: 'share', request: { visibility, notes: '', target: 'linked', web: true },
        })),
      }),
    }))
  })
  // The right Sidebar's Launch page tab, with its guide card, follows the launch pages' changes on this computer, and a
  // Session's own agent's finished release shows that Session the tab.
  ctx.inject(['sidebarRight', 'sidebarRightTabs'], (inner) => {
    inner.remoteAccess.whenAccess('wasdPlugins/launchPage', function* () {
      // The tabs read again when the Host counts a change or a tab's Reload is pressed.
      const revision = createSnapshotStore<number>(0)
      let changes = 0
      let refreshes = 0
      const publishRevision = (): void => { revision.set(changes + refreshes) }
      const injected = (scopeKey: string): LaunchTabInjected => ({
        sessionId: brandString<SessionId>(scopeKey),
        hooks: { revision },
        async readPage(folder) {
          const result = await remote.launchPage(folder)
          return result.ok ? { view: result.value } : { error: result.error.message }
        },
        async setVisibility(folder, visibility) {
          const result = await remote.setVisibility(folder, visibility)
          return result.ok ? result.value : { ok: false, reason: 'failed', message: result.error.message }
        },
        publish: (sessionId, visibility, target) => send(sessionId, actionPrompt(t, {
          kind: 'share', request: { visibility, notes: '', target, web: true },
        })),
        openPage(sessionId, url) {
          // The Desktop app's Browser tab shows the page beside the Session; elsewhere it opens in a new tab.
          if (inner.sidebarRightTabs.get(BROWSER_TAB_KIND) === undefined) window.open(url, '_blank', 'noopener,noreferrer')
          else inner.sidebarRight.openTabIn(sessionId, BROWSER_TAB_KIND, { params: { url } })
        },
        copyText: writeClipboard,
        refresh() {
          refreshes += 1
          publishRevision()
        },
      })
      yield inner.sidebarRightTabs.register({
        id: LAUNCH_TAB_ID,
        kind: LAUNCH_TAB_KIND,
        priority: 'builtin',
        title: () => t('launch.tabTitle'),
        // After the Game, Assets, Audio, and History cards (1 to 3), before the Browser and Workspace files cards (5 and 10).
        guide: [{
          id: 'launch-page', order: 4, title: () => t('launch.guideTitle'), description: () => t('launch.guideDescription'), icon: IconShareOutlineRegular,
        }],
      })
      yield ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab', key: LAUNCH_TAB_ID, locale: NS, inject: injected,
      }, LaunchPageTab))
      yield ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title', key: LAUNCH_TAB_ID, locale: NS,
      }, LaunchPageTabTitle))
      yield followLaunchPageChanges({
        // The Gateway's logical stream reopens the change stream after a carrier loss.
        follow: () => ctx.remote.$stream<WasdLaunchPageChanges>({
          name: 'WASD Engine launch pages',
          open: signal => remote.launchPageChanges(signal),
          ended: () => new Error('the WASD Engine launch page stream ended'),
        }),
        revision: (value) => {
          changes = value
          publishRevision()
        },
        show: (sessionId) => { inner.sidebarRight.openTabIn(sessionId, LAUNCH_TAB_KIND) },
        warn: (message, error) => { ctx.logger.warn(message, error) },
      })
    })
  })
  ctx.remoteAccess.whenAccess('wasdPlugins/multiplayer', function* () {
    const injected = (): MultiplayerButtonInjected => ({
      async readMultiplayer(projectDir) {
        const result = await remote.multiplayer(projectDir)
        return result.ok ? { view: result.value } : { error: result.error.message }
      },
      async ask(sessionId: SessionId, request: MultiplayerRequest) {
        const conversation = ctx.sessions.scope(sessionId)?.get('conversation')
        if (conversation === undefined) return 'The Session is not open.'
        try {
          await conversation.send(t(MULTIPLAYER_PROMPTS[request]))
          return undefined
        } catch (error) {
          return (error as Error).message
        }
      },
    })
    yield ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'wasd-multiplayer',
      order: MULTIPLAYER_ORDER,
      locale: NS,
      inject: injected,
    }, MultiplayerButton))
  })
  // Only a Desktop window opens a link without a click, handing `window.open` to the system browser; a browser would
  // block the window, and the tool gives the link instead. The Desktop carrier of the sidebar Browser marks such a
  // window, as it does for the Browser commands.
  ctx.inject(['sidebarBrowserAutomation', 'remoteAccess'], (inner) => {
    inner.remoteAccess.whenAccess('wasdPlugins/linkRequests', () => followLinkRequests({
      // The Gateway's logical stream reopens the link stream after a carrier loss.
      follow: () => ctx.remote.$stream<WasdLinkRequests>({
        name: 'WASD Engine links',
        open: signal => remote.linkRequests(signal),
        ended: () => new Error('the WASD Engine link stream ended'),
      }),
      claim: async (id) => {
        const result = await remote.claimLink(id)
        return result.ok && result.value
      },
      open: (url) => { window.open(url, '_blank', 'noopener,noreferrer') },
      warn: (message, error) => { ctx.logger.warn(message, error) },
    }))
  })
  // The Play page and its switch need the main column's panels; the site's links give the page its address.
  ctx.inject(['layout'], (inner) => {
    inner.remoteAccess.whenAccess('wasdPlugins/links', function* () {
      const explore = async (): Promise<string> => {
        const result = await remote.links()
        if (!result.ok) throw new Error(result.error.message)
        return result.value.explore
      }
      const navigator = createPlayNavigator()
      const library = createSnapshotStore<WasdLibraryView | undefined>(undefined)
      const playing = createSnapshotStore<PlayRequest | undefined>(undefined)
      let playSeq = 0
      // The latest Play request owns the status: an earlier one that settles later changes nothing.
      const play = async (link: GameLink): Promise<void> => {
        const seq = ++playSeq
        playing.set({ slug: link.slug, state: 'starting' })
        let failure: LaunchFailure | undefined
        try {
          const result = await remote.playGame(link.slug, link.version ?? 0)
          if (!result.ok) failure = { message: result.error.message }
          else if (!result.value.ok) {
            const { message, refusal } = result.value
            failure = { message, ...refusal === undefined ? {} : { refusal } }
          }
        } catch (error) {
          failure = { message: (error as Error).message }
        }
        if (seq === playSeq) playing.set(failure === undefined ? undefined : { slug: link.slug, state: 'failed', failure })
      }
      const outcome = async (call: Promise<RemoteResult<WasdLibraryOutcome>>): Promise<string | undefined> => {
        const result = await call
        if (!result.ok) return result.error.message
        return result.value.ok ? undefined : result.value.message
      }
      const desktop = desktopBridges()
      yield ctx.slots.inject('sidebar.mode', () => ctx.slots.register({
        name: 'sidebar.mode',
        locale: NS,
        inject: (): PlayBuildToggleInjected => ({
          play: () => { inner.layout.selectPanel(PLAY_PANEL) },
          build: (firstGame) => {
            inner.layout.selectPanel(null)
            if (firstGame) ctx.emit('workspace/game-project-request')
          },
        }),
      }, PlayBuildToggle))
      yield ctx.slots.inject('main', function* () {
        yield ctx.slots.register({
          name: 'main',
          key: PLAY_PANEL,
          locale: NS,
          inject: (): PlayPageInjected => ({
            hooks: { navigation: navigator.store, library, playing },
            dismissPlay: () => {
              if (playing.getSnapshot()?.state === 'failed') playing.set(undefined)
            },
            watchLibrary,
            explore,
            desktop: desktop.browser,
            remember: (url) => { navigator.remember(url) },
            last: () => navigator.last(),
            signIn: async (next) => {
              const result = await remote.siteSignInLink(next)
              if (result.ok) return result.value ?? undefined
              ctx.logger.warn(`wasd-plugins: the Play page could not sign in to the site: ${result.error.message}`)
              return undefined
            },
            openExternal: (url) => { window.open(url, '_blank', 'noopener,noreferrer') },
            install: (slug, version) => outcome(remote.installGame(slug, version)),
            launch: async (id, anyway) => {
              const result = await remote.launchGame(id, anyway)
              if (!result.ok) return { message: result.error.message }
              if (result.value.ok) return undefined
              return { message: result.value.message, ...result.value.refusal === undefined ? {} : { refusal: result.value.refusal } }
            },
            remove: id => outcome(remote.removeGame(id)),
            dismiss: (slug) => {
              void remote.dismissLibraryTask(slug).then((result) => {
                if (!result.ok) ctx.logger.warn(`wasd-plugins: a failed download could not be dismissed: ${result.error.message}`)
              })
            },
          }),
        }, PlayPage)
        // A navigation already under way, such as the restoration of the last Session, finishes behind the page.
        if (start.pending) {
          start.pending = false
          inner.layout.selectPanel(PLAY_PANEL, { supersede: false })
        }
      })
      // The library streams only while a Play page shows it.
      let following: { count: number; readonly stop: () => void } | undefined
      const watchLibrary = (): (() => void) => {
        following ??= {
          count: 0,
          stop: followLibrary({
            // The Gateway's logical stream reopens the library stream after a carrier loss.
            follow: () => ctx.remote.$stream<WasdLibraryView>({
              name: 'WASD Engine game library',
              open: signal => remote.library(signal),
              ended: () => new Error('the WASD Engine game library stream ended'),
            }),
            store: library,
            warn: (message, error) => { ctx.logger.warn(message, error) },
          }),
        }
        const watcher = following
        watcher.count++
        let released = false
        return () => {
          if (released) return
          released = true
          watcher.count--
          if (watcher.count === 0 && following === watcher) {
            watcher.stop()
            following = undefined
          }
        }
      }
      yield () => {
        following?.stop()
        following = undefined
      }
      // Only the Desktop shell hands the app game links: the site's Install and Play buttons and pages opened at a game.
      // Only the Install and Play buttons of the site in the Play page install or start a game; the follower opens every
      // other link's page.
      if (desktop.links !== undefined) {
        yield followGameLinks({
          links: desktop.links,
          site: async () => new URL(await explore()).origin,
          open: async (link) => {
            inner.layout.selectPanel(PLAY_PANEL)
            // The site's Install and Play buttons are on the game's page, which the Play page shows already: loading it
            // again would blank the page the player clicked on.
            if (link.play) {
              // The start runs on, so later links wait for none of it.
              void play(link)
              return undefined
            }
            if (link.install) return await outcome(remote.installGame(link.slug, link.version ?? 0))
            navigator.go(gamePage(new URL(await explore()).origin, link))
            return undefined
          },
          warn: (message, error) => { ctx.logger.warn(message, error) },
        })
      }
    })
  })
  // The guidance that follows the user's first prompt for a new game reaches the model but stays out of Chat.
  ctx.inject(['uiConversation'], (scope) => { scope.uiConversation.events.register(newGameGuidanceDefinition) })
  const dismissedProjects = createDismissedProjects()
  // The account settings plugin reads the account; without it the tip takes the account to have usage left.
  const usedUp = createSnapshotStore<boolean | undefined>(false)
  ctx.inject(['accountUi'], (scope) => {
    scope.effect(() => {
      const account = scope.accountUi.usedUp
      const read = (): void => { usedUp.set(account.getSnapshot()) }
      const unfollow = account.subscribe(read)
      read()
      return () => {
        unfollow()
        usedUp.set(false)
      }
    }, 'wasd-plugins: account usage')
  })
  ctx.inject(['modelDirectories', 'remote.agentTeams', 'remote.workspaceFiles'], (scope) => {
    scope.slots.inject('conversation.input.model.callout', () => scope.slots.register({
      name: 'conversation.input.model.callout',
      id: 'wasd-first-build',
      locale: NS,
      inject: (sessionId: SessionId): FirstBuildTipInjected => {
        const directory = scope.modelDirectories.directoryFor(sessionId)
        return {
          hooks: { modelDirectory: directory.store, dismissedProjects, usedUp },
          watchFolder: (folder, signal) => watchHoldsNothing(scope.remote, sessionId, folder, signal),
          async selectMaxEffort() {
            const current = directory.store.getSnapshot().current
            if (current === null) return 'No model is selected.'
            try {
              // This Session only: the saved default for new Sessions keeps the user's own effort.
              const result = await directory.select({
                provider: current.provider, model: current.model, reasoningEffort: FIRST_BUILD_EFFORT,
              }, { saveDefault: false })
              return result.ok ? undefined : result.error.message
            } catch (error) {
              return (error as Error).message
            }
          },
          async enableTeamwork() {
            const result = await scope.remote.agentTeams.setEnabled(sessionId, true)
            return result.ok ? undefined : result.error.message
          },
          dismiss: (project) => { dismissProject(dismissedProjects, project) },
        }
      },
    }, FirstBuildTip))
  })
  // Only the Desktop Browser plugin provides the automation service, so Web windows never take Browser commands.
  ctx.inject(['sidebarRight', 'sidebarBrowserAutomation', 'remoteAccess'], (inner) => {
    inner.remoteAccess.whenAccess('wasdPlugins/browserRequests', () => followBrowserRequests({
      // The Gateway's logical stream reopens the command stream after a carrier loss.
      follow: () => ctx.remote.$stream<WasdBrowserRequests>({
        name: 'WASD Engine Browser commands',
        open: signal => remote.browserRequests(signal),
        ended: () => new Error('the WASD Engine Browser command stream ended'),
      }),
      claim: async (id, follower) => {
        const result = await remote.claimBrowserRequest(id, follower)
        return result.ok && result.value
      },
      settle: async (id, outcome) => {
        const result = await remote.settleBrowserRequest(id, outcome)
        if (!result.ok) throw result.error
      },
      sidebar: inner.sidebarRight,
      automation: inner.sidebarBrowserAutomation,
      warn: (message, error) => { ctx.logger.warn(message, error) },
    }))
  })
  // The Host plugin behind the Remote also serves the videos the preview plays.
  ctx.inject(['documentPreviews', 'remote.workspaceFiles'], (inner) => { registerVideoPreview(inner, () => t('video.title')) })
}

/**
 * Mount the `wasdPlugins` Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated `wasdPlugins` Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountWasdPlugins(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  // Once for the plugin's lifetime: the page that registers again, after a service or access returns, leaves the panel alone.
  const start: PlayAtStart = { pending: desktopBridges().links !== undefined }
  const ui = ctx.inject(['remote.wasdPlugins', ...inject.slice(1)], (scope) => { registerUi(scope, start) })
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
