/**
 * WASD Engine's words for the account's Pro offer (fork-owned; `wasdengine/FORK.md` lists the fork changes): the label
 * of a button that opens the offer's checkout, such as "Try Pro for free" or "Try Pro for $1", or "Upgrade to Pro" for
 * Pro at its price, and the terms that go with it, such as "Free for 14 days, then $10 a month. Cancel anytime.", and
 * the same terms for any plan at its price. The service reports the amounts in US cents; the words format them in the
 * page language.
 */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountProOffer } from '@deepseek-ai/dsh-deepseek-account/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { dollars, pageLanguage } from './wasdengine-allowance.tsx'

type Translate = PropsLocale<'settings.account'>['t']

/**
 * @param value - a whole percent, such as 50.
 * @returns the percent in the page language.
 */
function percent(value: number): string {
  return new Intl.NumberFormat(pageLanguage(), { style: 'percent', maximumFractionDigits: 0 }).format(value / 100)
}

/**
 * The label of the button that opens the offer's checkout.
 * @param offer - the account's Pro offer.
 * @param t - the `settings.account` translator.
 * @returns "Try Pro for free", "Try Pro for $1", "Try Pro for 50% off", or "Upgrade to Pro", in the page language.
 */
export function proOfferLabel(offer: AccountProOffer, t: Translate): string {
  switch (offer.kind) {
    case 'free-days': return t('proOfferFree')
    case 'first-month-price': return t('proOfferPrice', { price: dollars(offer.firstMonthCents) })
    case 'first-month-percent-off': return t('proOfferPercentOff', { percent: percent(offer.percentOff) })
    case 'full-price': return t('proOfferFullPrice')
    default: return assertNever(offer, 'proOfferLabel')
  }
}

/**
 * The offer's terms: what the first days or month cost, Pro's monthly price after them, and that it can be cancelled.
 * @param offer - the account's Pro offer.
 * @param t - the `settings.account` translator.
 * @returns a sentence or two, such as "$1 for your first month, then $10 a month. Cancel anytime."
 */
export function proOfferTerms(offer: AccountProOffer, t: Translate): string {
  const monthly = dollars(offer.monthlyCents)
  switch (offer.kind) {
    case 'free-days':
      return t('proOfferFreeTerms', { days: new Intl.NumberFormat(pageLanguage()).format(offer.freeDays), monthly })
    case 'first-month-price': return t('proOfferPriceTerms', { price: dollars(offer.firstMonthCents), monthly })
    case 'first-month-percent-off': return t('proOfferPercentOffTerms', { percent: percent(offer.percentOff), monthly })
    case 'full-price': return t('proOfferFullPriceTerms', { monthly })
    default: return assertNever(offer, 'proOfferTerms')
  }
}

/**
 * The terms of a plan at its price, worded as Pro's at its price: what it costs each month, and that it can be
 * cancelled.
 * @param monthlyCents - the plan's price per month, in US cents.
 * @param t - the `settings.account` translator.
 * @returns a sentence or two, such as "$40 a month. Cancel anytime."
 */
export function planPriceTerms(monthlyCents: number, t: Translate): string {
  return t('proOfferFullPriceTerms', { monthly: dollars(monthlyCents) })
}
