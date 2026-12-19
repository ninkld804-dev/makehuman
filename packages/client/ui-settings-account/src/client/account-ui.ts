/** Account state and presentation extension points shared with client plugins. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountClientMetadata, AccountView } from '@deepseek-ai/dsh-deepseek-account/types'

/** Latest account-stream availability, without notification state. */
export interface AccountUiState {
  readonly view: AccountView | undefined
  readonly failed: boolean
}

/** Read the account stream already owned by the account settings plugin. */
export interface AccountUi {
  /** Read the current state from the existing account snapshot.
   * @returns the latest account state.
   */
  getSnapshot(): AccountUiState
  /** Build metadata for one account request.
   * @param locale - requested language.
   * @returns this client's version, language, and timezone.
   */
  clientMetadata(locale: string): AccountClientMetadata
  /**
   * WASD Engine: whether the signed-in account's AI usage is used up and auto recharge buys no more, so that no turn of
   * the account's models can run; undefined until the account's balance read settles.
   */
  readonly usedUp: HostObservable<boolean | undefined>
}

/** Account presentation facts supplied to its notification extension. */
export interface AccountNotificationsOwnerProps {
  /** Whether a signed-in account can display notifications outside onboarding. */
  active: boolean
  /** Open the account section in the existing settings shell. */
  openAccount: () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context { accountUi: AccountUi }
  interface Events {
    /** Account stream update or loss of access. @mode parallel
     * @param state - latest account state.
     * @param reset - whether account availability, credentials, or the connection lifetime changed.
     */
    'account-ui/change'(state: AccountUiState, reset: boolean): void
    /** Explicit account refresh from Settings or a returned Platform page. @mode parallel */
    'account-ui/refresh'(): Promise<void>
    /**
     * WASD Engine: a run of the user's game reached its running phase in the Session on screen, which the Godot plugin
     * reports once per run; the account settings plugin offers a Free account Pro the first time.
     * @mode emit
     */
    'account-ui/game-running'(): void
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Notifications in the row above the account launcher; the contribution owns its markup and lifecycle. */
    'settings.launcher.notifications': { kind: 'single'; scope: 'root'; owner: AccountNotificationsOwnerProps }
  }
}
