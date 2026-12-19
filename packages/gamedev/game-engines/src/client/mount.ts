/**
 * Remote contribution and registrations of the choice of game engines: the Desktop introduction's step and the row in
 * Settings › General, while the Peer may follow the `gameEngines` Remote. An installation that finished the
 * introduction before it asked for an engine, or skipped it, made its games with Godot, so Godot becomes its choice.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type {} from '@deepseek-ai/dsh-game-engines/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { GameEngineId, GameEnginesView } from '../types.ts'
import { EnginesRow } from './EnginesRow.tsx'
import { EnginesStep, type EnginesInjected } from './EnginesStep.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { createEnginesModel } from './model.ts'

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess', 'configForms']

/** Loader entry of the account plugin, whose settings hold the introduction's progress. */
const ONBOARDING_ENTRY = 'ui-settings-account'

/** Loader entry of the game engines plugin, whose settings hold the choice. */
const ENGINES_ENTRY = 'game-engines'

/** The choice as the Host serves it, which leaves out or sends null for one that was never made. */
interface EnginesSettings {
  engines?: string | null
}

/** Order of the row in Settings › General: after the language and theme rows, before the usage reports (91). */
const SETTINGS_ORDER = 80

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'game-engines: dictionaries')
  const remote = ctx.remote.gameEngines
  const choose = async (engines: readonly GameEngineId[]): Promise<boolean> => {
    try {
      const result = await remote.choose([...engines])
      if (result.ok) return true
      ctx.logger.warn('game-engines: saving the choice failed', result.error.message)
    } catch (error) {
      ctx.logger.warn('game-engines: saving the choice failed', error)
    }
    return false
  }
  ctx.remoteAccess.whenAccess('gameEngines/follow', function* () {
    const model = createEnginesModel({
      open: () => ctx.remote.$stream<GameEnginesView>({
        name: 'game engines',
        open: signal => remote.follow(signal),
        ended: () => new Error('the game engines stream ended'),
      }),
      choose,
    })
    yield () => { model.close() }
    const injected = (): EnginesInjected => ({
      hooks: { engines: model.observable },
      toggle: model.toggle,
      install: (engine) => {
        // The follow stream reports how the installation goes, its failure included.
        remote.installEngine(engine).catch((error: unknown) => { ctx.logger.warn('game-engines: installing an engine failed', error) })
      },
      accept: (engine, version) => {
        remote.acceptTerms(engine, version).catch((error: unknown) => { ctx.logger.warn('game-engines: accepting the license of an engine failed', error) })
      },
    })
    yield ctx.slots.inject('settings.account.onboarding.engines', () => ctx.slots.register({
      name: 'settings.account.onboarding.engines', locale: NS, inject: injected,
    }, EnginesStep))
    yield ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item', id: 'game-engines', order: SETTINGS_ORDER, locale: NS, inject: injected,
    }, EnginesRow))
  })
  ctx.effect(() => {
    const onboarding = ctx.configForms.get<OnboardingSettings>(ONBOARDING_ENTRY)
    const engines = ctx.configForms.get<EnginesSettings>(ENGINES_ENTRY)
    let adopted = false
    const adopt = (): void => {
      const { status, value } = engines.getSnapshot()
      if (adopted || status !== 'ready' || (value?.engines ?? null) !== null) return
      if ((onboarding.getSnapshot().value?.completion ?? null) === null) return
      adopted = true
      // The form's write names the revision of the settings it read, so the Host refuses it once a pick was saved.
      engines.set('engines', 'godot').catch((error: unknown) => { ctx.logger.warn('game-engines: saving Godot as the choice failed', error) })
    }
    const disposers = [onboarding.subscribe(adopt), engines.subscribe(adopt)]
    adopt()
    return () => { for (const dispose of disposers) dispose() }
  }, 'game-engines: Godot for an introduction that asked for no engine')
}

/**
 * Mount the `gameEngines` Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated `gameEngines` Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountGameEngines(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.gameEngines', ...inject.slice(1)], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await unmountRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}
