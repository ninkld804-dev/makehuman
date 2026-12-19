// @vitest-environment jsdom
/**
 * WASD Engine's AI usage row registration and its balance reads (fork-owned drift spec; `wasdengine/FORK.md` lists the
 * fork changes): the account settings plugin puts the row last among the sidebar foot's rows, after the Pro offer and
 * right above the account launcher, and reads the balance two seconds after the last agent stops running and when the
 * window regains focus at most once a minute; disposing either ends it. In the shipped Web client the row appears last
 * in the foot once a signed-in account's balance reports the allowance, and shows the usage that the read after an
 * agent's run reports.
 */
import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountDetails, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from '../src/client/AccountSection.tsx'
import {
  AFTER_RUN_READ_MS, FOCUS_READ_INTERVAL_MS, USAGE_ROW_ID, USAGE_ROW_ORDER, wasdengineSidebarUsage, wasdengineUsageReads,
} from '../src/client/wasdengine-sidebar-usage.ts'
import { WasdengineUsageRow } from '../src/client/wasdengine-usage-row.tsx'

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

interface Registration {
  readonly options: {
    readonly name: string
    readonly id?: string
    readonly order?: number
    readonly locale?: string
    readonly inject?: () => unknown
  }
  readonly component: unknown
  disposed: boolean
}

/** Run the registration and the reads against a Client context that records the row and the run status listener. */
function follow() {
  const registrations: Registration[] = []
  let status: ((sessionId: string, running: boolean) => void) | undefined
  const ctx = {
    slots: {
      inject: (_name: string, install: () => () => void) => install(),
      register: (options: Registration['options'], component: unknown) => {
        const registration: Registration = { options, component, disposed: false }
        registrations.push(registration)
        return () => { registration.disposed = true }
      },
    },
    remote: {
      $on: (event: string, listener: (sessionId: string, running: boolean) => void) => {
        expect(event).toBe('api-session/status')
        status = listener
        return () => { status = undefined }
      },
    },
  }
  const account: HostObservable<AccountSnapshot> = {
    getSnapshot: () => ({ view: undefined, details: undefined, avatar: undefined, failed: false }),
    subscribe: () => () => {},
  }
  const refresh = vi.fn(() => Promise.resolve())
  const withdraw = wasdengineSidebarUsage(ctx as never, account)
  const reads = [...wasdengineUsageReads(ctx as never, refresh)]
  return {
    registrations, account, refresh,
    stopped: (running = false) => { status?.('session-1', running) },
    withdraw,
    stopReading: () => { for (const dispose of reads.reverse()) dispose() },
  }
}

describe('WASD Engine AI usage row and balance reads', () => {
  it('registers the row after the sidebar foot\'s rows with the account stream, and withdraws it', () => {
    const row = follow()
    expect(row.registrations).toHaveLength(1)
    const [registration] = row.registrations
    expect(registration!.options).toMatchObject({
      name: 'sidebar.footer.action', id: USAGE_ROW_ID, order: USAGE_ROW_ORDER, locale: 'settings.account',
    })
    expect([USAGE_ROW_ID, USAGE_ROW_ORDER]).toEqual(['wasdengine-usage', 20])
    expect(registration!.component).toBe(WasdengineUsageRow)
    expect(registration!.options.inject?.()).toEqual({ hooks: { account: row.account } })
    row.withdraw()
    expect(registration!.disposed).toBe(true)
    row.stopReading()
  })

  it('reads the balance two seconds after the last agent stops running', () => {
    vi.useFakeTimers()
    const row = follow()
    row.stopped(true)
    vi.advanceTimersByTime(AFTER_RUN_READ_MS * 2)
    expect(row.refresh).not.toHaveBeenCalled()
    row.stopped()
    vi.advanceTimersByTime(AFTER_RUN_READ_MS - 1)
    row.stopped()
    vi.advanceTimersByTime(AFTER_RUN_READ_MS - 1)
    expect(row.refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(row.refresh).toHaveBeenCalledOnce()
    expect(AFTER_RUN_READ_MS).toBe(2_000)
    row.withdraw()
    row.stopReading()
  })

  it('reads the balance when the window regains focus, at most once a minute after the last read', () => {
    vi.useFakeTimers()
    const row = follow()
    window.dispatchEvent(new Event('focus'))
    expect(row.refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(FOCUS_READ_INTERVAL_MS)
    window.dispatchEvent(new Event('focus'))
    expect(row.refresh).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(FOCUS_READ_INTERVAL_MS - 1)
    window.dispatchEvent(new Event('focus'))
    expect(row.refresh).toHaveBeenCalledOnce()
    // A read after a run counts as the last read.
    row.stopped()
    vi.advanceTimersByTime(AFTER_RUN_READ_MS)
    expect(row.refresh).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(FOCUS_READ_INTERVAL_MS - AFTER_RUN_READ_MS)
    window.dispatchEvent(new Event('focus'))
    expect(row.refresh).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(AFTER_RUN_READ_MS)
    window.dispatchEvent(new Event('focus'))
    expect(row.refresh).toHaveBeenCalledTimes(3)
    expect(FOCUS_READ_INTERVAL_MS).toBe(60_000)
    row.withdraw()
    row.stopReading()
  })

  it('reads nothing once disposed, not even a read a stopped run had scheduled', () => {
    vi.useFakeTimers()
    const row = follow()
    row.stopped()
    row.stopReading()
    vi.advanceTimersByTime(FOCUS_READ_INTERVAL_MS)
    window.dispatchEvent(new Event('focus'))
    row.stopped()
    vi.advanceTimersByTime(AFTER_RUN_READ_MS)
    expect(row.refresh).not.toHaveBeenCalled()
    row.withdraw()
  })
})

const assembled = createClientTest({ roster: webApp }, { mount: true })
const stored: AccountView = {
  status: 'credential-stored', attempt: null,
  links: { usageUrl: 'https://wasdengine.example/usage', topUpUrl: 'https://wasdengine.example/top_up' },
}
/** @param remainingPercent - the whole percent left. @returns a ready balance with the allowance. */
function balance(remainingPercent: number): AccountDetails['balance'] {
  return {
    status: 'ready', value: [], bonusWallets: [],
    allowance: { remainingPercent, remainingShare: remainingPercent / 100, refreshesAt: '2026-12-01T00:00:00Z' },
  }
}

assembled('shows the usage last in the sidebar foot, right above the account launcher, and the usage read after a run', async ({ start }) => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const c = await start()
  c.mock.remote.account.getBalance.mockResolvedValue(ok(balance(38)))
  c.mock.streams.push('account/watch', { type: 'snapshot', state: stored })
  const row = await screen.findByRole('link', { name: 'AI usage left: 38% · Refreshes December 1' })
  expect(row.getAttribute('href')).toBe('https://wasdengine.example/account')
  const account = screen.getByRole('button', { name: 'Account menu' })
  expect(row.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const entry = row.closest('[data-slot-item]')
  expect(entry?.parentElement?.getAttribute('data-slot')).toBe('sidebar.footer.action')
  expect(entry?.nextElementSibling).toBeNull()
  // Without a Pro offer the row is the only one of the foot's entries that renders.
  expect([...entry?.parentElement?.children ?? []].filter(item => item.childElementCount > 0)).toEqual([entry])

  const reads = c.mock.remote.account.getBalance.mock.calls.length
  c.mock.remote.account.getBalance.mockResolvedValue(ok(balance(30)))
  c.mock.streams.push('$events', { type: 'emit', event: 'api-session/status', args: ['session-1', false] })
  await c.mock.streams.drained('$events')
  expect(c.mock.remote.account.getBalance).toHaveBeenCalledTimes(reads)
  expect(await screen.findByRole('link', { name: 'AI usage left: 30% · Refreshes December 1' }, { timeout: AFTER_RUN_READ_MS * 3 }))
    .toBeTruthy()
  expect(c.mock.remote.account.getBalance).toHaveBeenCalledTimes(reads + 1)
}, 60_000)
