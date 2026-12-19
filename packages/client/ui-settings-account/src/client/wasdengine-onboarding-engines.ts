/**
 * WASD Engine's game engine step of the Desktop introduction (fork-owned; `wasdengine/FORK.md` lists the fork changes):
 * another plugin may ask, between the pages on each part of a game and the choices, which game engines the user builds
 * games with, as the game engines plugin does, which then installs them. While the slot has an occupant, the introduction
 * leads through it before the choices; without one, it does not. The occupant draws the step inside the introduction's
 * page: its heading, which takes {@link OnboardingEnginesOwner.heading} so the introduction can focus it, its cards, and
 * the action that calls {@link OnboardingEnginesOwner.next}, in the row of {@link OnboardingEnginesClassNames.forward}
 * while the introduction gives one and in {@link OnboardingEnginesClassNames.primaryAction} under the cards otherwise.
 * The introduction keeps its Back button under the page.
 */
import type { RefObject } from 'react'

/** Key of the introduction's game engine step. */
export const ENGINES_STEP_SLOT = 'settings.account.onboarding.engines'

/** Classes of the introduction's own elements, which the step uses to look like the other steps. */
export interface OnboardingEnginesClassNames {
  /** The step's centered column. */
  readonly content: string
  /** The heading block, which holds the `h1` heading and the paragraph under it. */
  readonly copy: string
  /** The paragraph under the heading. */
  readonly subtitle: string
  /** The row of two cards. */
  readonly cards: string
  /** A card. */
  readonly card: string
  /** Added to a card that is chosen. */
  readonly selected: string
  /** The card's first row, with its logo and checkbox. */
  readonly cardTop: string
  /** The label of the card's checkbox, whose click area covers the card. */
  readonly cardCheckbox: string
  /** The box that the label shows after its `input`, around its check mark. */
  readonly indicator: string
  /** The card's title. */
  readonly cardTitle: string
  /** The card's text. */
  readonly cardDescription: string
  /** The row under the column that holds the step's action without {@link OnboardingEnginesClassNames.forward}. */
  readonly primaryAction: string
  /** The step's action button. */
  readonly action: string
  /**
   * The row under the page that holds each step's action at its right, opposite Back, given while the introduction
   * offers no Skip.
   */
  readonly forward?: string | undefined
}

/** What the introduction passes to its game engine step. */
export interface OnboardingEnginesOwner {
  /** The heading's ref; the introduction focuses the heading when the step appears. */
  readonly heading: RefObject<HTMLHeadingElement | null>
  /** The heading's id, which names the introduction's page. */
  readonly headingId: string
  /** Whether the introduction is saving or changing steps; the step's controls wait until it is not. */
  readonly busy: boolean
  /** Go on to the choices. */
  readonly next: () => void
  /** The introduction's classes. */
  readonly classNames: OnboardingEnginesClassNames
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The Desktop introduction's choice of game engines; without an occupant the introduction asks nothing about them. */
    'settings.account.onboarding.engines': { kind: 'single'; scope: 'root'; owner: OnboardingEnginesOwner }
  }
}
