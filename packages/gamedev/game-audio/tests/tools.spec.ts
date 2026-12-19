/**
 * The audio tools in a real tool runtime: `audio_search` walks the project folder and reads each sound's headers, and
 * `audio_review` resolves the sound, asks the open window to measure it through the scoped `game-audio/measure`
 * request, validates the answer, stores the picture for a model that accepts images, reports the figures with how
 * Godot imports the sound, and opens it in the Audio tab.
 */
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { describeAudioImage } from '../src/audio/picture.ts'
import { encodeWav16 } from '../src/audio/wav.ts'
import { waveformSheetSize } from '../src/audio/waveforms.ts'
import { Config } from '../src/index.ts'
import { audioToolDefinitions, NO_WINDOW_MESSAGE, windowPath } from '../src/tools.ts'
import type { AudioMeasureEvent, AudioMeasurements } from '../src/types.ts'
import { atLoop, callTool, compose, fakeAgent, JUMP, PIXEL_PNG, PROJECT_FILES, text, type Composition } from './composition.ts'
import { aiff, Bytes, pcmWav, sine, toneWav } from './signals.ts'

let composition: Composition | undefined

afterEach(async () => {
  await composition?.cleanup()
  composition = undefined
})

async function composed(config: Partial<Config> = {}): Promise<Composition> {
  composition = await compose(config)
  return composition
}

function failure(result: ToolExecutionResult): { readonly message: string; readonly code: unknown } {
  if (!result.isError) throw new Error('the call succeeded')
  const info: unknown = result.error.info
  return { message: result.error.message, code: typeof info === 'object' && info !== null ? Reflect.get(info, 'code') : undefined }
}

const LAYOUT = { width: 1024, height: 536, waveformPanels: 'channels', timeStep: 0.05, nyquist: 22_050 } as const

describe('audio_search', () => {
  it('lists the project\'s sounds folder by folder with their kinds and header facts, skipping hidden folders and node_modules', async () => {
    const c = await composed()
    const result = await callTool(c, 'audio_search')
    expect(result.isError).toBeFalsy()
    expect(text(result)).toBe([
      `4 sounds in ${c.work}: 2 sound effects, 1 dialogue line, 1 music track.`,
      '- audio/score.wav: music track by its length; WAV, 16-bit PCM, mono, 8 kHz, 45.000 s, 703.2 KB',
      '- audio/sfx/coin.wav: sound effect; WAV, 16-bit PCM, stereo, 44.1 kHz, 0.400 s, 68.9 KB',
      '- audio/sfx/jump.wav: sound effect; WAV, 16-bit PCM, mono, 48 kHz, 0.620 s, 58.2 KB',
      '- audio/voice/hero_hello.wav: dialogue line; WAV, 16-bit PCM, mono, 22.1 kHz, 1.500 s, 64.6 KB',
      'Folders: audio (1 music track); audio/sfx (2 sound effects); audio/voice (1 dialogue line).',
      'Pass a path to audio_review to measure a sound.',
    ].join('\n'))
    expect(result.value).toMatchObject({ counts: { effect: 2, dialogue: 1, music: 1 }, total: 4, truncated: false, unreadable: 0 })
  })

  it('filters by kind and folder, ranks a query by name then path, and pages', async () => {
    const c = await composed()
    expect(text(await callTool(c, 'audio_search', { kind: 'music' }))).toContain(`1 sound music tracks only in ${c.work}: 1 music track.`)
    expect(text(await callTool(c, 'audio_search', { folder: 'audio/sfx/' })).split('\n')[0]).toBe(`2 sounds in audio/sfx in ${c.work}: 2 sound effects.`)
    const query = await callTool(c, 'audio_search', { query: 'co' })
    expect(text(query).split('\n').slice(0, 3)).toEqual([
      // The dialogue line holds the letters in order in its path: voice/hero.
      `3 sounds matching "co" in ${c.work}: 1 sound effect, 1 dialogue line, 1 music track.`,
      '- audio/sfx/coin.wav: sound effect; WAV, 16-bit PCM, stereo, 44.1 kHz, 0.400 s, 68.9 KB',
      '- audio/score.wav: music track by its length; WAV, 16-bit PCM, mono, 8 kHz, 45.000 s, 703.2 KB',
    ])
    const paged = await callTool(c, 'audio_search', { limit: 1, offset: 1 })
    expect(text(paged)).toContain('Listed 2 to 2 of 4; pass offset 2 for more.')
    expect(text(await callTool(c, 'audio_search', { query: 'nothing-matches' }))).toBe(`No sounds matching "nothing-matches" in ${c.work}.`)
  })

  it('refuses limits out of range and folders outside the project', async () => {
    const c = await composed()
    expect(failure(await callTool(c, 'audio_search', { limit: 0 }))).toEqual({ message: 'limit must be an integer from 1 to 200.', code: 'AUDIO_ARGUMENT' })
    expect(failure(await callTool(c, 'audio_search', { folder: '../elsewhere' })).code).toBe('AUDIO_OUTSIDE_PROJECT')
  })

  it('says when the walk stopped at its caps', async () => {
    const c = await composed({ maxSounds: 2 })
    expect(text(await callTool(c, 'audio_search'))).toContain('some sounds are missing; narrow it with folder.')
  })

  it('lists AIFF files whose headers state no usable rate without their header facts, and the other sounds as before', async () => {
    const c = await composed()
    const samples = new Array<number>(200).fill(0)
    // A rate beyond a double, which reads as NaN, and one so small that 100 frames last forever.
    await writeFile(join(c.work, 'audio/sfx/overflow.aif'), aiff({ sampleRate: 0, channels: 1, bits: 16, frames: 100, samples, rateBytes: [0x7f, 0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0] }))
    await writeFile(join(c.work, 'audio/sfx/tiny.aif'), aiff({ sampleRate: 0, channels: 1, bits: 16, frames: 100, samples, rateBytes: [0x3c, 0x00, 0x80, 0, 0, 0, 0, 0, 0, 0] }))
    const result = await callTool(c, 'audio_search', { folder: 'audio/sfx' })
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result).split('\n').slice(0, 5)).toEqual([
      `4 sounds in audio/sfx in ${c.work}: 4 sound effects.`,
      '- audio/sfx/coin.wav: sound effect; WAV, 16-bit PCM, stereo, 44.1 kHz, 0.400 s, 68.9 KB',
      '- audio/sfx/jump.wav: sound effect; WAV, 16-bit PCM, mono, 48 kHz, 0.620 s, 58.2 KB',
      '- audio/sfx/overflow.aif: sound effect; AIFF, 254 B',
      '- audio/sfx/tiny.aif: sound effect; AIFF, 254 B',
    ])
  })
})

describe('audio_review', () => {
  it('asks the window to measure the sound and reports its figures, warnings, Godot import, and picture', async () => {
    const c = await composed()
    c.openWindow(request => ({ measurements: atLoop(JUMP, request), picture: { data: PIXEL_PNG, mediaType: 'image/png', layout: LAYOUT } }))
    const result = await callTool(c, 'audio_review', { path: 'audio/sfx/coin.wav', picture: true })
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    expect(c.requests).toHaveLength(1)
    // Godot loops the sound from frame 441, at 44.1 kHz, to its end.
    expect(c.requests[0]).toMatchObject({
      path: 'audio/sfx/coin.wav', start: 0, maxSeconds: 300, picture: true, maxBytes: 256 * 1024 * 1024, loop: { start: 0.01 },
    })
    expect(c.requests[0]?.end).toBeUndefined()
    expect(c.requests[0]?.agent?.id).toBe('owner')
    expect(text(result)).toBe([
      'audio/sfx/coin.wav: sound effect; WAV, 16-bit PCM, stereo, 44.1 kHz, 0.400 s, 68.9 KB.',
      'Godot imports it (wav) to loop from 0.010 s, and trims its silence.',
      'Measured the whole sound: 0.400 s at 44.1 kHz, stereo.',
      'Levels: peak 0.0 dBFS (left 0.0 dBFS peak, right -6.0 dBFS peak), RMS -14.0 dBFS, loudness -14.3 LUFS.',
      'Silence below -60 dBFS: 0.080 s at the start, 0.020 s at the end.',
      'Warning: the sound starts 0.080 s into the file, so it plays late when the game triggers it; trim the start.',
      'Spectrum: strongest component 440.0 Hz, centroid 2.31 kHz.',
      'Loop seam: the loop\'s end at 0.400 s meets its start at 0.010 s with a step of 0.420 of full scale, 14 times the usual step between samples there, so it clicks at every repeat.',
      'The loop\'s last 50 ms are 9.5 dB quieter than its first 50 ms, so a repeat jumps up in level.',
      'Warning: Godot loops this sound, so the click plays in the game; cross-fade the ends or cut at zero crossings.',
      'Stereo: correlation -0.60, 6.0 dB louder on the left. Warning: the channels are largely out of phase, so the sound cancels itself when mixed to mono.',
      'Warning: 12 samples of the left channel reach full scale and clip; lower the level and export it again.',
      'Warning: the samples of the left channel have a DC offset of 0.020, which thumps when the sound starts and stops; filter it out with a high-pass.',
      describeAudioImage(LAYOUT),
    ].join('\n'))
    expect(result.content.filter(block => block.type === 'image')).toHaveLength(1)
    expect(c.saved).toHaveLength(1)
    expect(c.saved[0]).toMatchObject({ mediaType: 'image/png', name: 'coin-waveform.png' })
    expect(c.reveals).toEqual([])
  })

  it('passes the window and the picture choice on, leaves the picture out for a model without images, and opens the sound when asked', async () => {
    const c = await composed({ maxReviewSeconds: 60 })
    const silent = {
      ...JUMP, channels: 1, peak: 0, rms: 0, leadingSilence: 0.4, trailingSilence: 0.4,
      channelLevels: [{ peak: 0, rms: 0, dcOffset: 0, clipped: 0, nonFinite: 0 }],
    }
    const { loudness: _loudness, dominantFrequency: _dominant, spectralCentroid: _centroid, seam: _seam, stereo: _stereo, ...plain } =
      silent
    c.openWindow(request => ({ measurements: { ...plain, start: request.start, end: request.end ?? 0.4 } }))
    const blind = await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', start: 0.1, end: 0.3, picture: true, show: true }, c.blind)
    expect(blind.isError).toBeFalsy()
    expect(c.requests[0]).toMatchObject({ start: 0.1, end: 0.3, maxSeconds: 60, picture: false })
    expect(text(blind)).toContain('Measured 0.100 s to 0.300 s of 0.400 s at 44.1 kHz, mono.')
    expect(text(blind)).toContain('loudness not measured (shorter than 0.4 s)')
    expect(text(blind)).toContain('Silence: the sound is completely silent.')
    expect(text(blind)).toContain('Godot has not imported it yet')
    expect(text(blind)).toContain('Your model does not accept images, so no picture was drawn.')
    expect(text(blind).split('\n').at(-1)).toBe('It is open in the user\'s Audio panel, ready for them to play.')
    expect(c.reveals).toEqual([{ sessionId: 'blind', path: 'audio/sfx/jump.wav' }])
    const figures = await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', picture: false })
    expect(c.requests[1]?.picture).toBe(false)
    expect(text(figures)).not.toContain('Your model does not accept images')
    // Without picture, a review measures the sound and draws nothing.
    const unasked = await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' })
    expect(c.requests[2]?.picture).toBe(false)
    expect(unasked.content.filter(block => block.type === 'image')).toEqual([])
    expect(text(unasked)).not.toContain('Your model does not accept images')
  })

  it('says when a WAV import follows loop points the file lacks, and leaves the seam\'s level change out for a one-shot sound', async () => {
    const c = await composed()
    c.openWindow(request => ({ measurements: atLoop(JUMP, request) }))
    const text_ = text(await callTool(c, 'audio_review', { path: 'audio/voice/hero_hello.wav', picture: false }))
    expect(c.requests[0]?.loop).toEqual({ start: 0 })
    expect(text_).toContain('Godot imports it (wav) to follow the file\'s own loop points, and the file stores none, so it plays once.')
    expect(text_).toContain('Loop seam: the end meets the start with a step of 0.420 of full scale')
    expect(text_).not.toContain('The last 50 ms are')
    expect(text_).not.toContain('Warning: Godot loops this sound')
  })

  it('measures the seam of the loop that plays, wherever the measured stretch lies, or says why it has none', async () => {
    const c = await composed()
    // A six-minute track reviewed for its first five minutes: the seam is still where the track's end meets its start.
    const track = { ...JUMP, seconds: 360, start: 0, end: 300, seam: { start: 0, end: 360, jump: 0.01, step: 0.02 } }
    c.openWindow(request => ({ measurements: atLoop(track, request) }))
    const review = async (path: string, importFile?: string): Promise<string> => {
      if (importFile !== undefined) await writeFile(join(c.work, `${path}.import`), `[remap]\nimporter="${importFile.split('\n')[0] ?? ''}"\n[params]\n${importFile.split('\n').slice(1).join('\n')}\n`)
      const result = await callTool(c, 'audio_review', { path, picture: false })
      expect(result.isError, text(result)).toBeFalsy()
      return text(result).split('\n').filter(line => line.startsWith('Loop seam') || line.includes('Godot loops')).join('\n')
    }
    await writeFile(join(c.work, 'audio/theme.ogg'), 'OggS')
    expect(await review('audio/theme.ogg', 'oggvorbisstr\nloop=true')).toBe('Loop seam: the end meets the start without a click.')
    expect(c.requests.at(-1)?.loop).toEqual({ start: 0 })
    // Godot's loop offset: from 12 s to the end.
    expect(await review('audio/theme.ogg', 'oggvorbisstr\nloop=true\nloop_offset=12.0'))
      .toBe('Loop seam: the loop\'s end at 6:00.0 meets its start at 12.000 s without a click.')
    expect(c.requests.at(-1)?.loop).toEqual({ start: 12 })
    // An offset past the end of the track has no seam to measure.
    expect(await review('audio/theme.ogg', 'oggvorbisstr\nloop=true\nloop_offset=400.0'))
      .toBe('Loop seam: not measured, since the loop Godot imports starts at 6:40.0, not before its end at 6:00.0.')
    // A WAV import's loop end past the end of the sound, in frames at 48 kHz.
    expect(await review('audio/sfx/jump.wav', 'wav\nedit/loop_mode=2\nedit/loop_begin=4800\nedit/loop_end=24000000'))
      .toBe('Loop seam: not measured, since the loop Godot imports ends at 8:20.0, past the end of the sound at 6:00.0.')
    expect(c.requests.at(-1)?.loop).toEqual({ start: 0.1, end: 500 })
    // A ping-pong loop turns at its ends without a jump, so the window measures none.
    expect(await review('audio/sfx/jump.wav', 'wav\nedit/loop_mode=3\nedit/loop_begin=4800'))
      .toBe('Loop seam: none, since Godot plays the loop forward and then backward, turning at its ends without a jump.')
    expect(c.requests.at(-1)?.loop).toBeUndefined()
    // The loop a WAV file's sampler chunk stores, which Godot follows by default.
    await writeFile(join(c.work, 'audio/sfx/hum.wav'), pcmWav({ sampleRate: 48_000, frames: 48_000, loop: [24_000, 47_999] }))
    expect(await review('audio/sfx/hum.wav')).toBe('Loop seam: the loop\'s end at 1.000 s meets its start at 0.500 s without a click.')
    expect(c.requests.at(-1)?.loop).toEqual({ start: 0.5, end: 47_999 / 48_000 })
    // A ping-pong loop the file stores has no seam either, and the review names how the stored loop plays.
    await writeFile(join(c.work, 'audio/sfx/drone.wav'), pcmWav({ sampleRate: 48_000, frames: 48_000, loop: [24_000, 47_999], loopType: 1 }))
    await writeFile(join(c.work, 'audio/sfx/drone.wav.import'), '[remap]\nimporter="wav"\n[params]\nedit/loop_mode=0\n')
    const drone = text(await callTool(c, 'audio_review', { path: 'audio/sfx/drone.wav', picture: false })).split('\n')
    expect(drone).toContain('Loop seam: none, since Godot plays the loop forward and then backward, turning at its ends without a jump.')
    expect(drone).toContain('Godot imports it (wav) to loop back and forth between the points the file stores.')
    expect(drone).toContain('The file stores a ping-pong loop from frame 24000 to frame 47999.')
    expect(c.requests.at(-1)?.loop).toBeUndefined()
  })

  it('warns of samples that are NaN, infinite, or far beyond full scale, which a window measures as finite figures', async () => {
    const c = await composed()
    // A float render from a filter that blew up: two NaN samples and one far over full scale on the left, one clipped
    // sample on the right.
    const left = { peak: 2e6, rms: 900, dcOffset: 250, clipped: 40, nonFinite: 2 }
    const right = { peak: 1.5, rms: 0.1, dcOffset: 0, clipped: 1, nonFinite: 1 }
    c.openWindow({ measurements: { ...JUMP, peak: 2e6, rms: 640, channelLevels: [left, right] } })
    const result = await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', picture: false })
    expect(result.isError, text(result)).toBeFalsy()
    const lines = text(result).split('\n')
    expect(lines).toContain('Levels: peak 126.0 dBFS (left 126.0 dBFS peak, right 3.5 dBFS peak), RMS 56.1 dBFS, loudness -14.3 LUFS.')
    expect(lines.filter(line => line.startsWith('Warning: ') && !line.includes('late') && !line.includes('Godot'))).toEqual([
      'Warning: 2 samples of the left channel are NaN or infinite, which no player can play; the figures count them as silence. Fix what made them, such as an unstable filter, and export the sound again.',
      'Warning: the left channel peaks at 126.0 dBFS, far beyond full scale, as an unstable filter or a wrong gain makes; find the cause and export the sound again.',
      'Warning: the samples of the left channel have a DC offset of 250.000, which thumps when the sound starts and stops; filter it out with a high-pass.',
      'Warning: 1 sample of the right channel is NaN or infinite, which no player can play; the figures count it as silence. Fix what made it, such as an unstable filter, and export the sound again.',
      'Warning: 1 sample of the right channel reaches full scale and clips; lower the level and export it again.',
    ])
  })

  it('names the sound\'s place in the project, its format, and its existence before asking a window', async () => {
    const c = await composed()
    c.openWindow({ measurements: JUMP })
    expect(failure(await callTool(c, 'audio_review', { path: '../outside.wav' })).code).toBe('AUDIO_OUTSIDE_PROJECT')
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/missing.wav' }))).toEqual({
      message: `No file at audio/missing.wav in ${c.work}. List the project's sounds with audio_search.`, code: 'AUDIO_NOT_FOUND',
    })
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/notes.txt' })).code).toBe('AUDIO_FORMAT')
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', start: 1, end: 0.5 }))).toEqual({
      message: 'end must be a number of seconds later than start.', code: 'AUDIO_ARGUMENT',
    })
    expect(c.requests).toEqual([])
  })

  it('fails without a window, keeps a window\'s failure and code, and refuses an invalid answer', async () => {
    const c = await composed()
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' }))).toEqual({ message: NO_WINDOW_MESSAGE, code: 'AUDIO_NO_WINDOW' })
    const close = c.openWindow(() => { throw Object.assign(new Error('The MP3 file could not be decoded.'), { code: 'AUDIO_UNREADABLE' }) })
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' }))).toEqual({ message: 'The MP3 file could not be decoded.', code: 'AUDIO_UNREADABLE' })
    close()
    c.openWindow({ measurements: { ...JUMP, peak: Number.NaN } })
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' }))).toEqual({
      message: 'The WASD Engine window measured the sound but answered with an invalid measurements.peak.', code: 'AUDIO_MEASURE',
    })
  })
})

describe('audio_review below the project folder and for subagents', () => {
  it('names the sound to the window from the Session\'s project folder after the agent\'s working directory moved below it', async () => {
    const c = await composed()
    // A teammate in audio/, or an agent after working_directory, keeps the project folder in its Session header.
    const sounds = await fakeAgent(c.ctx, 'sounds', 'vision', c.work)
    const ensure = c.ctx.workingDirectory.ensure.bind(c.ctx.workingDirectory)
    vi.spyOn(c.ctx.workingDirectory, 'ensure').mockImplementation(async (agent, signal) => (agent === sounds ? join(c.work, 'audio') : await ensure(agent, signal)))
    c.openWindow((request) => {
      if (request.start > 0) throw Object.assign(new Error(`${request.path} is no longer in the project.`), { code: 'AUDIO_NOT_FOUND' })
      return { measurements: JUMP }
    })
    const result = await callTool(c, 'audio_review', { path: 'sfx/jump.wav', picture: false, show: true }, sounds)
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    expect(c.requests[0]).toMatchObject({ path: 'audio/sfx/jump.wav' })
    expect(text(result)).toContain('sfx/jump.wav: sound effect; WAV, 16-bit PCM, mono, 48 kHz, 0.620 s')
    expect(c.reveals).toEqual([{ sessionId: sounds.id, path: 'audio/sfx/jump.wav' }])
    // The window's failure names the sound as the agent named it.
    const failed = await callTool(c, 'audio_review', { path: 'sfx/jump.wav', start: 0.1 }, sounds)
    expect(failure(failed)).toEqual({ message: 'sfx/jump.wav is no longer in the project.', code: 'AUDIO_NOT_FOUND' })
  })

  it('names a sound outside the Session\'s project folder by its absolute path', () => {
    expect(windowPath('/games/knight', '/games/knight/audio/hit.wav')).toBe('audio/hit.wav')
    expect(windowPath('/games/knight/audio', '/games/knight/music/theme.ogg')).toBe('/games/knight/music/theme.ogg')
    expect(windowPath(undefined, '/games/knight/audio/hit.wav')).toBe('/games/knight/audio/hit.wav')
  })

  it('opens what a subagent shows in its lead\'s Session, and what a child without a live lead shows in its own', async () => {
    const c = await composed()
    c.openWindow({ measurements: JUMP })
    const teammate = await fakeAgent(c.ctx, 'teammate', 'vision', c.work)
    const orphan = await fakeAgent(c.ctx, 'orphan', 'vision', c.work)
    c.ctx.provide('subagents', {
      rootOf(agent: Agent): Agent {
        if (agent === orphan) throw Object.assign(new Error('agent has no active runtime owner'), { code: 'UNAUTHORIZED' })
        return agent === teammate ? c.agent : agent
      },
    } as never)
    expect((await callTool(c, 'audio_review', { path: 'audio/sfx/coin.wav', picture: false, show: true }, teammate)).isError).toBeFalsy()
    expect((await callTool(c, 'audio_review', { path: 'audio/sfx/coin.wav', picture: false, show: true }, orphan)).isError).toBeFalsy()
    // Each measures in its own Session; each shows where the user watches.
    expect(c.requests.map(request => request.agent?.id)).toEqual([teammate.id, orphan.id])
    expect(c.reveals).toEqual([
      { sessionId: c.agent.id, path: 'audio/sfx/coin.wav' },
      { sessionId: orphan.id, path: 'audio/sfx/coin.wav' },
    ])
  })
})

describe('the window round-trip', () => {
  it('sends the window one review at a time, each within its own time limit however many wait', async () => {
    const c = await composed({ measureTimeoutMs: 1000 })
    let open = 0
    let most = 0
    let previous: Promise<unknown> = Promise.resolve()
    // The window measures one sound at a time, 400 ms each, as a WASD Engine window does: the third of three sent at once
    // would take 1200 ms.
    c.openWindow((request) => {
      open += 1
      most = Math.max(most, open)
      const answer = previous.then(async () => {
        await new Promise((resolve) => { setTimeout(resolve, 400) })
        open -= 1
        return { measurements: atLoop(JUMP, request) }
      })
      previous = answer
      return answer
    })
    const results = await Promise.all([0, 1, 2].map(() => callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', picture: false })))
    for (const result of results) expect(result.isError, text(result)).toBeFalsy()
    expect(c.requests).toHaveLength(3)
    expect(most).toBe(1)
  })

  it('drops a review whose call ends while it waits, without asking the window, and runs the next', async () => {
    const c = await composed()
    // Each review asks whether a window is connected when it reaches the window's line.
    let reached = 0
    c.ctx.provide('typertGateway', { hasLiveClient: () => { reached += 1; return true } } as never)
    const release = Promise.withResolvers<undefined>()
    c.openWindow(async (request) => {
      if (c.requests.length === 1) await release.promise
      return { measurements: atLoop(JUMP, request) }
    })
    const first = callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav', picture: false })
    await vi.waitFor(() => { expect(c.requests).toHaveLength(1) })
    const ended = new AbortController()
    const second = callTool(c, 'audio_review', { path: 'audio/sfx/coin.wav', picture: false }, c.agent, ended.signal)
    await vi.waitFor(() => { expect(reached).toBe(3) })
    // The second review waits behind the first instead of going to the window.
    expect(c.requests).toHaveLength(1)
    ended.abort(new Error('the turn was cancelled'))
    expect((await second).isError).toBe(true)
    release.resolve(undefined)
    expect((await first).isError).toBeFalsy()
    expect((await callTool(c, 'audio_review', { path: 'audio/sfx/coin.wav', picture: false })).isError).toBeFalsy()
    expect(c.requests.map(request => request.path)).toEqual(['audio/sfx/jump.wav', 'audio/sfx/coin.wav'])
  })

  it('fails at once while no window is connected, and asks the window once one is', async () => {
    const c = await composed()
    c.openWindow({ measurements: JUMP })
    let connected = false
    c.ctx.provide('typertGateway', { hasLiveClient: () => connected } as never)
    const started = performance.now()
    expect(failure(await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' }))).toEqual({ message: NO_WINDOW_MESSAGE, code: 'AUDIO_NO_WINDOW' })
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(c.requests).toEqual([])
    connected = true
    expect((await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' })).isError).toBeFalsy()
    expect(c.requests).toHaveLength(1)
  })

  it('ends a review whose window never answers at the time limit, also without a tool time limit', async () => {
    const c = await composed({ measureTimeoutMs: 50 })
    c.openWindow(() => new Promise<never>(() => {}))
    const result = await callTool(c, 'audio_review', { path: 'audio/sfx/jump.wav' })
    expect(failure(result)).toEqual({
      message: 'No WASD Engine window measured the sound within 0 s. Ask the user to keep WASD Engine\'s window open, then call audio_review again.',
      code: 'AUDIO_NO_WINDOW',
    })
  })
})

/**
 * Write files into the composition's project folder.
 * @param c - the composition.
 * @param files - contents by workspace path.
 */
async function place(c: Composition, files: Readonly<Record<string, string | Uint8Array>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(c.work, path)), { recursive: true })
    await writeFile(join(c.work, path), content)
  }
}

/** Measurements a window answers for a track: its length, loudness, peak, and silence at each end. */
function track(seconds: number, loudness: number, peak: number, lead: number, trail: number): AudioMeasurements {
  const channel = { peak, rms: peak / 4, dcOffset: 0, clipped: 0, nonFinite: 0 }
  return {
    sampleRate: 44_100, channels: 2, seconds, start: 0, end: seconds, peak, rms: peak / 4, loudness,
    leadingSilence: lead, trailingSilence: trail, channelLevels: [channel, channel],
  }
}

/** The tracks the fake window measures, by the path it is asked for. */
const TRACKS: Readonly<Record<string, AudioMeasurements>> = {
  'audio/music/dungeon.mp3': track(120, -18.8, 10 ** (-3.5 / 20), 0.01, 0.01),
  'audio/music/title.mp3': track(75, -12.7, 10 ** (-1.2 / 20), 0.4, 0.73),
}

/** The sounds of the composition's project folder. */
const PROJECT_SOUNDS = Object.fromEntries(Object.entries(PROJECT_FILES).filter(([path]) => path.endsWith('.wav') && !path.startsWith('node_modules/')))

/** The two-hit sound effect of the table tests: 1.03 s, starting 0.09 s late. */
const EAT = toneWav([[0.09, 0], [0.12, 0.5], [0.2, 0], [0.12, 0.5], [0.5, 0]])

/** The table's opening line for a number of measured sounds. */
function heading(c: Composition, count: number): string {
  return `Measured ${String(count)} sound${count === 1 ? '' : 's'} of ${c.work}, as kind, length s, LUFS, peak dBFS, s of silence at the start/end, times of its hits:`
}

const LAST_LINE = 'Pass one sound as path for its spectrum, loop seam, stereo channels, and Godot import.'

function answerTracks(request: AudioMeasureEvent): { measurements: AudioMeasurements } {
  const measurements = TRACKS[request.path]
  if (measurements === undefined) throw Object.assign(new Error(`${request.path} could not be decoded.`), { code: 'AUDIO_UNREADABLE' })
  return { measurements }
}

describe('audio_review with paths', () => {
  it('measures named sounds and whole folders in one table, .wav files on the Host and other formats through the window', async () => {
    const c = await composed()
    await place(c, { 'audio/music/dungeon.mp3': 'ID3', 'audio/music/title.mp3': 'ID3', 'audio/sfx/eat.wav': EAT })
    c.openWindow(answerTracks)
    const result = await callTool(c, 'audio_review', { paths: ['audio/music', 'audio/sfx/eat.wav'] })
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result)).toBe([
      heading(c, 3),
      '1 audio/music/dungeon.mp3 music, 120.0, -18.8, -3.5, 0.01/0.01, -',
      '2 audio/music/title.mp3 music, 75.0, -12.7, -1.2, 0.40/0.73, -',
      // Two 0.12 s bursts at -6 dBFS fill 30 % of the gated 400 ms blocks on average: 10 log10(0.3) below -9.0 LUFS.
      '3 audio/sfx/eat.wav effect, 1.03, -14.3, -6.0, 0.09/0.50, 0.09 0.41',
      'Check:',
      'The 2 music tracks are 6.1 dB apart in loudness.',
      '2 audio/music/title.mp3: 0.40 s of silence at the start and 0.73 s at the end, which a loop plays as a gap.',
      '3 audio/sfx/eat.wav: starts 0.09 s late; cut the start.',
      LAST_LINE,
    ].join('\n'))
    // The window measured the two tracks from their start, one at a time, without a picture or a loop.
    const asked = c.requests.map(request => [request.path, request.start, request.end, request.maxSeconds, request.picture, request.loop])
    expect(asked).toEqual([
      ['audio/music/dungeon.mp3', 0, undefined, 300, false, undefined],
      ['audio/music/title.mp3', 0, undefined, 300, false, undefined],
    ])
    expect(result.content.filter(block => block.type === 'image')).toEqual([])
    expect(c.reveals).toEqual([])
  })

  it('keeps a row for each sound the window cannot measure, and asks no further once no window answers', async () => {
    const c = await composed({ measureTimeoutMs: 50 })
    await place(c, { 'audio/music/dungeon.mp3': 'ID3', 'audio/music/title.mp3': 'ID3', 'audio/sfx/eat.wav': EAT })
    const closed = await callTool(c, 'audio_review', { paths: ['audio/music', 'audio/sfx/eat.wav'] })
    expect(closed.isError, text(closed)).toBeFalsy()
    expect(text(closed)).toBe([
      heading(c, 1),
      '1 audio/music/dungeon.mp3: not measured: no WASD Engine window is open to decode it.',
      '2 audio/music/title.mp3: not measured: no WASD Engine window is open to decode it.',
      '3 audio/sfx/eat.wav effect, 1.03, -14.3, -6.0, 0.09/0.50, 0.09 0.41',
      'Check:',
      '3 audio/sfx/eat.wav: starts 0.09 s late; cut the start.',
      'WASD Engine\'s window decodes the formats other than .wav: ask the user to open it, then pass those paths again.',
      LAST_LINE,
    ].join('\n'))
    // A window that never answers holds the first track until the time limit, and the second is not sent.
    c.openWindow(() => new Promise<never>(() => {}))
    const silent = await callTool(c, 'audio_review', { paths: ['audio/music'] })
    expect(text(silent)).toBe([
      'Measured no sounds of ' + c.work + ':',
      '1 audio/music/dungeon.mp3: No WASD Engine window measured the sound within 0 s. Ask the user to keep WASD Engine\'s window open, then call audio_review again.',
      '2 audio/music/title.mp3: not measured: no WASD Engine window answered.',
      'WASD Engine\'s window decodes the formats other than .wav: ask the user to open it, then pass those paths again.',
    ].join('\n'))
    expect(c.requests.map(request => request.path)).toEqual(['audio/music/dungeon.mp3'])
  })

  it('names each path that holds no sound in its row, keeps a window\'s failure in its sound\'s row, and lists each sound once', async () => {
    const c = await composed()
    await place(c, { 'audio/empty/readme.txt': 'no sounds here', 'audio/sfx/odd.ogg': 'OggS', 'audio/sfx/eat.wav': EAT })
    c.openWindow(answerTracks)
    const result = await callTool(c, 'audio_review', {
      paths: ['audio/sfx/missing.wav', 'audio/notes.txt', 'audio/empty', 'audio/sfx', 'audio/sfx/eat.wav', `${c.work}/audio/sfx/coin.wav`, 'audio/sfx/missing.wav'],
      show: false,
    })
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result)).toBe([
      heading(c, 3),
      '1 audio/sfx/missing.wav: no file or folder at this path.',
      '2 audio/notes.txt: not a WAV, MP3, Ogg, Opus, FLAC, or AIFF file.',
      '3 audio/empty: a folder without sounds.',
      // The project's coin.wav and jump.wav hold silent samples.
      '4 audio/sfx/coin.wav effect, 0.40, silent',
      '5 audio/sfx/eat.wav effect, 1.03, -14.3, -6.0, 0.09/0.50, 0.09 0.41',
      '6 audio/sfx/jump.wav effect, 0.62, silent',
      '7 audio/sfx/odd.ogg: audio/sfx/odd.ogg could not be decoded.',
      'Check:',
      '5 audio/sfx/eat.wav: starts 0.09 s late; cut the start.',
      LAST_LINE,
    ].join('\n'))
    expect(c.requests.map(request => request.path)).toEqual(['audio/sfx/odd.ogg'])
  })

  it('measures the whole project folder by its name, and says when it holds no sound', async () => {
    const c = await composed()
    const whole = text(await callTool(c, 'audio_review', { paths: ['.'] }))
    expect(whole.split('\n').slice(0, 2)).toEqual([heading(c, 4), '1 audio/score.wav music, 45.0, silent'])
    const bare = await compose()
    try {
      for (const path of Object.keys(PROJECT_SOUNDS)) await rm(join(bare.work, path))
      expect(text(await callTool(bare, 'audio_review', { paths: [''] }))).toBe(`Measured no sounds of ${bare.work}:\n1 .: a folder without sounds.`)
    } finally {
      await bare.cleanup()
    }
  })

  it('reports hits, a steady sound, a short sound\'s loudness, clipping, and dialogue without hits', async () => {
    const c = await composed()
    const knock = [[0.03, 0.5], [0.17, 0]] as const
    await place(c, {
      'audio/sfx/blip.wav': toneWav([[0.12, 0.25], [0.1, 0]]),
      'audio/sfx/hum.wav': toneWav([[1, 0.25]]),
      'audio/sfx/rattle.wav': toneWav([...knock, ...knock, ...knock, ...knock, ...knock, ...knock]),
      'audio/sfx/loud.wav': toneWav([[0.5, 1.5], [0.1, 0]]),
      'audio/voice/guard_halt.wav': toneWav([[0.6, 0.25]]),
    })
    const result = await callTool(c, 'audio_review', { paths: ['audio/sfx/blip.wav', 'audio/sfx/hum.wav', 'audio/sfx/rattle.wav', 'audio/sfx/loud.wav', 'audio/voice/guard_halt.wav'] })
    expect(text(result)).toBe([
      heading(c, 5),
      // A 0.12 s tone at -12 dBFS fills 30 % of the one 400 ms block that holds it: 5.2 dB under the tone's -15.0 LUFS.
      '1 audio/sfx/blip.wav effect, 0.22, -20.3, -12.0, 0.00/0.10, 0.00',
      '2 audio/sfx/hum.wav effect, 1.00, -15.0, -12.0, 0.00/0.00, steady',
      // Knocks of 30 ms every 200 ms at -6 dBFS: 15 % of the time at -9.0 LUFS.
      '3 audio/sfx/rattle.wav effect, 1.20, -17.3, -6.0, 0.00/0.17, 6 hits',
      '4 audio/sfx/loud.wav effect, 0.60, -1.8, 0.0, 0.00/0.10, 0.00',
      '5 audio/voice/guard_halt.wav dialogue, 0.60, -15.0, -12.0, 0.00/0.00, -',
      'Check:',
      'The 4 sound effects are 18.5 dB apart in loudness.',
      // A tone at 1.5 times full scale stays at full scale for about a quarter of each cycle on the side the encoder clips.
      '4 audio/sfx/loud.wav: 6500 samples reach full scale and clip; lower its level.',
      LAST_LINE,
    ].join('\n'))
  })

  it('draws the waveforms of the sounds the Host measured in one numbered picture, and says when it draws none', async () => {
    const c = await composed()
    await place(c, { 'audio/music/dungeon.mp3': 'ID3', 'audio/sfx/eat.wav': EAT })
    c.openWindow(answerTracks)
    const drawn = await callTool(c, 'audio_review', { paths: ['audio/music/dungeon.mp3', 'audio/sfx'], picture: true })
    expect(drawn.isError, text(drawn)).toBeFalsy()
    expect(text(drawn).split('\n').at(-1)).toBe(LAST_LINE)
    expect(drawn.content.map(block => block.type)).toEqual(['text', 'image'])
    expect(c.saved).toHaveLength(1)
    expect(c.saved[0]).toMatchObject({ mediaType: 'image/png', name: 'waveforms.png' })
    // One panel for each of the four rows: the track's stays empty, the three .wav files' hold their waveforms.
    const png = Buffer.from(c.saved[0]?.data ?? new Uint8Array())
    const { width, height } = waveformSheetSize(4)
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height])
    const blind = await callTool(c, 'audio_review', { paths: ['audio/sfx/eat.wav'], picture: true }, c.blind)
    expect(text(blind).split('\n').slice(-2)).toEqual(['Your model does not accept images, so no picture was drawn.', LAST_LINE])
    const tracksOnly = await callTool(c, 'audio_review', { paths: ['audio/music'], picture: true })
    expect(text(tracksOnly).split('\n').slice(-2)).toEqual(['No picture was drawn: it shows the waveforms of .wav files, and none was measured.', LAST_LINE])
    expect(tracksOnly.content.map(block => block.type)).toEqual(['text'])
    expect(c.saved).toHaveLength(1)
  })

  it('keeps the first rows the table holds, says when a walk stopped at its caps, and refuses more paths than that', async () => {
    const c = await composed({ maxReviewSounds: 3, maxSounds: 4 })
    const sounds = Object.fromEntries([1, 2, 3, 4, 5].map(number => [`audio/ui/click_${String(number)}.wav`, toneWav([[0.05, 0.25], [0.1, 0]])]))
    await place(c, sounds)
    const result = await callTool(c, 'audio_review', { paths: ['audio/ui'] })
    expect(text(result).split('\n')).toEqual([
      heading(c, 3),
      // A 0.05 s tone fills an eighth of the 400 ms block that holds it: 9.0 dB under the tone's -15.0 LUFS.
      '1 audio/ui/click_1.wav effect, 0.15, -24.1, -12.0, 0.00/0.10, 0.00',
      '2 audio/ui/click_2.wav effect, 0.15, -24.1, -12.0, 0.00/0.10, 0.00',
      '3 audio/ui/click_3.wav effect, 0.15, -24.1, -12.0, 0.00/0.10, 0.00',
      'The table holds the first 3 of 4 sounds; pass the rest, or folders below these, in another call.',
      'A folder holds more folders or sounds than one walk lists, so some sounds are missing; pass folders below it.',
      LAST_LINE,
    ])
    expect(failure(await callTool(c, 'audio_review', { paths: ['a.wav', 'b.wav', 'c.wav', 'd.wav'] }))).toEqual({
      message: 'paths must name 1 to 3 sounds or folders.', code: 'AUDIO_ARGUMENT',
    })
  })

  it('measures the first maxReviewSeconds of a long sound and leaves its end silence out, on the Host and in the window', async () => {
    const c = await composed({ maxReviewSeconds: 1 })
    await place(c, { 'audio/music/loop.wav': toneWav([[2, 0.25]]), 'audio/music/long.mp3': 'ID3' })
    c.openWindow(() => ({ measurements: { ...track(451.2, -16, 0.5, 0.3, 0.01), end: 1 } }))
    const result = await callTool(c, 'audio_review', { paths: ['audio/music'] })
    expect(text(result).split('\n')).toEqual([
      heading(c, 2),
      '1 audio/music/long.mp3 music, 451.2, -16.0, -6.0, 0.30/-, -',
      '2 audio/music/loop.wav music, 2.00, -15.0, -12.0, 0.00/-, -',
      'Check:',
      '1 audio/music/long.mp3: 0.30 s of silence at the start, which a loop plays as a gap.',
      '1 audio/music/long.mp3: the figures cover its first 1.00 s.',
      '2 audio/music/loop.wav: the figures cover its first 1.00 s.',
      LAST_LINE,
    ])
    expect(c.requests.map(request => request.maxSeconds)).toEqual([1])
  })

  it('sends the window a WAV encoding the Host does not decode, and leaves a file past maxPreviewBytes unread', async () => {
    const c = await composed({ maxPreviewBytes: 4000 })
    // Format code 2 is Microsoft ADPCM, which browsers decode.
    await place(c, { 'audio/sfx/adpcm.wav': pcmWav({ code: 2, frames: 1000 }), 'audio/sfx/big.wav': toneWav([[0.1, 0.25]]) })
    c.openWindow(() => ({ measurements: track(0.5, -20, 0.25, 0, 0.1) }))
    const result = await callTool(c, 'audio_review', { paths: ['audio/sfx/adpcm.wav', 'audio/sfx/big.wav'] })
    expect(text(result).split('\n').slice(0, 3)).toEqual([
      heading(c, 1),
      '1 audio/sfx/adpcm.wav effect, 0.50, -20.0, -12.0, 0.00/0.10, -',
      '2 audio/sfx/big.wav: not measured: larger than the 3.9 KB one review reads.',
    ])
    expect(c.requests.map(request => [request.path, request.maxBytes])).toEqual([['audio/sfx/adpcm.wav', 4000]])
  })

  it('keeps the row of a .wav file that does not decode beside the others, and sends it to no window', async () => {
    const c = await composed()
    await place(c, {
      'audio/sfx/eat.wav': EAT,
      // A header of 65,535 channels at 4 GHz, one without channels, and a file that ends before its data chunk.
      'audio/sfx/huge.wav': pcmWav({ channels: 65_535, sampleRate: 4_000_000_000, frames: 0, dataLength: 64 }),
      'audio/sfx/mute.wav': pcmWav({ channels: 0, frames: 10 }),
      'audio/sfx/cut.wav': pcmWav({ frames: 100 }).subarray(0, 36),
    })
    const result = await callTool(c, 'audio_review', { paths: ['audio/sfx/huge.wav', 'audio/sfx/eat.wav', 'audio/sfx/mute.wav', 'audio/sfx/cut.wav'] })
    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result).split('\n')).toEqual([
      heading(c, 1),
      '1 audio/sfx/huge.wav: not measured: it could not be decoded (the file has no usable format chunk before its data).',
      '2 audio/sfx/eat.wav effect, 1.03, -14.3, -6.0, 0.09/0.50, 0.09 0.41',
      '3 audio/sfx/mute.wav: not measured: it could not be decoded (the file has no usable format chunk before its data).',
      '4 audio/sfx/cut.wav: not measured: it could not be decoded (the file has no data chunk).',
      'Check:',
      '2 audio/sfx/eat.wav: starts 0.09 s late; cut the start.',
      LAST_LINE,
    ])
    expect(c.requests).toEqual([])
  })

  it('measures at most maxReviewSeconds of a .wav file and at most maxPreviewBytes of its decoded samples', async () => {
    const c = await composed({ maxReviewSeconds: 1, maxPreviewBytes: 48_000 })
    await place(c, {
      'audio/sfx/exact.wav': toneWav([[1, 0.25]], 8000),
      'audio/sfx/over.wav': toneWav([[1.000125, 0.25]], 8000),
      // 8,000 frames of two channels decode to 64,000 bytes, and 48,000 bytes hold 6,000 of them.
      'audio/sfx/wide.wav': encodeWav16(sine({ frequency: 1000, amplitude: 0.25, seconds: 1, sampleRate: 8000, channels: 2 })),
    })
    const result = await callTool(c, 'audio_review', { paths: ['audio/sfx/exact.wav', 'audio/sfx/over.wav', 'audio/sfx/wide.wav'] })
    expect(text(result).split('\n')).toEqual([
      heading(c, 3),
      '1 audio/sfx/exact.wav effect, 1.00, -15.0, -12.0, 0.00/0.00, steady',
      '2 audio/sfx/over.wav effect, 1.00, -15.0, -12.0, 0.00/-, steady',
      '3 audio/sfx/wide.wav effect, 1.00, -12.0, -12.0, 0.00/-, steady',
      'Check:',
      '2 audio/sfx/over.wav: the figures cover its first 1.00 s.',
      '3 audio/sfx/wide.wav: the figures cover its first 0.75 s.',
      LAST_LINE,
    ])
  })

  it('finds the samples of a .wav file after long chunks before them, and reads samples past its first bytes', async () => {
    const c = await composed()
    const tone = toneWav([[0.25, 0.25]], 8000)
    // A chunk of 70,000 bytes before the format chunk moves the samples past the first 64 KiB the Host reads.
    const tagged = new Bytes().text('RIFF').int(tone.length + 70_000, 4).text('WAVE').text('junk').int(70_000, 4).zeros(70_000).append(tone.subarray(12))
    await place(c, {
      'audio/sfx/tone.wav': tone,
      'audio/sfx/tagged.wav': tagged.bytes,
      // The tone after a second of silence lies past the first 64 KiB of the file.
      'audio/sfx/late.wav': toneWav([[1, 0], [0.5, 0.25]]),
    })
    const result = await callTool(c, 'audio_review', { paths: ['audio/sfx/tone.wav', 'audio/sfx/tagged.wav', 'audio/sfx/late.wav'] })
    expect(text(result).split('\n')).toEqual([
      heading(c, 3),
      // A 0.25 s tone at -12 dBFS fills 62.5 % of the one 400 ms block that holds it: 2.0 dB under the tone's -15.0 LUFS.
      '1 audio/sfx/tone.wav effect, 0.25, -17.1, -12.0, 0.00/0.00, steady',
      '2 audio/sfx/tagged.wav effect, 0.25, -17.1, -12.0, 0.00/0.00, steady',
      '3 audio/sfx/late.wav effect, 1.50, -16.6, -12.0, 1.00/0.00, 0.99',
      'Check:',
      '3 audio/sfx/late.wav: starts 1.00 s late; cut the start.',
      LAST_LINE,
    ])
  })

  it('ends with its call while a window measures a sound, and asks the window nothing more', async () => {
    const c = await composed()
    await place(c, { 'audio/music/dungeon.mp3': 'ID3', 'audio/music/title.mp3': 'ID3' })
    const release = Promise.withResolvers<undefined>()
    c.openWindow(async (request) => {
      await release.promise
      return answerTracks(request)
    })
    const ended = new AbortController()
    const call = callTool(c, 'audio_review', { paths: ['audio/music'] }, c.agent, ended.signal)
    await vi.waitFor(() => { expect(c.requests).toHaveLength(1) })
    ended.abort(new Error('the turn was cancelled'))
    expect((await call).isError).toBe(true)
    release.resolve(undefined)
    // The window's late answer starts no further request.
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(c.requests.map(request => request.path)).toEqual(['audio/music/dungeon.mp3'])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says which folders could not be read', async () => {
    const c = await composed()
    await place(c, { 'extra/a.wav': EAT, 'extra/locked/b.wav': EAT })
    await chmod(join(c.work, 'extra/locked'), 0o000)
    try {
      const result = await callTool(c, 'audio_review', { paths: ['extra', 'extra/locked'] })
      expect(text(result).split('\n')).toEqual([
        heading(c, 1),
        '1 extra/a.wav effect, 1.03, -14.3, -6.0, 0.09/0.50, 0.09 0.41',
        '2 extra/locked: a folder that could not be read.',
        'Check:',
        '1 extra/a.wav: starts 0.09 s late; cut the start.',
        '1 folder could not be read.',
        LAST_LINE,
      ])
    } finally {
      await chmod(join(c.work, 'extra/locked'), 0o755)
    }
  })

  it('refuses path with paths, neither of them, the one-sound options with paths, an empty list, and paths outside the project', async () => {
    const c = await composed()
    c.openWindow({ measurements: JUMP })
    const refusal = async (args: Record<string, unknown>): Promise<{ readonly message: string; readonly code: unknown }> => failure(await callTool(c, 'audio_review', args))
    expect(await refusal({ path: 'audio/sfx/jump.wav', paths: ['audio/sfx'] })).toEqual({ message: 'Pass path or paths, not both.', code: 'AUDIO_ARGUMENT' })
    expect(await refusal({ picture: true })).toEqual({ message: 'Pass path for one sound, or paths for many sounds in one table.', code: 'AUDIO_ARGUMENT' })
    const oneSound = { message: 'start, end, and show go with path; paths measures each sound from its start and opens none.', code: 'AUDIO_ARGUMENT' }
    expect(await refusal({ paths: ['audio/sfx'], start: 0 })).toEqual(oneSound)
    expect(await refusal({ paths: ['audio/sfx'], end: 1 })).toEqual(oneSound)
    expect(await refusal({ paths: ['audio/sfx'], show: true })).toEqual(oneSound)
    expect(await refusal({ paths: [] })).toEqual({ message: 'paths must name 1 to 64 sounds or folders.', code: 'AUDIO_ARGUMENT' })
    expect((await refusal({ paths: ['audio/sfx', '../elsewhere'] })).code).toBe('AUDIO_OUTSIDE_PROJECT')
    expect(c.requests).toEqual([])
  })

  it('renders a stored table again, and refuses a stored value it cannot read', () => {
    // Rendering reads only the value; the definitions need the caps their texts name.
    const review = audioToolDefinitions({ maxReviewSeconds: 300, maxReviewSounds: 64 } as never, {} as never)[1]
    const render = (value: JsonValue): string => (review?.output?.render({}, value) ?? []).map(block => block.type === 'text' ? block.text : '').join('')
    const row = { path: 'audio/hit.wav', kind: 'effect', seconds: 0.5, loudness: -20, peak: 0.5, leadingSilence: 0, trailingSilence: 0.1, clipped: 0 }
    const table = { project: '/games/knight', rows: [{ ...row, hits: [0, 0.1, 0.2, 0.3, 0.4] }], found: 1, truncated: false, unreadable: 0 }
    expect(render({ table, images: [], shown: false })).toBe([
      'Measured 1 sound of /games/knight, as kind, length s, LUFS, peak dBFS, s of silence at the start/end, times of its hits:',
      '1 audio/hit.wav effect, 0.50, -20.0, -6.0, 0.00/0.10, 5 hits',
      LAST_LINE,
    ].join('\n'))
    expect(() => render({ table: { ...table, rows: 'none' }, images: [], shown: false })).toThrow('The stored audio table does not validate.')
    expect(() => render({ images: [], shown: false })).toThrow('The stored audio review holds neither a table nor the measurements of one sound.')
  })
})
