/**
 * The page side of the WASD Multiplayer add-on's Web voice chat, `window.__wasdVoice`, which
 * `addon/wasd_multiplayer/internal/voice_web.gd` installs, in a stand-in browser: when voice goes off, and on again,
 * while the browser still asks about the microphone or loads the capture module, the older start's late answer stops
 * the microphone it was granted and leaves the newer start's microphone, capture, and encoder alone; a speaker whose
 * decoder failed keeps its gain and pan; the encoder's settings; the open microphone's held-back start of a talk spurt;
 * and voice resampled across blocks between 48 kHz and an AudioContext at another rate.
 */
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const SOURCE = readFileSync(new URL('../addon/wasd_multiplayer/internal/voice_web.gd', import.meta.url), 'utf8')
const SHIM = /const _SHIM := """\n([\s\S]*?)\n"""/.exec(SOURCE)?.[1]

/** A browser call that the test answers. */
interface Pending<T> {
  resolve(value: T): void
  reject(error: Error): void
}

/** A microphone track; it records whether it was stopped. */
class FakeTrack {
  stopped = false
  stop(): void { this.stopped = true }
  getSettings(): Record<string, string> { return { echoCancellation: 'all' } }
  addEventListener(): void {}
}

/** A microphone stream that the browser grants. */
class FakeStream {
  readonly track = new FakeTrack()
  getTracks(): FakeTrack[] { return [this.track] }
  getAudioTracks(): FakeTrack[] { return [this.track] }
}

/** A Web Audio parameter; it takes the value it was last sent at once. */
class FakeParam {
  value = 1
  setTargetAtTime(target: number): void { this.value = target }
}

/** A Web Audio node of any kind. */
class FakeNode {
  readonly gain = new FakeParam()
  readonly pan = new FakeParam()
  readonly port = { onmessage: null, postMessage: (): void => {} }
  /** What a ScriptProcessorNode calls with each block of the microphone's samples. */
  onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null = null
  connect(): void {}
  disconnect(): void {}
}

/** An AudioBuffer: one channel of samples at a rate. */
class FakeBuffer {
  readonly data: Float32Array
  constructor(_channels: number, readonly length: number, readonly sampleRate: number) { this.data = new Float32Array(length) }
  get duration(): number { return this.length / this.sampleRate }
  copyToChannel(source: Float32Array): void { this.data.set(source) }
}

/** A buffer the page started, and when, in the AudioContext's seconds. */
interface Started {
  readonly buffer: FakeBuffer
  readonly when: number
}

/** An AudioData the page made for the encoder: the samples it holds, and its timestamp in microseconds. */
class FakeAudioData {
  readonly data: Float32Array
  readonly timestamp: number
  constructor(init: { data: Float32Array; timestamp: number }) {
    this.data = Float32Array.from(init.data)
    this.timestamp = init.timestamp
  }
  close(): void {}
}

/** A speaker of the page: the gain and pan nodes its voice plays through. */
interface Speaker {
  readonly gain: FakeNode
  readonly pan: FakeNode | null
}

/** The parts of `window.__wasdVoice` that these tests drive and read. */
interface VoiceShim {
  readonly state: string
  readonly mic: string
  readonly stream: FakeStream | null
  readonly speakers: Readonly<Record<string, Speaker>>
  /** The microphone's capture node. */
  readonly node: FakeNode | null
  start(): void
  stop(): void
  /** Sets how the microphone sends: "off", "on", or "vad" (the open microphone); returns the packets made since. */
  poll(mode: string): ArrayBuffer
  /** Packets that arrived: each a speaker and the packet in Base64. */
  receiveMany(list: readonly (readonly [number, string])[]): void
  /** Each speaker's gain and pan. */
  mix(list: readonly (readonly [number, number, number])[]): void
}

/** An Opus decoder that the page made. */
interface Decoder {
  readonly state: string
  /** The chunks it was given, in order. */
  readonly decoded: readonly object[]
  /** Fails, as WebCodecs fails a decoder on a damaged packet: it closes and calls the page's error callback. */
  fail(): void
  /** Hands the page one decoded frame of mono samples at a rate, as WebCodecs' output does. */
  emit(samples: Float32Array, sampleRate: number): void
}

/** A page running the shim, and what its browser was asked for. */
interface Page {
  readonly voice: VoiceShim
  /** getUserMedia calls, in order. */
  readonly asks: Pending<FakeStream>[]
  /** Loads of the capture module, in order. */
  readonly modules: Pending<undefined>[]
  /** Each AudioContext the page made, with the microphone streams it took in. */
  readonly contexts: { readonly captured: FakeStream[] }[]
  /** The AudioContext of each capture node the page made. */
  readonly captures: object[]
  /** The state of each Opus encoder the page made. */
  readonly encoders: { readonly state: string }[]
  /** The configurations the page asked the encoder about, in order. */
  readonly configs: object[]
  /** The audio the page encoded, in order. */
  readonly encoded: FakeAudioData[]
  /** Each Opus decoder the page made, in order. */
  readonly decoders: Decoder[]
  /** The buffers the page played, in order. */
  readonly started: Started[]
}

/**
 * Runs the shim in a stand-in browser.
 * @param worklet - whether the browser has AudioWorklet, whose capture module loads asynchronously.
 * @param sampleRate - the rate of the browser's AudioContexts, that of its output device.
 * @returns the page.
 */
function openPage(worklet: boolean, sampleRate = 48000): Page {
  if (SHIM === undefined || SHIM.includes('\\')) throw new Error('voice_web.gd holds no _SHIM that the page runs as written')
  const asks: Pending<FakeStream>[] = []
  const modules: Pending<undefined>[] = []
  const contexts: { readonly captured: FakeStream[] }[] = []
  const captures: object[] = []
  const encoders: { state: string }[] = []
  const configs: object[] = []
  const encoded: FakeAudioData[] = []
  const decoders: Decoder[] = []
  const started: Started[] = []
  const ask = <T>(list: Pending<T>[]): Promise<T> => new Promise<T>((resolve, reject) => { list.push({ resolve, reject }) })
  class FakeContext {
    state = 'running'
    readonly sampleRate = sampleRate
    readonly currentTime = 0
    readonly destination = new FakeNode()
    readonly captured: FakeStream[] = []
    readonly audioWorklet = worklet ? { addModule: (): Promise<undefined> => ask(modules) } : undefined
    constructor() { contexts.push(this) }
    createGain(): FakeNode { return new FakeNode() }
    createStereoPanner(): FakeNode { return new FakeNode() }
    createBuffer(channels: number, length: number, rate: number): FakeBuffer { return new FakeBuffer(channels, length, rate) }
    createBufferSource(): object {
      const source = { buffer: null as FakeBuffer | null, connect: (): void => {}, start: (when: number): void => {
        if (source.buffer !== null) started.push({ buffer: source.buffer, when })
      } }
      return source
    }
    createMediaStreamSource(stream: FakeStream): FakeNode {
      this.captured.push(stream)
      return new FakeNode()
    }
    createScriptProcessor(): FakeNode {
      captures.push(this)
      return new FakeNode()
    }
    resume(): Promise<void> { return Promise.resolve() }
    close(): Promise<void> {
      this.state = 'closed'
      return Promise.resolve()
    }
  }
  class FakeWorkletNode extends FakeNode {
    constructor(context: object) {
      super()
      captures.push(context)
    }
  }
  class FakeEncoder {
    state = 'unconfigured'
    static isConfigSupported(config: object): Promise<{ supported: boolean; config: object }> {
      configs.push(config)
      return Promise.resolve({ supported: true, config })
    }
    constructor() { encoders.push(this) }
    configure(): void { this.state = 'configured' }
    close(): void { this.state = 'closed' }
    flush(): Promise<void> { return Promise.resolve() }
    encode(data: FakeAudioData): void { encoded.push(data) }
  }
  class FakeDecoder implements Decoder {
    state = 'unconfigured'
    readonly decoded: object[] = []
    static isConfigSupported(): Promise<{ supported: boolean }> {
      return Promise.resolve({ supported: true })
    }
    constructor(private readonly callbacks: { output(audio: object): void; error(): void }) { decoders.push(this) }
    configure(): void { this.state = 'configured' }
    decode(chunk: object): void { this.decoded.push(chunk) }
    close(): void { this.state = 'closed' }
    fail(): void {
      this.state = 'closed'
      this.callbacks.error()
    }
    emit(samples: Float32Array, rate: number): void {
      this.callbacks.output({
        numberOfFrames: samples.length,
        sampleRate: rate,
        format: 'f32-planar',
        copyTo: (destination: Float32Array): void => { destination.set(samples) },
        close: (): void => {},
      })
    }
  }
  const sandbox: Record<string, unknown> & { __wasdVoice?: VoiceShim } = {
    AudioContext: FakeContext,
    AudioWorkletNode: FakeWorkletNode,
    AudioEncoder: FakeEncoder,
    AudioDecoder: FakeDecoder,
    atob: (text: string): string => Buffer.from(text, 'base64').toString('latin1'),
    AudioData: FakeAudioData,
    // Constructors that the page checks for, or makes without reading back.
    EncodedAudioChunk: function EncodedAudioChunk(): void {},
    Blob: function Blob(): void {},
    URL: { createObjectURL: (): string => 'blob:capture', revokeObjectURL: (): void => {} },
    document: {},
    navigator: { mediaDevices: { getUserMedia: (): Promise<FakeStream> => ask(asks) } },
    performance: { now: (): number => 0 },
    addEventListener: (): void => {},
  }
  sandbox.window = sandbox
  runInNewContext(SHIM, sandbox)
  const voice = sandbox.__wasdVoice
  if (voice === undefined) throw new Error('the shim installed no window.__wasdVoice')
  return { voice, asks, modules, contexts, captures, encoders, configs, encoded, decoders, started }
}

/** Lets the page's pending promise callbacks run. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setImmediate(resolve) })
}

/** Starts voice, turns it off while the browser asks about the microphone, and starts it again. */
async function offAndOnWhileAsked(page: Page): Promise<void> {
  page.voice.start()
  await settle()
  page.voice.stop()
  page.voice.start()
  await settle()
  expect(page.asks).toHaveLength(2)
}

describe('the Web voice chat page when voice goes off and on again while a start waits on the browser', () => {
  it.each([
    ['the older start', [0, 1]],
    ['the newer start', [1, 0]],
  ] as const)('stops the microphone granted to the older start, with %s granted first, and keeps the newer one', async (_first, order) => {
    const page = openPage(false)
    await offAndOnWhileAsked(page)
    const streams = [new FakeStream(), new FakeStream()]
    for (const index of order) {
      page.asks[index]?.resolve(streams[index] ?? new FakeStream())
      await settle()
    }
    const [older, newer] = streams
    expect(older?.track.stopped).toBe(true)
    expect(newer?.track.stopped).toBe(false)
    expect(page.voice.state).toBe('on')
    expect(page.voice.stream).toBe(newer)
    expect(page.contexts.map(context => context.captured)).toEqual([[], [newer]])
    expect(page.captures).toEqual([page.contexts[1]])
    expect(page.encoders.map(encoder => encoder.state)).toEqual(['configured'])
    page.voice.stop()
    expect(newer?.track.stopped).toBe(true)
  })

  it('leaves the newer start alone when the browser refuses the older one', async () => {
    const page = openPage(false)
    await offAndOnWhileAsked(page)
    const newer = new FakeStream()
    page.asks[1]?.resolve(newer)
    await settle()
    page.asks[0]?.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))
    await settle()
    expect(page.voice.state).toBe('on')
    expect(page.voice.mic).toBe('')
    expect(newer.track.stopped).toBe(false)
    expect(page.encoders.map(encoder => encoder.state)).toEqual(['configured'])
  })

  it('adds no capture for an older start whose capture module loads after voice went off and on again', async () => {
    const page = openPage(true)
    page.voice.start()
    await settle()
    const older = new FakeStream()
    page.asks[0]?.resolve(older)
    await settle()
    expect(page.modules).toHaveLength(1)
    page.voice.stop()
    page.voice.start()
    await settle()
    page.asks[1]?.resolve(new FakeStream())
    await settle()
    page.modules[0]?.resolve(undefined)
    await settle()
    page.modules[1]?.resolve(undefined)
    await settle()
    expect(older.track.stopped).toBe(true)
    expect(page.voice.state).toBe('on')
    expect(page.captures).toEqual([page.contexts[1]])
    expect(page.encoders.map(encoder => encoder.state)).toEqual(['configured'])
  })
})

describe('the Web voice chat page when a speaker\'s decoder fails', () => {
  it('keeps the speaker\'s gain and pan, which GDScript sends only when they change, and decodes with a new decoder', async () => {
    const page = openPage(false)
    page.voice.start()
    await settle()
    page.voice.mix([[5, 0.25, -0.5]])
    page.voice.receiveMany([[5, 'AAE=']])
    const speaker = page.voice.speakers['5']
    page.decoders[0]?.fail()
    page.voice.receiveMany([[5, 'AAE=']])
    expect(page.voice.speakers['5']).toBe(speaker)
    expect([speaker?.gain.gain.value, speaker?.pan?.pan.value]).toEqual([0.25, -0.5])
    expect(page.decoders.map(decoder => [decoder.state, decoder.decoded.length])).toEqual([['closed', 1], ['configured', 1]])
    // A speaker that has a mix but no packet yet has no decoder to close.
    page.voice.mix([[6, 1, 0]])
    page.voice.stop()
    expect(Object.keys(page.voice.speakers)).toEqual([])
    expect(page.decoders.map(decoder => decoder.state)).toEqual(['closed', 'closed'])
  })
})

/** A 1 kHz sine of amplitude 0.5 at [rate], [count] samples from sample [from]. */
function sine(rate: number, from: number, count: number): Float32Array {
  return Float32Array.from({ length: count }, (_value, index) => 0.5 * Math.sin(2 * Math.PI * 1000 * (from + index) / rate))
}

/** The largest step between neighbouring samples: about 0.071 for a 1 kHz sine of amplitude 0.5 at 44.1 kHz, more at a seam. */
function largestStep(samples: Float32Array): number {
  let largest = 0
  for (let index = 1; index < samples.length; index++) {
    largest = Math.max(largest, Math.abs((samples[index] ?? 0) - (samples[index - 1] ?? 0)))
  }
  return largest
}

/** Starts voice and grants the microphone. */
async function talking(page: Page): Promise<void> {
  page.voice.start()
  await settle()
  page.asks[0]?.resolve(new FakeStream())
  await settle()
  expect(page.voice.state).toBe('on')
}

describe('the Web voice chat page\'s encoder', () => {
  it('encodes Opus for speech at 32 kbit/s, which keeps the full band with in-band FEC, at Opus\'s default complexity', async () => {
    const page = openPage(false)
    await talking(page)
    expect(page.configs[0]).toEqual({
      codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 32000,
      opus: { frameDuration: 40000, complexity: 9, application: 'voip', signal: 'voice', usedtx: true, useinbandfec: true, packetlossperc: 10 },
    })
  })
})

describe('the Web voice chat page\'s open microphone', () => {
  /** Captures one 20 ms chunk at 48 kHz whose samples all hold [value]. */
  function chunk(page: Page, value: number): void {
    const samples = new Float32Array(960).fill(value)
    page.voice.node?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } })
  }

  it('sends the two chunks it held back before the chunk whose level opened it, and none from before a mute or in push-to-talk', async () => {
    const page = openPage(false)
    await talking(page)
    page.voice.poll('vad')
    // Quiet chunks, below the open microphone's level, then speech.
    for (const value of [0.001, 0.002, 0.003]) chunk(page, value)
    chunk(page, 0.5)
    chunk(page, 0.4)
    const spurt = page.encoded.map(data => [data.data[0], data.timestamp])
    // A mute in between drops what the open microphone held back.
    page.voice.poll('off')
    page.voice.poll('vad')
    page.encoded.length = 0
    chunk(page, 0.3)
    const afterMute = page.encoded.map(data => data.data[0])
    // Push-to-talk sends from the press only.
    page.voice.poll('off')
    chunk(page, 0.004)
    page.voice.poll('on')
    page.encoded.length = 0
    chunk(page, 0.005)
    expect({ spurt, afterMute, pushToTalk: page.encoded.map(data => data.data[0]) }).toEqual({
      spurt: [[0.002, 0], [0.003, 20000], [0.5, 40000], [0.4, 60000]].map(([value, at]) => [Math.fround(value ?? 0), at]),
      afterMute: [Math.fround(0.3)],
      pushToTalk: [Math.fround(0.005)],
    })
  })

  it('resamples a 44.1 kHz microphone to 48 kHz across its blocks, without a seam', async () => {
    const page = openPage(false, 44100)
    await talking(page)
    page.voice.poll('on')
    for (let block = 0; block < 20; block++) {
      const samples = sine(44100, block * 1024, 1024)
      page.voice.node?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } })
    }
    const sent = new Float32Array(page.encoded.length * 960)
    page.encoded.forEach((data, index) => { sent.set(data.data, index * 960) })
    // 20 blocks of 1024 at 44.1 kHz make 22,292 samples at 48 kHz: 23 whole chunks of 960. The resampler runs two
    // samples at 44.1 kHz late, and its first few samples start from silence.
    expect(page.encoded).toHaveLength(23)
    const ideal = sine(48000, -2 * 48000 / 44100, sent.length)
    const error = Math.max(...sent.subarray(8).map((value, index) => Math.abs(value - (ideal[index + 8] ?? 0))))
    expect(error).toBeLessThan(0.001)
  })
})

describe('the Web voice chat page\'s playback', () => {
  it('plays a speaker\'s 48 kHz voice in an AudioContext at 44.1 kHz in buffers at that rate, back to back without a seam', async () => {
    const page = openPage(false, 44100)
    await talking(page)
    page.voice.receiveMany([[5, 'AAE=']])
    for (let frame = 0; frame < 5; frame++) page.decoders[0]?.emit(sine(48000, frame * 1920, 1920), 48000)
    expect(page.started.map(entry => entry.buffer.sampleRate)).toEqual([44100, 44100, 44100, 44100, 44100])
    // Each buffer starts where the one before it ends, and together they hold 5 frames of 40 ms at 44.1 kHz, give or
    // take the sample that the resampler's position rounds to.
    const firstFrame = Math.round((page.started[0]?.when ?? 0) * 44100)
    let end = firstFrame
    for (const entry of page.started) {
      expect(entry.when * 44100).toBeCloseTo(end, 6)
      end += entry.buffer.length
    }
    expect(Math.abs(end - firstFrame - 5 * 1764)).toBeLessThanOrEqual(1)
    const played = new Float32Array(end - firstFrame)
    let at = 0
    for (const entry of page.started) {
      played.set(entry.buffer.data, at)
      at += entry.buffer.length
    }
    expect(largestStep(played.subarray(4))).toBeLessThan(0.075)
  })

  it('plays a speaker\'s voice in an AudioContext at 48 kHz as decoded', async () => {
    const page = openPage(false)
    await talking(page)
    page.voice.receiveMany([[5, 'AAE=']])
    const frame = sine(48000, 0, 1920)
    page.decoders[0]?.emit(frame, 48000)
    expect(page.started.map(entry => [entry.buffer.sampleRate, entry.buffer.length])).toEqual([[48000, 1920]])
    expect(Buffer.compare(Buffer.from(page.started[0]?.buffer.data.buffer ?? new ArrayBuffer(0)), Buffer.from(frame.buffer))).toBe(0)
  })
})
