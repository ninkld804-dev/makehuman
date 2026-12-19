// @vitest-environment jsdom
/**
 * ACE Music's credit below a Turn's answer: the hidden node of each piece that ACE Music composed for an
 * `elevenlabs_music` call, projected with the Chat's own Definitions from a Session's events, and the Turn's line that
 * reads a Turn's pieces, which stands in the Turn's tail, outside the fold of a finished Turn's tool rows.
 */
import { Context } from '@deepseek-ai/cordis'
import type { SessionLiveEventEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ChatConversationViewNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { assistantDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/assistant.ts'
import { chatViewDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { messageDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/message.ts'
import { toolDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/tool.ts'
import { processEvidenceDefinition, turnProcessDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/turn-process.ts'
import { turnTailDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/turn-tail.ts'
import { isAtOrOutside } from '@deepseek-ai/dsh-client-ui-chat/src/client/contract/group-tree.ts'
import {
  ConversationEventRegistry, ConversationNodeAssembler, type ConversationNodeDefinitionInput, type TurnLocation,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MarkdownDelegateProvider } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { keyedObservableHook } from '@deepseek-ai/dsh-client-ui-renderer/src/client/bindings.tsx'
import { createAssistantMessage, createToolResultMessage, createUserMessage, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ACE_MUSIC_PIECE, aceMusicDefinition, type AceMusicPiece } from '../src/client/ace-music-definition.ts'
import { AceMusicTail, type AceMusicTailProps } from '../src/client/AceMusicCredit.tsx'
import * as locales from '../src/client/locales.ts'

afterEach(cleanup)

const ACE = { model: 'ace-music-v1-flash' }
const ELEVENLABS = { model: 'music_v2_5' }

/** The Chat's Definitions that a finished Turn of tool calls needs, and the pieces'. */
const DEFINITIONS: readonly ConversationNodeDefinitionInput[] = [
  messageDefinition, assistantDefinition, turnProcessDefinition, processEvidenceDefinition, toolDefinition,
  turnTailDefinition, aceMusicDefinition,
]

/** One tool call of a Turn and how it settled. */
interface Call {
  readonly id: string
  readonly name?: string
  readonly isError?: boolean
  readonly meta?: { readonly model: string }
  /** No result: the Turn ended while the call ran. */
  readonly unsettled?: true
}

/** Settled calls of a `run_code` program, by the call that ran it. */
interface ProgramCall {
  readonly root: string
  readonly id: string
  readonly name?: string
  readonly isError?: boolean
  readonly meta?: { readonly model: string }
}

/**
 * The Session events of one Turn: the user's prompt, a Step that calls the tools, the results, and the answer.
 * @param turn - the Turn's number.
 * @param first - the first event's seq.
 * @param calls - the calls of the first Step.
 * @param programs - settled calls of `run_code` programs among `calls`.
 * @param reason - why the Turn ended.
 * @returns the Turn's events in seq order.
 */
function turnEvents(
  turn: number, first: number, calls: readonly Call[], programs: readonly ProgramCall[] = [],
  reason: Extract<SessionEvent, { type: 'turn/end' }>['data']['reason'] = { kind: 'completed' },
): SessionEvent[] {
  let seq = first
  const time = (): { seq: SessionSeq; time: number } => {
    const at = seq++
    return { seq: SessionSeq(at), time: at * 1_000 }
  }
  const callId = (id: string) => brandString<ToolCallId>(id)
  const events: SessionEvent[] = [
    { type: 'turn/start', ...time(), data: { turn } },
    { type: 'user/message', ...time(), surfaceOp: 'append', data: createUserMessage({ content: [{ type: 'text', text: 'Compose the music.' }], source: { kind: 'user' } }) },
    { type: 'step/start', ...time(), data: { turn, step: 1 } },
    { type: 'assistant/message', ...time(), surfaceOp: 'append', data: { turn, step: 1, stream: [], message: createAssistantMessage({
      source: { provider: 'test', model: 'test' },
      content: calls.map(call => ({ type: 'tool-call', id: callId(call.id), name: call.name ?? 'elevenlabs_music', arguments: '{"prompt":"calm lofi"}' })),
    }) } },
    ...calls.map((call): SessionEvent => ({ type: 'tool/call', ...time(), data: {
      turn, step: 1, callId: callId(call.id), name: call.name ?? 'elevenlabs_music', arguments: '{"prompt":"calm lofi"}',
    } })),
    ...programs.map((call): SessionEvent => ({ type: 'tool/ptc-dispatch', ...time(), data: {
      rootCallId: callId(call.root), parentCallId: callId(call.root), subCallId: callId(call.id), name: call.name ?? 'elevenlabs_music',
      arguments: { prompt: 'calm lofi' }, isError: call.isError ?? false, content: [], ...(call.meta === undefined ? {} : { meta: call.meta }),
    } })),
    ...calls.filter(call => call.unsettled !== true).map((call): SessionEvent => ({ type: 'tool/result', ...time(), surfaceOp: 'append', data: {
      turn, step: 1,
      message: createToolResultMessage({ callId: callId(call.id), content: [{ type: 'text', text: `Saved ${call.id}` }], isError: call.isError ?? false }),
      ...(call.meta === undefined ? {} : { meta: call.meta }),
    } })),
    { type: 'step/end', ...time(), data: { turn, step: 1 } },
  ]
  if (reason.kind === 'completed') {
    events.push(
      { type: 'step/start', ...time(), data: { turn, step: 2 } },
      { type: 'assistant/message', ...time(), surfaceOp: 'append', data: { turn, step: 2, stream: [], message: createAssistantMessage({
        source: { provider: 'test', model: 'test' }, content: [{ type: 'text', text: 'The music is saved in audio/music.' }],
      }) } },
      { type: 'step/end', ...time(), data: { turn, step: 2 } },
    )
  }
  events.push({ type: 'turn/end', ...time(), data: { turn, reason } })
  return events
}

/** Turn 1 holds two pieces by ACE Music among other music; turns 2 to 4 hold none. */
const SESSION: readonly SessionEvent[] = [
  ...turnEvents(1, 1, [
    { id: 'ace', meta: ACE },
    { id: 'eleven', meta: ELEVENLABS },
    { id: 'failed', isError: true, meta: ACE },
    { id: 'no-meta' },
    { id: 'other-tool', name: 'audio_review', meta: ACE },
    { id: 'program', name: 'run_code' },
  ], [
    { root: 'program', id: 'program:ptc:1', meta: ACE },
    { root: 'program', id: 'program:ptc:2', meta: ELEVENLABS },
    { root: 'program', id: 'program:ptc:3', isError: true, meta: ACE },
    { root: 'program', id: 'program:ptc:4', name: 'audio_review', meta: ACE },
  ]),
  ...turnEvents(2, 101, [{ id: 'eleven-only', meta: ELEVENLABS }]),
  // The user stopped the Turn: the aborted call's result is an error without metadata.
  ...turnEvents(3, 201, [{ id: 'stopped', isError: true }], [], { kind: 'aborted', reason: { kind: 'user' } }),
  ...turnEvents(4, 301, [{ id: 'cut-off', unsettled: true }], [], { kind: 'aborted', reason: { kind: 'user' } }),
]

function entries(events: readonly SessionEvent[]): SessionLiveEventEntry[] {
  return events.map(event => ({ type: 'event', event }))
}

function project(events: readonly SessionEvent[], hasMore = false) {
  // The registry resolves the pieces' table of handlers by event type, as the Chat's registry does.
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const registry = new ConversationEventRegistry(ctx)
  for (const definition of DEFINITIONS) registry.register(definition)
  const assembler = new ConversationNodeAssembler(registry, { entries: () => [chatViewDefinition] })
  assembler.replaceWindow(entries(events), hasMore)
  assembler.activateTarget('chat')
  const read = (): ChatSnapshot => {
    assembler.flush()
    return assembler.snapshot('chat') as ChatSnapshot
  }
  return { assembler, read }
}

function turnOf(node: Pick<ChatConversationViewNode, 'location'> | undefined): number | undefined {
  const location = node?.location
  return location?.kind === 'turn' || location?.kind === 'step' ? location.turn.turn : undefined
}

function pieces(snapshot: ChatSnapshot, turn: number): readonly string[] {
  return snapshot.nodes.turnDataSource(turn, ACE_MUSIC_PIECE).getSnapshot().map(piece => piece.callId)
}

const t = makeTranslate(locales.en)

/**
 * The Turn's line as the Chat's tail renders it.
 * @param turn - the Turn.
 * @param usePieces - the Turn's pieces.
 * @param translate - the dictionary's lookup.
 * @returns the props.
 */
function tailProps(turn: TurnLocation, usePieces: AceMusicTailProps['usePieces'], translate = t): AceMusicTailProps {
  return { turn, seq: 0, openFile: vi.fn(), usePieces, t: translate } as AceMusicTailProps
}

function snapshotPieces(snapshot: ChatSnapshot): AceMusicTailProps['usePieces'] {
  return keyedObservableHook(turn => snapshot.nodes.turnDataSource(Number(turn), ACE_MUSIC_PIECE)) as AceMusicTailProps['usePieces']
}

describe('the pieces that ACE Music composed', () => {
  it('match each call of the music tool, and a successful result or program call whose metadata names ACE Music', () => {
    const at = { seq: SessionSeq(1), time: 1 }
    const call = (name: string): SessionEvent => ({ type: 'tool/call', ...at, data: { turn: 1, step: 1, callId: brandString<ToolCallId>('c'), name, arguments: '{}' } })
    const result = (isError: boolean, meta?: JsonValue): SessionEvent => ({ type: 'tool/result', ...at, surfaceOp: 'append', data: {
      turn: 1, step: 1, message: createToolResultMessage({ callId: brandString<ToolCallId>('c'), content: [], isError }),
      ...(meta === undefined ? {} : { meta }),
    } })
    const program = (name: string, isError: boolean, meta?: JsonValue): SessionEvent => ({ type: 'tool/ptc-dispatch', ...at, data: {
      rootCallId: brandString<ToolCallId>('r'), parentCallId: brandString<ToolCallId>('r'), subCallId: brandString<ToolCallId>('r:ptc:1'),
      name, arguments: {}, isError, content: [], ...(meta === undefined ? {} : { meta }),
    } })
    const match = (event: SessionEvent) => {
      const handler = typeof aceMusicDefinition.match === 'function' ? aceMusicDefinition.match : aceMusicDefinition.match[event.type]
      return handler === undefined ? null : handler(event)
    }
    expect(match(call('elevenlabs_music'))).toEqual({ id: 'c', role: 'start' })
    expect(match(call('elevenlabs_sound_effect'))).toBeNull()
    expect(match(result(false, ACE))).toEqual({ id: 'c', role: 'update' })
    for (const meta of [ELEVENLABS, undefined, 'ace-music-v1-flash', null, [ACE], { models: ACE.model }]) {
      expect(match(result(false, meta)), JSON.stringify(meta)).toBeNull()
    }
    expect(match(result(true, ACE))).toBeNull()
    expect(match(program('elevenlabs_music', false, ACE))).toEqual({ id: 'r:ptc:1', role: 'start' })
    expect(match(program('elevenlabs_music', false, ELEVENLABS))).toBeNull()
    expect(match(program('elevenlabs_music', true, ACE))).toBeNull()
    expect(match(program('audio_review', false, ACE))).toBeNull()
    // A call stopped once its piece was saved keeps ACE Music's credit line after its error, without metadata.
    const credited = [{ type: 'text' as const, text: 'Error: tool call aborted\nSaved 30.0 s of music.\nCredit: ACE Music, https://acemusic.ai' }]
    const stopped: SessionEvent = { type: 'tool/result', ...at, surfaceOp: 'append', data: {
      turn: 1, step: 1, message: createToolResultMessage({ callId: brandString<ToolCallId>('c'), content: credited, isError: true }),
    } }
    expect(match(stopped)).toEqual({ id: 'c', role: 'update' })
    const stoppedProgram: SessionEvent = { type: 'tool/ptc-dispatch', ...at, data: {
      rootCallId: brandString<ToolCallId>('r'), parentCallId: brandString<ToolCallId>('r'), subCallId: brandString<ToolCallId>('r:ptc:1'),
      name: 'elevenlabs_music', arguments: {}, isError: true, content: credited,
    } }
    expect(match(stoppedProgram)).toEqual({ id: 'r:ptc:1', role: 'start' })
    // The table routes no other event type to the handler, which matches none.
    const turnStart: SessionEvent = { type: 'turn/start', ...at, data: { turn: 1 } }
    expect(match(turnStart)).toBeNull()
    const table = aceMusicDefinition.match
    expect(typeof table === 'function' ? undefined : table['tool/call']?.(turnStart)).toBeNull()
  })

  it('are hidden nodes of their Turn in call order, one for each call whose result names ACE Music', () => {
    const snapshot = project(SESSION).read()
    expect(pieces(snapshot, 1)).toEqual(['ace', 'program:ptc:1'])
    expect([2, 3, 4].map(turn => pieces(snapshot, turn))).toEqual([[], [], []])
    const kinds = snapshot.order.map(key => snapshot.nodes.get(key)?.kind)
    expect(kinds).not.toContain(ACE_MUSIC_PIECE)
    expect(kinds).toContain('tool-call')
    expect(snapshot.nodes.values().filter(node => node.kind === ACE_MUSIC_PIECE).map(node => node.visibility)).toEqual(['hidden', 'hidden'])
  })

  it('wait for their call: a result whose call is not loaded yet makes no piece until older history arrives', () => {
    const resultSeq = SESSION.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'ace')?.seq
    const cut = SESSION.findIndex(event => event.seq === resultSeq)
    const { assembler, read } = project(SESSION.slice(cut), true)
    expect(pieces(read(), 1)).toEqual([])
    assembler.prepend(entries(SESSION.slice(0, cut)), false)
    expect(pieces(read(), 1)).toEqual(['ace', 'program:ptc:1'])
  })
})

describe('the Turn\'s line', () => {
  it('credits ACE Music below a finished Turn that the Chat folds, and stays away from Turns without such a piece', () => {
    const snapshot = project(SESSION).read()
    const visible = snapshot.order.map(key => snapshot.nodes.get(key))
    const tail = (turn: number) => visible.find(node => node?.kind === 'turn-tail' && turnOf(node) === turn)
    const rows = visible.filter(node => node?.kind === 'tool-call' && turnOf(node) === 1)
    expect(rows).toHaveLength(6)
    // A finished Turn folds the rows inside its process; the tail, which holds the line, stands at the Turn, outside the fold.
    expect(snapshot.nodes.processSource(rows[0]!.key).getSnapshot()).toMatchObject({ turn: 1, turnClosed: true, hasNonReplyProcess: true })
    expect(rows.map(row => isAtOrOutside(row!, 'turn'))).toEqual([false, false, false, false, false, false])
    expect(isAtOrOutside(tail(1)!, 'turn')).toBe(true)
    const location = (turn: number): TurnLocation => {
      const node = tail(turn)
      if (node?.location.kind !== 'turn') throw new Error(`Turn ${turn} has no tail`)
      return node.location.turn
    }
    const usePieces = snapshotPieces(snapshot)
    const view = render(<AceMusicTail {...tailProps(location(1), usePieces)} />)
    const line = view.container.querySelector('[data-ace-music-credit="turn"]')
    expect(line?.textContent).toBe('Music by ACE Music')
    const link = screen.getByRole('link', { name: 'ACE Music' })
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['https://acemusic.ai', '_blank', 'noopener noreferrer'])
    // ElevenLabs alone; a call the user stopped; a call cut off by the stop.
    for (const turn of [2, 3, 4]) {
      view.rerender(<AceMusicTail {...tailProps(location(turn), usePieces)} />)
      expect(view.container.innerHTML, `Turn ${turn}`).toBe('')
    }
  })

  it('appears once a piece of its Turn arrives', () => {
    const store = createSnapshotStore<readonly AceMusicPiece[]>([])
    const turn = { turn: 5 } as TurnLocation
    const view = render(<AceMusicTail {...tailProps(turn, keyedObservableHook(() => store) as AceMusicTailProps['usePieces'])} />)
    expect(view.container.innerHTML).toBe('')
    act(() => { store.set([{ callId: 'later' }]) })
    expect(view.container.textContent).toBe('Music by ACE Music')
  })

  it('opens ACE Music where the Chat opens links on a plain click, and leaves other clicks to the browser', () => {
    const store = createSnapshotStore<readonly AceMusicPiece[]>([{ callId: 'ace' }])
    const props = tailProps({ turn: 1 } as TurnLocation, keyedObservableHook(() => store) as AceMusicTailProps['usePieces'])
    const openExternalLink = vi.fn()
    const view = render(
      <MarkdownDelegateProvider openExternalLink={openExternalLink}><AceMusicTail {...props} /></MarkdownDelegateProvider>,
    )
    const link = screen.getByRole('link', { name: 'ACE Music' })
    expect(fireEvent.click(link)).toBe(false)
    expect(openExternalLink).toHaveBeenCalledExactlyOnceWith('https://acemusic.ai')
    for (const modified of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(fireEvent.click(link, modified), JSON.stringify(modified)).toBe(true)
    }
    expect(openExternalLink).toHaveBeenCalledTimes(1)
    // Outside a Markdown owner the anchor opens the page itself.
    view.rerender(<AceMusicTail {...props} />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'ACE Music' }))).toBe(true)
  })

  it('places the link where each language puts the name', () => {
    const store = createSnapshotStore<readonly AceMusicPiece[]>([{ callId: 'ace' }])
    const usePieces = keyedObservableHook(() => store) as AceMusicTailProps['usePieces']
    const lines: string[] = []
    for (const dictionary of [locales.en, locales.zh, locales.ja, locales.es, locales.fr, locales.de, locales.ru, locales.pt]) {
      for (const key of ['credit.turn', 'credit.tab'] as const) expect(dictionary[key].split('{name}'), key).toHaveLength(2)
      const view = render(<AceMusicTail {...tailProps({ turn: 1 } as TurnLocation, usePieces, makeTranslate(dictionary))} />)
      expect(screen.getByRole('link').textContent).toBe('ACE Music')
      lines.push(view.container.textContent ?? '')
      view.unmount()
    }
    expect(lines).toEqual([
      'Music by ACE Music', '音乐由 ACE Music 创作', 'ACE Music による音楽', 'Música de ACE Music', 'Musique de ACE Music',
      'Musik von ACE Music', 'Музыка: ACE Music', 'Música de ACE Music',
    ])
  })
})
