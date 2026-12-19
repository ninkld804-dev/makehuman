// @vitest-environment jsdom
/**
 * WASD Engine's out-of-usage tile (fork-owned drift spec; `wasdengine/FORK.md` lists the fork changes): a turn the
 * gateway refused because the account's AI usage is used up ends in the transcript with the tile, in place of Chat's
 * failure row and Failed status. While the account service reports the usage used up, the tile says why, a Free
 * account's free credits or the usage until the day it refreshes, and offers more: Pro for a Free account, through the
 * offer of the account's A/B test when there is one, or paying as it goes with auto recharge, a bigger plan or auto
 * recharge for Pro and Max, auto recharge for the top plan. It says about how many images or minutes of music the next
 * plan makes each month, with its price, and what each recharge costs, while the service reports it, before its button
 * turns auto recharge on as Settings' switch does; once auto recharge is on, or bought all it may this window, the tile
 * says so and offers no recharge. On Desktop the plans page opens in the app's account page view; an offer's page, and
 * on the Web every page, opens in the browser, and the app reads the account again when it regains focus, until the
 * usage is back, and after the card page also until auto recharge reads as on. The tile has no dismiss button, and once
 * the account has usage it says only why the turn stopped. The account quota notice of a refused turn reads the account
 * again and gives way to the tile, or shows upstream's quota Modal when the account still has usage or reports no
 * allowance. The account service tells other plugins whether the usage is used up.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GlobalStandardProps, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { QuotaNoticeOwnerProps, TurnFailureOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { AccountAllowance, AccountDetails } from '@deepseek-ai/dsh-deepseek-account/types'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { WASDENGINE_USAGE_TILE_MESSAGES } from '../src/client/locales/wasdengine-usage-tile.ts'
import { createPlatformPages } from '../src/client/platform-pages.ts'
import { brandAccountDictionaries } from '../src/client/wasdengine-copy.ts'
import {
  usageUsedUp, WasdengineQuotaHandoff, WasdengineUsageStatus, WasdengineUsageTile, type UsageTileOffer,
  type WasdengineUsageTileInjected,
} from '../src/client/wasdengine-usage-tile.tsx'

afterEach(() => { cleanup(); document.documentElement.lang = ''; vi.unstubAllEnvs(); vi.restoreAllMocks() })

const branded = brandAccountDictionaries({ en, zh, ja, es, fr, de, ru, pt })
const copy = branded.en
const PLANS = 'http://localhost:8081/top_up'
const OFFER: UsageTileOffer = {
  label: 'Try Pro for free', terms: 'Free for 14 days, then $10 a month. Cancel anytime.', url: 'http://localhost:8081/upgrade?plan=pro_offer',
}
const free: AccountAllowance = { remainingPercent: 0, remainingShare: 0, plan: 'free', usedUp: true }
const pro: AccountAllowance = { remainingPercent: 0, remainingShare: 0, refreshesAt: '2026-12-01T00:00:00+00:00', plan: 'pro', usedUp: true }
/** The failure that elects the tile, as Chat offers it. */
const REFUSED: TurnFailureOwnerProps = { turn: 2, code: 'ACCOUNT_QUOTA', message: 'Usage limit reached' }

function account(allowance?: AccountAllowance, status: 'credential-stored' | 'signed-out' = 'credential-stored'): AccountSnapshot {
  const balance: AccountDetails['balance'] = { status: 'ready', value: [], bonusWallets: [], ...(allowance === undefined ? {} : { allowance }) }
  return {
    view: { status, attempt: null, links: { usageUrl: 'http://localhost:8081/usage', topUpUrl: PLANS } },
    details: { balance }, avatar: undefined, failed: false,
  }
}

/** Mount the tile as the failure seat of a refused turn renders it, with stand-ins for the account operations. */
type SetAutoRecharge = WasdengineUsageTileInjected['setAutoRecharge']

function mountTile(snapshot: AccountSnapshot, options: { desktop?: boolean; offer?: UsageTileOffer; change?: SetAutoRecharge } = {}) {
  const pages = createPlatformPages()
  const open = vi.spyOn(pages, 'open')
  const refreshAccount = vi.fn(() => Promise.resolve())
  const setAutoRecharge = vi.fn<SetAutoRecharge>(options.change ?? (enabled => Promise.resolve({ enabled })))
  const offerOf = vi.fn(() => options.offer)
  const tile = (current: AccountSnapshot) => (
    <WasdengineUsageTile {...({} as PropsRuntime<'conversation.chat.turn-failure.row'>)} matched={REFUSED}
      {...options.desktop === true ? { openPlatformPage: pages.open } : {}}
      useAccount={selector => selector(current)}
      refreshAccount={refreshAccount} setAutoRecharge={setAutoRecharge} offerOf={offerOf} t={makeTranslate(copy)} />
  )
  const rendered = render(tile(snapshot))
  /** Render the tile again with the account as a later read reports it. */
  const read = (next: AccountSnapshot): void => { rendered.rerender(tile(next)) }
  return { open, refreshAccount, setAutoRecharge, offerOf, read }
}

const buttons = () => screen.queryAllByRole('button').map(button => button.textContent)
const toPro = { plan: 'pro', monthlyCents: 1000, images: 160, musicMinutes: 45 } as const
const toMax = { plan: 'max', monthlyCents: 4000, images: 800, musicMinutes: 230 } as const

describe('WASD Engine out-of-usage tile', () => {
  it('tells a Free account its free credits are used up and opens the plans page in the app on Desktop', () => {
    const { open, offerOf } = mountTile(account(free), { desktop: true })
    const tile = screen.getByRole('region', { name: copy.usageTileCreditsTitle })
    expect(tile.textContent).toContain(copy.usageTileFreeBody)
    expect(tile.getAttribute('data-wasdengine-usage-tile')).toBe('pro')
    expect(offerOf).toHaveBeenCalledWith(free, expect.any(Function))
    // The offer's button is the tile's only control: it has no dismiss button.
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([copy.usageTileUpgradePro])
    fireEvent.click(screen.getByRole('button', { name: copy.usageTileUpgradePro }))
    expect(open).toHaveBeenCalledWith('top-up', expect.any(Function))
  })

  it('shows the Pro offer of the account\'s A/B test and opens its page in the browser, reading the account on return', () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const { open, refreshAccount } = mountTile(account(free), { desktop: true, offer: OFFER })
    expect(screen.getByText(OFFER.terms!)).toBeTruthy()
    expect(screen.queryByRole('button', { name: copy.usageTileUpgradePro })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: OFFER.label }))
    expect(opened).toHaveBeenCalledWith(OFFER.url, '_blank', 'noopener,noreferrer')
    expect(open).not.toHaveBeenCalled()
    expect(refreshAccount).not.toHaveBeenCalled()
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(refreshAccount).toHaveBeenCalledOnce()
  })

  it('opens the plans page in a new tab on the Web', () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    mountTile(account(free))
    fireEvent.click(screen.getByRole('button', { name: copy.usageTileUpgradePro }))
    expect(opened).toHaveBeenCalledWith(PLANS, '_blank', 'noopener,noreferrer')
  })

  it('tells a Pro plan the day its usage refreshes and offers a bigger plan or auto recharge, without the Pro offer', () => {
    const { open, offerOf } = mountTile(account(pro), { desktop: true, offer: OFFER })
    const tile = screen.getByRole('region', { name: 'Your AI usage is used up until December 1' })
    expect(tile.textContent).toContain(copy.usageTilePaidBody)
    expect(tile.getAttribute('data-wasdengine-usage-tile')).toBe('upgrade')
    expect(offerOf).not.toHaveBeenCalled()
    expect(screen.queryByText(OFFER.terms!)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: copy.usageTileUpgrade }))
    expect(open).toHaveBeenCalledWith('top-up', expect.any(Function))
  })

  it('offers the top plan auto recharge, turned on from the tile, and shows why the last recharge failed', () => {
    const { plan: _plan, ...top } = pro
    const { setAutoRecharge, open } = mountTile(
      account({ ...top, autoRecharge: { enabled: false, failure: 'Your card was declined.' } }), { desktop: true },
    )
    const tile = screen.getByRole('region', { name: 'Your AI usage is used up until December 1' })
    expect(tile.textContent).toContain(copy.usageTileTopRechargeBody)
    expect(tile.textContent).toContain('Auto recharge turned off because its last charge failed: Your card was declined.')
    expect(buttons()).toEqual([copy.usageTileTurnOnRecharge])
    fireEvent.click(screen.getByRole('button', { name: copy.usageTileTurnOnRecharge }))
    expect(setAutoRecharge).toHaveBeenCalledWith(true)
    expect(open).not.toHaveBeenCalled()
  })

  it('leaves the top plan the plans page while the service reports no switch', () => {
    const { plan: _plan, ...top } = pro
    mountTile(account(top), { desktop: true })
    expect(screen.getByRole('region').textContent).toContain(copy.usageTileTopBody)
    expect(buttons()).toEqual([copy.usageTilePlans])
  })

  it('offers a Free account Pro, in images and minutes of music at its price, or paying as it goes', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const cardUrl = 'http://localhost:8081/billing/checkout?session=cs_1'
    const { setAutoRecharge, refreshAccount } = mountTile(
      account({ ...free, nextPlan: toPro, autoRecharge: { enabled: false } }),
      { desktop: true, change: () => Promise.resolve({ enabled: false, cardUrl }) },
    )
    const tile = screen.getByRole('region', { name: copy.usageTileCreditsTitle })
    expect(tile.textContent).toContain(copy.usageTileFreeBody)
    expect(tile.textContent).toContain('Pro includes about 160 images or 45 minutes of music each month.')
    expect(tile.textContent).toContain('$10 a month. Cancel anytime.')
    expect(tile.textContent).toContain(copy.usageTilePayAsYouGo)
    expect(buttons()).toEqual([copy.usageTileUpgradePro, copy.usageTileTurnOnRecharge])
    // Without a saved card, turning auto recharge on opens the card page in the browser, and returning reads the account.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.usageTileTurnOnRecharge })) })
    expect(setAutoRecharge).toHaveBeenCalledWith(true)
    expect(opened).toHaveBeenCalledWith(cardUrl, '_blank', 'noopener,noreferrer')
    expect(screen.getByRole('status').textContent).toContain(copy.autoRechargeCard)
    expect(screen.getByRole('link', { name: copy.autoRechargeCardOpen }).getAttribute('href')).toBe(cardUrl)
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(refreshAccount).toHaveBeenCalledOnce()
  })

  it('stops reading the account on return from the card page once the usage is back, and drops the page', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    const cardUrl = 'http://localhost:8081/billing/checkout?session=cs_1'
    const usedUp = account({ ...pro, autoRecharge: { enabled: false } })
    const { refreshAccount, read } = mountTile(usedUp, { change: () => Promise.resolve({ enabled: false, cardUrl }) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.usageTileTurnOnRecharge })) })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(refreshAccount).toHaveBeenCalledOnce()
    // The usage refreshed, or the user upgraded instead, with auto recharge still off: the tile says only why the turn
    // stopped and reads nothing more.
    act(() => { read(account({ ...pro, usedUp: false, autoRecharge: { enabled: false } })) })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(refreshAccount).toHaveBeenCalledOnce()
    // When the usage runs out again, the tile offers auto recharge afresh, without the old card page.
    act(() => { read(usedUp) })
    expect(screen.queryByRole('link', { name: copy.autoRechargeCardOpen })).toBeNull()
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(refreshAccount).toHaveBeenCalledOnce()
  })

  it('words a Free account\'s Pro offer with its own terms beside what Pro makes each month', () => {
    mountTile(account({ ...free, nextPlan: toPro, autoRecharge: { enabled: false } }), { offer: OFFER })
    const tile = screen.getByRole('region')
    expect(tile.textContent).toContain(OFFER.terms!)
    expect(screen.queryByText('$10 a month. Cancel anytime.')).toBeNull()
    expect(tile.textContent).toContain('Pro includes about 160 images or 45 minutes of music each month.')
    expect(buttons()).toEqual([OFFER.label, copy.usageTileTurnOnRecharge])
  })

  it('offers a Pro plan Max, in images and minutes of music at its price, or auto recharge', () => {
    document.documentElement.lang = 'de'
    mountTile(account({ ...pro, nextPlan: { ...toMax, images: 1600 }, autoRecharge: { enabled: false } }), { desktop: true })
    const tile = screen.getByRole('region', { name: 'Your AI usage is used up until 1. Dezember' })
    expect(tile.textContent).toContain(copy.usageTilePaidBody)
    // Figures and prices are formatted in the page language.
    expect(tile.textContent).toContain('Max includes about 1.600 images or 230 minutes of music each month.')
    expect(tile.textContent).toMatch(/40\s\$ a month\. Cancel anytime\./u)
    expect(tile.textContent).not.toContain(copy.usageTilePayAsYouGo)
    expect(buttons()).toEqual([copy.usageTileUpgrade, copy.usageTileTurnOnRecharge])
  })

  it('says what each recharge costs before its button turns auto recharge on, on every plan', () => {
    const price = { cents: 1000, samePricePlan: 'pro' } as const
    const costs = 'Auto recharge costs $10 each time you run out.'
    const asYouGo = 'Or pay as you go: auto recharge costs $10 each time you run out.'
    const recharge = { name: copy.usageTileTurnOnRecharge }
    // Free reads it in its pay-as-you-go line, beside Pro's price; a screen reader reads it with the button.
    const { setAutoRecharge } = mountTile(account({ ...free, nextPlan: toPro, autoRecharge: { enabled: false, price } }))
    expect(screen.getByText(asYouGo)).toBeTruthy()
    expect(screen.queryByText(copy.usageTilePayAsYouGo)).toBeNull()
    expect(screen.getByText('$10 a month. Cancel anytime.')).toBeTruthy()
    expect(screen.getByRole('button', { ...recharge, description: asYouGo })).toBeTruthy()
    expect(setAutoRecharge).not.toHaveBeenCalled()
    cleanup()
    mountTile(account({ ...pro, nextPlan: toMax, autoRecharge: { enabled: false, price } }))
    expect(screen.getByText(costs)).toBeTruthy()
    expect(screen.getByText('$40 a month. Cancel anytime.')).toBeTruthy()
    expect(screen.getByRole('button', { ...recharge, description: costs })).toBeTruthy()
    cleanup()
    const { plan: _plan, ...top } = pro
    // A saved card is charged the amount it was saved with, which the service reports.
    mountTile(account({ ...top, autoRecharge: { enabled: false, price: { cents: 2500 } } }))
    expect(screen.getByRole('region').textContent).toContain(copy.usageTileTopRechargeBody)
    expect(screen.getByRole('button', { ...recharge, description: 'Auto recharge costs $25 each time you run out.' })).toBeTruthy()
    cleanup()
    document.documentElement.lang = 'de'
    mountTile(account({ ...pro, autoRecharge: { enabled: false, price } }))
    expect(screen.getByRole('region').textContent).toMatch(/Auto recharge costs 10\s\$ each time you run out\./u)
  })

  it('names no price of a recharge while the service reports none, or while the tile offers none', () => {
    const price = { cents: 1000, samePricePlan: 'pro' } as const
    mountTile(account({ ...free, autoRecharge: { enabled: false } }))
    expect(screen.getByText(copy.usageTilePayAsYouGo)).toBeTruthy()
    expect(screen.getByRole('region').textContent).not.toContain('$')
    cleanup()
    for (const autoRecharge of [{ enabled: false }, { enabled: true, price }, { enabled: true, capped: true, price }] as const) {
      mountTile(account({ ...pro, autoRecharge }))
      expect(screen.getByRole('region').textContent, JSON.stringify(autoRecharge)).not.toContain('$')
      cleanup()
    }
  })

  it('says the next message buys more credits once auto recharge is on, and offers no recharge', () => {
    mountTile(account({ ...pro, nextPlan: toMax, autoRecharge: { enabled: true } }), { desktop: true })
    expect(screen.getByRole('region').textContent).toContain(copy.usageTileRechargeOn)
    expect(buttons()).toEqual([copy.usageTileUpgrade])
    cleanup()
    const { plan: _plan, ...top } = pro
    mountTile(account({ ...top, autoRecharge: { enabled: true } }), { desktop: true })
    expect(screen.getByRole('region').textContent).toContain(copy.usageTileRechargeOn)
    expect(buttons()).toEqual([])
  })

  it('says auto recharge bought all it may this window, and offers only the upgrade', () => {
    mountTile(account({ ...pro, nextPlan: toMax, autoRecharge: { enabled: true, capped: true } }), { desktop: true })
    const tile = screen.getByRole('region')
    expect(tile.textContent).toContain(copy.usageTileUpgradeBody)
    expect(tile.textContent).toContain(copy.usageTileRechargeCapped)
    expect(buttons()).toEqual([copy.usageTileUpgrade])
    cleanup()
    const { plan: _plan, ...top } = pro
    mountTile(account({ ...top, autoRecharge: { enabled: false, capped: true } }), { desktop: true })
    expect(screen.getByRole('region').textContent).toContain(copy.usageTileRechargeCapped)
    expect(buttons()).toEqual([copy.usageTilePlans])
  })

  it('says when auto recharge could not be turned on', async () => {
    mountTile(account({ ...pro, autoRecharge: { enabled: false } }), { change: () => Promise.reject(new Error('offline')) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.usageTileTurnOnRecharge })) })
    expect(screen.getByRole('alert').textContent).toBe(copy.autoRechargeError)
  })

  it('says only why the turn stopped while usage is left, on Unlimited, signed out, or with no allowance reported', () => {
    mountTile(account({ ...free, usedUp: false }))
    mountTile(account({ ...free, unlimited: true }))
    mountTile(account(free, 'signed-out'))
    mountTile(account())
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getAllByText(copy.usageTileStopped)).toHaveLength(4)
  })

  it("announces why the refused turn stopped in place of Chat's Failed status", () => {
    render(<WasdengineUsageStatus {...({} as PropsRuntime<'conversation.chat.turn-failure.status'>)} matched={REFUSED}
      t={makeTranslate(copy)} />)
    expect(screen.getByRole('status').textContent).toBe(copy.usageTileStopped)
  })

  it('has its messages in every language, with the refresh day in the dated title', () => {
    expect(Object.keys(WASDENGINE_USAGE_TILE_MESSAGES).sort()).toEqual(Object.keys(branded).sort())
    for (const [language, messages] of Object.entries(branded)) {
      expect(messages.usageTileUntilTitle, language).toContain('{date}')
      // Of the amounts, the tile's own messages name only what each recharge costs; the plan's price is planPriceTerms'.
      const priced = Object.entries(WASDENGINE_USAGE_TILE_MESSAGES[language]!).filter(([, message]) => /[$¥]|\{price\}/u.test(message))
      expect(priced.map(([key]) => key), language).toEqual(['usageTilePayAsYouGoPrice', 'usageTileRechargePrice'])
      expect(priced.filter(([, message]) => /[$¥]/u.test(message)), language).toEqual([])
      if (language === 'en') continue
      for (const key of Object.keys(WASDENGINE_USAGE_TILE_MESSAGES.en) as Array<keyof typeof WASDENGINE_USAGE_TILE_MESSAGES.en>) {
        expect(messages[key], `${language} ${key}`).not.toBe(copy[key])
      }
    }
  })
})

/** Mount the account quota notice entry as the frame-wide chain renders it. */
function mountHandoff(initial: AccountSnapshot, read: AccountSnapshot = initial) {
  let snapshot = initial
  let rerender = (): void => {}
  const pages = createPlatformPages()
  const dismiss = vi.fn()
  const owner: QuotaNoticeOwnerProps = { code: 'ACCOUNT_QUOTA', message: 'Request quota exhausted.', dismiss, keepOpen: () => () => {} }
  // The read settles a tick later, as a remote read does; the test renders the new snapshot.
  const refreshAccount = vi.fn(async () => { await Promise.resolve(); snapshot = read })
  // Every render injects a new operation function, as an inject factory may.
  const element = () => (
    <WasdengineQuotaHandoff {...({} as GlobalStandardProps)} {...owner} matched={owner} openPlatformPage={pages.open}
      useAccount={selector => selector(snapshot)} usePlatformPage={selector => selector(pages.getSnapshot())}
      refreshAccount={() => refreshAccount()} t={makeTranslate(copy)} />
  )
  const rendered = render(element())
  rerender = () => { rendered.rerender(element()) }
  return { dismiss, refreshAccount, rerender }
}

describe('WASD Engine account quota notice', () => {
  it('gives way to the tile once the account reads as used up, reading the account once', async () => {
    const { dismiss, refreshAccount, rerender } = mountHandoff(account({ ...free, usedUp: false }), account(free))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    act(() => { rerender() })
    expect(refreshAccount).toHaveBeenCalledOnce()
    expect(dismiss).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the quota Modal when the account still has usage after the read', async () => {
    const { dismiss } = mountHandoff(account({ ...free, usedUp: false }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(screen.getByRole('dialog', { name: copy.quotaTitle })).toBeTruthy()
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('leaves an account whose service reports no allowance to the quota Modal at once', () => {
    mountHandoff(account())
    expect(screen.getByRole('dialog', { name: copy.quotaTitle })).toBeTruthy()
  })
})

describe('the usage as other plugins read it', () => {
  it('is used up for a signed-in account with none left, and unknown until its balance read settles', () => {
    expect(usageUsedUp(account(free))).toBe(true)
    expect(usageUsedUp(account(pro))).toBe(true)
    expect(usageUsedUp({ ...account(free), details: undefined })).toBeUndefined()
    expect(usageUsedUp({ ...account(free), details: {} })).toBeUndefined()
    const left: readonly AccountSnapshot[] = [
      account({ ...free, usedUp: false }), account({ ...free, unlimited: true }), account(),
      { ...account(), details: { balance: { status: 'failed' } } },
      { ...account(undefined, 'signed-out'), details: undefined }, { ...account(), view: undefined, details: undefined },
    ]
    expect(left.map(usageUsedUp)).toEqual(left.map(() => false))
  })

  it('is not used up while auto recharge buys more as the next turn starts, until it bought all it may', () => {
    for (const plan of [free, pro]) {
      expect(usageUsedUp(account({ ...plan, autoRecharge: { enabled: true } }))).toBe(false)
      expect(usageUsedUp(account({ ...plan, autoRecharge: { enabled: true, capped: true } }))).toBe(true)
      expect(usageUsedUp(account({ ...plan, autoRecharge: { enabled: false, failure: 'Your card was declined.' } }))).toBe(true)
    }
  })
})

const composition = createClientTest({ roster: webApp })

composition('tells other plugins when the account\'s AI usage is used up', async ({ start }) => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const c = await start()
  c.mock.remote.account.getBalance.mockResolvedValue(ok(account(free).details!.balance!))
  const { usedUp } = c.ctx.accountUi
  expect(usedUp.getSnapshot()).toBe(false)
  const told: (boolean | undefined)[] = []
  const unfollow = usedUp.subscribe(() => { told.push(usedUp.getSnapshot()) })
  c.mock.streams.push('account/watch', { type: 'snapshot', state: account().view! })
  await vi.waitFor(() => { expect(usedUp.getSnapshot()).toBe(true) })
  // Unknown while the balance loads, so nothing that waits for usage shows before the read says there is none.
  expect(told).not.toContain(false)
  expect(told.at(0)).toBeUndefined()
  unfollow()
  const before = told.length
  c.mock.streams.push('account/watch', { type: 'snapshot', state: account(undefined, 'signed-out').view! })
  await vi.waitFor(() => { expect(usedUp.getSnapshot()).toBe(false) })
  expect(told).toHaveLength(before)
}, 60_000)

composition('registers the tile, with the sidebar\'s words for the Pro offer, in the failure seats of the transcript and the quota notice handoff, and removes them on unload', async ({ start }) => {
  const c = await start()
  await c.mock.streams.opened('account/watch', 1)
  const tile = () => c.ctx.slots.entries('conversation.chat.turn-failure.row').filter(entry => entry.component === WasdengineUsageTile)
  const status = () => c.ctx.slots.entries('conversation.chat.turn-failure.status')
    .filter(entry => entry.component === WasdengineUsageStatus)
  const handoff = () => c.ctx.slots.entries('shell.quota-notice').filter(entry => entry.component === WasdengineQuotaHandoff)
  expect(tile()).toHaveLength(1)
  expect(status()).toHaveLength(1)
  expect(handoff()).toHaveLength(1)
  // Both seats elect the account's quota failure only; an own key's quota keeps Chat's failure row.
  for (const entry of [tile()[0]!, status()[0]!]) {
    const select = entry.select as (owner: TurnFailureOwnerProps) => unknown
    expect(select(REFUSED)).toEqual(REFUSED)
    expect(select({ ...REFUSED, code: 'QUOTA' })).toBeNull()
    expect(select({ turn: 2, message: 'unavailable' })).toBeNull()
  }
  // The tile words a Free account's Pro offer as the sidebar's Pro button does, and has none to show without one.
  const offerOf = tile()[0]!.inject!().offerOf as WasdengineUsageTileInjected['offerOf']
  const proOffer = { url: 'http://localhost:8081/upgrade?plan=pro_offer', monthlyCents: 1000, kind: 'free-days', freeDays: 14 } as const
  expect(offerOf?.({ ...free, proOffer }, makeTranslate(copy)))
    .toEqual({ label: 'Try Pro for free', terms: 'Free for 14 days, then $10 a month. Cancel anytime.', url: proOffer.url })
  expect(offerOf?.(free, makeTranslate(copy))).toBeUndefined()
  expect(tile()[0]!.inject!().setAutoRecharge).toBeTypeOf('function')
  await c.unload('@deepseek-ai/dsh-client-ui-settings-account')
  expect(tile()).toHaveLength(0)
  expect(status()).toHaveLength(0)
  expect(handoff()).toHaveLength(0)
}, 60_000)
