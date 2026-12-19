/**
 * WASD Engine's sign-in step of the Desktop introduction (fork-owned; `wasdengine/FORK.md` lists the fork changes): a
 * signed-out user reaches it after the choices, so signing in comes last. It shows the account's sign-in dialog over
 * the introduction as a required sign-in, with no close button and no way back: Escape, a click outside, and Cancel
 * only end a browser attempt. The introduction ends once the sign-in is stored. `WasdengineDesktopOnboardingEntry`
 * hands `DesktopOnboarding` the `renderSignIn` that draws it.
 */
import { useCallback } from 'react'
import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from './AccountSection.tsx'
import type { AccountKey } from './locales.ts'
import { SignInDialog } from './SignInDialog.tsx'

/** Props of {@link OnboardingSignInStep}: the account state, actions, and copy. */
export interface OnboardingSignInProps {
  readonly account: AccountSnapshot
  /** Resolved scheme of the active theme; the copied sign-in link carries it. */
  readonly colorScheme: 'light' | 'dark'
  /** @returns after the sign-in attempt is created. */
  readonly start: () => Promise<void>
  /** @param id - attempt to cancel. @returns after cancellation or an already-admitted commit. */
  readonly cancel: (id: SignInAttemptId) => Promise<void>
  /**
   * Open or dismiss the account menu's sign-in dialog. `start` also opens it, and the step dismisses it once each start
   * it makes settles, so the menu opens no sign-in dialog after the introduction.
   */
  readonly showLogin: (visible: boolean) => void
  readonly t: (key: AccountKey) => string
}

/**
 * The required sign-in dialog; Escape, a click outside, and Cancel end a browser attempt and leave the dialog open.
 * @param props - the account state, actions, and copy.
 * @returns the dialog, or nothing once the sign-in is stored.
 */
export function OnboardingSignInStep({ account, colorScheme, start, cancel, showLogin, t }: OnboardingSignInProps) {
  const startHere = useCallback(async (): Promise<void> => {
    try {
      await start()
    } finally {
      showLogin(false)
    }
  }, [showLogin, start])
  const close = useCallback((): void => { showLogin(false) }, [showLogin])
  if (account.view?.status === 'credential-stored') return null
  return <SignInDialog account={account} colorScheme={colorScheme} start={startHere} cancel={cancel} t={t}
    close={close} required />
}
