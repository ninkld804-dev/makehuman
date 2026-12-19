/**
 * The section on each part of a game under the blank home's headline and composer (`conversation.hero.frame` of
 * `ui-conversation`), which the user sees while building games with the built-in agent, as the Your games view shows it
 * under the games for another agent. The layer is the frame's outermost, so a click on the section does not play the
 * home's click animation, and it turns the blank home into one scrolling page: the Conversation's scroll body, which
 * centres the headline and the composer, keeps the upper part of the page, and AreaShowcase follows under it. Outside
 * the blank home the layer adds no box and shows no section, and its element stays, so leaving the home keeps the
 * composer mounted.
 */
import type { ReactNode } from 'react'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { AreaShowcase, type AreaShowcaseProps } from './AreaShowcase.tsx'
import css from './HomeShowcase.module.css'

/** Props of {@link HomeShowcase}: whether the body shows the blank home, the section's props, and the wrapped scroll body. */
export type HomeShowcaseProps = HeroFrameOwnerProps & AreaShowcaseProps & { readonly children?: ReactNode }

/**
 * Wrap the Conversation's scroll body, and on the blank home add the section under it.
 * @param props - whether the body shows the blank home, the section's catalog, clipboard write, and copy, and the
 *   scroll body.
 * @returns the frame around the scroll body.
 */
export function HomeShowcase({ hero, children, ...showcase }: HomeShowcaseProps): ReactNode {
  return (
    <div className={css.frame} data-game-addons-home={hero ? '' : undefined}>
      {children}
      {hero && <div className={css.column}><div className={css.inset}><AreaShowcase {...showcase} /></div></div>}
    </div>
  )
}
