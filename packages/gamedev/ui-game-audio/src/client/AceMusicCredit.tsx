/**
 * ACE Music's credit, which ACE Music's license asks of every screen that creates or plays music it composed: the link
 * with ACE Music's name, a line of copy around that link, and the line a finished Turn shows below its answer when ACE
 * Music composed any of its music. The Chat renders the Turn's line outside the fold of the Turn's tool rows, so the
 * credit stays on screen while the Turn is folded.
 */
import clsx from 'clsx'
import type { MouseEvent, ReactNode } from 'react'
import { useMarkdownDelegate } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AceMusicPiece } from './ace-music-definition.ts'
import type { NS } from './locales.ts'
import { ACE_MUSIC_URL } from './music-tool.ts'
import css from './AceMusicCredit.module.css'

/** Props of the link. */
export interface AceMusicLinkProps {
  /** ACE Music's name, as the dictionary writes it. */
  readonly name: string
  /** A class for the link's size and placement; the link's color and weight come with it. */
  readonly className?: string | undefined
}

/**
 * The link to ACE Music in the link color of a message's links. An unmodified primary click goes to the nearest Markdown
 * owner's `openExternalLink`, as a message link does, so the Chat opens it where its link preference says; other clicks,
 * and clicks outside an owner, keep the anchor's own behavior.
 * @param props - the name and the class.
 * @returns the link.
 */
export function AceMusicLink({ name, className }: AceMusicLinkProps): ReactNode {
  const { openExternalLink } = useMarkdownDelegate()
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (openExternalLink === undefined || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    openExternalLink(ACE_MUSIC_URL)
  }
  return (
    <a className={clsx(css.link, className)} href={ACE_MUSIC_URL} target="_blank" rel="noopener noreferrer" onClick={open}>
      {name}
    </a>
  )
}

/** Props of a line of credit. */
export interface AceMusicCreditTextProps {
  /** The line's copy, with `{name}` where ACE Music's name goes. */
  readonly template: string
  /** ACE Music's name, as the dictionary writes it. */
  readonly name: string
}

/**
 * A line's copy with the link in place of its `{name}`, so each language places the name where its grammar puts it.
 * @param props - the copy and the name.
 * @returns the copy around the link.
 */
export function AceMusicCreditText({ template, name }: AceMusicCreditTextProps): ReactNode {
  const [before, after] = template.split('{name}')
  return <>{before}<AceMusicLink name={name} />{after}</>
}

/** A Session's pieces of each Turn. */
export interface AceMusicTailInjected {
  keyedHooks: {
    /** The pieces of music that ACE Music composed in one Turn, by its number, in call order. */
    pieces: (turn: string) => ObservableSnapshot<readonly AceMusicPiece[]>
  }
}

/** Full props of the Turn's line. */
export type AceMusicTailProps = PropsRuntime<'conversation.chat.turnTail'> & InjectFace<AceMusicTailInjected> & PropsLocale<typeof NS>

/**
 * Render "Music by ACE Music" for a Turn in which ACE Music composed any of the music, in the Chat's secondary text.
 * @param props - the Turn, its pieces, and copy.
 * @returns the line, or null for a Turn without such a piece.
 */
export function AceMusicTail({ turn, usePieces, t }: AceMusicTailProps): ReactNode {
  const composed = usePieces(String(turn.turn), pieces => pieces !== undefined && pieces.length > 0)
  if (!composed) return null
  return (
    <p className={css.turnLine} data-ace-music-credit="turn">
      <AceMusicCreditText template={t('credit.turn')} name={t('credit.name')} />
    </p>
  )
}
