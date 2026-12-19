/** Pure view inputs for the desktop onboarding flow. */
import type { ReactNode } from 'react'
import type { TrackProductEvent } from '@deepseek-ai/dsh-client-product-analytics/client'
import type { OnboardingProgress } from '../onboarding-settings.ts'
import type { AccountSnapshot } from './AccountSection.tsx'
import type { PlatformPages } from './platform-pages.ts'
import type { AccountKey } from './locales.ts'
import type { OnboardingAgentsOwner } from './wasdengine-onboarding-agents.tsx'
import type { OnboardingAreasOwner } from './wasdengine-onboarding-areas.ts'
import type { OnboardingEnginesOwner } from './wasdengine-onboarding-engines.ts'
import type { OnboardingWorkflowOwner } from './wasdengine-onboarding-workflow.tsx'
import type { RenderOnboardingWelcomeArt } from './wasdengine-onboarding-welcome-art.tsx'

/** Render state with pending choices previewed over durable Host progress. */
export interface DesktopOnboardingState {
  status: 'loading' | 'ready' | 'saving' | 'error'
  visible: boolean
  progress: OnboardingProgress
  /** Whether positive balance was already available at first credit-page entry; pending uses ordinary actions, never persisted. */
  creditFunded: boolean
  error: 'settings' | null
}

/** User-selected fields accepted before final preference application; WASD Engine adds a Skip before the sign-in. */
export type OnboardingChange = Partial<Pick<OnboardingProgress, 'step' | 'purpose' | 'process' | 'workflow' | 'completion'>>

/** Data and callbacks consumed by the presentational desktop flow. */
export interface DesktopOnboardingProps {
  /** Keep the saved final step visible while revealing the workspace. */
  exiting?: boolean
  /** Desktop collection callback; absent when analytics is disabled. */
  track?: TrackProductEvent
  state: DesktopOnboardingState
  account: AccountSnapshot
  /** Desktop-only: show the shared native recharge page; absent in ordinary browsers. */
  openPlatformPage?: PlatformPages['open']
  /** WASD Engine: render the setup of another agent, another plugin's step; absent, the choices end after the detail level. */
  renderAgents?: ((owner: OnboardingAgentsOwner) => ReactNode) | undefined
  /**
   * WASD Engine: render the pages on each part of a game, another plugin's step between the welcome and the choices;
   * absent, the welcome leads to the choices.
   */
  renderAreas?: ((owner: OnboardingAreasOwner) => ReactNode) | undefined
  /**
   * WASD Engine: render the choice of game engines, another plugin's step before the choices; absent, the introduction
   * asks nothing about them.
   */
  renderEngines?: ((owner: OnboardingEnginesOwner) => ReactNode) | undefined
  /**
   * WASD Engine: render the step after the welcome that asks whether the user works on WASD Engine's own or through
   * another agent, which then leads to the setup of another agent; absent, the welcome leads to the purpose.
   */
  renderWorkflow?: ((owner: OnboardingWorkflowOwner) => ReactNode) | undefined
  /**
   * WASD Engine: render the sign-in, the step after the choices while the user is signed out; it has no way back, and
   * signing in ends the introduction.
   */
  renderSignIn?: (() => ReactNode) | undefined
  /** WASD Engine: render another plugin's welcome art, or the still picture while none draws it; absent, the still picture shows. */
  renderWelcomeArt?: RenderOnboardingWelcomeArt | undefined
  /**
   * WASD Engine: show no Skip, and show each step's action, such as Continue, at the right of the row under the page,
   * opposite Back, so the user goes through every step; absent, the row offers Skip and each step shows its own action
   * under its content.
   */
  forwardInNavigation?: boolean | undefined
  update(this: void, change: OnboardingChange): Promise<boolean>
  complete(this: void, reason: 'completed' | 'skipped'): Promise<boolean>
  retry(this: void): Promise<boolean>
  /** Active interface language selects the matching illustration artwork. */
  locale: string
  /** Resolved palette of the active theme; selects the light or dark illustration artwork. */
  colorScheme: 'light' | 'dark'
  /** Whether the page asks for reduced motion; step changes then skip the fade-out. */
  reducedMotion: boolean
  t: (key: AccountKey) => string
}
