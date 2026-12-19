/**
 * WASD Engine's AI usage row (fork-owned; `wasdengine/FORK.md` lists the fork changes). The WASD Engine account service
 * reports how much of the plan's monthly AI usage is left instead of a dollar balance, and Settings › Account shows it
 * the way the website's account page does: the balance row's amount is the whole percent left, and under the row a bar
 * shows the exact share left, with the day the usage refreshes and the credits left, as a share of a month's usage. On
 * Free, which includes no monthly AI usage, the service reports the credits left as a share of the free credits every
 * account gets once, without a refresh day, and the row says they do not refresh. While the account can use auto
 * recharge, a row under the bar has the plans page's auto recharge switch, with the price of each recharge, and while
 * it has a referral link, a row shares it. That price is the only dollar amount shown: usage and credits never are. On
 * the Unlimited tier the amount reads Unlimited, with no bar, and the row says the account has no monthly limit.
 * `AccountSection` renders the parts.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { Button, Switch, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  AccountAllowance, AccountAutoRecharge, AccountAutoRechargeChange, AccountRechargePrice, AccountReferral,
} from '@deepseek-ai/dsh-deepseek-account/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './wasdengine-allowance.module.css'

type Translate = PropsLocale<'settings.account'>['t']

/**
 * The language that formats the percent, the day, and prices: `<html lang>`, which the locale plugin keeps on the active
 * language; absent until it is set, which formats in the runtime's default.
 * @returns a BCP 47 language tag, or undefined.
 */
export function pageLanguage(): string | undefined {
  return document.documentElement.lang || undefined
}

/**
 * @param cents - an amount in US cents.
 * @returns the amount in US dollars in the page language, with cents only when it has them.
 */
export function dollars(cents: number): string {
  const whole = cents % 100 === 0
  return new Intl.NumberFormat(pageLanguage(), {
    style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100)
}

/** @returns the formatter of whole percents in the page language. */
function percentFormat(): Intl.NumberFormat {
  return new Intl.NumberFormat(pageLanguage(), { style: 'percent', maximumFractionDigits: 0 })
}

/**
 * The balance row's amount: the whole percent left, rounded down by the service, and "Less than 1%" while less than
 * 1% is left, so it reads 0% only once nothing is; Unlimited on the Unlimited tier.
 * @param allowance - what the account service reported.
 * @param t - the account copy.
 * @returns the formatted percent left, or Unlimited.
 */
export function allowancePercent(allowance: AccountAllowance, t: Translate): string {
  if (allowance.unlimited === true) return t('allowanceUnlimited')
  const percent = percentFormat()
  return allowance.remainingPercent === 0 && allowance.remainingShare > 0
    ? t('allowanceUnderOnePercent', { percent: percent.format(0.01) })
    : percent.format(allowance.remainingPercent / 100)
}

/**
 * The credits left, as the share of a month's AI usage they come to, worded as the website words it.
 * @param creditsPercent - the whole percent of the monthly allowance the service reports; 0 while less than 1%.
 * @param t - the account copy.
 * @returns the credits line.
 */
function creditsLabel(creditsPercent: number, t: Translate): string {
  const percent = percentFormat()
  return creditsPercent === 0
    ? t('allowanceCreditsUnderOnePercent', { percent: percent.format(0.01) })
    : t('allowanceCredits', { percent: percent.format(creditsPercent / 100) })
}

/**
 * When the usage refreshes, as the day in UTC as the service counts it, or, for a Free account's credits, which the
 * service reports without a refresh time, that they do not refresh. The sidebar's AI usage row shows the same line.
 * @param refreshesAt - the reported refresh time, absent when the usage does not refresh.
 * @param t - the account copy.
 * @returns the refresh line.
 */
export function refreshLabel(refreshesAt: string | undefined, t: Translate): string {
  if (refreshesAt === undefined) return t('allowanceNoRefresh')
  const day = new Intl.DateTimeFormat(pageLanguage(), { month: 'long', day: 'numeric', timeZone: 'UTC' })
  return t('allowanceRefreshes', { date: day.format(new Date(refreshesAt)) })
}

/**
 * The bar of the share left, amber once nothing is, the day the usage refreshes or that a Free account's credits do
 * not, and the credits left, while any are; on the Unlimited tier, only that the account has no monthly limit.
 * @param props - what the account service reported, and the account copy.
 * @returns the part of the AI usage row under its amount.
 */
export function WasdengineAllowanceMeter({ allowance, t }: { allowance: AccountAllowance; t: Translate }) {
  if (allowance.unlimited === true) {
    return <div className={css.allowance}><div className={css.details}><span>{t('allowanceNoLimit')}</span></div></div>
  }
  return (
    <div className={css.allowance}>
      <div className={css.meter} data-empty={allowance.remainingShare === 0 ? '' : undefined} aria-hidden="true">
        <div className={css.fill} style={{ width: `${allowance.remainingShare * 100}%` }} />
      </div>
      <div className={css.details}>
        <span>{refreshLabel(allowance.refreshesAt, t)}</span>
        {allowance.creditsPercent !== undefined && <span>{creditsLabel(allowance.creditsPercent, t)}</span>}
      </div>
    </div>
  )
}

/** Props of {@link WasdengineAutoRecharge}. */
export interface WasdengineAutoRechargeProps {
  /** The account's auto recharge, as the last balance read reported it. */
  readonly recharge: AccountAutoRecharge
  /** The account copy. */
  readonly t: Translate
  /**
   * Turn auto recharge on or off, then re-read the balance.
   * @param enabled - whether auto recharge should be on.
   * @returns the outcome, or null when the account is absent or changed.
   */
  readonly setAutoRecharge: (enabled: boolean) => Promise<AccountAutoRechargeChange | null>
  /** Read the account again; the row calls it when the app regains focus while the card page is open. */
  readonly refreshAccount: () => Promise<void>
}

/** The requests that switch auto recharge, as {@link useAutoRechargeChange} follows them. */
export interface AutoRechargeChange {
  /** The state the running request asks for; undefined while none runs. */
  readonly requested: boolean | undefined
  /** Whether the last request failed. */
  readonly failed: boolean
  /** The card page the last request opened in the browser, while its caller still offers to turn auto recharge on. */
  readonly cardUrl: string | undefined
  /** Ask the account service to turn auto recharge on or off. */
  readonly change: (next: boolean) => void
}

/**
 * Switch auto recharge as the account service does: turning it on without a saved card opens the service's card page
 * in the browser and keeps a link to it while its caller still offers to turn auto recharge on, and the account is read
 * again each time the app regains focus meanwhile. The Settings switch offers it until a balance read reports auto
 * recharge on; the out-of-usage tile, also until the account's usage is back or auto recharge reached its cap. Once the
 * caller stops offering it, the link is dropped, so it does not come back with a later offer.
 * @param offering - whether the caller offers to turn auto recharge on, as the last balance read reported the account.
 * @param setAutoRecharge - the account operation that switches it and then reads the balance again.
 * @param refreshAccount - read the account again.
 * @returns the requests' state, and the operation that makes one.
 */
export function useAutoRechargeChange(
  offering: boolean,
  setAutoRecharge: WasdengineAutoRechargeProps['setAutoRecharge'],
  refreshAccount: () => Promise<void>,
): AutoRechargeChange {
  const [requested, setRequested] = useState<boolean | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [opened, setOpened] = useState<string | undefined>(undefined)
  // Drops the page once the offer ends, also when its request answers after that.
  useEffect(() => { if (!offering && opened !== undefined) setOpened(undefined) }, [offering, opened])
  const cardUrl = offering ? opened : undefined
  useEffect(() => {
    if (cardUrl === undefined) return undefined
    const read = (): void => { void refreshAccount() }
    window.addEventListener('focus', read)
    return () => { window.removeEventListener('focus', read) }
  }, [cardUrl, refreshAccount])
  const change = useCallback((next: boolean): void => {
    setFailed(false)
    setRequested(next)
    void setAutoRecharge(next).then((outcome) => {
      if (outcome === null) return
      setOpened(outcome.cardUrl)
      if (outcome.cardUrl !== undefined) window.open(outcome.cardUrl, '_blank', 'noopener,noreferrer')
    }).catch(() => { setFailed(true) }).finally(() => { setRequested(undefined) })
  }, [setAutoRecharge])
  return { requested, failed, cardUrl, change }
}

/** The plans' names, the same in every language. */
const PLAN_NAMES = {
  pro: 'Pro', max: 'Max', ultra: 'Ultra',
} as const satisfies Readonly<Record<NonNullable<AccountRechargePrice['samePricePlan']>, string>>

/**
 * What auto recharge costs, worded as the plans page words it: what each recharge charges the card, beside the plan
 * whose month costs as much, if one's does, and that the charges go on until the switch is off.
 * @param price - the price, as the service reports it.
 * @param t - the account copy.
 * @returns the line under the switch's label.
 */
function rechargeCost({ cents, samePricePlan }: AccountRechargePrice, t: Translate): string {
  const price = dollars(cents)
  if (samePricePlan === undefined) return t('autoRechargePrice', { price })
  return t('autoRechargePriceOfPlan', { price, plan: PLAN_NAMES[samePricePlan] })
}

/**
 * The auto recharge switch, worded as the plans page words it, with what each recharge costs while the service reports
 * it, so the price is known before the switch is pressed. Turning it on without a saved card opens the account
 * service's card page in the browser and keeps a link to it, until a balance read reports auto recharge on; returning
 * to the app reads the balance again. A failed charge's reason, which turned auto recharge off, shows under the switch.
 * @param props - the reported state, the account copy, and the account operations.
 * @returns the divider and the rows of the switch.
 */
export function WasdengineAutoRecharge({ recharge, t, setAutoRecharge, refreshAccount }: WasdengineAutoRechargeProps) {
  const { requested, failed, cardUrl, change } = useAutoRechargeChange(!recharge.enabled, setAutoRecharge, refreshAccount)
  const costId = useId()
  const label = t('autoRecharge')
  const cost = recharge.price === undefined ? undefined : rechargeCost(recharge.price, t)
  return <>
    <div className={css.divider} />
    <div className={css.recharge}>
      <div className={css.rechargeCopy}>
        <span>{label}</span>
        {cost !== undefined && <span id={costId} className={css.note}>{cost}</span>}
      </div>
      <Switch checked={requested ?? recharge.enabled} disabled={requested !== undefined} label={label} onChange={change}
        describedBy={cost === undefined ? undefined : costId} />
    </div>
    {recharge.failure !== undefined && !recharge.enabled
      && <span className={css.warning} role="status">{t('autoRechargeFailed', { reason: recharge.failure })}</span>}
    {cardUrl !== undefined && <span className={css.note} role="status">
      {t('autoRechargeCard')} <a href={cardUrl} target="_blank" rel="noreferrer">{t('autoRechargeCardOpen')}</a>
    </span>}
    {failed && <span className={css.warning} role="alert">{t('autoRechargeError')}</span>}
  </>
}

/**
 * The referral row: the account's referral link, which earns it free credits when people join through it, with a copy
 * button and how many joined; it names no amount, as the website does not. The link selects whole on a click, so it can
 * be copied by hand where the clipboard refuses the button.
 * @param props - the reported referral and the account copy.
 * @returns the divider and the rows of the referral.
 */
export function WasdengineReferral({ referral, t }: { referral: AccountReferral; t: Translate }) {
  const { copied, onCopy } = useClipboardCopy(referral.url)
  const count = new Intl.NumberFormat(pageLanguage()).format(referral.joined)
  return <>
    <div className={css.divider} />
    <div className={css.referral}>
      <div className={css.referralHeader}>
        <span>{t('referralTitle')}</span>
        <Button variant="outline" size="sm" onClick={onCopy}>{t(copied ? 'referralCopied' : 'referralCopy')}</Button>
      </div>
      <span className={css.note}>{t('referralDescription')}</span>
      <span className={css.referralLink}>{referral.url}</span>
      {referral.joined > 0 && <span className={css.note}>{t('referralJoined', { count })}</span>}
    </div>
  </>
}
