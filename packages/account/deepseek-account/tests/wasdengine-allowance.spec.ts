/**
 * WASD Engine's allowance and referral link (fork-owned drift spec; `wasdengine/FORK.md` lists the fork changes): the
 * balance read projects the `allowance` that the WASD Engine account service reports beside the wallets, with the
 * credits and the auto recharge switch, and without a refresh time for a Free account's credits, which do not refresh,
 * also when the service sends one for apps released before Free changed, and the `referral` link, and drops a malformed
 * one, or a malformed member, without failing the wallet read. Neither carries a dollar amount of usage; the next bigger
 * plan carries its price and media figures, and the auto recharge switch what each recharge charges the card. The
 * referral link, the Pro offer's link, and the auto recharge switch's reply may name only the service's own pages.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { readAccountDetail } from '../src/details.ts'
import { PlatformAuthError, requestAccount } from '../src/protocol.ts'
import { autoRechargeChange } from '../src/wasdengine-allowance.ts'

vi.mock('../src/protocol.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/protocol.ts')>(),
  requestAccount: vi.fn(),
}))

afterEach(() => { vi.mocked(requestAccount).mockReset() })

const readBalance = (summary: object) => {
  vi.mocked(requestAccount).mockResolvedValue(summary)
  return readAccountDetail('balance', 'https://platform.example', 'token', new AbortController().signal, {})
}

it('projects the allowance beside the wallets', async () => {
  const allowance = { remaining_percent: 38, remaining_share: 0.383, refreshes_at: '2026-12-01T00:00:00+00:00' }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 38, remainingShare: 0.383, refreshesAt: '2026-12-01T00:00:00+00:00' },
  })
  expect(requestAccount).toHaveBeenCalledWith('https://platform.example', '/api/v0/users/get_user_summary', 'token', expect.any(AbortSignal), {})
})

it('projects a Free account\'s credits, which the service reports without a refresh time', async () => {
  const allowance = { remaining_percent: 80, remaining_share: 0.8, plan: 'free', used_up: false }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 80, remainingShare: 0.8, plan: 'free', usedUp: false },
  })
})

it('leaves out the refresh time that the service sends for earlier apps when the usage does not refresh', async () => {
  const allowance = { remaining_percent: 80, remaining_share: 0.8, refreshes_at: '2027-01-01T00:00:00+00:00', refreshes: false, plan: 'free' }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 80, remainingShare: 0.8, plan: 'free' },
  })
  // `refreshes: true`, and a malformed flag, which drops only itself, keep the refresh time.
  for (const refreshes of [true, 'no']) {
    const balance = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, refreshes } })
    expect(balance.status === 'ready' && balance.allowance?.refreshesAt, String(refreshes)).toBe('2027-01-01T00:00:00+00:00')
  }
})

it.each([
  { remaining_percent: 38.5, remaining_share: 0.385, refreshes_at: '2026-12-01T00:00:00Z' },
  { remaining_percent: 38, remaining_share: 1.5, refreshes_at: '2026-12-01T00:00:00Z' },
  { remaining_percent: 38, remaining_share: 0.383, refreshes_at: 'December 1' },
  { remaining_percent: 38, remaining_share: 0.383, refreshes_at: null },
  'all of it',
])('drops a malformed allowance and keeps the wallets: %j', async (allowance) => {
  const wallets = [{ currency: 'USD', balance: '2.00' }]
  await expect(readBalance({ normal_wallets: wallets, bonus_wallets: [], allowance }))
    .resolves.toEqual({ status: 'ready', value: wallets, bonusWallets: [] })
})

it('reports no allowance for a service that sends none', async () => {
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [] }))
    .resolves.toEqual({ status: 'ready', value: [], bonusWallets: [] })
})

it('projects the credits and the auto recharge switch with the allowance', async () => {
  const allowance = {
    remaining_percent: 0, remaining_share: 0, refreshes_at: '2026-12-01T00:00:00Z', credits_allowance_percent: 250,
    auto_recharge: { enabled: true, failure: null },
  }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: {
      remainingPercent: 0, remainingShare: 0, refreshesAt: '2026-12-01T00:00:00Z', creditsPercent: 250,
      autoRecharge: { enabled: true },
    },
  })
  const failed = { ...allowance, auto_recharge: { enabled: false, failure: 'Your card was declined.' } }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance: failed })).resolves.toMatchObject({
    allowance: { autoRecharge: { enabled: false, failure: 'Your card was declined.' } },
  })
  const capped = { ...allowance, auto_recharge: { enabled: true, failure: null, capped: true } }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance: capped })).resolves.toMatchObject({
    allowance: { autoRecharge: { enabled: true, capped: true } },
  })
  for (const flag of [false, 'yes']) {
    const balance = await readBalance({
      normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, auto_recharge: { enabled: true, failure: null, capped: flag } },
    })
    expect(balance.status === 'ready' ? balance.allowance?.autoRecharge : undefined, String(flag)).toEqual({ enabled: true })
  }
})

it('projects what each recharge charges, beside the plan whose month costs as much, and drops a malformed one', async () => {
  const switchOf = async (reported: object) => {
    const balance = await readBalance({
      normal_wallets: [], bonus_wallets: [],
      allowance: { remaining_percent: 0, remaining_share: 0, auto_recharge: { enabled: false, failure: null, ...reported } },
    })
    return balance.status === 'ready' ? balance.allowance?.autoRecharge : undefined
  }
  await expect(switchOf({ charge_cents: 1000, same_price_plan: 'pro' }))
    .resolves.toEqual({ enabled: false, price: { cents: 1000, samePricePlan: 'pro' } })
  // A saved card keeps the amount it was saved with, which may cost as much as no plan.
  await expect(switchOf({ charge_cents: 2500 })).resolves.toEqual({ enabled: false, price: { cents: 2500 } })
  for (const same_price_plan of ['free', 'gold', 7, null]) {
    await expect(switchOf({ charge_cents: 1000, same_price_plan }), String(same_price_plan))
      .resolves.toEqual({ enabled: false, price: { cents: 1000 } })
  }
  // The switch stays without a price, and a plan says nothing without one.
  for (const charge_cents of [undefined, null, 0, -1000, 10.5, '1000']) {
    await expect(switchOf({ charge_cents, same_price_plan: 'pro' }), String(charge_cents)).resolves.toEqual({ enabled: false })
  }
})

it('projects the next bigger plan, with its price and media figures, and drops a malformed one', async () => {
  const nextPlan = { plan: 'max', monthly_cents: 4000, images: 800, music_minutes: 230 }
  const allowance = { remaining_percent: 0, remaining_share: 0, plan: 'pro', next_plan: nextPlan }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: {
      remainingPercent: 0, remainingShare: 0, plan: 'pro',
      nextPlan: { plan: 'max', monthlyCents: 4000, images: 800, musicMinutes: 230 },
    },
  })
  for (const malformed of [{ ...nextPlan, plan: 'free' }, { ...nextPlan, monthly_cents: 0 }, { ...nextPlan, images: -1 }, { ...nextPlan, music_minutes: 2.5 }, 'max']) {
    const balance = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, next_plan: malformed } })
    expect(balance.status === 'ready' ? balance.allowance : undefined, JSON.stringify(malformed))
      .toEqual({ remainingPercent: 0, remainingShare: 0, plan: 'pro' })
  }
})

it('ignores the dollar fields that services before the referral link sent', async () => {
  // Earlier services sent credits as a share of one recharge and the recharge's price in whole dollars; the app reads neither.
  const allowance = {
    remaining_percent: 38, remaining_share: 0.383, refreshes_at: '2026-12-01T00:00:00Z', credits_percent: 85,
    auto_recharge: { enabled: true, charge_usd: 10, failure: null },
  }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 38, remainingShare: 0.383, refreshesAt: '2026-12-01T00:00:00Z', autoRecharge: { enabled: true } },
  })
})

it('projects the Unlimited tier, and drops a malformed flag', async () => {
  const allowance = { remaining_percent: 100, remaining_share: 1, refreshes_at: '2026-12-01T00:00:00Z', unlimited: true }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toMatchObject({
    allowance: { remainingPercent: 100, remainingShare: 1, unlimited: true },
  })
  for (const unlimited of [false, 'yes']) {
    const balance = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, unlimited } })
    expect(balance.status === 'ready' && balance.allowance?.unlimited, String(unlimited)).toBeUndefined()
  }
})

it('projects the plan and whether the usage is used up, and drops malformed ones', async () => {
  const allowance = { remaining_percent: 0, remaining_share: 0, refreshes_at: '2026-12-01T00:00:00Z', plan: 'free', used_up: true }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 0, remainingShare: 0, refreshesAt: '2026-12-01T00:00:00Z', plan: 'free', usedUp: true },
  })
  const malformed = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, plan: 'gold', used_up: 'yes' } })
  expect(malformed.status === 'ready' ? malformed.allowance : undefined)
    .toEqual({ remainingPercent: 0, remainingShare: 0, refreshesAt: '2026-12-01T00:00:00Z' })
  const ultra = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...allowance, plan: 'ultra' } })
  expect(ultra.status === 'ready' ? ultra.allowance?.plan : undefined).toBe('ultra')
})

const offerLink = { url: 'https://platform.example/upgrade?plan=pro_offer', monthly_cents: 1000 }
const freeAllowance = { remaining_percent: 80, remaining_share: 0.8, plan: 'free' }

it.each([
  [{ kind: 'free_days', free_days: 14 }, { kind: 'free-days', freeDays: 14 }],
  [{ kind: 'first_month_price', first_month_cents: 100 }, { kind: 'first-month-price', firstMonthCents: 100 }],
  [{ kind: 'first_month_percent_off', percent_off: 50 }, { kind: 'first-month-percent-off', percentOff: 50 }],
  [{ kind: 'full_price' }, { kind: 'full-price' }],
])('projects the Pro offer %j', async (offer, projected) => {
  const allowance = { ...freeAllowance, pro_offer: { ...offerLink, ...offer } }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: {
      remainingPercent: 80, remainingShare: 0.8, plan: 'free',
      proOffer: { url: 'https://platform.example/upgrade?plan=pro_offer', monthlyCents: 1000, ...projected },
    },
  })
})

it.each([
  { ...offerLink, url: 'https://elsewhere.example/upgrade?plan=pro_offer', kind: 'full_price' },
  { ...offerLink, url: 'https://platform.example/account', kind: 'full_price' },
  { ...offerLink, url: 'https://platform.example/upgrade#pay', kind: 'full_price' },
  { ...offerLink, kind: 'two_for_one' },
  { ...offerLink, kind: 'free_days' },
  { ...offerLink, kind: 'first_month_percent_off', percent_off: 150 },
  { ...offerLink, monthly_cents: 0, kind: 'full_price' },
  'free',
])('drops a Pro offer elsewhere or malformed, and keeps the allowance: %j', async (offer) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const balance = await readBalance({ normal_wallets: [], bonus_wallets: [], allowance: { ...freeAllowance, pro_offer: offer } })
  expect(balance.status === 'ready' ? balance.allowance : undefined).toEqual({ remainingPercent: 80, remainingShare: 0.8, plan: 'free' })
})

it.each([
  { credits_allowance_percent: -1, auto_recharge: { enabled: 'yes', failure: null } },
  { credits_allowance_percent: 8.5, auto_recharge: { enabled: true, failure: 7 } },
  { credits_allowance_percent: '85%', auto_recharge: { enabled: true } },
])('drops a malformed credits or switch report and keeps the allowance: %j', async (members) => {
  const allowance = { remaining_percent: 38, remaining_share: 0.383, refreshes_at: '2026-12-01T00:00:00Z', ...members }
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], allowance })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 38, remainingShare: 0.383, refreshesAt: '2026-12-01T00:00:00Z' },
  })
})

it('accepts a switch reply whose card page is the service\'s own, and refuses any other', () => {
  const origin = 'https://platform.example'
  const card = `${origin}/billing/checkout?session_id=cs_test_1`
  expect(autoRechargeChange({ enabled: true, card_url: null }, origin, false)).toEqual({ enabled: true })
  expect(autoRechargeChange({ enabled: false, card_url: card }, origin, false)).toEqual({ enabled: false, cardUrl: card })
  // A development proxy maps the page to the configured origin, as it maps the sign-in pages.
  expect(autoRechargeChange({ enabled: false, card_url: 'https://proxy.example/billing/checkout?session_id=cs_1' }, origin, true))
    .toEqual({ enabled: false, cardUrl: `${origin}/billing/checkout?session_id=cs_1` })
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  for (const reply of [
    { enabled: false, card_url: 'https://checkout.stripe.com/c/pay/cs_test_1' },
    { enabled: false, card_url: `${origin}/upgrade` },
    { enabled: false, card_url: 'not a url' },
    { enabled: 'no', card_url: null },
    null,
  ]) {
    expect(() => autoRechargeChange(reply, origin, false), JSON.stringify(reply)).toThrow(PlatformAuthError)
  }
  error.mockRestore()
})

it('projects the referral link on the service\'s own front page, and drops any other', async () => {
  const link = 'https://platform.example/?ref=k3x9q2mw'
  await expect(readBalance({ normal_wallets: [], bonus_wallets: [], referral: { url: link, joined: 2 } })).resolves.toEqual({
    status: 'ready', value: [], bonusWallets: [], referral: { url: link, joined: 2 },
  })
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  for (const referral of [
    { url: 'https://elsewhere.example/?ref=k3x9q2mw', joined: 0 },
    { url: 'https://platform.example/signup?ref=k3x9q2mw', joined: 0 },
    { url: 'https://platform.example/?ref=k3x9q2mw&next=/upgrade', joined: 0 },
    { url: 'https://platform.example/?ref=<script>', joined: 0 },
    { url: 'https://platform.example/', joined: 0 },
    { url: 'javascript:alert(1)', joined: 0 },
    { url: link, joined: -1 },
    { url: link },
    'k3x9q2mw',
  ]) {
    await expect(readBalance({ normal_wallets: [], bonus_wallets: [], referral }), JSON.stringify(referral))
      .resolves.toEqual({ status: 'ready', value: [], bonusWallets: [] })
  }
  error.mockRestore()
})
