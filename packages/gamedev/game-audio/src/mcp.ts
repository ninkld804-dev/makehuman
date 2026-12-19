/**
 * The audio tools for agents connected through WASD Engine's MCP server: the Session's own tool definitions, run in
 * the connected agent's Session of the game project it names as `project`, with sound paths from that folder and the
 * picture sent as image bytes.
 * @module @deepseek-ai/dsh-game-audio/src/mcp
 */
import { callFolder, type CallFolders, projectMcpTool } from '@deepseek-ai/dsh-game-mcp/kit'
import type { GameMcpProvider } from '@deepseek-ai/dsh-game-mcp'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { audioToolDefinitions, type AudioToolHost, type AudioToolSurface } from './tools.ts'

/** How connected agents use the audio tools. */
export const MCP_INSTRUCTIONS = 'The audio tools list a game project\'s sounds and measure them, since you cannot listen. '
  + 'Pass the game project\'s folder as project, an absolute path, and sound paths relative to it. '
  + 'audio_search lists the sounds with their kind, format, and length and how many each folder holds. '
  + 'audio_review with paths measures many sounds or whole folders in one call and returns one table: kind, length, loudness, peak, silence at each end, and hits. '
  + 'With path it measures one sound in depth: clipping, spectrum, whether it loops without a click, its stereo channels, and how Godot imports it. picture adds the waveforms. '
  + 'Sound effects from elevenlabs_sound_effect arrive measured, so review music, sounds from elsewhere, and a sound whose row leaves a question. '
  + 'With paths, .wav files need no window; the open WASD Engine window decodes the rest. Set show to open one sound in the user\'s Audio panel when you want them to listen to it.'

/** What the provider's status says while no WASD Engine window is connected. */
export const NO_WINDOW_STATUS = 'No WASD Engine window is open, so audio_review measures only .wav files, with paths, until the user opens one; audio_search works without it.'

/** The PNG picture of each call, waiting for the call's result. */
type CapturedPictures = WeakMap<ToolRunContext, Buffer>

/**
 * The picture surface of connected agents: each call's picture waits for its result, which sends it after its text.
 * @param pictures - the picture of each call.
 * @returns the surface.
 */
function mcpPictures(pictures: CapturedPictures): AudioToolSurface {
  return {
    seesImages: () => Promise.resolve(true),
    keep(exec, png) {
      pictures.set(exec, png)
      return Promise.resolve([])
    },
  }
}

/**
 * The audio provider of WASD Engine's MCP server.
 * @param host - plugin operations the tools call.
 * @returns the provider, whose tools are `audio_search` and `audio_review`.
 */
export function audioMcpProvider(host: AudioToolHost): GameMcpProvider {
  const pictures: CapturedPictures = new WeakMap()
  const folders: CallFolders = new WeakMap()
  const named: AudioToolHost = {
    ...host,
    project: async exec => callFolder(await host.project(exec), folders, exec),
  }
  const tools = audioToolDefinitions(named, mcpPictures(pictures)).map(definition => projectMcpTool(definition, folders, (exec) => {
    const png = pictures.get(exec)
    return png === undefined ? [] : [{ data: png.toString('base64'), mediaType: 'image/png' }]
  }))
  return {
    id: 'audio',
    title: 'Audio',
    description: 'List and measure a game\'s sound effects, dialogue, and music.',
    instructions: MCP_INSTRUCTIONS,
    tools: () => tools,
    // The tools run either way; audio_review needs a window for every sound but a .wav file in a table.
    status: () => Promise.resolve(host.windowConnected() ? { state: 'ready' } : { state: 'ready', message: NO_WINDOW_STATUS }),
  }
}
