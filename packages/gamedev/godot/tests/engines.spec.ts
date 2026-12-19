/**
 * The engines beside Godot: their registration, which engine a project folder belongs to, and the readiness that a
 * Session's follow stream reports while games, folders, engines, and the user's choice change.
 */
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GameEngines, type EngineReadiness, type FollowedSession } from '../src/engines.ts'
import type { GodotRuntimeKind, GodotRuntimeView } from '../src/types.ts'
import { scratch, writeProject, type Scratch } from './helpers.ts'
import { ENGINE_READY, FakeEngine, writeEngineProject } from './other-engine.ts'

const signal = new AbortController().signal
const GODOT: GodotRuntimeView = { kind: 'libgodot', state: 'ready', version: '4.8-wasd.2' }

let dir: Scratch
beforeEach(async () => { dir = await scratch('engines') })
afterEach(() => dir.cleanup())

/** Godot's readiness, whose view and watchers a spec holds. */
class Godot implements EngineReadiness {
  current = GODOT
  readonly listeners = new Set<() => void>()
  async view(): Promise<GodotRuntimeView> { return this.current }
  latest(): GodotRuntimeView { return this.current }
  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  publish(view: GodotRuntimeView): void {
    this.current = view
    for (const listener of [...this.listeners]) listener()
  }
}

/** A Session that a stream follows: its folder and the engine of its game. */
class Followed implements FollowedSession {
  runs: GodotRuntimeKind | undefined
  readonly listeners = new Set<() => void>()
  constructor(public folder: FollowedSession['folder']) {}
  running(): GodotRuntimeKind | undefined { return this.runs }
  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Report a change of the Session's game. */
  play(kind: GodotRuntimeKind): void {
    this.runs = kind
    for (const listener of [...this.listeners]) listener()
  }
}

/** The engines with Godot chosen or not, and the other engine's plugin. */
function setup(options: { readonly godotChosen?: boolean } = {}) {
  const godot = new Godot()
  const choice = { godot: options.godotChosen ?? true }
  return { godot, choice, engines: new GameEngines(godot, () => choice.godot), unreal: new FakeEngine(dir.fakeGodot, dir.root) }
}

/** A folder in the scratch folder. */
async function folder(name: string): Promise<string> {
  const path = join(dir.root, name)
  await mkdir(path, { recursive: true })
  return path
}

/** Let the looks at a folder that a change started settle. */
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 50) })

describe('registration', () => {
  it('finds an engine until its disposer withdraws it, and refuses a second plugin of the same engine', () => {
    const { engines, unreal } = setup()
    expect(engines.find('unreal')).toBeUndefined()
    const withdraw = engines.register(unreal)
    expect(engines.find('unreal')).toBe(unreal)
    expect(engines.find('libgodot')).toBeUndefined()
    expect(() => engines.register(new FakeEngine(dir.fakeGodot, dir.root))).toThrow('Godot plugin: the engine unreal is already registered.')
    expect(unreal.listeners.size).toBe(1)
    withdraw()
    expect(engines.find('unreal')).toBeUndefined()
    expect(unreal.listeners.size).toBe(0)
    engines.register(unreal)
    expect(engines.find('unreal')).toBe(unreal)
  })
})

describe('the engine of a project', () => {
  it('is the other engine only where no Godot project is', async () => {
    const { engines, unreal } = setup()
    engines.register(unreal)
    const world = await writeEngineProject(join(dir.root, 'world'))
    const both = await writeEngineProject(await writeProject(join(dir.root, 'both')))
    expect(await engines.engineOf(world, undefined, signal)).toBe(unreal)
    expect(await engines.engineOf(dir.root, 'world', signal)).toBe(unreal)
    expect(await engines.engineOf(both, undefined, signal)).toBeUndefined()
    expect(await engines.engineOf(dir.root, 'both', signal)).toBeUndefined()
    expect(await engines.engineOf(await folder('empty'), undefined, signal)).toBeUndefined()
  })

  it('is not looked for while no other engine is registered', async () => {
    const { engines } = setup()
    expect(await engines.engineOf(dir.root, undefined, AbortSignal.abort(new Error('left')))).toBeUndefined()
  })

  it('passes on every failure but a missing Godot project', async () => {
    const { engines, unreal } = setup()
    engines.register(unreal)
    await expect(engines.engineOf(dir.root, undefined, AbortSignal.abort(new Error('left')))).rejects.toThrow('left')
  })
})

describe('the readiness a Session\'s stream reports', () => {
  it('is that of the engine whose game the Session runs or ran, whatever its folder holds', async () => {
    const { engines, unreal } = setup()
    engines.register(unreal)
    const session = new Followed(async () => dir.root)
    await writeProject(join(dir.root, 'game'))
    session.runs = 'unreal'
    const unrealGame = engines.follow(session)
    expect(await unrealGame.view(signal)).toBe(ENGINE_READY)
    expect(unrealGame.latest()).toBe(ENGINE_READY)
    const world = new Followed(async () => await writeEngineProject(join(dir.root, 'world')))
    world.runs = 'libgodot'
    expect(await engines.follow(world).view(signal)).toBe(GODOT)
  })

  it('is Godot\'s for the game of an engine whose plugin is gone', async () => {
    const { engines, unreal } = setup()
    const withdraw = engines.register(unreal)
    const session = new Followed(async () => dir.root)
    session.runs = 'unreal'
    withdraw()
    expect(await engines.follow(session).view(signal)).toBe(GODOT)
  })

  it('is that of the engine whose project the folder holds, and Godot\'s without another engine', async () => {
    const { engines, unreal, choice } = setup()
    const world = await writeEngineProject(join(dir.root, 'world'))
    const looked = vi.fn(async () => world)
    expect(await engines.follow(new Followed(looked)).view(signal)).toBe(GODOT)
    expect(looked).not.toHaveBeenCalled()
    engines.register(unreal)
    // The folder's project decides, also when the user builds games with Godot alone.
    unreal.wanted = false
    expect(await engines.follow(new Followed(looked)).view(signal)).toBe(ENGINE_READY)
    const game = await writeProject(join(dir.root, 'game'))
    choice.godot = false
    unreal.wanted = true
    expect(await engines.follow(new Followed(async () => game)).view(signal)).toBe(GODOT)
  })

  it.each([
    ['Godot alone', true, false, GODOT],
    ['both engines', true, true, GODOT],
    ['the other engine alone', false, true, ENGINE_READY],
    ['neither, such as an engine without a plugin', false, false, GODOT],
  ])('follows the choice of %s for a folder without a project, or one that cannot be read', async (_choice, godotChosen, wanted, expected) => {
    const { engines, unreal } = setup({ godotChosen })
    unreal.wanted = wanted
    engines.register(unreal)
    const empty = await folder('empty')
    expect(await engines.follow(new Followed(async () => empty)).view(signal)).toBe(expected)
    expect(await engines.follow(new Followed(async () => undefined)).view(signal)).toBe(expected)
  })
})

describe('watching the readiness', () => {
  it('reports each engine\'s changes and a game of another engine, and nothing once the stream ended', async () => {
    const { engines, unreal, godot } = setup()
    engines.register(unreal)
    const world = await writeEngineProject(join(dir.root, 'world'))
    const session = new Followed(async () => world)
    const readiness = engines.follow(session)
    await readiness.view(signal)
    const changed = vi.fn()
    const unwatch = readiness.watch(changed)
    const installing: GodotRuntimeView = { kind: 'unreal', state: 'installing' }
    unreal.publish(installing)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(readiness.latest()).toBe(installing)
    session.play('unreal')
    expect(changed).toHaveBeenCalledTimes(2)
    // The same engine's game pausing or ending changes no engine.
    session.play('unreal')
    expect(changed).toHaveBeenCalledTimes(2)
    session.play('libgodot')
    expect(changed).toHaveBeenCalledTimes(3)
    expect(readiness.latest()).toBe(GODOT)
    godot.publish({ ...GODOT, state: 'missing' })
    expect(changed).toHaveBeenCalledTimes(4)
    expect(readiness.latest()).toMatchObject({ state: 'missing' })
    unwatch()
    unreal.publish(ENGINE_READY)
    godot.publish(GODOT)
    session.play('unreal')
    engines.changed()
    await settle()
    expect(changed).toHaveBeenCalledTimes(4)
    expect([session.listeners.size, godot.listeners.size]).toEqual([0, 0])
  })

  it('looks at the folder again when an engine comes or goes and when the user chose other engines', async () => {
    const { engines, unreal, choice } = setup()
    const session = new Followed(async () => dir.root)
    const readiness = engines.follow(session)
    expect(await readiness.view(signal)).toBe(GODOT)
    const changed = vi.fn()
    readiness.watch(changed)
    unreal.wanted = false
    const withdraw = engines.register(unreal)
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(1) })
    expect(readiness.latest()).toBe(GODOT)
    // The user chooses the other engine instead of Godot.
    choice.godot = false
    unreal.wanted = true
    engines.changed()
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(2) })
    expect(readiness.latest()).toBe(ENGINE_READY)
    // A Godot project in the folder decides over the choice.
    await writeProject(join(dir.root, 'game'))
    engines.changed()
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(3) })
    expect(readiness.latest()).toBe(GODOT)
    await rm(join(dir.root, 'game'), { recursive: true })
    engines.changed()
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(4) })
    expect(readiness.latest()).toBe(ENGINE_READY)
    withdraw()
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(5) })
    expect(readiness.latest()).toBe(GODOT)
  })

  it('keeps the engine it shows when the folder cannot be looked at, and abandons the look of a stream that ended', async () => {
    const { engines, unreal } = setup()
    engines.register(unreal)
    const world = await writeEngineProject(join(dir.root, 'world'))
    const session = new Followed(async () => world)
    const readiness = engines.follow(session)
    await readiness.view(signal)
    const changed = vi.fn()
    const unwatch = readiness.watch(changed)
    session.folder = async () => { throw new Error('the Session log cannot be read') }
    engines.changed()
    await settle()
    expect(changed).not.toHaveBeenCalled()
    expect(readiness.latest()).toBe(ENGINE_READY)
    const looks: AbortSignal[] = []
    session.folder = async (looking) => {
      looks.push(looking)
      return await new Promise<string>((_resolve, reject) => { looking.addEventListener('abort', () => { reject(new Error('the stream ended')) }) })
    }
    engines.changed()
    expect(looks.map(look => look.aborted)).toEqual([false])
    unwatch()
    expect(looks.map(look => look.aborted)).toEqual([true])
    await settle()
    expect(changed).not.toHaveBeenCalled()
  })
})
