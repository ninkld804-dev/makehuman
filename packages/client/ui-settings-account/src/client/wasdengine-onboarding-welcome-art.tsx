/**
 * WASD Engine's art on the Desktop introduction's welcome step (fork-owned; `wasdengine/FORK.md` lists the fork
 * changes): another plugin may draw it in place of upstream's still picture, as the Assets tab's plugin draws a game
 * level under construction in 3D that answers the pointer. While the slot has an occupant, the welcome step shows it
 * in the box of {@link OnboardingWelcomeArtOwner.className}; without one, and once the occupant reports that it cannot
 * draw, the step shows the still picture.
 */
import { useCallback, useState, type ReactNode } from 'react'
import fork from './wasdengine-onboarding.module.css'

/** Key of the welcome step's art. */
export const WELCOME_ART_SLOT = 'settings.account.onboarding.welcome-art'

/** What the introduction passes to its welcome step's art. */
export interface OnboardingWelcomeArtOwner {
  /**
   * Class of the art's box, which the occupant puts on the element it draws in: it places the box absolutely in the
   * welcome page, right of the copy and under the strip that drags the window.
   */
  readonly className: string
  /**
   * Class of the page area where an occupant may follow the pointer: the welcome page under the strip that drags the
   * window. On macOS the page drags the window wherever nothing declines to, and the part of a page that drags the
   * window receives no pointer movement. An occupant that follows the pointer beside its box therefore puts this class
   * on an empty element it marks `data-window-drag-exclude`; the strip then is all that drags the window, and clicks
   * pass through the element.
   */
  readonly pointerAreaClassName: string
  /** Resolved palette of the active theme. */
  readonly colorScheme: 'light' | 'dark'
  /** Whether the page asks for reduced motion; the art then holds still. */
  readonly reducedMotion: boolean
  /** Report that the art cannot draw here; the welcome step then shows its still picture until the step shows again. */
  readonly unavailable: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The decorative art of the Desktop introduction's welcome step; without an occupant the step shows a still picture. */
    'settings.account.onboarding.welcome-art': { kind: 'single'; scope: 'root'; owner: OnboardingWelcomeArtOwner }
  }
}

/** Renders the slot's occupant, or the still picture while the slot is empty. */
export type RenderOnboardingWelcomeArt = (owner: OnboardingWelcomeArtOwner, still: ReactNode) => ReactNode

/**
 * The welcome step's art: the slot's occupant, or the still picture.
 * @param props.render - renders the occupant or, while the slot is empty, the still picture; absent, the still picture shows.
 * @param props.colorScheme - resolved palette of the active theme.
 * @param props.reducedMotion - whether the page asks for reduced motion.
 * @param props.children - the still picture.
 * @returns the art.
 */
export function OnboardingWelcomeArt({ render, colorScheme, reducedMotion, children }: {
  render?: RenderOnboardingWelcomeArt | undefined
  colorScheme: 'light' | 'dark'
  reducedMotion: boolean
  children: ReactNode
}) {
  const [failed, setFailed] = useState(false)
  const unavailable = useCallback(() => { setFailed(true) }, [])
  if (render === undefined || failed) return children
  const owner: OnboardingWelcomeArtOwner = {
    className: fork.welcomeArt as string, pointerAreaClassName: fork.welcomePointerArea as string, colorScheme, reducedMotion, unavailable,
  }
  return render(owner, children)
}
