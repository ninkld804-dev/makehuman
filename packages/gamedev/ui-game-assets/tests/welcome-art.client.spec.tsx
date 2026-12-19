// @vitest-environment jsdom
/**
 * The welcome step's art over a stand-in for its three.js chunk: the box it draws in, the page area it keeps from
 * dragging the window, the diorama it starts with the introduction's palette and reduced-motion setting, the size it
 * hands on, again when the screen's pixel density changes, and the pointer's place anywhere in the window, and the report
 * to the introduction when the art cannot draw: no WebGL, a lost WebGL context, or a chunk that does not load.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { WelcomeArt, type WelcomeArtProps } from '../src/client/WelcomeArt.tsx'
import css from '../src/client/WelcomeArt.module.css'

const viewer = vi.hoisted(() => {
  /** A stand-in for the diorama: it records what the art asks of it. */
  class FakeDiorama {
    readonly calls: unknown[][] = []

    constructor(readonly canvas: HTMLCanvasElement, readonly options: { colorScheme: string; still: boolean; lost: () => void }) {
      if (state.fail) throw new Error('Error creating WebGL context.')
      state.dioramas.push(this)
    }

    resize(...values: unknown[]): void { this.calls.push(['resize', ...values]) }
    setColorScheme(...values: unknown[]): void { this.calls.push(['setColorScheme', ...values]) }
    setStill(...values: unknown[]): void { this.calls.push(['setStill', ...values]) }
    setPointer(...values: unknown[]): void { this.calls.push(['setPointer', ...values]) }
    dispose(): void { this.calls.push(['dispose']) }
  }
  const state = { FakeDiorama, dioramas: [] as FakeDiorama[], fail: false }
  return state
})

const CHUNK = '../src/client/viewer/index.ts'

vi.mock('../src/client/viewer/index.ts', () => ({ WelcomeDiorama: viewer.FakeDiorama }))

/** The observers the art made of its box's size. */
const observers: { callback: () => void; observed: Element[]; disconnected: boolean }[] = []

/** The queries of the screen's pixel density that the art made, which jsdom does not offer, in order. */
let densities: MediaQueryList[] = []

/** The box's place in the window, which jsdom does not lay out. */
let bounds = { left: 100, top: 50, width: 400, height: 200 }

let context: MockInstance<HTMLCanvasElement['getContext']>

/** What the introduction passes to the art; the art reads none of the standard props every slot occupant also gets. */
type Owner = Pick<WelcomeArtProps, 'className' | 'pointerAreaClassName' | 'colorScheme' | 'reducedMotion' | 'unavailable'>

function props(overrides: Partial<Owner> = {}): WelcomeArtProps {
  const owner: Owner = {
    className: 'art', pointerAreaClassName: 'pointer-area', colorScheme: 'dark', reducedMotion: false, unavailable: vi.fn<() => void>(),
    ...overrides,
  }
  return { ...({} as GlobalStandardProps), ...owner }
}

/** The stand-in diorama of the art a test rendered, once its chunk loaded. */
async function started(): Promise<InstanceType<typeof viewer.FakeDiorama>> {
  await waitFor(() => { expect(viewer.dioramas[0]?.calls.some(call => call[0] === 'resize')).toBe(true) })
  const diorama = viewer.dioramas[0]
  if (diorama === undefined) throw new Error('no diorama')
  return diorama
}

beforeEach(() => {
  viewer.dioramas.length = 0
  viewer.fail = false
  observers.length = 0
  densities = []
  bounds = { left: 100, top: 50, width: 400, height: 200 }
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
  vi.stubGlobal('ResizeObserver', class {
    readonly observed: Element[] = []
    disconnected = false
    constructor(readonly callback: () => void) { observers.push(this) }
    observe(element: Element): void { this.observed.push(element) }
    disconnect(): void { this.disconnected = true }
    unobserve(): void {}
  })
  context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...bounds, x: bounds.left, y: bounds.top, right: bounds.left + bounds.width, bottom: bounds.top + bounds.height, toJSON: () => ({}),
  }))
})

afterEach(() => {
  cleanup()
  // The real chunk, which no test here loads, would ask the canvas for a WebGL context.
  expect(context).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('WelcomeArt', () => {
  it('draws in the introduction\'s box, after an empty element that keeps the page area from dragging the window', async () => {
    const view = render(<WelcomeArt {...props()} />)
    const [area, box] = Array.from(view.container.children)
    expect(view.container.children).toHaveLength(2)
    expect(area?.className).toBe('pointer-area')
    expect(area?.hasAttribute('data-window-drag-exclude')).toBe(true)
    expect(area?.childNodes).toHaveLength(0)
    // Assistive technology skips both.
    expect(area?.getAttribute('aria-hidden')).toBe('true')
    expect(box?.getAttribute('aria-hidden')).toBe('true')
    expect(box?.className.split(' ')).toEqual(['art', css.root])
    // The area covers the box, which needs no mark of its own.
    expect(box?.hasAttribute('data-window-drag-exclude')).toBe(false)
    const canvas = box?.querySelector('canvas')
    expect(canvas?.className).toBe(css.canvas)
    expect((await started()).canvas).toBe(canvas)
  })

  it('starts the diorama with the palette and the reduced-motion setting, and fits it to its box', async () => {
    const view = render(<WelcomeArt {...props({ colorScheme: 'light', reducedMotion: true })} />)
    const diorama = await started()
    expect(diorama.options).toMatchObject({ colorScheme: 'light', still: true })
    expect(diorama.calls).toEqual([['setColorScheme', 'light'], ['setStill', true], ['resize', 400, 200, 2]])
    expect(observers).toHaveLength(1)
    expect(observers[0]?.observed).toEqual([view.container.lastElementChild])

    bounds = { left: 100, top: 50, width: 640, height: 768 }
    act(() => { observers[0]?.callback() })
    expect(diorama.calls.at(-1)).toEqual(['resize', 640, 768, 2])
  })

  it('fits the diorama again when the screen\'s pixel density changes, as on a move to another screen', async () => {
    const view = render(<WelcomeArt {...props()} />)
    const diorama = await started()
    expect(densities.map(query => query.media)).toEqual(['(resolution: 2dppx)'])
    diorama.calls.length = 0
    vi.stubGlobal('devicePixelRatio', 1)
    act(() => { densities[0]?.dispatchEvent(new Event('change')) })
    expect(diorama.calls).toEqual([['resize', 400, 200, 1]])
    vi.stubGlobal('devicePixelRatio', 1.5)
    act(() => { densities[1]?.dispatchEvent(new Event('change')) })
    expect(diorama.calls).toEqual([['resize', 400, 200, 1], ['resize', 400, 200, 1.5]])
    expect(densities.map(query => query.media)).toEqual(['(resolution: 2dppx)', '(resolution: 1dppx)', '(resolution: 1.5dppx)'])
    // Only the query of the current ratio is followed, and none once the art leaves the page.
    act(() => { densities[0]?.dispatchEvent(new Event('change')) })
    expect(diorama.calls).toHaveLength(2)
    view.unmount()
    act(() => { densities[2]?.dispatchEvent(new Event('change')) })
    expect(diorama.calls.filter(call => call[0] === 'resize')).toHaveLength(2)
    expect(densities).toHaveLength(3)
  })

  it('hands a new palette and a new reduced-motion setting to the diorama', async () => {
    const view = render(<WelcomeArt {...props()} />)
    const diorama = await started()
    diorama.calls.length = 0
    view.rerender(<WelcomeArt {...props({ colorScheme: 'light' })} />)
    expect(diorama.calls).toEqual([['setColorScheme', 'light']])
    view.rerender(<WelcomeArt {...props({ colorScheme: 'light', reducedMotion: true })} />)
    expect(diorama.calls).toEqual([['setColorScheme', 'light'], ['setStill', true]])
    expect(viewer.dioramas).toHaveLength(1)
  })

  it('tells the diorama where the pointer is anywhere in the window, by its place relative to the box, and when it leaves the window', async () => {
    const view = render(<WelcomeArt {...props()} />)
    const box = view.container.lastElementChild as HTMLElement
    // The chunk has not loaded yet: there is nothing to tell.
    fireEvent.pointerMove(box, { clientX: 200, clientY: 100 })
    const diorama = await started()
    diorama.calls.length = 0
    // Over the box: from -1 to 1 along both sides, with up as positive.
    fireEvent.pointerMove(box, { clientX: 200, clientY: 100 })
    fireEvent.pointerMove(box, { clientX: 500, clientY: 250 })
    // Beside the box, as over the introduction's copy and its button: left of the box and below it.
    fireEvent.pointerMove(document.body, { clientX: 0, clientY: 300 })
    // A touch, which moves no pointer before it presses.
    fireEvent.pointerDown(document.body, { clientX: 300, clientY: 150 })
    // The pointer leaving the box is no news; the pointer leaving the window is.
    fireEvent.pointerLeave(box)
    expect(diorama.calls).toHaveLength(4)
    fireEvent.pointerLeave(document.documentElement)
    expect(diorama.calls).toEqual([
      ['setPointer', { x: -0.5, y: 0.5 }],
      ['setPointer', { x: 1, y: -1 }],
      ['setPointer', { x: -1.5, y: -1.5 }],
      ['setPointer', { x: 0, y: 0 }],
      ['setPointer', undefined],
    ])
    // A box without a size has no place to report.
    bounds = { left: 100, top: 50, width: 0, height: 0 }
    fireEvent.pointerMove(document.body, { clientX: 200, clientY: 100 })
    expect(diorama.calls).toHaveLength(5)
  })

  it('disposes the diorama and stops watching its box and the pointer when it leaves the page', async () => {
    const view = render(<WelcomeArt {...props()} />)
    const diorama = await started()
    view.unmount()
    expect(diorama.calls.at(-1)).toEqual(['dispose'])
    expect(observers[0]?.disconnected).toBe(true)
    fireEvent.pointerMove(document.body, { clientX: 200, clientY: 100 })
    fireEvent.pointerDown(document.body, { clientX: 200, clientY: 100 })
    fireEvent.pointerLeave(document.documentElement)
    expect(diorama.calls.filter(call => call[0] === 'setPointer')).toEqual([])
  })

  it('starts no diorama when it leaves the page before its chunk loads', async () => {
    const unavailable = vi.fn<() => void>()
    render(<WelcomeArt {...props({ unavailable })} />).unmount()
    await import(CHUNK)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(viewer.dioramas).toEqual([])
    expect(unavailable).not.toHaveBeenCalled()
  })

  it('tells the introduction when the browser offers no WebGL', async () => {
    viewer.fail = true
    const unavailable = vi.fn<() => void>()
    render(<WelcomeArt {...props({ unavailable })} />)
    await waitFor(() => { expect(unavailable).toHaveBeenCalledOnce() })
    expect(viewer.dioramas).toEqual([])
    expect(observers).toEqual([])
  })

  it('tells the introduction, through its latest callback, when the browser takes the WebGL context away', async () => {
    const [first, second] = [vi.fn<() => void>(), vi.fn<() => void>()]
    const view = render(<WelcomeArt {...props({ unavailable: first })} />)
    const diorama = await started()
    view.rerender(<WelcomeArt {...props({ unavailable: second })} />)
    diorama.options.lost()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })

  it('tells the introduction when its chunk does not load, unless it has left the page', async () => {
    // The next import of the chunk fails, as it does when the app's files changed under a running window.
    const load = vi.fn(() => { throw new Error('the chunk did not load') })
    vi.doMock(CHUNK, load)
    vi.resetModules()
    try {
      const [shown, gone] = [vi.fn<() => void>(), vi.fn<() => void>()]
      render(<WelcomeArt {...props({ unavailable: shown })} />)
      await waitFor(() => { expect(shown).toHaveBeenCalledOnce() })
      expect(load).toHaveBeenCalledOnce()
      render(<WelcomeArt {...props({ unavailable: gone })} />).unmount()
      await waitFor(() => { expect(load).toHaveBeenCalledTimes(2) })
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(gone).not.toHaveBeenCalled()
      expect(shown).toHaveBeenCalledOnce()
      expect(viewer.dioramas).toEqual([])
    } finally {
      vi.doMock(CHUNK, () => ({ WelcomeDiorama: viewer.FakeDiorama }))
      vi.resetModules()
    }
  })
})
