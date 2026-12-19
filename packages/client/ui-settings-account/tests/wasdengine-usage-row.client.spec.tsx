// @vitest-environment jsdom
/**
 * WASD Engine's AI usage row at the sidebar foot (fork-owned drift spec; `wasdengine/FORK.md` lists the fork changes):
 * while a balance read reports the allowance, the row shows a gauge of the share left around the AI sparkle, in the
 * account avatar's 24px circle, the percent left, and the day the usage refreshes, or that a Free account's credits do not, or on the
 * Unlimited tier an infinity sign over Unlimited and its words, with no dollar amount, and links the website's account
 * page in a new browsing context; the rail shows the visual alone, named by its tooltip.
 * Without an allowance, signed out, loading, or after a failed read, it renders nothing. Every language has its
 * messages.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountAllowance, AccountDetails, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { WASDENGINE_ACCOUNT_MESSAGES } from '../src/client/locales/wasdengine.ts'
import { brandAccountDictionaries } from '../src/client/wasdengine-copy.ts'
import { accountPageUrl, WasdengineUsageRow } from '../src/client/wasdengine-usage-row.tsx'
import css from '../src/client/wasdengine-usage-row.module.css'

afterEach(() => { cleanup(); document.documentElement.lang = '' })

const dictionaries = { en, zh, ja, es, fr, de, ru, pt }
const branded = brandAccountDictionaries(dictionaries)
const refreshesAt = '2026-12-01T00:00:00+00:00'
const signedIn: AccountView = {
  status: 'credential-stored', attempt: null,
  links: { usageUrl: 'http://localhost:8081/usage', topUpUrl: 'http://localhost:8081/top_up' },
}

function mount(
  balance: AccountDetails['balance'] | undefined,
  { wide = true, language = 'en', view = signedIn }: { wide?: boolean; language?: keyof typeof branded; view?: AccountView } = {},
) {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : language
  const snapshot: AccountSnapshot = {
    view, details: balance === undefined ? {} : { balance }, avatar: undefined, failed: false,
  }
  const globals = {} as GlobalStandardProps
  return render(<WasdengineUsageRow {...globals} wide={wide} useAccount={selector => selector(snapshot)}
    t={makeTranslate(branded[language])} />).container
}

const allowance = (remainingPercent: number, remainingShare: number): AccountAllowance =>
  ({ remainingPercent, remainingShare, refreshesAt })
const ready = (left?: AccountAllowance): AccountDetails['balance'] =>
  ({ status: 'ready', value: [], bonusWallets: [], ...(left === undefined ? {} : { allowance: left }) })

describe('WASD Engine AI usage row at the sidebar foot', () => {
  it('shows the percent left and the refresh day beside a gauge of the share left, and links the account page', () => {
    const container = mount(ready(allowance(38, 0.383)))
    const link = screen.getByRole('link', { name: 'AI usage left: 38% · Refreshes December 1' })
    expect(link.getAttribute('href')).toBe('http://localhost:8081/account')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.getAttribute('data-collapsed')).toBe('false')
    expect(container.querySelector(`.${css.label}`)?.textContent).toBe('AI usage left')
    expect(container.querySelector(`.${css.value}`)?.textContent).toBe('38%')
    expect(container.querySelector(`.${css.refresh}`)?.textContent).toBe('Refreshes December 1')
    const visual = container.querySelector(`.${css.visual}`)
    expect([visual?.getAttribute('aria-hidden'), visual?.hasAttribute('data-empty')]).toEqual(['true', false])
    expect(visual?.querySelector('svg')?.getAttribute('width')).toBe('24')
    expect(visual?.querySelector('[data-icon="dsw-icon-sparkle-medium"]')?.getAttribute('height')).toBe('12')
    expect(container.querySelector(`.${css.arc}`)?.getAttribute('stroke-dasharray')).toBe('38.3 100')
    expect(container.textContent).not.toMatch(/[$¥]/u)
  })

  it('shows the gauge alone in the rail and keeps the words in the link\'s name', () => {
    const container = mount(ready(allowance(38, 0.383)), { wide: false })
    const link = screen.getByRole('link', { name: 'AI usage left: 38% · Refreshes December 1' })
    expect(link.getAttribute('data-collapsed')).toBe('true')
    expect(link.textContent).toBe('')
    expect(container.querySelector(`.${css.visual} svg`)?.getAttribute('width')).toBe('24')
  })

  it('says less than 1% while anything is left, and 0% with an amber gauge and no arc once nothing is', () => {
    let container = mount(ready(allowance(0, 0.005)))
    expect(container.querySelector(`.${css.value}`)?.textContent).toBe('Less than 1%')
    expect(container.querySelector(`.${css.arc}`)?.getAttribute('stroke-dasharray')).toBe('0.5 100')
    cleanup()
    container = mount(ready(allowance(0, 0)))
    expect(container.querySelector(`.${css.value}`)?.textContent).toBe('0%')
    expect(container.querySelector(`.${css.visual}`)?.getAttribute('data-empty')).toBe('')
    expect(container.querySelector(`.${css.arc}`)).toBeNull()
  })

  it('says a Free account\'s credits do not refresh, and heads the Unlimited tier\'s row Unlimited beside an infinity sign', () => {
    let container = mount(ready({ remainingPercent: 80, remainingShare: 0.8, plan: 'free' }))
    expect(screen.getByRole('link', { name: 'AI usage left: 80% · Free credits don\'t refresh' })).toBeTruthy()
    expect(container.textContent).not.toContain('Refreshes')
    cleanup()
    container = mount(ready({ remainingPercent: 100, remainingShare: 1, refreshesAt, unlimited: true }))
    expect(screen.getByRole('link', { name: 'AI usage left: Unlimited · No monthly limit on AI usage' })).toBeTruthy()
    expect(container.querySelector(`.${css.label}`)?.textContent).toBe('Unlimited')
    expect(container.querySelector(`.${css.value}`)).toBeNull()
    expect(container.querySelector(`.${css.refresh}`)?.textContent).toBe('No monthly limit on AI usage')
    expect(container.querySelector(`.${css.visual}`)?.hasAttribute('data-unlimited')).toBe(true)
    expect(container.querySelector(`.${css.infinity}`)).not.toBeNull()
    expect(container.querySelector(`.${css.track}`)).toBeNull()
    expect(container.querySelector('[data-icon]')).toBeNull()
  })

  it('formats the percent and the day in the page language', () => {
    mount(ready(allowance(38, 0.383)), { language: 'de' })
    expect(screen.getByRole('link', { name: /^Verbleibende KI-Nutzung: 38\s% · Wird am 1\. Dezember erneuert$/u })).toBeTruthy()
    cleanup()
    mount(ready(allowance(0, 0.005)), { language: 'zh' })
    expect(screen.getByRole('link', { name: '剩余 AI 用量：不到 1% · 将于12月1日刷新' })).toBeTruthy()
  })

  it('renders nothing while signed out, while the balance loads, after a failed read, or without an allowance', () => {
    const signedOut: AccountView = { ...signedIn, status: 'signed-out' }
    for (const [balance, view] of [
      [ready(allowance(38, 0.383)), signedOut], [undefined, signedIn], [{ status: 'failed' }, signedIn], [ready(), signedIn],
    ] as const) {
      expect(mount(balance, { view }).childElementCount).toBe(0)
      cleanup()
    }
  })

  it('finds the account page on the usage link\'s origin', () => {
    expect(accountPageUrl('https://app.wasdengine.com/usage')).toBe('https://app.wasdengine.com/account')
    expect(accountPageUrl('http://127.0.0.1:8000/usage?x=1')).toBe('http://127.0.0.1:8000/account')
  })

  it.each(Object.keys(dictionaries))('has the row\'s messages in %s', (id) => {
    const messages = branded[id as keyof typeof branded]
    expect(messages.usageRowSummary).toContain('{percent}')
    expect(messages.usageRowSummary).toContain('{refresh}')
    expect(messages.usageRowOpen).toBeTruthy()
    expect(Object.keys(WASDENGINE_ACCOUNT_MESSAGES[id]!)).toEqual(Object.keys(WASDENGINE_ACCOUNT_MESSAGES.en))
  })
})
