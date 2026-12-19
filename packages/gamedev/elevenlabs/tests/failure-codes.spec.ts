/**
 * The codes of the ElevenLabs tools' failures, which usage reports count: a Session's tool result records the code of
 * each refusal and failed request, and a connected agent's refused arguments carry the same code.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { JsonObject } from '@deepseek-ai/dsh-game-mcp'
import { createLimiter } from '@deepseek-ai/dsh-game-mcp/kit'
import { afterEach, describe, expect, it } from 'vitest'
import { AudioApi, AudioRequestError } from '../src/api.ts'
import { elevenLabsMcpProvider } from '../src/mcp.ts'
import { MusicRecords } from '../src/music-record.ts'
import { callTool, compose, text, type Composition } from './composition.ts'

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

async function composed(config: Parameters<typeof compose>[0] = {}): Promise<Composition> {
  composition = await compose(config)
  return composition
}

/** What a tool result records of a call refused before any request. */
const ARGUMENT = { name: 'ElevenLabsError', code: 'ELEVENLABS_ARGUMENT' }

const SPEECH = { text: 'Hi.', voice_id: 'JBFqnCBsd6RMkjVDRZzb', path: 'line.mp3' }

/** Two sound effects whose paths are relative to the working directory. */
const PAIR = [{ path: 'a.wav', prompt: 'a' }, { path: 'b.wav', prompt: 'b' }]

describe('a refusal before any request', () => {
  it('records ELEVENLABS_ARGUMENT for an argument, or a file the call names, that the tools refuse', async () => {
    const current = await composed()
    await writeFile(join(current.work, 'taken.mp3'), 'mine')
    const calls: Array<[string, Record<string, unknown>]> = [
      ['elevenlabs_voices', { limit: 31 }],
      ['elevenlabs_voices', { language: 'English' }],
      ['elevenlabs_speech', { ...SPEECH, path: 'line.ogg' }],
      ['elevenlabs_speech', { ...SPEECH, voice_id: '../user' }],
      ['elevenlabs_speech', { ...SPEECH, speed: 1.5 }],
      ['elevenlabs_speech', { ...SPEECH, path: 'taken.mp3' }],
      ['elevenlabs_speech', { ...SPEECH, path: '//server/share/line.mp3' }],
      ['elevenlabs_music', { prompt: ' ', path: 'song.mp3' }],
      ['elevenlabs_sound_effect', { prompt: 'rain', path: '//server/share/rain.wav' }],
      ['elevenlabs_clone_voice', { name: ' ', samples: ['rhea.wav'] }],
      ['elevenlabs_clone_voice', { name: 'Rhea', samples: ['missing.wav'] }],
      ['elevenlabs_delete_voice', { voice_id: '../voice' }],
    ]
    for (const [tool, args] of calls) {
      const result = await callTool(current, tool, args)
      expect(result.error?.info, `${tool} ${JSON.stringify(args)}`).toEqual(ARGUMENT)
    }
    expect(text(await callTool(current, 'elevenlabs_speech', { ...SPEECH, path: 'taken.mp3' })))
      .toContain('taken.mp3 already exists. Pass replace: true to overwrite it, or choose another path.')
    expect(current.api.requests).toEqual([])
  })

  it('gives a connected agent\'s refused arguments the same code', async () => {
    const provider = elevenLabsMcpProvider({
      api: new AudioApi({ apiOrigin: 'https://api.example', access: () => Promise.resolve(undefined), fetch: () => Promise.reject(new Error('no request')) }),
      searchTimeoutMs: 1000, generationTimeoutMs: 1000, musicTimeoutMs: 1000, batchTimeoutMs: 100_000, maxItems: 3, maxConcurrent: 1,
      limiter: createLimiter(1), busyRetries: 0, busyWaitMs: 0, defaultLoudness: -20, file: requested => Promise.resolve(requested),
      music: new MusicRecords(() => {}),
    })
    const tools = new Map(provider.tools().map(tool => [tool.name, tool]))
    const refusals: Array<[string, JsonObject, string]> = [
      ['elevenlabs_speech', { ...SPEECH }, 'path must be an absolute path.'],
      ['elevenlabs_sound_effect', { items: PAIR }, 'items[0].path must be an absolute path, or pass folder.'],
      ['elevenlabs_clone_voice', { name: 'Rhea', samples: ['/rhea.wav'] }, 'Pass consent: true only after your user confirmed the consent statement; nothing was cloned.'],
      ['elevenlabs_clone_voice', { name: 'Rhea', samples: ['rhea.wav'], consent: true }, 'samples must be absolute paths.'],
    ]
    for (const [name, args, message] of refusals) {
      await expect(tools.get(name)?.prepare?.(args, {} as never), name).rejects.toMatchObject({ code: 'ELEVENLABS_ARGUMENT', message })
    }
  })
})

describe('a failed request', () => {
  it('records the code of each answer the API refuses a request with, and of a signed-out app', async () => {
    const current = await composed()
    const cases: Array<[number, string]> = [
      [400, 'ELEVENLABS_REQUEST'], [401, 'ELEVENLABS_ACCOUNT'], [402, 'ELEVENLABS_USAGE_LIMIT'], [403, 'ELEVENLABS_ACCOUNT'], [404, 'ELEVENLABS_REQUEST'],
      [409, 'ELEVENLABS_REQUEST'], [422, 'ELEVENLABS_DECLINED'], [429, 'ELEVENLABS_BUSY'], [500, 'ELEVENLABS_UNAVAILABLE'], [503, 'ELEVENLABS_UNAVAILABLE'],
    ]
    for (const [status, code] of cases) {
      current.api.failures.set('/v1/audio/speech', { status, message: 'Refused.' })
      const result = await callTool(current, 'elevenlabs_speech', SPEECH)
      expect(result.error?.info, String(status)).toEqual({ name: 'AudioRequestError', code })
    }
    current.account.signedIn = false
    expect((await callTool(current, 'elevenlabs_voices', {})).error?.info).toEqual({ name: 'AudioRequestError', code: 'ELEVENLABS_ACCOUNT' })
  })

  it('gives a request that met no answer, a server on the way, or its time limit the code of what it met', () => {
    const codes = [
      new AudioRequestError('unsent', undefined, { kind: 'unsent' }),
      new AudioRequestError('unanswered'),
      new AudioRequestError('empty', 200, { kind: 'unanswered' }),
      new AudioRequestError('lost', 200, { kind: 'lost' }),
      new AudioRequestError('proxy', 502, { kind: 'unanswered' }),
      new AudioRequestError('proxy', 504, { kind: 'unanswered' }),
      new AudioRequestError('late', undefined, { kind: 'timeout' }),
      new AudioRequestError('signed out', undefined, { kind: 'signed-out' }),
    ].map(error => error.code)
    expect(codes).toEqual([
      'ELEVENLABS_REQUEST', 'ELEVENLABS_REQUEST', 'ELEVENLABS_REQUEST', 'ELEVENLABS_REQUEST', 'ELEVENLABS_UNAVAILABLE', 'ELEVENLABS_UNAVAILABLE',
      'ELEVENLABS_GENERATION_TIMEOUT', 'ELEVENLABS_ACCOUNT',
    ])
  })
})

describe('a sound effect call that made nothing', () => {
  it('records ELEVENLABS_BUSY for a single sound that ElevenLabs stayed busy for', async () => {
    const current = await composed({ busyRetries: 1 })
    current.api.fail = () => ({ status: 429, message: 'Busy.', retryAfter: 0 })
    const busy = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'boom', path: 'boom.wav' })
    expect(busy.error?.info).toEqual({ name: 'ElevenLabsError', code: 'ELEVENLABS_BUSY' })
    expect(text(busy)).toContain('ElevenLabs stayed busy, so no sound was made. Try again in a minute.')
  })

  it('records the code that the failures of every sound of a set share, and none when they differ', async () => {
    const current = await composed()
    current.api.fail = () => ({ status: 422, message: 'The prompt was refused.' })
    const declined = await callTool(current, 'elevenlabs_sound_effect', { items: PAIR })
    expect(declined.error?.info).toEqual({ name: 'ElevenLabsError', code: 'ELEVENLABS_DECLINED' })
    expect(text(declined)).toContain('No sound effect was made: ElevenLabs could not make this audio: The prompt was refused.')
    current.api.fail = () => ({ status: 402, message: 'Usage limit reached.' })
    const limited = await callTool(current, 'elevenlabs_sound_effect', { items: [...PAIR, { path: 'c.wav', prompt: 'c' }] })
    expect(limited.error?.info).toEqual({ name: 'ElevenLabsError', code: 'ELEVENLABS_USAGE_LIMIT' })
    current.api.fail = body => body.prompt === 'a' ? { status: 422, message: 'The prompt was refused.' } : { status: 500, message: 'Down.' }
    const mixed = await callTool(current, 'elevenlabs_sound_effect', { items: PAIR })
    expect(mixed.isError).toBe(true)
    expect(mixed.error?.info).toBeUndefined()
  })
})
