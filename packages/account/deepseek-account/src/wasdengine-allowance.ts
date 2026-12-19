/**
 * WASD Engine's allowance, auto recharge, and referral link (fork-owned; `wasdengine/FORK.md` lists the fork changes).
 * The WASD Engine account service reports beside the wallets how much of the plan's monthly AI usage is left and when
 * it refreshes, the credits left as a share of that allowance, the auto recharge switch, whether the account is on the
 * Unlimited tier, the account's plan and whether its AI usage is used up, and the account's referral link, never an
 * amount of usage or credits in dollars; and it switches auto recharge at `set_auto_recharge`. On Free, which includes
 * no monthly AI usage, it reports the credits left as a share of the free credits every account gets once, and that
 * they do not refresh (`refreshes: false`), beside the end of the month as a refresh time, which apps released before
 * Free changed need to read the report and which the projection leaves out. For an app whose summary request names the
 * Pro offer, the allowance of a Free account that never had a plan carries the offer the service makes it, with a link
 * to the plans page that opens its checkout. While the account can subscribe, it also names the next bigger plan, with
 * its price and about how many images or minutes of music its monthly AI usage makes, and the auto recharge switch says
 * what each recharge charges the card, with the plan whose month costs as much, and when auto recharge reached its cap
 * for the usage window. A malformed report is dropped, so it never fails the wallet read.
 */
import { z } from 'zod'
import type {
  AccountAllowance, AccountAutoRecharge, AccountAutoRechargeChange, AccountProOffer, AccountRechargePrice, AccountReferral,
} from './types.ts'
import { browserUrl, PlatformAuthError } from './protocol.ts'

/** Path of the account service's page that sends the browser on to the page that saves a card. */
export const CARD_PAGE_PATH = '/billing/checkout'
/** Path of a referral link: the account service's front page, which keeps the link's code for its sign-up form. */
export const REFERRAL_PAGE_PATH = '/'
/** Path of the Pro offer's link: the account service's plans page, which opens the offer's checkout. */
export const OFFER_PAGE_PATH = '/upgrade'

const cents = z.number().int().positive()
const paidPlan = z.enum(['pro', 'max', 'ultra'])
/** The `auto_recharge` of an allowance; a malformed one parses as absent, and so does a malformed optional member. */
const autoRecharge = z.object({
  enabled: z.boolean(), failure: z.string().nullable(), capped: z.boolean().optional().catch(undefined),
  charge_cents: cents.optional().catch(undefined), same_price_plan: paidPlan.optional().catch(undefined),
}).optional().catch(undefined)
type ReportedAutoRecharge = Exclude<z.infer<typeof autoRecharge>, undefined>

const offerLink = { url: z.string(), monthly_cents: cents }
/** The `pro_offer` of an allowance; a malformed one parses as absent. {@link projectAllowance} checks its link. */
const proOffer = z.discriminatedUnion('kind', [
  z.object({ ...offerLink, kind: z.literal('free_days'), free_days: z.number().int().min(1).max(366) }),
  z.object({ ...offerLink, kind: z.literal('first_month_price'), first_month_cents: z.number().int().min(0) }),
  z.object({ ...offerLink, kind: z.literal('first_month_percent_off'), percent_off: z.number().int().min(1).max(100) }),
  z.object({ ...offerLink, kind: z.literal('full_price') }),
]).optional().catch(undefined)

const count = z.number().int().min(0)
/** The `next_plan` of an allowance; a malformed one parses as absent. */
const nextPlan = z.object({
  plan: paidPlan, monthly_cents: cents, images: count, music_minutes: count,
}).optional().catch(undefined)

/**
 * The `allowance` of a user summary; a malformed one parses as absent, and so does a malformed optional member except
 * `refreshes_at`, whose absence means the usage does not refresh, so a malformed one drops the whole allowance.
 * `refreshes: false` also means the usage does not refresh, whatever `refreshes_at` says.
 */
export const allowance = z.object({
  remaining_percent: z.number().int().min(0).max(100),
  remaining_share: z.number().min(0).max(1),
  refreshes_at: z.iso.datetime({ offset: true }).optional(),
  refreshes: z.boolean().optional().catch(undefined),
  credits_allowance_percent: z.number().int().min(0).optional().catch(undefined),
  auto_recharge: autoRecharge,
  unlimited: z.boolean().optional().catch(undefined),
  plan: z.enum(['free', 'pro', 'max', 'ultra']).optional().catch(undefined),
  used_up: z.boolean().optional().catch(undefined),
  pro_offer: proOffer,
  next_plan: nextPlan,
}).optional().catch(undefined)

/**
 * Project a parsed auto recharge switch: whether it is on, why its last charge failed, whether it reached its cap, and
 * what each recharge charges.
 * @param recharge - the parsed `auto_recharge`.
 * @returns the switch with only the members the service sent.
 */
function projectAutoRecharge(recharge: ReportedAutoRecharge): AccountAutoRecharge {
  const price = projectRechargePrice(recharge)
  return {
    enabled: recharge.enabled,
    ...(recharge.failure === null ? {} : { failure: recharge.failure }),
    ...(recharge.capped === true ? { capped: true as const } : {}),
    ...(price === undefined ? {} : { price }),
  }
}

/**
 * @param recharge - the parsed `auto_recharge`.
 * @returns what each recharge charges, or undefined when the service sent no price, also when it named a plan.
 */
function projectRechargePrice(recharge: ReportedAutoRecharge): AccountRechargePrice | undefined {
  if (recharge.charge_cents === undefined) return undefined
  return {
    cents: recharge.charge_cents,
    ...(recharge.same_price_plan === undefined ? {} : { samePricePlan: recharge.same_price_plan }),
  }
}

/** The `referral` of a user summary; a malformed one parses as absent. {@link projectReferral} checks its link. */
export const referral = z.object({ url: z.string(), joined: z.number().int().min(0) }).optional().catch(undefined)

/**
 * Project a parsed `allowance` for account UI consumers. The Pro offer stays only when its link is the account
 * service's own plans page on `origin`, so the offer cannot send the browser anywhere else.
 * @param left - the parsed allowance.
 * @param origin - configured account service origin.
 * @returns the allowance with only the members the service sent.
 */
export function projectAllowance(left: Exclude<z.infer<typeof allowance>, undefined>, origin: string): AccountAllowance {
  const recharge = left.auto_recharge
  const offer = left.pro_offer === undefined ? undefined : projectProOffer(left.pro_offer, origin)
  return {
    remainingPercent: left.remaining_percent, remainingShare: left.remaining_share,
    ...(left.refreshes_at === undefined || left.refreshes === false ? {} : { refreshesAt: left.refreshes_at }),
    ...(left.credits_allowance_percent === undefined ? {} : { creditsPercent: left.credits_allowance_percent }),
    ...(recharge === undefined ? {} : { autoRecharge: projectAutoRecharge(recharge) }),
    ...(left.unlimited === true ? { unlimited: true as const } : {}),
    ...(left.plan === undefined ? {} : { plan: left.plan }),
    ...(left.used_up === undefined ? {} : { usedUp: left.used_up }),
    ...(offer === undefined ? {} : { proOffer: offer }),
    ...(left.next_plan === undefined ? {} : { nextPlan: {
      plan: left.next_plan.plan, monthlyCents: left.next_plan.monthly_cents,
      images: left.next_plan.images, musicMinutes: left.next_plan.music_minutes,
    } }),
  }
}

/**
 * Project a parsed `pro_offer`, keeping it only when its link is the account service's plans page on `origin`.
 * @param offer - the parsed offer.
 * @param origin - configured account service origin.
 * @returns the offer, or undefined when its link is another page or another site's.
 */
function projectProOffer(offer: Exclude<z.infer<typeof proOffer>, undefined>, origin: string): AccountProOffer | undefined {
  let url: string
  try { url = browserUrl(offer.url, origin, OFFER_PAGE_PATH) } catch { return undefined }
  const link = { url, monthlyCents: offer.monthly_cents }
  switch (offer.kind) {
    case 'free_days': return { ...link, kind: 'free-days', freeDays: offer.free_days }
    case 'first_month_price': return { ...link, kind: 'first-month-price', firstMonthCents: offer.first_month_cents }
    case 'first_month_percent_off': return { ...link, kind: 'first-month-percent-off', percentOff: offer.percent_off }
    case 'full_price': return { ...link, kind: 'full-price' }
  }
}

/**
 * Project a parsed `referral` for account UI consumers, keeping it only when its link is the account service's own
 * front page on `origin` with a `ref` code, so the shared link cannot point anywhere else.
 * @param shared - the parsed referral.
 * @param origin - configured account service origin.
 * @returns the referral, or undefined when its link is another page or another site's.
 */
export function projectReferral(shared: Exclude<z.infer<typeof referral>, undefined>, origin: string): AccountReferral | undefined {
  let url: string
  try { url = browserUrl(shared.url, origin, REFERRAL_PAGE_PATH) } catch { return undefined }
  const search = new URL(url).searchParams
  if ([...search.keys()].join() !== 'ref' || !/^[a-z0-9]{1,32}$/u.test(search.get('ref') ?? '')) return undefined
  return { url, joined: shared.joined }
}

const change = z.object({ enabled: z.boolean(), card_url: z.string().nullable() })

/**
 * Validate the reply of `set_auto_recharge`. The card page must be the account service's own {@link CARD_PAGE_PATH},
 * so the reply cannot send the browser anywhere else.
 * @param value - the reply's business payload.
 * @param origin - configured account service origin.
 * @param rewriteOrigin - map the card page to `origin`, as `rewriteBrowserOrigin` does for the sign-in pages.
 * @returns the outcome.
 * @throws PlatformAuthError with code `protocol` for a malformed reply or a card page elsewhere.
 */
export function autoRechargeChange(value: unknown, origin: string, rewriteOrigin: boolean): AccountAutoRechargeChange {
  const parsed = change.safeParse(value)
  if (!parsed.success) throw new PlatformAuthError('protocol')
  const { enabled, card_url: cardUrl } = parsed.data
  return cardUrl === null ? { enabled } : { enabled, cardUrl: browserUrl(cardUrl, origin, CARD_PAGE_PATH, rewriteOrigin) }
}
