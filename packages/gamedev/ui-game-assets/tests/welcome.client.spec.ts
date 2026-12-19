// @vitest-environment jsdom
/**
 * The welcome diorama's drawing over a stand-in for three.js's renderer: how it sets the renderer up, that it draws
 * nothing before its canvas has a size and resizes the drawing buffer only right before it draws, a frame after every
 * frame while the level moves and one per change while the level holds still, the longest step of a frame, the report
 * of a lost WebGL context, and disposal.
 */
import { ACESFilmicToneMapping, PCFShadowMap, ShaderLib, SRGBColorSpace } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WelcomeWorld } from '../src/client/viewer/welcome-world.ts'
import { WelcomeDiorama } from '../src/client/viewer/welcome.ts'

const three = vi.hoisted(() => {
  /** A stand-in for three.js's renderer: it records what the diorama asks of it. */
  class FakeRenderer {
    readonly shadowMap = { enabled: false, type: -1 }
    outputColorSpace = ''
    toneMapping = -1
    toneMappingExposure = 0
    localClippingEnabled = false
    transmissionResolutionScale = 1
    readonly calls: unknown[][] = []

    constructor(readonly options: Readonly<Record<string, unknown>>) {
      if (state.fail) throw new Error('Error creating WebGL context.')
      state.renderers.push(this)
    }

    setClearColor(...values: unknown[]): void { this.calls.push(['setClearColor', ...values]) }
    setPixelRatio(...values: unknown[]): void { this.calls.push(['setPixelRatio', ...values]) }
    setSize(...values: unknown[]): void { this.calls.push(['setSize', ...values]) }
    render(...values: unknown[]): void { this.calls.push(['render', ...values]) }
    dispose(): void { this.calls.push(['dispose']) }
    forceContextLoss(): void { this.calls.push(['forceContextLoss']) }

    /** The calls of one method, without the method's name. */
    of(method: string): unknown[][] {
      return this.calls.filter(call => call[0] === method).map(call => call.slice(1))
    }
  }
  const state = { FakeRenderer, renderers: [] as FakeRenderer[], fail: false }
  return state
})

vi.mock('three', async (original) => {
  const actual = await original<typeof import('three')>()
  return { ...actual, WebGLRenderer: three.FakeRenderer }
})

/** The frames the diorama asked the browser for and has not drawn yet, by the id the request returned. */
const frames = new Map<number, FrameRequestCallback>()
let requested = 0

/** Run the frames the diorama waits for, as the browser does at a time in milliseconds. */
function frame(now: number): void {
  const waiting = [...frames.values()]
  frames.clear()
  for (const callback of waiting) callback(now)
}

function mount(still = false): { diorama: WelcomeDiorama; canvas: HTMLCanvasElement; lost: ReturnType<typeof vi.fn<() => void>> } {
  const canvas = document.createElement('canvas')
  const lost = vi.fn<() => void>()
  return { diorama: new WelcomeDiorama(canvas, { colorScheme: 'dark', still, lost }), canvas, lost }
}

/** The stand-in renderer of the diorama a test mounted. */
function renderer(): InstanceType<typeof three.FakeRenderer> {
  const found = three.renderers[0]
  if (found === undefined) throw new Error('no renderer')
  return found
}

beforeEach(() => {
  three.renderers.length = 0
  three.fail = false
  frames.clear()
  requested = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++requested, callback)
    return requested
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('WelcomeDiorama', () => {
  it('draws a transparent picture with shadows, clipped sides, and tone-mapped colors', () => {
    const { canvas } = mount()
    expect(renderer().options).toEqual({ canvas, antialias: true, alpha: true })
    expect(renderer().of('setClearColor')).toEqual([[0x000000, 0]])
    expect(renderer()).toMatchObject({
      outputColorSpace: SRGBColorSpace,
      toneMapping: ACESFilmicToneMapping,
      toneMappingExposure: 1.05,
      localClippingEnabled: true,
      shadowMap: { enabled: true, type: PCFShadowMap },
      // The picture of the level that the water's gel shows through itself is half the size.
      transmissionResolutionScale: 0.5,
    })
  })

  it('throws where the browser offers no WebGL', () => {
    three.fail = true
    expect(() => mount()).toThrow('Error creating WebGL context.')
  })

  it('throws before it makes a renderer where the level\'s scene cannot be made', () => {
    // As after a three.js update that renamed a shader line the water's code attaches to.
    const source = ShaderLib.physical.vertexShader
    ShaderLib.physical.vertexShader = source.replace('#include <begin_vertex>', '')
    try {
      expect(() => mount()).toThrow('#include <begin_vertex>')
    } finally {
      ShaderLib.physical.vertexShader = source
    }
    expect(three.renderers).toEqual([])
  })

  it('draws nothing before its canvas has a size, and then fits the drawing to the box at no more than two device pixels a pixel', () => {
    const aspect = vi.spyOn(WelcomeWorld.prototype, 'setAspect')
    const { diorama } = mount()
    aspect.mockClear()
    diorama.setPointer({ x: 0.2, y: 0.1 })
    diorama.setColorScheme('light')
    diorama.resize(0, 768, 2)
    diorama.resize(600, 0, 2)
    expect(frames.size).toBe(0)
    expect(renderer().of('setSize')).toEqual([])
    expect(aspect).not.toHaveBeenCalled()

    diorama.resize(600, 768, 3)
    expect(frames.size).toBe(1)
    frame(0)
    expect(renderer().of('setPixelRatio')).toEqual([[2]])
    // The canvas keeps the size its style sheet gives it.
    expect(renderer().of('setSize')).toEqual([[600, 768, false]])
    expect(aspect).toHaveBeenCalledExactlyOnceWith(600 / 768)
    diorama.dispose()
  })

  it('resizes the drawing buffer, which resizing blanks, in the frame that draws into it next, to the last size asked for', () => {
    const aspect = vi.spyOn(WelcomeWorld.prototype, 'setAspect')
    const { diorama } = mount(true)
    diorama.resize(600, 768, 2)
    frame(0)
    aspect.mockClear()
    const before = renderer().calls.length
    diorama.resize(640, 768, 2)
    diorama.resize(300, 200, 1)
    expect(renderer().calls).toHaveLength(before)
    expect(aspect).not.toHaveBeenCalled()
    expect(frames.size).toBe(1)
    frame(16)
    expect(renderer().calls.slice(before).map(([method, ...values]) => (method === 'render' ? [method] : [method, ...values]))).toEqual([
      ['setPixelRatio', 1], ['setSize', 300, 200, false], ['render'],
    ])
    expect(aspect).toHaveBeenCalledExactlyOnceWith(1.5)
    // A frame without a new size leaves the drawing buffer as it is.
    diorama.setPointer({ x: 0, y: 0 })
    frame(32)
    expect(renderer().of('setSize')).toEqual([[600, 768, false], [300, 200, false]])
    expect(renderer().of('render')).toHaveLength(3)
    diorama.dispose()
  })

  it('draws frame after frame while the level moves, by the time between frames and at most a tenth of a second', () => {
    const advance = vi.spyOn(WelcomeWorld.prototype, 'advance')
    const { diorama } = mount()
    diorama.resize(600, 768, 2)
    frame(1000)
    frame(1016)
    // The window was in the background for a minute.
    frame(61_016)
    expect(advance.mock.calls.map(([seconds]) => seconds)).toEqual([0, expect.closeTo(0.016, 10), 0.1])
    const drawn = renderer().of('render')
    expect(drawn).toHaveLength(3)
    expect(drawn[0]?.map(value => (value as { type?: string }).type)).toEqual(['Scene', 'PerspectiveCamera'])
    expect(requested).toBe(4)
    expect(frames.size).toBe(1)
    // A pointer that moves between two frames asks for no second frame.
    diorama.setPointer({ x: 0.5, y: 0 })
    diorama.setPointer({ x: 0.6, y: 0 })
    expect(frames.size).toBe(1)
    diorama.dispose()
  })

  it('draws the level that holds still once, and once more for each change', () => {
    const still = vi.spyOn(WelcomeWorld.prototype, 'setStill')
    const pointer = vi.spyOn(WelcomeWorld.prototype, 'setPointer')
    const scheme = vi.spyOn(WelcomeWorld.prototype, 'setColorScheme')
    const { diorama } = mount(true)
    expect(still).toHaveBeenCalledExactlyOnceWith(true)
    diorama.resize(600, 768, 2)
    frame(0)
    expect(renderer().of('render')).toHaveLength(1)
    expect(frames.size).toBe(0)

    diorama.setPointer({ x: 0.5, y: -0.25 })
    diorama.setPointer({ x: 0.6, y: -0.25 })
    expect(pointer.mock.calls).toEqual([[{ x: 0.5, y: -0.25 }], [{ x: 0.6, y: -0.25 }]])
    expect(frames.size).toBe(1)
    frame(500)
    expect(renderer().of('render')).toHaveLength(2)
    expect(frames.size).toBe(0)

    scheme.mockClear()
    diorama.setColorScheme('light')
    expect(scheme).toHaveBeenCalledExactlyOnceWith('light')
    frame(600)
    diorama.setPointer(undefined)
    expect(pointer).toHaveBeenLastCalledWith(undefined)
    frame(700)
    expect(renderer().of('render')).toHaveLength(4)
    expect(frames.size).toBe(0)

    // Once motion is allowed again, every frame asks for the next.
    diorama.setStill(false)
    expect(still).toHaveBeenLastCalledWith(false)
    frame(800)
    frame(816)
    expect(renderer().of('render')).toHaveLength(6)
    expect(frames.size).toBe(1)
    diorama.setStill(true)
    frame(832)
    expect(frames.size).toBe(0)
    diorama.dispose()
  })

  it('reports a WebGL context the browser takes away, until it is disposed', () => {
    const { diorama, canvas, lost } = mount()
    canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(lost).toHaveBeenCalledOnce()
    diorama.dispose()
    canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(lost).toHaveBeenCalledOnce()
  })

  it('stops drawing and releases the scene and the WebGL context when it is disposed', () => {
    const release = vi.spyOn(WelcomeWorld.prototype, 'dispose')
    const { diorama } = mount()
    diorama.resize(600, 768, 2)
    const [waiting] = [...frames.values()]
    diorama.dispose()
    expect(frames.size).toBe(0)
    expect(release).toHaveBeenCalledOnce()
    expect(renderer().calls.slice(-2)).toEqual([['dispose'], ['forceContextLoss']])
    // A frame the browser had already started, later requests, and a second disposal do nothing.
    waiting?.(16)
    diorama.resize(800, 600, 2)
    diorama.setPointer({ x: 0, y: 0 })
    diorama.setStill(true)
    diorama.dispose()
    expect(frames.size).toBe(0)
    expect(renderer().of('render')).toEqual([])
    expect(renderer().of('setSize')).toEqual([])
    expect(renderer().of('dispose')).toHaveLength(1)
    expect(release).toHaveBeenCalledOnce()
  })
})
