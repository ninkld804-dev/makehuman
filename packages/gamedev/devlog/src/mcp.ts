/**
 * The devlog for agents connected through WASD Engine's MCP server: `devlog_add` with the game project's folder as
 * `project`, under the provider `devlog`, whose description in the server instructions asks for an entry once a new
 * game plays and one for each later change, with a short video, and whose guide, which `search_game_tools` returns,
 * says how.
 * @module @deepseek-ai/dsh-devlog/src/mcp
 */
import type { GameMcpProvider, GameMcpTool } from '@deepseek-ai/dsh-game-mcp'
import type { Devlog } from './devlog.ts'
import { MCP_DESCRIPTION, MCP_INSTRUCTIONS } from './prompt.ts'
import { devlogMcpTool } from './tools.ts'

/** Provider id; it prefixes the tool name. */
export const MCP_PROVIDER_ID = 'devlog'

/**
 * The devlog provider of WASD Engine's MCP server.
 * @param devlog - the devlogs' writer, which the Session's tool shares, so the entries of one project are written one at a time.
 * @returns the provider.
 */
export function devlogMcpProvider(devlog: Devlog): GameMcpProvider {
  const definition = devlogMcpTool(devlog)
  // The tool writes the project's devlog, so it is not read-only.
  const tool: GameMcpTool = { name: definition.name, definition }
  return {
    id: MCP_PROVIDER_ID,
    title: 'Devlog',
    description: MCP_DESCRIPTION,
    instructions: MCP_INSTRUCTIONS,
    tools: () => [tool],
    status: () => Promise.resolve({ state: 'ready' }),
  }
}
