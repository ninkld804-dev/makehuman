/**
 * Remote contribution and registrations of the devlog's browser half: the Create devlog button after the Export /
 * Share button of each Session header, in the New Session row of a blank Session, and among each project's actions in
 * the projects view that replaces the conversation while the user builds games with another agent, whose tile of each
 * project the devlog's latest clip fills. The button and the clip exist while the Peer may read the `devlog` Remote's
 * project view; LiveShare keeps them for the owner. In a Session, Next opens a Session of the project's Workspace, a
 * blank one that navigation reuses or a new one, makes the devlog video's folder through the Remote once that Session is
 * open, and sends it the prompt in the user's language, which names the `devlog-video` skill, the folder, the shape, the
 * chosen entries with their clips, and the notes, each file and folder by its absolute path in the project folder, which
 * a Session that works in a worktree of the project still writes to. A refusal that comes after navigation took the
 * dialog away waits for the button of the Session that opened, which shows it in a toast. In the projects view, Create
 * prompt makes the folder the same way and shows the prompt for the other agent, which fixed rules write from the same
 * choice.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-devlog/remote'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { DevlogEpisodeRequest, DevlogEpisodeStart } from '../types.ts'
import {
  CreateDevlogButton, ProjectCreateDevlogButton, type CreateDevlogInjected, type CreateDevlogPlacement, type DevlogRefusalNotice,
  type DevlogStartRefusal, type ProjectCreateDevlogInjected,
} from './CreateDevlogButton.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh, type DevlogUiKey } from './locales.ts'
import { ProjectCover, type ProjectCoverInjected } from './ProjectCover.tsx'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** The Create devlog button's hold on the Session it sends a devlog video's prompt to, until the prompt is queued. */
    devlogVideo: unknown
  }
}

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess', 'sessions', 'uiWorkspace']

/**
 * Order of the Create devlog button: right after Export / Share (-9), before the game add-ons' Add-ons button (-8) in
 * the header actions, and before the branch and New worktree controls (0) in the New Session options.
 */
export const CREATE_DEVLOG_ORDER = -8.5

/** Order of the Create devlog button among the actions beside a project's title in the projects view: after Export / Share (10). */
export const PROJECT_CREATE_DEVLOG_ORDER = 20

/** The route the Host serves the devlog's clips on, relative to the page's base URI. */
const MEDIA_ROUTE = 'api/devlog.media'

/**
 * The address of a devlog file's preview on the Host's media route.
 * @param baseUri - the page's base URI, which carries the deployment prefix or the Desktop scheme.
 * @param root - absolute project folder.
 * @param path - the file in the project folder, as the devlog view gives it.
 * @returns the address, or undefined where the route serves nothing: a page that is not served over HTTP or the
 * Desktop scheme.
 */
export function mediaUrl(baseUri: string, root: string, path: string): string | undefined {
  if (!/^https?:/u.test(baseUri) && !baseUri.startsWith('dsh-app://app/')) return undefined
  return new URL(`${MEDIA_ROUTE}?${new URLSearchParams({ root, path }).toString()}`, baseUri).href
}

/** Translate one key of the devlog's copy. */
type Translate = (key: DevlogUiKey, values?: Record<string, string>) => string

/** The devlog's file in the project folder. */
const DEVLOG_PATH = 'devlog/DEVLOG.md'

/**
 * The absolute path of a file or folder in the game project folder, with the separators of the folder's path.
 * @param projectDir - absolute game project folder.
 * @param path - the `/`-separated path in it.
 * @returns the absolute path.
 */
function projectPath(projectDir: string, path: string): string {
  const separator = /^(?:[A-Za-z]:\\|\\\\)/u.test(projectDir) ? '\\' : '/'
  return [projectDir.replace(/[\\/]+$/u, ''), ...path.split('/')].join(separator)
}

/**
 * What both devlog prompts say of the video: its number, folder, and shape, and one line per covered entry with its
 * clips.
 * @param t - the devlog's copy in the user's language.
 * @param started - the video's folder, number, and covered entries.
 * @param format - the video's shape.
 * @param named - how the prompt names a `/`-separated path in the project folder.
 * @returns the values the prompts fill in, and the entry lines.
 */
function episodeParts(t: Translate, started: DevlogEpisodeStart, format: DevlogEpisodeRequest['format'], named: (path: string) => string) {
  const values = {
    number: String(started.number),
    folder: named(started.folder),
    format: t(format === 'vertical' ? 'devlog.promptVertical' : 'devlog.promptLandscape'),
  }
  const changes = started.entries.map((entry) => {
    const clips = entry.media.length === 0 ? t('devlog.promptNoClips') : t('devlog.promptClips', { clips: entry.media.map(named).join(', ') })
    return `- ${entry.date} · ${entry.title} (${clips})`
  })
  return { values, changes }
}

/**
 * The prompt that starts a devlog video's Session. It names the video's folder, the devlog, and the clips by their
 * absolute paths in the project folder, so that a Session that works elsewhere, such as in a worktree of the project,
 * keeps the video's files in the project's own folder, where the dialog finds the rendered video.
 * @param t - the devlog's copy in the user's language.
 * @param projectDir - absolute game project folder.
 * @param started - the video's folder, number, and covered entries.
 * @param request - what the dialog asked for: the shape and the notes.
 * @returns the prompt.
 */
export function devlogPrompt(
  t: Translate, projectDir: string, started: DevlogEpisodeStart, request: Pick<DevlogEpisodeRequest, 'format' | 'notes'>,
): string {
  const named = (path: string): string => projectPath(projectDir, path)
  const { values, changes } = episodeParts(t, started, request.format, named)
  const prompt = changes.length === 0
    ? t('devlog.promptGame', values)
    : t('devlog.prompt', { ...values, devlog: named(DEVLOG_PATH), changes: changes.join('\n') })
  return request.notes === '' ? prompt : `${prompt}\n\n${t('devlog.promptNotes', { notes: request.notes })}`
}

/**
 * The prompt for an agent outside WASD Engine that builds the game through WASD Engine's MCP server: the game
 * project's folder, the video {@link devlogPrompt} asks for, the steps of the `devlog-video` skill, which that agent
 * lacks, with WASD Engine's tool names, and the notes, which win over the steps. Fixed rules write it from the choice;
 * no model takes part.
 * @param t - the devlog's copy in the user's language.
 * @param projectDir - absolute game project folder.
 * @param started - the video's folder, number, and covered entries.
 * @param request - what the dialog asked for: the shape and the notes.
 * @returns the prompt.
 */
export function devlogAgentPrompt(
  t: Translate, projectDir: string, started: DevlogEpisodeStart, request: Pick<DevlogEpisodeRequest, 'format' | 'notes'>,
): string {
  const { values, changes } = episodeParts(t, started, request.format, path => path)
  const parts = [
    t('devlog.agentIntro', { folder: projectDir }),
    changes.length === 0 ? t('devlog.agentPromptGame', values) : t('devlog.agentPrompt', { ...values, changes: changes.join('\n') }),
    t('devlog.agentSteps', values),
  ]
  if (request.notes !== '') parts.push(t('devlog.agentNotes', { notes: request.notes }))
  return parts.join('\n\n')
}

/**
 * What Next does in a Session: open a Session of the project's Workspace, a blank one that navigation reuses or a new
 * one, then, holding it until its prompt is queued, have the `devlog` Remote make the video's folder and send the Session
 * the prompt. The folder is made only once the Session and its conversation are open, so a Session that does not open
 * leaves no folder behind; a folder whose prompt fails to send stays, since the Host may have queued the prompt all the
 * same.
 * @param ctx - the browser half's Context, with the `devlog` Remote, the Sessions, and the Workspace navigation.
 * @param t - the devlog's copy in the user's language.
 * @returns the start: it resolves to undefined once the Session got its prompt, else to why not, with the Session that
 * opened for the video when navigation opened one.
 */
export function sessionStart(ctx: Context, t: Translate): CreateDevlogInjected['start'] {
  const remote = ctx.remote.devlog
  return async (workspaceId, projectDir, request) => {
    let sessionId: SessionId | undefined
    try {
      await ctx.uiWorkspace.openWorkspace(workspaceId, (id) => { sessionId = id })
    } catch (error) {
      return { message: (error as Error).message, sessionId: undefined }
    }
    if (sessionId === undefined) return { message: t('devlog.sessionTaken'), sessionId }
    const opened = sessionId
    const refused = (message: string): DevlogStartRefusal => ({ message, sessionId: opened })
    try {
      return await ctx.sessions.using(opened, { source: 'devlogVideo' }, async (reference) => {
        await reference.ready
        const conversation = ctx.sessions.scope(opened)?.get('conversation')
        if (conversation === undefined) return refused(t('devlog.sessionNotOpen'))
        const started = await remote.startEpisode(projectDir, request)
        if (!started.ok) return refused(started.error.message)
        await conversation.send(devlogPrompt(t, projectDir, started.value, request))
        return undefined
      })
    } catch (error) {
      return refused((error as Error).message)
    }
  }
}

/**
 * The refusals left for the Create devlog button of the Session that opened for a devlog video, once navigation to that
 * Session took away the dialog that asked. The latest refusal waits until a button of that Session shows its toast.
 * @returns the refusal's source for the buttons, and the operations that leave and drop a refusal.
 */
export function refusalNotices(): Pick<CreateDevlogInjected, 'hooks' | 'reportRefusal' | 'dismissRefusal'> {
  const refusal = createSnapshotStore<DevlogRefusalNotice | null>(null)
  let count = 0
  return {
    hooks: { refusal },
    reportRefusal: (sessionId, message) => { refusal.set({ sessionId, message, seq: ++count }) },
    dismissRefusal: (seq) => {
      if (refusal.getSnapshot()?.seq === seq) refusal.set(null)
    },
  }
}

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'devlog: dictionaries')
  const t = ctx.locale.bind(NS)
  const remote = ctx.remote.devlog
  const start = sessionStart(ctx, t)
  const refusals = refusalNotices()
  ctx.remoteAccess.whenAccess('devlog/project', function* () {
    const readDevlog: CreateDevlogInjected['readDevlog'] = async (projectDir) => {
      const result = await remote.project(projectDir)
      return result.ok ? { view: result.value } : { error: result.error.message }
    }
    const previewUrl: CreateDevlogInjected['mediaUrl'] = (projectDir, path) => mediaUrl(document.baseURI, projectDir, path)
    const injected = (placement: CreateDevlogPlacement) => (): CreateDevlogInjected => ({
      ...refusals,
      placement,
      readDevlog,
      mediaUrl: previewUrl,
      start,
    })
    yield ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'devlog-create',
      order: CREATE_DEVLOG_ORDER,
      locale: NS,
      inject: injected('header'),
    }, CreateDevlogButton))
    // The header shows no actions until a Session's first prompt, so a blank Session offers Create devlog in this row.
    yield ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
      name: 'conversation.hero.options',
      id: 'devlog-create',
      order: CREATE_DEVLOG_ORDER,
      locale: NS,
      inject: injected('newSession'),
    }, CreateDevlogButton))
    // The projects view, which replaces the conversation while the user builds games with another agent, offers the
    // dialog for each project, and the dialog shows the prompt for that agent.
    yield ctx.slots.inject('game-mcp.projects.actions', () => ctx.slots.register({
      name: 'game-mcp.projects.actions',
      id: 'devlog-create',
      order: PROJECT_CREATE_DEVLOG_ORDER,
      locale: NS,
      inject: (): ProjectCreateDevlogInjected => ({
        readDevlog,
        mediaUrl: previewUrl,
        async prompt(projectDir, request) {
          const started = await remote.startEpisode(projectDir, request)
          return started.ok ? { prompt: devlogAgentPrompt(t, projectDir, started.value, request) } : { refused: started.error.message }
        },
        copyText: writeClipboard,
      }),
    }, ProjectCreateDevlogButton))
    // Each project's tile in the projects view shows the devlog's latest clip.
    yield ctx.slots.inject('game-mcp.projects.cover', () => ctx.slots.register({
      name: 'game-mcp.projects.cover',
      inject: (): ProjectCoverInjected => ({ readDevlog, mediaUrl: previewUrl }),
    }, ProjectCover))
  })
}

/**
 * Mount the `devlog` Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated `devlog` Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountDevlog(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.devlog', ...inject.slice(1)], registerUi)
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
