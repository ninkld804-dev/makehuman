// @vitest-environment jsdom
/**
 * WASD Engine's Pro offer the first time a game runs (fork-owned drift spec; `wasdengine/FORK.md` lists the fork
 * changes): the account settings plugin registers a banner in `shell.overlay` and, when the Godot plugin reports a
 * running game while the service offers the signed-in account Pro, shows it: the game runs, what Pro gives it, the
 * offer's terms, and the offer's label, which opens the offer's page in the browser. The banner shows once on the
 * device; a report while signed out, while the balance loads, after a failed read, or without an offer leaves it for a
 * later run. Every language has the words. In the shipped Web client the banner appears when the game first runs.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountDetails, AccountProOffer, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { WASDENGINE_FIRST_RUN_OFFER_MESSAGES } from '../src/client/locales/wasdengine-first-run-offer.ts'
import { brandAccountDictionaries } from '../src/client/wasdengine-copy.ts'
import {
  FIRST_RUN_OFFER_HOLD_MS, FIRST_RUN_OFFER_ID, FIRST_RUN_OFFER_STORAGE_KEY, WasdengineFirstRunOffer, wasdengineFirstRunOffer,
  type FirstRunBanner, type WasdengineFirstRunOfferInjected,
} from '../src/client/wasdengine-first-run-offer.tsx'

beforeEach(() => { localStorage.removeItem(FIRST_RUN_OFFER_STORAGE_KEY) })
afterEach(() => {
  cleanup()
  localStorage.removeItem(FIRST_RUN_OFFER_STORAGE_KEY)
  document.documentElement.lang = ''
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const branded = brandAccountDictionaries({ en, zh, ja, es, fr, de, ru, pt })
const url = 'https://wasdengine.example/upgrade?plan=pro_offer'
const offer: AccountProOffer = { url, monthlyCents: 1000, kind: 'free-days', freeDays: 14 }
const stored: AccountView = {
  status: 'credential-stored', attempt: null,
  links: { usageUrl: 'https://wasdengine.example/usage', topUpUrl: 'https://wasdengine.example/top_up' },
}

/** @param proOffer - the service's offer, if any. @returns a ready balance of a Free account with that offer. */
function ready(proOffer?: AccountProOffer): AccountDetails['balance'] {
  return {
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent: 80, remainingShare: 0.8, plan: 'free', ...(proOffer === undefined ? {} : { proOffer }) },
  }
}

/**
 * @param balance - the balance read's outcome; absent while it loads.
 * @param view - the Host's account state.
 * @returns the account stream's snapshot.
 */
function snapshot(balance: AccountDetails['balance'] | undefined, view: AccountView | undefined = stored): AccountSnapshot {
  return { view, details: balance === undefined ? {} : { balance }, avatar: undefined, failed: false }
}

interface Registration {
  readonly options: {
    readonly name: string
    readonly id?: string
    readonly locale?: string
    readonly inject?: () => WasdengineFirstRunOfferInjected
  }
  readonly component: unknown
  disposed: boolean
}

/**
 * Run the registration against a Client context that records the banner and the run listener.
 * @param initial - the account stream's snapshot.
 * @returns the recorded registration, the account stream, the run report, and the disposal.
 */
function follow(initial: AccountSnapshot) {
  const registrations: Registration[] = []
  let listener: (() => void) | undefined
  const ctx = {
    on: (event: string, handler: () => void) => {
      expect(event).toBe('account-ui/game-running')
      listener = handler
      return () => { listener = undefined }
    },
    slots: {
      inject: (name: string, install: () => () => void) => {
        expect(name).toBe('shell.overlay')
        return install()
      },
      register: (options: Registration['options'], component: unknown) => {
        const registration: Registration = { options, component, disposed: false }
        registrations.push(registration)
        return () => { registration.disposed = true }
      },
    },
  }
  const account = createSnapshotStore<AccountSnapshot>(initial)
  const withdraw = wasdengineFirstRunOffer(ctx as never, account)
  return {
    registrations, account,
    ran: () => { listener?.() },
    listening: () => listener !== undefined,
    banner: () => registrations[0]!.options.inject!().hooks.banner.getSnapshot(),
    dismiss: () => { registrations[0]!.options.inject!().dismiss() },
    withdraw,
  }
}

describe('WASD Engine first-run Pro offer', () => {
  it('registers the banner in the shell overlay, and withdraws it and the run listener', () => {
    const f = follow(snapshot(ready(offer)))
    expect(f.registrations).toHaveLength(1)
    expect(f.registrations[0]!.options).toMatchObject({ name: 'shell.overlay', id: FIRST_RUN_OFFER_ID, locale: 'settings.account' })
    expect(f.registrations[0]!.component).toBe(WasdengineFirstRunOffer)
    expect([FIRST_RUN_OFFER_ID, FIRST_RUN_OFFER_STORAGE_KEY]).toEqual(['wasdengine-first-run-offer', 'wasd.firstRunOffer.shown'])
    expect(f.listening()).toBe(true)
    f.withdraw()
    expect(f.registrations[0]!.disposed).toBe(true)
    expect(f.listening()).toBe(false)
  })

  it('shows the offer the first time a game runs, once on the device', () => {
    const f = follow(snapshot(ready(offer)))
    expect(f.banner()).toBeNull()
    f.ran()
    expect(f.banner()).toEqual({ offer })
    expect(localStorage.getItem(FIRST_RUN_OFFER_STORAGE_KEY)).toBe('true')
    f.dismiss()
    f.ran()
    expect(f.banner()).toBeNull()
    f.withdraw()
    // The plugin loads again, as after a reload or a new sign-in, and the device still remembers the banner.
    const again = follow(snapshot(ready(offer)))
    again.ran()
    expect(again.banner()).toBeNull()
    again.withdraw()
  })

  it('leaves the offer for a later run while signed out, while the balance loads, after a failed read, and without an offer', () => {
    const f = follow(snapshot(undefined, undefined))
    f.ran()
    for (const state of [
      snapshot(ready(offer), { ...stored, status: 'signed-out' }),
      snapshot(undefined),
      snapshot({ status: 'failed' }),
      snapshot(ready()),
    ]) {
      f.account.set(state)
      f.ran()
    }
    expect(f.banner()).toBeNull()
    expect(localStorage.getItem(FIRST_RUN_OFFER_STORAGE_KEY)).toBeNull()
    f.account.set(snapshot(ready(offer)))
    f.ran()
    expect(f.banner()).toEqual({ offer })
    f.withdraw()
  })
})

describe('WASD Engine first-run Pro offer banner', () => {
  /**
   * @param banner - the banner's state.
   * @param language - the page language.
   * @returns the banner's dismissal.
   */
  function mount(banner: FirstRunBanner | null, language: keyof typeof branded = 'en') {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : language
    const dismiss = vi.fn()
    const globals = {} as GlobalStandardProps
    render(<WasdengineFirstRunOffer {...globals} useBanner={selector => selector(banner)} dismiss={dismiss}
      t={makeTranslate(branded[language])} />)
    return { dismiss }
  }

  it('says that the game runs, what Pro gives it, and the terms, and opens the offer in the browser', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { dismiss } = mount({ offer })
    expect(screen.getByRole('alert').textContent).toBe(
      'Your game is running! Pro gives it full-quality music, sound effects, voices, and art. '
      + 'Free for 14 days, then $10 a month. Cancel anytime. Try Pro for free',
    )
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Try Pro for free' }))
    expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener,noreferrer')
    expect(dismiss).toHaveBeenCalledOnce()
  })

  it('holds ten seconds before it fades, then takes the banner down', () => {
    vi.useFakeTimers()
    const { dismiss } = mount({ offer })
    vi.advanceTimersByTime(FIRST_RUN_OFFER_HOLD_MS)
    expect(dismiss).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(dismiss).toHaveBeenCalledOnce()
    expect(FIRST_RUN_OFFER_HOLD_MS).toBe(10_000)
  })

  it('renders nothing while no banner shows', () => {
    mount(null)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('has the words in every language, with the terms in place', () => {
    expect(Object.keys(WASDENGINE_FIRST_RUN_OFFER_MESSAGES).sort()).toEqual(Object.keys(branded).sort())
    for (const language of Object.keys(branded) as (keyof typeof branded)[]) {
      const own = WASDENGINE_FIRST_RUN_OFFER_MESSAGES[language]?.firstRunOffer
      expect(own).toContain('{terms}')
      if (language !== 'en') expect(own).not.toBe(WASDENGINE_FIRST_RUN_OFFER_MESSAGES.en.firstRunOffer)
      mount({ offer }, language)
      const text = screen.getByRole('alert').textContent
      expect(text).not.toMatch(/[{}]/u)
      expect(text).toContain(own!.replace('{terms}', '').trim())
      cleanup()
    }
  })
})

const assembled = createClientTest({ roster: webApp }, { mount: true })

assembled('offers Pro in a banner when the game first runs', async ({ start }) => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const c = await start()
  c.mock.remote.account.getBalance.mockResolvedValue(ok(ready(offer)))
  c.mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  // The sidebar's offer appears once the balance read reports it.
  await screen.findByRole('link', { name: 'Try Pro for free' })
  expect(c.ctx.slots.entries('shell.overlay').filter(entry => entry.options.id === FIRST_RUN_OFFER_ID)).toHaveLength(1)
  expect(screen.queryByText(/Your game is running!/u)).toBeNull()
  c.ctx.emit('account-ui/game-running')
  expect((await screen.findByRole('button', { name: 'Try Pro for free' })).closest('[role="alert"]')?.textContent)
    .toMatch(/^Your game is running! .* Free for 14 days, then \$10 a month\. Cancel anytime\. Try Pro for free$/u)
  expect(localStorage.getItem(FIRST_RUN_OFFER_STORAGE_KEY)).toBe('true')
}, 60_000)
