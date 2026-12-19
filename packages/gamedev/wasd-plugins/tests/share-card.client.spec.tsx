// @vitest-environment jsdom
/**
 * The share card's body below an answer: the agent's title and brief, then Not now, Private link, and Share on Explore.
 * A share choice asks the Session's agent to release the game, records the choice, and says what the user asked for; a
 * prompt that could not be sent keeps the choices with the reason. Not now reports a lost or refused reply, and a
 * recorded choice or Not now replaces the choices with its status line.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ActionCardFields, ActionCardId, ActionCardResult } from '@deepseek-ai/dsh-action-cards/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SHARE_CARD_ACTION, ShareCardBody, type ShareCardProps } from '../src/client/ShareCard.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import type { WasdVisibility } from '../src/types.ts'

afterEach(cleanup)

const SESSION = brandString<SessionId>('session-1')
const cardId = brandString<ActionCardId>('answer-1')
const proposal = { cardId, turn: 1, action: SHARE_CARD_ACTION, title: 'Share Neon Drift', brief: 'Get a link anyone can play.', details: {} }
type Act = (verb: string, payload?: ActionCardFields) => Promise<ActionCardResult | undefined>
type Share = (sessionId: SessionId, visibility: WasdVisibility) => Promise<string | undefined>

function props(options: {
  readonly decision?: { readonly phase: string; readonly data?: ActionCardFields }
  readonly act?: Act
  readonly share?: Share
} = {}) {
  const { decision } = options
  return {
    proposal,
    decision: decision === undefined ? undefined : { cardId, action: SHARE_CARD_ACTION, ...decision },
    sessionId: SESSION,
    summary: <strong>{proposal.title}</strong>,
    fallback: <p>frame fallback</p>,
    Folded: () => null,
    act: vi.fn<Act>(options.act ?? (verb => Promise.resolve({ status: 'settled', decision: { cardId, action: SHARE_CARD_ACTION, phase: verb } }))),
    share: vi.fn<Share>(options.share ?? (() => Promise.resolve(undefined))),
    t: makeTranslate(en),
  } satisfies ShareCardProps
}

const choices = () => screen.queryAllByRole('button').map(button => button.textContent)

it('offers Not now, Private link, and Share on Explore below the summary, and asks the agent to share on Explore', async () => {
  const value = props()
  render(<ShareCardBody {...value} />)
  expect(screen.getByText('Share Neon Drift')).toBeTruthy()
  expect(choices()).toEqual([en['card.dismiss'], en['share.private'], en['share.explore']])
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['share.explore'] })) })
  expect(value.share).toHaveBeenCalledWith(SESSION, 'public')
  expect(value.act).toHaveBeenCalledWith('share', { visibility: 'public' })
  expect(screen.getByRole('status').textContent).toBe(en['card.sharedPublic'])
  expect(choices()).toEqual([])
})

it('asks the agent to share with a private link and keeps saying so when the record is lost', async () => {
  const value = props({ act: () => Promise.reject(new Error('connection lost')) })
  render(<ShareCardBody {...value} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['share.private'] })) })
  expect(value.share).toHaveBeenCalledWith(SESSION, 'private')
  expect(screen.getByRole('status').textContent).toBe(en['card.sharedPrivate'])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(choices()).toEqual([])
})

it('keeps the choices with the reason when the prompt could not be sent, and records nothing', async () => {
  const value = props({ share: () => Promise.resolve('The Session is not open.') })
  render(<ShareCardBody {...value} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['share.explore'] })) })
  expect(screen.getByRole('alert').textContent).toBe('Could not start sharing. The Session is not open.')
  expect(value.act).not.toHaveBeenCalled()
  expect(choices()).toEqual([en['card.dismiss'], en['share.private'], en['share.explore']])
})

it('disables the choices while one is under way', async () => {
  let sent: (failure: string | undefined) => void = () => {}
  const value = props({ share: () => new Promise((resolve) => { sent = resolve }) })
  render(<ShareCardBody {...value} />)
  fireEvent.click(screen.getByRole('button', { name: en['share.explore'] }))
  for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { sent(undefined) })
  expect(screen.getByRole('status').textContent).toBe(en['card.sharedPublic'])
})

it.each([
  { name: 'a lost reply', result: () => Promise.resolve(undefined), key: 'card.transport' },
  { name: 'a failed connection', result: () => Promise.reject(new Error('connection lost')), key: 'card.transport' },
  { name: 'a refusal', result: () => Promise.resolve({ status: 'refused', reason: 'not-live-root' } as const), key: 'card.unavailable' },
] as const)('reports $name of Not now and keeps the choices', async ({ result, key }) => {
  const value = props({ act: result })
  render(<ShareCardBody {...value} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['card.dismiss'] })) })
  expect(value.act).toHaveBeenCalledWith('dismiss')
  expect(screen.getByRole('alert').textContent).toBe(en[key])
  expect(choices()).toEqual([en['card.dismiss'], en['share.private'], en['share.explore']])
})

it('shows a recorded choice or Not now instead of the choices, and nothing for a choice it cannot read', () => {
  const view = render(<ShareCardBody {...props({ decision: { phase: 'shared', data: { visibility: 'private' } } })} />)
  expect(screen.getByRole('status').textContent).toBe(en['card.sharedPrivate'])
  expect(choices()).toEqual([])
  view.rerender(<ShareCardBody {...props({ decision: { phase: 'dismissed' } })} />)
  expect(screen.getByRole('status').textContent).toBe(en['card.dismissed'])
  view.rerender(<ShareCardBody {...props({ decision: { phase: 'shared', data: { visibility: 'everyone' } } })} />)
  expect(screen.queryByRole('status')).toBeNull()
  expect(choices()).toEqual([])
})

it('points Not now to the Export / Share button by its own name in every language', () => {
  for (const dictionary of [en, zh, ja, es, fr, de, ru, pt]) expect(dictionary['card.dismissed']).toContain(dictionary['share.button'])
})
