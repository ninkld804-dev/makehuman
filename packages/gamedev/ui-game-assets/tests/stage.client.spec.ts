// @vitest-environment jsdom
/**
 * The 3D view's stage over stand-ins for three.js's renderer and environment generator: it resizes its drawing buffer
 * only in the frame that draws into it next, to the last size asked for, keeps a size asked for while it is hidden for
 * the frame after it shows again, and frames a model the reader has not moved again for the new size.
 */
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadedModel } from '../src/client/viewer/model.ts'
import { ModelStage } from '../src/client/viewer/stage.ts'

const three = vi.hoisted(() => {
  /** A stand-in for three.js's renderer: it records what the stage asks of it. */
  class FakeRenderer {
    outputColorSpace = ''
    toneMapping = -1
    readonly calls: unknown[][] = []

    constructor() {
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
  const state = { FakeRenderer, renderers: [] as FakeRenderer[] }
  return state
})

vi.mock('three', async (original) => {
  const actual = await original<typeof import('three')>()
  /** A stand-in for the generator of the room's environment map, which needs WebGL. */
  class FakeGenerator {
    fromScene(): { texture: InstanceType<typeof actual.Texture> } {
      return { texture: new actual.Texture() }
    }

    dispose(): void {
      this.fromScene = () => { throw new Error('disposed') }
    }
  }
  return { ...actual, WebGLRenderer: three.FakeRenderer, PMREMGenerator: FakeGenerator }
})

/** The frames the stages asked the browser for and have not drawn yet, by the id the request returned. */
const frames = new Map<number, FrameRequestCallback>()
let requested = 0

/** Run the frames the stages wait for, as the browser does at a time in milliseconds. */
function frame(now: number): void {
  const waiting = [...frames.values()]
  frames.clear()
  for (const callback of waiting) callback(now)
}

/** The stand-in renderer of the stage a test made, in the order the test made them. */
function renderer(index = 0): InstanceType<typeof three.FakeRenderer> {
  const found = three.renderers[index]
  if (found === undefined) throw new Error('no renderer')
  return found
}

/** The camera of a renderer's last drawn frame. */
function camera(index = 0): PerspectiveCamera {
  const drawn = renderer(index).of('render').at(-1)?.[1]
  if (!(drawn instanceof PerspectiveCamera)) throw new Error('nothing drawn')
  return drawn
}

/** The method names of a renderer's calls since a count of them, with the size calls' values. */
function since(index: number, count: number): unknown[][] {
  return renderer(index).calls.slice(count).map(([method, ...values]) => (method === 'render' ? [method] : [method, ...values]))
}

/** A box model, twice as wide as it is tall and deep. */
function box(): LoadedModel {
  const root = new Mesh(new BoxGeometry(2, 1, 1), new MeshBasicMaterial())
  return {
    root, animations: [], stats: { triangles: 12, vertices: 24 }, missing: [], settled: Promise.resolve(), textureName: () => '',
    dispose: () => {
      root.geometry.dispose()
      root.material.dispose()
    },
  }
}

beforeEach(() => {
  three.renderers.length = 0
  frames.clear()
  requested = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++requested, callback)
    return requested
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ModelStage', () => {
  it('resizes the drawing buffer, which resizing blanks, in the frame that draws into it next, to the last size asked for', () => {
    const stage = new ModelStage(document.createElement('canvas'))
    const before = renderer().calls.length
    stage.resize(600, 400, 2)
    stage.resize(0, 400, 2)
    stage.resize(300, 200, 1)
    expect(renderer().calls).toHaveLength(before)
    expect(frames.size).toBe(1)
    frame(16)
    expect(since(0, before)).toEqual([['setPixelRatio', 1], ['setSize', 300, 200, false], ['render']])
    expect(camera().aspect).toBe(1.5)
    // A frame without a new size leaves the drawing buffer as it is.
    stage.setShading('solid')
    frame(32)
    expect(renderer().of('setSize')).toEqual([[300, 200, false]])
    expect(renderer().of('render')).toHaveLength(2)
    // A hidden stage draws nothing, and the size asked for meanwhile waits for the frame after it shows again.
    stage.setVisible(false)
    stage.resize(640, 480, 2)
    expect(frames.size).toBe(0)
    stage.setVisible(true)
    frame(48)
    expect(renderer().of('setSize').at(-1)).toEqual([640, 480, false])
    expect(renderer().of('render')).toHaveLength(3)
    stage.dispose()
  })

  it('frames a model the reader has not moved again for the new size, in the frame that draws it', () => {
    const sized = new ModelStage(document.createElement('canvas'))
    sized.resize(200, 400, 1)
    frame(0)
    sized.show(box(), false)
    frame(16)
    const framed = camera(0).position.clone()

    const resized = new ModelStage(document.createElement('canvas'))
    resized.show(box(), false)
    frame(32)
    const square = camera(1).position.clone()
    resized.resize(200, 400, 1)
    expect(camera(1).position).toEqual(square)
    frame(48)
    expect(camera(1).aspect).toBe(0.5)
    // A tall picture shows the model from farther away than a square one, as far as when it had that size first.
    expect(camera(1).position.length()).toBeGreaterThan(square.length())
    expect(camera(1).position.distanceTo(framed)).toBeLessThan(1e-9)
    sized.dispose()
    resized.dispose()
  })
})
