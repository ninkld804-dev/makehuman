/**
 * The share card: when a game first plays, and again after every later change, the Session's agent ends its answer
 * with an `action-card` block that offers to release the game on WASD Engine, and the window shows the card below the
 * answer with Share on Explore, Private link, and Not now (`client/ShareCard.tsx`). This module holds the `share` system
 * prompt section, which tells the agent when to offer the card and how to write its block, and the card's kind for the
 * action card service, whose `share` verb records the visibility the user chose once the window asked the Session's
 * agent to release the game.
 */
import { z } from 'zod'
import type { ActionCardDecision, ActionCardId, ActionCardKind, ActionCardResult, ActionCards } from '@deepseek-ai/dsh-action-cards'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { WasdShareCardAction, WasdShareCardSharedPhase, WasdShareChoice } from './types.ts'

/** The `action` of a share card's block. */
export const SHARE_CARD_ACTION: WasdShareCardAction = 'share_game'

/** The phase a share card records once the user chose to share the game. */
export const SHARED_PHASE: WasdShareCardSharedPhase = 'shared'

/**
 * The `share` system prompt section of the Session's agent: what a release gives, when to offer one, and how to write the
 * share card's block. Its JSON example holds braces, so the section is registered without prompt variables.
 * @param exploreUrl - address of the Explore page of the WASD Engine website.
 * @returns the section.
 */
export function sharePrompt(exploreUrl: string): string {
  return `# Sharing the game

A release on WASD Engine gives the game a link anyone can play: a private link, which only the people the user sends it to can open, or a public game listed on WASD Engine's Explore page, ${exploreUrl}. When the game first plays, and again after every later change, however small, such as a fix, a tweak, or a new level, offer the user a release with a share card once the turn's work is done and the game runs. End your final answer with one short sentence that invites the user to share the game from the card below and links the Explore page, then with one fenced block whose language is \`action-card\` and whose content is one JSON object, such as:

\`\`\`action-card
{"action":"${SHARE_CARD_ACTION}","title":"Share Neon Drift","brief":"Get a link anyone can play: list the game on Explore, or keep it private.","details":{}}
\`\`\`

Write the sentence, \`title\`, which names the game, and \`brief\`, one sentence on what sharing gives, in the user's language, and leave \`details\` empty. The user sees a card with Share on Explore, Private link, and Not now instead of the block, and a choice to share arrives as their next message. Once the user shares the game or chooses Not now, offer the card again after the game's next change. Offer none in an answer that releases the game or changes nothing in it, such as one that only answers a question; helper agents offer none.`
}

/** The action card service's methods that the kind uses. */
export type ShareCardService = Pick<ActionCards, 'record' | 'view'>

/** A share card's `details`: the agent writes `{}`, and fields it adds are dropped, so they never take the card's controls away. */
const detailsSchema = z.object({})

/** The payload of the `share` verb: the visibility the user chose. */
const choiceSchema = z.object({ visibility: z.enum(['public', 'private']) }) satisfies z.ZodType<WasdShareChoice>

/**
 * Record the user's choice to share the game, once: a card that already recorded one keeps it, as when a reconnected
 * window sends the choice again.
 * @param cards - the action card service.
 * @param agent - live root of the card's Session.
 * @param cardId - the card.
 * @param payload - the fields the window sent.
 * @returns the decision in effect, or a refusal of a payload without a visibility.
 */
function share(cards: ShareCardService, agent: Agent, cardId: ActionCardId, payload: unknown): ActionCardResult {
  const choice = choiceSchema.safeParse(payload)
  if (!choice.success) return { status: 'refused', reason: 'unavailable' }
  const { decisions } = cards.view(agent.session)
  const current = Object.hasOwn(decisions, cardId) ? decisions[cardId] : undefined
  if (current?.phase === SHARED_PHASE) return { status: 'settled', decision: current }
  const decision: ActionCardDecision = {
    cardId, action: SHARE_CARD_ACTION, phase: SHARED_PHASE, data: { visibility: choice.data.visibility },
  }
  cards.record(agent, decision)
  return { status: 'settled', decision }
}

/**
 * The share card's kind: the `share` verb records the visibility the user chose after the window asked the Session's
 * agent to release the game, and the status notice reports it, or Not now, with guidance on when to offer the card again.
 * The window's request waits for the end of the Session's current turn while the notice comes at the next step, so the
 * guidance has the agent release the game only for that request.
 * @param cards - the action card service, which records the card's decisions.
 * @returns the kind.
 */
export function shareCardKind(cards: ShareCardService): ActionCardKind<z.infer<typeof detailsSchema>> {
  return {
    action: SHARE_CARD_ACTION,
    details: detailsSchema,
    verbs: { share: {} },
    statusGuidance: 'Share cards: dismissed means not now; shared means the user chose to share the game with that visibility and asks for the '
      + 'release in a message of their own, which can arrive after this status. Release the game only for that message, and only once. '
      + 'Offer a share card again after the game\'s next change, but after a shared card, only once its release is done.',
    statusFields: ['visibility'],
    act: (agent, proposal, _verb, payload) => Promise.resolve(share(cards, agent, proposal.cardId, payload)),
  }
}
