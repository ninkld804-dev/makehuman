/**
 * `elevenlabs_sound_effect` making a set of sounds as a Session's agent calls it: every item is checked and its file
 * held before the first request, the sounds are made a limited number at once across calls, each .wav is cut, leveled,
 * and saved as 16-bit PCM, and the result is one table and one picture of the set, with what was not made and why. The
 * fake API's answers wait on promises the specs settle, and the time limits run on a fake clock, so no spec depends on
 * how fast the computer is.
 */
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  decodeWav, encodeWav16, integratedLoudness, paddedLoudness, waveformSheetSize, type AudioSamples, type WavEncoding,
} from '@deepseek-ai/dsh-game-audio/audio'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../src/api.ts'
import type { SoundEffectValue } from '../src/sound-set.ts'
import { callTool, compose, text, type ComposeOptions, type Composition } from './composition.ts'
import { answerArrived, MP3, take, WAV, type FakeRequest } from './fixtures.ts'

let composition: Composition | undefined

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await composition?.cleanup()
  composition = undefined
})

async function composed(config: Parameters<typeof compose>[0] = {}, options: ComposeOptions = {}): Promise<Composition> {
  composition = await compose(config, options)
  return composition
}

/** The sound effect requests the fake received, in order. */
function soundRequests(current: Composition): FakeRequest[] {
  return current.api.requests.filter(request => request.path === '/v1/audio/sound-effects')
}

/** The prompts of the sound effect requests the fake received, sorted, since requests at once arrive in any order. */
function prompts(current: Composition): string[] {
  return soundRequests(current).map(request => String(request.body.prompt)).sort()
}

/**
 * Hold the first sound effect request until a second one is in flight, so that two are in flight at once however fast
 * the computer is; the requests after them are answered at once.
 * @param current - the composition whose fake API holds the request.
 */
function pairFirstRequests(current: Composition): void {
  const paired = Promise.withResolvers<undefined>()
  current.api.hold = async () => {
    if (current.api.inFlight >= 2) paired.resolve(undefined)
    await paired.promise
  }
}

/**
 * Hold the sound effect request of one prompt until the spec answers it.
 * @param current - the composition whose fake API holds the request.
 * @param prompt - the prompt whose request waits.
 * @returns a promise that settles once the request reached the fake API, and the function that lets it be answered.
 */
function holdPrompt(current: Composition, prompt: string): { readonly reached: Promise<undefined>; readonly answer: () => void } {
  const reached = Promise.withResolvers<undefined>()
  const answered = Promise.withResolvers<undefined>()
  current.api.hold = async (body) => {
    if (body.prompt !== prompt) return
    reached.resolve(undefined)
    await answered.promise
  }
  return { reached: reached.promise, answer: () => { answered.resolve(undefined) } }
}

/** A result's text with the seconds the set took as N, which depend on the computer. */
function setText(result: ToolExecutionResult): string {
  return text(result).replace(/ in \d+ s(,|\.)/u, ' in N s$1')
}

/** A result's value. */
function valueOf(result: ToolExecutionResult): SoundEffectValue {
  return result.value as SoundEffectValue
}

/** The width and height of a PNG file. */
function pngSize(png: Uint8Array): [number, number] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return [view.getUint32(16), view.getUint32(20)]
}

/** A saved .wav: its samples and the encoding its format chunk names. */
async function savedWav(path: string): Promise<{ readonly audio: AudioSamples; readonly encoding: WavEncoding | undefined }> {
  let encoding: WavEncoding | undefined
  const audio = decodeWav(await readFile(path), (found) => {
    encoding = found
    return true
  })
  return { audio, encoding }
}

/** A take of one ramp from -0.4 to 0.4 over its length, which clicks when it loops. */
function ramp(seconds: number): Buffer {
  const sampleRate = 48_000
  const channels = 2
  const frames = Math.round(seconds * sampleRate)
  const samples = new Float32Array(frames * channels)
  for (let frame = 0; frame < frames; frame++) samples.fill(-0.4 + 0.8 * frame / frames, frame * channels, (frame + 1) * channels)
  return Buffer.from(encodeWav16({ sampleRate, channels, frames, samples }))
}

/** The highest peak the tool gives a sound, -1 dBFS, with the rounding of 16-bit samples. */
const CEILING = 10 ** (-1 / 20) + 1 / 32_768

/** Items of the given names, each prompted with its name. */
function items(...names: string[]): Array<{ path: string; prompt: string }> {
  return names.map(path => ({ path, prompt: path.replace(/\.\w+$/u, '') }))
}

/** The first line of a set whose .wav files share 48 kHz stereo and -20 LUFS, each cut. */
function headline(made: string, total: number, atOnce: number): string {
  return `Made ${made} sound effect${total === 1 ? '' : 's'} (SFX v3, .wav, 48 kHz stereo) in N s, ${atOnce} at a time. Silence cut at both ends; each set to -20 LUFS with peaks under -1 dBFS.`
}

/** The table's header without a folder. */
const HEADER = 'As length s, LUFS, peak dBFS, times of its hits (separate loud onsets) or steady | gain dB, s cut at the start:'

/** The row of the fixture's default take, one burst 0.1 s into 0.6 s, as item `number`. */
function burstRow(number: number, file: string): string {
  return `${number} ${file} 0.14, -20.0, -7.6, 0.00 | +4.4, 0.10`
}

/** The WASD Engine API's refusal once the account's AI usage and credits are used up. */
const LIMIT = 'Usage limit reached: the AI usage that the WASD Engine Free plan includes this month, and your credits, are used up. '
  + 'Upgrade your plan or turn on auto recharge on your account page for more.'

describe('a set of sound effects', () => {
  it('makes 47 sounds two at a time with the style before every prompt, finishes each .wav, and returns one table and one picture', async () => {
    const current = await composed({}, { images: true })
    const hits = Array.from({ length: 44 }, (_, index) => ({ path: `hit_${String(index + 1).padStart(2, '0')}.wav`, prompt: `hit ${index + 1}` }))
    const set = [
      ...hits,
      { path: 'rain_loop.wav', prompt: 'rain', loop: true, duration_seconds: 2 },
      { path: 'jingle.mp3', prompt: 'jingle' },
      { path: 'quiet.wav', prompt: 'quiet', loudness: -24 },
    ]
    // Each hit's burst starts 0.05 to 0.2 s into its take, so each is cut by its own length.
    current.api.sound = (body) => {
      const words = String(body.prompt).slice('close, dry, '.length)
      if (words === 'rain') return take({ steady: true, seconds: 2 })
      if (words === 'quiet') return take({ sampleRate: 44_100, channels: 1 })
      return take({ bursts: [0.05 * (1 + Number(words.slice('hit '.length)) % 4)] })
    }
    pairFirstRequests(current)
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: set, style: 'close, dry', prompt_influence: 0.5 })
    expect(result.isError).toBe(false)
    const requests = soundRequests(current)
    expect(requests).toHaveLength(47)
    const bodies = requests.map(request => request.body).sort((a, b) => String(a.prompt).localeCompare(String(b.prompt)))
    expect(bodies).toEqual(set.map(item => ({
      prompt: `close, dry, ${item.prompt}`,
      loop: item.path === 'rain_loop.wav',
      ...item.path === 'rain_loop.wav' ? { duration_seconds: 2 } : {},
      prompt_influence: 0.5,
      format: item.path.endsWith('.mp3') ? 'mp3' : 'wav',
    })).sort((a, b) => a.prompt.localeCompare(b.prompt)))
    expect(current.api.mostInFlight).toBe(2)

    const lines = setText(result).split('\n')
    expect(lines.slice(0, 2)).toEqual([
      'Made 47 sound effects (SFX v3, .wav and .mp3) in N s, 2 at a time. Silence cut at both ends of each sound that does not loop; '
      + 'each .wav set to the loudness of its item with peaks under -1 dBFS.',
      HEADER,
    ])
    expect(lines.slice(2, 49).map(line => line.split(' ').slice(0, 2).join(' '))).toEqual(set.map((item, index) => `${index + 1} ${item.path}`))
    expect(lines.slice(45, 50)).toEqual([
      '44 hit_44.wav 0.14, -20.0, -7.6, 0.00 | +4.4, 0.05',
      '45 rain_loop.wav 2.00 loop, -20.0, -21.4, steady | -9.3, seam ok',
      '46 jingle.mp3 2.00, not measured (.mp3)',
      '47 quiet.wav 0.14, -24.0, -8.7, 0.00 | +3.4, 0.10',
      'A looping .wav repeats in Godot with the default import settings: the file marks its loop, which edit/loop_mode=0 (Detect From WAV) follows.',
    ])
    expect(lines).toHaveLength(50)

    const value = valueOf(result)
    expect(value.sounds.map(row => row.status)).toEqual(set.map(() => 'made'))
    for (const row of value.sounds.filter(sound => sound.format === 'wav')) {
      const { audio, encoding } = await savedWav(row.path)
      const finish = row.finish
      expect(finish, row.file).toBeDefined()
      if (finish === undefined) continue
      expect(encoding, row.file).toEqual({ code: 1, bits: 16, channels: finish.channels, sampleRate: finish.sampleRate })
      expect(audio.frames / audio.sampleRate, row.file).toBeCloseTo(finish.seconds, 6)
      expect(finish.loudness, row.file).toBeCloseTo(finish.target, 6)
      // The saved file measures as its row says, as audio_review's table measures it.
      expect(integratedLoudness(audio) ?? paddedLoudness(audio), row.file).toBeCloseTo(finish.loudness ?? 0, 1)
      let peak = 0
      for (const sample of audio.samples) peak = Math.max(peak, Math.abs(sample))
      expect(peak, row.file).toBeLessThanOrEqual(CEILING)
      if (!finish.trimmed) continue
      // A cut sound fades in from silence and out to silence.
      expect([audio.samples[0], audio.samples.at(-1)], row.file).toEqual([0, 0])
    }
    const quiet = value.sounds[46]?.finish
    expect([quiet?.sampleRate, quiet?.channels, quiet?.target]).toEqual([44_100, 1, -24])
    expect(value.sounds[44]?.finish).toMatchObject({ trimmed: false, steady: true, seam: 'ok', seconds: 2 })
    expect(await readFile(join(current.work, 'jingle.mp3'))).toEqual(MP3)

    const images = result.content.filter(block => block.type === 'image')
    expect(images).toHaveLength(1)
    expect(current.saved.map(image => [image.name, image.mediaType])).toEqual([['sound-effects.png', 'image/png']])
    const size = waveformSheetSize(47)
    expect(pngSize(current.saved[0]?.data ?? new Uint8Array())).toEqual([size.width, size.height])
  })

  it('names the folder its paths are relative to, and gives an agent whose model sees no images the table alone', async () => {
    const current = await composed()
    const result = await callTool(current, 'elevenlabs_sound_effect', { folder: 'audio/sfx', items: items('door_open.wav', 'door_close.wav') })
    expect(setText(result)).toBe([
      headline('2', 2, 2),
      'In audio/sfx, as length s, LUFS, peak dBFS, times of its hits (separate loud onsets) or steady | gain dB, s cut at the start:',
      burstRow(1, 'door_open.wav'),
      burstRow(2, 'door_close.wav'),
    ].join('\n'))
    expect(result.content.filter(block => block.type === 'image')).toEqual([])
    expect(valueOf(result).sounds.map(row => row.path)).toEqual([join(current.work, 'audio/sfx/door_open.wav'), join(current.work, 'audio/sfx/door_close.wav')])
    expect((await savedWav(join(current.work, 'audio/sfx/door_close.wav'))).audio.frames).toBe(6816)
  })

  it('asks whether the model sees images before its first request, and keeps the table when the picture cannot be kept', async () => {
    const current = await composed()
    let asked = 0
    current.ctx.provide('llm', {
      async resolveModelInfo(_provider: string, model: string) {
        asked += 1
        if (asked === 1) throw new Error('The model list could not be read.')
        return { id: model, inputModalities: ['text', 'image'] }
      },
    } as never)
    current.ctx.provide('attachments', {
      async saveImages(): Promise<never> {
        throw new Error('The attachment store is full.')
      },
    } as never)
    const failed = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(failed.isError).toBe(true)
    expect(text(failed)).toContain('The model list could not be read.')
    expect(current.api.requests).toEqual([])
    // The failed call held its files until it ended.
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(result.isError).toBe(false)
    expect(setText(result)).toBe([headline('2', 2, 2), HEADER, burstRow(1, 'a.wav'), burstRow(2, 'b.wav')].join('\n'))
    expect(result.content.filter(block => block.type === 'image')).toEqual([])
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'made'])
    expect(prompts(current)).toEqual(['a', 'b'])
  })

  it('keeps no picture of a set without a saved .wav for an agent whose model sees images', async () => {
    const current = await composed({}, { images: true })
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('jingle.mp3', 'chime.mp3') })
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'made'])
    expect(result.content.filter(block => block.type === 'image')).toEqual([])
    expect(current.saved).toEqual([])
  })

  it('makes at most two sounds at once across two calls at the same time', async () => {
    const current = await composed()
    pairFirstRequests(current)
    const [first, second] = await Promise.all([
      callTool(current, 'elevenlabs_sound_effect', { folder: 'a', items: items('1.wav', '2.wav', '3.wav', '4.wav') }),
      callTool(current, 'elevenlabs_sound_effect', { folder: 'b', items: items('1.wav', '2.wav', '3.wav', '4.wav') }),
    ])
    expect([first.isError, second.isError]).toEqual([false, false])
    expect(soundRequests(current)).toHaveLength(8)
    expect(current.api.mostInFlight).toBe(2)
  })

  it('cuts nothing with trim: false, and gives each item its own settings over the call\'s', async () => {
    const current = await composed()
    const result = await callTool(current, 'elevenlabs_sound_effect', {
      items: [{ path: 'a.wav', prompt: 'a', duration_seconds: 1, prompt_influence: 1 }, { path: 'b.wav', prompt: 'b' }], duration_seconds: 0.6, trim: false,
    })
    expect(setText(result)).toBe([
      'Made 2 sound effects (SFX v3, .wav, 48 kHz stereo) in N s, 2 at a time. Each set to -20 LUFS with peaks under -1 dBFS.',
      HEADER,
      '1 a.wav 0.60, -20.0, -7.6, 0.10 | +4.4, not cut',
      '2 b.wav 0.60, -20.0, -7.6, 0.10 | +4.4, not cut',
    ].join('\n'))
    expect(soundRequests(current).map(request => request.body).sort((a, b) => String(a.prompt).localeCompare(String(b.prompt)))).toEqual([
      { prompt: 'a', loop: false, duration_seconds: 1, prompt_influence: 1, format: 'wav' },
      { prompt: 'b', loop: false, duration_seconds: 0.6, format: 'wav' },
    ])
  })

  it('reports a sound its peaks hold under its loudness, a silent take, and a loop that clicks at its seam', async () => {
    const current = await composed()
    current.api.sound = (body) => {
      if (body.prompt === 'loud') return take({ bursts: [0.2], level: 0.95, seconds: 1 })
      if (body.prompt === 'silent') return take({ bursts: [] })
      return ramp(1)
    }
    const result = await callTool(current, 'elevenlabs_sound_effect', {
      items: [{ path: 'loud.wav', prompt: 'loud', loudness: -10 }, { path: 'silent.wav', prompt: 'silent' }, { path: 'hum_loop.wav', prompt: 'hum', loop: true }],
    })
    expect(setText(result)).toBe([
      'Made 3 sound effects (SFX v3, .wav, 48 kHz stereo) in N s, 2 at a time. Silence cut at both ends of each sound that does not loop; '
      + 'each set to the loudness of its item with peaks under -1 dBFS.',
      HEADER,
      '1 loud.wav 0.14, -13.4, -1.0, 0.00 | -0.5, 0.20; its peaks hold it at -13.4 LUFS',
      '2 silent.wav 0.60, silent; make it again',
      '3 hum_loop.wav 1.00 loop, -24.3, -1.0, 0.00 0.55 | +7.0, seam clicks; its peaks hold it at -24.3 LUFS',
      'A looping .wav repeats in Godot with the default import settings: the file marks its loop, which edit/loop_mode=0 (Detect From WAV) follows.',
    ].join('\n'))
    // A silent take is saved as it came.
    expect(await readFile(join(current.work, 'silent.wav'))).toEqual(take({ bursts: [] }))
  })

  // A folder without write permission still takes files for a process that ignores permissions, as root's does.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('names a sound that was made but could not be saved', async () => {
    const current = await composed({ maxConcurrent: 1 })
    const folder = join(current.work, 'sfx')
    await mkdir(folder)
    // The folder takes no new file once the first sound is saved.
    current.api.hold = async (body) => {
      if (body.prompt === 'b') await chmod(folder, 0o500)
    }
    try {
      const result = await callTool(current, 'elevenlabs_sound_effect', { folder: 'sfx', items: items('a.wav', 'b.wav') })
      expect(result.isError).toBe(false)
      const lines = setText(result).split('\n')
      expect(lines.slice(0, 4)).toEqual([
        headline('1 of 2', 2, 1),
        'In sfx, as length s, LUFS, peak dBFS, times of its hits (separate loud onsets) or steady | gain dB, s cut at the start:',
        burstRow(1, 'a.wav'),
        'Made but not saved:',
      ])
      expect(lines[4]).toMatch(/^2 b\.wav: could not be saved: EACCES/u)
      expect(lines).toHaveLength(5)
      expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'unsaved'])
    } finally {
      await chmod(folder, 0o700)
    }
  })

  it('names a sound whose download broke off after the API answered as made but not saved, and does not make it again', async () => {
    const current = await composed()
    current.api.breakOff = body => body.prompt === 'b'
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(result.isError).toBe(false)
    expect(setText(result)).toBe([
      headline('1 of 2', 2, 2),
      HEADER,
      burstRow(1, 'a.wav'),
      'Made but not saved:',
      '2 b.wav: could not be saved: its download broke off.',
    ].join('\n'))
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'unsaved'])
    expect(prompts(current)).toEqual(['a', 'b'])
    expect(await readdir(current.work)).toEqual(['a.wav'])
    const single = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'b', path: 'b.wav' })
    expect(single.isError).toBe(true)
    expect(text(single)).toContain('The sound was made, but b.wav could not be saved: its download broke off.')
    expect(prompts(current)).toEqual(['a', 'b', 'b'])
  })

  it('aborts the sounds in flight when its call is cancelled, saves nothing, and frees its files for the next call', async () => {
    const current = await composed()
    const answered = Promise.withResolvers<undefined>()
    current.api.hold = () => answered.promise
    const cancel = new AbortController()
    const call = callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav') }, cancel.signal)
    await vi.waitFor(() => { expect(current.api.inFlight).toBe(2) })
    cancel.abort(new Error('the turn was cancelled'))
    expect((await call).isError).toBe(true)
    // Both requests went away before the fake answered them, and the third never started.
    await vi.waitFor(() => { expect(current.api.inFlight).toBe(0) })
    answered.resolve(undefined)
    expect(prompts(current)).toEqual(['a', 'b'])
    expect(await readdir(current.work)).toEqual([])
    const again = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav') })
    expect(again.isError).toBe(false)
    expect((await readdir(current.work)).sort()).toEqual(['a.wav', 'b.wav', 'c.wav'])
  })

  it('says how Godot loops each kind of saved loop, and nothing of a silent one', async () => {
    const current = await composed()
    current.api.sound = (body) => {
      if (body.prompt === 'odd') return WAV
      if (body.prompt === 'jingle') return MP3
      if (body.prompt === 'silent') return take({ bursts: [] })
      return take({ steady: true, seconds: 1 })
    }
    const looping = items('hum.wav', 'odd.wav', 'jingle.mp3', 'silent.wav').map(item => ({ ...item, loop: true }))
    const lines = setText(await callTool(current, 'elevenlabs_sound_effect', { items: looping })).split('\n')
    expect(lines.filter(line => line.includes('Godot'))).toEqual([
      'A looping .wav repeats in Godot with the default import settings: the file marks its loop, which edit/loop_mode=0 (Detect From WAV) follows.',
      'A .wav saved as it came marks no loop: to loop it in Godot, set edit/loop_mode=2 (Forward; the import counts Detect From WAV as 0) '
      + 'under [params] in its .import file once Godot has imported it.',
      'To loop an .mp3 in Godot, set loop=true under [params] in its .import file once Godot has imported it.',
    ])
    expect(lines.slice(-3)).toEqual(lines.filter(line => line.includes('Godot')))
    const single = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'odd', path: 'odd_again.wav', loop: true })
    expect(text(single).split('\n')[1]).toBe('To loop it in Godot, set edit/loop_mode=2 (Forward; the import counts Detect From WAV as 0) '
      + 'under [params] in its .import file once Godot has imported it.')
  })

  it('saves a WAV file it cannot read as it came, and says so in its row', async () => {
    const current = await composed()
    current.api.sound = () => WAV
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('odd.wav') })
    expect(setText(result)).toBe([
      'Made 1 sound effect (SFX v3, .wav) in N s.',
      HEADER,
      '1 odd.wav 2.00, not measured or leveled: the file has no data chunk',
    ].join('\n'))
    expect(await readFile(join(current.work, 'odd.wav'))).toEqual(WAV)
  })
})

/** What a tool result records of a call refused before anything was paid. */
const REFUSED = { name: 'SoundRefusal', code: 'INVALID_ARGS' }

describe('the checks before a set\'s first request', () => {
  it('refuses a set with every problem it finds, and holds nothing afterwards', async () => {
    const current = await composed()
    const refused = await callTool(current, 'elevenlabs_sound_effect', {
      items: [
        { path: 'a.wav', prompt: 'a' },
        { path: 'b.wav', prompt: '  ' },
        { path: 'c.ogg', prompt: 'c' },
        { path: 'd.wav', prompt: 'd', duration_seconds: 40 },
        { path: 'e.wav', prompt: 'e', loudness: -5 },
        { path: 'A.WAV', prompt: 'a again' },
        { path: '//server/share/f.wav', prompt: 'f' },
      ],
      prompt_influence: 2,
    })
    expect(refused.isError).toBe(true)
    expect(refused.error?.info).toEqual(REFUSED)
    expect(text(refused)).toContain([
      'prompt_influence must be from 0 to 1.',
      'items[1] has no prompt.',
      'items[2].path must end in .wav or .mp3; it names the file type.',
      'items[3].duration_seconds must be from 0.5 to 30.',
      'items[4].loudness must be from -40 to -10.',
      'items[0] and items[5] name the same file.',
      '//server/share/f.wav is a network path; pass a path on this computer.',
      'Nothing was made.',
    ].join('\n'))
    expect(current.api.requests).toEqual([])
    const made = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(made.isError).toBe(false)
  })

  it.each([
    [{ items: items('a.wav'), prompt: 'a', path: 'a.wav' }, 'Pass items for a set, or prompt and path for a single sound.'],
    [{}, 'Pass items for a set, or prompt and path for a single sound.'],
    [{ prompt: 'a' }, 'Pass items for a set, or prompt and path for a single sound.'],
    [{ prompt: 'a', path: 'a.wav', folder: 'sfx' }, 'folder goes with items, not with prompt and path.'],
    [{ items: [] }, 'items must hold 1 to 3 sounds; it holds 0.\nNothing was made.'],
    [{ items: items('a.wav', 'b.wav', 'c.wav', 'd.wav') }, 'items must hold 1 to 3 sounds; it holds 4.\nNothing was made.'],
    [{ items: items('a.wav'), style: 'x'.repeat(1999) }, 'items[0].prompt must be at most 2000 characters with style; it has 2002.\nNothing was made.'],
    [{ prompt: 'x'.repeat(2001), path: 'a.wav' }, 'prompt must be at most 2000 characters; it has 2001.'],
    [{ folder: '//server/share', items: items('a.wav') }, '//server/share is a network path; pass a path on this computer.\nNothing was made.'],
  ])('refuses %j before any request', async (args, message) => {
    const current = await composed({ maxItems: 3 })
    const refused = await callTool(current, 'elevenlabs_sound_effect', args)
    expect(refused.isError).toBe(true)
    expect(refused.error?.info).toEqual(REFUSED)
    expect(text(refused)).toContain(message)
    expect(current.api.requests).toEqual([])
  })

  it('lists every file that exists, overwrites them with replace, and refuses a path under a file', async () => {
    const current = await composed()
    await mkdir(join(current.work, 'sfx'))
    await writeFile(join(current.work, 'sfx/a.wav'), 'mine')
    await writeFile(join(current.work, 'sfx/b.wav'), 'mine')
    await writeFile(join(current.work, 'notes'), 'mine')
    const refused = await callTool(current, 'elevenlabs_sound_effect', { folder: 'sfx', items: items('a.wav', 'b.wav', 'c.wav') })
    expect(text(refused)).toContain('2 files exist: a.wav, b.wav. Pass replace: true or other paths.\nNothing was made.')
    const under = await callTool(current, 'elevenlabs_sound_effect', { items: items('notes/x.wav', 'notes/deeper/y.wav', 'y.wav') })
    expect(text(under)).toContain(`${join(current.work, 'notes')} is a file, so nothing can be saved in it.\nNothing was made.`)
    await mkdir(join(current.work, 'sfx/c.wav'))
    const folder = await callTool(current, 'elevenlabs_sound_effect', { folder: 'sfx', items: items('a.wav', 'c.wav') })
    expect(text(folder)).toContain('c.wav is a folder; pass the path of a file.\n1 file exists: a.wav. Pass replace: true or another path.\nNothing was made.')
    expect(current.api.requests).toEqual([])
    await rm(join(current.work, 'sfx/c.wav'), { recursive: true })
    const replaced = await callTool(current, 'elevenlabs_sound_effect', { folder: 'sfx', items: items('a.wav', 'b.wav', 'c.wav'), replace: true })
    expect(valueOf(replaced).sounds.map(row => row.replaced)).toEqual([true, true, false])
    expect((await readFile(join(current.work, 'sfx/a.wav'))).subarray(0, 4).toString()).toBe('RIFF')
  })

  it('holds every file of a set from its start, so another call cannot make one that the set has not reached', async () => {
    const current = await composed({ maxConcurrent: 1 })
    let release = (): void => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    current.api.hold = body => body.prompt === 'a' ? held : Promise.resolve()
    const set = callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav') })
    await vi.waitFor(() => { expect(current.api.inFlight).toBe(1) })
    const single = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'c', path: 'C.wav' })
    expect(text(single)).toContain('Another call is making C.wav now; wait for it, or choose another path.')
    expect(single.error?.info).toEqual(REFUSED)
    const other = await callTool(current, 'elevenlabs_sound_effect', { items: items('d.wav', 'B.wav') })
    expect(text(other)).toContain('Another call is making B.wav now; wait for it, or choose another path.\nNothing was made.')
    release()
    expect((await set).isError).toBe(false)
    expect(soundRequests(current).map(request => request.body.prompt)).toEqual(['a', 'b', 'c'])
  })
})

describe('what a set does when sounds are not made', () => {
  it('stops at the usage limit, keeps the sound in flight, and names the sounds left for after an upgrade', async () => {
    const current = await composed()
    current.api.fail = body => body.prompt === 'b' ? { status: 402, message: LIMIT } : undefined
    // a is answered once b's refusal has been read, so its place frees up only after the set stopped.
    const classified = Promise.withResolvers<undefined>()
    const classify = api.classifyFailure
    vi.spyOn(api, 'classifyFailure').mockImplementation((error) => {
      classified.resolve(undefined)
      return classify(error)
    })
    current.api.hold = body => body.prompt === 'a' ? classified.promise : Promise.resolve()
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav', 'd.wav') })
    expect(result.isError).toBe(false)
    expect(setText(result)).toBe([
      headline('1 of 4', 4, 2),
      HEADER,
      burstRow(1, 'a.wav'),
      `Stopped after 1 sound: ${LIMIT} Pass this on to the user, then make the other 3 once they have upgraded their WASD Engine plan or turned on auto `
      + 'recharge: 2 b.wav, 3 c.wav, 4 d.wav.',
    ].join('\n'))
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'stopped', 'not_started', 'not_started'])
    expect(prompts(current)).toEqual(['a', 'b'])
    // x fails alone and y stops the set, in whichever order their answers come.
    current.api.fail = body => body.prompt === 'x' ? { status: 422, message: 'The prompt was refused.' } : { status: 402, message: LIMIT }
    current.api.hold = undefined
    const none = await callTool(current, 'elevenlabs_sound_effect', { items: items('x.wav', 'y.wav') })
    expect(none.isError).toBe(true)
    expect(text(none)).toContain([
      'No sound effect was made.',
      'Not made (no charge):',
      '1 x.wav: ElevenLabs could not make this audio: The prompt was refused.',
      `Stopped after 0 sounds: ${LIMIT} Pass this on to the user, then make the other 1 once they have upgraded their WASD Engine plan or turned on auto recharge: 2 y.wav.`,
    ].join('\n'))
  })

  it('waits on a busy service and says how long', async () => {
    const current = await composed()
    let busy = 2
    current.api.fail = body => body.prompt === 'b' && busy-- > 0 ? { status: 429, message: 'Busy.', retryAfter: 0 } : undefined
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(setText(result)).toBe([
      `${headline('2', 2, 2)} The service was busy: 2 waits, 0 s.`,
      HEADER,
      burstRow(1, 'a.wav'),
      burstRow(2, 'b.wav'),
    ].join('\n'))
    expect(valueOf(result).set?.waits.count).toBe(2)
  })

  it('names the sounds a service that stays busy left unmade', async () => {
    const current = await composed({ maxConcurrent: 1, busyRetries: 1 })
    current.api.fail = body => body.prompt === 'a' ? { status: 429, message: 'Busy.', retryAfter: 0 } : undefined
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(setText(result)).toBe([
      `${headline('1 of 2', 2, 1)} The service was busy: 1 wait, 0 s.`,
      HEADER,
      burstRow(2, 'b.wav'),
      'Not made (no charge):',
      '1 a.wav: the sound service stayed busy. Call again with only these items.',
    ].join('\n'))
  })

  it('goes on past a prompt ElevenLabs refuses, and fails the call when nothing was made', async () => {
    const current = await composed()
    current.api.fail = body => body.prompt === 'b' ? { status: 422, message: 'The prompt was refused.' } : undefined
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav') })
    expect(setText(result)).toBe([
      headline('2 of 3', 3, 2),
      HEADER,
      burstRow(1, 'a.wav'),
      burstRow(3, 'c.wav'),
      'Not made (no charge):',
      '2 b.wav: ElevenLabs could not make this audio: The prompt was refused.',
    ].join('\n'))
    current.api.fail = () => ({ status: 422, message: 'The prompt was refused.' })
    const none = await callTool(current, 'elevenlabs_sound_effect', { items: items('d.wav', 'e.wav') })
    expect(none.isError).toBe(true)
    expect(text(none)).toContain('No sound effect was made: ElevenLabs could not make this audio: The prompt was refused.')
  })

  it('lists a sound without an answer in its own time limit as one that may have been charged', async () => {
    const current = await composed({ generationTimeoutMs: 1000, maxConcurrent: 1 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const late = holdPrompt(current, 'b')
    const call = callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    // One sound at a time: b starts once a is saved, and then only b's time limit runs out on the fake clock.
    await late.reached
    await vi.advanceTimersByTimeAsync(1000)
    const result = await call
    late.answer()
    expect(setText(result)).toBe([
      headline('1 of 2', 2, 1),
      HEADER,
      burstRow(1, 'a.wav'),
      'Not made (may have been charged):',
      '2 b.wav: ElevenLabs did not finish within 1 s. The audio may have been made and charged.',
    ].join('\n'))
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'timed_out'])
  })

  it('lists a sound whose download its own time limit cut off as made but not saved, since the API charged it', async () => {
    const current = await composed({ generationTimeoutMs: 1000, maxConcurrent: 1 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    current.api.stall = body => body.prompt === 'b'
    const arrived = answerArrived(body => body.prompt === 'b')
    const call = callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    // The API answered b with half of its file, and then b's time limit runs out on the fake clock.
    await arrived
    await vi.advanceTimersByTimeAsync(1000)
    const result = await call
    expect(setText(result)).toBe([
      headline('1 of 2', 2, 1),
      HEADER,
      burstRow(1, 'a.wav'),
      'Made but not saved:',
      '2 b.wav: could not be saved: its download broke off.',
    ].join('\n'))
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'unsaved'])
  })

  it('lists a sound whose connection closed before an answer as one that may have been charged, without trying it again', async () => {
    const current = await composed()
    current.api.drop = body => body.prompt === 'b'
    const result = await callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav') })
    expect(setText(result)).toBe([
      headline('1 of 2', 2, 2),
      HEADER,
      burstRow(1, 'a.wav'),
      'Not made (may have been charged):',
      `2 b.wav: The connection to WASD Engine at ${current.api.origin} failed before it answered: fetch failed: other side closed (UND_ERR_SOCKET). The audio may have been made and charged.`,
    ].join('\n'))
    expect(valueOf(result).sounds.map(row => row.status)).toEqual(['made', 'unanswered'])
    expect(current.api.requests.filter(request => request.body.prompt === 'b')).toHaveLength(1)
  })

  it('starts no sound once too little of the call\'s time is left to make it', async () => {
    // No sound starts later than 1.5 s into the call: 34.5 s less a sound's 3 s and the 30 s that finishing keeps.
    const current = await composed({ generationTimeoutMs: 3000, batchTimeoutMs: 34_500, maxConcurrent: 1 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const slow = holdPrompt(current, 'a')
    const call = callTool(current, 'elevenlabs_sound_effect', { items: items('a.wav', 'b.wav', 'c.wav') })
    // a takes 2 s of the fake clock, within its own 3 s, so b could start only after the last moment a sound may.
    await slow.reached
    await vi.advanceTimersByTimeAsync(2000)
    slow.answer()
    const result = await call
    expect(setText(result)).toBe([
      headline('1 of 3', 3, 1),
      HEADER,
      burstRow(1, 'a.wav'),
      'Not started before the call\'s time limit: 2 b.wav, 3 c.wav. Call again with only these items.',
    ].join('\n'))
    expect(soundRequests(current)).toHaveLength(1)
  })
})

describe('a single sound effect', () => {
  it('reports its figures, and suggests a set when single sounds come one after another', async () => {
    const current = await composed()
    const first = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'coin pickup', path: 'coin.wav', style: '8-bit' })
    expect(text(first)).toBe('Saved a 0.14 s sound effect (SFX v3) to coin.wav (27 KB): -20.0 LUFS, peak -7.6 dBFS, hit at 0.00 s; gain +4.4 dB, 0.10 s cut at the start.')
    expect(soundRequests(current).map(request => request.body.prompt)).toEqual(['8-bit, coin pickup'])
    const second = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'jump', path: 'jump.wav' })
    expect(text(second).split('\n')).toEqual([
      'Saved a 0.14 s sound effect (SFX v3) to jump.wav (27 KB): -20.0 LUFS, peak -7.6 dBFS, hit at 0.00 s; gain +4.4 dB, 0.10 s cut at the start.',
      'To make several sounds, pass them as items in one call: 2 are made at a time.',
    ])
  })

  it('names the hits of a sound, and says when it was saved as it came or is silent', async () => {
    const current = await composed()
    current.api.sound = body => body.prompt === 'silence' ? take({ bursts: [] }) : take({ bursts: [0.1, 0.3, 0.5], seconds: 0.8 })
    const three = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'three knocks', path: 'knocks.wav' })
    expect(text(three)).toBe('Saved a 0.54 s sound effect (SFX v3) to knocks.wav (102 KB): -20.0 LUFS, peak -10.6 dBFS, hits at 0.00, 0.20, and 0.40 s; gain +1.5 dB, 0.10 s cut at the start.')
    const mp3 = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'boom', path: 'boom.mp3' })
    expect(text(mp3).split('\n')[0]).toBe('Saved a 2.00 s sound effect (SFX v3) to boom.mp3 (1 KB), not measured (.mp3).')
    const silent = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'silence', path: 'silence.wav' })
    expect(text(silent).split('\n')[0]).toBe('Saved a 0.60 s sound effect (SFX v3) to silence.wav (113 KB): silent; make it again.')
  })

  it('fails when the service stays busy, and passes on a refusal', async () => {
    const current = await composed({ busyRetries: 1 })
    current.api.fail = () => ({ status: 429, message: 'Busy.', retryAfter: 0 })
    const busy = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'boom', path: 'boom.wav' })
    expect(busy.isError).toBe(true)
    expect(text(busy)).toContain('ElevenLabs stayed busy, so no sound was made. Try again in a minute.')
    current.api.fail = () => ({ status: 422, message: 'The prompt was refused.' })
    const refused = await callTool(current, 'elevenlabs_sound_effect', { prompt: 'boom', path: 'boom.wav' })
    expect(text(refused)).toContain('ElevenLabs could not make this audio: The prompt was refused.')
    expect(await readFile(join(current.work, 'boom.wav')).catch(() => undefined)).toBeUndefined()
  })
})
