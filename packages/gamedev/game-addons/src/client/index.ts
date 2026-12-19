/**
 * Browser half of the game add-ons: the Add-ons button and dialog in Session headers, and the add-ons' pages on each
 * part of a game in the Desktop introduction and the Your games view.
 */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-game-addons/remote'
import { mountGameAddons } from './mount.ts'

export { inject } from './mount.ts'
export type { AddonsButtonInjected, AddonsButtonProps, Outcome } from './AddonsButton.tsx'
export type { AreaCatalogState } from './area-catalog.ts'
export type { AreaShowcaseProps } from './AreaShowcase.tsx'
export type { GameAddonsUiKey } from './locales.ts'
export type { AreaPagesInjected, OnboardingAreasProps } from './OnboardingAreas.tsx'

/**
 * Mount the `gameAddons` Remote, then the Add-ons button and the pages on each part of a game.
 * @param ctx - browser plugin context.
 * @returns the disposer that withdraws the button and the pages, then the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountGameAddons(ctx, remote)
}
