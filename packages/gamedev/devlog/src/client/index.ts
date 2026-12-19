/** Browser half of the devlog: the Create devlog button and dialog in Session headers and in the New Session row. */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-devlog/remote'
import { mountDevlog } from './mount.ts'

export { inject } from './mount.ts'
export type { Choice, CreateDevlogButtonProps, CreateDevlogInjected, CreateDevlogPlacement } from './CreateDevlogButton.tsx'
export type { DevlogUiKey } from './locales.ts'

/**
 * Mount the `devlog` Remote, then the Create devlog button.
 * @param ctx - browser plugin context.
 * @returns the disposer that withdraws the button, then the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountDevlog(ctx, remote)
}
