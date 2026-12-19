/**
 * What a game tool plugin contributes to WASD Engine's MCP server through `ctx.gameMcp.provide()`: its identity, its
 * readiness, and its tools, each backed by a harness tool definition that the server runs for connected agents; the
 * `game-mcp/tool-result` event, which reports each finished call of those tools; the `game-mcp/project-created`
 * event, which reports each game project that `create_game_project` created; and the `game-mcp/activity` waterfall,
 * which collects the work of the game tools that stopping the Host would interrupt.
 * @module @deepseek-ai/dsh-game-mcp/src/provider
 */
import type {} from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** A JSON object, such as a tool's arguments or JSON Schema. */
export type JsonObject = { [key: string]: JsonValue }

/** An agent on this computer that calls the server, as the server identifies it from its requests. */
export interface GameMcpClient {
  /** Lowercase id, such as `claude-code`, or `agent` when the requests name no client. */
  readonly id: string
  /** Display name, such as Claude Code. */
  readonly title: string
}

/** One MCP content block of a tool result: text, or a base64 image. */
export type GameMcpContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string }

/** How ready a provider's application is, as `search_game_tools` reports it. */
export interface GameMcpProviderStatus {
  /** `ready`: calls run; `starting`: the tools appear or the application starts soon; `unavailable`: calls fail until the user acts. */
  readonly state: 'ready' | 'starting' | 'unavailable'
  /** What the agent or the user can do, for `starting` and `unavailable`. */
  readonly message?: string
}

/** One call from a connected agent. */
export interface GameMcpCall {
  /** The calling agent. */
  readonly client: GameMcpClient
  /** Aborts when the agent cancels the call, its request closes, or the server stops. */
  readonly signal: AbortSignal
  /**
   * Resolve the Agent of the Session through which the calling agent works in the game project that holds
   * `directory`: the game project registration that contains it, or a new one for the directory itself, and that
   * project's Session for this agent, or for this agent and `name`, created on first use. Agents that share one
   * connection, such as the subagents of one session, give different names to work in Sessions of their own.
   * @param directory - absolute path of an existing directory.
   * @param name - Session name of 1 to 40 characters, which names that differ only in case share; undefined picks
   *   the agent's unnamed Session.
   * @returns the Session's live Agent.
   * @throws when the path is not absolute or not a directory, the name is unusable, or the Host cannot create or
   *   resume the Session.
   */
  session(directory: string, name?: string): Promise<Agent>
  /**
   * Ask the WASD Engine windows that may read a Session to show it, through the `game-mcp/reveal` event.
   * @param sessionId - Session to show.
   */
  reveal(sessionId: SessionId): void
}

/** The arguments and Agent of one prepared call, and the AI model the calling agent named in it. */
export interface GameMcpPreparedCall {
  /** Arguments the tool definition receives. */
  readonly args: JsonObject
  /** Agent the definition runs as; absent for a tool that needs no Session. */
  readonly agent?: Agent
  /**
   * The name of the AI model the calling agent says it is, as the call gave it, for a tool whose arguments take one;
   * the call's `game-mcp/tool-result` passes it on.
   */
  readonly model?: string
}

/** The content of a call, at once or later. */
export type GameMcpContentResult = Promise<readonly GameMcpContent[]> | readonly GameMcpContent[]

/**
 * A page where the user confirms what a call asked for, such as a purchase on the WASD Engine site, which the server
 * sends as a URL-mode elicitation to an agent whose client supports one.
 */
export interface GameMcpConfirmation {
  /** The page; an https address in production. */
  readonly url: string
  /** What the user confirms there, for the client to show with the page's host. */
  readonly message: string
}

/** One tool that the server offers to connected agents. */
export interface GameMcpTool {
  /** Name agents call: the provider id, an underscore, and letters, digits, `_`, or `-`, at most 64 characters. */
  readonly name: string
  /** The harness tool that runs each call; its description and parameters are offered unless overridden. */
  readonly definition: ToolDefinition
  /** Model-facing description offered instead of the definition's. */
  readonly description?: string
  /** JSON Schema of the arguments offered instead of the definition's parameters; an object schema. */
  readonly inputSchema?: JsonObject
  /** Whether a call only reads state, which agents may use to skip approval prompts. */
  readonly readOnly?: boolean
  /**
   * Map one call's arguments to the definition's and choose the Agent it runs as. Absent, the definition receives
   * the arguments unchanged and runs without an Agent.
   * @param args - the agent's arguments.
   * @param call - the calling agent, cancellation, and the Session operations.
   * @returns the prepared call.
   * @throws an error whose message the agent receives as the tool's failure.
   */
  readonly prepare?: (args: JsonObject, call: GameMcpCall) => Promise<GameMcpPreparedCall>
  /**
   * Turn a successful call's canonical value into MCP content. Absent, the server renders the value with the
   * definition's `output.render` and sends its text blocks; image blocks then need this function.
   * @param value - the definition's canonical value.
   * @param args - the arguments the definition received.
   * @param exec - the execution the definition ran with.
   * @returns the result content, text first.
   */
  readonly content?: (value: JsonValue, args: JsonObject, exec: ToolRunContext) => GameMcpContentResult
  /**
   * Content to send after the message of a call whose definition failed, such as the screenshot of a check that
   * stopped the call. Absent, or when it fails, the failure is its message alone.
   * @param error - what the definition threw.
   * @param args - the arguments the definition received.
   * @returns the content, none for a failure that has nothing to add.
   */
  readonly failureContent?: (error: unknown, args: JsonObject) => GameMcpContentResult
  /**
   * The page where the user confirms what a successful call asked for. A client that declared URL-mode elicitation
   * gets the page as an elicitation and the call's content once the user answered; other clients get the content,
   * which names the page too.
   * @param value - the definition's canonical value.
   * @returns the page, or undefined when the call needs no confirmation.
   */
  readonly confirmation?: (value: JsonValue) => GameMcpConfirmation | undefined
}

/** What the provider of a game engine adds to the texts that connected agents read about making a new game. */
export interface GameMcpEngine {
  /**
   * When to make a new game with this engine although another engine is offered too, as words that follow "when", such
   * as `the user asks for Unreal Engine`; absent for the one engine that makes every other game.
   */
  readonly when?: string
  /**
   * What an agent does first in the folder of a new game, as an instruction without a final period, such as `write
   * project.godot`. The server instructions hold it, where every character counts.
   */
  readonly setup: string
  /**
   * How to start the game in the folder that `create_game_project` made: an instruction that can follow "When …," and
   * any further sentences, which the tool's result gives.
   */
  readonly newProject: string
  /**
   * Where an agent names the AI model it is, as sentences, for an agent that gave `create_game_project` no `model`;
   * absent when none of the engine's tools takes it.
   */
  readonly modelHint?: string
  /** Name of the tool that starts the game, such as `godot_run`. */
  readonly runTool: string
  /** Name of the tool that plays the game for the agent and shows it, such as `godot_play`. */
  readonly playTool: string
}

/** One game tool plugin as connected agents find it. */
export interface GameMcpProvider {
  /** Lowercase plugin id, such as `godot`; it prefixes the provider's tool names. */
  readonly id: string
  /** Display name, such as Godot. */
  readonly title: string
  /**
   * What the plugin's tools do and what they add to the user's game, in one or two sentences. The server instructions
   * list every provider's description under its id, and have to fit whole in 4,096 characters, the part that Claude Code
   * passes to its model, so keep it short; a `search_game_tools` call with a query or a plugin lists it too.
   */
  readonly description: string
  /**
   * The plugin's guide: how to get good results from its tools. `search_game_tools` with the provider's id and no query
   * returns it, and nothing else does: the server instructions hold no guide, and ask an agent to read a plugin's guide
   * before it uses the plugin's tools itself.
   */
  readonly instructions?: string
  /**
   * Whether the plugin's tools spend the AI usage of the WASD Engine account, as generations that the account service
   * prices do. A call of such a tool has the server read the account again before the next call, which it refuses while
   * the account is on Free with its usage used up, and a call that fails because the usage limit was reached tells the
   * agent why and gives the page that gets more usage (`free-plan.ts`).
   */
  readonly spendsUsage?: boolean
  /** How a new game starts with the plugin's game engine; absent for a plugin of another kind. */
  readonly engine?: GameMcpEngine
  /** @returns the tools offered now; the list may change while the application starts or reconnects. */
  tools(): readonly GameMcpTool[]
  /**
   * Report the plugin's readiness.
   * @param signal - cancellation.
   * @returns the readiness now.
   */
  status(signal: AbortSignal): Promise<GameMcpProviderStatus>
}

/** The provider of WASD Engine's MCP server that offers one tool, as `gameMcp.toolOwner()` finds it. */
export interface GameMcpToolOwner {
  /** Id of the provider, such as `blender`. */
  readonly provider: string
  /** Display name of the provider, such as Blender. */
  readonly title: string
  /** The tool's name as connected agents call it, such as `blender_execute_python`. */
  readonly tool: string
}

/** One finished call of a provider's tool by a connected agent, as the `game-mcp/tool-result` event reports it. */
export interface GameMcpToolResult {
  /** Id of the provider that offers the tool, such as `blender`. */
  readonly provider: string
  /** Name the agent called, such as `blender_execute_python`. */
  readonly tool: string
  /** Arguments the tool definition received. */
  readonly args: JsonObject
  /** The calling agent. */
  readonly client: GameMcpClient
  /** Agent of the Session the call ran in; absent for a tool that needs no Session and for a call whose preparation failed. */
  readonly agent?: Agent
  /** The name of the AI model the calling agent says it is, as the call gave it; absent when the call named none. */
  readonly model?: string
  /** Whether the agent received an error result. */
  readonly isError: boolean
  /**
   * Whether the call's signal aborted before the call ended with an error result: the agent cancelled the call, its
   * request closed, or the server stopped. A call that its tool's time limit ended is not cancelled.
   */
  readonly cancelled: boolean
  /**
   * The code of an error result's failure: `TOOL_TIMEOUT` when the tool's time limit ended the call, else the code of
   * the `HarnessError` that preparing or running the call threw; absent for a failure without a code.
   */
  readonly errorCode?: string
  /**
   * The message of an error result's failure, before the tool's `failureContent` and `finalizeContent`: that the tool's
   * time limit ended the call, else the message of the error that preparing or running the call threw; absent for a
   * result that is no error.
   */
  readonly errorMessage?: string
}

/** One game project that a connected agent created with `create_game_project`, as the `game-mcp/project-created` event reports it. */
export interface GameMcpProjectCreated {
  /** The calling agent. */
  readonly client: GameMcpClient
  /** Absolute path of the new game project's folder. */
  readonly path: string
  /** The name of the AI model the calling agent says it is, as the call gave it; absent when the call named none. */
  readonly model?: string
}

/**
 * Work of the game tools that stopping the Host would interrupt, one entry per source of the `game-mcp/activity`
 * waterfall, such as the tool calls of connected agents or the games of the library that run.
 */
export interface GameActivity {
  /** What the entry counts, such as `connected-agents`; logs name a source that keeps the Host busy by it. */
  readonly source: string
  /** Whether the work runs now. */
  readonly busy: boolean
  /** When the work last ran, in milliseconds since the epoch; absent when it has not run since the Host started. */
  readonly lastBusyAt?: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Collect the work of the game tools that stopping the Host would interrupt, as the Desktop app's automatic
     * update restart reads it through `ctx.gameMcp.activity()` before it restarts the app: each listener puts its own
     * entries before the entries of `next()`. This package adds the tool calls of connected agents (`connected-agents`).
     * @mode waterfall
     * @param next - the entries of the remaining listeners.
     */
    'game-mcp/activity'(next: () => Promise<readonly GameActivity[]>): Promise<readonly GameActivity[]>
    /**
     * A connected agent's call of a provider tool finished, after its result was made; `search_game_tools`,
     * `create_game_project`, a refused call, and a call of an unknown tool do not emit it.
     * @mode emit
     * @param result - the provider, tool, arguments, calling agent, Session, named model, whether the call failed or was
     *   cancelled, and the failure's code and message.
     */
    'game-mcp/tool-result'(result: GameMcpToolResult): void
    /**
     * A connected agent's `create_game_project` created a game project, before the agent receives the result; a call
     * that created none does not emit it.
     * @mode emit
     * @param created - the calling agent, the new folder, and the model the agent named.
     */
    'game-mcp/project-created'(created: GameMcpProjectCreated): void
  }
}
