/**
 * The parts of the welcome diorama (welcome-world.ts), a game level on a floating island: flat-shaded low-poly shapes
 * with one color per face, built in code so that the introduction ships no model file. The level's water is the one
 * part with smooth faces (welcome-water.ts). Every part is one geometry in the island's space, with the moment it
 * appears and the motion it keeps afterwards.
 */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, IcosahedronGeometry, PlaneGeometry, Vector3,
} from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { byCourse, FALL_END, waterBanks, waterBody, waterDrop } from './welcome-water.ts'

/** Surface colors, as sRGB hex. */
const C = {
  grass: 0x74c24f, grassDark: 0x4f9c40, grassLight: 0x93d862, dirt: 0x9a6744, dirtDark: 0x744a33,
  rock: 0x8f8ba3, rockDark: 0x4d4768, stone: 0xc3bfd0, stoneDark: 0x9a94ab, slab: 0xd7d2c4,
  wood: 0x9a6a44, woodDark: 0x6b4429, leaf: 0x45a85c, leafDark: 0x2f8350, leafLight: 0x6cc971,
  blossom: 0xf6a3c7, blossomDark: 0xdf7ba8, bed: 0xe9e2cf, white: 0xffffff,
  roof: 0x8370f1, roofDark: 0x6a56d6, gold: 0xffcf45, goldDark: 0xe39a1c, steel: 0xd5dbea, steelDark: 0x8d96ad,
  skin: 0xf4cba4, cloth: 0x8370f1, clothDark: 0x5d4bc4, slime: 0x7fe36c, slimeDark: 0x4fb752, ink: 0x2a2440,
  crystal: 0xa98bff, crystalLight: 0xdccbff, crystalPink: 0xff93da, flame: 0xff8a2a, flameCore: 0xffe168,
  window: 0xffd772, cloud: 0xf5f2ff, red: 0xf2637a,
} as const

/** How a part keeps moving once it has appeared. */
export type PartMotion =
  /** Turn around its vertical axis and bob, as a pickup does. */
  | { readonly kind: 'spin'; readonly phase: number }
  /** Hop in place, squashing on the ground. */
  | { readonly kind: 'hop'; readonly rate: number; readonly height: number; readonly phase: number }
  /** Hop back and forth to a second place on the ground. */
  | { readonly kind: 'patrol'; readonly to: readonly [x: number, z: number]; readonly period: number; readonly phase: number }
  /** Flicker, as a flame does. */
  | { readonly kind: 'flicker' }
  /** Wave as cloth on a pole does; the cloth is the geometry's last `corners` corners, whose x is the distance from the pole. */
  | { readonly kind: 'wave'; readonly corners: number }
  /** Drift sideways and back. */
  | { readonly kind: 'drift'; readonly range: number; readonly period: number; readonly phase: number }
  /** Swell at the top, fall the given length ever faster, shrink away, and start again from the top. */
  | { readonly kind: 'fall'; readonly length: number; readonly period: number; readonly phase: number }
  /** Float up and down. */
  | { readonly kind: 'float'; readonly range: number; readonly period: number; readonly phase: number }

/** One piece of the diorama. */
export interface DioramaPart {
  readonly name: string
  /**
   * Shaded by the scene's lights, drawn at full brightness as a source of light, or drawn as the level's water: a clear
   * gel that shows what is behind it.
   */
  readonly shading: 'lit' | 'glow' | 'gel'
  /** Positions, normals, and colors around the part's own origin: flat faces of one color each, except for gel, whose faces are smooth. */
  readonly geometry: BufferGeometry
  /** The shape the blockout shows instead, in the same layout: gel's, whose finished shape has too many faces to show as triangles. */
  readonly blockout?: BufferGeometry
  /** The origin's place in the island's space. */
  readonly position: readonly [x: number, y: number, z: number]
  /** Seconds after the start at which the part appears. */
  readonly delay: number
  /** Whether the part rises with the ground instead of popping in. */
  readonly ground?: boolean
  readonly motion?: PartMotion
  /** Whether the blockout draws the part's collision box. */
  readonly collider?: boolean
  /** Whether the editor's selection box and move handles start on the part. */
  readonly selected?: boolean
  /** Whether the part is a detail of the ground or of a larger part, which the pointer does not select by itself. */
  readonly detail?: boolean
  /** Radius of the soft light the part gives off, in the island's units; absent for none. */
  readonly halo?: { readonly radius: number; readonly color: number; readonly y: number }
}

/**
 * A repeatable random sequence (mulberry32), so that every start draws the same level.
 * @param seed - the sequence's seed.
 * @returns the next number in [0, 1).
 */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Give a shape flat faces of one color each.
 * @param source - the shape, which this call consumes.
 * @param color - the faces' color as sRGB hex.
 * @param random - when given, lightens or darkens each face by up to half of `spread`.
 * @param spread - the range of that change in HSL lightness.
 * @returns the shape without an index, with normals and colors.
 */
function paint(source: BufferGeometry, color: number, random?: () => number, spread = 0): BufferGeometry {
  let geometry = source
  if (source.index !== null) {
    geometry = source.toNonIndexed()
    source.dispose()
  }
  geometry.deleteAttribute('uv')
  geometry.computeVertexNormals()
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  const base = new Color(color)
  const face = new Color()
  for (let index = 0; index < count; index += 3) {
    face.copy(base)
    if (random !== undefined) face.offsetHSL(0, 0, (random() - 0.5) * spread)
    for (let corner = 0; corner < 3; corner++) face.toArray(colors, (index + corner) * 3)
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

/**
 * Move every corner of a shape by a random amount, keeping the faces joined.
 * @param source - the shape, which this call consumes.
 * @param amount - the largest move along each axis.
 * @param random - the random sequence.
 * @returns the indexed shape.
 */
function roughen(source: BufferGeometry, amount: number, random: () => number): BufferGeometry {
  source.deleteAttribute('normal')
  source.deleteAttribute('uv')
  const welded = mergeVertices(source, 1e-4)
  source.dispose()
  const position = welded.getAttribute('position')
  for (let index = 0; index < position.count; index++) {
    position.setXYZ(
      index,
      position.getX(index) + (random() - 0.5) * 2 * amount,
      position.getY(index) + (random() - 0.5) * 2 * amount,
      position.getZ(index) + (random() - 0.5) * 2 * amount,
    )
  }
  return welded
}

/**
 * Join painted shapes into one.
 * @param shapes - the shapes, which this call consumes.
 * @returns the joined shape.
 */
function join(shapes: readonly BufferGeometry[]): BufferGeometry {
  const joined = mergeGeometries([...shapes])
  for (const shape of shapes) shape.dispose()
  return joined
}

const box = (width: number, height: number, depth: number, color: number): BufferGeometry =>
  paint(new BoxGeometry(width, height, depth), color)

const post = (top: number, bottom: number, height: number, sides: number, color: number): BufferGeometry =>
  paint(new CylinderGeometry(top, bottom, height, sides), color)

const cone = (radius: number, height: number, sides: number, color: number, random?: () => number, spread = 0): BufferGeometry =>
  paint(new ConeGeometry(radius, height, sides), color, random, spread)

const blob = (radius: number, detail: number, rough: number, color: number, random: () => number, spread = 0.08): BufferGeometry =>
  paint(roughen(new IcosahedronGeometry(radius, detail), rough, random), color, random, spread)

/** One ring of a turned shape: its radius and height. */
type Ring = readonly [radius: number, y: number]

/**
 * A shape turned around the vertical axis from rings of uneven radius, closed by a flat top at the first ring and, when
 * the last ring has no radius, by a point at the bottom.
 * @param rings - the rings from top to bottom.
 * @param sides - corners of each ring.
 * @param random - the random sequence.
 * @param wobble - how far a corner's radius strays, as a share of the ring's.
 * @param colors - the top's color, then one per band between rings.
 * @param stretch - scale along x and z.
 * @returns the painted shape.
 */
function turned(
  rings: readonly Ring[], sides: number, random: () => number, wobble: number, colors: readonly number[],
  stretch: readonly [number, number] = [1, 1],
): BufferGeometry {
  const corners: Vector3[][] = []
  const lean = Array.from({ length: sides }, () => 1 + (random() - 0.5) * wobble)
  for (const [index, [radius, y]] of rings.entries()) {
    corners.push(Array.from({ length: sides }, (_unused, side) => {
      const angle = (side / sides) * Math.PI * 2
      // The top two rings share one outline, so the rim stays an even lip.
      const stray = index < 2 ? (lean[side] ?? 1) : (lean[side] ?? 1) * (1 + (random() - 0.5) * wobble)
      const sink = index < 2 || radius === 0 ? 0 : (random() - 0.5) * 0.12
      return new Vector3(Math.cos(angle) * radius * stray * stretch[0], y + sink, Math.sin(angle) * radius * stray * stretch[1])
    }))
  }
  const positions: number[] = []
  const tints: number[] = []
  const tint = new Color()
  const edge = new Vector3()
  const other = new Vector3()
  const normal = new Vector3()
  /** Add one face whose normal points along `out`, in the band's color with a small random change. */
  const face = (a: Vector3, b: Vector3, c: Vector3, out: Vector3, color: number): void => {
    normal.crossVectors(edge.subVectors(b, a), other.subVectors(c, a))
    const [first, second] = normal.dot(out) >= 0 ? [b, c] : [c, b]
    tint.set(color).offsetHSL(0, 0, (random() - 0.5) * 0.07)
    for (const corner of [a, first, second]) {
      positions.push(corner.x, corner.y, corner.z)
      tints.push(tint.r, tint.g, tint.b)
    }
  }
  const up = new Vector3(0, 1, 0)
  const out = new Vector3()
  const top = corners[0] ?? []
  const center = new Vector3(0, rings[0]?.[1] ?? 0, 0)
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides
    face(center, top[side] ?? center, top[next] ?? center, up, colors[0] ?? 0)
    for (let ring = 0; ring + 1 < corners.length; ring++) {
      const upper = corners[ring] ?? []
      const lower = corners[ring + 1] ?? []
      const [a, b, c, d] = [upper[side] ?? center, upper[next] ?? center, lower[side] ?? center, lower[next] ?? center]
      out.addVectors(a, b).setY(0)
      // A band that turns under the shape faces down as well as out.
      if (out.lengthSq() < 1e-6) out.set(0, -1, 0)
      const color = colors[ring + 1] ?? colors.at(-1) ?? 0
      face(a, b, c, out, color)
      if ((rings[ring + 1]?.[0] ?? 0) > 0) face(b, d, c, out, color)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(tints), 3))
  geometry.computeVertexNormals()
  return geometry
}

/** A floating island: grass on top, earth under its lip, and rock that narrows to a point. */
function island(radius: number, depth: number, seed: number, stretch: readonly [number, number] = [1, 1]): BufferGeometry {
  return turned(
    [[radius, 0], [radius * 1.05, -0.14], [radius * 0.94, -0.36], [radius * 0.8, -depth * 0.26], [radius * 0.6, -depth * 0.46],
      [radius * 0.38, -depth * 0.68], [radius * 0.16, -depth * 0.88], [0, -depth]],
    13, seeded(seed), 0.16, [C.grass, C.grassDark, C.dirt, C.dirtDark, C.rock, C.rock, C.rockDark, C.rockDark], stretch,
  )
}

/** A pine: a trunk under three cones. */
function pine(height: number, seed: number): BufferGeometry {
  const random = seeded(seed)
  const tiers = [C.leafDark, C.leaf, C.leafLight]
  return join([
    post(0.05 * height, 0.07 * height, 0.3 * height, 6, C.woodDark).translate(0, 0.15 * height, 0),
    ...tiers.map((color, tier) => cone((0.34 - tier * 0.08) * height, 0.42 * height, 7, color, random, 0.06)
      .rotateY(random() * 3).translate(0, (0.44 + tier * 0.24) * height, 0)),
  ])
}

/** A round tree: a trunk under three rough crowns. */
function roundTree(height: number, seed: number, crown: number, shade: number): BufferGeometry {
  const random = seeded(seed)
  return join([
    post(0.06 * height, 0.09 * height, 0.5 * height, 6, C.wood).translate(0, 0.25 * height, 0),
    blob(0.36 * height, 1, 0.03 * height, crown, random).translate(0, 0.72 * height, 0),
    blob(0.26 * height, 1, 0.03 * height, shade, random).translate(-0.24 * height, 0.56 * height, 0.08 * height),
    blob(0.24 * height, 1, 0.03 * height, crown, random).translate(0.24 * height, 0.6 * height, -0.1 * height),
  ])
}

/** A boulder, flat underneath. */
function boulder(radius: number, seed: number, color: number = C.rock): BufferGeometry {
  const random = seeded(seed)
  return blob(radius, 0, radius * 0.22, color, random, 0.1).scale(1, 0.7, 1).translate(0, radius * 0.4, 0)
}

/** A cluster of crystal spikes; `flip` hangs it under a ceiling. */
function crystals(size: number, seed: number, flip = false): BufferGeometry {
  const random = seeded(seed)
  const colors = [C.crystal, C.crystalLight, C.crystalPink, C.crystal]
  const spikes = colors.map((color, index) => {
    const height = size * (1 - index * 0.17)
    const lean = (random() - 0.5) * 0.7
    return paint(new CylinderGeometry(size * 0.03, size * (0.2 - index * 0.025), height, 5), color, random, 0.22)
      .translate(0, height / 2, 0).rotateZ(index === 0 ? 0 : lean).rotateY(random() * 6)
      .translate(index === 0 ? 0 : (random() - 0.5) * size * 0.5, 0, index === 0 ? 0 : (random() - 0.5) * size * 0.5)
  })
  const cluster = join(spikes)
  return flip ? cluster.rotateX(Math.PI) : cluster
}

/** A stone tower with battlements, a pointed roof, a door, and lit windows; the windows are a part of their own. */
function tower(): BufferGeometry {
  const random = seeded(11)
  const battlements = Array.from({ length: 8 }, (_unused, index) => {
    const angle = (index / 8) * Math.PI * 2 + Math.PI / 8
    return box(0.2, 0.2, 0.16, C.stone).rotateY(-angle).translate(Math.cos(angle) * 0.56, 1.72, Math.sin(angle) * 0.56)
  })
  return join([
    paint(new CylinderGeometry(0.5, 0.6, 1.5, 8), C.stone, random, 0.08).translate(0, 0.75, 0),
    post(0.64, 0.6, 0.14, 8, C.stoneDark).translate(0, 1.56, 0),
    ...battlements,
    cone(0.5, 0.8, 8, C.roof, random, 0.08).translate(0, 2.06, 0),
    box(0.28, 0.44, 0.08, C.woodDark).translate(0, 0.22, 0.57),
    box(0.34, 0.06, 0.1, C.stoneDark).translate(0, 0.47, 0.57),
    post(0.015, 0.015, 0.5, 5, C.woodDark).translate(0, 2.68, 0),
  ])
}

/** A treasure chest with its lid ajar. */
function chest(): BufferGeometry {
  const lid = join([
    paint(new CylinderGeometry(0.17, 0.17, 0.5, 8, 1, false, 0, Math.PI), C.wood).rotateZ(Math.PI / 2).rotateX(Math.PI / 2),
    box(0.06, 0.2, 0.36, C.gold).translate(-0.16, 0.05, 0),
    box(0.06, 0.2, 0.36, C.gold).translate(0.16, 0.05, 0),
  ]).translate(0, 0, 0.17).rotateX(-0.7).translate(0, 0.3, -0.17)
  return join([
    box(0.5, 0.3, 0.34, C.wood).translate(0, 0.15, 0),
    box(0.06, 0.31, 0.36, C.gold).translate(-0.16, 0.155, 0),
    box(0.06, 0.31, 0.36, C.gold).translate(0.16, 0.155, 0),
    box(0.1, 0.1, 0.04, C.goldDark).translate(0, 0.24, 0.18),
    lid,
  ])
}

/** The hero: a small knight with a plumed helmet, a cape, a shield, and a raised sword, facing +x. */
function knight(): BufferGeometry {
  return join([
    box(0.09, 0.14, 0.1, C.ink).translate(0, 0.07, -0.07),
    box(0.09, 0.14, 0.1, C.ink).translate(0, 0.07, 0.07),
    post(0.13, 0.15, 0.24, 8, C.steel).translate(0, 0.26, 0),
    box(0.3, 0.05, 0.3, C.cloth).translate(0, 0.17, 0),
    post(0.15, 0.15, 0.2, 8, C.steel).translate(0, 0.48, 0),
    cone(0.15, 0.1, 8, C.steelDark).translate(0, 0.63, 0),
    box(0.04, 0.05, 0.2, C.ink).translate(0.14, 0.5, 0),
    cone(0.05, 0.22, 5, C.red).rotateZ(0.9).translate(-0.08, 0.74, 0),
    box(0.03, 0.34, 0.3, C.cloth).rotateZ(-0.25).translate(-0.19, 0.3, 0),
    box(0.05, 0.26, 0.22, C.clothDark).translate(0.06, 0.3, -0.2),
    box(0.06, 0.1, 0.08, C.white).translate(0.065, 0.32, -0.2),
    box(0.07, 0.2, 0.07, C.steelDark).rotateZ(-0.5).translate(0.08, 0.36, 0.19),
    box(0.04, 0.4, 0.07, C.white).translate(0.17, 0.66, 0.19),
    box(0.06, 0.04, 0.16, C.gold).translate(0.17, 0.46, 0.19),
  ])
}

/** A slime with two eyes, facing +z. */
function slime(color: number, shade: number, seed: number): BufferGeometry {
  const random = seeded(seed)
  const body = roughen(new IcosahedronGeometry(0.2, 1), 0.012, random)
  const position = body.getAttribute('position')
  for (let index = 0; index < position.count; index++) position.setY(index, Math.max(position.getY(index) * 0.78, -0.07))
  return join([
    paint(body, color, random, 0.1).translate(0, 0.07, 0),
    box(0.04, 0.06, 0.03, C.ink).translate(-0.07, 0.1, 0.17),
    box(0.04, 0.06, 0.03, C.ink).translate(0.07, 0.1, 0.17),
    box(0.3, 0.03, 0.3, shade).translate(0, 0.012, 0),
  ])
}

/** A plank bridge that sags between two points, with rope posts at both ends. */
function bridge(from: Vector3, to: Vector3, planks: number): BufferGeometry {
  const span = new Vector3().subVectors(to, from)
  const heading = Math.atan2(span.x, span.z)
  const point = (share: number): Vector3 =>
    new Vector3().lerpVectors(from, to, share).setY(from.y + span.y * share - Math.sin(share * Math.PI) * 0.22)
  const boards = Array.from({ length: planks }, (_unused, index) => {
    const share = (index + 0.5) / planks
    const here = point(share)
    const slope = point(share + 0.02).sub(point(share - 0.02))
    const pitch = -Math.atan2(slope.y, Math.hypot(slope.x, slope.z))
    return box(0.5, 0.035, span.length() / planks * 0.78, index % 2 === 0 ? C.wood : C.woodDark)
      .rotateX(pitch).rotateY(heading).translate(here.x, here.y, here.z)
  })
  const side = new Vector3(Math.cos(heading), 0, -Math.sin(heading)).multiplyScalar(0.27)
  const posts = [from, to].flatMap(end => [1, -1].map(sign => post(0.03, 0.035, 0.4, 5, C.woodDark)
    .translate(end.x + side.x * sign, end.y + 0.16, end.z + side.z * sign)))
  const rail = (share: number, sign: number): Vector3 =>
    point(share).addScaledVector(side, sign).setY(point(share).y + 0.3 - Math.sin(share * Math.PI) * 0.1)
  const ropes = [1, -1].flatMap(sign => Array.from({ length: 6 }, (_unused, index) => {
    const start = rail(index / 6, sign)
    const end = rail((index + 1) / 6, sign)
    const length = start.distanceTo(end)
    const pitch = -Math.atan2(end.y - start.y, Math.hypot(end.x - start.x, end.z - start.z))
    const middle = start.clone().add(end).multiplyScalar(0.5)
    return box(0.02, 0.02, length, C.woodDark).rotateX(pitch).rotateY(heading).translate(middle.x, middle.y, middle.z)
  }))
  return join([...boards, ...posts, ...ropes])
}

/** A cloud of three rough puffs. */
function cloud(size: number, seed: number): BufferGeometry {
  const random = seeded(seed)
  return join([
    blob(0.42 * size, 1, 0.03 * size, C.cloud, random, 0.03).scale(1.3, 0.8, 1),
    blob(0.3 * size, 1, 0.03 * size, C.cloud, random, 0.03).translate(-0.5 * size, -0.06 * size, 0.05 * size),
    blob(0.26 * size, 1, 0.03 * size, C.cloud, random, 0.03).translate(0.52 * size, -0.08 * size, -0.04 * size),
  ])
}

/** Corners of a banner's cloth, which come last in its geometry. */
const CLOTH_CORNERS = 36

/** A banner on a pole, whose cloth the world waves: the cloth's corners come last, with x as their distance from the pole. */
function banner(height: number, color: number): BufferGeometry {
  const cloth = new PlaneGeometry(0.62, 0.36, 6, 1)
  const position = cloth.getAttribute('position')
  // A pennant: the cloth narrows to its free end.
  for (let index = 0; index < position.count; index++) {
    const share = (position.getX(index) + 0.31) / 0.62
    position.setY(index, position.getY(index) * (1 - share * 0.75))
  }
  return join([
    post(0.022, 0.028, height, 6, C.woodDark).translate(0, height / 2, 0),
    paint(roughen(new IcosahedronGeometry(0.05, 0), 0, seeded(1)), C.gold).translate(0, height + 0.03, 0),
    paint(cloth, color).translate(0.33, height - 0.2, 0),
  ])
}

/** A campfire's logs and ring of stones; the flame is a part of its own. */
function campfire(): BufferGeometry {
  const random = seeded(23)
  const stones = Array.from({ length: 6 }, (_unused, index) => {
    const angle = (index / 6) * Math.PI * 2
    return blob(0.055, 0, 0.012, C.stoneDark, random).translate(Math.cos(angle) * 0.19, 0.03, Math.sin(angle) * 0.19)
  })
  const logs = [0.3, 1.4, 2.5].map(angle => post(0.03, 0.03, 0.28, 5, C.woodDark).rotateZ(1.15).rotateY(angle).translate(0, 0.07, 0))
  return join([...stones, ...logs])
}

/** A signpost whose board points along +x. */
function signpost(): BufferGeometry {
  return join([
    post(0.025, 0.03, 0.5, 5, C.woodDark).translate(0, 0.25, 0),
    box(0.34, 0.13, 0.03, C.wood).translate(0.08, 0.42, 0),
    cone(0.09, 0.1, 4, C.wood).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4).translate(0.29, 0.42, 0),
  ])
}

/**
 * A flat stretch of ground along the water's course on the island's top, from one bank to the other.
 * @param margin - how far outside the water's outline the stretch reaches; negative for inside it.
 * @param height - the stretch's height above the island's top.
 * @returns the shape, which `paint` gives its faces' colors.
 */
function waterGround(margin: number, height: number): BufferGeometry {
  const banks = waterBanks(margin, 15)
  const corners: number[] = []
  // Four columns of corners from the left bank to the right, with faces between them.
  const column = (bank: (typeof banks)[number], share: number): [number, number, number] => [
    bank.left[0] + (bank.right[0] - bank.left[0]) * share, height, bank.left[1] + (bank.right[1] - bank.left[1]) * share,
  ]
  const shares = [0, 0.3, 0.7, 1]
  for (let row = 0; row + 1 < banks.length; row++) {
    const [near, far] = [banks[row], banks[row + 1]]
    if (near === undefined || far === undefined) continue
    for (let step = 0; step + 1 < shares.length; step++) {
      const [left, right] = [shares[step] ?? 0, shares[step + 1] ?? 1]
      corners.push(
        ...column(near, left), ...column(far, left), ...column(near, right),
        ...column(near, right), ...column(far, left), ...column(far, right),
      )
    }
  }
  const ground = new BufferGeometry()
  ground.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3))
  return ground
}

/**
 * The ground under the water, which shows through it: a bed of pale stone under the pond and the stream in a rim of
 * wet earth, pebbles and two coins on the bed, and boulders on the pond's banks.
 */
function waterBed(): BufferGeometry {
  const random = seeded(43)
  const pebbles = ([
    [0.3, -0.26, 0.09, C.rockDark], [0.44, 0.24, 0.11, C.rockDark], [0.66, -0.4, 0.075, C.rock], [0.74, 0.08, 0.095, C.rockDark],
    [0.9, 0.27, 0.07, C.rock], [0.2, 0.1, 0.06, C.rockDark], [1.3, -0.03, 0.05, C.rockDark], [1.56, 0.05, 0.045, C.rock],
  ] as const)
    .map(([along, across, radius, color], index) => {
      const [x, z] = byCourse(along, across)
      return blob(radius, 0, radius * 0.25, color, seeded(46 + index), 0.1).scale(1, 0.6, 1).translate(x, 0.01 + radius * 0.3, z)
    })
  const coins = ([[0.56, -0.12, 0.4], [0.98, -0.2, -0.5]] as const).map(([along, across, lean]) => {
    const [x, z] = byCourse(along, across)
    return paint(new CylinderGeometry(0.075, 0.075, 0.022, 9), C.gold).rotateZ(lean * 0.3).rotateY(lean * 4).translate(x, 0.03, z)
  })
  return join([
    paint(waterGround(0.04, 0.005), C.dirtDark, random, 0.05), paint(waterGround(-0.012, 0.01), C.bed, random, 0.05), ...pebbles, ...coins,
    ...[[0.72, 1.62], [1.78, 0.78], [0.62, 0.98]].map(([x, z], index) => boulder(0.1, 40 + index, C.stone).translate(x ?? 0, 0, z ?? 0)),
  ])
}

/**
 * Every part of the diorama, in the order they appear.
 * @returns the parts; the caller disposes their geometries.
 */
export function dioramaParts(): DioramaPart[] {
  const random = seeded(7)
  const parts: DioramaPart[] = []
  let next = 0
  /** Add a part that appears `step` seconds after the one before it. */
  const add = (step: number, part: Omit<DioramaPart, 'delay'>): void => {
    next += step
    parts.push({ ...part, delay: next })
  }

  // The ground: the island, its hill, the path, the water's bed and the water, which falls off the rim, and the smaller islands.
  add(0, { name: 'island', shading: 'lit', ground: true, geometry: island(3, 3.6, 3, [1.08, 0.92]), position: [0, 0, 0] })
  add(0.22, {
    name: 'hill', shading: 'lit', ground: true, position: [-1.35, 0, -0.95],
    geometry: turned([[1.02, 0.56], [1.1, 0.42], [1.24, 0]], 11, seeded(5), 0.14, [C.grassLight, C.grassDark, C.dirt]),
  })
  const slabs = [[-0.72, 0.05], [-0.3, 0.42], [0.2, 0.52], [0.72, 0.36], [1.2, 0.08], [1.7, -0.14], [2.2, -0.3]] as const
  add(0.05, {
    name: 'path', shading: 'lit', ground: true, position: [0, 0, 0],
    geometry: join(slabs.map(([x, z], index) => paint(new CylinderGeometry(0.17, 0.19, 0.03, 6), C.slab, random, 0.08)
      .rotateY(index * 1.3).translate(x, 0.016, z))),
  })
  add(0.05, { name: 'pond', shading: 'lit', ground: true, geometry: waterBed(), position: [0, 0, 0] })
  add(0.05, { name: 'water', shading: 'gel', ground: true, geometry: waterBody(false), blockout: waterBody(true), position: [0, 0, 0] })
  add(0.12, { name: 'far island', shading: 'lit', ground: true, geometry: island(0.95, 1.5, 9), position: [2.55, 1.25, -1.85] })
  add(0.08, { name: 'low island', shading: 'lit', ground: true, geometry: island(0.7, 1.2, 14), position: [-2.1, -2.45, 1.3] })
  const rocks = [[-3.3, -1.0, -0.4, 0.26], [2.7, -2.2, 1.2, 0.34], [0.7, -3.9, 0.6, 0.22], [3.55, -0.5, 0.5, 0.2]] as const
  for (const [index, [x, y, z, size]] of rocks.entries()) {
    add(0.04, {
      name: 'floating rock', shading: 'lit', position: [x, y, z],
      geometry: blob(size, 0, size * 0.25, C.rock, seeded(60 + index), 0.1),
      motion: { kind: 'float', range: 0.08, period: 5 + index, phase: index * 1.7 },
    })
  }

  // The level: buildings and plants, then the things that move.
  add(0.14, { name: 'tower', shading: 'lit', geometry: tower().rotateY(0.55), position: [-1.4, 0.56, -1.0] })
  add(0.03, {
    name: 'windows', shading: 'glow', position: [-1.4, 0.56, -1.0],
    geometry: join([
      box(0.13, 0.2, 0.05, C.window).translate(0, 1.05, 0.53), box(0.13, 0.2, 0.05, C.window).rotateY(1.2).translate(0.5, 0.82, 0.19),
    ]).rotateY(0.55),
    halo: { radius: 0.7, color: C.window, y: 1 }, detail: true,
  })
  add(0.03, { name: 'tower flag', shading: 'lit', geometry: banner(0.2, C.red).scale(0.7, 0.7, 0.7), position: [-1.4, 3.32, -1.0], motion: { kind: 'wave', corners: CLOTH_CORNERS } })
  const trees: readonly (readonly [string, BufferGeometry, number, number, number])[] = [
    ['pine', pine(1.7, 31), -2.45, 0, 0.35],
    ['blossom tree', roundTree(1.25, 32, C.blossom, C.blossomDark), -0.35, 0.56, -1.75],
    ['pine', pine(1.35, 33), 0.75, 0, -1.75],
    ['round tree', roundTree(1.3, 34, C.leafLight, C.leaf), 1.5, 0, -1.4],
    ['pine', pine(1.05, 35), -2.05, 0, 1.25],
    ['pine', pine(0.9, 36), 2.85, 1.25, -2.2],
  ]
  for (const [name, geometry, x, y, z] of trees) {
    add(0.05, { name, shading: 'lit', geometry, position: [x, y, z], ...name === 'round tree' ? { selected: true } : {} })
  }
  const boulders = [[-2.75, -0.55, 0.24], [0.2, 2.05, 0.18], [-0.75, -2.2, 0.2], [0.55, -2.25, 0.15]] as const
  for (const [index, [x, z, size]] of boulders.entries()) {
    add(0.03, { name: 'boulder', shading: 'lit', geometry: boulder(size, 70 + index), position: [x, 0, z] })
  }
  add(0.05, {
    name: 'bridge', shading: 'lit', position: [0, 0, 0],
    geometry: bridge(new Vector3(2.3, 0.02, -0.45), new Vector3(2.45, 1.27, -1.35), 7),
  })
  add(0.04, { name: 'signpost', shading: 'lit', geometry: signpost().rotateY(0.9), position: [2.2, 0, 0.1] })
  add(0.04, { name: 'campfire', shading: 'lit', geometry: campfire(), position: [-0.95, 0, 1.0] })
  add(0.02, {
    name: 'flame', shading: 'glow', position: [-0.95, 0.05, 1.0], motion: { kind: 'flicker' },
    geometry: join([cone(0.11, 0.3, 6, C.flame).translate(0, 0.15, 0), cone(0.06, 0.2, 5, C.flameCore).translate(0, 0.12, 0)]),
    halo: { radius: 0.9, color: C.flame, y: 0.2 }, detail: true,
  })
  add(0.05, { name: 'chest', shading: 'lit', geometry: chest().rotateY(-0.35), position: [0.75, 0, 0.05], collider: true })
  add(0.02, {
    name: 'treasure', shading: 'glow', position: [0.75, 0, 0.05], geometry: box(0.4, 0.06, 0.24, C.gold).translate(0, 0.3, 0).rotateY(-0.35),
    halo: { radius: 0.6, color: C.gold, y: 0.4 }, detail: true,
  })
  add(0.05, { name: 'crystals', shading: 'glow', geometry: crystals(0.62, 51), position: [2.55, 0, 0.6], halo: { radius: 1, color: C.crystal, y: 0.3 } })
  add(0.03, { name: 'crystals', shading: 'glow', geometry: crystals(0.5, 52), position: [2.1, 1.25, -2.15], halo: { radius: 0.8, color: C.crystal, y: 0.25 } })
  add(0.03, { name: 'crystals', shading: 'glow', geometry: crystals(0.42, 53), position: [-2.15, -2.45, 1.25], halo: { radius: 0.8, color: C.crystalPink, y: 0.2 } })
  add(0.03, {
    name: 'hanging crystals', shading: 'glow', geometry: crystals(1.1, 54, true), position: [0.1, -1.55, 0.5],
    halo: { radius: 1.9, color: C.crystal, y: -0.6 },
  })
  add(0.04, { name: 'goal flag', shading: 'lit', geometry: banner(1.25, C.roof), position: [2.9, 1.25, -1.7], motion: { kind: 'wave', corners: CLOTH_CORNERS } })
  add(0.1, {
    name: 'hero', shading: 'lit', geometry: knight().rotateY(-0.5), position: [-0.3, 0, 1.05], collider: true,
    motion: { kind: 'hop', rate: 2.6, height: 0.1, phase: 0 },
  })
  add(0.07, {
    name: 'slime', shading: 'lit', geometry: slime(C.slime, C.slimeDark, 81), position: [-1.25, 0, 1.95], collider: true,
    motion: { kind: 'patrol', to: [0.25, 2.1], period: 5.2, phase: 0 },
  })
  add(0.05, {
    name: 'slime', shading: 'lit', geometry: slime(C.crystalPink, C.blossomDark, 82).scale(0.8, 0.8, 0.8), position: [1.3, 0, -0.55], collider: true,
    motion: { kind: 'hop', rate: 3.4, height: 0.07, phase: 1.3 },
  })
  // A trail of coins up the bridge, as a level leads its player.
  for (let index = 0; index < 6; index++) {
    const share = index / 5
    add(0.06, {
      name: 'coin', shading: 'glow', position: [2.05 + share * 0.45, 0.5 + share * 1.35 + Math.sin(share * Math.PI) * 0.12, -0.2 - share * 1.25],
      geometry: join([
        paint(new CylinderGeometry(0.115, 0.115, 0.035, 10), C.goldDark).rotateX(Math.PI / 2),
        paint(new CylinderGeometry(0.08, 0.08, 0.045, 10), C.gold).rotateX(Math.PI / 2),
      ]),
      motion: { kind: 'spin', phase: index * 0.7 },
    })
  }
  // Drops leave the drop at the fall's end, one after another.
  for (let index = 0; index < 3; index++) {
    add(0.02, {
      name: 'drop', shading: 'gel', position: [FALL_END[0] + (index - 1) * 0.012, FALL_END[1] + 0.07, FALL_END[2]],
      geometry: waterDrop(0.062 - index * 0.006, false), blockout: waterDrop(0.062 - index * 0.006, true),
      motion: { kind: 'fall', length: 0.95, period: 2.1, phase: index / 3 }, detail: true,
    })
  }
  const clouds = [[-3.4, 2.75, -2.4, 1.1], [1.7, 3.55, -3.4, 0.85], [1.5, -3.3, -3.0, 0.8], [-3.7, 0.6, -3.4, 0.7]] as const
  for (const [index, [x, y, z, size]] of clouds.entries()) {
    add(0.04, {
      name: 'cloud', shading: 'lit', geometry: cloud(size, 90 + index), position: [x, y, z],
      motion: { kind: 'drift', range: 0.5, period: 26 + index * 5, phase: index * 2.1 },
    })
  }
  return parts
}
