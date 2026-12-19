/**
 * The Unreal tools for agents connected through WASD Engine's MCP server: the Session's own tool definitions, run for
 * the connected agent's Session in the project it names. Every tool takes `project`, an absolute path that defaults to
 * the agent's previous one, and `session`, a name that gives agents sharing one connection games of their own.
 * @module @deepseek-ai/dsh-unreal/src/mcp
 */
import { isAbsolute } from 'node:path'
import type { GameMcpCall, GameMcpContent, GameMcpProvider, GameMcpProviderStatus, GameMcpTool, JsonObject } from '@deepseek-ai/dsh-game-mcp'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { editorTools } from './editor-tools.ts'
import { argumentError } from './errors.ts'
import { gameTools, type UnrealHost } from './game-tools.ts'
import { statusMessage, type UnrealStatus } from './installation.ts'
import type { Picture, PictureSurface } from './pictures.ts'
import { resolveProject } from './project.ts'
import { unrealInstructions } from './prompt.ts'

const PROJECT_PARAMETER = {
  type: 'string',
  description: 'Absolute path of the folder that holds the .uproject file, or a folder above it. Default: the project of your previous Unreal call.',
} as const

const NEW_PROJECT_PARAMETER = {
  type: 'string',
  description: 'Absolute path of an existing folder for the project, which holds no project yet, such as the one create_game_project made.',
} as const

const SESSION_PARAMETER = {
  type: 'string',
  description: 'Name of a Session of your own, such as your task, for agents that work at the same time: each name runs its own game. Default: your shared Session.',
} as const

/** The tools that only read; the others change files or start processes that write them. */
const READING_TOOLS: ReadonlySet<string> = new Set(['unreal_logs', 'unreal_tools'])

/** The tools that start the game, whose Session the window then shows. */
const PLAYING_TOOLS: ReadonlySet<string> = new Set(['unreal_run', 'unreal_play'])

/** The images of each call, which wait for its result. */
type CallPictures = WeakMap<ToolRunContext, Picture[]>

/** The images of connected agents, which receive every image as its bytes. */
function mcpPictures(images: CallPictures): PictureSurface {
  return {
    pictures: (exec) => {
      const kept: Picture[] = []
      images.set(exec, kept)
      return Promise.resolve((picture) => {
        const { data, mediaType, width, height } = picture
        return Promise.resolve({ attachmentId: `unreal-image-${kept.push(picture)}`, mediaType, bytes: data.byteLength, width, height })
      })
    },
  }
}

/** The string that an argument must be when the call gives it. */
function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || typeof value === 'string') return value
  throw argumentError(`${name} must be a string.`)
}

/** The absolute folder that a call names. */
function absoluteFolder(requested: string): string {
  // Two slashes start a path on another computer, which opening it would sign in to with the user's name.
  if (!isAbsolute(requested) || /^[\\/]{2}/u.test(requested)) throw argumentError(`project must be an absolute path on this computer, not ${JSON.stringify(requested)}.`)
  return requested
}

/** Find the project and the Agent of a call, and remember the project for the agent's next one. */
async function locate(
  create: boolean, project: string | undefined, session: string | undefined, call: GameMcpCall, projects: Map<string, string>,
): Promise<{ readonly folder: string; readonly agent: Awaited<ReturnType<GameMcpCall['session']>> }> {
  const key = `${call.client.id}\n${session?.trim().toLowerCase() ?? ''}`
  const requested = project ?? (create ? undefined : projects.get(key) ?? projects.get(call.client.id))
  if (requested === undefined) throw argumentError(`Pass project: ${create ? 'the absolute path of an existing folder for the new project' : 'the absolute path of the folder that holds the .uproject file'}.`)
  const named = absoluteFolder(requested)
  const folder = create ? named : (await resolveProject(named, undefined, call.signal)).dir
  const agent = await call.session(folder, session)
  projects.set(key, folder)
  projects.set(call.client.id, folder)
  return { folder, agent }
}

/** The JSON Schema of a tool's arguments. */
type ObjectSchema = Readonly<Record<string, unknown>> & {
  readonly properties: Readonly<Record<string, JsonObject>>
  readonly required?: readonly string[]
}

/** Offer one tool definition to connected agents. */
function mcpTool(definition: ToolDefinition, images: CallPictures, projects: Map<string, string>): GameMcpTool {
  // `defineTool` writes an object schema whose properties and required names describe the arguments.
  const { properties, required = [] } = definition.parameters as ObjectSchema
  const { project: own, ...others } = properties
  const create = definition.name === 'unreal_project'
  return {
    name: definition.name,
    definition,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { project: create ? NEW_PROJECT_PARAMETER : PROJECT_PARAMETER, session: SESSION_PARAMETER, ...others },
      required: [...create ? ['project'] : [], ...required],
    },
    readOnly: READING_TOOLS.has(definition.name),
    async prepare(args, call) {
      const { project, session, ...rest } = args
      const { folder, agent } = await locate(create, optionalString(project, 'project'), optionalString(session, 'session'), call, projects)
      if (PLAYING_TOOLS.has(definition.name)) call.reveal(agent.id)
      return { args: own === undefined ? rest : { ...rest, project: folder }, agent }
    },
    content(value, args, exec): GameMcpContent[] {
      const text = definition.output.render(args, value).flatMap((block): GameMcpContent[] => block.type === 'text' ? [{ type: 'text', text: block.text }] : [])
      const pictures = (images.get(exec) ?? []).map(({ data, mediaType }): GameMcpContent => ({ type: 'image', data: data.toString('base64'), mimeType: mediaType }))
      return [...text, ...pictures]
    },
  }
}

/** How ready the tools are for connected agents. */
function providerStatus(status: UnrealStatus, version: string): GameMcpProviderStatus {
  // A call compiles the plugin, or waits until it is compiled, when that is all that is missing.
  if (status.state === 'ready' || status.state === 'uncompiled' || (status.state === 'installing' && status.phase === 'preparing')) return { state: 'ready' }
  // The user's own engine and WASD Engine's build install without the agent; only the user accepts Epic's license.
  return { state: status.state === 'installing' || status.state === 'downloadable' ? 'starting' : 'unavailable', message: statusMessage(status, version) }
}

/**
 * The Unreal provider of WASD Engine's MCP server.
 * @param host - plugin operations the tools call.
 * @param status - how ready Unreal is.
 * @param version - the Unreal Engine release, `major.minor`.
 * @returns the provider.
 */
export function unrealMcpProvider(host: UnrealHost, status: () => Promise<UnrealStatus>, version: string): GameMcpProvider {
  const images: CallPictures = new WeakMap()
  const projects = new Map<string, string>()
  const surface = mcpPictures(images)
  const tools = [...gameTools(host, surface), ...editorTools(host, surface)].map(definition => mcpTool(definition, images, projects))
  return {
    id: 'unreal',
    title: 'Unreal Engine',
    description: `Make, edit, run, and play Unreal Engine ${version} games.`,
    engine: {
      when: 'the user asks for Unreal Engine or the game needs its realistic 3D graphics',
      setup: 'call unreal_project',
      newProject: 'fill it with unreal_project, whose templates bring a level, a character, and input that work at once, and write no project.godot. '
        + 'WASD Engine releases and the multiplayer and add-on tools work only with Godot games.',
      runTool: 'unreal_run',
      playTool: 'unreal_play',
    },
    instructions: unrealInstructions(version),
    tools: () => tools,
    status: async () => providerStatus(await status(), version),
  }
}
