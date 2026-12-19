/**
 * The browser half's registrations: the Remote mounts before the introduction's step and the row in Settings › General
 * and unmounts after them, both follow the Host only while something reads them, picks are saved through the Remote, and
 * an introduction that finished without asking for an engine gets Godot as its choice, once.
 */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { StaticRemoteAccess, stubConfigForm, TestRemote, usePinnedBrowserLanguages, type StubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { EnginesRow } from '../src/client/EnginesRow.tsx'
import { EnginesStep, type EnginesInjected } from '../src/client/EnginesStep.tsx'
import { NS } from '../src/client/locales.ts'
import { inject, mountGameEngines } from '../src/client/mount.ts'
import type { GameEngineId, GameEnginesView } from '../src/types.ts'

usePinnedBrowserLanguages('en-US')

const CONTRIBUTION: TypertRemoteContribution = { package: '@deepseek-ai/dsh-game-engines', descriptors: [] }
const VIEW: GameEnginesView = { chosen: ['godot'], engines: [{ id: 'godot', state: 'ready', version: '4.8' }, { id: 'unreal', state: 'missing', needs: 'engine' }] }
type Answer = { ok: true; value: undefined } | { ok: false; error: { message: string } }

async function bench(allows: (action: string) => boolean = () => true) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  new StaticRemoteAccess(ctx, allows)
  const forms = new Map<string, StubConfigForm<never>>(['ui-settings-account', 'game-engines'].map(entry => [entry, stubConfigForm<never>()]))
  ctx.provide('configForms', { get: (entry: string) => forms.get(entry)!.scope } as never)
  const signals: AbortSignal[] = []
  const gameEngines = {
    follow: vi.fn(async function* (signal: AbortSignal): AsyncGenerator<GameEnginesView> {
      signals.push(signal)
      yield VIEW
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }) })
    }),
    choose: vi.fn<(engines: GameEngineId[]) => Promise<Answer>>(async () => ({ ok: true, value: undefined })),
    installEngine: vi.fn<(engine: GameEngineId) => Promise<unknown>>(async () => ({ ok: true, value: undefined })),
    acceptTerms: vi.fn<(engine: GameEngineId, version: string) => Promise<unknown>>(async () => ({ ok: true, value: undefined })),
  }
  const remote = new TestRemote(ctx)
  const step = () => ctx.slots.entries('settings.account.onboarding.engines')
  const row = () => ctx.slots.entries('settings.general.item')
  /** What was registered when the Remote mounted and unmounted. */
  const order: string[] = []
  const record = (event: string): void => { order.push(`${event} with ${String(step().length + row().length)} entries`) }
  Object.assign(remote, {
    $mount: async (contribution: TypertRemoteContribution) => {
      expect(contribution).toBe(CONTRIBUTION)
      record('mounted')
      remote.provideNamespaces({ gameEngines })
      return async () => { record('unmounted') }
    },
  })
  ctx.slots.register({
    name: 'root',
    children: {
      'settings.account.onboarding.engines': { kind: 'single', scope: 'root' },
      'settings.general.item': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  return {
    ctx, gameEngines, signals, order, step, row,
    mount: () => mountGameEngines(ctx, CONTRIBUTION),
    onboarding: forms.get('ui-settings-account')!,
    engines: forms.get('game-engines')!,
    warnings: () => ctx.logger.buffer.filter(message => message.type === 'warn').map(message => message.args.map(String).join(' ')),
  }
}

type Bench = Awaited<ReturnType<typeof bench>>
const injected = (entry: ReturnType<Bench['step']>[number]): EnginesInjected => (entry.inject!() as object) as EnginesInjected

describe('the registrations', () => {
  it('mount the Remote first and unmount it last', async () => {
    const b = await bench()
    expect(inject).toEqual(['remote', 'slots', 'locale', 'remoteAccess', 'configForms'])
    const unmount = await b.mount()
    expect(b.step().map(entry => [entry.component, entry.locale])).toEqual([[EnginesStep, NS]])
    expect(b.row().map(entry => [entry.component, entry.locale, entry.options.id, entry.options.order])).toEqual([[EnginesRow, NS, 'game-engines', 80]])
    // The step and the row show the same choice.
    expect(injected(b.step()[0]!).hooks.engines).toBe(injected(b.row()[0]!).hooks.engines)
    expect(b.ctx.locale.bind(NS)('step.title')).toBe('Choose your game engine')
    expect(b.onboarding.listenerCount() + b.engines.listenerCount()).toBe(2)
    await unmount()
    expect(b.order).toEqual(['mounted with 0 entries', 'unmounted with 0 entries'])
    expect(b.onboarding.listenerCount() + b.engines.listenerCount()).toBe(0)
  })

  it('show nothing to a Peer that may not follow the engines', async () => {
    const b = await bench(action => action !== 'gameEngines/follow')
    await b.mount()
    expect([...b.step(), ...b.row()]).toEqual([])
  })

  it('unmount the Remote when they fail', async () => {
    const b = await bench()
    vi.spyOn(b.ctx.slots, 'inject').mockImplementationOnce(() => { throw new Error('registration failed') })
    await expect(b.mount()).rejects.toThrow('registration failed')
    expect(b.order).toEqual(['mounted with 0 entries', 'unmounted with 0 entries'])
  })
})

describe('the step and the row', () => {
  it('follow the Host while something reads them, and stop with the plugin', async () => {
    const b = await bench()
    const unmount = await b.mount()
    const { engines } = injected(b.step()[0]!).hooks
    expect(b.gameEngines.follow).not.toHaveBeenCalled()
    const leave = engines.subscribe(() => {})
    await vi.waitFor(() => { expect(engines.getSnapshot().view).toEqual(VIEW) })
    leave()
    await vi.waitFor(() => { expect(b.signals[0]!.aborted).toBe(true) })
    engines.subscribe(() => {})
    await vi.waitFor(() => { expect(b.signals).toHaveLength(2) })
    await unmount()
    await vi.waitFor(() => { expect(b.signals[1]!.aborted).toBe(true) })
  })

  it('follow the Host again after it ended the stream', async () => {
    const b = await bench()
    b.gameEngines.follow.mockImplementationOnce(async function* () { yield VIEW })
    await b.mount()
    const { engines } = injected(b.step()[0]!).hooks
    engines.subscribe(() => {})
    await vi.waitFor(() => { expect(b.gameEngines.follow).toHaveBeenCalledTimes(2) })
    expect(engines.getSnapshot().view).toEqual(VIEW)
  })

  it('save picks, and say that a refused or lost one was not saved', async () => {
    const b = await bench()
    await b.mount()
    const { hooks: { engines }, toggle } = injected(b.row()[0]!)
    toggle('unreal')
    await vi.waitFor(() => { expect(b.gameEngines.choose).toHaveBeenCalledExactlyOnceWith(['unreal']) })
    expect(engines.getSnapshot()).toMatchObject({ picked: ['unreal'], saveFailed: false })
    b.gameEngines.choose.mockResolvedValueOnce({ ok: false, error: { message: 'The profile is read-only.' } })
    toggle('godot')
    await vi.waitFor(() => { expect(engines.getSnapshot().saveFailed).toBe(true) })
    b.gameEngines.choose.mockRejectedValueOnce(new Error('connection lost'))
    toggle('godot')
    expect(engines.getSnapshot().saveFailed).toBe(false)
    await vi.waitFor(() => { expect(engines.getSnapshot().saveFailed).toBe(true) })
    expect(b.warnings()).toEqual([
      'game-engines: saving the choice failed The profile is read-only.',
      'game-engines: saving the choice failed Error: connection lost',
    ])
  })

  it('install an engine again, and log a call that was lost', async () => {
    const b = await bench()
    await b.mount()
    const { install } = injected(b.step()[0]!)
    install('godot')
    expect(b.gameEngines.installEngine).toHaveBeenCalledExactlyOnceWith('godot')
    b.gameEngines.installEngine.mockRejectedValueOnce(new Error('connection lost'))
    install('unreal')
    await vi.waitFor(() => { expect(b.warnings()).toEqual(['game-engines: installing an engine failed Error: connection lost']) })
  })

  it('accept an engine\'s license, and log a call that was lost', async () => {
    const b = await bench()
    await b.mount()
    const { accept } = injected(b.row()[0]!)
    accept('unreal', '2026-12-10')
    expect(b.gameEngines.acceptTerms).toHaveBeenCalledExactlyOnceWith('unreal', '2026-12-10')
    b.gameEngines.acceptTerms.mockRejectedValueOnce(new Error('connection lost'))
    accept('unreal', '2026-12-10')
    await vi.waitFor(() => { expect(b.warnings()).toEqual(['game-engines: accepting the license of an engine failed Error: connection lost']) })
  })
})

describe('an introduction that finished without asking for an engine', () => {
  const finished = (completion: string | null) => ({ status: 'ready', value: { completion } as never }) as const
  const choice = (value: object) => ({ status: 'ready', value: value as never }) as const

  it.each(['completed', 'skipped', 'api-key'])('gets Godot as its choice, once (%s)', async (completion) => {
    const b = await bench()
    b.onboarding.publish(finished(completion))
    await b.mount()
    expect(b.engines.set).not.toHaveBeenCalled()
    // The Host leaves out a choice that was never made.
    b.engines.publish(choice({}))
    expect(b.engines.set).toHaveBeenCalledExactlyOnceWith('engines', 'godot')
    b.engines.publish(choice({ engines: null }))
    b.onboarding.publish(finished(completion))
    expect(b.engines.set).toHaveBeenCalledOnce()
  })

  it('gets it when the introduction is skipped later, and not while it runs', async () => {
    const b = await bench()
    b.engines.publish(choice({ engines: null }))
    b.onboarding.publish(finished(null))
    await b.mount()
    expect(b.engines.set).not.toHaveBeenCalled()
    b.onboarding.publish(finished('skipped'))
    expect(b.engines.set).toHaveBeenCalledExactlyOnceWith('engines', 'godot')
  })

  it('keeps a choice that was made', async () => {
    const b = await bench()
    b.engines.publish(choice({ engines: 'unreal' }))
    b.onboarding.publish(finished('completed'))
    await b.mount()
    expect(b.engines.set).not.toHaveBeenCalled()
  })

  it('logs a save that failed', async () => {
    const b = await bench()
    b.engines.set.mockRejectedValueOnce(new Error('connection lost'))
    b.engines.publish(choice({}))
    b.onboarding.publish(finished('completed'))
    await b.mount()
    await vi.waitFor(() => { expect(b.warnings()).toEqual(['game-engines: saving Godot as the choice failed Error: connection lost']) })
  })
})
