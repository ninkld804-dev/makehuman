/** Browser half of the game engines: their choice in the Desktop introduction and in Settings. */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-game-engines/remote'
import { mountGameEngines } from './mount.ts'

export { inject } from './mount.ts'
export type { EnginesRowProps } from './EnginesRow.tsx'
export type { EnginesInjected, EnginesStepProps } from './EnginesStep.tsx'
export type { GameEnginesUiKey } from './locales.ts'
export type { EnginesSnapshot } from './model.ts'

/**
 * Mount the `gameEngines` Remote, then the choice of game engines.
 * @param ctx - browser plugin context.
 * @returns the disposer that withdraws the choice, then the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountGameEngines(ctx, remote)
}
