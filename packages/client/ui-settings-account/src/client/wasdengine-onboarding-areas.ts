/**
 * WASD Engine's pages on each part of a game in the Desktop introduction (fork-owned; `wasdengine/FORK.md` lists the
 * fork changes): another plugin may show them between the welcome and the choices, as the game add-ons' plugin shows
 * what WASD Engine improves in each part of a game and the add-ons and tools that do it. While the slot has an occupant,
 * the welcome's Start leads to the pages; without one, it leads to the choices. The occupant draws each page inside the
 * introduction's page: its heading, which takes {@link OnboardingAreasOwner.heading} so the introduction can focus it,
 * its content, and the action that turns to the next page and, on the last one, calls {@link OnboardingAreasOwner.next},
 * in the row of {@link OnboardingAreasClassNames.forward} while the introduction gives one. The introduction keeps the
 * page's number, so that its Back button under the page turns back one page and, on the
 * first, goes back to the welcome, and Back from the choices shows the last page again.
 */
import type { RefObject } from 'react'

/** Key of the introduction's pages on each part of a game. */
export const AREAS_STEP_SLOT = 'settings.account.onboarding.areas'

/** Classes of the introduction's own elements, which the pages use to look like the other steps. */
export interface OnboardingAreasClassNames {
  /** The heading block, which holds the `h1` heading and the paragraph under it. */
  readonly copy: string
  /** The paragraph under the heading. */
  readonly subtitle: string
  /** The page's action button. */
  readonly action: string
  /**
   * The row under the page that holds each step's action at its right, opposite Back, given while the introduction
   * offers no Skip; the page shows its action in it. Absent, the footer offers Skip at the right.
   */
  readonly forward?: string | undefined
}

/** What the introduction passes to its pages on each part of a game. */
export interface OnboardingAreasOwner {
  /** The heading's ref; the introduction focuses the heading when the step appears. */
  readonly heading: RefObject<HTMLHeadingElement | null>
  /** The heading's id, which names the introduction's page. */
  readonly headingId: string
  /** Whether the introduction is saving or changing steps; the page's action waits until it is not. */
  readonly busy: boolean
  /**
   * The number of the page to show, from 0. Coming back from the choices it is past every page: the occupant then
   * shows its last page and sets the number to that page's.
   */
  readonly page: number
  /** Set the number of the page to show. */
  readonly setPage: (page: number) => void
  /** Leave the pages for the choices. */
  readonly next: () => void
  /** The introduction's classes. */
  readonly classNames: OnboardingAreasClassNames
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The Desktop introduction's pages on each part of a game; without an occupant the welcome leads to the choices. */
    'settings.account.onboarding.areas': { kind: 'single'; scope: 'root'; owner: OnboardingAreasOwner }
  }
}
