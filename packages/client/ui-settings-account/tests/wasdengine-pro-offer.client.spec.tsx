// @vitest-environment jsdom
/**
 * WASD Engine's Pro offer at the sidebar foot (fork-owned drift spec; `wasdengine/FORK.md` lists the fork changes):
 * while a balance read reports the account service's offer of Pro, a button above the AI usage row names the offer,
 * describes its terms, and links the service's plans page in a new browsing context; the rail shows its sparkle alone,
 * named by the label. Without an offer, signed out, loading, or after a failed read, it renders nothing. The words
 * format the amounts in the page language, and every language has them. In the shipped Web client the offer appears
 * first in the sidebar foot, right above the AI usage row.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { GlobalStandardProps, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountDetails, AccountProOffer, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { brandAccountDictionaries } from '../src/client/wasdengine-copy.ts'
import { proOfferLabel, proOfferTerms } from '../src/client/wasdengine-pro-offer-copy.ts'
import { WasdengineProOffer } from '../src/client/wasdengine-pro-offer.tsx'
import css from '../src/client/wasdengine-pro-offer.module.css'
import { PRO_OFFER_ID, PRO_OFFER_ORDER, USAGE_ROW_ORDER, wasdengineSidebarProOffer } from '../src/client/wasdengine-sidebar-usage.ts'

afterEach(() => { cleanup(); document.documentElement.lang = ''; vi.unstubAllEnvs() })

const dictionaries = { en, zh, ja, es, fr, de, ru, pt }
const branded = brandAccountDictionaries(dictionaries)
const url = 'https://wasdengine.example/upgrade?plan=pro_offer'
const offers = {
  free: { url, monthlyCents: 1000, kind: 'free-days', freeDays: 14 },
  dollar: { url, monthlyCents: 1000, kind: 'first-month-price', firstMonthCents: 100 },
  half: { url, monthlyCents: 1000, kind: 'first-month-percent-off', percentOff: 50 },
  full: { url, monthlyCents: 1000, kind: 'full-price' },
} as const satisfies Record<string, AccountProOffer>
const stored: AccountView = {
  status: 'credential-stored', attempt: null,
  links: { usageUrl: 'https://wasdengine.example/usage', topUpUrl: 'https://wasdengine.example/top_up' },
}

/** @param offer - the service's offer, if any. @returns a ready balance of a Free account with that offer. */
function ready(offer?: AccountProOffer): AccountDetails['balance'] {
  return {
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 80, remainingShare: 0.8, plan: 'free', ...(offer === undefined ? {} : { proOffer: offer }) },
  }
}

function mount(
  balance: AccountDetails['balance'] | undefined,
  { wide = true, language = 'en', view = stored }: { wide?: boolean; language?: keyof typeof branded; view?: AccountView } = {},
) {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : language
  const snapshot: AccountSnapshot = {
    view, details: balance === undefined ? {} : { balance }, avatar: undefined, failed: false,
  }
  const globals = {} as GlobalStandardProps
  return render(<WasdengineProOffer {...globals} wide={wide} useAccount={selector => selector(snapshot)}
    t={makeTranslate(branded[language])} />).container
}

describe('WASD Engine Pro offer at the sidebar foot', () => {
  it.each([
    [offers.free, 'Try Pro for free', 'Free for 14 days, then $10 a month. Cancel anytime.'],
    [offers.dollar, 'Try Pro for $1', '$1 for your first month, then $10 a month. Cancel anytime.'],
    [offers.half, 'Try Pro for 50% off', '50% off your first month, then $10 a month. Cancel anytime.'],
    [offers.full, 'Upgrade to Pro', '$10 a month. Cancel anytime.'],
  ])('names the offer %j, describes its terms, and links its plans page', (offer, label, terms) => {
    const container = mount(ready(offer))
    const link = screen.getByRole('link', { name: label })
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.getAttribute('aria-description')).toBe(terms)
    expect(link.getAttribute('data-collapsed')).toBe('false')
    expect(container.querySelector(`.${css.label}`)?.textContent).toBe(label)
    const sparkle = container.querySelector('svg')
    expect([sparkle?.getAttribute('width'), sparkle?.getAttribute('aria-hidden')]).toEqual(['16', 'true'])
  })

  it('shows the sparkle alone in the rail and keeps the label in the link\'s name', () => {
    const container = mount(ready(offers.dollar), { wide: false })
    const link = screen.getByRole('link', { name: 'Try Pro for $1' })
    expect(link.getAttribute('data-collapsed')).toBe('true')
    expect(link.textContent).toBe('')
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('18')
  })

  it('formats the amounts in the page language, with cents only when an amount has them', () => {
    mount(ready(offers.dollar), { language: 'de' })
    expect(screen.getByRole('link', { name: /^Pro für 1\s\$ testen$/u }).getAttribute('aria-description'))
      .toMatch(/^1\s\$ im ersten Monat, danach 10\s\$ pro Monat\. Jederzeit kündbar\.$/u)
    cleanup()
    mount(ready(offers.half), { language: 'fr' })
    expect(screen.getByRole('link', { name: /^Essayer Pro à -50\s%$/u })).toBeTruthy()
    cleanup()
    mount(ready({ ...offers.dollar, firstMonthCents: 199 }), { language: 'zh' })
    expect(screen.getByRole('link', { name: 'US$1.99 试用 Pro' }).getAttribute('aria-description'))
      .toBe('首月 US$1.99，之后每月 US$10。可随时取消。')
  })

  it('renders nothing while signed out, while the balance loads, after a failed read, or without an offer', () => {
    const signedOut: AccountView = { ...stored, status: 'signed-out' }
    const noAllowance: AccountDetails['balance'] = { status: 'ready', value: [], bonusWallets: [] }
    for (const [balance, view] of [
      [ready(offers.free), signedOut], [undefined, stored], [{ status: 'failed' }, stored], [noAllowance, stored], [ready(), stored],
    ] as const) {
      expect(mount(balance, { view }).childElementCount).toBe(0)
      cleanup()
    }
  })

  it.each(Object.keys(dictionaries))('has the offer\'s messages in %s', (id) => {
    const messages = branded[id as keyof typeof branded]
    expect(messages.proOfferPrice).toContain('{price}')
    expect(messages.proOfferPercentOff).toContain('{percent}')
    for (const key of ['proOfferFree', 'proOfferFullPrice'] as const) expect(messages[key]).toMatch(/Pro/u)
    expect(messages.proOfferFreeTerms).toContain('{days}')
    expect(messages.proOfferPriceTerms).toContain('{price}')
    expect(messages.proOfferPercentOffTerms).toContain('{percent}')
    for (const key of ['proOfferFreeTerms', 'proOfferPriceTerms', 'proOfferPercentOffTerms', 'proOfferFullPriceTerms'] as const) {
      expect(messages[key], key).toContain('{monthly}')
    }
    const t = makeTranslate(messages)
    for (const offer of Object.values(offers)) expect(`${proOfferLabel(offer, t)} ${proOfferTerms(offer, t)}`).not.toMatch(/[{}]/u)
  })

  it('registers the offer above the AI usage row with the account stream, and withdraws it', () => {
    const registrations: { options: Record<string, unknown>; component: unknown; disposed: boolean }[] = []
    const ctx = {
      slots: {
        inject: (_name: string, install: () => () => void) => install(),
        register: (options: Record<string, unknown>, component: unknown) => {
          const registration = { options, component, disposed: false }
          registrations.push(registration)
          return () => { registration.disposed = true }
        },
      },
    }
    const account: HostObservable<AccountSnapshot> = {
      getSnapshot: () => ({ view: undefined, details: undefined, avatar: undefined, failed: false }),
      subscribe: () => () => {},
    }
    const withdraw = wasdengineSidebarProOffer(ctx as never, account)
    const [registration] = registrations
    expect(registration!.options).toMatchObject({
      name: 'sidebar.footer.action', id: PRO_OFFER_ID, order: PRO_OFFER_ORDER, locale: 'settings.account',
    })
    expect([PRO_OFFER_ID, PRO_OFFER_ORDER < USAGE_ROW_ORDER]).toEqual(['wasdengine-pro-offer', true])
    expect(registration!.component).toBe(WasdengineProOffer)
    expect((registration!.options.inject as () => unknown)()).toEqual({ hooks: { account } })
    withdraw()
    expect(registration!.disposed).toBe(true)
  })
})

const assembled = createClientTest({ roster: webApp }, { mount: true })

assembled('shows the offer first in the sidebar foot, right above the AI usage row', async ({ start }) => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const c = await start()
  c.mock.remote.account.getBalance.mockResolvedValue(ok(ready(offers.free)))
  c.mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  const offer = await screen.findByRole('link', { name: 'Try Pro for free' })
  expect(offer.getAttribute('href')).toBe(url)
  const usage = screen.getByRole('link', { name: 'AI usage left: 80% · Free credits don\'t refresh' })
  const account = screen.getByRole('button', { name: 'Account menu' })
  expect(offer.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(usage.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const entry = offer.closest('[data-slot-item]')
  expect(entry?.parentElement?.getAttribute('data-slot')).toBe('sidebar.footer.action')
  // Of the foot's entries, only the offer and the AI usage row render, in that order.
  const shown = [...entry?.parentElement?.children ?? []].filter(item => item.childElementCount > 0)
  expect(shown).toEqual([entry, usage.closest('[data-slot-item]')])
}, 60_000)
