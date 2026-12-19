/** WASD Engine: New Session while the user builds games with another agent. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/** The settings entry whose introduction progress keeps how the user builds games. */
const INTRODUCTION_ENTRY = 'ui-settings-account'

/**
 * Whether the sidebar offers New Session: not while the introduction's saved workflow choice is `agent`. The user then
 * builds games with another agent and the window shows that agent's projects in place of the conversation, so a New
 * Session would open a Session the user never sees. The New Session shortcut (`@deepseek-ai/dsh-client-ui-workspace`)
 * and the New Session bar (`@deepseek-ai/dsh-client-ui-game-mcp`) follow the same saved choice.
 * @param ctx - Client root context.
 * @returns true while New Session is offered, also before the settings service answers.
 */
export function wasdengineNewSessionOffer(ctx: ClientContext): ObservableSnapshot<boolean> {
  const offered = createSnapshotStore(true)
  ctx.inject(['configForms'], (inner) => {
    const form = inner.configForms.get<{ readonly workflow?: string | null }>(INTRODUCTION_ENTRY)
    const sync = (): void => { offered.set(form.getSnapshot().value?.workflow !== 'agent') }
    inner.effect(() => {
      const unsubscribe = form.subscribe(sync)
      sync()
      return () => {
        unsubscribe()
        offered.set(true)
      }
    }, 'ui-sidebar: New Session follows how the user builds games')
  })
  return offered
}
