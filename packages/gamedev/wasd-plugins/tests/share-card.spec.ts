/**
 * The share card in a Host composition with the real prompt, Agent, projection, Typert, and action card services: once
 * the Godot plugin exists, the Session's agent reads the `share` section with the configured Explore page and the card
 * service holds the `share_game` kind, whose `share` verb records the visibility the user chose once and whose status
 * notice reports it on the next request; both go with the Godot plugin.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import ActionCards, { type ActionCardId } from '@deepseek-ai/dsh-action-cards'
import { agentEvents, type PreStepDecision } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import WasdPlugins from '../src/index.ts'
import { SHARE_CARD_ACTION, sharePrompt } from '../src/share-card.ts'

const EXPLORE = 'https://wasdengine.test/explore'
const CARD = { action: SHARE_CARD_ACTION, title: 'Share Neon Drift', brief: 'Get a link anyone can play.', details: {} }

/** The Godot plugin as a service of its own fiber; the share card asks nothing of it. */
class FakeGodot extends Service {
  constructor(ctx: Context) { super(ctx, 'godot') }
  exportWeb(): Promise<never> { return Promise.reject(new Error('not used')) }
}

async function compose() {
  const root = await mkdtemp(join(tmpdir(), 'wasd-share-card-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(ActionCards)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(WasdPlugins, WasdPlugins.Config({ dataRoot: join(root, 'data'), exploreUrl: EXPLORE }))
  const { agent } = await ctx.agents.create({ sessionId: brandString<SessionId>('share-card') })
  const decisions: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session === agent.session && event.type === 'action-cards/decision') decisions.push(event)
  })
  let step = 0
  /** Log an answer that ends with a card block, as the loop does after the model responds. */
  const offer = (fields: object, turn: number): ActionCardId => {
    const text = `The game runs. Share it from the card below; Explore lists public games: ${EXPLORE}\n\n`
      + `\`\`\`action-card\n${JSON.stringify(fields)}\n\`\`\`\n`
    const message = createAssistantMessage({ content: [{ type: 'text', text }], source: { provider: 'test', model: 'test' } })
    agent.session.append('assistant/message', { turn, step: ++step, stream: [], message }, { surfaceOp: 'append' })
    return brandString<ActionCardId>(message.id)
  }
  const sections = async () => (await ctx.systemPrompt.assemble()).sections
  const provideGodot = () => ctx.plugin(FakeGodot)
  /** The action card messages the next model request of the Session's agent adds. */
  const notices = async () => {
    const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
      messages: [], turn: 3, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'mock', model: 'mock' },
    }, (): Promise<PreStepDecision> => Promise.resolve({ kind: 'enter', messages: [] }))
    if (decision.kind !== 'enter') throw new Error('the request was rejected')
    return decision.messages.filter(message => message.source.kind === 'action-cards')
  }
  return { ctx, agent, decisions, offer, sections, provideGodot, notices }
}

it('gives the Session\'s agent the share section with the configured Explore page and the share card kind with the Godot plugin, and removes both with it', async () => {
  const { ctx, agent, offer, sections, provideGodot } = await compose()
  const names = async () => (await sections()).map(section => section.name)
  expect(await names()).not.toContain('share')
  const early = offer(CARD, 1)
  expect(await ctx.actionCards.act(agent, early, 'share', { visibility: 'public' })).toEqual({ status: 'refused', reason: 'unavailable' })
  const godot = provideGodot()
  await expect.poll(names).toContain('share')
  const all = await sections()
  const share = all.find(section => section.name === 'share')
  expect(share).toMatchObject({ text: sharePrompt(EXPLORE), interpolate: false })
  expect(share?.text).toContain(`Explore page, ${EXPLORE}.`)
  // With the game tools, as the multiplayer section is.
  expect(share?.order).toBe(all.find(section => section.name === 'multiplayer')?.order)
  expect((await ctx.actionCards.act(agent, early, 'share', { visibility: 'public' })).status).toBe('settled')
  await godot.dispose()
  await expect.poll(names).not.toContain('share')
  const late = offer(CARD, 2)
  expect(await ctx.actionCards.act(agent, late, 'share', { visibility: 'public' })).toEqual({ status: 'refused', reason: 'unavailable' })
})

it('records the visibility the user chose once, refuses a choice without one, keeps Not now, and reports the choice on the next request', async () => {
  const { ctx, agent, decisions, offer, provideGodot, notices } = await compose()
  provideGodot()
  await expect.poll(async () => (await ctx.systemPrompt.assemble()).sections.some(section => section.name === 'share')).toBe(true)
  const card = offer(CARD, 1)
  for (const payload of [undefined, {}, { visibility: 'everyone' }]) {
    expect(await ctx.actionCards.act(agent, card, 'share', payload)).toEqual({ status: 'refused', reason: 'unavailable' })
  }
  const shared = { cardId: card, action: SHARE_CARD_ACTION, phase: 'shared', data: { visibility: 'public' } }
  expect(await ctx.actionCards.act(agent, card, 'share', { visibility: 'public' })).toEqual({ status: 'settled', decision: shared })
  // A reconnected window that sends a choice again, or Not now after the choice, changes nothing.
  expect(await ctx.actionCards.act(agent, card, 'share', { visibility: 'private' })).toEqual({ status: 'settled', decision: shared })
  expect(await ctx.actionCards.act(agent, card, 'dismiss')).toEqual({ status: 'settled', decision: shared })
  expect(ctx.actionCards.view(agent.session).decisions[card]).toEqual(shared)
  expect(decisions).toHaveLength(1)
  // Fields the agent adds to `details` keep the card's choices; Not now keeps the card closed to a later choice.
  const later = offer({ ...CARD, details: { game: 'Neon Drift' } }, 2)
  const dismissed = { cardId: later, action: SHARE_CARD_ACTION, phase: 'dismissed' }
  expect(await ctx.actionCards.act(agent, later, 'dismiss')).toEqual({ status: 'settled', decision: dismissed })
  expect(await ctx.actionCards.act(agent, later, 'share', { visibility: 'private' })).toEqual({ status: 'settled', decision: dismissed })
  expect(decisions).toHaveLength(2)
  const [notice] = await notices()
  expect(notice?.content).toMatchSnapshot('share status notice')
})
