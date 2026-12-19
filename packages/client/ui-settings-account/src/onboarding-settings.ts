/** Device-local onboarding progress stored in the Host settings document. */
import z from '@deepseek-ai/schemastery'

/** Account feature's durable onboarding namespace. */
export const DESKTOP_ONBOARDING_NAMESPACE = 'ui-settings-account'

/**
 * Persisted steps; a native top-up page leaves the durable step at credit. WASD Engine adds `areas`, the pages on each
 * part of a game after the welcome, `engines`, which asks for the game engines, `workflow`, which asks how the user
 * works with WASD Engine, `agents`, the setup of another agent, and `signin`, the sign-in that ends the introduction of
 * a signed-out user.
 */
export type OnboardingStep = 'welcome' | 'areas' | 'engines' | 'credit' | 'workflow' | 'purpose' | 'process' | 'agents' | 'signin' | 'done'
/** Work scenarios offered by the desktop introduction. */
export type OnboardingPurpose = 'office' | 'development' | 'both'
/** Work-detail mode applied to Chat when onboarding completes. */
export type OnboardingProcess = 'compact' | 'standard' | 'detailed'
/**
 * WASD Engine: how the user works with WASD Engine. `standalone` builds games in WASD Engine's own Sessions; `agent`
 * builds them with another agent connected to WASD Engine's MCP server, and the window shows the game projects in
 * place of the conversation.
 */
export type OnboardingWorkflow = 'standalone' | 'agent'
/** One installation's resumable choices and terminal outcome. */
export interface OnboardingProgress {
  version: 1
  step: OnboardingStep
  purpose: OnboardingPurpose | null
  process: OnboardingProcess | null
  /** WASD Engine: null until the user chooses; Settings changes it after the introduction. */
  workflow: OnboardingWorkflow | null
  /** WASD Engine: `skipped` at `signin` records a Skip that waits for the sign-in. */
  completion: 'completed' | 'skipped' | 'api-key' | null
  usage: 'compact' | 'detailed'
  developerTools: boolean
}

/** Host values may omit choices that have never been saved. */
export interface OnboardingSettings extends Omit<OnboardingProgress, 'purpose' | 'process' | 'workflow' | 'completion'> {
  purpose?: OnboardingProgress['purpose']
  process?: OnboardingProgress['process']
  workflow?: OnboardingProgress['workflow']
  completion?: OnboardingProgress['completion']
}

/** Validated defaults for a fresh installation. */
export const OnboardingSettingsFields = {
  version: z.const(1).default(1),
  step: z.union(['welcome', 'areas', 'engines', 'credit', 'workflow', 'purpose', 'process', 'agents', 'signin', 'done']).default('welcome'),
  purpose: z.union(['office', 'development', 'both', z.const(null)]),
  process: z.union(['compact', 'standard', 'detailed', z.const(null)]),
  workflow: z.union(['standalone', 'agent', z.const(null)]),
  completion: z.union(['completed', 'skipped', 'api-key', z.const(null)]),
  usage: z.union(['compact', 'detailed']).default('compact'),
  developerTools: z.boolean().default(false),
}

/** Validated defaults for a fresh installation. */
export const OnboardingSettingsSchema: z<Partial<OnboardingSettings>, OnboardingSettings> = z.object(OnboardingSettingsFields)
