/**
 * Model-visible text of the audio tools: the declarations that a Session's model and connected agents see, the guide
 * and the status of the MCP provider, and the sizes that the package README gives for them.
 */
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { Config } from '../src/index.ts'
import { audioMcpProvider, MCP_INSTRUCTIONS, NO_WINDOW_STATUS } from '../src/mcp.ts'
import { audioToolDefinitions, type AudioToolHost, type AudioToolSurface } from '../src/tools.ts'

/** The host of the default Config, as the plugin builds it; the declarations make no call. */
const config = Config({})
const host: AudioToolHost = {
  scanLimits: { maxFolders: config.maxFolders, maxSounds: config.maxSounds },
  maxReviewSeconds: config.maxReviewSeconds,
  maxPreviewBytes: config.maxPreviewBytes,
  maxReviewSounds: config.maxReviewSounds,
  project: () => Promise.reject(new Error('The declarations make no call.')),
  probe: () => Promise.reject(new Error('The declarations make no call.')),
  windowConnected: () => true,
  measure: () => Promise.reject(new Error('The declarations make no call.')),
  revealTarget: agent => agent,
  reveal: () => {},
}
const surface: AudioToolSurface = { seesImages: () => Promise.resolve(true), keep: () => Promise.resolve([]) }

/** The declarations a Session's model sees. */
const session = audioToolDefinitions(host, surface).map(tool => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters,
}))

/** The declarations connected agents see, with `project`. */
const connected = audioMcpProvider(host).tools().map(tool => ({
  name: tool.name,
  description: tool.description ?? tool.definition.description,
  inputSchema: tool.inputSchema ?? tool.definition.parameters,
}))

/**
 * A count as the README rounds it: to two significant digits, with thousands separated by commas.
 * @param count - the count.
 * @returns the text, such as `3,300`.
 */
function about(count: number): string {
  return Number(count.toPrecision(2)).toLocaleString('en-US')
}

it('pins the guide and the status without a window word for word', () => {
  expect(MCP_INSTRUCTIONS).toBe('The audio tools list a game project\'s sounds and measure them, since you cannot listen. '
    + 'Pass the game project\'s folder as project, an absolute path, and sound paths relative to it. '
    + 'audio_search lists the sounds with their kind, format, and length and how many each folder holds. '
    + 'audio_review with paths measures many sounds or whole folders in one call and returns one table: kind, length, loudness, peak, silence at each end, and hits. '
    + 'With path it measures one sound in depth: clipping, spectrum, whether it loops without a click, its stereo channels, and how Godot imports it. picture adds the waveforms. '
    + 'Sound effects from elevenlabs_sound_effect arrive measured, so review music, sounds from elsewhere, and a sound whose row leaves a question. '
    + 'With paths, .wav files need no window; the open WASD Engine window decodes the rest. Set show to open one sound in the user\'s Audio panel when you want them to listen to it.')
  expect(NO_WINDOW_STATUS).toBe('No WASD Engine window is open, so audio_review measures only .wav files, with paths, until the user opens one; audio_search works without it.')
})

it('pins the declarations of the two tools for a Session and for connected agents', () => {
  expect(session.map(tool => tool.name)).toEqual(['audio_search', 'audio_review'])
  expect(connected.map(tool => tool.name)).toEqual(['audio_search', 'audio_review'])
  expect(session).toMatchSnapshot('session declarations')
  expect(connected).toMatchSnapshot('connected declarations')
})

it('measures the declarations and the guide as the README gives them', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const length = session.reduce((sum, declaration) => sum + JSON.stringify(declaration).length, 0)
  expect(readme).toContain(`The two declarations come to about ${about(length)} characters of JSON;`)
  expect(readme).toContain(`and its guide, about ${about(MCP_INSTRUCTIONS.length)}, comes in the result of \`search_game_tools\``)
})
