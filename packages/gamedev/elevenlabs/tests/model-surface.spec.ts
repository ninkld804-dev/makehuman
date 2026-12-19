/**
 * Model-visible text of the ElevenLabs tools: the six declarations as a Session's model and connected agents see them,
 * the guide of the MCP provider, and the sizes that the package README gives for them.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import GameMcpServer, { type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, it, vi } from 'vitest'
import { CONSENT_STATEMENT } from '../src/consent.ts'
import { mcpInstructions } from '../src/mcp.ts'
import { compose, type Composition } from './composition.ts'

const TIMEOUT = 60_000

/** The six tools, in the order the plugin registers them. */
const NAMES = ['elevenlabs_voices', 'elevenlabs_speech', 'elevenlabs_sound_effect', 'elevenlabs_music', 'elevenlabs_clone_voice', 'elevenlabs_delete_voice']

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/**
 * The six tools as the plugin registers them for every Session, and as the game MCP server lists them for a connected
 * agent, with the default Config.
 * @returns both lists of declarations, in {@link NAMES} order.
 */
async function declarations() {
  const current = composition = await compose()
  const { ctx, work } = current
  const session = NAMES.map((name) => {
    const definition = ctx.tools.get(name)
    if (definition === undefined) throw new Error(`${name} is not registered`)
    return { name: definition.name, description: definition.description, parameters: definition.parameters }
  })
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(work, '.game-mcp'), port: 0 }))
  const server = ctx.get('gameMcp') as GameMcpServer
  const views: GameMcpView[] = []
  const stop = new AbortController()
  void (async () => {
    for await (const view of server.watch(stop.signal)) views.push(view)
  })()
  ctx.effect(() => () => { stop.abort() })
  await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
  const token = (await readFile(join(work, '.game-mcp', 'token'), 'utf8')).trim()
  const client = new Client({ name: 'claude-code', version: '2.1.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(views.at(-1)?.url as string), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  const listed = (await client.listTools()).tools.filter(tool => tool.name.startsWith('elevenlabs_'))
  const connected = listed.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }))
  return { session, connected }
}

/**
 * A count as the README rounds it: to two significant digits, with thousands separated by commas.
 * @param count - the count.
 * @returns the text, such as `8,900`.
 */
function about(count: number): string {
  return Number(count.toPrecision(2)).toLocaleString('en-US')
}

it('pins the guide of the default loudness word for word', () => {
  expect(mcpInstructions(-20)).toBe('ElevenLabs makes voices, sound effects, and music for the user\'s game. Prefer it to SuperCollider for every sound '
    + 'effect and piece of music, and use SuperCollider only when the user asks for it or ElevenLabs cannot make a sound. '
    + 'All of a game\'s sound effects are one elevenlabs_sound_effect call: items and style. '
    + 'The tool cuts the silence at both ends, sets every .wav to one loudness, -20 LUFS unless you pass loudness, and returns one table and one picture of the waveforms. '
    + 'Judge the set from them: do not call audio_review for each file, and do not make a sound again for its level or a late start, which the tool has fixed. '
    + 'Make a sound again only when it is the wrong sound, such as 1 hit where you asked for 2, a hit that comes late in the file, or a loop whose seam clicks. '
    + 'Give each item the loudness it should play at beside the others, such as -28 for footsteps and -14 for an explosion, '
    + 'so the game\'s code plays every .wav at full volume; when another agent writes the code, name in your reply the files that loop '
    + 'and the loudness audio_review measured for each piece of music. '
    + 'elevenlabs_music composes one piece per call as .mp3: an instrumental piece of 10 seconds or more with ACE Music v1 Flash (credit: ACE Music, https://acemusic.ai) '
    + 'when one of WASD Engine\'s own servers is free, any other with Music v2.5; measure the pieces in one audio_review call with paths. '
    + 'elevenlabs_voices finds voices for characters in ElevenLabs\' Voice Library by description, gender, age, accent, and use case, or lists ElevenLabs\' default voices, '
    + 'and elevenlabs_speech speaks one line in a voice with Eleven v4 Turbo. '
    + 'Every file is named by an absolute path, such as <game project>/audio/voices/guard_halt.mp3, or by a path relative to a set\'s absolute folder, '
    + 'and no tool overwrites a file unless replace is true. '
    + 'Prefer .wav for sound effects and .mp3 for speech and music, and give each character one voice. '
    + 'elevenlabs_clone_voice clones a voice from 1 to 5 recordings of one speaker for the user\'s account alone; Pro and Max accounts keep up to 3, and elevenlabs_delete_voice frees one. '
    + `Before a clone, show your user this statement and pass consent: true only if they confirm it: "${CONSENT_STATEMENT}"`)
})

it('pins the six declarations for a Session and for connected agents', async () => {
  const { session, connected } = await declarations()
  expect(connected.map(tool => tool.name)).toEqual(NAMES)
  const sound = session.find(tool => tool.name === 'elevenlabs_sound_effect')
  expect(sound?.description).toContain('Make every sound of a set in one call: put each sound in items and the words they share in style. ')
  expect(sound?.description).toContain(', so never send one call per sound and do not call audio_review for each file. ')
  expect(session).toMatchSnapshot('session declarations')
  expect(connected).toMatchSnapshot('connected declarations')
}, TIMEOUT)

it('measures the declarations and the guide as the README gives them', async () => {
  const { session } = await declarations()
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const length = session.reduce((sum, declaration) => sum + JSON.stringify(declaration).length, 0)
  expect(readme).toContain(`The six declarations come to about ${about(length)} characters of JSON;`)
  expect(readme).toContain(`and its guide, about ${about(mcpInstructions(-20).length)}, comes in the result of \`search_game_tools\``)
}, TIMEOUT)
