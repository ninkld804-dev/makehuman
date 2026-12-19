/**
 * Remote contribution and registration of the game add-ons' browser half: the Add-ons button after the Export /
 * Share button of each Session header, while the Peer may read the `gameAddons` Remote's project view; and the add-ons'
 * pages on each part of a game, in the Desktop introduction after its welcome, in the Your games view of a user who
 * builds games with another agent, and under the blank home's composer of a user who builds them with the built-in
 * agent, while the Peer may read the Remote's catalog. LiveShare keeps both for the owner.
 */
import type { Context } from '@deepseek-ai/cordis'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-game-addons/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { AddonsButton, type AddonsButtonInjected, type Outcome } from './AddonsButton.tsx'
import { createAreaCatalog } from './area-catalog.ts'
import { AreaShowcase, type AreaShowcaseInjected } from './AreaShowcase.tsx'
import { HomeShowcase } from './HomeShowcase.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { type AreaPagesInjected, OnboardingAreas } from './OnboardingAreas.tsx'

/** Services required before the Remote contribution mounts. */
export const inject = ['remote', 'slots', 'locale', 'remoteAccess']

/** Order of the Add-ons button in the header actions: right after the Export / Share button (-9). */
export const ADDONS_ORDER = -8

/** Order of the blank home's section among the home's frame layers: outside the click animation's (0), the outermost. */
export const HOME_SHOWCASE_ORDER = -1

type RemoteResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }

/** A Remote result as the button's outcome. */
function outcome<T>(result: RemoteResult<T>): Outcome<T> {
  return result.ok ? { value: result.value } : { error: result.error.message }
}

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'game-addons: dictionaries')
  const remote = ctx.remote.gameAddons
  ctx.remoteAccess.whenAccess('gameAddons/project', function* () {
    const injected = (): AddonsButtonInjected => ({
      readProject: async directory => outcome(await remote.project(directory)),
      setAllowed: async (id, allowed) => outcome(await remote.setAllowed(id, allowed)),
    })
    yield ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'game-addons',
      order: ADDONS_ORDER,
      locale: NS,
      inject: injected,
    }, AddonsButton))
  })
  ctx.remoteAccess.whenAccess('gameAddons/catalog', function* () {
    // One catalog serves both places: the first page that shows reads it, and every later page keeps what it read.
    const catalog = createAreaCatalog(async () => {
      try {
        const result = await remote.catalog()
        if (result.ok) return result.value
        ctx.logger.warn('game-addons: reading the add-on catalog failed', result.error.message)
      } catch (error) {
        ctx.logger.warn('game-addons: reading the add-on catalog failed', error)
      }
      return undefined
    })
    const injected = (): AreaPagesInjected => ({ hooks: { catalog } })
    yield ctx.slots.inject('settings.account.onboarding.areas', () => ctx.slots.register({
      name: 'settings.account.onboarding.areas', locale: NS, inject: injected,
    }, OnboardingAreas))
    const showcaseInjected = (): AreaShowcaseInjected => ({ ...injected(), copyText: writeClipboard })
    yield ctx.slots.inject('game-mcp.projects.areas', () => ctx.slots.register({
      name: 'game-mcp.projects.areas', locale: NS, inject: showcaseInjected,
    }, AreaShowcase))
    yield ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
      name: 'conversation.hero.frame', id: 'game-addons-areas', order: HOME_SHOWCASE_ORDER, locale: NS, inject: showcaseInjected,
    }, HomeShowcase))
  })
}

/**
 * Mount the `gameAddons` Remote, then the UI that calls it; the UI is withdrawn before the Remote.
 * @param ctx - client plugin lifetime.
 * @param contribution - generated `gameAddons` Remote definitions.
 * @returns the disposer that removes both contributions.
 */
export async function mountGameAddons(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.gameAddons', ...inject.slice(1)], registerUi)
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
