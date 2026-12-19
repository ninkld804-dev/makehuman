/**
 * WASD Engine accounts whose AI usage is used up, as agents connected through WASD Engine's MCP server meet them. While
 * the signed-in account is on Free with its AI usage used up, its free AI credits or its usage for the month, and auto
 * recharge off or at its cap for the month, the server refuses every tool call ({@link FreePlan.refusal}) with the page
 * that upgrades the account to Pro: the page of the account's Pro offer, whose terms the refusal states, when the
 * account service makes it one, as its A/B test does. With auto recharge on and below its cap, the account's next
 * request that spends usage charges a recharge, so its calls run. The agent reads why WASD Engine's game tools cannot
 * run, is asked to tell the user in a sentence or two what Pro would give the game it is making, and gives the user the
 * page; it calls a tool again once the user says they upgraded. A call is decided on a reading of the account taken
 * anew when the last one is a minute old, when it found the account refused, and after a call of a tool that spends the
 * usage (`GameMcpProvider.spendsUsage`), which may use it up; a reading that started before such a call ended answers
 * no later call. An account service that cannot answer leaves the last reading, and without one the call runs. A paid
 * plan keeps every tool: a call of a tool that spends the usage that fails because the usage limit was reached becomes
 * a text that says why, with the day the usage refreshes, why auto recharge turned off, if it did, and that it reached
 * its cap, if it did, asks the agent to tell the user what more usage would add to the game it is making, naming those
 * providers, and gives the plans page, which upgrades the plan and, below the cap, turns on auto recharge
 * ({@link FreePlan.reply}). The top plan whose auto recharge reached its cap has nothing to get there: its text asks the
 * agent to go on with other work until the usage refreshes.
 * @module @deepseek-ai/dsh-game-mcp/src/free-plan
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import type { AccountAllowance, AccountClientMetadata, AccountProOffer } from '@deepseek-ai/dsh-deepseek-account/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'

/** Path of the account service's page that buys Pro as soon as it loads, for a Free account the service offers no Pro offer. */
export const UPGRADE_PATH = '/upgrade?plan=pro'

/** Path of the account service's plans page, where a paid plan upgrades or turns on auto recharge. */
export const PLANS_PATH = '/upgrade'

/** What the failure of a tool that spends the account's usage says when the account service refused it for that usage. */
const USED_UP = /usage limit reached/iu

/** How old a reading of an account that the server does not refuse may be before a tool call reads the account again. */
const READ_EVERY_MS = 60_000

/** Longest wait for one reading of the account, so a slow account service holds no request up for long. */
const READ_TIMEOUT_MS = 5_000

/** The server's identity in its reads of the account service, which follow no window's language or time zone. */
const SERVER_CLIENT: AccountClientMetadata = { version: 'game-mcp', locale: 'en', timezoneOffsetSeconds: 0 }

/** What a retried call tells the agent when the account is no longer refused by the time the user answered. */
const TOOLS_BACK = 'WASD Engine\'s game tools are available again. Call the tool again.'

/** What the tools that spend the account's usage give a game, and what it gets without them. */
const USAGE_GAIN = 'which give a game full-quality voices, sound effects, music, and art; without them, its audio and art come from procedural '
  + 'tools and sound and look simpler. Name the parts of this game that would gain from them.'

/** What the agent is asked to do once it gave the user the page that upgrades the account. */
const WAIT_FOR_UPGRADE = 'Call a WASD Engine game tool again only once they say they have upgraded.'

/** The refusal of a tool call while the account is on Free with its AI usage used up. */
export interface UsageOffer {
  /** The page that upgrades the account to Pro. */
  readonly url: string
  /** What the user reads beside the page, as their agent's client shows it. */
  readonly message: string
  /** What the agent reads, and passes on to the user with the page, when its client cannot show the page. */
  readonly passOn: string
}

/** What a failed call of a tool that spends the account's AI usage becomes once the account reads as used up. */
export type UsageReply =
  /** A Free account: the refusal, which every later call gets too until the account has usage again. */
  | { readonly kind: 'offer'; readonly offer: UsageOffer }
  /** A paid plan: the text the agent reads in place of the failure. */
  | { readonly kind: 'paid'; readonly text: string }

/** How the user answered the page that upgrades the account: opened it, declined it, or dismissed it (undefined). */
export type UsageAnswer = 'accept' | 'decline' | undefined

/** One reading of the account. */
interface Reading {
  /** The account's plan, as the account service names it; absent when it names none. */
  readonly plan?: AccountAllowance['plan']
  /** Whether the account's AI usage is used up. */
  readonly usedUp: boolean
  /**
   * Whether the account is on Free with its AI usage used up and auto recharge off or at its cap, which refuses every
   * tool call.
   */
  readonly exhausted: boolean
  /**
   * When the usage refreshes, in milliseconds since the epoch; absent when the account service named no time, as for a
   * Free account's credits, which do not refresh.
   */
  readonly refreshesAt?: number
  /** Why the last auto recharge charge failed, which turned auto recharge off; absent otherwise. */
  readonly rechargeFailure?: string
  /**
   * True while auto recharge has charged the card as many times as it may in the usage window, whether it is on or off,
   * so it buys no credits until the window ends, which for a paid plan is when its usage refreshes; absent otherwise.
   */
  readonly rechargeCapped?: true
  /**
   * The account service's offer of Pro to the account, which it makes only to a Free account that never had a plan;
   * absent otherwise. Its link is the service's plans page on the service's origin, which opens the offer's checkout.
   */
  readonly offer?: AccountProOffer
}

/** A reading of an account that the server refuses: on Free, with its AI usage used up. */
type ExhaustedReading = Reading & { readonly exhausted: true }

/**
 * The day the usage refreshes, as the texts name it: `December 1`, in UTC, as the account service counts its months.
 * @param time - milliseconds since the epoch.
 * @returns the day.
 */
function dayOf(time: number): string {
  return new Date(time).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/**
 * @param cents - an amount in US cents.
 * @returns the amount in US dollars, with cents only when it has them: `$10`, `$9.99`.
 */
function dollars(cents: number): string {
  const whole = cents % 100 === 0
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100)
}

/**
 * The terms of a Pro offer, in the words of the app's own Pro button: what the first days or month cost, Pro's monthly
 * price after them, and that it can be cancelled.
 * @param offer - the account's Pro offer.
 * @returns the terms, such as `Free for 14 days, then $10 a month. Cancel anytime.`
 */
export function offerTerms(offer: AccountProOffer): string {
  const then = `then ${dollars(offer.monthlyCents)} a month. Cancel anytime.`
  switch (offer.kind) {
    case 'free-days': return `Free for ${new Intl.NumberFormat('en-US').format(offer.freeDays)} days, ${then}`
    case 'first-month-price': return `${dollars(offer.firstMonthCents)} for your first month, ${then}`
    case 'first-month-percent-off': return `${String(offer.percentOff)}% off your first month, ${then}`
    case 'full-price': return `${dollars(offer.monthlyCents)} a month. Cancel anytime.`
    default: return assertNever(offer)
  }
}

/**
 * The page that upgrades a Free account, with the request to quote the terms of its Pro offer, if it has one.
 * @param url - the page.
 * @param offer - the account's Pro offer, if it has one.
 * @returns the sentences.
 */
function upgradeLink(url: string, offer: AccountProOffer | undefined): string {
  const quote = offer === undefined ? '' : ` Quote the terms of their Pro offer with the link, word for word: "${offerTerms(offer)}"`
  return `Give them this link, which upgrades the account to Pro: ${url}.${quote}`
}

/**
 * The name of a plan, as the texts write it.
 * @param plan - the plan, as the account service names it.
 * @returns the name, or undefined for a plan this server does not name, which the texts take for the top plan.
 */
function planName(plan: AccountAllowance['plan']): string | undefined {
  switch (plan) {
    case 'free': return 'Free'
    case 'pro': return 'Pro'
    case 'max': return 'Max'
    // The top plan, which no bigger plan follows, and a plan the account service added since.
    default: return undefined
  }
}

/**
 * @param text - a sentence the account service wrote.
 * @returns the sentence, ending with a period.
 */
function sentence(text: string): string {
  return /[.!?]$/u.test(text) ? text : `${text}.`
}

/**
 * Names in prose: `A`, `A and B`, or `A, B, and C`.
 * @param names - the names.
 * @returns the list.
 */
function listed(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1) ?? ''}`
}

/**
 * What the texts say of auto recharge: why it turned off, if it did, and that it reached its cap, if it did, with the
 * day it can charge again when the reading names the day the usage refreshes, which ends the cap's window.
 * @param reading - the reading.
 * @returns the sentences, each after a space, or nothing.
 */
function rechargeReason(reading: Reading): string {
  const failed = reading.rechargeFailure === undefined ? '' : ` Auto recharge is off because its last charge failed: ${sentence(reading.rechargeFailure)}`
  if (reading.rechargeCapped !== true) return failed
  const again = reading.refreshesAt === undefined ? '' : `, so it can charge it again only from ${dayOf(reading.refreshesAt)}`
  return `${failed} Auto recharge has already charged their card as many times as it may this month${again}.`
}

/**
 * The tools of the providers that spend the account's usage, as the texts name them.
 * @param providers - the providers.
 * @returns the name, such as `WASD Engine's Voices (voices_*) tools`.
 */
function spendingTools(providers: readonly NamedProvider[]): string {
  return providers.length === 0
    ? 'WASD Engine\'s AI tools'
    : `WASD Engine's ${listed(providers.map(provider => `${provider.title} (${provider.id}_*)`))} tools`
}

/**
 * Why every tool call of a Free account is refused, as the agent reads it: its free AI credits, which do not refresh,
 * or its usage for the month, until the day it refreshes, with why auto recharge turned off and that it reached its
 * cap, if it did.
 * @param reading - the reading that found the account on Free with its usage used up.
 * @returns the reason.
 */
function refusedReason(reading: ExhaustedReading): string {
  const used = reading.refreshesAt === undefined
    ? 'The user\'s WASD Engine Free plan has used up its free AI credits, which do not refresh, so WASD Engine refuses every call of its game '
      + 'tools until they upgrade to Pro.'
    : 'The user\'s WASD Engine Free plan has used up its AI usage for this month, so WASD Engine refuses every call of its game tools until '
      + `they upgrade to Pro or the usage refreshes on ${dayOf(reading.refreshesAt)}.`
  return `${used}${rechargeReason(reading)}`
}

/**
 * The request to tell the user what upgrading a Free account to Pro would give their game, naming the providers that
 * spend the account's usage.
 * @param providers - the providers that spend the account's usage.
 * @returns the request.
 */
function proPitch(providers: readonly NamedProvider[]): string {
  return 'Tell the user, in a sentence or two, what upgrading to Pro would give the game you are making: WASD Engine\'s game tools again, '
    + `and AI usage every month for ${spendingTools(providers)}, ${USAGE_GAIN}`
}

/**
 * The refusal of every tool call of a Free account whose AI usage is used up: with a refresh time, its usage for the
 * month; without one, its free AI credits, which do not refresh. The user's client shows the message beside the page,
 * and may show only its first line, so it starts with why and what the page does, and then states the terms of the
 * account's Pro offer, if it has one. The agent of a client that cannot show the page reads the pass-on text, which
 * asks it to quote those terms with the link.
 * @param url - the page that upgrades the account to Pro: the offer's, when the account has one.
 * @param reading - the reading that found the account on Free with its usage used up.
 * @param providers - the providers that spend the account's usage.
 * @returns the refusal.
 */
function usageOffer(url: string, reading: ExhaustedReading, providers: readonly NamedProvider[]): UsageOffer {
  const used = reading.refreshesAt === undefined
    ? 'Your free AI credits are used up, so WASD Engine\'s game tools are off.'
    : `Your AI usage is used up until ${dayOf(reading.refreshesAt)}, so WASD Engine's game tools are off until then.`
  return {
    url,
    message: `${used} Upgrade to Pro to keep using them.${reading.offer === undefined ? '' : ` Pro: ${offerTerms(reading.offer)}`}`,
    passOn: `${refusedReason(reading)} ${proPitch(providers)} ${upgradeLink(url, reading.offer)} ${WAIT_FOR_UPGRADE}`,
  }
}

/**
 * Why a paid plan's call of a tool that spends its usage cannot run: its usage for the month and its credits, with the
 * day the usage refreshes, why auto recharge turned off, and that it reached its cap, if it did.
 * @param reading - the reading that found the account's usage used up.
 * @returns the reason.
 */
function paidReason(reading: Reading): string {
  const plan = planName(reading.plan)
  const until = reading.refreshesAt === undefined ? '' : ` until the usage refreshes on ${dayOf(reading.refreshesAt)}`
  return `The AI usage that the user's WASD Engine ${plan === undefined ? 'plan' : `${plan} plan`} includes this month, and their credits, `
    + `are used up, so WASD Engine's tools that spend AI usage cannot run${until}.${rechargeReason(reading)}`
}

/** What the plans page gives a paid plan whose usage is used up, as the texts say it. */
interface PaidOffer {
  /** What the user can do there, such as `upgrade the plan or turn on auto recharge`. */
  readonly does: string
  /** What the user says once they did it, such as `upgraded or turned on auto recharge`. */
  readonly done: string
}

/**
 * What the plans page gives a paid plan whose usage is used up: a bigger plan, below the top one, and auto recharge,
 * unless it reached its cap, which it cannot pass this month however it is set.
 * @param reading - the reading that found the account's usage used up.
 * @returns the offer, or undefined on the top plan whose auto recharge reached its cap, which the page gives nothing.
 */
function paidOffer(reading: Reading): PaidOffer | undefined {
  const upgrades = planName(reading.plan) !== undefined
  const recharges = reading.rechargeCapped !== true
  if (upgrades && recharges) return { does: 'upgrade the plan or turn on auto recharge', done: 'upgraded or turned on auto recharge' }
  if (upgrades) return { does: 'upgrade the plan', done: 'upgraded' }
  return recharges ? { does: 'turn on auto recharge', done: 'turned on auto recharge' } : undefined
}

/**
 * What the agent reads in place of a paid plan's failure: why, the request to tell the user what more AI usage would add
 * to their game, and the plans page with what it gives the plan.
 * @param url - the plans page.
 * @param offer - what the plans page gives the plan.
 * @param reading - the reading that found the account's usage used up.
 * @param providers - the providers that spend the account's usage.
 * @returns the text.
 */
function paidUsedUp(url: string, offer: PaidOffer, reading: Reading, providers: readonly NamedProvider[]): string {
  return `${paidReason(reading)} Tell the user, in a sentence or two, what more AI usage would add to the game you are making: it runs `
    + `${spendingTools(providers)}, ${USAGE_GAIN} Give them this link to the plans page, where they can ${offer.does}: ${url}. Then go on with `
    + `work that does not need this tool, and call it again once they say they have ${offer.done}.`
}

/**
 * What the agent reads in place of the failure of the top plan whose auto recharge reached its cap, which can get no
 * more usage until the usage refreshes: why, and to go on with other work until then.
 * @param reading - the reading that found the account's usage used up.
 * @returns the text.
 */
function paidWait(reading: Reading): string {
  return `${paidReason(reading)} Tell the user why, in a sentence or two. Then go on with work that does not need this tool, and call it again `
    + 'only once the usage refreshes.'
}

/**
 * What a retried call tells the agent after the user answered the page that upgrades a Free account: why its calls are
 * refused, and what to do next. Once the user opened the page, the agent waits for the upgrade; otherwise it tells the
 * user what Pro would give their game and gives the page, with the terms of the account's Pro offer, if it has one.
 * @param answer - how the user answered.
 * @param reading - the reading that found the account on Free with its usage used up.
 * @param url - the page that upgrades the account to Pro: the offer's, when the account has one.
 * @param providers - the providers that spend the account's usage.
 * @returns the text of the call's error result.
 */
function answerText(answer: UsageAnswer, reading: ExhaustedReading, url: string, providers: readonly NamedProvider[]): string {
  const reason = refusedReason(reading)
  switch (answer) {
    case 'accept':
      return `${reason} The user opened the page that upgrades the account to Pro. ${WAIT_FOR_UPGRADE}`
    case 'decline':
    case undefined:
      return `${reason} The user did not upgrade on the page. ${proPitch(providers)} ${upgradeLink(url, reading.offer)} ${WAIT_FOR_UPGRADE}`
    default:
      return assertNever(answer)
  }
}

/** A provider as the texts name it. */
export interface NamedProvider {
  readonly id: string
  readonly title: string
}

/**
 * Settle `work`, or fail once `ms` milliseconds passed.
 * @param work - the work.
 * @param ms - the time limit.
 * @returns what the work returned.
 * @throws Error when the time limit passed first, or what the work threw.
 */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`no answer within ${String(ms)} ms`)) }, ms)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param reading - a reading of the account, if there is one.
 * @returns whether it found the account on Free with its usage used up.
 */
function isExhausted(reading: Reading | undefined): reading is ExhaustedReading {
  return reading?.exhausted === true
}

/**
 * A WASD Engine account whose AI usage is used up, for the server's connected agents: the refusal of every tool call
 * of a Free account, and what a paid plan's failed call becomes.
 */
export class FreePlan {
  private reading: Reading | undefined
  /** The running read of the account, with how many calls of a tool that spends the usage had ended when it was asked for. */
  private reads: { readonly reading: Promise<Reading | undefined>; readonly spends: number } | undefined
  /** How many calls of a tool that spends the account's usage ended. */
  private spends = 0
  /** When the account was last read while signed in, whether or not the account service answered. */
  private readAt = Number.NEGATIVE_INFINITY
  /** Whether a call of a tool that spends the account's usage ran since the account was last read. */
  private spentSinceRead = false

  /**
   * @param ctx - context with the optional account service; without it, no call is refused.
   * @param spending - the providers that spend the account's usage, which the texts name.
   * @param now - the clock, in milliseconds since the epoch.
   */
  constructor(
    private readonly ctx: Context,
    private readonly spending: () => readonly NamedProvider[],
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The refusal of a tool call now: while the signed-in account is on Free with its AI usage used up and auto recharge
   * off or at its cap, every call is refused with the page that upgrades the account to Pro, on its Pro offer's terms
   * when the account service makes it one. The account is read again first when no reading was taken within a minute,
   * when the last reading found the account refused, and after a call of a tool that spends the usage. It never fails:
   * an account service that does not answer leaves the last reading, and without one the call runs.
   * @returns the refusal, or undefined to run the call.
   */
  async refusal(): Promise<UsageOffer | undefined> {
    const reading = this.current() ? this.reading : await this.read()
    return isExhausted(reading) ? await this.offer(reading) : undefined
  }

  /** Record that a call of a tool that spends the account's usage ended, which may have used the usage up. */
  spent(): void {
    this.spentSinceRead = true
    this.spends++
  }

  /**
   * What a failed call of a tool that spends the account's usage becomes: only a failure that says the usage limit was
   * reached, and only while the account service reports the account's usage used up, in a reading that started after
   * the call ended ({@link spent}). A Free account gets the refusal that every later call gets too; a paid plan gets the
   * text that says why and links the plans page, or, on the top plan whose auto recharge reached its cap, the text that
   * asks the agent to go on with other work until the usage refreshes.
   * @param failure - the failed call's text.
   * @returns the reply, or undefined to keep the failure as it is, as when the account or its page cannot be read.
   */
  async reply(failure: string): Promise<UsageReply | undefined> {
    if (!USED_UP.test(failure)) return undefined
    const reading = await this.read()
    if (reading?.usedUp !== true) return undefined
    if (isExhausted(reading)) {
      const offer = await this.offer(reading)
      return offer === undefined ? undefined : { kind: 'offer', offer }
    }
    const offer = paidOffer(reading)
    if (offer === undefined) return { kind: 'paid', text: paidWait(reading) }
    const url = await this.pageUrl(PLANS_PATH)
    return url === undefined ? undefined : { kind: 'paid', text: paidUsedUp(url, offer, reading, this.spending()) }
  }

  /**
   * What a retried call tells the agent after the user answered the page that upgrades a Free account. The question
   * carries no state, so the text comes from a reading of the account taken for the retry; when the account is no
   * longer refused, as after an upgrade, the agent is told to call the tool again.
   * @param answer - how the user answered.
   * @returns the text of the call's error result.
   */
  async answer(answer: UsageAnswer): Promise<string> {
    const reading = await this.read()
    if (!isExhausted(reading)) return TOOLS_BACK
    const url = await this.upgradeUrl(reading)
    return url === undefined ? TOOLS_BACK : answerText(answer, reading, url, this.spending())
  }

  /**
   * Whether the last reading still decides a call: one was attempted within a minute, no call of a tool that spends the
   * usage ran since, and it did not find the account refused, which is read again at every call.
   * @returns true while no new reading is needed.
   */
  private current(): boolean {
    return !this.spentSinceRead && this.now() - this.readAt < READ_EVERY_MS && !isExhausted(this.reading)
  }

  /**
   * The refusal of a Free account whose usage is used up.
   * @param reading - the reading that found it so.
   * @returns the refusal, or undefined when the page that upgrades the account cannot be found.
   */
  private async offer(reading: ExhaustedReading): Promise<UsageOffer | undefined> {
    const url = await this.upgradeUrl(reading)
    return url === undefined ? undefined : usageOffer(url, reading, this.spending())
  }

  /**
   * The page that upgrades a Free account to Pro: its Pro offer's, which the account service checked is its own plans
   * page, or else the page that buys Pro at its price.
   * @param reading - the reading of the account.
   * @returns its URL, or undefined without an offer and without an account service or a readable page origin.
   */
  private async upgradeUrl(reading: Reading): Promise<string | undefined> {
    return reading.offer?.url ?? await this.pageUrl(UPGRADE_PATH)
  }

  /**
   * A page of the account service, on the origin of its pages.
   * @param path - the page's path and query.
   * @returns its URL, or undefined without an account service or a readable page origin.
   */
  private async pageUrl(path: string): Promise<string | undefined> {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) return undefined
    try {
      return new URL(path, (await account.getState()).links.topUpUrl).href
    } catch (error) {
      this.ctx.logger.warn(`game-mcp: the account service's page ${path} could not be found: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  /**
   * Read the account now, one reading at a time. The reading that runs answers too, unless a call of a tool that spends
   * the usage ended since it was asked for, whose spending its answer may miss: then the account is read again once it
   * ends.
   * @returns the reading, the last one when the account service cannot answer, or undefined without either.
   */
  private read(): Promise<Reading | undefined> {
    const running = this.reads
    if (running !== undefined && running.spends === this.spends) return running.reading
    const next = (): Promise<Reading | undefined> => this.readAccount()
    const reading: Promise<Reading | undefined> = (running === undefined ? next() : running.reading.then(next, next)).finally(() => {
      if (this.reads?.reading === reading) this.reads = undefined
    })
    this.reads = { reading, spends: this.spends }
    return reading
  }

  private async readAccount(): Promise<Reading | undefined> {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) return undefined
    // A call that spends the usage and ends during the read may have used it up after the service answered.
    this.spentSinceRead = false
    try {
      const balance = await within(account.getBalance(SERVER_CLIENT), READ_TIMEOUT_MS)
      // Signed out, or the sign-in changed during the read: no reading holds, and the next call reads the account.
      if (balance === null) {
        this.reading = undefined
        this.readAt = Number.NEGATIVE_INFINITY
        return undefined
      }
      this.readAt = this.now()
      // A balance the service could not read: the last reading stands.
      if (balance.status !== 'ready') return this.reading
      const allowance = balance.allowance
      const refreshesAt = allowance?.refreshesAt === undefined ? Number.NaN : Date.parse(allowance.refreshesAt)
      const usedUp = allowance?.usedUp === true && allowance.unlimited !== true
      const recharge = allowance?.autoRecharge
      const rechargeFailure = recharge?.failure
      this.reading = {
        ...allowance?.plan === undefined ? {} : { plan: allowance.plan },
        usedUp,
        // With auto recharge on and below its cap, the account's next request that spends usage charges a recharge,
        // which a refused call would never make.
        exhausted: usedUp && allowance.plan === 'free' && (recharge?.enabled !== true || recharge.capped === true),
        ...Number.isFinite(refreshesAt) ? { refreshesAt } : {},
        ...rechargeFailure === undefined ? {} : { rechargeFailure },
        ...recharge?.capped === true ? { rechargeCapped: true as const } : {},
        ...allowance?.proOffer === undefined ? {} : { offer: allowance.proOffer },
      }
      return this.reading
    } catch (error) {
      this.readAt = this.now()
      this.ctx.logger.warn(`game-mcp: the account's usage could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return this.reading
    }
  }
}
