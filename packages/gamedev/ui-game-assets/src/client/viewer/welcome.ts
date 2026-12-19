/**
 * The welcome diorama on a canvas: it draws the scene of welcome-world.ts with soft shadows, frame after frame while
 * the level moves, and once per change while it holds still.
 */
import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace, WebGLRenderer } from 'three'
import { WelcomeWorld, type DioramaPointer } from './welcome-world.ts'

/** How the diorama starts. */
export interface WelcomeDioramaOptions {
  readonly colorScheme: 'light' | 'dark'
  /** Hold the level in its settled pose, for a reader who asks for reduced motion. */
  readonly still: boolean
  /** Called once when the browser takes the canvas's WebGL context away. */
  readonly lost: () => void
}

/** Longest step of one frame in seconds, so a tab that was in the background does not jump ahead. */
const MAX_STEP = 0.1

/** One canvas's diorama. */
export class WelcomeDiorama {
  private readonly renderer: WebGLRenderer
  private readonly world: WelcomeWorld
  private readonly canvas: HTMLCanvasElement
  private readonly lost: () => void
  private still: boolean
  private sized = false
  /** The size the next frame gives the drawing buffer, in CSS pixels, with the device pixels per CSS pixel it draws at. */
  private size: { readonly width: number; readonly height: number; readonly pixelRatio: number } | undefined
  private pending = 0
  private last: number | undefined
  private disposed = false

  /**
   * @param canvas - the canvas to draw into; the diorama sizes its drawing buffer, CSS sizes the element.
   * @param options - the color scheme, whether the level holds still, and the context-loss callback.
   * @throws {Error} when the browser cannot create a WebGL context, or three.js's shaders lack a line the water's code
   * attaches to.
   */
  constructor(canvas: HTMLCanvasElement, options: WelcomeDioramaOptions) {
    // The scene comes first: where it cannot be made, no WebGL context is left behind.
    this.world = new WelcomeWorld(options.colorScheme)
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.localClippingEnabled = true
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    // The water's gel shows the level behind it from a second picture of the level; half the size is sharp enough for it.
    this.renderer.transmissionResolutionScale = 0.5
    this.canvas = canvas
    this.lost = options.lost
    this.still = options.still
    this.world.setStill(options.still)
    canvas.addEventListener('webglcontextlost', this.onLost)
  }

  /**
   * Fit the drawing buffer to the canvas's box. The next frame resizes the buffer right before it draws, since a resized
   * buffer is blank until something draws into it; until then the canvas shows the last picture.
   * @param width - the box's width in CSS pixels.
   * @param height - the box's height in CSS pixels.
   * @param pixelRatio - device pixels per CSS pixel.
   */
  resize(width: number, height: number, pixelRatio: number): void {
    if (this.disposed || width <= 0 || height <= 0) return
    this.size = { width, height, pixelRatio: Math.min(pixelRatio, 2) }
    this.sized = true
    this.requestFrame()
  }

  /**
   * Use a color scheme's lights and editor colors.
   * @param colorScheme - the scheme.
   */
  setColorScheme(colorScheme: 'light' | 'dark'): void {
    this.world.setColorScheme(colorScheme)
    this.requestFrame()
  }

  /**
   * Hold the level still or let it move.
   * @param still - whether the level holds its settled pose.
   */
  setStill(still: boolean): void {
    this.still = still
    this.world.setStill(still)
    this.requestFrame()
  }

  /**
   * Tell the diorama where the pointer is.
   * @param pointer - its place by the canvas, or undefined once nothing reports it.
   */
  setPointer(pointer: DioramaPointer | undefined): void {
    this.world.setPointer(pointer)
    this.requestFrame()
  }

  /** Stop drawing and release the scene and the WebGL context. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.pending)
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.world.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  private readonly onLost = (): void => {
    if (!this.disposed) this.lost()
  }

  private requestFrame(): void {
    if (this.disposed || this.pending !== 0 || !this.sized) return
    this.pending = requestAnimationFrame(this.frame)
  }

  private readonly frame = (now: number): void => {
    this.pending = 0
    if (this.disposed) return
    const size = this.size
    if (size !== undefined) {
      this.size = undefined
      this.renderer.setPixelRatio(size.pixelRatio)
      this.renderer.setSize(size.width, size.height, false)
      this.world.setAspect(size.width / size.height)
    }
    this.world.advance(this.last === undefined ? 0 : Math.min(MAX_STEP, (now - this.last) / 1000))
    this.last = now
    this.renderer.render(this.world.scene, this.world.camera)
    if (!this.still) this.requestFrame()
  }
}
