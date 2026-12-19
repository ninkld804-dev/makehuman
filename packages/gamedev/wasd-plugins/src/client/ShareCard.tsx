/**
 * Body of the share card, which the Session's agent offers below its answer when the game first plays and after every
 * later change: the agent's title and brief, then Not now, Private link, and Share on Explore. A share choice
 * asks the Session's agent to release the game with that visibility, as the Export / Share dialog does for the
 * project's game, without release notes, which the agent then writes, and with the recommended Web build; once the
 * prompt is sent, the card records the choice and says what the user asked for. Not now says where to share the game
 * later.
 */
import { useCallback, useState } from 'react'
import {
  Button, IconGlobeOutlineRegular, IconLinkOutlineRegular, IconLoadingOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ActionCardDecision } from '@deepseek-ai/dsh-action-cards/types'
import type { ActionCardBodyProps } from '@deepseek-ai/dsh-client-ui-action-cards/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WasdShareCardAction, WasdShareCardSharedPhase, WasdShareChoice, WasdVisibility } from '../types.ts'
import type { NS, WasdPluginsUiKey } from './locales.ts'
import css from './ShareCard.module.css'

/** The `action` of a share card's block. */
export const SHARE_CARD_ACTION: WasdShareCardAction = 'share_game'

const SHARED_PHASE: WasdShareCardSharedPhase = 'shared'

/** What the share card needs besides the frame's props. */
export interface ShareCardServices {
  /**
   * Ask the Session's agent to release the game with the visibility.
   * @param sessionId - the card's Session.
   * @param visibility - who can find the game.
   * @returns why the prompt could not be sent, or undefined once it was sent.
   */
  readonly share: (sessionId: SessionId, visibility: WasdVisibility) => Promise<string | undefined>
}

/** Body props: the frame's card props and {@link ShareCardServices}. */
export type ShareCardProps = ActionCardBodyProps<typeof NS> & ShareCardServices

/** A problem the card reports below its summary. */
type Problem =
  | { readonly key: 'card.unavailable' | 'card.transport' }
  | { readonly key: 'share.failed'; readonly message: string }

/**
 * The visibility of a recorded `shared` decision, which the window reads from the Session log, so its data is checked.
 * @param decision - the card's recorded decision.
 * @returns the visibility, or undefined for another phase or for data without one.
 */
function sharedVisibility(decision: ActionCardDecision | undefined): WasdVisibility | undefined {
  if (decision?.phase !== SHARED_PHASE) return undefined
  const visibility = decision.data?.visibility
  return visibility === 'public' || visibility === 'private' ? visibility : undefined
}

/**
 * The status line of a card that is no longer open.
 * @param shared - the visibility the user chose to share the game with.
 * @param decision - the card's recorded decision.
 * @returns the line's copy, or undefined for a card without one.
 */
function statusKey(shared: WasdVisibility | undefined, decision: ActionCardDecision | undefined): WasdPluginsUiKey | undefined {
  if (shared !== undefined) return shared === 'public' ? 'card.sharedPublic' : 'card.sharedPrivate'
  return decision?.phase === 'dismissed' ? 'card.dismissed' : undefined
}

/**
 * Display one share card: the frame's summary, then the three choices while the card is open, or what the user chose.
 * A choice whose prompt could not be sent keeps the card open with the reason.
 * @param props - the card, its state, its actions, and the share request.
 * @returns the card body.
 */
export function ShareCardBody({ decision, sessionId, summary, act, share, t }: ShareCardProps) {
  const [pending, setPending] = useState<WasdVisibility | 'dismiss'>()
  // The visibility whose prompt this card sent, shown until, or without, the recorded decision.
  const [sent, setSent] = useState<WasdVisibility>()
  const [problem, setProblem] = useState<Problem>()
  const shared = sent ?? sharedVisibility(decision)
  const status = statusKey(shared, decision)
  const open = decision === undefined && sent === undefined
  const busy = pending !== undefined
  const choose = useCallback(async (visibility: WasdVisibility) => {
    setPending(visibility)
    setProblem(undefined)
    try {
      const failure = await share(sessionId, visibility)
      if (failure !== undefined) {
        setProblem({ key: 'share.failed', message: failure })
        return
      }
      setSent(visibility)
      try {
        await act('share', { visibility } satisfies WasdShareChoice)
      } catch (_lostRecord) {
        // The prompt reached the agent; without the record, only a reloaded window offers the choices again.
      }
    } finally {
      setPending(undefined)
    }
  }, [act, sessionId, share])
  const dismiss = useCallback(async () => {
    setPending('dismiss')
    setProblem(undefined)
    try {
      const result = await act('dismiss')
      if (result === undefined) setProblem({ key: 'card.transport' })
      else if (result.status === 'refused' || result.status === 'unconfirmed') setProblem({ key: 'card.unavailable' })
    } catch {
      // A lost reply does not prove failure; the recorded decision arrives with the Session's next update.
      setProblem({ key: 'card.transport' })
    } finally {
      setPending(undefined)
    }
  }, [act])
  const onDismiss = useCallback((): void => { void dismiss() }, [dismiss])
  const sharePrivate = useCallback((): void => { void choose('private') }, [choose])
  const sharePublic = useCallback((): void => { void choose('public') }, [choose])
  const icon = (visibility: WasdVisibility) => pending === visibility
    ? <IconLoadingOutlineRegular size={16} className={css.spinner} />
    : visibility === 'public' ? <IconGlobeOutlineRegular size={16} /> : <IconLinkOutlineRegular size={16} />
  return <div className={css.body}>
    {summary}
    {status !== undefined && <p role="status" className={css.status}>{t(status)}</p>}
    {problem !== undefined && <p role="alert" className={css.status}>
      {problem.key === 'share.failed' ? t(problem.key, { message: problem.message }) : t(problem.key)}
    </p>}
    {open && <footer className={css.footer}>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onDismiss}>{t('card.dismiss')}</Button>
      <Button variant="outline" size="sm" disabled={busy} icon={icon('private')} onClick={sharePrivate}>
        {t('share.private')}
      </Button>
      <Button variant="primary" size="sm" disabled={busy} icon={icon('public')} onClick={sharePublic}>
        {t('share.explore')}
      </Button>
    </footer>}
  </div>
}
