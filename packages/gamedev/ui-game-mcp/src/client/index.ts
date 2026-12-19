/**
 * Browser half of WASD Engine's MCP server: the setup for another agent, as the Desktop introduction's step after its
 * With another agent choice, whose card shows the agents' logos, and as the Other agents section of Settings, with the
 * choice of how the user builds games; the projects view in place of the conversation while that choice is With
 * another agent, whose tile slots other plugins fill; and the window following the connected agents' games.
 */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-game-mcp/remote'
import { mountGameMcp } from './mount.ts'

export { inject } from './mount.ts'
export { AGENT_LOGOS } from './AgentSetup.tsx'
export type { AgentProjectsInjected, AgentProjectsProps } from './AgentProjects.tsx'
export type { AgentSetupInjected, AgentSetupSectionInjected, AgentSetupSectionProps, AgentSetupStepProps } from './AgentSetup.tsx'
export type { AgentProjectOwner, AgentProjectRow } from './projects.ts'
export type { GameMcpUiKey } from './locales.ts'
export type { ServerSnapshot } from './source.ts'

/**
 * Mount the game MCP Remote, then the setup for another agent, the projects view, and the window's following of
 * connected agents' games.
 * @param ctx - browser plugin context.
 * @returns the disposer that withdraws the UI, then the Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountGameMcp(ctx, remote)
}
