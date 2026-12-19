/**
 * WASD Engine's out-of-usage tile (fork-owned; `wasdengine/FORK.md` lists the fork changes). A turn that the gateway
 * refused because the signed-in account's AI usage is used up (`ACCOUNT_QUOTA`) ends in the transcript with this tile,
 * where the agent's reply would be, in place of Chat's failure row, and its Failed status gives way to
 * {@link WasdengineUsageStatus}. While the account service reports the usage used up, the tile says why, a Free
 * account's free AI credits, which do not refresh, or the usage until the day it refreshes, and how to get more: a Free
 * account upgrades to Pro, through the offer of Pro that the account's A/B test makes when the service sends one
 * ({@link UsageTileOffer}), or pays as it goes with auto recharge; a Pro or Max plan upgrades or turns on auto
 * recharge; the top plan turns on auto recharge. The next plan's line says about how many images or minutes of music
 * its monthly usage makes, with its price, never the usage in dollars. A line says what each recharge costs, while the
 * service reports it, and the Turn on auto recharge button switches auto recharge as Settings' switch does, opening the
 * card page in the browser while no card is saved; once auto recharge is on, the tile says the next message buys more
 * credits, and once it bought all it may this window, says so and offers no recharge. A failed auto recharge charge's
 * reason shows under the text. On Desktop the plans page opens in the app's account page view, which reads the account
 * again once it closes; an offer's page, and on the Web every page, opens in the browser, and the app reads the account
 * again each time it regains focus, until the usage is back, and after the card page also until auto recharge reads as
 * on or at its cap. The tile cannot be dismissed; once the account has usage again, it shrinks to one line that says
 * why the turn stopped.
 * {@link WasdengineQuotaHandoff} takes down the refused turn's quota notice while the account reads as used up, so
 * upstream's quota Modal does not show.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button, IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { QuotaNoticeOwnerProps, TurnFailureOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  AccountAllowance, AccountAutoRechargeChange, AccountNextPlan, AccountRechargePrice,
} from '@deepseek-ai/dsh-deepseek-account/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { AccountSnapshot } from './AccountSection.tsx'
import { AccountQuotaNotice, type AccountQuotaNoticeInjected } from './AccountQuotaNotice.tsx'
import type { PlatformPages } from './platform-pages.ts'
import { dollars, pageLanguage, useAutoRechargeChange } from './wasdengine-allowance.tsx'
import { planPriceTerms } from './wasdengine-pro-offer-copy.ts'
import css from './wasdengine-usage-tile.module.css'

type Translate = PropsLocale<'settings.account'>['t']

/** The offer of Pro that a Free account's A/B test makes, worded for the tile. */
export interface UsageTileOffer {
  /** The button's label, such as "Try Pro for free". */
  readonly label: string
  /**
   * The offer's terms, shown under the text, such as "Free for 14 days, then $10 a month. Cancel anytime."; absent when
   * the label says all.
   */
  readonly terms?: string
  /** The account service's page that opens the offer's checkout, opened in the browser. */
  readonly url: string
}

/** Injected share of the tile's `conversation.chat.turn-failure.row` entry. */
export interface WasdengineUsageTileInjected {
  readonly hooks: {
    readonly account: HostObservable<AccountSnapshot>
  }
  /** Desktop only: show the plans page in the app's account page view, which reads the account again once it closes. */
  readonly openPlatformPage?: PlatformPages['open']
  /** Read the account again. */
  readonly refreshAccount: () => Promise<void>
  /**
   * Turn auto recharge on or off, then read the balance again.
   * @param enabled - whether auto recharge should be on.
   * @returns the outcome, or null when the account is absent or changed.
   */
  readonly setAutoRecharge: (enabled: boolean) => Promise<AccountAutoRechargeChange | null>
  /**
   * The offer of Pro that the account's A/B test makes, worded in the account copy; absent, or returning undefined,
   * while the service sends none, and the button opens the plans page.
   */
  readonly offerOf?: (allowance: AccountAllowance, t: Translate) => UsageTileOffer | undefined
}

/** Injected share of the `shell.quota-notice` entry that leaves the account quota notice to the tile. */
export interface WasdengineQuotaHandoffInjected extends AccountQuotaNoticeInjected {
  /** Read the account again. */
  readonly refreshAccount: () => Promise<void>
}

type UsageTileProps = PropsRuntime<'conversation.chat.turn-failure.row'>
  & { matched: TurnFailureOwnerProps }
  & PropsLocale<'settings.account'>
  & InjectFace<WasdengineUsageTileInjected>

type UsageStatusProps = PropsRuntime<'conversation.chat.turn-failure.status'>
  & { matched: TurnFailureOwnerProps }
  & PropsLocale<'settings.account'>

type QuotaHandoffProps = PropsRuntime<'shell.quota-notice'>
  & { matched: QuotaNoticeOwnerProps }
  & PropsLocale<'settings.account'>
  & InjectFace<WasdengineQuotaHandoffInjected>

/**
 * The allowance the tile speaks of: the signed-in account's, while its AI usage is used up and it is not Unlimited.
 * @param snapshot - the account state.
 * @returns the allowance, or undefined while the tile has nothing to show.
 */
export function usedUpAllowance(snapshot: AccountSnapshot): AccountAllowance | undefined {
  if (snapshot.view?.status !== 'credential-stored') return undefined
  const balance = snapshot.details?.balance
  const allowance = balance?.status === 'ready' ? balance.allowance : undefined
  return allowance?.usedUp === true && allowance.unlimited !== true ? allowance : undefined
}

/**
 * Whether the gateway refuses the signed-in account's turns because its AI usage is used up, for the plugins that hold
 * back what needs it (`accountUi.usedUp`). While auto recharge is on and below its cap, the next turn buys more credits
 * and runs.
 * @param snapshot - the account state.
 * @returns undefined until a signed-in account's balance read settles; false while signed out, after a failed read, on
 * an Unlimited account, and while the next turn buys more credits.
 */
export function usageUsedUp(snapshot: AccountSnapshot): boolean | undefined {
  if (snapshot.view?.status === 'credential-stored' && snapshot.details?.balance === undefined) return undefined
  const allowance = usedUpAllowance(snapshot)
  return allowance !== undefined && rechargeStateOf(allowance.autoRecharge) !== 'on'
}

/**
 * Whether the account service reports the signed-in account's allowance, so the tile, not the quota Modal, speaks of
 * a used-up account.
 * @param snapshot - the account state.
 * @returns true while the last balance read carried an allowance.
 */
export function reportsAllowance(snapshot: AccountSnapshot): boolean {
  const balance = snapshot.details?.balance
  return snapshot.view?.status === 'credential-stored' && balance?.status === 'ready' && balance.allowance !== undefined
}

/** What the tile offers: Pro to a Free account, a bigger plan or auto recharge to a Pro or Max plan, auto recharge to the top plan. */
type TileOffer = 'pro' | 'upgrade' | 'recharge'

/**
 * What the tile says of auto recharge: it offers to turn it on, says it is on, says it bought all it may this window,
 * or, while the account cannot turn it on or its service does not report it, nothing of its own.
 */
type RechargeState = 'offer' | 'on' | 'capped' | 'none'

/**
 * @param plan - the account's plan, as the service reports it.
 * @returns what the tile offers that plan.
 */
function offerFor(plan: AccountAllowance['plan']): TileOffer {
  switch (plan) {
    case 'free': return 'pro'
    case 'pro':
    case 'max': return 'upgrade'
    // The top plan, which no bigger plan follows, and a plan this app does not name.
    default: return 'recharge'
  }
}

/**
 * @param recharge - the account's auto recharge, as the service reports it.
 * @returns what the tile says of it; a cap reached this window holds whether auto recharge is on or off.
 */
function rechargeStateOf(recharge: AccountAllowance['autoRecharge']): RechargeState {
  if (recharge === undefined) return 'none'
  if (recharge.capped === true) return 'capped'
  return recharge.enabled ? 'on' : 'offer'
}

/**
 * The tile's text under its title.
 * @param offer - what the tile offers.
 * @param recharge - what it says of auto recharge.
 * @param t - the account copy.
 * @returns the text.
 */
function bodyOf(offer: TileOffer, recharge: RechargeState, t: Translate): string {
  if (recharge === 'on') return t('usageTileRechargeOn')
  switch (offer) {
    case 'pro': return t('usageTileFreeBody')
    case 'upgrade': return recharge === 'capped' ? t('usageTileUpgradeBody') : t('usageTilePaidBody')
    case 'recharge':
      if (recharge === 'offer') return t('usageTileTopRechargeBody')
      return recharge === 'capped' ? t('usageTileRechargeCapped') : t('usageTileTopBody')
    default: return assertNever(offer, 'TileOffer')
  }
}

const VALUE_KEYS = {
  pro: 'usageTileValuePro', max: 'usageTileValueMax', ultra: 'usageTileValueUltra',
} as const satisfies Readonly<Record<AccountNextPlan['plan'], string>>

/**
 * The next plan's line: about how many images, or minutes of music, its monthly AI usage makes.
 * @param next - the next plan, as the service reports it.
 * @param t - the account copy.
 * @returns the line, with the figures formatted in the page language.
 */
function valueOf(next: AccountNextPlan, t: Translate): string {
  const count = new Intl.NumberFormat(pageLanguage())
  return t(VALUE_KEYS[next.plan], { images: count.format(next.images), minutes: count.format(next.musicMinutes) })
}

/**
 * The tile's title: until when the usage is used up, or, without a refresh, that a Free account's free AI credits, or
 * another plan's usage, are used up.
 * @param refreshesAt - the reported refresh time; absent on Free, whose credits do not refresh.
 * @param offer - what the tile offers.
 * @param t - the account copy.
 * @returns the title.
 */
function titleOf(refreshesAt: string | undefined, offer: TileOffer, t: Translate): string {
  if (refreshesAt !== undefined) return t('usageTileUntilTitle', { date: refreshDay(refreshesAt) })
  return offer === 'pro' ? t('usageTileCreditsTitle') : t('usageTileTitle')
}

/**
 * The terms under the text: a Free account's Pro offer's, or else the next plan's price.
 * @param proOffer - the Pro offer, worded for the tile.
 * @param next - the next plan, as the service reports it.
 * @param t - the account copy.
 * @returns the terms, or undefined when the tile states none.
 */
function termsOf(proOffer: UsageTileOffer | undefined, next: AccountNextPlan | undefined, t: Translate): string | undefined {
  if (proOffer !== undefined) return proOffer.terms
  return next === undefined ? undefined : planPriceTerms(next.monthlyCents, t)
}

/**
 * What auto recharge costs, shown while the tile offers it, so the price is known before its button is pressed.
 * @param offer - what the tile offers.
 * @param price - what each recharge charges, as the service reports it.
 * @param t - the account copy.
 * @returns the line; without a price, that a Free account can pay as it goes, or undefined on a paid plan.
 */
function rechargeTermsOf(offer: TileOffer, price: AccountRechargePrice | undefined, t: Translate): string | undefined {
  const free = offer === 'pro'
  if (price === undefined) return free ? t('usageTilePayAsYouGo') : undefined
  return t(free ? 'usageTilePayAsYouGoPrice' : 'usageTileRechargePrice', { price: dollars(price.cents) })
}

/**
 * The upgrade button's label.
 * @param offer - what the tile offers.
 * @param proOffer - a Free account's Pro offer, worded for the tile.
 * @param t - the account copy.
 * @returns the offer's label, Upgrade to Pro, Upgrade, or See plans.
 */
function upgradeLabelOf(offer: TileOffer, proOffer: UsageTileOffer | undefined, t: Translate): string {
  switch (offer) {
    case 'pro': return proOffer?.label ?? t('usageTileUpgradePro')
    case 'upgrade': return t('usageTileUpgrade')
    case 'recharge': return t('usageTilePlans')
    default: return assertNever(offer, 'TileOffer')
  }
}

/**
 * The day the usage refreshes, in UTC as the service counts it, in the page language.
 * @param refreshesAt - the reported refresh time.
 * @returns the formatted month and day.
 */
function refreshDay(refreshesAt: string): string {
  const day = new Intl.DateTimeFormat(pageLanguage(), { month: 'long', day: 'numeric', timeZone: 'UTC' })
  return day.format(new Date(refreshesAt))
}

/**
 * @param props - the account state, the account operations, and the account copy.
 * @returns the tile while the account's AI usage is used up, or else the line that says why the turn stopped.
 */
export function WasdengineUsageTile({
  useAccount, openPlatformPage, refreshAccount, setAutoRecharge, offerOf, t,
}: UsageTileProps) {
  const allowance = useAccount(usedUpAllowance)
  const plansUrl = useAccount(snapshot => snapshot.view?.links.topUpUrl)
  const titleId = useId()
  const rechargeTermsId = useId()
  const releasePage = useRef<(() => void) | undefined>(undefined)
  // A page opened in the browser: the app reads the account each time it regains focus, until the usage is back.
  const [awaitingReturn, setAwaitingReturn] = useState(false)
  const usedUp = allowance !== undefined
  // The tile offers auto recharge while the usage is used up and auto recharge is off and below its cap; the card page
  // it opened, and the reads on focus that follow it, end with that offer.
  const offersRecharge = allowance !== undefined && rechargeStateOf(allowance.autoRecharge) === 'offer'
  const recharge = useAutoRechargeChange(offersRecharge, setAutoRecharge, refreshAccount)
  useEffect(() => () => { releasePage.current?.(); releasePage.current = undefined }, [])
  useEffect(() => { if (!usedUp) setAwaitingReturn(false) }, [usedUp])
  useEffect(() => {
    if (!awaitingReturn) return undefined
    const read = (): void => { void refreshAccount() }
    window.addEventListener('focus', read)
    return () => { window.removeEventListener('focus', read) }
  }, [awaitingReturn, refreshAccount])
  const offer = allowance === undefined ? undefined : offerFor(allowance.plan)
  const proOffer = allowance !== undefined && offer === 'pro' ? offerOf?.(allowance, t) : undefined
  const offerUrl = proOffer?.url
  // An offer's page opens in the browser; the plans page opens in the app's account page view on Desktop, else in the browser.
  const open = useCallback((): void => {
    if (offerUrl === undefined && openPlatformPage !== undefined) {
      releasePage.current?.()
      releasePage.current = openPlatformPage('top-up', () => { releasePage.current = undefined })
      return
    }
    const url = offerUrl ?? plansUrl
    if (url === undefined || url === '') return
    window.open(url, '_blank', 'noopener,noreferrer')
    setAwaitingReturn(true)
  }, [offerUrl, openPlatformPage, plansUrl])
  const changeRecharge = recharge.change
  const turnOn = useCallback((): void => { changeRecharge(true) }, [changeRecharge])
  if (allowance === undefined || offer === undefined) {
    return (
      <p className={css.stopped} data-wasdengine-usage-tile="stopped">
        <IconSparkleRegular size={16} className={css.stoppedGlyph} />
        <span>{t('usageTileStopped')}</span>
      </p>
    )
  }
  const rechargeState = rechargeStateOf(allowance.autoRecharge)
  const opens = offerUrl !== undefined || openPlatformPage !== undefined || (plansUrl !== undefined && plansUrl !== '')
  const title = titleOf(allowance.refreshesAt, offer, t)
  const next = allowance.nextPlan
  const terms = termsOf(proOffer, next, t)
  const failure = allowance.autoRecharge?.failure
  const rechargeTerms = offersRecharge ? rechargeTermsOf(offer, allowance.autoRecharge?.price, t) : undefined
  const rechargeButton = (variant: 'primary' | 'outline') => (
    <Button variant={variant} size="sm" disabled={recharge.requested !== undefined} onClick={turnOn}
      aria-describedby={rechargeTerms === undefined ? undefined : rechargeTermsId}>
      {t('usageTileTurnOnRecharge')}
    </Button>
  )
  const upgradeLabel = upgradeLabelOf(offer, proOffer, t)
  // The top plan's offer is auto recharge itself; every other plan's button opens its upgrade, beside auto recharge.
  const upgrades = opens && (offer !== 'recharge' || rechargeState === 'capped' || rechargeState === 'none')
  return (
    <section className={css.card} aria-labelledby={titleId} data-wasdengine-usage-tile={offer}>
      <IconSparkleRegular size={16} className={css.glyph} />
      <div className={css.text}>
        <p id={titleId} className={css.title}>{title}</p>
        <p className={css.body}>{bodyOf(offer, rechargeState, t)}</p>
        {next !== undefined && <p className={css.body}>{valueOf(next, t)}</p>}
        {terms !== undefined && <p className={css.terms}>{terms}</p>}
        {rechargeTerms !== undefined && <p id={rechargeTermsId} className={css.terms}>{rechargeTerms}</p>}
        {offer !== 'recharge' && rechargeState === 'capped' && <p className={css.terms}>{t('usageTileRechargeCapped')}</p>}
        {failure !== undefined && <p className={css.failure}>{t('autoRechargeFailed', { reason: failure })}</p>}
        {offersRecharge && recharge.cardUrl !== undefined && <p className={css.terms} role="status">
          {t('autoRechargeCard')} <a href={recharge.cardUrl} target="_blank" rel="noreferrer">{t('autoRechargeCardOpen')}</a>
        </p>}
        {recharge.failed && <p className={css.failure} role="alert">{t('autoRechargeError')}</p>}
      </div>
      {(upgrades || offersRecharge) && (
        <div className={css.actions}>
          {upgrades && <Button variant="primary" size="sm" onClick={open}>{upgradeLabel}</Button>}
          {offersRecharge && rechargeButton(upgrades ? 'outline' : 'primary')}
        </div>
      )}
    </section>
  )
}

/**
 * The status of a turn that the gateway refused because the account's AI usage is used up, in place of Chat's Failed
 * status: nothing to see, since the tile below says why, and an announcement of why the turn stopped.
 * @param props - the account copy.
 * @returns the announcement.
 */
export function WasdengineUsageStatus({ t }: UsageStatusProps) {
  return <span className={css.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{t('usageTileStopped')}</span>
}

/**
 * The account quota notice, as WASD Engine shows it: the gateway refused a turn because the account's AI usage is
 * used up, so the account is read again, and the tile that ends the refused turn in the transcript says why and offers
 * more. While the account reads as used up the notice is taken down at once; when the read shows usage left, as a stale
 * refusal or an account service that disagrees with the gateway would, upstream's quota Modal shows as well. An account
 * whose service reports no allowance gets upstream's quota Modal at once.
 * @param props - the claimed notice, the account state and operations, and the account copy.
 * @returns nothing while the tile speaks for the notice, or upstream's quota Modal.
 */
export function WasdengineQuotaHandoff(props: QuotaHandoffProps) {
  const { matched, useAccount } = props
  const reports = useAccount(reportsAllowance)
  const usedUp = useAccount(snapshot => usedUpAllowance(snapshot) !== undefined)
  const [read, setRead] = useState(false)
  // The injected operation may be a new function on every render; the notice reads the account once, on arrival.
  const refreshAccount = useRef(props.refreshAccount)
  const dismiss = useRef(matched.dismiss)
  dismiss.current = matched.dismiss
  useEffect(() => {
    let live = true
    const settle = (): void => { if (live) setRead(true) }
    void refreshAccount.current().then(settle, settle)
    return () => { live = false }
  }, [])
  useEffect(() => { if (usedUp) dismiss.current() }, [usedUp])
  if (reports && (usedUp || !read)) return null
  return <AccountQuotaNotice {...props} />
}
