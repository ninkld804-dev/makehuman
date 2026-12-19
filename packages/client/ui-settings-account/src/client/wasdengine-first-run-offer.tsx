/**
 * WASD Engine's Pro offer the first time a game runs (fork-owned; `wasdengine/FORK.md` lists the fork changes): when the
 * Godot plugin reports that the user's game reached its running phase in the Session on screen (`account-ui/game-running`)
 * while the account service offers the signed-in account Pro, which it does only for a Free account that never had a
 * plan, a banner at the top of the window says that the game runs and what Pro gives it, states the offer's terms, and
 * ends with the offer's label, such as "Try Pro for free", which opens the offer's page in the browser. The banner shows
 * once on this device, which the `wasd.firstRunOffer.shown` local storage entry records; a run while no account is
 * signed in, while the balance loads, or while the service makes no offer leaves the banner for a later run.
 */
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the `shell.overlay` slot declaration.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { AccountProOffer } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from './AccountSection.tsx'
import type {} from './account-ui.ts'
import { proOfferLabel, proOfferTerms } from './wasdengine-pro-offer-copy.ts'
import { signedInOffer } from './wasdengine-pro-offer.tsx'

/** Id of the banner in `shell.overlay`. */
export const FIRST_RUN_OFFER_ID = 'wasdengine-first-run-offer'

/** The local storage entry that records that this device showed the banner. */
export const FIRST_RUN_OFFER_STORAGE_KEY = 'wasd.firstRunOffer.shown'

/** How long the banner holds at full opacity before it fades: long enough to read the offer and its terms. */
export const FIRST_RUN_OFFER_HOLD_MS = 10_000

/** The offer the banner shows. */
export interface FirstRunBanner {
  readonly offer: AccountProOffer
}

/** The banner's store and its dismissal, which the `shell.overlay` entry reads. */
export interface WasdengineFirstRunOfferInjected {
  hooks: { banner: HostObservable<FirstRunBanner | null> }
  dismiss: () => void
}

/** Props of {@link WasdengineFirstRunOffer}: the banner store, its dismissal, and the account copy. */
export type WasdengineFirstRunOfferProps =
  PropsRuntime<'shell.overlay'> & PropsLocale<'settings.account'> & InjectFace<WasdengineFirstRunOfferInjected>

/**
 * Offer Pro the first time a game runs: while the `shell.overlay` seat exists, register the banner in it and follow the
 * Godot plugin's reports of running games.
 * @param ctx - the account settings plugin's Client context.
 * @param account - the plugin's account stream, whose balance carries the offer.
 * @returns the disposer that withdraws the banner and stops following the reports.
 */
export function wasdengineFirstRunOffer(ctx: Context, account: HostObservable<AccountSnapshot>): () => void {
  const shown = createSnapshotStore<unknown>(false, { persist: { name: FIRST_RUN_OFFER_STORAGE_KEY } })
  const banner = createSnapshotStore<FirstRunBanner | null>(null)
  return ctx.slots.inject('shell.overlay', () => {
    const withdraw = ctx.slots.register({
      name: 'shell.overlay', id: FIRST_RUN_OFFER_ID, locale: 'settings.account',
      inject: (): WasdengineFirstRunOfferInjected => ({ hooks: { banner }, dismiss: () => { banner.set(null) } }),
    }, WasdengineFirstRunOffer)
    const unfollow = ctx.on('account-ui/game-running', () => {
      if (shown.getSnapshot() === true) return
      const offer = signedInOffer(account.getSnapshot())
      if (offer === undefined) return
      shown.set(true)
      banner.set({ offer })
    })
    return () => {
      unfollow()
      withdraw()
    }
  })
}

/**
 * Render the banner while it shows: the game runs, what Pro gives it, the offer's terms, and the offer's label, which
 * opens the offer's page in the browser and takes the banner down.
 * @param props - composed slot props.
 * @returns the banner, or null.
 */
export function WasdengineFirstRunOffer({ useBanner, dismiss, t }: WasdengineFirstRunOfferProps): ReactNode {
  const banner = useBanner(current => current)
  if (banner === null) return null
  const { offer } = banner
  const open = (): void => {
    window.open(offer.url, '_blank', 'noopener,noreferrer')
    dismiss()
  }
  return (
    <Toast text={t('firstRunOffer', { terms: proOfferTerms(offer, t) })} holdMs={FIRST_RUN_OFFER_HOLD_MS}
      actions={[{ label: proOfferLabel(offer, t), prefix: ' ', onClick: open }]} onDone={dismiss} />
  )
}
