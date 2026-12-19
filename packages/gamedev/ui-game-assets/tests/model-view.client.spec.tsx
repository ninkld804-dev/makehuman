// @vitest-environment jsdom
/**
 * The 3D view over a stand-in for its three.js chunk: the size it shows is the rest pose's, as the agent's details give
 * it, also after a clip poses the model and its textures settle; a model that asks for too much memory shows a notice;
 * and the stage stops drawing while the view is off screen and draws again when it shows.
 */
import type { ModelAssetDetails } from '@deepseek-ai/dsh-game-assets/types'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatOf } from '../src/client/formats.ts'
import { ModelView, type ModelViewProps } from '../src/client/ModelView.tsx'

/** A stand-in for the stage: it records what the view asks of it, and whether a clip poses the model. */
class FakeStage {
  posed = false
  readonly visible: boolean[] = []
  /** The pixel ratio of each resize. */
  readonly ratios: number[] = []
  show(): void {}
  setShading(): void {}
  setSkeleton(): void {}
  setPlaying(): void {}
  setClip(index: number | undefined): void { this.posed = index !== undefined }
  setVisible(visible: boolean): void { this.visible.push(visible) }
  resize(_width: number, _height: number, ratio: number): void { this.ratios.push(ratio) }
  requestRender(): void {}
  clock(): undefined { return undefined }
  onClock(): () => void { return () => {} }
  selectBone(): void {}
  setMorph(): void {}
  resetView(): void {}
  seek(): void {}
  setSpeed(): void {}
  dispose(): void {}
}

/** The pixel density queries that the view made, in order. */
let densities: MediaQueryList[] = []

const viewer = vi.hoisted(() => ({
  stages: [] as unknown[],
  settled: Promise.withResolvers<undefined>(),
  tooLarge: false,
  /** A VOX refusal the next load throws: a model too large on a side, or a scene of too many voxels. */
  vox: undefined as 'side' | 'cells' | undefined,
}))

vi.mock('../src/client/viewer/index.ts', () => {
  class ModelTooLargeError extends Error {}
  class VoxModelTooLargeError extends Error {
    constructor(readonly size: { x: number; y: number; z: number }, readonly limit: number) {
      super('too large')
    }
  }
  class VoxWorkTooLargeError extends Error {
    constructor(readonly cells: number, readonly limit: number) {
      super('too many cells')
    }
  }
  /** Details whose bounds show whether the stage's clip posed the model when it was measured. */
  const describeModel = (): ModelAssetDetails => {
    const posed = (viewer.stages.at(-1) as FakeStage | undefined)?.posed === true
    return {
      kind: 'model', format: 'GLB', bytes: 3, min: [0, 0, 0], max: posed ? [9, 9, 9] : [1, 2, 1], triangles: 2, vertices: 4, meshes: 1, nodes: 2,
      materials: [], materialCount: 0, textures: [], textureCount: 0, bones: [], boneCount: 0,
      animations: [{ name: 'Wave', seconds: 1, tracks: 1, targets: ['Arm'], targetCount: 1 }], morphTargets: [], missing: [],
    }
  }
  return {
    ModelTooLargeError,
    VoxModelTooLargeError,
    VoxWorkTooLargeError,
    ModelStage: class extends FakeStage {
      constructor() {
        super()
        viewer.stages.push(this)
      }
    },
    loadModel: async () => {
      if (viewer.tooLarge) throw new ModelTooLargeError('too large')
      if (viewer.vox === 'side') throw new VoxModelTooLargeError({ x: 300, y: 2, z: 1024 }, 256)
      if (viewer.vox === 'cells') throw new VoxWorkTooLargeError(Number.POSITIVE_INFINITY, 16_777_216)
      return { root: {}, animations: [{ name: 'Wave', duration: 1 }], stats: { triangles: 2, vertices: 4 }, missing: [], settled: viewer.settled.promise, textureName: () => '', dispose: () => {} }
    },
    describeModel,
    morphTargetsOf: () => [],
  }
})

const t = ((key: string, params?: Readonly<Record<string, unknown>>) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`)) as ModelViewProps['t']

function props(overrides: Partial<ModelViewProps> = {}): ModelViewProps {
  const format = formatOf('robot.glb')
  if (format === undefined) throw new Error('no format')
  return {
    asset: { path: 'models/robot.glb', name: 'robot.glb', folder: 'models', format },
    file: { data: new Uint8Array([1, 2, 3]), version: 'v1' },
    relatedUrl: () => undefined,
    maxBytes: 1024,
    maxDecodedPixels: 8192 * 8192,
    visible: true,
    t,
    ...overrides,
  }
}

beforeEach(() => {
  viewer.stages.length = 0
  viewer.settled = Promise.withResolvers<undefined>()
  viewer.tooLarge = false
  viewer.vox = undefined
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  densities = []
  vi.stubGlobal('devicePixelRatio', 2)
  vi.stubGlobal('matchMedia', (media: string): MediaQueryList => {
    const events = new EventTarget()
    const query: MediaQueryList = {
      media, matches: true, onchange: null,
      // oxlint-disable-next-line typescript/no-deprecated -- The platform interface requires both legacy members.
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
    }
    densities.push(query)
    return query
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ModelView', () => {
  it('shows the size of the rest pose while a clip plays, also after the model\'s textures settle', async () => {
    render(<ModelView {...props()} />)
    const details = await screen.findByRole('button', { name: 'details.title' })
    await waitFor(() => { expect(details.hasAttribute('disabled')).toBe(false) })
    fireEvent.click(details)
    // The first clip plays, which poses the model, and the size stays the rest pose's.
    expect((viewer.stages[0] as FakeStage).posed).toBe(true)
    expect(screen.getByText('1 × 2 × 1')).toBeTruthy()
    await act(async () => {
      viewer.settled.resolve(undefined)
      await viewer.settled.promise
    })
    expect(screen.getByText('1 × 2 × 1')).toBeTruthy()
    expect(screen.queryByText('9 × 9 × 9')).toBeNull()
  })

  it('measures the stage again at the new pixel ratio when the window moves to a screen of another density', async () => {
    render(<ModelView {...props()} />)
    await waitFor(() => { expect(viewer.stages).toHaveLength(1) })
    const stage = viewer.stages[0] as FakeStage
    await waitFor(() => { expect(stage.ratios).toEqual([2]) })
    expect(densities.map(query => query.media)).toEqual(['(resolution: 2dppx)'])
    vi.stubGlobal('devicePixelRatio', 1)
    act(() => { densities[0]?.dispatchEvent(new Event('change')) })
    expect(stage.ratios).toEqual([2, 1])
    expect(densities.map(query => query.media)).toEqual(['(resolution: 2dppx)', '(resolution: 1dppx)'])
  })

  it('stops drawing while the view is off screen, and draws again when it shows', async () => {
    const view = render(<ModelView {...props()} />)
    await waitFor(() => { expect(viewer.stages).toHaveLength(1) })
    const stage = viewer.stages[0] as FakeStage
    await waitFor(() => { expect(stage.visible).toEqual([true]) })
    view.rerender(<ModelView {...props({ visible: false })} />)
    view.rerender(<ModelView {...props({ visible: true })} />)
    expect(stage.visible).toEqual([true, false, true])
  })

  it('shows a notice for a model that asks for more memory than the viewer sets aside', async () => {
    viewer.tooLarge = true
    render(<ModelView {...props()} />)
    expect((await screen.findByRole('alert')).textContent).toBe('viewer.modelTooLarge {"limit":"1.0KB"}')
  })

  it('shows a notice for a VOX model larger than MagicaVoxel makes, and for a scene that places too many voxels', async () => {
    viewer.vox = 'side'
    const view = render(<ModelView {...props()} />)
    expect((await screen.findByRole('alert')).textContent).toBe('viewer.voxTooLarge {"x":"300","y":"2","z":"1,024","limit":"256"}')
    view.unmount()
    viewer.vox = 'cells'
    render(<ModelView {...props()} />)
    expect((await screen.findByRole('alert')).textContent).toBe('viewer.voxTooMuch {"limit":"16,777,216"}')
  })
})
