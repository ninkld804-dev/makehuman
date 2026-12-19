/**
 * Playtest, the Play pill in the middle of each game project's tile in the projects view, which replaces the
 * conversation while the user builds games with another agent: it shows the game in the Game tab of the project's
 * Session and starts it unless one runs (`playtest.ts`).
 */
import { useState } from 'react'
import { IconLoadingOutlineRegular, IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameFailure } from './actions.ts'
import { failureText } from './GameTab.tsx'
import type { NS } from './locales.ts'
import css from './PlaytestAction.module.css'

/** Registration-side dependencies of {@link PlaytestAction}. */
export interface PlaytestInjected {
  /**
   * Show the project's game in the Game tab of its Session and start it unless one runs.
   * @param workspaceId - the project.
   * @returns the failure of the start to show, or undefined.
   */
  readonly playtest: (workspaceId: WorkspaceId) => Promise<GameFailure | undefined>
}

/** Props of {@link PlaytestAction}. */
export type PlaytestActionProps = PropsRuntime<'game-mcp.projects.play'> & PropsLocale<typeof NS> & InjectFace<PlaytestInjected>

/**
 * The Play button of one project, a pill with the Play icon and label that the tile centers; its icon spins while its
 * Playtest runs, and it says below it why the game did not start.
 * @param props - the project, the Playtest operation, and copy.
 * @returns the button, before the failure of its last Playtest.
 */
export function PlaytestAction({ workspaceId, title, playtest, t }: PlaytestActionProps) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<GameFailure>()
  const start = (): void => {
    if (busy) return
    setBusy(true)
    setFailure(undefined)
    void playtest(workspaceId).then(setFailure, (error: unknown) => {
      setFailure({ issue: 'failed', message: error instanceof Error ? error.message : String(error) })
    }).finally(() => { setBusy(false) })
  }
  return <>
    <button type="button" className={css.play} aria-label={t('playtest.label', { title })}
      aria-disabled={busy} aria-busy={busy} onClick={start}>
      {busy ? <IconLoadingOutlineRegular size={18} className={css.spinner} /> : <IconPlayOutlineRegular size={18} />}
      {t('playtest.action')}
    </button>
    {failure !== undefined && <span className={css.failure} role="alert">{failureText(failure, t)}</span>}
  </>
}
