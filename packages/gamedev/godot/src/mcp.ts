/**
 * The Godot tools for agents connected through WASD Engine's MCP server: the Session's own tool definitions, run for
 * the connected agent's Session in the game project it names, so its games play in the WASD Engine window's Game
 * tab. Every tool takes `project`, an absolute path that defaults to the agent's previous one, and `session`, a name
 * that gives agents sharing one connection Sessions, and games, of their own; images travel as their PNG or JPEG bytes,
 * screenshots sized for agent image limits; and `godot_run` and `godot_play`, which start the game, ask the window to
 * show the Session's Game tab and take `model`, the name of the AI model the agent is, which the server reports with
 * the call for the game's credits.
 * @module @deepseek-ai/dsh-godot/src/mcp
 */
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute } from 'node:path'
import type { GameMcpContent, GameMcpProvider, GameMcpProviderStatus, GameMcpTool, JsonObject } from '@deepseek-ai/dsh-game-mcp'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { RENDERING_GUIDANCE } from './controller-parts.ts'
import { argumentError } from './errors.ts'
import { AGENT_IMAGE_LIMITS } from './play-sheet.ts'
import { resolveGodotProject } from './project.ts'
import { godotToolDefinitions, type GodotToolHost, type GodotToolSurface, type GodotToolWording } from './tools.ts'
import { regionFields } from './screenshot-capture.ts'
import type { GodotRuntimeView } from './types.ts'

/** Longest image edge an agent receives unresized. */
const AGENT_IMAGE_MAX_EDGE = AGENT_IMAGE_LIMITS.maxEdge

/** Most pixels of an image an agent receives unresized. */
const AGENT_IMAGE_MAX_PIXELS = AGENT_IMAGE_LIMITS.maxPixels

/** Smallest screenshot width the game accepts. */
const MIN_SCREENSHOT_WIDTH = 64

/** Wording of the tools for connected agents, which name projects and files by absolute path. */
export const MCP_WORDING: GodotToolWording = {
  run: 'Start the Godot project, or restart it if it is running, and wait until the game runs; the game plays inside the WASD Engine window, '
    + 'where the user watches and can play it. ',
  checkPaths: 'files or folders, as res:// paths or absolute paths',
  scriptPath: 'a res:// path or an absolute path inside the project',
  logsDefault: 'Without since, returns the entries after the ones you last read.',
  savePath: 'an absolute path',
}

/** How connected agents use the Godot tools, before the sentence that names the Godot release. */
export const MCP_INSTRUCTIONS = `Test the user's Godot project with the godot_* tools. Pass project, the absolute path of the folder that holds project.godot, to your first Godot call; later calls default to it.
1. Each message you send re-reads your whole context, so send few. Write several files per message. Read a file you wrote again only once your context was summarized: whole, with the others you need, in one message.
2. godot_run starts the game and reports import and startup errors. Pass model, the full name of the AI model you are, such as Claude Opus 5.5, so the game's page credits it. Later restarts keep its launch options (scene, args, engine_args, web).
3. godot_play tests in one call: it restarts the game when a project file changed, runs your steps in order (code, events, click, wait, shot), and returns their values and printed lines, the new errors and warnings, and one image of all shots. Test a whole feature per call: enter the game, set up a state with code, act, wait, take a shot, then the next state.
4. Send a step's edits and the godot_play that tests them in one message when your client runs a message's calls in the order you wrote them, as Claude Code does; otherwise send the edits first. For the game's graphics review, save a shot with save and pass that file to graphics_review in the same message.
5. Fix everything a result shows before you test again. "No new errors or warnings." at its end means the log is clean: do not call godot_logs to check.
6. godot_eval, godot_input, godot_wait, and godot_screenshot do one action each. godot_view draws any camera or a model alone, godot_record saves a video while its code plays the game, and godot_check checks scripts the game has not loaded.
Agents that work at the same time through one connection, such as the helper agents of one session, share a game unless each passes its own session name to every Godot call: one agent's restart would end the game another is testing. An agent given a part of the code tests it in a scene of its own, started with godot_run and its own session name, so that another agent's unfinished file or restart does not stop its test; the agent that owns the whole game runs the main scene.
${RENDERING_GUIDANCE}`

const PROJECT_PARAMETER = {
  type: 'string',
  description: 'Absolute path of the Godot project: the folder that holds project.godot, or a folder above it. Default: the project of your previous Godot call.',
} as const

const SESSION_PARAMETER = {
  type: 'string',
  description: 'Name of a Session of your own, such as your task, for agents that work at the same time: each name runs its own game. Use one name in all your Godot calls. Default: your shared Session.',
} as const

/**
 * The tools whose calls name the AI model the calling agent is: the tools that start the game, which every agent that
 * makes a game calls.
 */
const MODEL_TOOLS: ReadonlySet<string> = new Set(['godot_run', 'godot_play'])

const MODEL_PARAMETER = {
  type: 'string',
  description: 'The full name of the AI model you are, as its maker writes it, with its family and whole version, such as Claude Opus 5.5 for the model id claude-opus-5-5, not Opus 5.5 or Opus 5; never the application you run in, such as Claude Code or Cursor. The released game\'s page credits it for your work on the project; pass it when you first run a game.',
} as const

/** The bytes and media type of each call's images, by image id. */
type CapturedImages = WeakMap<ToolRunContext, Map<string, { readonly data: Buffer; readonly mediaType: 'image/png' | 'image/jpeg' }>>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

/**
 * The width to request of a screenshot so the image fits agent image limits.
 * @param maxWidth - width the call asked for.
 * @param width - game window width, when known.
 * @param height - game window height, when known.
 * @returns the width to request.
 */
export function agentScreenshotWidth(maxWidth: number, width: number | undefined, height: number | undefined): number {
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return Math.min(maxWidth, AGENT_IMAGE_MAX_EDGE)
  const scale = Math.min(1, AGENT_IMAGE_MAX_EDGE / Math.max(width, height), Math.sqrt(AGENT_IMAGE_MAX_PIXELS / (width * height)))
  return Math.max(MIN_SCREENSHOT_WIDTH, Math.min(maxWidth, Math.floor(width * scale)))
}

/**
 * The widest image of a size's aspect ratio that agents receive unresized.
 * @param width - width of the size.
 * @param height - height of the size.
 * @returns the width in pixels.
 */
export function agentWidthLimit(width: number, height: number): number {
  const aspect = width / height
  const byEdge = aspect >= 1 ? AGENT_IMAGE_MAX_EDGE : AGENT_IMAGE_MAX_EDGE * aspect
  return Math.max(MIN_SCREENSHOT_WIDTH, Math.floor(Math.min(byEdge, Math.sqrt(AGENT_IMAGE_MAX_PIXELS * aspect))))
}

/**
 * The images of connected agents: each image's bytes wait, under the image's id, for the call's result, and the sizes
 * the game draws fit agent image limits.
 * @param images - image bytes by image id, per call.
 * @returns the screenshot resolution of {@link GodotToolSurface}.
 */
function mcpScreenshots(images: CapturedImages): GodotToolSurface['screenshots'] {
  return (exec) => {
    const keep = (prefix: string, data: Buffer, mediaType: 'image/png' | 'image/jpeg'): string => {
      const id = `${prefix}-${randomUUID()}`
      let captured = images.get(exec)
      if (captured === undefined) {
        captured = new Map()
        images.set(exec, captured)
      }
      captured.set(id, { data, mediaType })
      return id
    }
    return Promise.resolve({
      async capture(run, maxWidth, signal, region, save) {
        const view = run.view()
        let shot
        if (region === undefined) {
          shot = await run.screenshot(agentScreenshotWidth(maxWidth, view.width, view.height), signal)
        } else {
          const limit = Math.min(maxWidth, agentWidthLimit(region.width, region.height))
          shot = await run.screenshot(limit, signal, undefined, { ...region, minWidth: Math.min(region.minWidth, limit) })
        }
        await save?.(shot.image)
        const id = keep('godot-screenshot', shot.image, 'image/png')
        return {
          width: shot.meta.width,
          height: shot.meta.height,
          windowWidth: shot.meta.windowWidth,
          windowHeight: shot.meta.windowHeight,
          ...regionFields(shot.meta),
          frame: shot.meta.frame,
          paused: shot.meta.paused,
          image: { attachmentId: id, mediaType: 'image/png', bytes: shot.image.byteLength, width: shot.meta.width, height: shot.meta.height },
        }
      },
      store(made) {
        const id = keep('godot-image', made.data, made.mediaType)
        const { mediaType, width, height } = made
        return Promise.resolve({ attachmentId: id, mediaType, bytes: made.data.byteLength, width, height })
      },
      fit(width, height) {
        const limit = agentWidthLimit(width, height)
        return width <= limit ? { width, height } : { width: limit, height: Math.max(1, Math.round(height * limit / width)) }
      },
    })
  }
}

/**
 * The provider's readiness from the runtime view.
 * @param view - the runtime view.
 * @returns the readiness.
 */
function statusOf(view: GodotRuntimeView): GameMcpProviderStatus {
  switch (view.state) {
    case 'ready':
      return { state: 'ready' }
    case 'installing':
      return { state: 'starting', message: 'WASD Engine is installing the Godot runtime.' }
    case 'missing':
    case 'failed':
    case 'unsupported':
      return { state: 'unavailable', ...view.message === undefined ? {} : { message: view.message } }
  }
}

/**
 * The key of an agent's most recent project in one of its Sessions: the agent, and the Session name when the call gives
 * one.
 * @param client - the agent's id.
 * @param session - the Session name as the call gave it.
 * @returns the key.
 */
function projectKey(client: string, session: string | undefined): string {
  return session === undefined ? `${client}\n` : `${client}\n${session.trim().toLowerCase()}`
}

/**
 * Offer one Godot tool definition to connected agents.
 * @param definition - the tool, built for connected agents.
 * @param images - the screenshots of each call.
 * @param projects - each agent's most recent project folder under its id, and in each of its Sessions under
 *   {@link projectKey}.
 * @returns the server tool.
 */
function mcpTool(definition: ToolDefinition, images: CapturedImages, projects: Map<string, string>): GameMcpTool {
  // `defineTool` writes an object schema whose properties and required names describe the arguments.
  const { properties, required } = definition.parameters
  const { project: own, ...others } = isObject(properties) ? properties : {}
  const namesProject = own !== undefined
  const namesModel = MODEL_TOOLS.has(definition.name)
  const requiredNames = isStringList(required) ? required.filter(name => name !== 'project') : []
  return {
    name: definition.name,
    definition,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { project: PROJECT_PARAMETER, session: SESSION_PARAMETER, ...namesModel ? { model: MODEL_PARAMETER } : {}, ...others },
      ...requiredNames.length === 0 ? {} : { required: requiredNames },
    },
    // Clients may run read-only tools without asking. godot_screenshot and godot_view create and replace files with path
    // and save, and godot_check may import the project first, which writes import data into it.
    readOnly: ['godot_logs', 'godot_scene_tree', 'godot_performance'].includes(definition.name),
    async prepare(args, call) {
      const { project, session, ...own } = args
      // Only the tool that offers model takes it out of the arguments; another tool's model would be its own.
      const { model, ...unnamed } = own
      const rest = namesModel ? unnamed : own
      if (project !== undefined && typeof project !== 'string') throw argumentError('project must be a string.')
      if (session !== undefined && typeof session !== 'string') throw argumentError('session must be a string.')
      if (namesModel && model !== undefined && typeof model !== 'string') throw argumentError('model must be a string.')
      // A Session's first call without project uses the agent's most recent project in any of its Sessions.
      const key = projectKey(call.client.id, session)
      const requested = project ?? projects.get(key) ?? projects.get(call.client.id)
      if (requested === undefined) throw argumentError('Pass project: the absolute path of the folder that holds project.godot.')
      // Two slashes of either kind start a path on another computer, such as `\\host\share`; opening one on Windows
      // connects to that computer with the user's credentials.
      if (/^[\\/]{2}/u.test(requested)) throw argumentError(`${requested} is a network path; pass a folder on this computer.`)
      if (!isAbsolute(requested)) throw argumentError(`project must be an absolute path, got ${JSON.stringify(requested)}.`)
      const folder = basename(requested) === 'project.godot' ? dirname(requested) : requested
      const found = await resolveGodotProject(folder, undefined, call.signal)
      const agent = await call.session(found.dir, session)
      projects.set(key, found.dir)
      projects.set(call.client.id, found.dir)
      // The window shows the Session, whose Game tab opens for a run an agent starts or tests.
      if (namesModel) call.reveal(agent.id)
      return {
        args: namesProject ? { ...rest, project: found.dir } : rest,
        agent,
        ...namesModel && typeof model === 'string' ? { model } : {},
      }
    },
    content(value, args, exec) {
      const captured = images.get(exec)
      return definition.output.render(args, value).flatMap((block): GameMcpContent[] => {
        if (block.type === 'text') return [{ type: 'text', text: block.text }]
        if (block.type !== 'image') return []
        const image = captured?.get(block.attachment.attachmentId)
        return image === undefined ? [] : [{ type: 'image', data: image.data.toString('base64'), mimeType: image.mediaType }]
      })
    },
  }
}

/** What an agent that named no AI model when it created the project reads about naming it. */
const MODEL_HINT = 'The game\'s page credits the AI model that makes the game: pass model, the full name of the AI model you are, '
  + 'such as Claude Opus 5.5, to godot_run or godot_play when you first run the game.'

/**
 * How an agent starts a Godot game in the folder of a new project: with a `project.godot`, without which no add-on
 * installs into the folder.
 * @param release - the Godot release that the tools run; undefined leaves out the setting that names it.
 * @returns the instruction, which continues a sentence.
 */
function newProject(release: string | undefined): string {
  return 'write its project.godot before you install add-ons into it: '
    + (release === undefined ? '' : `config/features starting with "${release}", `)
    // Web builds draw with the Compatibility renderer whatever renderer the project sets; by default it draws at most 32 omni
    // and 32 spot lights in a frame and past that can draw whole views black.
    + 'renderer/rendering_method="forward_plus" for desktop 3D ("gl_compatibility" for a Web-first game) '
    + 'and limits/opengl/max_renderable_lights=128 under [rendering], '
    + '3d/physics_engine="Jolt Physics" under [physics], '
    + 'window/size/viewport_width=1280, window/size/viewport_height=720, window/stretch/mode="canvas_items" ("viewport" for pixel art), '
    + 'and window/stretch/aspect="expand" under [display], and the input actions the plan names, so that helpers need not edit it.'
}

/**
 * The Godot provider of WASD Engine's MCP server.
 * @param host - plugin operations the tools call.
 * @param runtime - resolves the runtime view.
 * @param release - the Godot release that the tools run, which the instructions and the settings of a new project name;
 *   omission names none.
 * @returns the provider.
 */
export function godotMcpProvider(
  host: GodotToolHost, runtime: (signal: AbortSignal) => Promise<GodotRuntimeView>, release?: string,
): GameMcpProvider {
  const images: CapturedImages = new WeakMap()
  const projects = new Map<string, string>()
  const screenshots = mcpScreenshots(images)
  // Connected agents always receive images, so a call's pictures are stored as its screenshots are.
  const tools = godotToolDefinitions(host, { screenshots, pictures: screenshots, wording: MCP_WORDING })
    .map(definition => mcpTool(definition, images, projects))
  return {
    id: 'godot',
    title: 'Godot',
    description: `Run, see, play, and measure the ${release === undefined ? 'Godot' : `Godot ${release}`} game in WASD Engine's window, `
      + 'where the user plays it too.',
    engine: {
      setup: 'write project.godot, install the add-ons that fit (game_addons action search)',
      newProject: newProject(release),
      modelHint: MODEL_HINT,
      runTool: 'godot_run',
      playTool: 'godot_play',
    },
    instructions: release === undefined
      ? MCP_INSTRUCTIONS
      : `${MCP_INSTRUCTIONS}\nThe godot_* tools run Godot ${release}: write code for it, and in a new project.godot, start config/features `
        + `with "${release}" and set 3d/physics_engine="Jolt Physics" under [physics].`,
    tools: () => tools,
    status: async signal => statusOf(await runtime(signal)),
  }
}
