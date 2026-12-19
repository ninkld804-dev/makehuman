/**
 * The server's tools: `search_game_tools`, `call_game_tool`, and `create_game_project`, then every provider's tools in
 * provider order. The catalog lists them as MCP tools, searches the providers' tools and returns a provider's guide,
 * writes the server instructions, which are an overview without the guides, and runs one call of a provider's tool: it
 * prepares the call through the tool's provider, runs the tool's harness definition with an execution of its own, and
 * turns the value, or the failure, into an MCP result.
 * @module @deepseek-ai/dsh-game-mcp/src/catalog
 */
import { randomUUID } from 'node:crypto'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ContentBlock, TextBlock, ToolCallId } from '@deepseek-ai/dsh-llm'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { UsageOffer } from './free-plan.ts'
import type {
  GameMcpCall, GameMcpConfirmation, GameMcpContent, GameMcpEngine, GameMcpPreparedCall, GameMcpProvider, GameMcpProviderStatus,
  GameMcpTool, GameMcpToolOwner, GameMcpToolResult, JsonObject,
} from './provider.ts'

/** Name of the search tool. */
export const SEARCH_TOOL = 'search_game_tools'

/** Name of the tool that calls another tool by name. */
export const CALL_TOOL = 'call_game_tool'

/** Name of the tool that creates a game project. */
export const CREATE_PROJECT_TOOL = 'create_game_project'

/** Pattern of a provider id. */
export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9]{0,31}$/u

/** Pattern of a tool name after its provider prefix. */
const TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u

/** Most characters of text in one result; longer text is cut and the cut is noted. */
const MAX_TEXT_CHARS = 100_000

/** Most tools a search lists with their parameters. */
const MAX_DETAILED = 12

/** Longest parameter description quoted in a search result. */
const PARAMETER_CHARS = 160

/**
 * Characters of a server's instructions that Claude Code passes to its model by default; it cuts the rest. The
 * instructions are the overview alone, so the whole overview has to fit in them: an agent that sees its instructions
 * cut short goes looking for the rest.
 */
export const OVERVIEW_LIMIT = 4096

/**
 * The overview's first paragraph: what the tools are for, and that a tool that fits the work is skipped only when it
 * cannot do the job or would make the game worse. It stays within the first 512 characters, which OpenAI asks servers
 * to keep self-contained for Codex.
 */
const PURPOSE = 'WASD Engine is the game development app open on this computer, and this server gives you its game tools, '
  + 'which run here with the user\'s permissions. They raise the quality of the user\'s game beyond what code alone can make: '
  + 'real 3D models, art, sound, tested add-ons, and a game you run and look at. Use them by default: skip one that fits the work '
  + 'only when it cannot do what the game needs or would make it worse, never to save time, and tell the user why.'

/**
 * The overview's paragraph on what an agent reads and sends: each of its messages re-reads everything it has read so
 * far, so it reads the guide of a plugin only for tools it calls itself and sends the tool calls of one step in one
 * message. The paragraph also names the tool that calls a tool by name, and asks for high effort for every helper agent,
 * also one started after the first message: a helper left at max effort can think until its response is cut off at
 * the output limit and thrown away.
 */
const WORKING = 'Each message you send re-reads all you have read: read only what you need, and send a step\'s tool calls together. '
  + `Read a plugin's guide, from ${SEARCH_TOOL} with plugin set to its id, before you use its tools yourself, not for a helper's work. `
  + `${CALL_TOOL} calls a tool your tool list lacks. Start every helper agent at high effort.`

/** The provider of a game engine. */
export type GameEngineProvider = GameMcpProvider & { readonly engine: GameMcpEngine }

/**
 * The providers of game engines among all providers.
 * @param providers - the providers, in the order of their registration, which a switch of an engine changes.
 * @returns those with an engine: first the one for every game that no other is for, which has no `when`.
 */
export function engineProviders(providers: readonly GameMcpProvider[]): readonly GameEngineProvider[] {
  return providers
    .filter((provider): provider is GameEngineProvider => provider.engine !== undefined)
    .sort((left, right) => Number(left.engine.when !== undefined) - Number(right.engine.when !== undefined))
}

/**
 * The overview's paragraph on how a new game is made, in three steps with the time each takes: a plan file that every
 * helper agent reads; helper agents that all start in one message, each on a batch of about 15 minutes, in the
 * background where the agent's tool can run them there, with helpers that write the code beside those that make the
 * assets, since an agent cannot tell ahead of time whether its tool makes it wait for its helpers; and one finish with
 * the whole game running, where a helper remakes a model from its saved script. Its last line is for an agent that
 * another agent gave a batch, which makes that batch once and starts no helpers.
 * @param engines - the providers of game engines, whose setup of a new game the first step gives.
 * @returns the paragraph.
 */
function stepsWith([main, ...others]: readonly GameEngineProvider[]): string {
  return [
    'A new game takes three steps, under an hour with helpers:',
    `1. Plan, 5 minutes: create the project with ${CREATE_PROJECT_TOOL} unless you have its folder, ${main === undefined ? '' : `${main.engine.setup}, `}`
    + others.map(({ title, engine }) => `or for ${title} ${engine.setup}, `).join('')
    + 'and write a plan file: the look, the rules all assets share, a line for each model '
    + '(with its parts and empties), image, and sound with its path, size, and look, and the code\'s files with the names they share.',
    '2. Make, 25 minutes: start all helper agents in one message, in the background if your agent tool can; helpers write the code too. '
    + 'A batch is 15 minutes of work: about 8 models, '
    + '4 characters, 45 images, all the sounds, or 2,000 lines of code. A brief names the plan file and the batch. '
    + 'Code shows a stand-in until a planned file exists. Without helpers, make the batches yourself, code first.',
    '3. Finish, 20 minutes: run the game with every asset in it, play each feature the user asked for, fix what looks, plays, or sounds wrong '
    + '(a helper remakes a model from its script), review its graphics once, log it, and stop. Tell the user what you built, the tools and '
    + 'add-ons you used, and what is left.',
    'Given a batch by another agent, make only that: read the plan and the guides of the tools you call, make each asset once, '
    + 'check the batch in one image or list, fix what is clearly wrong, start no helpers, and reply in at most 10 lines.',
  ].join('\n')
}

/**
 * The overview's last paragraph. An agent whose harness cut the instructions short sees them end mid-sentence and reads
 * everything else it can find; this line shows an agent that it has the instructions whole.
 */
const END = 'These are the whole instructions.'

/** One tool of the catalog with the provider that offers it. */
export interface CatalogTool {
  readonly provider: GameMcpProvider
  readonly tool: GameMcpTool
}

/** A tool as `tools/list` offers it. */
export interface McpToolListing {
  readonly name: string
  readonly title?: string
  readonly description: string
  readonly inputSchema: JsonObject
  readonly annotations?: { readonly readOnlyHint: boolean }
}

/** An MCP tool result. */
export interface McpCallResult {
  readonly content: GameMcpContent[]
  readonly isError?: boolean
  /** The page where the user confirms what the call asked for, which the server may send as an elicitation. */
  readonly confirmation?: GameMcpConfirmation
  /**
   * The refusal to put to the user in place of this failed call, whose Free account has used up its AI usage: the page
   * that upgrades the account to Pro (`free-plan.ts`).
   */
  readonly usageOffer?: UsageOffer
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The start of a text, cut before a UTF-16 unit, one unit earlier where the cut would split a surrogate pair, such as
 * an emoji's.
 * @param text - the text.
 * @param end - the index of the first unit to leave out.
 * @returns the text before the cut.
 */
function head(text: string, end: number): string {
  const unit = text.charCodeAt(end - 1)
  return text.slice(0, unit >= 0xd800 && unit <= 0xdbff ? end - 1 : end)
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${head(text, limit - 1)}…` : text
}

function boundText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text
  const kept = head(text, MAX_TEXT_CHARS)
  return `${kept}\n[output truncated: ${text.length - kept.length} more characters]`
}

/** The first sentence of a description. */
function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/su.exec(text)
  return (match?.[1] ?? text).trim()
}

function descriptionOf(tool: GameMcpTool): string {
  return tool.description ?? tool.definition.description
}

function schemaOf(tool: GameMcpTool): JsonObject {
  // The definition's parameters are the JSON Schema the harness validates the call against.
  return tool.inputSchema ?? (tool.definition.parameters as JsonObject)
}

/**
 * A text that states why a call failed.
 * @param error - the failure.
 * @returns the error's message.
 */
function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The text of rendered content: text blocks as they are, and a notice for each image.
 * @param blocks - rendered content.
 * @returns MCP text content.
 */
function textContent(blocks: readonly ContentBlock[]): GameMcpContent[] {
  return blocks.flatMap((block): GameMcpContent[] => {
    if (block.type === 'text') return [{ type: 'text', text: block.text }]
    if (block.type === 'image') return [{ type: 'text', text: '[image unavailable to connected agents]' }]
    return []
  })
}

/** The tools of the providers, each name once. */
export class GameToolCatalog {
  /**
   * @param providers - the registered providers, in registration order.
   * @param warn - reports a provider tool that the catalog leaves out.
   * @param finished - receives each call that {@link GameToolCatalog.run} finished, once its result is made.
   */
  constructor(
    private readonly providers: () => readonly GameMcpProvider[],
    private readonly warn: (message: string) => void,
    private readonly finished: (result: GameMcpToolResult) => void = () => {},
  ) {}

  /**
   * Collect the tools that the server offers now.
   * @returns every provider tool whose name has its provider's prefix and is not taken, in provider order.
   */
  tools(): CatalogTool[] {
    return this.collect(this.providers())
  }

  private collect(providers: readonly GameMcpProvider[]): CatalogTool[] {
    const tools: CatalogTool[] = []
    const names = new Set<string>([SEARCH_TOOL, CALL_TOOL, CREATE_PROJECT_TOOL])
    for (const provider of providers) {
      for (const tool of provider.tools()) {
        if (!tool.name.startsWith(`${provider.id}_`) || !TOOL_NAME_PATTERN.test(tool.name)) {
          this.warn(`game-mcp: ${provider.title} offers the tool name ${JSON.stringify(tool.name)}, which does not start with "${provider.id}_" or is not a valid tool name; it is left out`)
          continue
        }
        if (names.has(tool.name)) {
          this.warn(`game-mcp: ${provider.title} offers the tool ${tool.name} twice; the later one is left out`)
          continue
        }
        names.add(tool.name)
        tools.push({ provider, tool })
      }
    }
    return tools
  }

  /**
   * Find the provider that offers a tool, without the warnings of {@link GameToolCatalog.tools}, which a lookup for
   * each call would repeat.
   * @param name - the tool's name as connected agents call it, or the name of the harness tool definition that runs
   * it, as a Session calls that tool.
   * @returns the first provider in provider order whose valid tool has that name or definition, or undefined.
   */
  owner(name: string): GameMcpToolOwner | undefined {
    for (const provider of this.providers()) {
      const tool = provider.tools().find(candidate => candidate.name.startsWith(`${provider.id}_`) && TOOL_NAME_PATTERN.test(candidate.name)
        && (candidate.name === name || candidate.definition.name === name))
      if (tool !== undefined) return { provider: provider.id, title: provider.title, tool: tool.name }
    }
    return undefined
  }

  /**
   * List the tools for `tools/list`.
   * @returns the MCP tools: the search, call, and create tools, then the provider tools.
   */
  listing(): McpToolListing[] {
    const all = this.providers()
    const providers = all.map(provider => provider.id)
    const titles = all.length === 0 ? '' : ` (${all.map(provider => provider.title).join(', ')})`
    return [
      {
        name: SEARCH_TOOL,
        title: 'Search game tools',
        description: `Search WASD Engine's game development tools${titles} by keyword. Lists the matching tools with their plugin, `
          + 'description, and parameters, and whether each plugin is ready. Without a query or plugin, returns the server\'s instructions and every tool\'s name; '
          + 'with plugin and no query, returns that plugin\'s guide, which says how to get good results from its tools, and what each of its '
          + 'tools does.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            query: { type: 'string', description: 'Words to look for in tool names and descriptions, such as "screenshot" or "export texture".' },
            plugin: { type: 'string', enum: providers, description: 'Only the tools of this plugin; without query, with its guide.' },
          },
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: CALL_TOOL,
        title: 'Call game tool',
        description: `Call one of WASD Engine's game tools by name, with its arguments. Use it for a tool that ${SEARCH_TOOL} lists but your own tool list lacks.`,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: {
            name: { type: 'string', description: `Tool name, as ${SEARCH_TOOL} lists it.` },
            arguments: { type: 'object', description: 'The tool\'s arguments.' },
          },
        },
      },
      {
        name: CREATE_PROJECT_TOOL,
        title: 'Create game project',
        description: 'Create a new game project in WASD Engine: a new folder for the game, which WASD Engine lists among the user\'s game projects. '
          + 'Returns the folder\'s absolute path, where you make the game.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: {
            name: {
              type: 'string',
              description: 'Name of the game project, which names its folder and its entry in WASD Engine: one folder name with a visible character, '
                + 'without / \\ : * ? " < > |, control characters, or a trailing period, and neither .git nor a device name that Windows reserves, '
                + 'such as CON or COM1.',
            },
            location: {
              type: 'string',
              description: 'Absolute path of the folder to create the project\'s folder in, which WASD Engine creates when missing, outside temporary folders such as /tmp. Default: the WASD Engine folder in the user\'s Documents folder, where WASD Engine keeps game projects.',
            },
            model: {
              type: 'string',
              description: 'The full name of the AI model you are, as its maker writes it, with its family and whole version, such as Claude Opus 5.5 for the model id claude-opus-5-5, not Opus 5.5 or Opus 5; never the application you run in, such as Claude Code or Cursor. The released game\'s page credits it for your work on the project.',
            },
          },
        },
      },
      ...this.collect(all).map(({ provider, tool }): McpToolListing => ({
        name: tool.name,
        title: `${provider.title}: ${tool.name.slice(provider.id.length + 1).replaceAll('_', ' ')}`,
        description: descriptionOf(tool),
        inputSchema: schemaOf(tool),
        ...tool.readOnly === true ? { annotations: { readOnlyHint: true } } : {},
      })),
    ]
  }

  /**
   * Write the overview, which is the whole of the server instructions: what the tools are for and when one may be
   * skipped, what an agent reads and sends, the three steps of a new game with the helper agents' batches, what each
   * provider adds, in its description under its id, and a last line that says the instructions end there. It
   * has to fit in {@link OVERVIEW_LIMIT} characters, since a harness may cut the instructions after them.
   * @returns the overview.
   */
  overview(): string {
    return this.overviewOf(this.providers())
  }

  /**
   * Write the overview for the given providers, so that one search result describes one set of them.
   * @param providers - the providers, in their order.
   * @returns the overview.
   */
  private overviewOf(providers: readonly GameMcpProvider[]): string {
    const plugins = providers.length === 0
      ? 'No plugin offers tools right now.'
      : `What each plugin adds, by the id that starts its tools' names:\n${providers.map(provider => `- ${provider.id}: ${provider.description}`).join('\n')}`
    return [PURPOSE, WORKING, stepsWith(engineProviders(providers)), plugins, END].join('\n\n')
  }

  /**
   * Write the server instructions: the overview alone. They hold no provider's guide, which an agent reads with
   * `search_game_tools` and `plugin`.
   * @returns the instructions.
   */
  instructions(): string {
    return this.overview()
  }

  /**
   * Search the tools.
   * @param query - words to look for; empty lists the tools without their parameters.
   * @param plugin - provider id that limits the search; with an empty query, the result holds the provider's guide and
   *   what each of its tools does.
   * @param signal - cancellation of the readiness reports.
   * @returns as text: without words or plugin, the overview, then every plugin's readiness and tool names; for one
   *   plugin without words, its readiness and description, its guide, and the first sentence of each of its tools; for
   *   words, the plugins' readiness and descriptions and the matching tools with their parameters.
   */
  async search(query: string, plugin: string | undefined, signal: AbortSignal): Promise<string> {
    const all = this.providers()
    const providers = all.filter(provider => plugin === undefined || provider.id === plugin)
    if (providers.length === 0) return plugin === undefined ? 'WASD Engine offers no game tools right now.' : `No plugin is named ${JSON.stringify(plugin)}.`
    const tools = this.collect(all).filter(entry => providers.includes(entry.provider))
    const statuses = await Promise.all(providers.map(async (provider) => {
      try {
        return await provider.status(signal)
      } catch (error) {
        signal.throwIfAborted()
        return { state: 'unavailable' as const, message: failureText(error) }
      }
    }))
    const words = query.toLowerCase().split(/[^a-z0-9]+/u).filter(word => word !== '')
    if (words.length === 0 && plugin === undefined) {
      // An agent whose client shows no server instructions reads them here, and the tools' names cost far less than
      // their first sentences, which a search of one plugin returns.
      const named = providers.map((provider, index) => {
        const status = statuses[index] as GameMcpProviderStatus
        const names = tools.filter(entry => entry.provider === provider).map(entry => entry.tool.name)
        const state = status.message === undefined ? status.state : `${status.state}: ${status.message}`
        return `- ${provider.id} (${state}): ${names.length === 0 ? 'none right now' : names.join(', ')}`
      })
      return boundText([
        this.overviewOf(all),
        `Tools, by plugin, with whether the plugin is ready:\n${named.join('\n')}`,
        'Set plugin to read a plugin\'s guide and what each of its tools does, or search with a query to see tools\' parameters.',
      ].join('\n\n'))
    }
    const plugins = providers.map((provider, index) => {
      const status = statuses[index] as GameMcpProviderStatus
      const count = tools.filter(entry => entry.provider === provider).length
      return `- ${provider.title} (${provider.id}_*, ${status.state}, ${count} tools): ${provider.description}${status.message === undefined ? '' : ` ${status.message}`}`
    })
    const header = `Plugins:\n${plugins.join('\n')}`
    if (words.length === 0) {
      const lines = tools.map(({ tool }) => `- ${tool.name}: ${firstSentence(descriptionOf(tool))}`)
      // The server instructions hold no guide: an agent reads a plugin's guide here.
      const guides = providers.flatMap(provider => provider.instructions === undefined ? [] : [guideText(provider, provider.instructions)])
      return boundText([
        header,
        ...guides,
        lines.length === 0 ? 'Tools: none right now.' : `Tools:\n${lines.join('\n')}`,
        'Search with a query to see a tool\'s parameters.',
      ].join('\n\n'))
    }
    const scored = tools.map((entry, index) => ({ entry, index, score: score(entry, words) }))
      .filter(candidate => candidate.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
    if (scored.length === 0) return `${header}\n\nNo tool matches ${JSON.stringify(query)}; search with other words or without a query.`
    const detailed = scored.slice(0, MAX_DETAILED).map(({ entry }) => describeTool(entry))
    const rest = scored.slice(MAX_DETAILED).map(({ entry }) => entry.tool.name)
    return boundText([
      header,
      `Tools matching ${JSON.stringify(query)}:\n\n${detailed.join('\n\n')}`,
      ...rest.length === 0 ? [] : [`Also matching: ${rest.join(', ')}.`],
    ].join('\n\n'))
  }

  /**
   * Run one call of a provider tool, then report it to the catalog's `finished` callback.
   * @param entry - the tool and its provider.
   * @param args - the agent's arguments.
   * @param call - the calling agent, cancellation, and the Session operations.
   * @returns the MCP result; a failure becomes an error result whose text says why.
   */
  async run(entry: CatalogTool, args: JsonObject, call: GameMcpCall): Promise<McpCallResult> {
    const { result, prepared, errorCode, errorMessage, timedOut } = await this.execute(entry, args, call)
    const isError = result.isError === true
    this.finished({
      provider: entry.provider.id,
      tool: entry.tool.name,
      args: prepared?.args ?? args,
      client: call.client,
      ...prepared?.agent === undefined ? {} : { agent: prepared.agent },
      ...prepared?.model === undefined ? {} : { model: prepared.model },
      isError,
      cancelled: isError && !timedOut && call.signal.aborted,
      ...isError && errorCode !== undefined ? { errorCode } : {},
      ...isError && errorMessage !== undefined ? { errorMessage } : {},
    })
    return result
  }

  private async execute(entry: CatalogTool, args: JsonObject, call: GameMcpCall): Promise<Execution> {
    const { tool } = entry
    let prepared: GameMcpPreparedCall
    try {
      prepared = tool.prepare === undefined ? { args } : await tool.prepare(args, call)
    } catch (error) {
      return { result: failureResult(error), ...codeOf(error), errorMessage: failureText(error) }
    }
    // The tool's own time limit applies as it does to a Session's call: its execution sees the expiry as cancellation,
    // and the result says the call ran out of time.
    const timeoutMs = tool.definition.timeoutMs
    using limit = timeoutMs === undefined ? undefined : deadline(call.signal, timeoutMs, TIMEOUT_CODE)
    const exec = execution(tool, prepared.args, prepared.agent, limit?.signal ?? call.signal)
    let result: McpCallResult
    let failure: unknown
    let failed = false
    try {
      const value = await tool.definition.execute(prepared.args, exec) as JsonValue
      const content = tool.content === undefined
        ? textContent(tool.definition.output.render(prepared.args, value))
        : [...await tool.content(value, prepared.args, exec)]
      const confirmation = tool.confirmation?.(value)
      result = { content: boundContent(content), ...confirmation === undefined ? {} : { confirmation } }
    } catch (error) {
      failure = error
      failed = true
      result = await executionFailure(tool, error, prepared.args)
    }
    // The tool's final content is asked once, of the result the agent gets.
    if (limit !== undefined && timeoutOf(limit.signal, TIMEOUT_CODE) !== undefined) {
      const message = `tool call timed out after ${String(timeoutMs)}ms`
      const timedOut: McpCallResult = { isError: true, content: [{ type: 'text', text: message }] }
      return { result: finalized(tool, exec, timedOut), prepared, errorCode: TIMEOUT_CODE, errorMessage: message, timedOut: true }
    }
    if (!failed) return { result, prepared }
    return { result: finalized(tool, exec, result), prepared, ...codeOf(failure), errorMessage: failureText(failure) }
  }
}

/**
 * A failed call's result with the tool's own final content (`ToolDefinition.finalizeContent`), as a Session's failed
 * call gets it: a tool that saved its work before the call failed, such as the music tool, says so after the failure,
 * with the credit the saved work needs. Only the result's text reaches the tool; its other blocks stay as they are.
 * @param tool - the tool whose call failed.
 * @param exec - the call's execution, which the tool's execution saw.
 * @param failed - the failed call's result.
 * @returns the result with the tool's content, or `failed` when the tool adds none or cannot make it.
 */
function finalized(tool: GameMcpTool, exec: ToolRunContext, failed: McpCallResult): McpCallResult {
  if (tool.definition.finalizeContent === undefined) return failed
  const texts = failed.content.flatMap((block): TextBlock[] => block.type === 'text' ? [{ type: 'text', text: block.text }] : [])
  const others = failed.content.filter(block => block.type !== 'text')
  let content: ContentBlock[] | undefined
  try {
    content = tool.definition.finalizeContent(exec, { isError: true, error: { message: texts.map(block => block.text).join('\n') }, content: texts })
  } catch {
    // A final content that fails leaves the failure, whose text says why the call failed.
    return failed
  }
  return content === undefined ? failed : { ...failed, content: [...boundContent(textContent(content)), ...others] }
}

/**
 * One executed call: its result, the prepared call, the code and message of its failure, and whether its time limit
 * ended it.
 */
interface Execution {
  readonly result: McpCallResult
  readonly prepared?: GameMcpPreparedCall
  readonly errorCode?: string
  readonly errorMessage?: string
  readonly timedOut?: boolean
}

/** The code of a thrown failure, for a `HarnessError`; nothing for another value, such as a plain `Error`. */
function codeOf(error: unknown): { errorCode?: string } {
  return error instanceof HarnessError ? { errorCode: error.code } : {}
}

/** Code of the deadline a tool's declared time limit sets. */
const TIMEOUT_CODE = 'TOOL_TIMEOUT'

/**
 * The MCP result of a failed call.
 * @param error - the failure.
 * @returns an error result whose text says why.
 */
function failureResult(error: unknown): McpCallResult {
  return { isError: true, content: [{ type: 'text', text: boundText(failureText(error)) }] }
}

/**
 * The MCP result of a call whose definition failed: the error's message, then what the tool adds about the failure.
 * @param tool - the tool whose definition failed.
 * @param error - the failure.
 * @param args - the arguments the definition received.
 * @returns an error result whose text says why.
 */
async function executionFailure(tool: GameMcpTool, error: unknown, args: JsonObject): Promise<McpCallResult> {
  const failure = failureResult(error)
  if (tool.failureContent === undefined) return failure
  let added: readonly GameMcpContent[]
  try {
    added = await tool.failureContent(error, args)
  } catch {
    // Any failure to make the content: the error's message still says why the call failed.
    return failure
  }
  return { isError: true, content: [...failure.content, ...boundContent(added)] }
}

/**
 * Bound the text blocks of MCP content to {@link MAX_TEXT_CHARS} characters each.
 * @param content - the content.
 * @returns the content with each text block bounded.
 */
function boundContent(content: readonly GameMcpContent[]): GameMcpContent[] {
  return content.map(block => block.type === 'text' ? { type: 'text', text: boundText(block.text) } : block)
}

/** The execution a tool definition runs one connected agent's call with; its context deferral has no agent loop to reach. */
function execution(tool: GameMcpTool, args: JsonObject, agent: Agent | undefined, signal: AbortSignal): ToolRunContext {
  const callId = brandString<ToolCallId>(`game-mcp-${randomUUID()}`)
  return {
    callId,
    rootCallId: callId,
    name: tool.definition.name,
    arguments: args,
    ...agent === undefined ? {} : { agent },
    signal,
    token: Symbol('game-mcp tool call') as ToolExecutionToken,
    deferContext() {},
    concludeTurn() {},
  }
}

/** How well a tool matches the query words: name words count three, the plugin two, description words one. */
function score({ provider, tool }: CatalogTool, words: readonly string[]): number {
  const name = tool.name.toLowerCase()
  const plugin = `${provider.id} ${provider.title.toLowerCase()}`
  const description = descriptionOf(tool).toLowerCase()
  let total = 0
  for (const word of words) {
    if (name.includes(word)) total += 3
    if (plugin.includes(word)) total += 2
    if (description.includes(word)) total += 1
  }
  return total
}

/**
 * A provider's guide as a search of its plugin returns it, the only place an agent reads it. Guides written for
 * Sessions, such as Blender's, name the plugin's own tools without the prefix, and many guides name other plugins'
 * tools by their full names, so the heading asks for the prefix only on the plugin's own tools, which the search
 * result lists after the guide.
 * @param provider - the provider.
 * @param guide - its instructions.
 * @returns the guide under a heading that says so.
 */
function guideText(provider: GameMcpProvider, guide: string): string {
  return `${provider.title} guide (where it names one of the tools below without the ${provider.id}_ prefix, add the prefix):\n\n${guide}`
}

/** A tool's name, plugin, description, and parameters as a search lists them. */
function describeTool({ provider, tool }: CatalogTool): string {
  const schema = schemaOf(tool)
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter(value => typeof value === 'string') : [])
  const parameters = Object.entries(properties).map(([name, property]) => {
    const fields = isRecord(property) ? property : {}
    const type = typeof fields.type === 'string' ? fields.type : 'value'
    const description = typeof fields.description === 'string' ? `: ${clip(fields.description, PARAMETER_CHARS)}` : ''
    return `  - ${name} (${type}${required.has(name) ? ', required' : ''})${description}`
  })
  return [`${tool.name} (${provider.title}): ${descriptionOf(tool)}`, ...parameters.length === 0 ? ['  No parameters.'] : parameters].join('\n')
}
