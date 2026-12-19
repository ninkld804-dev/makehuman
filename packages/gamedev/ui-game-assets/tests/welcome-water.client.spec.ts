/**
 * The welcome diorama's water: the body of gel and its drops as shapes, finished and for the blockout, the places and
 * banks the level builds the water's ground from, and the gel's material with the code it adds to three.js's shaders.
 */
import {
  Box3, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, Plane, Raycaster, ShaderChunk, ShaderLib, Vector3, type BufferAttribute,
  type BufferGeometry,
} from 'three'
import { describe, expect, it } from 'vitest'
import { dioramaParts } from '../src/client/viewer/welcome-parts.ts'
import {
  byCourse, FALL_END, gelFragmentShader, GelMaterial, type GelProgram, gelUniforms, gelVertexShader, waterBanks, waterBody, waterDrop,
} from '../src/client/viewer/welcome-water.ts'

/** The course's start and its two directions on the island's top, as x and z. */
const START = byCourse(0, 0)
const HEADING = [byCourse(1, 0)[0] - START[0], byCourse(1, 0)[1] - START[1]] as const
const ACROSS = [byCourse(0, 1)[0] - START[0], byCourse(0, 1)[1] - START[1]] as const

/** The corners of a shape as vectors, and its normals and colors by corner. */
function corners(shape: BufferGeometry): { places: Vector3[]; normals: Vector3[]; colors: Vector3[] } {
  const read = (name: string): Vector3[] => {
    const values = shape.getAttribute(name) as BufferAttribute
    return Array.from({ length: values.count }, (_unused, index) => new Vector3().fromBufferAttribute(values, index))
  }
  return { places: read('position'), normals: read('normal'), colors: read('color') }
}

/** The box around a shape's corners. */
function box(shape: BufferGeometry): Box3 {
  return new Box3().setFromBufferAttribute(shape.getAttribute('position') as BufferAttribute)
}

/** The normal of each face of a shape without an index, from the face's three corners. */
function faceNormals(places: Vector3[]): Vector3[] {
  return Array.from({ length: places.length / 3 }, (_unused, face) => {
    const [a, b, c] = [places[face * 3] ?? new Vector3(), places[face * 3 + 1] ?? new Vector3(), places[face * 3 + 2] ?? new Vector3()]
    return new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
  })
}

describe('welcome diorama water', () => {
  it('builds the body as one skin of smooth faces, from the pond on the island to the drop at the fall\'s end', () => {
    const body = waterBody(false)
    const { places, normals, colors } = corners(body)
    expect(body.index).toBeNull()
    expect(places.length % 3).toBe(0)
    expect(normals).toHaveLength(places.length)
    expect(colors).toHaveLength(places.length)
    expect(places.length / 3).toBeGreaterThan(1500)
    expect(places.length / 3).toBeLessThan(3000)
    // The pond stands 0.22 above the ground, and the fall ends at the point the drops start from.
    const bounds = box(body)
    expect(bounds.max.y).toBeCloseTo(0.22, 3)
    expect(bounds.min.y).toBeCloseTo(FALL_END[1], 5)
    const lowest = places.reduce((low, place) => (place.y < low.y ? place : low))
    expect(lowest.distanceTo(new Vector3(...FALL_END))).toBeLessThan(1e-4)
    // On the island the gel lies on the ground: no corner short of the rim is below it.
    const along = (place: Vector3): number => (place.x - START[0]) * HEADING[0] + (place.z - START[1]) * HEADING[1]
    expect(places.filter(place => along(place) < 1.6).every(place => place.y > -1e-6)).toBe(true)
    expect(places.some(place => along(place) < 0.5)).toBe(true)
    // Smooth faces: corners that share a place share a normal.
    const shared = new Map<string, Vector3>()
    let apart = 0
    for (const [index, place] of places.entries()) {
      const key = place.toArray().map(value => value.toFixed(4)).join(' ')
      const [known, normal] = [shared.get(key), normals[index] ?? new Vector3()]
      if (known === undefined) shared.set(key, normal)
      else apart = Math.max(apart, known.distanceTo(normal))
    }
    expect(shared.size).toBeLessThan(places.length / 4)
    expect(apart).toBeLessThan(1e-5)
    // Each corner has the gel's tint: more blue than green, more green than red, and lighter where the gel is thin.
    expect(colors.every(color => color.x > 0 && color.x <= color.y && color.y <= color.z && color.z <= 1)).toBe(true)
    expect(Math.min(...colors.map(color => color.x))).toBeLessThan(0.02)
    expect(Math.max(...colors.map(color => color.x))).toBe(1)
    // The same body every time.
    const again = waterBody(false)
    expect(Array.from(again.getAttribute('position').array)).toEqual(Array.from(body.getAttribute('position').array))
    for (const shape of [body, again]) shape.dispose()
  })

  it('builds the blockout\'s body from few flat faces around the same space', () => {
    const [body, rough] = [waterBody(false), waterBody(true)]
    const { places, normals, colors } = corners(rough)
    expect(rough.index).toBeNull()
    expect(colors).toHaveLength(places.length)
    expect(places.length / 3).toBeGreaterThan(100)
    expect(places.length).toBeLessThan(body.getAttribute('position').count / 8)
    // Flat faces: the three corners of a face share the face's own normal.
    const flat = faceNormals(places)
    expect(normals.every((normal, index) => normal.distanceTo(flat[Math.floor(index / 3)] ?? new Vector3()) < 1e-4)).toBe(true)
    const [fine, coarse] = [box(body), box(rough)]
    expect(coarse.min.distanceTo(fine.min)).toBeLessThan(0.03)
    expect(coarse.max.distanceTo(fine.max)).toBeLessThan(0.03)
    for (const shape of [body, rough]) shape.dispose()
  })

  it('hangs the fall in front of the island\'s rock', () => {
    const parts = dioramaParts()
    const island = parts.find(piece => piece.name === 'island')
    if (island === undefined) throw new Error('no island')
    const rock = new Mesh(island.geometry, new MeshBasicMaterial())
    rock.position.set(...island.position)
    rock.updateMatrixWorld(true)
    const outward = new Vector3(HEADING[0], 0, HEADING[1])
    const ray = new Raycaster()
    // From 5 units in front of the fall's flat side back toward the island: the rock's face lies behind that side.
    for (const y of [-0.3, -0.6, -1, -1.5, -2, -2.5]) {
      ray.set(new Vector3(FALL_END[0], y, FALL_END[2]).addScaledVector(outward, 5), outward.clone().negate())
      const hit = ray.intersectObject(rock)[0]
      expect(hit?.distance ?? Infinity).toBeGreaterThan(5.1)
    }
    rock.material.dispose()
    for (const piece of parts) {
      piece.geometry.dispose()
      piece.blockout?.dispose()
    }
  })

  it('builds a drop as a ball of one tint, smooth when finished and of 20 flat faces for the blockout', () => {
    const [drop, rough] = [waterDrop(0.06, false), waterDrop(0.06, true)]
    const fine = corners(drop)
    expect(drop.index).toBeNull()
    expect(drop.getAttribute('uv')).toBeUndefined()
    expect(fine.places.length / 3).toBe(180)
    expect(fine.places.every(place => Math.abs(place.length() - 0.06) < 1e-6)).toBe(true)
    const outward = fine.places.map(place => place.clone().normalize())
    expect(fine.normals.every((normal, index) => normal.distanceTo(outward[index] ?? new Vector3()) < 1e-5)).toBe(true)
    const [first] = fine.colors
    expect(first !== undefined && first.x < first.y && first.y < first.z).toBe(true)
    expect(fine.colors.every(color => color.equals(first ?? new Vector3()))).toBe(true)
    // A larger drop holds more gel, so it is a deeper blue.
    const large = waterDrop(0.09, false)
    expect(large.getAttribute('color').getX(0)).toBeLessThan(first?.x ?? 0)
    const coarse = corners(rough)
    expect(coarse.places.length / 3).toBe(20)
    expect(coarse.colors).toHaveLength(60)
    const flat = faceNormals(coarse.places)
    expect(coarse.normals.every((normal, index) => normal.distanceTo(flat[Math.floor(index / 3)] ?? new Vector3()) < 1e-4)).toBe(true)
    for (const shape of [drop, rough, large]) shape.dispose()
  })

  it('finds places by the course, which runs from the pond\'s far end toward the island\'s front', () => {
    expect(START).toEqual([1.157, 0.637])
    expect(Math.hypot(...HEADING)).toBeCloseTo(1, 3)
    expect(Math.hypot(...ACROSS)).toBeCloseTo(1, 3)
    // The course runs toward the viewer, and its right is the island's right.
    expect(HEADING[1]).toBeGreaterThan(0.9)
    expect(ACROSS[0]).toBeGreaterThan(0.9)
    expect(HEADING[0] * ACROSS[0] + HEADING[1] * ACROSS[1]).toBeCloseTo(0, 10)
    const [x, z] = byCourse(0.5, -0.2)
    expect(x).toBeCloseTo(START[0] + 0.5 * HEADING[0] - 0.2 * ACROSS[0], 10)
    expect(z).toBeCloseTo(START[1] + 0.5 * HEADING[1] - 0.2 * ACROSS[1], 10)
    // The fall drops from just past the course's end at the island's rim.
    expect(FALL_END[1]).toBe(-2.7)
    expect((FALL_END[0] - START[0]) * HEADING[0] + (FALL_END[2] - START[1]) * HEADING[1]).toBeCloseTo(1.885, 3)
    expect((FALL_END[0] - START[0]) * ACROSS[0] + (FALL_END[2] - START[1]) * ACROSS[1]).toBeCloseTo(0, 6)
  })

  it('lays the water\'s banks beside its outline, further out or in by a margin', () => {
    /** How far a bank's place lies along the course and to its right. */
    const byPlace = ([x, z]: readonly [number, number]): { along: number; across: number } => ({
      along: (x - START[0]) * HEADING[0] + (z - START[1]) * HEADING[1], across: (x - START[0]) * ACROSS[0] + (z - START[1]) * ACROSS[1],
    })
    const banks = waterBanks(0, 15)
    expect(banks).toHaveLength(15)
    // The outline starts at a point, at the course's start, and ends as the stream, just short of the rim.
    expect(banks[0]).toEqual({ middle: START, left: START, right: START })
    const widths = banks.map(bank => byPlace(bank.right).across - byPlace(bank.left).across)
    expect(byPlace(banks[14]?.middle ?? [0, 0]).along).toBeCloseTo(1.7, 4)
    expect(widths[14]).toBeCloseTo(0.3, 2)
    // The pond is the widest part, wider on the course's left.
    const widest = banks[widths.indexOf(Math.max(...widths))]
    expect(Math.max(...widths)).toBeGreaterThan(1.2)
    expect(Math.max(...widths)).toBeLessThan(1.3)
    expect(-byPlace(widest?.left ?? [0, 0]).across).toBeGreaterThan(byPlace(widest?.right ?? [0, 0]).across)
    for (const bank of banks) {
      // Each pair of banks lies straight across the course from its middle, the left bank left of it.
      expect(byPlace(bank.left).along).toBeCloseTo(byPlace(bank.middle).along, 6)
      expect(byPlace(bank.right).along).toBeCloseTo(byPlace(bank.middle).along, 6)
      expect(byPlace(bank.middle).across).toBeCloseTo(0, 6)
      expect(byPlace(bank.left).across).toBeLessThanOrEqual(1e-9)
      expect(byPlace(bank.right).across).toBeGreaterThanOrEqual(-1e-9)
    }
    // The places lie closer together at the pond's far end.
    const steps = banks.slice(1).map((bank, index) => byPlace(bank.middle).along - byPlace(banks[index]?.middle ?? [0, 0]).along)
    expect(steps.every((step, index) => index === 0 || step > (steps[index - 1] ?? 0))).toBe(true)

    // A margin moves both banks out, and closes them in a point that far behind the course's start.
    const outer = waterBanks(0.04, 15)
    expect(byPlace(outer[0]?.middle ?? [0, 0]).along).toBeCloseTo(-0.04, 4)
    expect(outer[0]?.left).toEqual(outer[0]?.middle)
    expect(outer[0]?.right).toEqual(outer[0]?.middle)
    expect(byPlace(outer[14]?.right ?? [0, 0]).across - byPlace(outer[14]?.left ?? [0, 0]).across).toBeCloseTo((widths[14] ?? 0) + 0.08, 6)
    // A negative margin moves them in, never past the middle.
    const inner = waterBanks(-0.012, 15)
    expect(byPlace(inner[14]?.right ?? [0, 0]).across - byPlace(inner[14]?.left ?? [0, 0]).across).toBeCloseTo((widths[14] ?? 0) - 0.024, 6)
    expect(waterBanks(-5, 4).every(bank => bank.left[0] === bank.middle[0] && bank.right[1] === bank.middle[1])).toBe(true)
  })
})

describe('welcome diorama gel', () => {
  const { vertexShader, fragmentShader } = ShaderLib.physical

  /** The code a changed shader has between two of three.js's lines. */
  const between = (shader: string, from: string, to: string): string => shader.slice(shader.indexOf(from) + from.length, shader.indexOf(to))

  /** Whether a changed shader still has every line of three.js's shader, in three.js's order. */
  const keeps = (shader: string, source: string): boolean => {
    const kept = source.split('\n')
    let next = 0
    for (const line of shader.split('\n')) if (line === kept[next]) next++
    return next === kept.length
  }

  it('adds the gel\'s motion to three.js\'s vertex shader after the lines that read a corner\'s normal and position', () => {
    const shader = gelVertexShader(vertexShader)
    expect(between(shader, '#include <common>', '#include <batching_pars_vertex>')).toContain('vec3 gelShift(vec3 place, vec3 facing)')
    const moved = between(shader, '#include <beginnormal_vertex>', '#include <morphnormal_vertex>')
    expect(moved).toContain('vec3 gelPlace = gelShift(position, objectNormal);')
    expect(moved).toContain('objectNormal = normalize(cross(')
    const placed = between(shader, '#include <begin_vertex>', '#include <morphtarget_vertex>')
    expect(placed).toContain('transformed = gelPlace;')
    expect(placed).toContain('vGelWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    expect(keeps(shader, vertexShader)).toBe(true)
    expect(shader.length).toBeGreaterThan(vertexShader.length + 2000)
    // The course in the shader is the course the body is built along.
    expect(shader).toContain('const vec2 GEL_START = vec2(1.1570, 0.6370);')
    expect(shader).toContain('const vec2 GEL_HEADING = vec2(0.1995, 0.9799);')
  })

  it('adds the gel\'s light to three.js\'s fragment shader before its lights add up, and its backdrop after the color is written', () => {
    const shader = gelFragmentShader(fragmentShader)
    const declared = between(shader, '#include <common>', '#include <packing>')
    for (const name of ['vec3 gelSky(vec3 seen, float hanging)', 'float gelCaustics(vec2 place)', 'float gelBubbles(vec3 place)']) {
      expect(declared).toContain(name)
    }
    const lit = between(shader, '#include <emissivemap_fragment>', '#include <lights_physical_fragment>')
    expect(lit.match(/totalEmissiveRadiance \+=/g)).toHaveLength(6)
    const written = between(shader, '#include <opaque_fragment>', '#include <tonemapping_fragment>')
    expect(written).toContain('gl_FragColor.rgb += gelBehind * diffuseColor.rgb * gelClear;')
    expect(keeps(shader, fragmentShader)).toBe(true)
    // Every value the two shaders read is one the material hands over.
    const read = new Set([...`${gelVertexShader(vertexShader)}\n${shader}`.matchAll(/uniform \w+ (gel\w+);/g)].map(match => match[1]))
    expect([...read].sort()).toEqual([...Object.keys(gelUniforms()), 'gelWobble'].sort())
  })

  it('relies on names three.js\'s shader parts still declare', () => {
    expect(ShaderChunk.beginnormal_vertex).toContain('vec3 objectNormal = vec3( normal );')
    expect(ShaderChunk.begin_vertex).toContain('vec3 transformed = vec3( position );')
    expect(fragmentShader).toContain('vec4 diffuseColor = vec4( diffuse, opacity );')
    expect(fragmentShader).toContain('vec3 totalEmissiveRadiance = emissive;')
    expect(ShaderChunk.normal_fragment_begin).toContain('vec3 normal = normalize( vNormal );')
    expect(ShaderChunk.color_fragment).toContain('diffuseColor *= vColor;')
    expect(ShaderChunk.opaque_fragment).toContain('gl_FragColor = vec4( outgoingLight, diffuseColor.a );')
  })

  it('refuses a shader that lacks a line the gel\'s code attaches to, or has it twice', () => {
    const line = '#include <begin_vertex>'
    const message = `The welcome diorama's gel needs three.js's shader line "${line}" exactly once.`
    expect(() => gelVertexShader(vertexShader.replace(line, ''))).toThrow(message)
    expect(() => gelVertexShader(`${vertexShader}\n${line}`)).toThrow(message)
    expect(() => gelFragmentShader(fragmentShader.replace('#include <opaque_fragment>', ''))).toThrow('#include <opaque_fragment>')
    expect(() => gelFragmentShader(vertexShader)).toThrow('#include <emissivemap_fragment>')
  })

  it('starts a scene\'s gel without motion, touch, or light', () => {
    const [values, others] = [gelUniforms(), gelUniforms()]
    expect(values.gelTime.value).toBe(0)
    expect(values.gelSway.value.toArray()).toEqual([0, 0, 0])
    expect(values.gelPoke.value.toArray()).toEqual([0, 0, 0, 1000])
    const lights = [values.gelZenith, values.gelHorizon, values.gelNadir, values.gelLamp, values.gelGlow, values.gelBack, values.gelBehind]
    for (const light of lights) {
      expect(light.value.getHex()).toBe(0x000000)
    }
    expect(values.gelSunDirection.value.length()).toBe(1)
    expect(values.gelBackDirection.value.length()).toBe(1)
    // Each scene has values of its own.
    expect(others.gelSway.value).not.toBe(values.gelSway.value)
    expect(others.gelZenith).not.toBe(values.gelZenith)
  })

  it('draws a clear, glossy solid that takes each corner\'s color, and hands the scene\'s values to its program', () => {
    const values = gelUniforms()
    const cut = new Plane()
    const [body, drops] = [new GelMaterial(values, true, [cut]), new GelMaterial(values, false, [cut])]
    expect(body).toBeInstanceOf(MeshPhysicalMaterial)
    expect(body).toMatchObject({
      vertexColors: true, transmission: 0.92, ior: 1.36, roughness: 0.16, metalness: 0, clearcoat: 1, transparent: false,
      premultipliedAlpha: true, clippingPlanes: [cut], values, wobbles: true,
    })
    expect(drops.wobbles).toBe(false)
    // Both build one program, and each tells it whether its gel moves in place.
    expect(body.customProgramCacheKey()).toBe(drops.customProgramCacheKey())
    const programs = [body, drops].map((material) => {
      const program: GelProgram = { uniforms: {}, vertexShader, fragmentShader }
      material.onBeforeCompile(program)
      return program
    })
    for (const program of programs) {
      expect(program.vertexShader).toBe(gelVertexShader(vertexShader))
      expect(program.fragmentShader).toBe(gelFragmentShader(fragmentShader))
      // The program reads the scene's values by reference, so what the scene sets later reaches it.
      expect(program.uniforms).toMatchObject(values)
      expect(program.uniforms.gelTime).toBe(values.gelTime)
    }
    expect(programs.map(program => program.uniforms.gelWobble)).toEqual([{ value: 1 }, { value: 0 }])
    for (const material of [body, drops]) material.dispose()
  })

  it('cannot be made where three.js\'s own shaders lack a line its code attaches to', () => {
    const physical = ShaderLib.physical
    const make = (): GelMaterial => new GelMaterial(gelUniforms(), true, [])
    for (const [shader, line] of [['vertexShader', '#include <begin_vertex>'], ['fragmentShader', '#include <opaque_fragment>']] as const) {
      const source = physical[shader]
      physical[shader] = source.replace(line, '')
      try {
        expect(make).toThrow(`needs three.js's shader line "${line}" exactly once`)
      } finally {
        physical[shader] = source
      }
    }
    make().dispose()
  })
})
