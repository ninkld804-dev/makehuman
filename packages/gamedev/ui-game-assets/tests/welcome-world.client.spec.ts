/**
 * The welcome diorama's scene without a renderer: the level's parts, their entrance, the glow behind the level, the line
 * between the finished level and the blockout and how it follows the pointer over and beside the picture, the selection
 * the pointer moves, the water's gel and how it moves, the settled pose for reduced motion and the motion after it, the
 * fit of the level into pictures of different proportions, the two color schemes, and disposal.
 */
import { Mesh, MeshBasicMaterial, Raycaster, Sprite, Vector3, type Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { dioramaParts, seeded } from '../src/client/viewer/welcome-parts.ts'
import { byCourse, GelMaterial, type GelUniforms } from '../src/client/viewer/welcome-water.ts'
import { WelcomeWorld } from '../src/client/viewer/welcome-world.ts'

/** Move a world on in frames of a sixtieth of a second. */
function run(world: WelcomeWorld, seconds: number): void {
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) world.advance(1 / 60)
}

/** The named part's group in the scene. */
function part(world: WelcomeWorld, name: string): Object3D {
  const found = world.scene.getObjectByName(name)
  if (found === undefined) throw new Error(`no part named ${name}`)
  return found
}

/** The finished surface, the blockout, and the triangles of a part, in the order the scene adds them. */
function meshes(world: WelcomeWorld, name: string): Mesh[] {
  return (part(world, name).children[0]?.children ?? []).filter((child): child is Mesh => child instanceof Mesh)
}

/** Where the middle of a part's box shows in the picture, from -1 to 1 along both axes. */
function onScreen(world: WelcomeWorld, name: string): { x: number; y: number } {
  world.scene.updateMatrixWorld(true)
  const [surface] = meshes(world, name)
  if (surface === undefined) throw new Error(`no surface for ${name}`)
  surface.geometry.computeBoundingBox()
  const middle = surface.geometry.boundingBox?.getCenter(new Vector3()) ?? new Vector3()
  const { x, y } = surface.localToWorld(middle).project(world.camera)
  return { x, y }
}

/** The level's group, which turns toward the pointer. */
function stage(world: WelcomeWorld): Object3D {
  const found = part(world, 'island').parent
  if (found === null) throw new Error('the island has no parent')
  return found
}

/** The editor's selection box, which takes the size of the selected part, from a little larger while it settles. */
function selectionBox(world: WelcomeWorld): Object3D {
  // The selection's move handles are the only things drawn in that order.
  const selection = stage(world).children.find(child => child.children.some(handle => handle.renderOrder === 12))
  const box = selection?.children[0]
  if (box === undefined) throw new Error('no selection box')
  return box
}

/** The gel material of a part's finished surface. */
function gel(world: WelcomeWorld, name: string): GelMaterial {
  const material = meshes(world, name)[0]?.material
  if (!(material instanceof GelMaterial)) throw new Error(`${name} is not gel`)
  return material
}

/** What the scene's gel reads each frame. */
function gelValues(world: WelcomeWorld): GelUniforms {
  return gel(world, 'water').values
}

/** Where a place on the pond's top shows in the picture: a distance along the water's course and to its right. */
function onPond(world: WelcomeWorld, along: number, across: number): { x: number; y: number } {
  world.scene.updateMatrixWorld(true)
  const [surface] = meshes(world, 'water')
  if (surface === undefined) throw new Error('no water')
  const [placeX, placeZ] = byCourse(along, across)
  const { x, y } = surface.localToWorld(new Vector3(placeX, 0.22, placeZ)).project(world.camera)
  return { x, y }
}

describe('welcome diorama parts', () => {
  it('builds the same level every time, each part as faces with a color and a normal at every corner', () => {
    const [first, second] = [dioramaParts(), dioramaParts()]
    const placed = (pieces: typeof first) => pieces.map(piece => [piece.name, piece.position, piece.delay])
    expect(placed(second)).toEqual(placed(first))
    expect(first.length).toBeGreaterThan(50)
    for (const [index, piece] of first.entries()) {
      for (const shape of piece.blockout === undefined ? [piece.geometry] : [piece.geometry, piece.blockout]) {
        const position = shape.getAttribute('position')
        expect(shape.index).toBeNull()
        expect(position.count % 3).toBe(0)
        expect(shape.getAttribute('color').count).toBe(position.count)
        expect(shape.getAttribute('normal').count).toBe(position.count)
      }
      const position = piece.geometry.getAttribute('position')
      expect(Array.from(second[index]?.geometry.getAttribute('position').array ?? [])).toEqual(Array.from(position.array))
      if (piece.motion?.kind === 'wave') expect(piece.motion.corners).toBeLessThan(position.count)
    }
    for (const piece of [...first, ...second]) {
      piece.geometry.dispose()
      piece.blockout?.dispose()
    }
  })

  it('makes the water of gel: one body from the pond to the fall, and three drops under the fall\'s end', () => {
    const parts = dioramaParts()
    const gels = parts.filter(piece => piece.shading === 'gel')
    expect(gels.map(piece => piece.name)).toEqual(['water', 'drop', 'drop', 'drop'])
    // Gel has many smooth faces, so each gel part brings a shape of few faces for the blockout; no other part does.
    expect(parts.filter(piece => piece.blockout !== undefined)).toEqual(gels)
    for (const piece of gels) {
      expect(piece.blockout?.getAttribute('position').count).toBeLessThan(piece.geometry.getAttribute('position').count / 8)
    }
    const [water, ...drops] = gels
    expect(water).toMatchObject({ ground: true, position: [0, 0, 0] })
    expect(water?.motion).toBeUndefined()
    // The drops leave the fall's end one after another and fall the same way.
    expect(drops.map(drop => drop.motion)).toEqual([0, 1 / 3, 2 / 3].map(phase => ({ kind: 'fall', length: 0.95, period: 2.1, phase })))
    expect(drops.every(drop => Math.abs(drop.position[1] - (-2.7 + 0.07)) < 1e-9)).toBe(true)
    // The pond's bed, which shows through the gel, comes before the water and takes the sun's light.
    const bed = parts.findIndex(piece => piece.name === 'pond')
    expect(parts[bed]).toMatchObject({ shading: 'lit', ground: true })
    expect(parts[bed + 1]).toBe(water)
    for (const piece of parts) {
      piece.geometry.dispose()
      piece.blockout?.dispose()
    }
  })

  it('starts with the island, adds every later part after the one before it, and starts the selection on one part', () => {
    const parts = dioramaParts()
    expect(parts[0]).toMatchObject({ name: 'island', delay: 0, ground: true })
    expect(parts.every((piece, index) => index === 0 || piece.delay >= (parts[index - 1]?.delay ?? 0))).toBe(true)
    expect(parts.filter(piece => piece.selected === true).map(piece => piece.name)).toEqual(['round tree'])
    // The ground and the details of larger parts are not what a pointer selects.
    expect(parts.filter(piece => piece.detail === true).map(piece => piece.name).sort()).toEqual(['drop', 'drop', 'drop', 'flame', 'treasure', 'windows'])
    for (const piece of parts) {
      piece.geometry.dispose()
      piece.blockout?.dispose()
    }
  })

  it('repeats a random sequence for a seed', () => {
    const [first, second] = [seeded(7), seeded(7)]
    const values = Array.from({ length: 20 }, () => first())
    expect(Array.from({ length: 20 }, () => second())).toEqual(values)
    expect(values.every(value => value >= 0 && value < 1)).toBe(true)
    expect(new Set(values).size).toBe(20)
    expect(seeded(8)()).not.toBe(values[0])
  })
})

describe('welcome diorama scene', () => {
  it('assembles the level part by part as a blockout, then sweeps the finished side in from the left', () => {
    const world = new WelcomeWorld('dark')
    expect(part(world, 'island').visible).toBe(false)
    expect(world.line).toBeLessThan(-1)
    run(world, 0.2)
    expect(part(world, 'island').visible).toBe(true)
    expect(part(world, 'hero').visible).toBe(false)
    // Until the blockout stands, the line waits left of the picture, so nothing shows finished.
    run(world, 1.4)
    expect(world.line).toBe(-1.6)
    run(world, 0.4)
    const entering = world.line
    expect(entering).toBeGreaterThan(-1.6)
    expect(entering).toBeLessThan(-0.5)
    // A new size or color scheme in the middle of the sweep leaves the line where it is.
    world.setAspect(1.4)
    world.setColorScheme('light')
    expect(world.line).toBe(entering)
    run(world, 2)
    expect(world.scene.getObjectsByProperty('visible', false).filter(object => object.parent === stage(world))).toEqual([])
    expect(world.line).toBeGreaterThan(-0.5)
    expect(world.line).toBeLessThan(0.5)
    expect(part(world, 'hero').scale.x).toBeCloseTo(1, 5)
    world.dispose()
  })

  it('keeps the finished level left of the line and the blockout right of it', () => {
    const world = new WelcomeWorld('dark')
    run(world, 6)
    const left = new Vector3(world.line - 0.3, 0, 0.5).unproject(world.camera)
    const right = new Vector3(world.line + 0.3, 0, 0.5).unproject(world.camera)
    expect(world.finished.distanceToPoint(left)).toBeGreaterThan(0)
    expect(world.finished.distanceToPoint(right)).toBeLessThan(0)
    expect(world.blockout.distanceToPoint(left)).toBeLessThan(0)
    expect(world.blockout.distanceToPoint(right)).toBeGreaterThan(0)
    // The line leans: its top crosses the picture right of its bottom.
    const top = new Vector3(world.line, 1, 0.5).unproject(world.camera)
    const bottom = new Vector3(world.line, -1, 0.5).unproject(world.camera)
    expect(world.finished.distanceToPoint(top)).toBeGreaterThan(0)
    expect(world.finished.distanceToPoint(bottom)).toBeLessThan(0)
    const [surface, shape, triangles] = meshes(world, 'tower')
    expect([surface, shape, triangles].map(mesh => (Array.isArray(mesh?.material) ? [] : mesh?.material.clippingPlanes))).toEqual([
      [world.finished], [world.blockout], [world.blockout],
    ])
    // The blockout shows a part's own shape.
    expect([shape?.geometry, triangles?.geometry]).toEqual([surface?.geometry, surface?.geometry])
    world.dispose()
  })

  it('draws the water as gel that wobbles in place and throws no shadow, and its blockout from the shape of few faces', () => {
    const world = new WelcomeWorld('dark')
    const [surface, shape, triangles] = meshes(world, 'water')
    const [water, drop] = [gel(world, 'water'), gel(world, 'drop')]
    expect(water.wobbles).toBe(true)
    // A drop moves as a whole and keeps its shape; it reads the same values as the body.
    expect(drop.wobbles).toBe(false)
    expect(drop.values).toBe(water.values)
    expect(world.scene.getObjectsByProperty('name', 'drop').map(found => gel(world, found.name))).toEqual([drop, drop, drop])
    expect([water.clippingPlanes, drop.clippingPlanes]).toEqual([[world.finished], [world.finished]])
    // Gel lets the sun through; the shadows of other parts still fall on it.
    expect([surface?.castShadow, surface?.receiveShadow]).toEqual([false, true])
    expect(meshes(world, 'pond')[0]).toMatchObject({ castShadow: true, receiveShadow: true })
    expect(shape?.geometry).toBe(triangles?.geometry)
    expect(shape?.geometry).not.toBe(surface?.geometry)
    expect(shape?.geometry.getAttribute('position').count).toBeLessThan((surface?.geometry.getAttribute('position').count ?? 0) / 8)
    expect([shape, triangles].map(mesh => (Array.isArray(mesh?.material) ? [] : mesh?.material.clippingPlanes))).toEqual([
      [world.blockout], [world.blockout],
    ])
    world.dispose()
  })

  it('lights the gel in each color scheme\'s colors, from the sun in front and the glow behind the level', () => {
    const world = new WelcomeWorld('dark')
    const values = gelValues(world)
    const lights = (): number[][] => (
      [values.gelZenith, values.gelHorizon, values.gelNadir, values.gelLamp, values.gelGlow, values.gelBack, values.gelBehind]
        .map(light => light.value.toArray())
    )
    const dark = lights()
    expect(dark.every(light => Math.max(...light) > 0)).toBe(true)
    // The lamp is far brighter than the sky, so that the faint mirror of the gel's surface shows it as a white line.
    expect(Math.min(...values.gelLamp.value.toArray())).toBeGreaterThan(20 * Math.max(...values.gelZenith.value.toArray()))
    world.setColorScheme('light')
    expect(lights()).not.toEqual(dark)
    expect(Math.min(...values.gelBehind.value.toArray())).toBeGreaterThan(1)
    world.setColorScheme('dark')
    expect(lights()).toEqual(dark)
    // The sun stands above the level's front left; the glow lies behind the level, away from the camera.
    const [sun, back] = [values.gelSunDirection.value, values.gelBackDirection.value]
    expect(sun.length()).toBeCloseTo(1, 10)
    expect(back.length()).toBeCloseTo(1, 10)
    expect(sun.x).toBeLessThan(-0.3)
    expect(sun.y).toBeGreaterThan(0.6)
    expect(sun.z).toBeGreaterThan(0.3)
    expect(back.dot(world.camera.getWorldDirection(new Vector3()))).toBeGreaterThan(0.8)
    world.dispose()
  })

  it('draws the glow behind the level, where the level\'s surfaces hide it', () => {
    const world = new WelcomeWorld('dark')
    const glows = world.scene.children.filter((child): child is Sprite => child instanceof Sprite)
    expect(glows).toHaveLength(1)
    const [glow] = glows
    // three.js draws it after the level, as it is transparent; the depth test keeps it out of the level's way.
    expect(glow?.material).toMatchObject({ transparent: true, depthTest: true, depthWrite: false })
    world.scene.updateMatrixWorld(true)
    const eye = world.camera.position
    expect(glow?.position.distanceTo(eye)).toBeGreaterThan(part(world, 'island').getWorldPosition(new Vector3()).distanceTo(eye) + 4)
    world.dispose()
  })

  it('moves the gel with the time, lets it lag behind the level\'s turn and swing back, and never past its limit', () => {
    const world = new WelcomeWorld('dark')
    const values = gelValues(world)
    run(world, 5)
    expect(values.gelTime.value).toBeCloseTo(5, 6)
    // The idle level sways slowly, which leaves the gel all but upright.
    expect(values.gelSway.value.length()).toBeLessThan(0.01)
    // A pointer far to the right turns the level fast.
    world.setPointer({ x: 3, y: 0 })
    const leans: Vector3[] = []
    for (let frame = 0; frame < 90; frame++) {
      world.advance(1 / 60)
      leans.push(values.gelSway.value.clone())
    }
    const most = leans.reduce((far, lean) => (lean.length() > far.length() ? lean : far))
    expect(most.length()).toBeGreaterThan(0.03)
    expect(most.length()).toBeLessThan(0.1)
    // The gel leans level with the ground, and swings back past upright.
    expect(Math.abs(most.y)).toBeLessThan(most.length() * 0.2)
    expect(leans.some(lean => lean.dot(most) < -0.0001)).toBe(true)
    run(world, 5)
    expect(values.gelSway.value.length()).toBeLessThan(0.01)
    expect(values.gelTime.value).toBeCloseTo(11.5, 6)
    world.dispose()
  })

  it('starts rings where the pointer touches the water, and new ones only after a rest and from another place', () => {
    const world = new WelcomeWorld('dark')
    const poke = gelValues(world).gelPoke.value
    run(world, 5)
    expect(poke.w).toBe(1000)
    const [first, second] = [byCourse(0.5, -0.1), byCourse(0.95, 0.12)]
    world.setPointer(onPond(world, 0.5, -0.1))
    world.advance(1 / 60)
    // The touch is where the pointer met the gel's top, in the water's own space, and its rings start now.
    expect(new Vector3(poke.x, poke.y, poke.z).distanceTo(new Vector3(first[0], 0.22, first[1]))).toBeLessThan(0.08)
    expect(poke.w).toBe(0)
    const touched = poke.clone()
    // The water is ground: the pointer over it leaves the selection where it was.
    expect(world.selected).toBe('round tree')
    // While the rings spread, another place starts none; the rings only grow older.
    run(world, 0.5)
    world.setPointer(onPond(world, 0.95, 0.12))
    world.advance(1 / 60)
    expect([poke.x, poke.y, poke.z]).toEqual([touched.x, touched.y, touched.z])
    expect(poke.w).toBeCloseTo(0.5 + 1 / 60, 6)
    // After the rest, the pointer at the other place starts new rings there.
    run(world, 0.5)
    world.setPointer(onPond(world, 0.95, 0.12))
    world.advance(1 / 60)
    expect(new Vector3(poke.x, poke.y, poke.z).distanceTo(new Vector3(second[0], 0.22, second[1]))).toBeLessThan(0.08)
    expect(poke.w).toBeLessThan(0.2)
    // Away from the water the rings die away and no new ones start.
    world.setPointer(undefined)
    const last = poke.clone()
    run(world, 3)
    expect([poke.x, poke.y, poke.z]).toEqual([last.x, last.y, last.z])
    expect(poke.w).toBeGreaterThan(3)
    world.dispose()
  })

  it('lets each drop swell at the fall\'s end, fall ever faster as it stretches, and shrink away', () => {
    const world = new WelcomeWorld('dark')
    run(world, 5)
    const body = part(world, 'drop').children[0]
    if (body === undefined) throw new Error('no drop')
    const frames: { y: number; width: number; height: number }[] = []
    // One round of 2.1 seconds.
    for (let frame = 0; frame < 126; frame++) {
      world.advance(1 / 60)
      frames.push({ y: body.position.y, width: body.scale.x, height: body.scale.y })
    }
    expect(Math.max(...frames.map(frame => frame.y))).toBeLessThanOrEqual(0)
    expect(Math.max(...frames.map(frame => frame.y))).toBeGreaterThan(-0.001)
    expect(Math.min(...frames.map(frame => frame.y))).toBeLessThan(-0.9)
    expect(Math.min(...frames.map(frame => frame.y))).toBeGreaterThanOrEqual(-0.95)
    // A falling drop is longer than it is wide, and it is all but gone at the top and at the bottom.
    expect(frames.every(frame => frame.height >= frame.width && frame.width > 0)).toBe(true)
    expect(Math.max(...frames.map(frame => frame.height / frame.width))).toBeGreaterThan(2)
    expect(Math.min(...frames.map(frame => frame.width))).toBeLessThan(0.01)
    expect(Math.max(...frames.map(frame => frame.width))).toBeGreaterThan(0.8)
    // It gains speed on the way down: the second half of the fall takes less time than the first.
    const falling = frames.filter(frame => frame.y < -0.01 && frame.y > -0.94)
    expect(falling.filter(frame => frame.y > -0.475).length).toBeGreaterThan(falling.filter(frame => frame.y <= -0.475).length)
    world.dispose()
  })

  it('moves the line under a pointer over the picture and turns the level toward it, and idles again once the pointer leaves', () => {
    const [right, left] = [new WelcomeWorld('dark'), new WelcomeWorld('dark')]
    run(right, 4)
    run(left, 4)
    right.setPointer({ x: 0.3, y: 0.3 })
    left.setPointer({ x: -0.3, y: -0.3 })
    run(right, 3)
    run(left, 3)
    expect(right.line).toBeCloseTo(0.3, 3)
    expect(left.line).toBeCloseTo(-0.3, 3)
    // Near the picture's middle the level turns in step with the pointer: 0.26 radians sideways and 0.09 up or down
    // for each half of the picture.
    expect(stage(right).rotation.y - stage(left).rotation.y).toBeCloseTo(0.3 * 0.26 * 2, 2)
    expect(stage(left).rotation.x - stage(right).rotation.x).toBeCloseTo(0.3 * 0.09 * 2, 2)
    right.setPointer(undefined)
    run(right, 8)
    expect(right.line).toBeGreaterThan(-0.17)
    expect(right.line).toBeLessThan(0.33)
    left.setPointer(undefined)
    run(left, 4)
    expect(stage(right).rotation.x).toBeCloseTo(0, 3)
    for (const world of [right, left]) world.dispose()
  })

  it('follows a pointer left of the picture with the line from afar, which comes over to a pointer that enters from there', () => {
    const world = new WelcomeWorld('dark')
    world.setStill(true)
    /** The line's place for a pointer at a place along the picture's width. */
    const lineAt = (x: number): number => {
      world.setPointer({ x, y: 0 })
      return world.line
    }
    // For a pointer at the picture's left edge the line stands near the middle. Further left it follows at about a
    // fifth of the pointer's pace, and it stays in the picture however far the pointer goes.
    expect(lineAt(-1)).toBe(0.05)
    expect(lineAt(-2)).toBeCloseTo(-0.17, 10)
    expect(lineAt(-3)).toBeCloseTo(-0.39, 10)
    expect(lineAt(-9)).toBe(-0.5)
    // The line does not jump as the pointer crosses the edge. It comes over as the pointer moves in, and is under
    // the pointer from 0.6 inside the edge on.
    expect(lineAt(-0.999)).toBeCloseTo(lineAt(-1.001), 2)
    expect(lineAt(-0.7)).toBeCloseTo(-0.292, 10)
    expect(lineAt(-0.4)).toBeCloseTo(-0.4, 10)
    expect(lineAt(-0.25)).toBe(-0.25)
    // Right of the picture the line stands at the right edge, and the pointer's height does not move it.
    expect(lineAt(1.8)).toBe(1)
    world.setPointer({ x: 0.2, y: 1.6 })
    expect(world.line).toBe(0.2)
    world.dispose()
  })

  it('turns the level further toward a pointer beside the picture than toward one at its edge, up to a limit', () => {
    const idle = new WelcomeWorld('dark')
    // A pointer at the picture's corner, one as far beside the picture as the introduction's button, and one far away.
    const worlds = [1, 2.2, 9].map((place) => {
      const world = new WelcomeWorld('dark')
      world.setPointer({ x: -place, y: place })
      return world
    })
    for (const world of [idle, ...worlds]) run(world, 5)
    const sideways = worlds.map(world => stage(idle).rotation.y - stage(world).rotation.y)
    const upward = worlds.map(world => stage(idle).rotation.x - stage(world).rotation.x)
    expect(sideways[0]).toBeCloseTo(0.2273, 3)
    expect(sideways[1]).toBeCloseTo(0.3506, 3)
    expect(sideways[2]).toBeCloseTo(1.5 * 0.26, 3)
    expect(upward[0]).toBeCloseTo(0.0787, 3)
    expect(upward[1]).toBeCloseTo(0.1214, 3)
    expect(upward[2]).toBeCloseTo(1.5 * 0.09, 3)
    // The line follows the pointer by the button from afar meanwhile, and the selection stays where it was.
    expect(worlds[1]?.line).toBeCloseTo(-0.214, 3)
    expect(worlds.map(world => world.selected)).toEqual(['round tree', 'round tree', 'round tree'])
    for (const world of [idle, ...worlds]) world.dispose()
  })

  it('looks for a part under the pointer only while the pointer is over the picture', () => {
    const cast = vi.spyOn(Raycaster.prototype, 'intersectObjects')
    const world = new WelcomeWorld('dark')
    world.setStill(true)
    world.setPointer(onScreen(world, 'chest'))
    expect(world.selected).toBe('chest')
    expect(cast).toHaveBeenCalledOnce()
    for (const pointer of [{ x: -1.2, y: 0 }, { x: 1.2, y: 0 }, { x: 0, y: -1.2 }, { x: 0, y: 1.2 }]) world.setPointer(pointer)
    expect(cast).toHaveBeenCalledOnce()
    expect(world.selected).toBe('chest')
    cast.mockRestore()
    world.dispose()
  })

  it('moves the selection to the part under the pointer, and leaves it over the ground and when the pointer leaves', () => {
    const world = new WelcomeWorld('dark')
    world.setStill(true)
    expect(world.selected).toBe('round tree')
    world.setPointer(onScreen(world, 'chest'))
    expect(world.selected).toBe('chest')
    world.setPointer(onScreen(world, 'hero'))
    expect(world.selected).toBe('hero')
    // Bare grass at the island's front: the ground stops the ray and selects nothing.
    world.scene.updateMatrixWorld(true)
    const grass = stage(world).localToWorld(new Vector3(0.9, 0, 2.2)).project(world.camera)
    world.setPointer({ x: grass.x, y: grass.y })
    expect(world.selected).toBe('hero')
    world.setPointer({ x: -0.98, y: 0.98 })
    expect(world.selected).toBe('hero')
    world.setPointer(undefined)
    expect(world.selected).toBe('hero')
    world.dispose()
  })

  it('selects nothing while the level still assembles', () => {
    const world = new WelcomeWorld('dark')
    run(world, 1.5)
    world.setPointer(onScreen(world, 'tower'))
    run(world, 0.3)
    expect(world.selected).toBe('round tree')
    run(world, 0.5)
    expect(world.selected).not.toBe('round tree')
    world.dispose()
  })

  it('holds the settled level still for reduced motion, where the line follows the pointer at once', () => {
    const world = new WelcomeWorld('light')
    world.setPointer({ x: 0.9, y: 0.9 })
    world.setStill(true)
    expect(world.line).toBe(0.9)
    world.setPointer(undefined)
    expect(world.line).toBe(0.08)
    expect(world.scene.getObjectsByProperty('visible', false).filter(object => object.parent === stage(world))).toEqual([])
    const hero = part(world, 'hero').children[0]
    const before = hero?.position.clone()
    world.advance(0.7)
    expect(hero?.position).toEqual(before)
    world.setPointer({ x: -0.3, y: 1 })
    expect(world.line).toBe(-0.3)
    expect(stage(world).rotation.toArray().slice(0, 3)).toEqual([0, 0, 0])
    // The gel stands upright in the settled level's pose, and a pointer on the water starts no rings.
    const { gelTime, gelSway, gelPoke } = gelValues(world)
    world.setPointer(onPond(world, 0.5, 0))
    expect(world.line).toBeCloseTo(onPond(world, 0.5, 0).x, 6)
    expect([gelTime.value, gelSway.value.toArray(), gelPoke.value.w]).toEqual([60, [0, 0, 0], 1000])
    // Motion picks up from the settled level, not from the entrance.
    world.setStill(false)
    world.advance(0.7)
    expect(hero?.position).not.toEqual(before)
    expect(part(world, 'island').visible).toBe(true)
    world.dispose()
  })

  it('keeps the selection settled and starts no old rings again once the level moves after holding still', () => {
    const world = new WelcomeWorld('dark')
    const poke = gelValues(world).gelPoke.value
    // Past the settled time of the still level, at a moment the level hardly sways, so the pointer meets what it is put over.
    world.advance(69.8)
    world.setPointer(onScreen(world, 'chest'))
    world.advance(1 / 60)
    world.setPointer(onPond(world, 0.5, -0.1))
    world.advance(1 / 60)
    world.setPointer(undefined)
    expect(world.selected).toBe('chest')
    expect(poke.w).toBeLessThan(0.1)
    const box = selectionBox(world)
    run(world, 0.5)
    const settled = box.scale.clone()
    // The still level's clock goes back to its settled time, before the selection and the touch.
    world.setStill(true)
    world.setStill(false)
    expect(box.scale).toEqual(settled)
    world.advance(10.5)
    expect(box.scale).toEqual(settled)
    expect(poke.w).toBe(1000)
    // A touch at another place starts rings at once.
    world.setPointer(onPond(world, 0.95, 0.12))
    world.advance(1 / 60)
    expect(poke.w).toBe(0)
    // A part selected while the level holds still shows its settled box, also once the level moves again.
    world.setStill(true)
    world.setPointer(onScreen(world, 'hero'))
    expect(world.selected).toBe('hero')
    const hero = box.scale.clone()
    world.setPointer(undefined)
    world.setStill(false)
    expect(box.scale).toEqual(hero)
    world.dispose()
  })

  it('fits the whole level into tall and wide pictures', () => {
    const world = new WelcomeWorld('dark')
    world.setStill(true)
    const corner = new Vector3()
    const distances: number[] = []
    for (const aspect of [0.5, 0.78, 1, 1.6, 2.4]) {
      world.setAspect(aspect)
      world.scene.updateMatrixWorld(true)
      let [farthestX, farthestY] = [0, 0]
      for (const piece of dioramaParts()) {
        const [surface] = meshes(world, piece.name)
        const position = surface?.geometry.getAttribute('position')
        for (let index = 0; index < (position?.count ?? 0); index++) {
          if (position === undefined || surface === undefined) continue
          surface.localToWorld(corner.fromBufferAttribute(position, index)).project(world.camera)
          farthestX = Math.max(farthestX, Math.abs(corner.x))
          farthestY = Math.max(farthestY, Math.abs(corner.y))
        }
        piece.geometry.dispose()
        piece.blockout?.dispose()
      }
      expect(Math.max(farthestX, farthestY)).toBeLessThan(0.95)
      // The level fills the picture along the side that limits it.
      expect(Math.max(farthestX, farthestY)).toBeGreaterThan(0.8)
      distances.push(world.camera.position.distanceTo(new Vector3(0.45, 0.1, 0)))
      expect(world.camera.aspect).toBe(aspect)
    }
    // A narrow picture puts the camera farther back; pictures the height limits share one distance.
    expect(distances[0]).toBeGreaterThan(distances[1] ?? 0)
    expect(distances[1]).toBeGreaterThan(distances[2] ?? 0)
    expect(distances[3]).toBe(distances[2])
    expect(distances[4]).toBe(distances[2])
    world.dispose()
  })

  it('draws the blockout and the editor\'s marks in each color scheme\'s colors', () => {
    const world = new WelcomeWorld('dark')
    const triangles = meshes(world, 'island')[2]?.material as MeshBasicMaterial
    const shape = meshes(world, 'island')[1]?.material as MeshBasicMaterial
    expect(triangles.wireframe).toBe(true)
    const dark = [triangles.color.getHex(), shape.color.getHex()]
    world.setColorScheme('light')
    const light = [triangles.color.getHex(), shape.color.getHex()]
    expect(light).not.toEqual(dark)
    world.setColorScheme('dark')
    expect([triangles.color.getHex(), shape.color.getHex()]).toEqual(dark)
    world.dispose()
  })

  it('releases its geometries, materials, and textures', () => {
    const world = new WelcomeWorld('dark')
    const [surface, , triangles] = meshes(world, 'tower')
    const disposed = { geometry: vi.fn(), finished: vi.fn(), triangles: vi.fn(), gel: vi.fn(), rough: vi.fn() }
    surface?.geometry.addEventListener('dispose', disposed.geometry)
    gel(world, 'water').addEventListener('dispose', disposed.gel)
    meshes(world, 'water')[1]?.geometry.addEventListener('dispose', disposed.rough)
    if (surface !== undefined && !Array.isArray(surface.material)) surface.material.addEventListener('dispose', disposed.finished)
    if (triangles !== undefined && !Array.isArray(triangles.material)) triangles.material.addEventListener('dispose', disposed.triangles)
    world.dispose()
    expect(disposed.geometry).toHaveBeenCalledOnce()
    expect(disposed.finished).toHaveBeenCalledOnce()
    expect(disposed.triangles).toHaveBeenCalledOnce()
    // The water's gel and the shape its blockout shows go too.
    expect(disposed.gel).toHaveBeenCalledOnce()
    expect(disposed.rough).toHaveBeenCalledOnce()
  })
})
