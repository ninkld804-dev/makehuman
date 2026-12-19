/**
 * WASD Engine's Pro offer at the sidebar foot (fork-owned; `wasdengine/FORK.md` lists the fork changes): while the
 * account service offers the signed-in account Pro, which it does only for a Free account that never had a plan, a
 * button right above the AI usage row names the offer, such as "Try Pro for free", and states its terms
 * in its tooltip. It links the service's plans page, which goes on to the offer's checkout, where the user enters a card;
 * the Desktop app's window-open handler opens it in the default browser, and the Web UI in a new tab. In the collapsed
 * rail the button is its sparkle alone, with the label in its tooltip.
 */
import { IconSparkleMedium, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar's slot declarations, `sidebar.footer.action` among them.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { AccountProOffer } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from './AccountSection.tsx'
import { proOfferLabel, proOfferTerms } from './wasdengine-pro-offer-copy.ts'
import css from './wasdengine-pro-offer.module.css'

/** The account stream the button reads, from the account settings plugin's own snapshot. */
export interface WasdengineProOfferInjected {
  hooks: { account: HostObservable<AccountSnapshot> }
}

/** Props of {@link WasdengineProOffer}: the sidebar foot's column state, the account stream, and the account copy. */
export type WasdengineProOfferProps =
  PropsRuntime<'sidebar.footer.action'> & PropsLocale<'settings.account'> & InjectFace<WasdengineProOfferInjected>

/**
 * The offer the button and the first-run offer show: the last balance read's, while an account is signed in; absent
 * while signed out, while the balance loads, after a failed read, and while the service makes no offer. The reference
 * stays the same until another read lands.
 * @param snapshot - the account stream's snapshot.
 * @returns the offer, or undefined.
 */
export function signedInOffer(snapshot: AccountSnapshot): AccountProOffer | undefined {
  const balance = snapshot.details?.balance
  return snapshot.view?.status === 'credential-stored' && balance?.status === 'ready' ? balance.allowance?.proOffer : undefined
}

/**
 * Render the Pro offer: in the wide sidebar the sparkle and the offer's label, with the terms in the tooltip; in the
 * rail the sparkle alone, with the label in the tooltip. Nothing renders while the service makes no offer.
 * @param props - composed slot props.
 * @returns the link to the offer's plans page, or null.
 */
export function WasdengineProOffer({ wide, useAccount, t }: WasdengineProOfferProps) {
  const offer = useAccount(signedInOffer)
  if (offer === undefined) return null
  const label = proOfferLabel(offer, t)
  const terms = proOfferTerms(offer, t)
  return (
    <Tooltip label={wide ? terms : label} delayMs={500}>
      <a className={css.offer} data-collapsed={!wide} href={offer.url} target="_blank" rel="noopener noreferrer"
        aria-label={label} aria-description={terms}>
        <IconSparkleMedium size={wide ? 16 : 18} />
        {wide && <span className={css.label}>{label}</span>}
      </a>
    </Tooltip>
  )
}
