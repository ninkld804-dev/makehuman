/**
 * The game's devlog for the agent: `devlog_add` adds an entry for one substantive change to `devlog/DEVLOG.md` in the
 * Session's working directory, the game project's folder, under the computer's local date, and files the videos and
 * images that show the change in `devlog/videos/` and `devlog/images/`, named after the date and the entry's title, so
 * the user can make devlogs from it later. A `devlog` system prompt section asks for one short entry for each
 * substantive change, and for a new game one entry once it plays from start to end, with one video of each change that
 * shows on screen, recorded once with `godot_record` while the Session has it; agents connected through WASD Engine's
 * MCP server get the same tool, which names the project folder, under the provider `devlog`. One writer serves both, so
 * the entries of one project are written one at a time. The `devlog` Remote serves the Create devlog dialog of Session
 * headers: a project's entries with the clips each links and the devlog videos made from them, and the start of a new
 * devlog video, whose folder in `devlog/episodes/` it makes for the Session that makes the video; the
 * `GET /api/devlog.media` route serves the clips the dialog previews.
 * @module @deepseek-ai/dsh-devlog
 */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-client-connection'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-game-mcp'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Devlog, DEVLOG_ERROR } from './devlog.ts'
import { projectView, startEpisode } from './episodes.ts'
import { devlogMcpProvider } from './mcp.ts'
import { DEVLOG_MEDIA_ROUTE, serveDevlogMedia } from './media.ts'
import { PROMPT_SECTION, sessionPrompt, TOOL_NAME } from './prompt.ts'
import { devlogToolDefinition } from './tools.ts'
import type { DevlogEpisodeRequest, DevlogEpisodeStart, DevlogProjectView } from './types.ts'

export type * from './types.ts'
export type { AddedEntry, FiledMedia } from './devlog.ts'

/** Configuration of the `devlog` row; every field has a default. */
export interface Config {
  /** Most videos and images one entry keeps. */
  maxMedia: number
  /** Longest details text of one entry, in characters, which keeps entries short. */
  maxDetailsChars: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The game's devlog: its entries, and the devlog videos made from them. */
    devlog: DevlogService
  }
}

/** Owner of the `devlog_add` tool, the `devlog` system prompt section and game MCP provider, the `devlog` Remote, and its media route. */
export default class DevlogService extends TypertRemoteService {
  static inject = ['tools', 'workingDirectory', 'typert']
  static Config: z<Partial<Config>, Config> = z.object({
    maxMedia: z.natural().min(1).default(4),
    maxDetailsChars: z.natural().min(200).default(2000),
  })

  /**
   * Register the tool and its system prompt section for the plugin's lifetime, and offer the tool to WASD Engine's MCP
   * server and the media route to the connection while they run.
   * @param ctx - plugin context; the tool, the section, the provider, the route, and the Remote live as long as it.
   * @param config - validated configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'devlog', { namespace: 'devlog' })
    const devlog = new Devlog({ maxMedia: config.maxMedia, maxDetailsChars: config.maxDetailsChars })
    ctx.tools.register(devlogToolDefinition(devlog, async (exec) => {
      if (exec.agent === undefined) throw new HarnessError('devlog_add runs only inside a Session.', DEVLOG_ERROR.project)
      return await ctx.workingDirectory.ensure(exec.agent, exec.signal)
    }))
    // The section speaks only to a step that has the tool, and of videos only while the step has godot_record too.
    const text = ({ scope }: AssembleContext): string => {
      const has = (tool: string): boolean => ctx.tools.get(tool, scope) !== undefined
      return has(TOOL_NAME) ? sessionPrompt(has('godot_record')) : ''
    }
    ctx.inject(['systemPrompt'], (inner) => {
      // Beside the art references and graphics review sections, which also speak of the game's art.
      inner.systemPrompt.section({ name: PROMPT_SECTION, order: inner.systemPrompt.getSectionOrder('TOOL_WEB_FETCH'), text })
    })
    // Agents connected through WASD Engine's MCP server get the same tool, which writes through the same writer.
    ctx.inject(['gameMcp'], (inner) => {
      inner.effect(() => inner.gameMcp.provide(devlogMcpProvider(devlog)), 'devlog: game MCP tools')
    })
    // The Create devlog dialog's previews of the clips, confined to the devlog folder by real path.
    ctx.inject(['connection', 'fs'], (inner) => {
      inner.effect(() => inner.connection.fetch.register({
        path: DEVLOG_MEDIA_ROUTE,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => serveDevlogMedia(request, inner.fs),
      }), 'devlog: /api/devlog.media')
    })
  }

  /**
   * A project's devlog for the Create devlog dialog.
   * @param directory - absolute path of the project folder.
   * @param signal - cancellation.
   * @returns the entries with their clips, and the devlog videos.
   * @throws Error when the folder is not an absolute path; {@link HarnessError} `DEVLOG_PROJECT` when it is missing.
   */
  @Remote
  async project(directory: string, signal: AbortSignal): Promise<DevlogProjectView> {
    if (!isAbsolute(directory)) throw new Error('directory must be an absolute path.')
    signal.throwIfAborted()
    return await projectView(directory)
  }

  /**
   * Start a devlog video of a project: make its folder in `devlog/episodes/` with what it covers.
   * @param directory - absolute path of the project folder.
   * @param request - the entries and clips, the shape, and the notes.
   * @param signal - cancellation.
   * @returns the folder, the video's number, and the covered entries.
   * @throws Error when the folder is not an absolute path; the `devlog/*` RemoteErrors of a request the devlog does
   * not hold.
   */
  @Remote
  async startEpisode(directory: string, request: DevlogEpisodeRequest, signal: AbortSignal): Promise<DevlogEpisodeStart> {
    if (!isAbsolute(directory)) throw new Error('directory must be an absolute path.')
    signal.throwIfAborted()
    return await startEpisode(directory, request, new Date())
  }
}
