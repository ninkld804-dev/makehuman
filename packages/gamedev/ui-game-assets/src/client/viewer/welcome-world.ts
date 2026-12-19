/**
 * The welcome diorama's scene: a game level on a floating island, drawn as a game under construction. Left of a slanted
 * line across the view the level shows finished; right of it the same parts show as a blockout, gray shapes with their
 * triangles and collision boxes, as a game editor shows a level before its art is in. An editor's ground grid, camera
 * marker, patrol path, selection box, and move handles surround the level. The parts appear one after another as a
 * blockout, then the finished side sweeps in from the left. Afterwards the level idles and turns a little toward the
 * pointer, the line follows the pointer, both also while the pointer is beside the picture, and the selection moves
 * to the part under the pointer. The level's water is a clear gel (welcome-water.ts) that swings behind the level's
 * turns and rings where the pointer touches it. The scene holds no renderer, so it also runs where WebGL does not.
 */
import {
  AdditiveBlending, Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, DataTexture, DirectionalLight, EdgesGeometry,
  Group, HemisphereLight, LinearFilter, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera,
  Plane, PlaneGeometry, PointLight, Points, PointsMaterial, Quaternion, Raycaster, Scene, Sprite, SpriteMaterial, Vector2, Vector3,
  type Material, type Texture,
} from 'three'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { dioramaParts, seeded, type DioramaPart } from './welcome-parts.ts'
import { GelMaterial, gelUniforms } from './welcome-water.ts'

/**
 * The pointer's place by the picture: -1 at the picture's left and bottom edges and 1 at its right and top, and
 * beyond those while the pointer is outside the picture.
 */
export interface DioramaPointer {
  readonly x: number
  readonly y: number
}

/** The lights and editor colors of one color scheme. */
interface Look {
  readonly sky: number
  readonly ground: number
  readonly ambient: number
  readonly sun: number
  readonly sunPower: number
  readonly rim: number
  readonly rimPower: number
  /** The light from below that shows the islands' undersides. */
  readonly fill: number
  readonly fillPower: number
  readonly clay: number
  readonly wire: number
  readonly wireOpacity: number
  readonly grid: number
  readonly gridOpacity: number
  readonly backdropOpacity: number
  readonly beam: number
  readonly underglow: number
  /**
   * The water's gel, each as a color and its strength: the sky it mirrors straight up, at the horizon, and straight
   * down, the tall lamp it mirrors as a bright line, the light that scatters in it, the light from behind the level
   * that comes through it, and the light behind the picture.
   */
  readonly gel: Readonly<Record<'zenith' | 'horizon' | 'nadir' | 'lamp' | 'glow' | 'back' | 'behind', readonly [color: number, power: number]>>
}

const LOOKS: Readonly<Record<'light' | 'dark', Look>> = {
  dark: {
    sky: 0xa9bcff, ground: 0x5a48a8, ambient: 1.2, sun: 0xffecd0, sunPower: 2.6, rim: 0x8370f1, rimPower: 1.8, fill: 0x7466e6,
    fillPower: 1.5, clay: 0x4b4c5c, wire: 0xa79bff, wireOpacity: 0.55, grid: 0x9486ff, gridOpacity: 0.9, backdropOpacity: 0.3,
    beam: 0xd6ceff, underglow: 12,
    gel: {
      zenith: [0xbfd0ff, 0.9], horizon: [0x7d6fe0, 0.6], nadir: [0x3a2a8a, 0.5], lamp: [0xfff4e0, 40], glow: [0x9fe8ff, 0.3],
      back: [0xa99bff, 1.6], behind: [0x9d8fff, 1.1],
    },
  },
  light: {
    sky: 0xffffff, ground: 0xc9c2e8, ambient: 1.7, sun: 0xfff3dd, sunPower: 2.9, rim: 0xb3a8ff, rimPower: 0.9, fill: 0xc9c1ff,
    fillPower: 0.5, clay: 0xd3d5e0, wire: 0x6453e0, wireOpacity: 0.5, grid: 0x6453e0, gridOpacity: 0.6, backdropOpacity: 0.14,
    beam: 0x6453e0, underglow: 3,
    gel: {
      zenith: [0xffffff, 1.1], horizon: [0xdfe6ff, 0.8], nadir: [0xb7b0e6, 0.6], lamp: [0xffffff, 40], glow: [0xb9f0ff, 0.3],
      back: [0xd9d2ff, 1], behind: [0xffffff, 1.3],
    },
  },
}

/** WASD Engine's purple, the color of the level's crystals and of the editor's marks. */
const BRAND = 0x8370f1

/** Godot's colors for a selection, a collision shape, a path, and a camera. */
const SELECTION = 0xff9b3d
const COLLIDER = 0x4fd8ff
const PATH = 0x7fd4ff
const CAMERA_MARK = 0xd98cff

/** The move handles' colors along x, y, and z. */
const AXES = [0xff4f6a, 0x7be36a, 0x4f8cff] as const

/** Vertical field of view in degrees. */
const FIELD = 30

/** The point the camera looks at, and the half width and half height of the level it keeps in view. */
const TARGET = new Vector3(0.45, 0.1, 0)
const HALF_WIDTH = 4
const HALF_HEIGHT = 4.65

/** How far the line's top leans right of its bottom, as a share of half the view's width. */
const TILT = 0.09

/** Seconds at which the finished side starts to sweep in, the editor's marks fade in, and the entrance is over. */
const SWEEP_START = 1.7
const MARKS_START = 2
const SETTLED = 60

/** The line's place while it waits for the entrance, left of the view. */
const SWEEP_OFF = -1.6

/** The point of the pond, in the water's own space, whose motion the water's gel lags behind. */
const POND = new Vector3(1.27, 0.22, 1.19)
/**
 * How the gel swings behind that point: the swing's pace in radians a second, the share of its speed it loses each
 * second as a rate, the lean of the gel's top for each unit the swing is out, and the lean it never exceeds.
 */
const SWING_PACE = 15
const SWING_LOSS = 3.6
const LEAN = 0.9
const LEAN_MOST = 0.1
/** Seconds the rings of one touch spread before the pointer can start new ones, and how far it must have moved by then. */
const TOUCH_REST = 0.9
const TOUCH_MOVE = 0.12

/**
 * The line's place for a pointer left of the picture, where the line cannot be under it: FAR_AT_EDGE for a pointer at
 * the picture's left edge, FAR_RATE further left for each half picture width the pointer is further left, and never
 * left of FAR_END.
 */
const FAR_AT_EDGE = 0.05
const FAR_RATE = 0.22
const FAR_END = -0.5
/** How far into the picture a pointer that enters from the left meets the line, in half picture widths. */
const MEET = 0.6
/**
 * The pointer's place that the level's turn never goes past, however far from the picture the pointer is. A pointer at
 * the picture's edge is at 1.
 */
const TURN_REACH = 1.5

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
/** Ease from 0 to 1 with no speed at either end. */
const smooth = (value: number): number => clamp01(value) ** 2 * (3 - 2 * clamp01(value))
const easeOut = (value: number): number => 1 - (1 - value) ** 3
/** Ease past the end and back, so a part lands with a small bounce. */
const backOut = (value: number): number => 1 + 2.7 * (value - 1) ** 3 + 1.7 * (value - 1) ** 2

/**
 * The line's place for a pointer. From MEET inside the picture's left edge to its right edge the line is under the
 * pointer, and right of the picture it stands at the right edge. Left of the picture it stands near the middle and
 * follows the pointer at a fraction of the pointer's pace; a pointer that enters the picture from there has the line
 * come over to meet it.
 * @param x - the pointer's place along the picture's width.
 * @returns the line's place, from -1 at the picture's left edge to 1 at its right.
 */
function lineFor(x: number): number {
  const far = Math.max(FAR_END, FAR_AT_EDGE + (x + 1) * FAR_RATE)
  const met = smooth((x + 1) / MEET)
  return Math.min(1, x) * met + far * (1 - met)
}

/**
 * The pointer's place as the level's turn takes it: nearly the place itself near the picture's middle, and less for
 * each step further out, never past TURN_REACH.
 * @param place - the pointer's place along one side of the picture.
 * @returns the place the turn follows.
 */
const turnFor = (place: number): number => TURN_REACH * Math.tanh(place / TURN_REACH)

/**
 * A square texture that is white, with an alpha given per pixel.
 * @param size - pixels along each side.
 * @param alpha - the alpha at a point, with u and v from 0 to 1.
 * @returns the texture, which the caller disposes.
 */
function alphaTexture(size: number, alpha: (u: number, v: number) => number): DataTexture {
  const data = new Uint8Array(size * size * 4)
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const index = (row * size + column) * 4
      data[index] = data[index + 1] = data[index + 2] = 255
      data[index + 3] = Math.round(clamp01(alpha((column + 0.5) / size, (row + 0.5) / size)) * 255)
    }
  }
  const texture = new DataTexture(data, size, size)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

/** One color for each of `count` corners, as a color attribute's values. */
function solid(count: number, color: Color): Float32Array {
  const values = new Float32Array(count * 3)
  for (let corner = 0; corner < count; corner++) color.toArray(values, corner * 3)
  return values
}

/** One part in the scene. */
interface Piece {
  readonly part: DioramaPart
  /** Scales and drops the part in as it appears. */
  readonly root: Group
  /** Carries the part's motion once it has appeared. */
  readonly body: Group
  readonly halo: Sprite | undefined
  /** The finished surface, which the pointer's ray meets. */
  readonly surface: Mesh
  /** The middle and the size of the part's box around its own origin. */
  readonly center: Vector3
  readonly size: Vector3
  /** The trailing corners that wave, with their places at rest. */
  readonly cloth: { readonly position: BufferAttribute; readonly rest: Float32Array; readonly start: number } | undefined
}

/** The diorama's scene and camera, and the motion of everything in them. */
export class WelcomeWorld {
  /** Everything the diorama draws. */
  readonly scene = new Scene()
  /** The fixed viewpoint, which `setAspect` moves back until the level fits the picture. */
  readonly camera = new PerspectiveCamera(FIELD, 1, 0.5, 80)
  /** Keeps what is left of the line; the finished level's materials clip by it. */
  readonly finished = new Plane()
  /** Keeps what is right of the line; the blockout's materials clip by it. */
  readonly blockout = new Plane()
  private readonly stage = new Group()
  private readonly pieces: Piece[] = []
  private readonly sky = new HemisphereLight()
  private readonly sun = new DirectionalLight()
  private readonly rim = new DirectionalLight()
  private readonly fill = new DirectionalLight()
  private readonly underglow = new PointLight(BRAND, 0, 7, 1.6)
  private readonly fire = new PointLight(0xff9a3d, 0, 3.2, 1.8)
  private readonly lit = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, clippingPlanes: [this.finished] })
  private readonly glow = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, clippingPlanes: [this.finished] })
  /** What the water's gel reads each frame: the time, its lean, the pointer's touch, and the color scheme's sky and back light. */
  private readonly gelLight = gelUniforms()
  private readonly gel = new GelMaterial(this.gelLight, true, [this.finished])
  private readonly drops = new GelMaterial(this.gelLight, false, [this.finished])
  private readonly clay = new MeshStandardMaterial({
    roughness: 0.92, metalness: 0, clippingPlanes: [this.blockout], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  })
  private readonly wire = new MeshBasicMaterial({ wireframe: true, transparent: true, toneMapped: false, clippingPlanes: [this.blockout] })
  private readonly colliders = new LineBasicMaterial({
    color: COLLIDER, transparent: true, toneMapped: false, clippingPlanes: [this.blockout],
  })
  private readonly marks = new LineBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false, depthWrite: false })
  private readonly gridLines = new LineBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false, depthWrite: false })
  private readonly handles = new MeshBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false, depthTest: false })
  private readonly handleLines = new LineBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false, depthTest: false })
  private readonly soft: Texture = alphaTexture(64, (u, v) => (1 - Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 2)) ** 2)
  private readonly streak: Texture = alphaTexture(64, (u, v) => {
    const across = Math.abs(u - 0.5) * 2
    // The line fades out toward both of its ends, which lie on the picture's top and bottom edges.
    const along = Math.min(1, Math.min(v, 1 - v) * 6)
    return (Math.exp(-across * across * 14) * 0.5 + Math.exp(-across * across * 900)) * along * along
  })
  private readonly halos: SpriteMaterial[] = []
  // three.js draws transparent things after the level, so the depth test keeps the glow behind the level's surfaces.
  private readonly backdrop = new SpriteMaterial({
    map: this.soft, color: BRAND, transparent: true, depthWrite: false, depthTest: true, toneMapped: false,
  })
  private readonly beam = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
    map: this.streak, transparent: true, blending: AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false,
  }))
  private readonly fireflies: Points<BufferGeometry, PointsMaterial>
  private readonly fireflyRest: Float32Array
  /** The editor's selection: an orange box that takes the selected part's size, and move handles at its middle. */
  private readonly selection = new Group()
  private readonly selectionBox: LineSegments
  private readonly ray = new Raycaster()
  private readonly aim = new Vector2()
  /** The surfaces the pointer's ray meets: the ground, which only stops it, and the parts it selects. */
  private readonly solids: Mesh[] = []
  private picked: Piece | undefined
  private pickedAt = -Infinity
  /** The body of water, and the weight that follows its pond on a spring: its place, its speed, and where the pond was. */
  private water: Piece | undefined
  private readonly weight = new Vector3()
  private readonly weightRate = new Vector3()
  private readonly pondBefore = new Vector3()
  private swung = false
  private pokedAt = -Infinity
  private look: Look
  private time = 0
  private still = false
  private pointer: DioramaPointer | undefined
  private sweep = SWEEP_OFF
  private yaw = 0
  private pitch = 0
  private aspect = 1
  private readonly a = new Vector3()
  private readonly b = new Vector3()
  private readonly c = new Vector3()
  private readonly turn = new Quaternion()

  /**
   * @param colorScheme - the color scheme whose lights and editor colors the scene starts with.
   */
  constructor(colorScheme: 'light' | 'dark') {
    this.look = LOOKS[colorScheme]
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0005
    this.sun.shadow.normalBias = 0.03
    Object.assign(this.sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 40 })
    this.sun.position.set(-5.5, 9, 6.5)
    this.rim.position.set(6, 3, -7)
    this.fill.position.set(-3, -7, 6)
    this.underglow.position.set(0.1, -1.9, 0.6)
    this.fire.position.set(-0.95, 0.35, 1)
    const glowSprite = new Sprite(this.backdrop)
    glowSprite.position.copy(TARGET).add(new Vector3(-2.2, -0.6, -6))
    // The glow stands behind the level, so the water's gel lets its light through.
    this.gelLight.gelBackDirection.value.copy(glowSprite.position).sub(TARGET).normalize()
    glowSprite.scale.setScalar(17)
    glowSprite.renderOrder = -10
    this.beam.renderOrder = 20
    this.beam.frustumCulled = false
    this.camera.add(this.beam)
    this.stage.add(this.underglow, this.fire)
    for (const part of dioramaParts()) this.stage.add(this.place(part))
    this.selectionBox = this.makeSelection()
    this.picked = this.pieces.find(piece => piece.part.selected === true)
    this.stage.add(this.grid(), this.editorMarks(), this.selection)
    const fireflies = this.makeFireflies()
    this.fireflies = fireflies.points
    this.fireflyRest = fireflies.rest
    this.stage.add(this.fireflies)
    this.scene.add(this.camera, this.sky, this.sun, this.sun.target, this.rim, this.fill, glowSprite, this.stage)
    this.sun.target.position.copy(TARGET)
    this.gelLight.gelSunDirection.value.copy(this.sun.position).sub(TARGET).normalize()
    this.setColorScheme(colorScheme)
    this.setAspect(1)
  }

  /**
   * Use a color scheme's lights and editor colors.
   * @param colorScheme - the scheme.
   */
  setColorScheme(colorScheme: 'light' | 'dark'): void {
    const look = this.look = LOOKS[colorScheme]
    this.sky.color.set(look.sky)
    this.sky.groundColor.set(look.ground)
    this.sky.intensity = look.ambient
    this.sun.color.set(look.sun)
    this.sun.intensity = look.sunPower
    this.rim.color.set(look.rim)
    this.rim.intensity = look.rimPower
    this.fill.color.set(look.fill)
    this.fill.intensity = look.fillPower
    this.clay.color.set(look.clay)
    this.wire.color.set(look.wire)
    this.gridLines.color.set(look.grid)
    this.beam.material.color.set(look.beam)
    this.fireflies.material.color.set(look.beam)
    const { gelLight } = this
    for (const [name, light] of [['zenith', gelLight.gelZenith], ['horizon', gelLight.gelHorizon], ['nadir', gelLight.gelNadir],
      ['lamp', gelLight.gelLamp], ['glow', gelLight.gelGlow], ['back', gelLight.gelBack], ['behind', gelLight.gelBehind]] as const) {
      light.value.set(look.gel[name][0]).multiplyScalar(look.gel[name][1])
    }
    this.pose(this.still ? undefined : 0)
  }

  /**
   * Fit the level into a picture of the given proportions.
   * @param aspect - the picture's width over its height.
   */
  setAspect(aspect: number): void {
    this.aspect = aspect
    const half = Math.tan((FIELD * Math.PI) / 360)
    const distance = Math.max(HALF_HEIGHT / half, HALF_WIDTH / (half * aspect))
    const turn = 0.44
    const rise = 0.36
    this.camera.aspect = aspect
    this.camera.position.set(Math.sin(turn) * Math.cos(rise), Math.sin(rise), Math.cos(turn) * Math.cos(rise))
      .multiplyScalar(distance).add(TARGET)
    this.camera.lookAt(TARGET)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    // The line's glow sits 10 units before the camera and reaches from the view's bottom edge to its top edge.
    const height = 10 * half
    this.beam.position.z = -10
    this.beam.scale.set(height * 0.12, height * 2 * Math.hypot(1, TILT * aspect), 1)
    this.beam.rotation.z = -Math.atan2(TILT * height * aspect, height)
    this.pose(this.still ? undefined : 0)
  }

  /**
   * Hold the level in its settled pose, as a reader who asks for reduced motion sees it: no entrance, no idle motion,
   * and no turn toward the pointer; the line still follows the pointer.
   * @param still - whether the level holds still.
   */
  setStill(still: boolean): void {
    this.still = still
    if (still) {
      // The clock goes to the settled time, which may come before the last selection or touch: both count as long past,
      // so the selection keeps its settled size and the rings do not start again once the level moves.
      this.time = SETTLED
      this.pickedAt = -Infinity
      this.pokedAt = -Infinity
    }
    this.pose(still ? undefined : 0)
  }

  /**
   * Tell the scene where the pointer is.
   * @param pointer - its place by the picture, or undefined once nothing reports it.
   */
  setPointer(pointer: DioramaPointer | undefined): void {
    this.pointer = pointer
    if (this.still) this.pose()
  }

  /**
   * Move the scene on.
   * @param seconds - the time since the last call.
   */
  advance(seconds: number): void {
    if (!this.still) this.time += seconds
    this.pose(this.still ? undefined : seconds)
  }

  /**
   * Where the line crosses the middle of the view, from -1 at the left edge to 1 at the right.
   * @returns the line's place.
   */
  get line(): number {
    return this.sweep
  }

  /**
   * The part the editor's selection sits on.
   * @returns the part's name, or undefined while nothing is selected.
   */
  get selected(): string | undefined {
    return this.picked?.part.name
  }

  /** Release the scene's geometries, materials, and textures. */
  dispose(): void {
    const geometries = new Set<BufferGeometry>()
    const materials = new Set<Material>()
    this.scene.traverse((object) => {
      const geometry: unknown = Reflect.get(object, 'geometry')
      if (geometry instanceof BufferGeometry) geometries.add(geometry as BufferGeometry)
      const material: unknown = Reflect.get(object, 'material')
      if (material !== null && typeof material === 'object' && 'dispose' in material) materials.add(material as Material)
    })
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    this.soft.dispose()
    this.streak.dispose()
    this.sun.shadow.dispose()
  }

  /** Put one part into the scene: its finished surface, its blockout with triangles, and what the part asks for besides. */
  private place(part: DioramaPart): Group {
    const root = new Group()
    const body = new Group()
    root.name = part.name
    root.position.set(...part.position)
    root.add(body)
    // Gel that the scene moves as a whole, as a drop, keeps its shape; the body that stays wobbles in place.
    const gel = part.motion === undefined ? this.gel : this.drops
    const surface = new Mesh(part.geometry, part.shading === 'lit' ? this.lit : part.shading === 'glow' ? this.glow : gel)
    // Gel lets the sun through, so it throws no shadow.
    surface.castShadow = part.shading === 'lit'
    surface.receiveShadow = part.shading !== 'glow'
    const rough = part.blockout ?? part.geometry
    const shape = new Mesh(rough, this.clay)
    shape.receiveShadow = true
    body.add(surface, shape, new Mesh(rough, this.wire))
    part.geometry.computeBoundingBox()
    const bounds = part.geometry.boundingBox ?? new Box3()
    if (part.collider === true) body.add(this.boxLines(bounds, 0.04, this.colliders))
    let halo: Sprite | undefined
    if (part.halo !== undefined) {
      const material = new SpriteMaterial({
        map: this.soft, color: part.halo.color, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
        clippingPlanes: [this.finished],
      })
      this.halos.push(material)
      halo = new Sprite(material)
      halo.position.y = part.halo.y
      halo.scale.setScalar(part.halo.radius * 2)
      body.add(halo)
    }
    if (part.detail !== true) this.solids.push(surface)
    let cloth: Piece['cloth']
    if (part.motion?.kind === 'wave') {
      const position = part.geometry.getAttribute('position') as BufferAttribute
      cloth = { position, rest: Float32Array.from(position.array), start: position.count - part.motion.corners }
    }
    const [center, size] = [bounds.getCenter(new Vector3()), bounds.getSize(new Vector3())]
    const piece: Piece = { part, root, body, halo, surface, center, size, cloth }
    this.pieces.push(piece)
    if (surface.material === this.gel) this.water = piece
    return root
  }

  /** The edges of a box a little larger than the given bounds. */
  private boxLines(bounds: Box3, margin: number, material: LineBasicMaterial): LineSegments {
    const size = bounds.getSize(new Vector3()).addScalar(margin * 2)
    const box = new BoxGeometry(size.x, size.y, size.z)
    const lines = new LineSegments(new EdgesGeometry(box), material)
    box.dispose()
    bounds.getCenter(lines.position)
    return lines
  }

  /** Build the editor's selection, a box of one unit that `pose` sizes to the selected part, with move handles along the three axes. */
  private makeSelection(): LineSegments {
    const unit = new BoxGeometry(1, 1, 1)
    const box = new LineSegments(new EdgesGeometry(unit), this.marks)
    unit.dispose()
    box.geometry.setAttribute('color', new BufferAttribute(solid(box.geometry.getAttribute('position').count, new Color(SELECTION)), 3))
    this.selection.add(box)
    const positions: number[] = []
    const colors: number[] = []
    for (const [axis, hex] of AXES.entries()) {
      const color = new Color(hex)
      const tip = new Vector3().setComponent(axis, 0.62)
      positions.push(0, 0, 0, tip.x, tip.y, tip.z)
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
      const head = new ConeGeometry(0.05, 0.16, 8).toNonIndexed()
      head.deleteAttribute('uv')
      head.deleteAttribute('normal')
      head.setAttribute('color', new BufferAttribute(solid(head.getAttribute('position').count, color), 3))
      if (axis === 0) head.rotateZ(-Math.PI / 2)
      if (axis === 2) head.rotateX(Math.PI / 2)
      const arrow = new Mesh(head, this.handles)
      arrow.position.copy(tip)
      arrow.renderOrder = 12
      this.selection.add(arrow)
    }
    const shafts = new BufferGeometry()
    shafts.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    shafts.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
    const lines = new LineSegments(shafts, this.handleLines)
    lines.renderOrder = 11
    this.selection.add(lines)
    return box
  }

  /**
   * Move the selection to the part under the pointer; the ground under the pointer, a pointer over nothing, and a
   * pointer outside the picture leave it. A pointer over the water touches its gel.
   */
  private pick(): void {
    const pointer = this.pointer
    if (pointer === undefined || Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1 || this.time < MARKS_START) return
    this.ray.setFromCamera(this.aim.set(pointer.x, pointer.y), this.camera)
    // A part that has not appeared yet is too small for the ray to meet.
    const hit = this.ray.intersectObjects(this.solids, false)[0]
    const piece = hit === undefined ? undefined : this.pieces.find(candidate => candidate.surface === hit.object)
    if (hit !== undefined && piece !== undefined && piece === this.water) this.touch(piece, hit.point)
    if (piece === undefined || piece.part.ground === true || piece === this.picked) return
    this.picked = piece
    // A level that holds still shows a new selection settled, and keeps it so once the level moves.
    this.pickedAt = this.still ? -Infinity : this.time
  }

  /**
   * Start rings in the water's gel at a point of its surface, unless the level holds still, the rings of the last touch
   * still spread, or the pointer has hardly moved since.
   */
  private touch(water: Piece, point: Vector3): void {
    const poke = this.gelLight.gelPoke.value
    const place = water.surface.worldToLocal(this.a.copy(point))
    if (this.still || this.time - this.pokedAt < TOUCH_REST || place.distanceTo(this.b.set(poke.x, poke.y, poke.z)) < TOUCH_MOVE) return
    poke.set(place.x, place.y, place.z, 0)
    this.pokedAt = this.time
  }

  /**
   * Let the water's gel lag behind the level's motion and swing back: a weight follows a point of the pond on a spring,
   * and the gel's top leans by the weight's distance from that point. A level that holds still has no lean.
   * @param seconds - the time since the last pose; undefined puts the weight on the point.
   */
  private swing(seconds: number | undefined): void {
    const water = this.water
    if (water === undefined) return
    const pond = water.surface.localToWorld(this.a.copy(POND))
    if (this.still || seconds === undefined || !this.swung) {
      this.weight.copy(pond)
      this.weightRate.set(0, 0, 0)
      this.swung = true
    } else {
      // Steps of at most a 120th of a second keep the spring steady through a long frame.
      const steps = Math.max(1, Math.ceil(seconds * 120))
      const step = seconds / steps
      for (let index = 1; index <= steps; index++) {
        this.b.lerpVectors(this.pondBefore, pond, index / steps)
        this.weightRate.addScaledVector(this.c.subVectors(this.b, this.weight), SWING_PACE * SWING_PACE * step)
          .multiplyScalar(Math.exp(-SWING_LOSS * step))
        this.weight.addScaledVector(this.weightRate, step)
      }
    }
    this.pondBefore.copy(pond)
    const lean = this.c.subVectors(this.weight, pond).multiplyScalar(LEAN)
    lean.multiplyScalar(1 / (1 + lean.length() / LEAN_MOST))
    // The gel's shader moves it in the water's own space.
    this.gelLight.gelSway.value.copy(lean).applyQuaternion(water.surface.getWorldQuaternion(this.turn).invert())
  }

  /** The editor's ground grid around the island, at the height of its top, fading with the distance from it. */
  private grid(): LineSegments {
    const positions: number[] = []
    const colors: number[] = []
    const reach = 7.5
    const step = 0.25
    /** How visible the grid is at a point: nothing over the island, and nothing far from it. */
    const strength = (x: number, z: number): number => {
      const island = Math.hypot(x / 3.9, z / 3.4)
      const far = Math.hypot(x, z) / reach
      return clamp01((island - 1) * 4) * clamp01((1 - far) * 1.6) ** 2
    }
    const segment = (x1: number, z1: number, x2: number, z2: number, tint: readonly [number, number, number], weight: number): void => {
      const [from, to] = [strength(x1, z1) * weight, strength(x2, z2) * weight]
      if (from <= 0 && to <= 0) return
      positions.push(x1, 0, z1, x2, 0, z2)
      colors.push(...tint, from, ...tint, to)
    }
    for (let line = -reach; line <= reach; line += 0.5) {
      const major = Math.abs(line % 2) < 1e-6
      const axis = Math.abs(line) < 1e-6
      for (let along = -reach; along < reach; along += step) {
        // The lines through the origin are the editor's x axis in red and z axis in blue.
        segment(along, line, along + step, line, axis ? [1, 0.45, 0.52] : [1, 1, 1], axis ? 1.5 : major ? 1 : 0.5)
        segment(line, along, line, along + step, axis ? [0.45, 0.62, 1] : [1, 1, 1], axis ? 1.5 : major ? 1 : 0.5)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 4))
    const lines = new LineSegments(geometry, this.gridLines)
    lines.renderOrder = -5
    return lines
  }

  /** The editor's marks that stand in the level: the slime's patrol path and a camera. */
  private editorMarks(): LineSegments {
    const positions: number[] = []
    const colors: number[] = []
    const line = (from: Vector3, to: Vector3, color: Color): void => {
      positions.push(from.x, from.y, from.z, to.x, to.y, to.z)
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
    }
    const path = new Color(PATH)
    const patrol = this.pieces.find(piece => piece.part.motion?.kind === 'patrol')
    if (patrol?.part.motion?.kind === 'patrol') {
      const from = new Vector3(patrol.part.position[0], 0.05, patrol.part.position[2])
      const to = new Vector3(patrol.part.motion.to[0], 0.05, patrol.part.motion.to[1])
      for (let dash = 0; dash < 9; dash++) line(from.clone().lerp(to, dash / 9), from.clone().lerp(to, (dash + 0.55) / 9), path)
      for (const end of [from, to]) {
        const corners = [[0.09, 0], [0, 0.09], [-0.09, 0], [0, -0.09]].map(([x, z]) => end.clone().add(new Vector3(x, 0, z)))
        for (const [index, corner] of corners.entries()) line(corner, corners[(index + 1) % 4] ?? corner, path)
      }
    }
    // A camera: lines from its eye to the corners of what it sees, and a triangle that marks its top.
    const mark = new Color(CAMERA_MARK)
    const eye = new Vector3(-2.25, 3, 1.55)
    const forward = new Vector3(0, 0.5, 0).sub(eye).normalize()
    const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize()
    const up = new Vector3().crossVectors(right, forward)
    const center = eye.clone().addScaledVector(forward, 0.8)
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
      .map(([x, y]) => center.clone().addScaledVector(right, (x ?? 0) * 0.36).addScaledVector(up, (y ?? 0) * 0.22))
    for (const [index, corner] of corners.entries()) {
      line(eye, corner, mark)
      line(corner, corners[(index + 1) % 4] ?? corner, mark)
    }
    const top = center.clone().addScaledVector(up, 0.4)
    const left = center.clone().addScaledVector(right, -0.14).addScaledVector(up, 0.27)
    const far = center.clone().addScaledVector(right, 0.14).addScaledVector(up, 0.27)
    line(left, top, mark)
    line(top, far, mark)
    line(far, left, mark)
    // The camera's body: a box behind the eye.
    const body = [0, -0.34].flatMap(depth => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => (
      eye.clone().addScaledVector(forward, depth).addScaledVector(right, (x ?? 0) * 0.13).addScaledVector(up, (y ?? 0) * 0.1)
    )))
    for (let corner = 0; corner < 4; corner++) {
      const [front, back] = [body[corner] ?? eye, body[corner + 4] ?? eye]
      line(front, body[(corner + 1) % 4] ?? eye, mark)
      line(back, body[(corner + 1) % 4 + 4] ?? eye, mark)
      line(front, back, mark)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
    return new LineSegments(geometry, this.marks)
  }

  /** Points of light that wander around the island. */
  private makeFireflies(): { points: Points<BufferGeometry, PointsMaterial>; rest: Float32Array } {
    const random = seeded(101)
    const rest = Float32Array.from({ length: 26 * 3 }, (_unused, index) => (
      index % 3 === 1 ? -1.8 + random() * 4.6 : (random() - 0.5) * 8.4
    ))
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(rest), 3))
    const material = new PointsMaterial({
      size: 0.09, map: this.soft, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
    })
    const points = new Points(geometry, material)
    points.frustumCulled = false
    return { points, rest }
  }

  /**
   * Set every moving thing to its place at the current time.
   * @param seconds - the time since the last pose, by which the line and the turn ease toward the pointer; undefined
   * moves them there at once.
   */
  private pose(seconds?: number): void {
    const { time, look } = this
    const toward = (from: number, to: number, rate: number): number => (
      seconds === undefined ? to : from + (to - from) * (1 - Math.exp(-seconds * rate))
    )

    // The line waits left of the view until the blockout stands, then follows the pointer or wanders by itself.
    const wander = 0.08 + 0.24 * Math.sin((time - SWEEP_START) * 0.42)
    const follow = this.pointer === undefined ? undefined : lineFor(this.pointer.x)
    const goal = time < SWEEP_START ? SWEEP_OFF : follow ?? (this.still ? 0.08 : wander)
    this.sweep = toward(this.sweep, goal, this.pointer === undefined ? 1.6 : 7)
    const { camera } = this
    this.finished.setFromCoplanarPoints(
      camera.position, this.a.set(this.sweep + TILT, 1, 0.5).unproject(camera), this.b.set(this.sweep - TILT, -1, 0.5).unproject(camera),
    )
    if (this.finished.distanceToPoint(this.c.set(this.sweep - 1, 0, 0.5).unproject(camera)) < 0) this.finished.negate()
    this.blockout.copy(this.finished).negate()
    const marks = clamp01((time - MARKS_START) / 0.7)
    this.beam.position.x = this.sweep * 10 * Math.tan((FIELD * Math.PI) / 360) * this.aspect
    this.beam.material.opacity = clamp01((time - SWEEP_START) / 0.4) * 0.9

    // The level floats, sways, and turns toward the pointer.
    const still = this.still
    this.yaw = toward(this.yaw, still ? 0 : turnFor(this.pointer?.x ?? 0) * 0.26, 3.5)
    this.pitch = toward(this.pitch, still ? 0 : turnFor(this.pointer?.y ?? 0) * -0.09, 3.5)
    this.stage.rotation.set(this.pitch, (still ? 0 : Math.sin(time * 0.27) * 0.1) + this.yaw, 0)
    this.stage.position.y = still ? 0 : Math.sin(time * 0.8) * 0.07

    this.wire.opacity = look.wireOpacity
    this.colliders.opacity = 0.9 * marks
    this.marks.opacity = marks
    this.handles.opacity = marks
    this.handleLines.opacity = marks
    this.gridLines.opacity = look.gridOpacity * marks
    this.backdrop.opacity = look.backdropOpacity * clamp01(time / 1.2)
    this.underglow.intensity = look.underglow * clamp01((time - 1.2) / 0.8) * (0.85 + 0.15 * Math.sin(time * 1.3))
    const flicker = 0.8 + 0.12 * Math.sin(time * 17) + 0.08 * Math.sin(time * 29 + 1)
    this.fire.intensity = 2.2 * flicker * clamp01((time - 1.3) / 0.5)

    for (const [index, piece] of this.pieces.entries()) this.posePiece(piece, index, flicker)

    // The water's gel moves with the time, leans behind the level's motion, and rings from the pointer's last touch.
    this.stage.updateMatrixWorld(true)
    this.gelLight.gelTime.value = time
    this.swing(seconds)

    // The selection keeps to its part, and its box settles onto a newly selected one from a little larger.
    this.pick()
    const touched = time - this.pokedAt
    this.gelLight.gelPoke.value.w = touched >= 0 && touched < 1000 ? touched : 1000
    const picked = this.picked
    this.selection.visible = picked?.root.visible === true
    if (picked !== undefined) {
      const scale = picked.root.scale.x
      this.selection.position.copy(picked.body.position).add(picked.center).multiplyScalar(scale).add(picked.root.position)
      this.selection.scale.setScalar(scale)
      const settle = still ? 1 : clamp01((time - this.pickedAt) / 0.28)
      this.selectionBox.scale.copy(picked.size).addScalar(0.12).multiplyScalar(1 + (1 - easeOut(settle)) * 0.35)
    }

    const position = this.fireflies.geometry.getAttribute('position') as BufferAttribute
    for (let index = 0; index < position.count; index++) {
      const [x, y, z] = [this.fireflyRest[index * 3] ?? 0, this.fireflyRest[index * 3 + 1] ?? 0, this.fireflyRest[index * 3 + 2] ?? 0]
      const sway = Math.sin(time * 0.31 + index) * 0.35
      const bob = Math.sin(time * 0.47 + index * 2.1) * 0.3
      const drift = Math.cos(time * 0.29 + index) * 0.35
      position.setXYZ(index, x + sway, y + bob, z + drift)
    }
    position.needsUpdate = true
    this.fireflies.material.opacity = 0.85 * marks
  }

  /** Set one part to its place: its entrance, then its motion. */
  private posePiece(piece: Piece, index: number, flicker: number): void {
    const { part, root, body } = piece
    const { time } = this
    const progress = clamp01((time - part.delay) / (part.ground === true ? 0.9 : 0.5))
    root.visible = progress > 0
    if (part.ground === true) {
      const eased = easeOut(progress)
      root.scale.setScalar(0.55 + 0.45 * eased)
      root.position.y = part.position[1] - (1 - eased) * 1.4
    } else {
      root.scale.setScalar(Math.max(0.001, backOut(progress)))
      root.position.y = part.position[1] + (1 - easeOut(progress)) * 0.45
    }
    if (piece.halo !== undefined) piece.halo.material.opacity = 0.62 * progress * (0.8 + 0.2 * Math.sin(time * 1.7 + index))
    const motion = part.motion
    if (motion === undefined) return
    switch (motion.kind) {
      case 'spin':
        body.rotation.y = time * 2.4 + motion.phase
        body.position.y = Math.sin(time * 2 + motion.phase) * 0.05
        return
      case 'hop': {
        const lift = Math.abs(Math.sin(time * motion.rate + motion.phase))
        body.position.y = lift * motion.height
        body.scale.set(1.06 - lift * 0.1, 0.9 + lift * 0.18, 1.06 - lift * 0.1)
        return
      }
      case 'patrol': {
        const turn = (time / motion.period) * Math.PI * 2 + motion.phase
        const share = 0.5 - 0.5 * Math.cos(turn)
        const [dx, dz] = [motion.to[0] - part.position[0], motion.to[1] - part.position[2]]
        const lift = Math.abs(Math.sin(time * 6))
        body.position.set(dx * share, lift * 0.07, dz * share)
        body.rotation.y = Math.atan2(dx, dz) + (Math.sin(turn) >= 0 ? 0 : Math.PI)
        body.scale.set(1.08 - lift * 0.14, 0.86 + lift * 0.24, 1.08 - lift * 0.14)
        return
      }
      case 'flicker':
        body.scale.set(0.9 + flicker * 0.12, 0.55 + flicker * 0.6, 0.9 + flicker * 0.12)
        return
      case 'wave': {
        const cloth = piece.cloth
        if (cloth === undefined) return
        for (let corner = cloth.start; corner < cloth.position.count; corner++) {
          const x = cloth.rest[corner * 3] ?? 0
          cloth.position.setZ(corner, (cloth.rest[corner * 3 + 2] ?? 0) + Math.sin(x * 9 - time * 5.5) * 0.16 * x)
        }
        cloth.position.needsUpdate = true
        part.geometry.computeVertexNormals()
        return
      }
      case 'drift':
        body.position.x = Math.sin((time / motion.period) * Math.PI * 2 + motion.phase) * motion.range
        return
      case 'fall': {
        const share = (time / motion.period + motion.phase) % 1
        // The drop swells as it leaves, stretches as it speeds up, and shrinks away before it starts again.
        const size = Math.max(0.001, smooth(share / 0.2) * (1 - smooth((share - 0.72) / 0.28)))
        const stretch = 1 + share * 0.9
        body.position.y = -(share ** 2) * motion.length
        body.scale.set(size / Math.sqrt(stretch), size * stretch, size / Math.sqrt(stretch))
        return
      }
      case 'float':
        body.position.y = Math.sin((time / motion.period) * Math.PI * 2 + motion.phase) * motion.range
        body.rotation.y = time * 0.12 + motion.phase
        return
      default: return assertNever(motion, 'PartMotion.kind')
    }
  }
}
