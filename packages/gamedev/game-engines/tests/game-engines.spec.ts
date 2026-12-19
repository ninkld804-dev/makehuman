/**
 * The Host owner of the choice of game engines, with providers that stand in for the engine plugins: which engines
 * agents get tools for, when a chosen engine installs, what the window follows, and what its Remote refuses.
 */
import { Context } from '@deepseek-ai/cordis'
import { createVolatile, updateVolatile } from '@deepseek-ai/cosmokit'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import GameEngines, {
  type Config, type GameEngineChoice, type GameEngineId, type GameEngineProvider, type GameEngineState, type GameEnginesView,
  type GameEngineView,
} from '../src/index.ts'

/** Settle the promises that a synchronous call started. */
const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

/** An engine plugin's side: its view, its installation, and who watches it. */
function provider(id: GameEngineId, state: GameEngineState = 'missing') {
  const listeners = new Set<() => void>()
  let current: GameEngineView = { id, state }
  const change = (next: GameEngineState): GameEngineView => {
    current = { id, state: next }
    for (const listener of listeners) listener()
    return current
  }
  return {
    id, listeners, change,
    view: vi.fn<GameEngineProvider['view']>(async () => current),
    install: vi.fn<GameEngineProvider['install']>(async () => change('ready')),
    watch: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

async function start(engines?: GameEngineChoice | null) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(TypertRegistry)
  const fiber = await ctx.plugin(GameEngines, engines === undefined ? {} : { engines })
  const changes = vi.fn()
  ctx.on('game-engines/changed', changes)
  return {
    ctx, fiber, changes, service: ctx.gameEngines,
    /** Change the setting as the Loader does for a saved one. */
    save: (value: GameEngineChoice | null, paths: readonly (readonly string[])[] = [['engines']]) => {
      updateVolatile((fiber.effectiveConfig as Config).engines, createVolatile(value))
      fiber.ctx.emit('loader/volatile-update', paths)
    },
    warnings: () => ctx.logger.buffer.filter(message => message.type === 'warn').map(message => String(message.args[0])),
  }
}

describe('the choice', () => {
  it.each([
    [undefined, undefined, [true, false]],
    [null, undefined, [true, false]],
    ['godot', ['godot'], [true, false]],
    ['unreal', ['unreal'], [false, true]],
    ['both', ['godot', 'unreal'], [true, true]],
  ] as const)('gives agents the tools of exactly the chosen engines, and Godot\'s before a choice (%s)', async (engines, chosen, offers) => {
    const { service } = await start(engines)
    expect(service.chosen()).toEqual(chosen)
    expect([service.offers('godot'), service.offers('unreal')]).toEqual(offers)
  })

  it('refuses a profile that names another engine', () => {
    expect(() => GameEngines.Config({ engines: 'unity' as 'godot' })).toThrow()
  })

  it('tells the engine plugins and the window when the setting changed, and nothing when another one did', async () => {
    const { service, changes, save } = await start()
    const seen = vi.fn()
    const unreal = provider('unreal')
    service.provide(unreal)
    unreal.listeners.add(seen)
    save('unreal', [['other'], ['other', 'engines']])
    expect(changes).not.toHaveBeenCalled()
    save('unreal', [['other'], ['engines']])
    expect(changes).toHaveBeenCalledOnce()
    expect(service.offers('unreal')).toBe(true)
  })
})

describe('the installation of a chosen engine', () => {
  it.each([
    ['missing', 1], ['failed', 1], ['installing', 0], ['ready', 0], ['unsupported', 0],
  ] as const)('starts when its plugin starts while it is %s: %i times', async (state, installs) => {
    const { service } = await start('unreal')
    const unreal = provider('unreal', state)
    service.provide(unreal)
    await settle()
    expect(unreal.view).toHaveBeenCalledOnce()
    expect(unreal.install).toHaveBeenCalledTimes(installs)
  })

  it('starts when the user chooses it, and not for an engine the user did not choose', async () => {
    const { service, save } = await start()
    const godot = provider('godot')
    const unreal = provider('unreal')
    service.provide(godot)
    service.provide(unreal)
    await settle()
    expect([godot.view, unreal.view].flatMap(view => view.mock.calls)).toEqual([])
    save('unreal')
    await settle()
    expect(unreal.install).toHaveBeenCalledOnce()
    expect(godot.install).not.toHaveBeenCalled()
    save('both')
    await settle()
    expect(godot.install).toHaveBeenCalledOnce()
    // Unreal Engine is ready by now.
    expect(unreal.install).toHaveBeenCalledOnce()
  })

  it('does not start again after it failed, until the choice changes', async () => {
    const { service, save } = await start('godot')
    const godot = provider('godot')
    godot.install.mockImplementation(async () => godot.change('failed'))
    service.provide(godot)
    await settle()
    expect(godot.install).toHaveBeenCalledOnce()
    save('both')
    await settle()
    expect(godot.install).toHaveBeenCalledTimes(2)
  })

  it('reports a provider that throws, but not the end of its own wait when the plugin stops', async () => {
    const { ctx, fiber, service, warnings } = await start('both')
    const godot = provider('godot')
    godot.install.mockRejectedValue(new Error('no space left'))
    service.provide(godot)
    await settle()
    expect(warnings()).toEqual(['game-engines: installing godot failed: no space left'])
    const unreal = provider('unreal')
    unreal.install.mockImplementation(signal => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { reject(signal.reason as Error) })
    }))
    service.provide(unreal)
    await settle()
    const signal = unreal.install.mock.calls[0]![0]
    await fiber.dispose()
    await settle()
    expect(signal.reason).toEqual(new Error('The game engines plugin stopped.'))
    expect(warnings()).toHaveLength(1)
    expect(ctx.get('gameEngines')).toBeUndefined()
  })
})

describe('the providers', () => {
  it('registers one per engine and withdraws it', async () => {
    const { service } = await start()
    const first = provider('godot', 'ready')
    const withdraw = service.provide(first)
    expect(() => service.provide(provider('godot'))).toThrow('Game engines plugin: godot already has a provider.')
    expect(first.listeners.size).toBe(1)
    withdraw()
    expect(first.listeners.size).toBe(0)
    await expect(service.installEngine('godot', new AbortController().signal)).rejects.toMatchObject({ code: 'gateway/bad-request' })
    service.provide(provider('godot', 'ready'))
    await expect(service.installEngine('godot', new AbortController().signal)).resolves.toMatchObject({ id: 'godot', state: 'ready' })
  })
})

describe('the gameEngines Remote', () => {
  it('follows the choice and every engine, Godot first, through each change until it is cancelled', async () => {
    const { service, save } = await start()
    const unreal = provider('unreal', 'ready')
    service.provide(unreal)
    const cancel = new AbortController()
    const follow = service.follow(cancel.signal)[Symbol.asyncIterator]()
    const next = async () => (await follow.next()).value as GameEnginesView
    expect(await next()).toEqual({ chosen: null, engines: [{ id: 'unreal', state: 'ready' }] })
    const withdraw = service.provide(provider('godot'))
    expect(await next()).toEqual({ chosen: null, engines: [{ id: 'godot', state: 'missing' }, { id: 'unreal', state: 'ready' }] })
    unreal.change('failed')
    expect(await next()).toEqual({ chosen: null, engines: [{ id: 'godot', state: 'missing' }, { id: 'unreal', state: 'failed' }] })
    unreal.change('ready')
    expect(await next()).toMatchObject({ engines: [{ id: 'godot' }, { id: 'unreal', state: 'ready' }] })
    save('unreal')
    expect(await next()).toMatchObject({ chosen: ['unreal'] })
    withdraw()
    expect(await next()).toEqual({ chosen: ['unreal'], engines: [{ id: 'unreal', state: 'ready' }] })
    cancel.abort()
    expect(await follow.next()).toEqual({ done: true, value: undefined })
  })

  it('shows an engine whose plugin cannot tell its state as failed, beside the others, and ends when it is cancelled meanwhile', async () => {
    const { service } = await start()
    const godot = provider('godot')
    godot.view.mockRejectedValueOnce(new Error('no space left'))
    service.provide(godot)
    service.provide(provider('unreal', 'ready'))
    const cancel = new AbortController()
    const follow = service.follow(cancel.signal)[Symbol.asyncIterator]()
    expect((await follow.next()).value).toEqual({
      chosen: null, engines: [{ id: 'godot', state: 'failed', message: 'no space left' }, { id: 'unreal', state: 'ready' }],
    })
    godot.view.mockImplementationOnce(() => {
      cancel.abort(new Error('closed'))
      return Promise.reject(new Error('aborted'))
    })
    godot.change('missing')
    await expect(follow.next()).rejects.toThrow('closed')
  })

  it('ends a follow when the plugin stops', async () => {
    const { fiber, service } = await start('godot')
    const follow = service.follow(new AbortController().signal)[Symbol.asyncIterator]()
    expect((await follow.next()).value).toEqual({ chosen: ['godot'], engines: [] })
    const ended = follow.next()
    await fiber.dispose()
    expect(await ended).toEqual({ done: true, value: undefined })
  })

  it('refuses a choice of no engine, and any choice without the Settings service', async () => {
    const { service } = await start('godot')
    await expect(service.choose([])).rejects.toMatchObject({ code: 'gateway/bad-request', message: 'Choose at least one game engine.' })
    await expect(service.choose(['unreal'])).rejects.toMatchObject({ code: 'game-engines/settings-unavailable' })
    expect(service.chosen()).toEqual(['godot'])
  })

  it('refuses a choice without a profile entry to save it in', async () => {
    const { ctx, service } = await start()
    const mutate = vi.fn()
    ctx.provide('settings', { mutate } as never)
    await expect(service.choose(['unreal'])).rejects.toMatchObject({ code: 'game-engines/settings-unavailable' })
    expect(mutate).not.toHaveBeenCalled()
  })

  it('installs an engine on request, chosen or not, and refuses one that no plugin provides', async () => {
    const { service } = await start('godot')
    const unreal = provider('unreal', 'failed')
    service.provide(unreal)
    const { signal } = new AbortController()
    expect(await service.installEngine('unreal', signal)).toEqual({ id: 'unreal', state: 'ready' })
    expect(unreal.install).toHaveBeenCalledExactlyOnceWith(signal)
    await expect(service.installEngine('godot', signal)).rejects.toMatchObject({
      code: 'gateway/bad-request', message: 'No plugin provides the game engine godot.',
    })
  })

  it('records the acceptance of an engine\'s license with its provider, and refuses one without a license', async () => {
    const { service } = await start('unreal')
    const unreal = provider('unreal', 'missing')
    const accept = vi.fn((version: string, _signal: AbortSignal) => version === '2026-12-10'
      ? Promise.resolve({ id: 'unreal' as const, state: 'installing' as const })
      : Promise.reject(new Error('Read it again.')))
    service.provide({ ...unreal, accept })
    service.provide(provider('godot'))
    const { signal } = new AbortController()
    expect(await service.acceptTerms('unreal', '2026-12-10', signal)).toEqual({ id: 'unreal', state: 'installing' })
    expect(accept).toHaveBeenCalledExactlyOnceWith('2026-12-10', signal)
    await expect(service.acceptTerms('unreal', '2026-01-01', signal)).rejects.toMatchObject({ code: 'gateway/bad-request', message: 'Read it again.' })
    await expect(service.acceptTerms('godot', '2026-12-10', signal)).rejects.toMatchObject({
      code: 'gateway/bad-request', message: 'The game engine godot has no license to accept.',
    })
    const cancelled = AbortSignal.abort(new Error('cancelled'))
    await expect(service.acceptTerms('unreal', '2026-01-01', cancelled)).rejects.toThrow('cancelled')
  })
})
