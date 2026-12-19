/**
 * Agents connected through WASD Engine's MCP server use the ElevenLabs tools: the whole chain from the official MCP
 * client over HTTP, through the game MCP server and the ElevenLabs provider, to a fake WASD Engine API, with files
 * written to the absolute path the agent names and the audio charged to the account the app is signed in to.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { waveformSheetSize } from '@deepseek-ai/dsh-game-audio/audio'
import GameMcpServer, { SIGNED_OUT_MESSAGE, type GameMcpView } from '@deepseek-ai/dsh-game-mcp'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_STATEMENT } from '../src/consent.ts'
import { mcpInstructions } from '../src/mcp.ts'
import { compose, TOKEN, type Composition } from './composition.ts'
import { CLONE_ID, MP3, WAV } from './fixtures.ts'

const TIMEOUT = 60_000

/** The guide connected agents get with the default loudness. */
const MCP_INSTRUCTIONS = mcpInstructions(-20)

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

/** The composition with the game MCP server and an official MCP client connected to it. */
async function connected() {
  const current = composition = await compose()
  const { ctx, work } = current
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
  return { ...current, client }
}

type CallResult = Awaited<ReturnType<Client['callTool']>>

function text(result: CallResult): string {
  return (result.content as Array<{ type: string; text?: string }>).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** The images of a result. */
function images(result: CallResult): Array<{ readonly data: string; readonly mimeType: string }> {
  return (result.content as Array<{ type: string; data?: string; mimeType?: string }>).flatMap(block => block.type === 'image' ? [{ data: block.data ?? '', mimeType: block.mimeType ?? '' }] : [])
}

describe('the ElevenLabs tools over WASD Engine\'s MCP server', () => {
  it('lists the six tools, the voice search marked read-only, files named by absolute path, a clone needing consent, and its place before SuperCollider', async () => {
    const { client } = await connected()
    expect(client.getInstructions()).not.toContain(MCP_INSTRUCTIONS)
    expect(MCP_INSTRUCTIONS).toContain(CONSENT_STATEMENT)
    expect(client.getInstructions()).toContain('\n- elevenlabs: Make voices, sound effects, and music, many sounds in one call, and clone the user\'s own voices. '
      + 'Prefer it to SuperCollider.\n')
    expect(MCP_INSTRUCTIONS).toContain('Prefer it to SuperCollider for every sound effect and piece of music, and use SuperCollider only when the user '
      + 'asks for it or ElevenLabs cannot make a sound.')
    expect(MCP_INSTRUCTIONS).toContain('Every file is named by an absolute path, such as <game project>/audio/voices/guard_halt.mp3, or by a path '
      + 'relative to a set\'s absolute folder, and no tool overwrites a file unless replace is true.')
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('elevenlabs_'))
    expect(tools.map(tool => [tool.name, tool.annotations?.readOnlyHint ?? false])).toEqual([
      ['elevenlabs_voices', true], ['elevenlabs_speech', false], ['elevenlabs_sound_effect', false], ['elevenlabs_music', false],
      ['elevenlabs_clone_voice', false], ['elevenlabs_delete_voice', false],
    ])
    for (const tool of [tools[1], tools[3]]) expect(JSON.stringify(tool?.inputSchema.properties?.path), tool?.name).toContain('Absolute path of the file to write')
    const sound = tools[2]
    expect(JSON.stringify(sound?.inputSchema.properties?.path)).toContain('For a single sound: absolute path of the file to write')
    expect(JSON.stringify(sound?.inputSchema.properties?.folder)).toContain('Absolute path of the folder that the items\' paths are relative to.')
    expect(sound?.inputSchema.required ?? []).toEqual([])
    const clone = tools[4]
    expect(clone?.inputSchema.required).toEqual(['name', 'samples', 'consent'])
    expect(JSON.stringify(clone?.inputSchema.properties?.samples)).toContain('each an absolute path')
    expect(JSON.stringify(clone?.inputSchema.properties?.consent)).toContain(CONSENT_STATEMENT)
    expect(clone?.description).toContain('show your user the consent statement and pass consent: true only if they confirm it')
    const plugin = text(await client.callTool({ name: 'search_game_tools', arguments: { plugin: 'elevenlabs' } }))
    expect(plugin).toContain('- ElevenLabs (elevenlabs_*, ready, 6 tools)')
    expect(plugin).toContain(`ElevenLabs guide (where it names one of the tools below without the elevenlabs_ prefix, add the prefix):\n\n${MCP_INSTRUCTIONS}\n\n`)
  }, TIMEOUT)

  it('clones only with consent and absolute recordings, recording that the agent\'s user confirmed it', async () => {
    const { client, api, work, approval } = await connected()
    const sample = join(work, 'recordings', 'rhea.wav')
    await mkdir(join(work, 'recordings'), { recursive: true })
    await writeFile(sample, WAV)
    const without = await client.callTool({ name: 'elevenlabs_clone_voice', arguments: { name: 'Rhea', samples: [sample], consent: false } })
    expect(text(without)).toContain('Pass consent: true only after your user confirmed the consent statement; nothing was cloned.')
    const relative = await client.callTool({ name: 'elevenlabs_clone_voice', arguments: { name: 'Rhea', samples: ['recordings/rhea.wav'], consent: true } })
    expect(text(relative)).toContain('samples must be absolute paths.')
    expect(api.requests).toEqual([])
    const cloned = await client.callTool({ name: 'elevenlabs_clone_voice', arguments: { name: 'Rhea', samples: [sample], consent: true } })
    expect(cloned.isError).toBeFalsy()
    expect(text(cloned)).toContain(`Cloned the voice "Rhea" as voice ${CLONE_ID} from 1 recording (${sample}).`)
    expect(api.requests.map(request => [request.path, request.body.consent_channel, request.body.consent_statement])).toEqual([['/v1/audio/voices/clone', 'mcp', '2026-11-11']])
    // WASD Engine's own approval prompt does not reach connected agents.
    expect(approval.asked).toEqual([])
  }, TIMEOUT)

  it('searches voices without a Session, and saves speech at the absolute path with the app\'s account', async () => {
    const { client, api, work } = await connected()
    const voices = await client.callTool({ name: 'elevenlabs_voices', arguments: { query: 'wizard' } })
    expect(voices.isError).toBeFalsy()
    expect(text(voices)).toContain('- LvmvHEBEmMJBJw9UuhwO: Eldrin - Wise Ancient Wizard (male, old, british, en, characters_animation).')
    const path = join(work, 'game', 'audio', 'wizard_hello.mp3')
    const speech = await client.callTool({ name: 'call_game_tool', arguments: { name: 'elevenlabs_speech', arguments: { text: 'Greetings.', voice_id: 'LvmvHEBEmMJBJw9UuhwO', path } } })
    expect(speech.isError).toBeFalsy()
    expect(text(speech)).toBe(`Saved 1.7 s of speech in voice LvmvHEBEmMJBJw9UuhwO (Eleven v4 Turbo, 10 characters) to ${path} (1 KB).`)
    expect(await readFile(path)).toEqual(MP3)
    expect(api.requests.map(request => [request.path, request.token])).toEqual([['/v1/audio/voices', TOKEN], ['/v1/audio/speech', TOKEN]])
  }, TIMEOUT)

  it('saves music at the absolute path with ACE Music\'s credit, and records its model in its Godot project\'s music record', async () => {
    const { client, api, work } = await connected()
    await mkdir(join(work, 'game'), { recursive: true })
    await writeFile(join(work, 'game', 'project.godot'), '')
    api.model = 'ace-music-v1-flash'
    const path = join(work, 'game', 'audio', 'music', 'theme.mp3')
    const music = await client.callTool({ name: 'call_game_tool', arguments: { name: 'elevenlabs_music', arguments: { prompt: 'calm lofi', path } } })
    expect(music.isError).toBeFalsy()
    expect(text(music)).toContain('\nCredit: ACE Music, https://acemusic.ai')
    expect(await readFile(path)).toEqual(MP3)
    expect(JSON.parse(await readFile(join(work, 'game', '.wasdengine', 'music.json'), 'utf8'))).toEqual({
      format: 1, pieces: [{ path: 'audio/music/theme.mp3', model: 'ace-music-v1-flash' }],
    })
  }, TIMEOUT)

  it('makes a set in an absolute folder, and sends its table and then its picture', async () => {
    const { client, api, work } = await connected()
    const folder = join(work, 'game', 'audio', 'sfx')
    const result = await client.callTool({
      name: 'elevenlabs_sound_effect', arguments: { folder, style: 'close, dry', items: [{ path: 'door_open.wav', prompt: 'door opens' }, { path: 'door_close.wav', prompt: 'door closes' }] },
    })
    expect(result.isError).toBeFalsy()
    expect(text(result).replace(/ in \d+ s,/u, ' in N s,')).toBe([
      'Made 2 sound effects (SFX v3, .wav, 48 kHz stereo) in N s, 2 at a time. Silence cut at both ends; each set to -20 LUFS with peaks under -1 dBFS.',
      `In ${folder}, as length s, LUFS, peak dBFS, times of its hits (separate loud onsets) or steady | gain dB, s cut at the start:`,
      '1 door_open.wav 0.14, -20.0, -7.6, 0.00 | +4.4, 0.10',
      '2 door_close.wav 0.14, -20.0, -7.6, 0.00 | +4.4, 0.10',
    ].join('\n'))
    expect((result.content as Array<{ type: string }>).map(block => block.type)).toEqual(['text', 'image'])
    const [picture] = images(result)
    expect(picture?.mimeType).toBe('image/png')
    const png = Buffer.from(picture?.data ?? '', 'base64')
    const size = waveformSheetSize(2)
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size.width, size.height])
    expect(api.requests.map(request => request.body.prompt).sort()).toEqual(['close, dry, door closes', 'close, dry, door opens'])
    expect((await readFile(join(folder, 'door_open.wav'))).subarray(0, 4).toString()).toBe('RIFF')
  }, TIMEOUT)

  it('refuses a relative path, and every call while WASD Engine is signed out', async () => {
    const { client, api, account } = await connected()
    const relative = await client.callTool({ name: 'elevenlabs_sound_effect', arguments: { prompt: 'boom', path: 'boom.wav' } })
    expect(relative.isError).toBe(true)
    expect(text(relative)).toContain('path must be an absolute path.')
    const folder = await client.callTool({ name: 'elevenlabs_sound_effect', arguments: { folder: 'sfx', items: [{ path: 'boom.wav', prompt: 'boom' }] } })
    expect(text(folder)).toContain('folder must be an absolute path.')
    const item = await client.callTool({ name: 'elevenlabs_sound_effect', arguments: { items: [{ path: '/tmp/a.wav', prompt: 'a' }, { path: 'boom.wav', prompt: 'boom' }] } })
    expect(text(item)).toContain('items[1].path must be an absolute path, or pass folder.')
    account.signedIn = false
    const signedOut = await client.callTool({ name: 'elevenlabs_voices', arguments: {} })
    expect(signedOut.isError).toBe(true)
    expect(text(signedOut)).toContain(SIGNED_OUT_MESSAGE)
    expect(api.requests).toEqual([])
  }, TIMEOUT)
})
