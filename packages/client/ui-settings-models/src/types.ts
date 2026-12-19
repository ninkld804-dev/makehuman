/** Models settings plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Credential-onboarding choices; the browser receives them through its synced Config. */
export interface ModelsConfig {
  /** Offer the browser API-key step automatically when no native shell owns credential onboarding. */
  credentialOnboarding: Volatile<boolean>
  /** Leave credential onboarding to the Desktop app's welcome window; false offers the browser step in the Desktop app too. */
  nativeCredentialOnboarding: Volatile<boolean>
  /** Offer API key entry: the Models settings section and the API key step; false leaves account sign-in as the only way in. */
  apiKeyEntry: Volatile<boolean>
  /** Show the versioned preview notice in browsers; the Desktop app never shows it. */
  welcomeNotice: Volatile<boolean>
}
