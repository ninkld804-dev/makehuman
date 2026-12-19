/**
 * The Game card of the right sidebar's guide (`sidebar.right.tab.guide.entry` of `ui-sidebar-right`), which this
 * plugin draws in place of the guide's standard card: the same capsule, with a purple border that sweeps around it,
 * so the card that opens the game stands out among the guide's cards. Under reduced motion the border holds still.
 */
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GameControllerIcon } from './icon.tsx'
import css from './GameGuideCard.module.css'

/** Props of {@link GameGuideCard}: the card's kind and copy, and the guide tab's information. */
export type GameGuideCardProps = Pick<PropsRuntime<'sidebar.right.tab.guide.entry'>, 'kind' | 'title' | 'description' | 'useTabInfo'>

/**
 * Render the Game card. Picking it opens the Game tab in the guide's place, or shows the Game tab already open in the
 * pane and closes the guide, as the guide's standard card does.
 * @param props - the card's kind, title, and description, which the guide gives only while it describes its cards, and
 *   the guide tab's information.
 * @returns the card.
 */
export function GameGuideCard({ kind, title, description, useTabInfo }: GameGuideCardProps): ReactNode {
  const { tab } = useTabInfo()
  return (
    <button
      type="button"
      className={css.entry}
      data-sidebar-right-guide-entry={kind}
      onClick={() => {
        tab.actions.openTab(kind, { replaceTab: true })
        tab.actions.close()
      }}
    >
      {/* The glyph rides the capsule's height, as on the standard card: 22 beside a bare title, 26 beside two lines. */}
      <span className={css.icon}><GameControllerIcon size={description === undefined ? 22 : 26} /></span>
      <span className={css.text}>
        <span className={css.title}>{title}</span>
        {description !== undefined && <span className={css.description}>{description}</span>}
      </span>
    </button>
  )
}
