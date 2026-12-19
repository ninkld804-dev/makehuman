/**
 * Browser half of project history: the History tab and button, the backup banner, and Continue a game.
 */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-project-history/remote'
import { mountProjectHistory } from './mount.ts'

export { inject, TAB_ID, TAB_KIND } from './mount.ts'
export type { ContinueButtonInjected, ContinueDialogInjected } from './AccountDialogs.tsx'
export type { HistoryTabInjected, StatusHooks } from './HistoryTab.tsx'
export type { ProjectHistoryKey } from './locales.ts'
export type { HistoryOperations } from './operations.ts'
export type { HistoryButtonInjected, SyncBannerInjected } from './SessionViews.tsx'
export type { StatusEntry } from './statuses.ts'

/**
 * Mount the `projectHistory` Remote, then the History UI.
 * @param ctx - browser plugin context.
 * @returns the disposer that withdraws the UI, then the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountProjectHistory(ctx, remote)
}
