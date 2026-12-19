/**
 * WASD Engine's MCP server for other agents on this computer, such as Claude Code or Codex: a Streamable HTTP
 * endpoint on `127.0.0.1` that requires the token in the server's data folder and offers the game tools that
 * plugins contribute through `ctx.gameMcp.provide()`, a search over them, a call by name, and the creation of a game
 * project, which opens no Session in it and whose result ends with the deployment's guidance for building the new game
 * (`newGameGuidance`). The listener starts with the plugin, before the other plugins that provide game
 * tools have loaded, so the server answers requests only once the Loader's tree has settled, or after `readyTimeoutMs`:
 * MCP has no way to send an agent new instructions, and the server announces no change of its tool list, so an agent
 * keeps the overview and the tool list it received when it connected. Games
 * that a connected agent starts run in a Session of the WASD Engine window, which the server asks the window to show.
 * A folder in a temporary folder, such as an agent's scratch folder, never becomes a game project through the server.
 * Every user signs in to WASD Engine, so while the account plugin reports no stored sign-in the server refuses each tool
 * call with a message that asks the user to sign in; a Host without the account plugin runs every call. While the
 * signed-in account is on Free with its AI usage used up, the server refuses every tool call with the page that
 * upgrades it to Pro, on the terms of its Pro offer when the account service makes it one, and once a paid plan's usage
 * is used up, a failed call of a tool that spends it tells the agent why and gives the page that gets more
 * (`free-plan.ts`). The `gameMcp`
 * Remote streams the endpoint, the setup prompt, and the agents seen to the window and tells it whether a game
 * project's folder holds a game yet (`projectState`), the `game-mcp/reveal` event asks the window to show a Session, the
 * `game-mcp/tool-result` event reports each finished call of a provider tool, and the `game-mcp/project-created` event
 * reports each game project an agent created. Both events carry the AI model the agent named in the call, when the tool
 * takes one. `activity` collects the `game-mcp/activity` waterfall, whose server entry counts the tool calls that run
 * and when the latest one started or ended. While its port is held, the server asks the holder to prove that it holds
 * the same token, as the server of another WASD Engine sharing the data folder does: then it stands by, keeping the
 * token, and otherwise the token changes; either way it listens once the port is free. The agents that called with the
 * token are kept in the data folder for the window of the next run, and the agents that send an earlier token are named.
 * @module @deepseek-ai/dsh-game-mcp
 */
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { localhostAllowedHostnames, localhostAllowedOrigins, hostHeaderValidationResponse, originValidationResponse, type McpHttpHandler } from '@modelcontextprotocol/server'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { deadline, MAX_TIMER_DELAY_MS, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { CallActivity } from './activity.ts'
import { engineProviders, GameToolCatalog, OVERVIEW_LIMIT, PROVIDER_ID_PATTERN } from './catalog.ts'
import { ClientDirectory } from './clients.ts'
import { FreePlan } from './free-plan.ts'
import { stateChanges } from './plugin-kit.ts'
import { listenLoopback, LOOPBACK_HOST, type HttpListener } from './http.ts'
import { AGENTS_FILE, readKnownAgents, writeKnownAgents } from './known-agents.ts'
import { askPortHolder, PROOF_PATH } from './port-holder.ts'
import { readProjectState } from './project-state.ts'
import { createGameProject } from './projects.ts'
import { setupPrompt } from './prompt.ts'
import type { GameActivity, GameMcpCall, GameMcpClient, GameMcpProvider, GameMcpToolOwner } from './provider.ts'
import { authInfoFor, createGameMcpHandler } from './server.ts'
import { ExternalSessions } from './sessions.ts'
import { systemTemporaryFolders } from './temporary-folders.ts'
import { authorizes, carriesToken, isChallenge, loadToken, renewToken, tokenProof } from './token.ts'
import type { GameMcpClientView, GameMcpServerState, GameMcpView, GameProjectState } from './types.ts'

export type * from './types.ts'
export type * from './provider.ts'

/** Plugin configuration. */
export interface Config {
  /** Absolute folder of the access token, of the agents that called with it, and of the connected agents' Session bindings. */
  dataRoot: string
  /**
   * Loopback port of the endpoint, 0 for a free one. While another WASD Engine whose server holds the same token
   * listens on it, the server stands by; while another program holds it, the server's token changes; either way the
   * server listens once the port is free.
   */
  port: number
  /**
   * Interval in milliseconds between the attempts to listen on the configured port while another WASD Engine or another
   * program holds it.
   */
  portRetryMs: number
  /**
   * Longest time in milliseconds that the server waits for the program that holds its port to prove that it holds the
   * same token, after which the server takes it for another program and changes its token; a Host that loads its
   * plugins can keep its server from answering for seconds.
   */
  portHolderTimeoutMs: number
  /**
   * Interval in milliseconds of the progress notifications a running tool call sends to an agent that asked for
   * progress; agents such as Claude Code give up on a call that reports nothing for 5 minutes.
   */
  progressIntervalMs: number
  /**
   * Longest time in milliseconds that the first requests wait for the composition to finish loading its plugins, so
   * that a plugin that never finishes delays agents no longer; the default stays under the 10 seconds that Codex gives
   * a server to start.
   */
  readyTimeoutMs: number
  /**
   * Absolute folders where agents keep throwaway work, such as Claude Code's scratchpad under /tmp: a call that names a
   * folder in one, which no game project contains, runs in a Session outside every game project instead of registering
   * the folder as one, and `create_game_project` refuses a location in one. Default: the Host's temporary folder and,
   * outside Windows, /tmp and /var/tmp.
   */
  temporaryFolders: string[]
  /**
   * Text that ends the result of a `create_game_project` call that created a game project, as its own paragraph: what
   * the deployment asks of an agent that builds a new game, such as the instructions of its recommended prompt. Empty
   * adds none.
   */
  newGameGuidance: string
}

/** The part of the Loader that the server waits for. */
interface LoaderReadiness {
  /** @returns once the Loader's tree has no pending import or plugin start. */
  await(): Promise<void>
}

/** Code of the deadline of the wait for the composition. */
const READY_TIMEOUT_CODE = 'GAME_MCP_READY_TIMEOUT'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** WASD Engine's MCP server for other agents on this computer. */
    gameMcp: GameMcpServer
  }
}

/** Path of the MCP endpoint. */
export const MCP_PATH = '/mcp'

/** The error result of a tool call while WASD Engine is signed out. */
export const SIGNED_OUT_MESSAGE = 'WASD Engine is signed out, and its game tools need a signed-in user. Ask the user to open WASD Engine and sign in, then call the tool again.'

function plainResponse(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })
}

/**
 * The answer at {@link PROOF_PATH}, through which another start of the server asks whether this one holds its token.
 * @param method - the request's method.
 * @param url - the request's URL, whose `challenge` parameter holds the challenge.
 * @param token - the server's token.
 * @returns the proof of the token for a GET with a challenge, or 400.
 */
function proofResponse(method: string, url: URL, token: string | undefined): Response {
  const challenge = url.searchParams.get('challenge') ?? ''
  if (method !== 'GET' || token === undefined || !isChallenge(challenge)) return plainResponse(400, 'Bad request')
  return plainResponse(200, tokenProof(token, challenge))
}

/**
 * Wait unless cancelled.
 * @param ms - the wait.
 * @param signal - cancellation.
 * @returns true after the wait, or false once the signal aborts.
 */
function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  return delay(ms, undefined, { signal }).then(() => true, () => false)
}

/** The ids of agents, in order, to tell whether a list changed. */
function idsOf(clients: readonly GameMcpClientView[]): string {
  return clients.map(client => client.id).join('\n')
}

function parseBody(body: Uint8Array | undefined): JsonValue | undefined {
  if (body === undefined || body.byteLength === 0) return undefined
  try {
    return JSON.parse(Buffer.from(body).toString('utf8')) as JsonValue
  } catch {
    // The MCP handler answers a body that is not JSON with its own parse error.
    return undefined
  }
}

/** Owner of the MCP endpoint, its game tool providers, and the connected agents' Sessions. */
export default class GameMcpServer extends TypertRemoteService {
  static inject = ['typert']
  static Config: z<Partial<Config> & Pick<Config, 'dataRoot'>, Config> = z.object({
    dataRoot: z.string().required(),
    port: z.natural().max(65_535).default(9273),
    portRetryMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(2_000),
    portHolderTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(5_000),
    progressIntervalMs: z.natural().min(1).default(30_000),
    readyTimeoutMs: z.natural().min(1).max(MAX_TIMER_DELAY_MS).default(8_000),
    temporaryFolders: z.array(z.string()).default(systemTemporaryFolders()),
    newGameGuidance: z.string().default(''),
  })

  private readonly providers: GameMcpProvider[] = []
  private readonly clients = new ClientDirectory()
  private readonly calls = new CallActivity()
  private readonly freePlan: FreePlan
  private readonly catalog: GameToolCatalog
  private readonly sessions: ExternalSessions
  private readonly handler: McpHttpHandler
  private readonly watchers = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private state: GameMcpServerState = 'starting'
  private url: string | undefined
  private token: string | undefined
  private message: string | undefined
  /** The wait for the composition, which the first request that reaches the MCP handler starts. */
  private composition: Promise<void> | undefined
  /** The latest write of the agents file; writes run one at a time. */
  private saving: Promise<void> = Promise.resolve()

  /**
   * @param ctx - plugin context; the listener lives as long as it.
   * @param config - validated configuration; a relative `dataRoot` or temporary folder, and a `newGameGuidance` of only
   *   whitespace, fail the plugin load.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'gameMcp', { namespace: 'gameMcp' })
    if (!isAbsolute(config.dataRoot)) throw new Error(`Game MCP plugin: dataRoot must be an absolute path, got ${JSON.stringify(config.dataRoot)}.`)
    const relative = config.temporaryFolders.find(folder => !isAbsolute(folder))
    if (relative !== undefined) throw new Error(`Game MCP plugin: temporaryFolders must hold absolute paths, got ${JSON.stringify(relative)}.`)
    if (config.newGameGuidance !== '' && config.newGameGuidance.trim() === '') {
      throw new Error('Game MCP plugin: newGameGuidance must be empty or hold more than whitespace.')
    }
    this.freePlan = new FreePlan(ctx, () => this.spendingUsage())
    this.catalog = new GameToolCatalog(() => this.providers, (message) => { ctx.logger.warn(message) }, (result) => {
      try {
        ctx.emit('game-mcp/tool-result', result)
      } catch (error) {
        // A listener's failure must not turn the agent's finished call into a failed request.
        ctx.logger.warn(`game-mcp: a game-mcp/tool-result listener failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    this.sessions = new ExternalSessions(ctx, join(config.dataRoot, 'sessions.json'), config.temporaryFolders)
    this.handler = createGameMcpHandler({
      catalog: this.catalog,
      refusal: () => this.refusal(),
      usageRefusal: () => this.freePlan.refusal(),
      spentUsage: () => { this.freePlan.spent() },
      running: () => this.calls.begin(),
      call: (client, signal) => this.bindCall(client, signal),
      createProject: (args, call) =>
        createGameProject(ctx, args, call, config.temporaryFolders, config.newGameGuidance, engineProviders(this.providers)),
      usageReply: failure => this.freePlan.reply(failure),
      usageAnswer: answer => this.freePlan.answer(answer),
      progressIntervalMs: config.progressIntervalMs,
    }, (error) => { ctx.logger.debug(`game-mcp: ${error.message}`) })
    ctx.on('game-mcp/activity', async next => [this.calls.report(), ...await next()])
    ctx.effect(() => {
      let listener: HttpListener | undefined
      let closed = false
      void this.start().then((started) => {
        if (closed) void started?.close()
        else listener = started
      })
      return async () => {
        closed = true
        this.lifetime.abort()
        await listener?.close()
        await this.handler.close()
        // A write of the agents file that a request started ends before the data folder is released.
        await this.saving
      }
    }, 'game-mcp: listener')
  }

  /**
   * Offer a plugin's game tools to connected agents for the calling plugin's lifetime. When the provider's description
   * makes the overview of the server instructions longer than 4,096 characters, the part that Claude Code passes to its
   * model, a warning names the length.
   * @param provider - the plugin's identity, readiness, and tools; its tool names start with its id and an underscore.
   * @returns an idempotent disposer that withdraws the tools.
   * @throws when the id is not lowercase letters and digits starting with a letter, or another provider has it.
   */
  provide(provider: GameMcpProvider): () => void {
    if (!PROVIDER_ID_PATTERN.test(provider.id)) throw new Error(`gameMcp.provide(): invalid provider id ${JSON.stringify(provider.id)}`)
    const dispose = this.ctx.effect(() => {
      if (this.providers.some(existing => existing.id === provider.id)) throw new Error(`gameMcp.provide(): a provider already has the id "${provider.id}"`)
      this.providers.push(provider)
      // The setup prompt names the game engines.
      this.changed()
      const overview = this.catalog.overview().length
      if (overview > OVERVIEW_LIMIT) {
        this.ctx.logger.warn(`game-mcp: with ${provider.title}, the overview of the server instructions comes to ${overview} characters, more than the `
          + `${OVERVIEW_LIMIT} that Claude Code passes to its model; shorten the providers' descriptions`)
      }
      return () => {
        this.providers.splice(this.providers.indexOf(provider), 1)
        this.changed()
      }
    }, 'gameMcp.provide()')
    return () => void dispose()
  }

  /**
   * Find the provider that offers a tool now, so a report of a Session's own tool calls can count them by the plugin
   * connected agents know them by: a Session calls Blender's tools as the MCP client names them, such as
   * `mcp__wasd_blender__execute_python`, and connected agents as `blender_execute_python`.
   * @param name - the tool's name as a Session calls it (its harness definition's name), or as connected agents call it.
   * @returns the provider's id and display name and the tool's name for connected agents, or undefined when no
   * provider offers the tool.
   */
  toolOwner(name: string): GameMcpToolOwner | undefined {
    return this.catalog.owner(name)
  }

  /**
   * Collect the work of the game tools that stopping the Host would interrupt, for the Desktop app's automatic update
   * restart: the entries of every `game-mcp/activity` listener, this server's own included.
   * @returns the entries, in the order the listeners put them.
   */
  async activity(): Promise<readonly GameActivity[]> {
    return await this.ctx.waterfall('game-mcp/activity', () => Promise.resolve([]))
  }

  /**
   * Follow the server for the window: its state, endpoint, and setup prompt, and the agents seen.
   * @param signal - stream cancellation.
   * @returns the current view, then the view after each change, until cancelled or the plugin is disposed.
   */
  @Remote({ mode: 'stream' })
  async* watch(signal: AbortSignal): AsyncIterable<GameMcpView> {
    for await (const _change of stateChanges(this.watchers, AbortSignal.any([signal, this.lifetime.signal]))) yield this.view()
  }

  /**
   * Read whether a game project's folder holds a game yet, for the window's projects view, which offers Start developing
   * for a project whose folder holds only hidden entries, such as Git's folder.
   * @param projectDir - absolute project folder.
   * @param signal - cancellation.
   * @returns `empty` while the folder holds only hidden entries or Windows' `Thumbs.db` and `desktop.ini`, `started`
   *   once it holds anything else, and `unreadable` for a folder that is gone, is not a folder, or may not be read.
   * @throws `gateway/bad-request` when `projectDir` is not an absolute path.
   */
  @Remote
  async projectState(projectDir: string, signal: AbortSignal): Promise<GameProjectState> {
    if (!isAbsolute(projectDir)) throw new RemoteError('gateway/bad-request', 'projectDir must be an absolute path.', {})
    return readProjectState(projectDir, signal)
  }

  private view(): GameMcpView {
    return {
      state: this.state,
      ...this.url === undefined ? {} : { url: this.url },
      ...this.url === undefined || this.token === undefined
        ? {}
        : { prompt: setupPrompt(this.url, this.token, engineProviders(this.providers)) },
      ...this.message === undefined ? {} : { message: this.message },
      clients: this.clients.list(),
      outdated: this.clients.outdated(),
    }
  }

  private changed(): void {
    for (const watcher of [...this.watchers]) watcher()
  }

  /** @returns the providers whose tools spend the account's AI usage. */
  private spendingUsage(): GameMcpProvider[] {
    return this.providers.filter(provider => provider.spendsUsage === true)
  }

  /**
   * Listen on the configured port, trying again every `portRetryMs` while it is held, until the plugin stops. Each
   * attempt listens with the token in the file, which another WASD Engine sharing the data folder may have changed.
   * While the port's holder proves that it holds the same token, the server stands by with the token. Once a holder does
   * not prove it, the token changes, and changes again only after a holder proved it, because agents set up earlier
   * send the token to whatever program holds the port; the server never listens on another port, which a setup prompt
   * would name only until the next start.
   * @returns the listener, or undefined when the server cannot listen or the plugin stopped first.
   */
  private async start(): Promise<HttpListener | undefined> {
    const logger = this.ctx.logger
    const port = this.config.port
    const tokenFile = join(this.config.dataRoot, 'token')
    const admit = (request: Request): Response | undefined => this.admit(request)
    const handle = (request: Request, body: Uint8Array<ArrayBuffer> | undefined): Promise<Response> => this.handle(request, body)
    const report = (error: unknown): void => { logger.warn(`game-mcp: request failed: ${String(error)}`) }
    // Whether the latest holder of the port did not prove the token, after which the token changed.
    let otherHolder = false
    let askedAgain = false
    try {
      for (;;) {
        const token = await loadToken(tokenFile)
        await this.adoptToken(token, this.state === 'standby')
        try {
          const listener = await listenLoopback(port, admit, handle, report)
          this.enter('listening', `http://${LOOPBACK_HOST}:${listener.port}${MCP_PATH}`)
          logger.info(`game-mcp: listening on ${this.url ?? ''}`)
          return listener
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === 0) throw error
        }
        const holder = await askPortHolder(port, token, this.config.portHolderTimeoutMs, this.lifetime.signal)
        if (this.lifetime.signal.aborted) return undefined
        // A holder that quit between the attempt and the question leaves the port free for an attempt at once; a port
        // that refuses connections twice is held by a program that may accept them later.
        if (holder === 'refused' && !askedAgain) {
          askedAgain = true
          continue
        }
        askedAgain = false
        if (holder === 'same-token') {
          otherHolder = false
          if (this.state !== 'standby') logger.info(`game-mcp: another WASD Engine with this server's token listens on port ${port}; this one listens once the port is free`)
          this.enter('standby', `http://${LOOPBACK_HOST}:${port}${MCP_PATH}`)
        } else if (!otherHolder) {
          otherHolder = true
          await this.adoptToken(await renewToken(tokenFile), false)
          this.enter('failed', undefined, `Port ${port} is in use by another program. Quit that program, and WASD Engine starts its MCP server once the port is free. The server's token changed, so set up your agents again with the new prompt.`)
          logger.warn(`game-mcp: ${this.message ?? ''}`)
        }
        if (!await pause(this.config.portRetryMs, this.lifetime.signal)) return undefined
      }
    } catch (error) {
      this.enter('failed', undefined, `The MCP server could not start: ${error instanceof Error ? error.message : String(error)}`)
      logger.warn(`game-mcp: ${this.message ?? ''}`)
      return undefined
    }
  }

  /**
   * Publish a state of the server.
   * @param state - the state.
   * @param url - the endpoint, while listening or on standby.
   * @param message - why the server failed.
   */
  private enter(state: GameMcpServerState, url?: string, message?: string): void {
    this.state = state
    this.url = url
    this.message = message
    this.changed()
  }

  /**
   * Take the token that the token file holds, with the agents that called with it in earlier runs.
   * @param token - the token, as the token file holds it.
   * @param reread - whether to read the agents again when the token is the current one, as on standby, while the
   *   WASD Engine that serves the agents saves them.
   */
  private async adoptToken(token: string, reread: boolean): Promise<void> {
    const changedToken = token !== this.token
    if (!changedToken && !reread) return
    let agents: GameMcpClientView[]
    try {
      agents = await readKnownAgents(join(this.config.dataRoot, AGENTS_FILE), token)
    } catch (error) {
      // A read again, every `portRetryMs` on standby, keeps the agents listed instead of repeating a warning.
      if (!changedToken) return
      this.ctx.logger.warn(`game-mcp: the agents of earlier runs could not be read: ${error instanceof Error ? error.message : String(error)}`)
      agents = []
    }
    const listed = JSON.stringify(this.clients.list())
    this.token = token
    this.clients.restore(agents)
    if (changedToken || JSON.stringify(this.clients.list()) !== listed) this.changed()
  }

  /** Save the agents that called with the token, one write at a time, each with the agents listed when it starts. */
  private saveAgents(): void {
    const token = this.token
    if (token === undefined) return
    const file = join(this.config.dataRoot, AGENTS_FILE)
    this.saving = this.saving.then(() => writeKnownAgents(file, token, this.clients.list())).catch((error: unknown) => {
      // The window of the next run names fewer agents; this run's agents are unaffected.
      this.ctx.logger.warn(`game-mcp: the agents could not be saved: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /**
   * The answer to a request that the server settles from its path and headers, before its body is read: a refusal, or
   * the proof of the token at {@link PROOF_PATH}.
   */
  private admit(request: Request): Response | undefined {
    const url = new URL(request.url)
    if (url.pathname !== MCP_PATH && url.pathname !== PROOF_PATH) return plainResponse(404, 'Not found')
    // DNS rebinding and cross-site requests from browser pages fail here, before the token is checked.
    const rejected = hostHeaderValidationResponse(request, localhostAllowedHostnames())
      ?? originValidationResponse(request, localhostAllowedOrigins())
    if (rejected !== undefined) return rejected
    const token = this.token
    if (url.pathname === PROOF_PATH) return proofResponse(request.method, url, token)
    const authorization = request.headers.get('authorization')
    if (token === undefined || !authorizes(authorization, token)) {
      if (carriesToken(authorization)) {
        const outdated = idsOf(this.clients.outdated())
        this.clients.refuse(request.headers.get('user-agent') ?? '', Date.now())
        if (idsOf(this.clients.outdated()) !== outdated) this.changed()
      }
      return plainResponse(401, 'WASD Engine\'s MCP server needs the token from its setup prompt.', { 'www-authenticate': 'Bearer realm="WASD Engine"' })
    }
    return undefined
  }

  /** Answer a request that {@link admit} let through. */
  private async handle(request: Request, body: Uint8Array | undefined): Promise<Response> {
    const token = this.token as string
    const parsed = parseBody(body)
    const listed = idsOf(this.clients.list())
    const outdated = idsOf(this.clients.outdated())
    const client = this.clients.identify(parsed, request.headers.get('user-agent') ?? '', Date.now())
    const agentsChanged = idsOf(this.clients.list()) !== listed
    if (agentsChanged || idsOf(this.clients.outdated()) !== outdated) this.changed()
    if (agentsChanged) this.saveAgents()
    // The instructions of `initialize` and `server/discover` stay with the agent for its connection.
    await this.composed()
    return this.handler.fetch(request, { authInfo: authInfoFor(token, client), ...parsed === undefined ? {} : { parsedBody: parsed } })
  }

  /**
   * Wait, once for the plugin's lifetime, until the composition has loaded its plugins: the Loader's settlement, which
   * joins every entry's import and start and so the providers that register as their plugins start. The wait ends
   * after `readyTimeoutMs`, with a warning, or when the plugin stops; a Host without a Loader is complete already.
   * @returns once the composition has settled or the wait has ended.
   */
  private composed(): Promise<void> {
    this.composition ??= this.awaitComposition()
    return this.composition
  }

  private async awaitComposition(): Promise<void> {
    const loader: LoaderReadiness | undefined = this.ctx.get('loader')
    if (loader === undefined) return
    using limit = deadline(this.lifetime.signal, this.config.readyTimeoutMs, READY_TIMEOUT_CODE)
    const ended = new Promise<void>((resolve) => {
      if (limit.signal.aborted) resolve()
      else limit.signal.addEventListener('abort', () => { resolve() }, { once: true })
    })
    const settled = loader.await().catch((error: unknown) => {
      // The boot reports a tree that failed to load; the server answers with the providers it has.
      this.ctx.logger.warn(`game-mcp: the plugins could not be awaited: ${error instanceof Error ? error.message : String(error)}`)
    })
    await Promise.race([settled, ended])
    if (timeoutOf(limit.signal, READY_TIMEOUT_CODE) === undefined) return
    this.ctx.logger.warn(`game-mcp: the plugins did not finish loading within ${String(this.config.readyTimeoutMs)} ms, so agents that connect `
      + `now get the instructions of the providers registered so far: ${JSON.stringify(this.providers.map(provider => provider.title))}`)
  }

  /**
   * Refuse tool calls while no one is signed in: the account plugin's stored sign-in, read at each call, lets them run.
   * A sign-in that cannot be read refuses the call too; a Host without the account plugin runs every call.
   * @returns undefined to run the call, or the refusal's text.
   */
  private async refusal(): Promise<string | undefined> {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) return undefined
    try {
      return (await account.getState()).status === 'credential-stored' ? undefined : SIGNED_OUT_MESSAGE
    } catch (error) {
      this.ctx.logger.warn(`game-mcp: the sign-in could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return SIGNED_OUT_MESSAGE
    }
  }

  private bindCall(client: GameMcpClient, signal: AbortSignal): GameMcpCall {
    const callSignal = AbortSignal.any([signal, this.lifetime.signal])
    return {
      client,
      signal: callSignal,
      session: (directory, name) => this.sessions.agent(client, directory, callSignal, name),
      reveal: (sessionId: SessionId) => { this.ctx.emit('game-mcp/reveal', sessionId) },
    }
  }
}
