// @vitest-environment jsdom
/**
 * WASD Engine's Turn-failure seats (fork-owned; `wasdengine/FORK.md` lists the fork changes): the turn-error renderer
 * offers a terminal failure to `conversation.chat.turn-failure.row`, and the turn-process renderer offers a failed
 * Turn's failure to `conversation.chat.turn-failure.status`. An elected entry renders in place of Chat's failure row or
 * Failed status; without one, Chat's own render.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { ConversationLocation, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent, SessionSeq, TurnEndReason } from '@deepseek-ai/dsh-session/types'
import type { ChatNode, TurnProcessChatData } from '../src/client/contract/chat-nodes.ts'
import type { ChatNodeViewProps, TurnFailureOwnerProps, TurnProcessOwnerProps } from '../src/client/contract/slots.ts'
import type { TurnErrorNode } from '../src/client/contract/snapshot.ts'
import { TurnErrorNodeView } from '../src/client/chat/MessageItem.tsx'
import { TurnProcessNodeView } from '../src/client/chat/TurnProcessNodeView.tsx'
import { en } from '../src/client/locale.ts'

afterEach(cleanup)

const t: ChatNodeViewProps['t'] = makeTranslate(en, commonEn)

/** One chain call a renderer made: the seat, the owner props it offered, and the fallback it supplied. */
interface ChainCall {
  readonly key: string
  readonly owner: TurnFailureOwnerProps
  readonly fallback: ReactNode
}

type FailureSeats = PropsRenderSlots<'conversation.chat.turn-failure.row' | 'conversation.chat.turn-failure.status'>['renderSlotChain']

/**
 * A stand-in for the slot runtime's chain dispatch.
 * @param claims - whether an entry elects the offered failure.
 * @returns the dispatch, which renders the elected entry or else the fallback, and the calls it received.
 */
function failureSeats(claims: (owner: TurnFailureOwnerProps) => boolean) {
  const calls: ChainCall[] = []
  const renderSlotChain: FailureSeats = (key, owner, opts) => {
    const failure = owner as TurnFailureOwnerProps
    calls.push({ key, owner: failure, fallback: opts?.fallback })
    return claims(failure) ? <p data-failure-entry={key}>{`claimed ${failure.code ?? ''}`}</p> : opts?.fallback ?? null
  }
  return { calls, renderSlotChain }
}

const QUOTA_CLAIM = (owner: TurnFailureOwnerProps): boolean => owner.code === 'ACCOUNT_QUOTA'

const NO_DATA: TurnLocation['data'] = {
  get: () => undefined,
  source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }),
}

/**
 * @param reason - how the Turn ended.
 * @returns Turn 3, closed with that reason after six seconds.
 */
function closedTurn(reason: TurnEndReason): TurnLocation {
  const start = { type: 'turn/start', seq: 1 as SessionSeq, time: 1_000, data: { turn: 3 } } as SessionEvent<'turn/start'>
  const end = { type: 'turn/end', seq: 5 as SessionSeq, time: 7_000, data: { turn: 3, reason } } as SessionEvent<'turn/end'>
  return { turn: 3, start, end, status: 'closed', steps: [], data: NO_DATA }
}

function errorProps(data: TurnErrorNode, renderSlotChain: FailureSeats) {
  const location: ConversationLocation = { kind: 'session' }
  const node = {
    key: `fixture:turn-error:${String(data.turn)}`, id: String(data.turn), kind: 'turn-error', target: 'chat',
    anchorSeq: data.seq, location, visibility: 'visible', data,
  } as ChatNode<'turn-error'>
  const props: Partial<ChatNodeViewProps<'turn-error'>> & Pick<ChatNodeViewProps<'turn-error'>, 'node' | 't'> = { node, t }
  return { ...props as ChatNodeViewProps<'turn-error'>, renderSlotChain }
}

const PROCESS: TurnProcessChatData = {
  turn: 3, controlAnchorSeq: 1, processStartSeq: 2, answerAnchorSeq: null, answerStep: null,
  inlineReasoning: false, messageCount: 0, toolCallCount: 0, subagentCount: 0,
}

const OPEN_PROCESS: TurnProcessOwnerProps = {
  hasContent: false, spec: PROCESS, foldable: false, open: true, setOpen: () => {},
}

function processProps(reason: TurnEndReason, renderSlotChain: FailureSeats) {
  const node = {
    key: 'fixture:turn-process:3', id: '3', kind: 'turn-process', target: 'chat', anchorSeq: 1,
    location: { kind: 'turn', turn: closedTurn(reason) }, visibility: 'visible', data: PROCESS,
  } as ChatNode<'turn-process'>
  const props: Partial<ChatNodeViewProps<'turn-process'>> & Pick<ChatNodeViewProps<'turn-process'>, 'node' | 't'> = {
    node, t, turnProcess: OPEN_PROCESS,
  }
  return { ...props as ChatNodeViewProps<'turn-process'>, renderSlotChain }
}

const QUOTA_FAILURE: TurnErrorNode = {
  kind: 'turn-error', seq: 5, time: 7_000, turn: 3, step: 0, code: 'ACCOUNT_QUOTA', message: 'Usage limit reached',
}

describe('WASD Engine Turn-failure seats', () => {
  it('offers a terminal failure to the row seat and renders the entry it elects in place of the failure row', () => {
    const seats = failureSeats(QUOTA_CLAIM)
    const view = render(<TurnErrorNodeView {...errorProps(QUOTA_FAILURE, seats.renderSlotChain)} />)
    expect(seats.calls.map(call => [call.key, call.owner])).toEqual([[
      'conversation.chat.turn-failure.row', { turn: 3, code: 'ACCOUNT_QUOTA', message: 'Usage limit reached' },
    ]])
    expect(view.container.querySelector('[data-failure-entry="conversation.chat.turn-failure.row"]')?.textContent)
      .toBe('claimed ACCOUNT_QUOTA')
    expect(screen.queryByText('This turn failed')).toBeNull()
    expect(screen.queryByText('ACCOUNT_QUOTA')).toBeNull()
  })

  it("renders Chat's failure row when no entry elects the failure", () => {
    const seats = failureSeats(QUOTA_CLAIM)
    const own: TurnErrorNode = { ...QUOTA_FAILURE, code: 'QUOTA', message: 'balance' }
    render(<TurnErrorNodeView {...errorProps(own, seats.renderSlotChain)} />)
    expect(seats.calls[0]?.owner).toEqual({ turn: 3, code: 'QUOTA', message: 'balance' })
    expect(screen.getByRole('status').textContent).toContain('This turn failed')
    expect(screen.getByText('QUOTA')).toBeTruthy()
  })

  it('leaves the code out of the owner props of a failure that has none', () => {
    const seats = failureSeats(() => false)
    const { code: _code, ...uncoded } = QUOTA_FAILURE
    render(<TurnErrorNodeView {...errorProps(uncoded, seats.renderSlotChain)} />)
    expect(seats.calls[0]?.owner).toEqual({ turn: 3, message: 'Usage limit reached' })
  })

  it("offers a failed Turn's failure to the status seat and renders the entry it elects in place of the Failed status", () => {
    const seats = failureSeats(QUOTA_CLAIM)
    const reason: TurnEndReason = { kind: 'error', error: { code: 'ACCOUNT_QUOTA', message: 'Usage limit reached' } }
    const view = render(<TurnProcessNodeView {...processProps(reason, seats.renderSlotChain)} />)
    expect(seats.calls.map(call => [call.key, call.owner])).toEqual([[
      'conversation.chat.turn-failure.status', { turn: 3, code: 'ACCOUNT_QUOTA', message: 'Usage limit reached' },
    ]])
    expect(view.container.querySelector('[data-failure-entry="conversation.chat.turn-failure.status"]')).not.toBeNull()
    expect(screen.queryByText('Failed')).toBeNull()
    expect(view.container.querySelector('[data-turn-process]')).toBeNull()
  })

  it('renders the Failed status when no entry elects the failure', () => {
    const seats = failureSeats(QUOTA_CLAIM)
    const reason: TurnEndReason = { kind: 'error', error: { code: 'SERVER', message: 'unavailable' } }
    const view = render(<TurnProcessNodeView {...processProps(reason, seats.renderSlotChain)} />)
    expect(seats.calls).toHaveLength(1)
    expect(view.container.querySelector('[data-turn-process="3"]')?.textContent).toBe('Failed')
  })

  it('offers no other Turn ending to the status seat', () => {
    const seats = failureSeats(() => true)
    const view = render(<TurnProcessNodeView {...processProps({ kind: 'completed' }, seats.renderSlotChain)} />)
    expect(seats.calls).toEqual([])
    expect(view.container.querySelector('[data-turn-process="3"]')).not.toBeNull()
  })
})
