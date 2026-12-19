/**
 * The water of the welcome diorama (welcome-parts.ts): one body of clear gel that lies on the island as a pond, leaves
 * the pond as a stream, turns down over the island's rim, and hangs below the rim as a fall whose end swells into a
 * drop. This module builds that body and the drops that leave it, each also as the shape of few faces that the
 * blockout shows, and the material that draws them: three.js's physical material, which shows what is behind the gel
 * bent and tinted, with shader code added. The added code moves the gel: its top circles slowly, swells run down the
 * stream and the fall, the body lags behind the island's motion and swings back, and rings spread from where the
 * pointer touched it. It also lights the gel: the surface mirrors a sky with lamps, most at grazing angles, the gel
 * gives off the light that scatters in it and the light that comes through it from behind, lines of light move on the
 * ground under it, and bubbles ride in it down its course.
 */
import {
  BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, MeshPhysicalMaterial, ShaderLib, Vector3, Vector4, type IUniform,
  type Plane, type WebGLProgramParametersWithUniforms,
} from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** The course on the island's top, in the island's x and z: where it starts, the direction it runs in, and its length to the rim. */
const START = [1.157, 0.637] as const
const HEADING = [0.1995, 0.9799] as const
const TOP = 1.72
/** Radius of the turn the course takes over the rim, and how far below the island's top the fall ends. */
const TURN = 0.165
const DROP = 2.7
/** The course's length around the turn, and in all: along the top, around the turn, and down the fall. */
const TURN_LENGTH = (TURN * Math.PI) / 2
const END = TOP + TURN_LENGTH + DROP - TURN
/** The part of the course over which the fall's end narrows to a neck and swells into a drop. */
const TAIL = 0.46
/** How far the pond stands above the ground. */
const HEIGHT = 0.22
/** The gel's index of refraction: how much slower light is in it than in air, which sets how far it bends light. */
const INDEX = 1.36
/** Corners across the body from one bank to the other, less one: for the finished body, and for the blockout's. */
const ACROSS = 14
const ACROSS_ROUGH = 5

/**
 * How much of each color the gel takes from light for each unit of gel the light crosses: nearly all red and little
 * blue, so thin gel is a pale aqua and deep gel a full blue.
 */
const TAKEN = [15, 3.6, 0.7] as const

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
const smooth = (value: number): number => clamp01(value) ** 2 * (3 - 2 * clamp01(value))
const mix = (from: number, to: number, share: number): number => from + (to - from) * share
/** A quarter circle's height at a share of its radius: it starts steep and ends level. */
const quarter = (share: number): number => Math.sqrt(1 - (1 - clamp01(share)) ** 2)

/** The larger of two values, eased where they are within `blend` of each other. */
function joined(first: number, second: number, blend: number): number {
  const near = Math.max(blend - Math.abs(first - second), 0) / blend
  return Math.max(first, second) + (near * near * blend) / 4
}

/** Half the pond's width at a place on the course: an oval that is round at the course's start and narrows toward its `end`. */
function oval(place: number, widest: number, at: number, end: number): number {
  if (place <= 0 || place >= end) return 0
  if (place < at) return widest * Math.sqrt(1 - ((place - at) / at) ** 2)
  return widest * (0.5 + 0.5 * Math.cos((Math.PI * (place - at)) / (end - at))) ** 0.75
}

/** The fall's width over its tail, as a share of the width above: a neck, then the drop, which closes round. */
function tail(share: number): number {
  if (share <= 0) return 1
  if (share < 0.25) return mix(1, 0.72, smooth(share / 0.25))
  if (share < 0.68) return mix(0.72, 1.18, smooth((share - 0.25) / 0.43))
  return 1.18 * Math.sqrt(Math.max(0, 1 - ((share - 0.68) / 0.32) ** 2))
}

/** The body's cut across the course at one place. */
interface Section {
  /** The middle of the cut's flat side, which lies on the ground or, in the fall, faces the island. */
  readonly base: Vector3
  /** The direction the gel stands up from that side: up on the ground, away from the island in the fall. */
  readonly up: Vector3
  /** Half widths to the two banks. */
  readonly left: number
  readonly right: number
  /** How far the gel stands up from the flat side. */
  readonly height: number
  /** 0 where the gel lies on the island, 1 where it hangs in the air. */
  readonly air: number
}

/**
 * The body's cut at a place on the course.
 * @param place - the distance along the course, from 0 to END.
 * @returns the cut.
 */
function section(place: number): Section {
  const air = smooth((place - TOP - 0.13) / 0.3)
  // On the island: the pond's oval, wider on its left, joined to the stream's band. Past the rim: the fall narrows as it speeds up.
  const band = 0.15 - 0.6 * (1 - smooth((place - 0.45) / 0.5))
  let left = joined(oval(place, 0.7, 0.56, 1.3), band, 0.14)
  let right = joined(oval(place, 0.58, 0.46, 1.2), band, 0.14)
  const ending = (place - (END - TAIL)) / TAIL
  if (place > TOP) {
    const fallen = Math.max(0, place - TOP - TURN_LENGTH)
    left = right = (0.105 + 0.045 * Math.exp(-fallen / 0.5)) * tail(ending)
  }
  const half = (left + right) / 2
  // Lying, the gel rises from its outline as a quarter circle does; hanging, it is as thick as a flattened tube, and round at the drop.
  const lying = HEIGHT * quarter(Math.min(half / 0.34, place / 0.16))
  const hanging = half * mix(0.62, 0.9, smooth(ending))
  const turn = clamp01((place - TOP) / TURN_LENGTH) * (Math.PI / 2)
  const along = Math.min(place, TOP) + TURN * Math.sin(turn)
  const down = TURN * (1 - Math.cos(turn)) + Math.max(0, place - TOP - TURN_LENGTH)
  return {
    base: new Vector3(START[0] + HEADING[0] * along, -down, START[1] + HEADING[1] * along),
    up: new Vector3(HEADING[0] * Math.sin(turn), Math.cos(turn), HEADING[1] * Math.sin(turn)),
    left, right, height: mix(lying, hanging, air), air,
  }
}

/**
 * The gel's color for light that crossed a depth of it.
 * @param depth - the depth, in the island's units.
 * @param target - the color to set.
 * @returns the target.
 */
function tint(depth: number, target: Color): Color {
  return target.setRGB(Math.exp(-TAKEN[0] * depth), Math.exp(-TAKEN[1] * depth), Math.exp(-TAKEN[2] * depth))
}

/**
 * The corners of one cut, from the right bank over the top to the left bank, and in the air on around the back.
 * @param cut - the cut.
 * @param steps - the corners, less one.
 * @param positions - receives each corner's x, y, and z.
 * @param colors - receives each corner's color: the gel's tint for the depth of gel under the corner.
 */
function ring(cut: Section, steps: number, positions: number[], colors: number[]): void {
  const side = new Vector3(HEADING[1], 0, -HEADING[0])
  const half = (cut.left + cut.right) / 2
  // A wide cut is a slab with round shoulders, a narrow one half an oval, and one in the air an oval that closes behind.
  const flat = cut.height > 0 ? Math.min(4.6, Math.max(2, 2 + 0.75 * (half / cut.height - 1))) : 2
  const [powerX, powerY] = [2 / mix(flat, 2, cut.air), 2 / mix(Math.min(flat, 3), 2, cut.air)]
  const wrap = 1.08 * cut.air
  // The fall is thin, and takes the color of gel that is deeper than it is, so that it stays as blue as the pond.
  const deep = cut.height * mix(0.6 + 0.4 * Math.min(1, half / 0.6), 2.3, cut.air)
  /** The corner at an angle around the cut: its distance toward the right bank, and its height above the flat side. */
  const corner = (angle: number): [across: number, above: number] => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const across = Math.sign(cos) * Math.abs(cos) ** powerX * (cos >= 0 ? cut.right : cut.left)
    return [across, Math.sign(sin) * Math.abs(sin) ** powerY * cut.height]
  }
  // Spread the corners half by the angle, which gathers them on the shoulders, and half by the distance along the cut.
  const FINE = 96
  const none: readonly [across: number, above: number] = [0, 0]
  const fine = Array.from({ length: FINE + 1 }, (_unused, index) => corner(-wrap + ((Math.PI + 2 * wrap) * index) / FINE))
  const lengths = [0]
  for (let index = 1; index <= FINE; index++) {
    const [here, before] = [fine[index] ?? none, fine[index - 1] ?? none]
    lengths.push((lengths[index - 1] ?? 0) + Math.hypot(here[0] - before[0], here[1] - before[1]))
  }
  const total = lengths[FINE] ?? 0
  const measure = lengths.map((length, index) => (total > 0 ? 0.5 * (length / total) : 0) + (total > 0 ? 0.5 : 1) * (index / FINE))
  const color = new Color()
  let index = 0
  for (let step = 0; step <= steps; step++) {
    const goal = step / steps
    while (index < FINE - 1 && (measure[index + 1] ?? 1) < goal) index++
    const [from, to] = [measure[index] ?? 0, measure[index + 1] ?? 1]
    const share = to > from ? clamp01((goal - from) / (to - from)) : 0
    const [first, second] = [fine[index] ?? none, fine[index + 1] ?? none]
    const [across, above] = [mix(first[0], second[0], share), mix(first[1], second[1], share)]
    positions.push(
      cut.base.x + side.x * across + cut.up.x * above, cut.base.y + cut.up.y * above, cut.base.z + side.z * across + cut.up.z * above,
    )
    const reach = across >= 0 ? cut.right : cut.left
    // Light crosses more gel through the body's sides than through its middle.
    tint(deep * (1 + 0.55 * (reach > 0 ? Math.abs(across) / reach : 1) ** 2.2), color)
    colors.push(color.r, color.g, color.b)
  }
}

/**
 * Give a shape with joined faces its normals, and the layout every part of the diorama has.
 * @param source - the indexed shape with positions and colors, which this call consumes.
 * @param smooth - whether each corner takes one normal from all the faces around it; otherwise each face is flat.
 * @returns the shape without an index, with positions, colors, and normals.
 */
function finished(source: BufferGeometry, smooth: boolean): BufferGeometry {
  const welded = mergeVertices(source, 1e-5)
  source.dispose()
  // A cut that closes to a point leaves faces without an area, which are dropped.
  const index = Array.from(welded.getIndex()?.array ?? [])
  const faces: number[] = []
  for (let face = 0; face < index.length; face += 3) {
    const [a, b, c] = [index[face] ?? 0, index[face + 1] ?? 0, index[face + 2] ?? 0]
    if (a !== b && b !== c && a !== c) faces.push(a, b, c)
  }
  welded.setIndex(faces)
  if (smooth) welded.computeVertexNormals()
  const shape = welded.toNonIndexed()
  if (!smooth) shape.computeVertexNormals()
  welded.dispose()
  return shape
}

/**
 * The body of water: the pond, the stream, the turn over the island's rim, and the fall with the drop at its end, as
 * one skin. The skin is open where the pond and the stream lie on the ground and where the fall faces the island, which
 * the viewer does not see. Each corner's color is the gel's tint for the depth of gel under it.
 * @param rough - whether to build the blockout's body, of few flat faces, instead of the finished one, of many smooth faces.
 * @returns the shape in the island's space; the caller disposes it.
 */
export function waterBody(rough: boolean): BufferGeometry {
  // A cut every 0.085 along the ground and every 0.055 down the fall, whose swells need them, and closer where the
  // body's outline turns. The blockout's body has a quarter as many.
  const [across, coarse] = rough ? [ACROSS_ROUGH, 4] : [ACROSS, 1]
  const places = [0]
  const FINE = 1200
  let spent = 0
  let before = section(0)
  for (let step = 1; step <= FINE; step++) {
    const place = (END * step) / FINE
    const here = section(place)
    spent += Math.max(
      END / FINE / mix(0.085, 0.055, here.air),
      (Math.abs(here.left - before.left) + Math.abs(here.right - before.right)) / 0.11,
      Math.abs(here.height - before.height) / 0.035,
    ) / coarse
    if (spent >= 1 || step === FINE) {
      places.push(place)
      spent = 0
    }
    before = here
  }
  const positions: number[] = []
  const colors: number[] = []
  for (const place of places) ring(section(place), across, positions, colors)
  const faces: number[] = []
  for (let cut = 0; cut + 1 < places.length; cut++) {
    for (let step = 0; step < across; step++) {
      const [a, b] = [cut * (across + 1) + step, cut * (across + 1) + step + 1]
      const [c, d] = [a + across + 1, b + across + 1]
      faces.push(a, b, c, b, d, c)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.setIndex(faces)
  return finished(geometry, !rough)
}

/**
 * A drop of the gel: a ball around its own origin.
 * @param radius - the ball's radius.
 * @param rough - whether to build the blockout's drop, of 20 flat faces, instead of the finished one, of many smooth faces.
 * @returns the shape; the caller disposes it.
 */
export function waterDrop(radius: number, rough: boolean): BufferGeometry {
  const geometry = new IcosahedronGeometry(radius, rough ? 0 : 2)
  geometry.deleteAttribute('uv')
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  const color = tint(radius * 3.2, new Color())
  for (let corner = 0; corner < count; corner++) color.toArray(colors, corner * 3)
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

/**
 * A place on the island's top by the water's course.
 * @param along - the distance along the course from its start.
 * @param across - the distance to the right of the course.
 * @returns the place's x and z in the island's space.
 */
export function byCourse(along: number, across: number): [x: number, z: number] {
  return [START[0] + HEADING[0] * along + HEADING[1] * across, START[1] + HEADING[1] * along - HEADING[0] * across]
}

/** One place along the water on the island's top: the course's middle there, and the two banks. */
export interface WaterBank {
  readonly middle: readonly [x: number, z: number]
  readonly left: readonly [x: number, z: number]
  readonly right: readonly [x: number, z: number]
}

/**
 * The water's banks on the island's top, from behind the pond's far end to the island's rim.
 * @param margin - how far outside the water's outline the banks lie; negative for inside it.
 * @param count - the number of places, which lie closer together at the pond's far end, where its outline turns.
 * @returns the places in the order of the course.
 */
export function waterBanks(margin: number, count: number): WaterBank[] {
  return Array.from({ length: count }, (_unused, index) => {
    const along = -margin + (TOP - 0.02 + margin) * (index / (count - 1)) ** 1.7
    const cut = section(Math.max(0, along))
    // Behind the pond's far end the banks close around it in a half circle.
    const cap = along < 0 ? Math.sqrt(Math.max(0, margin * margin - along * along)) - margin : 0
    const [left, right] = [Math.max(0, cut.left + margin + cap), Math.max(0, cut.right + margin + cap)]
    return { middle: byCourse(along, 0), left: byCourse(along, -left), right: byCourse(along, right) }
  })
}

/** Where the fall ends, in the island's space: the lowest point of the drop at its end. */
export const FALL_END: readonly [x: number, y: number, z: number] = [
  START[0] + HEADING[0] * (TOP + TURN), -DROP, START[1] + HEADING[1] * (TOP + TURN),
]

/** What the gel's shader code reads besides three.js's own values; one set serves every gel material of a scene. */
export interface GelUniforms {
  /** Seconds the gel has moved for. */
  readonly gelTime: IUniform<number>
  /** How far the body's top lags behind its foot, in the body's own space. */
  readonly gelSway: IUniform<Vector3>
  /** Where the pointer last touched the body, in the body's own space, and in w the seconds since. */
  readonly gelPoke: IUniform<Vector4>
  /** The sky the gel mirrors: straight up, at the horizon, and straight down. */
  readonly gelZenith: IUniform<Color>
  readonly gelHorizon: IUniform<Color>
  readonly gelNadir: IUniform<Color>
  /** The light of the tall lamp that the gel mirrors as a bright line. */
  readonly gelLamp: IUniform<Color>
  /** The light that scatters in the gel. */
  readonly gelGlow: IUniform<Color>
  /** The direction from the level to the sun, in the scene's space. */
  readonly gelSunDirection: IUniform<Vector3>
  /** The direction from the level to the light behind it, in the scene's space, and that light. */
  readonly gelBackDirection: IUniform<Vector3>
  readonly gelBack: IUniform<Color>
  /** The light behind the picture, which shows through gel that nothing stands behind. */
  readonly gelBehind: IUniform<Color>
}

/**
 * The values of a scene's gel: no motion, no touch, and no light until the scene sets them.
 * @returns the values.
 */
export function gelUniforms(): GelUniforms {
  return {
    gelTime: { value: 0 },
    gelSway: { value: new Vector3() },
    // A touch so long ago that its rings have died away.
    gelPoke: { value: new Vector4(0, 0, 0, 1000) },
    gelZenith: { value: new Color(0x000000) },
    gelHorizon: { value: new Color(0x000000) },
    gelNadir: { value: new Color(0x000000) },
    gelLamp: { value: new Color(0x000000) },
    gelGlow: { value: new Color(0x000000) },
    gelSunDirection: { value: new Vector3(0, 1, 0) },
    gelBackDirection: { value: new Vector3(0, 0, -1) },
    gelBack: { value: new Color(0x000000) },
    gelBehind: { value: new Color(0x000000) },
  }
}

const number = (value: number): string => value.toFixed(4)

/** Shader code both stages share: the body's course, as the geometry above lays it out. */
const COURSE_CODE = `
const vec2 GEL_START = vec2(${number(START[0])}, ${number(START[1])});
const vec2 GEL_HEADING = vec2(${number(HEADING[0])}, ${number(HEADING[1])});
const float GEL_END = ${number(TOP + TURN + DROP)};
// How far along its course the water is at a place: the distance along the island's top plus the distance below it.
float gelCourse(vec3 place) {
  return dot(place.xz - GEL_START, GEL_HEADING) + max(-place.y, 0.0);
}
`

const VERTEX_DECLARATIONS = `
uniform float gelTime;
uniform float gelWobble;
uniform vec3 gelSway;
uniform vec4 gelPoke;
varying vec3 vGelWorld;
varying vec3 vGelPlace;
${COURSE_CODE}
// Where a point of the gel is now. The ground holds the gel's foot; its top, and the fall below the rim, move.
vec3 gelShift(vec3 place, vec3 facing) {
  float along = gelCourse(place);
  float lift = clamp(place.y / ${number(HEIGHT)}, 0.0, 1.0);
  float hang = max(-place.y, 0.0);
  float loose = max(lift, min(hang * 3.0, 1.0));
  vec2 across = vec2(GEL_HEADING.y, -GEL_HEADING.x);
  vec3 shift = vec3(0.0);
  // The gel never rests: its top circles slowly, and the fall sways from the rim.
  shift.xz += lift * lift * 0.02 * vec2(sin(gelTime * 1.7 + place.z * 2.3), cos(gelTime * 1.3 + place.x * 1.9));
  shift.y += lift * 0.016 * sin(place.x * 5.0 + gelTime * 2.1) * sin(place.z * 4.3 - gelTime * 1.7);
  shift.xz += across * hang * 0.02 * sin(gelTime * 1.2 - hang * 1.4) + GEL_HEADING * hang * 0.012 * sin(gelTime * 0.9 + 1.7 - hang * 1.1);
  // The island's motion leaves the gel behind, and it swings back.
  shift.xz += gelSway.xz * (lift * lift + hang * 0.7);
  shift.y += gelSway.y * lift;
  // Swells run down the stream and the fall, and die away before the drop at the fall's end.
  float run = smoothstep(0.9, 1.5, along) * (1.0 - smoothstep(GEL_END - 0.75, GEL_END - 0.35, along));
  float swell = sin(along * 11.0 - gelTime * 5.0) + 0.5 * sin(along * 6.3 - gelTime * 3.1 + 1.3);
  shift += facing * run * (0.01 + 0.012 * min(hang, 1.0)) * swell;
  // Rings spread from where the pointer touched the gel.
  float reach = distance(place, gelPoke.xyz);
  float rings = sin(reach * 15.0 - gelPoke.w * 10.0) * exp(-gelPoke.w * 2.4 - reach * 1.6) * smoothstep(0.0, 0.1, gelPoke.w);
  shift += facing * loose * 0.028 * rings;
  return place + shift * gelWobble;
}
`

/** After three.js reads the corner's normal: the corner's place now, and the normal of the moved surface there. */
const VERTEX_NORMAL = `
vec3 gelAlong = normalize(cross(objectNormal, abs(objectNormal.y) < 0.8 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
vec3 gelAcross = cross(objectNormal, gelAlong);
vec3 gelPlace = gelShift(position, objectNormal);
objectNormal = normalize(cross(
  gelShift(position + gelAlong * 0.02, objectNormal) - gelPlace, gelShift(position + gelAcross * 0.02, objectNormal) - gelPlace
));
`

/** After three.js reads the corner's position. */
const VERTEX_POSITION = `
transformed = gelPlace;
vGelPlace = position;
vGelWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`

const FRAGMENT_DECLARATIONS = `
uniform float gelTime;
uniform float gelWobble;
uniform vec3 gelZenith;
uniform vec3 gelHorizon;
uniform vec3 gelNadir;
uniform vec3 gelLamp;
uniform vec3 gelGlow;
uniform vec3 gelSunDirection;
uniform vec3 gelBackDirection;
uniform vec3 gelBack;
uniform vec3 gelBehind;
varying vec3 vGelWorld;
varying vec3 vGelPlace;
${COURSE_CODE}
// The sky the gel mirrors in a direction: a horizon between the light above and the light below, the glow behind the
// level, which shows as a sheen on the gel's top, and two tall lamps at the front left and at the right, as in a studio,
// which show as lines down gel that hangs.
vec3 gelSky(vec3 seen, float hanging) {
  vec3 sky = mix(gelHorizon, seen.y > 0.0 ? gelZenith : gelNadir, smoothstep(0.0, 0.7, abs(seen.y)));
  sky += gelBack * 2.4 * smoothstep(0.89, 0.92, dot(seen, gelBackDirection));
  vec2 level = normalize(seen.xz + vec2(1e-5));
  float tall = hanging * smoothstep(-0.85, -0.65, seen.y) * (1.0 - smoothstep(0.0, 0.25, seen.y));
  sky += gelLamp * tall * smoothstep(0.93, 0.955, dot(level, vec2(-0.423, 0.906)));
  sky += gelBack * 6.0 * tall * smoothstep(0.96, 0.98, dot(level, vec2(0.985, 0.174)));
  return sky;
}
// The light the gel's moving surface gathers on the ground under it: soft lines where two sets of ridges cross.
float gelCaustics(vec2 place) {
  vec2 bent = place + 0.3 * vec2(sin(place.y * 1.7 + gelTime * 0.8), cos(place.x * 1.9 - gelTime * 0.6));
  float first = sin(bent.x * 3.1 + sin(bent.y * 2.3 + gelTime * 0.9));
  float second = sin(bent.y * 3.7 - sin(bent.x * 2.9 - gelTime * 1.1));
  return pow(1.0 - 0.5 * abs(first + second), 3.0);
}
// A repeatable share from 0 to 1 for a pair of whole numbers.
float gelShare(vec2 cell, float salt) {
  float mixed = mod(cell.x * 53.0 + cell.y * 97.0 + salt, 251.0);
  return mod(mixed * mixed * 7.0 + mixed * 31.0, 251.0) / 251.0;
}
// The light of the bubbles the gel carries down its course, at a place inside it. The bubbles drift through the pond
// in two lanes, draw together into the stream, and gather speed down the fall. Each is a disc with a bright rim and a
// glint toward the course's start.
float gelBubbles(vec3 place) {
  float along = max(gelCourse(place), 0.0);
  float across = dot(place.xz - GEL_START, vec2(GEL_HEADING.y, -GEL_HEADING.x));
  // The gel's speed at the place and the seconds it took to get there: one bubble may leave the start every 0.9 seconds.
  float speed = (1.0 + 1.5 * along) / 8.0;
  float reach = mix(0.62, 0.13, smoothstep(0.5, 1.45, along));
  vec2 grid = vec2((5.3333 * log(1.0 + 1.5 * along) - gelTime) / 0.9, across / reach + 1.0);
  vec2 cell = floor(grid);
  float size = mix(0.022, 0.036, gelShare(cell, 1.0));
  vec2 middle = vec2(mix(0.35, 0.65, gelShare(cell, 2.0)), mix(0.35, 0.65, gelShare(cell, 3.0)));
  vec2 away = (grid - cell - middle) * vec2(0.9 * speed, reach) / size;
  float span = length(away);
  float disc = (1.0 - smoothstep(0.75, 1.0, span)) * (0.3 + 0.7 * smoothstep(0.3, 0.9, span));
  float glint = 1.0 - smoothstep(0.15, 0.4, length(away + vec2(0.35)));
  return step(0.5, gelShare(cell, 0.0)) * (disc + glint);
}
`

/** After three.js sets the light the surface gives off: the sky the gel mirrors, and the light in it and through it. */
const FRAGMENT_LIGHT = `
{
  vec3 gelView = normalize(cameraPosition - vGelWorld);
  vec3 gelFacing = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  float gelEdge = 1.0 - clamp(dot(gelFacing, gelView), 0.0, 1.0);
  // Gel that hangs below the island's rim, as a drop does everywhere, and gel that lies on the island.
  float gelHang = mix(1.0, smoothstep(0.02, 0.3, -vGelPlace.y), gelWobble);
  float gelLying = gelWobble * (1.0 - smoothstep(0.0, 0.12, -vGelPlace.y)) * smoothstep(0.0, 0.06, vGelPlace.y);
  // A mirror of the sky that is faint face on and full at a grazing angle.
  totalEmissiveRadiance += gelSky(reflect(-gelView, gelFacing), gelHang) * (0.03 + 0.97 * pow(gelEdge, 5.0));
  // A long lamp overhead shows as a line along the shoulders, where the surface slopes halfway, on the sun's side.
  float gelShoulder = smoothstep(0.6, 0.66, gelFacing.y) * (1.0 - smoothstep(0.7, 0.76, gelFacing.y));
  float gelSunward = dot(normalize(gelFacing.xz + vec2(1e-5)), normalize(gelSunDirection.xz + vec2(1e-5)));
  totalEmissiveRadiance += gelLamp * 0.03 * gelShoulder * smoothstep(-0.1, 0.7, gelSunward);
  // Light scatters in the gel and leaves it in the gel's color: some everywhere, more where the surface turns away
  // from the viewer, and most on the side that faces away from the sun, where the sun's light comes out again.
  float gelLeaving = pow(clamp(0.5 - 0.5 * dot(gelFacing, gelSunDirection), 0.0, 1.0), 2.0);
  totalEmissiveRadiance += gelGlow * diffuseColor.rgb * (0.55 + 0.45 * gelEdge + 3.0 * gelLeaving);
  // Light from behind comes through the gel where the surface turns toward it.
  float gelThrough = pow(clamp(dot(gelView, -normalize(gelBackDirection + gelFacing * 0.45)), 0.0, 1.0), 4.0);
  totalEmissiveRadiance += gelBack * diffuseColor.rgb * gelThrough;
  // The sun's light gathers in lines on the ground under the gel that lies on the island; the lines show through it.
  vec3 gelInto = refract(-gelView, gelFacing, ${number(1 / INDEX)});
  vec2 gelGround = vGelPlace.xz + gelInto.xz * (max(vGelPlace.y, 0.0) / max(-gelInto.y, 0.35));
  totalEmissiveRadiance += gelGlow * diffuseColor.rgb * 1.6 * gelLying * gelCaustics(gelGround * 5.5);
  // Bubbles ride inside the body: under its top where it lies, and just inside its surface where it hangs.
  float gelDepth = mix(0.03, max(vGelPlace.y - 0.09, 0.0) / max(-gelInto.y, 0.35), gelLying);
  totalEmissiveRadiance += gelWobble * (gelZenith * 0.45 + gelGlow) * gelBubbles(vGelPlace + gelInto * gelDepth);
}
`

/**
 * After three.js writes the surface's color. Where nothing stands behind the gel, three.js lets a neutral gray through
 * it and leaves the picture half clear there; the gel shows the light behind the picture in its own color instead, and
 * stays nearly solid.
 */
const FRAGMENT_BEHIND = `
{
  float gelClear = 1.0 - gl_FragColor.a;
  gl_FragColor.rgb += gelBehind * diffuseColor.rgb * gelClear;
  gl_FragColor.a = 1.0 - gelClear * 0.3;
}
`

/**
 * Add code to a three.js shader beside one of its lines.
 * @param source - the shader.
 * @param line - the line, which the shader has once.
 * @param code - the code to add after the line.
 * @returns the shader with the code.
 * @throws {Error} when the shader does not have the line, as after a three.js update that renamed it.
 */
function after(source: string, line: string, code: string): string {
  if (source.split(line).length !== 2) throw new Error(`The welcome diorama's gel needs three.js's shader line "${line}" exactly once.`)
  return source.replace(line, `${line}\n${code}`)
}

/**
 * Add the gel's motion to the vertex shader of three.js's physical material.
 * @param source - three.js's shader, before it resolves its includes.
 * @returns the gel's vertex shader.
 * @throws {Error} when three.js's shader lacks a line the gel's code attaches to.
 */
export function gelVertexShader(source: string): string {
  const declared = after(source, '#include <common>', VERTEX_DECLARATIONS)
  return after(after(declared, '#include <beginnormal_vertex>', VERTEX_NORMAL), '#include <begin_vertex>', VERTEX_POSITION)
}

/**
 * Add the gel's light to the fragment shader of three.js's physical material.
 * @param source - three.js's shader, before it resolves its includes.
 * @returns the gel's fragment shader.
 * @throws {Error} when three.js's shader lacks a line the gel's code attaches to.
 */
export function gelFragmentShader(source: string): string {
  const lit = after(after(source, '#include <common>', FRAGMENT_DECLARATIONS), '#include <emissivemap_fragment>', FRAGMENT_LIGHT)
  return after(lit, '#include <opaque_fragment>', FRAGMENT_BEHIND)
}

/** The parts of a three.js program that the gel's material changes: the program's values and its two shaders. */
export type GelProgram = Pick<WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader' | 'fragmentShader'>

/**
 * The material of the water: a clear, glossy gel that shows what is behind it bent and tinted by the color of each
 * corner, moves, and takes the scene's sky and back light from a set of values the scene keeps current.
 */
export class GelMaterial extends MeshPhysicalMaterial {
  /** The scene's gel values, which the material's program reads by reference. */
  readonly values: GelUniforms
  /** Whether the gel moves in place. */
  readonly wobbles: boolean

  /**
   * @param values - the scene's gel values, which every gel material of the scene shares.
   * @param wobbles - whether the gel moves in place, as the body that rests on the island does; drops, which the scene
   * moves as a whole, keep their shape.
   * @param clippingPlanes - the planes that cut the gel off.
   * @throws {Error} when three.js's shaders lack a line the gel's code attaches to. The material reads them here, so a
   * scene fails while it is made, which its owner reports, and not inside its first frame.
   */
  constructor(values: GelUniforms, wobbles: boolean, clippingPlanes: Plane[]) {
    super({
      vertexColors: true, roughness: 0.16, metalness: 0, transmission: 0.92, thickness: 0.2, ior: INDEX, clearcoat: 1,
      clearcoatRoughness: 0.1, premultipliedAlpha: true, clippingPlanes,
    })
    this.values = values
    this.wobbles = wobbles
    gelVertexShader(ShaderLib.physical.vertexShader)
    gelFragmentShader(ShaderLib.physical.fragmentShader)
  }

  /**
   * Add the gel's code and values to the program three.js is about to build for this material.
   * @param shader - the program's shaders and values.
   * @throws {Error} when three.js's shaders lack a line the gel's code attaches to.
   */
  override onBeforeCompile(shader: GelProgram): void {
    Object.assign(shader.uniforms, this.values, { gelWobble: { value: this.wobbles ? 1 : 0 } })
    shader.vertexShader = gelVertexShader(shader.vertexShader)
    shader.fragmentShader = gelFragmentShader(shader.fragmentShader)
  }

  /**
   * Every gel material builds the same program.
   * @returns the program's name in three.js's cache.
   */
  override customProgramCacheKey(): string {
    return 'welcome-gel'
  }
}
