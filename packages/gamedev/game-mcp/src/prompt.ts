/**
 * The prompt that sets another agent up to use the server: the user pastes it into Claude Code, Codex, or another
 * agent on the same computer, which then adds the server to its own MCP configuration.
 * @module @deepseek-ai/dsh-game-mcp/src/prompt
 */
import type { GameEngineProvider } from './catalog.ts'

/** Name under which the prompt asks agents to configure the server. */
export const SERVER_KEY = 'wasd-engine'

/**
 * The time limit of one tool call, in seconds, that the prompt asks Codex to allow: Codex stops a call after 60
 * seconds unless the server's entry raises the limit, and a release that uploads a large build or a long render
 * takes minutes.
 */
export const CODEX_TOOL_TIMEOUT_SECONDS = 1800

/**
 * Write the setup prompt.
 * @param url - the MCP endpoint.
 * @param token - the access token.
 * @param engines - the providers of the game engines whose tools agents get, which the prompt names.
 * @returns the prompt, in English, with the commands for Claude Code and Codex.
 */
export function setupPrompt(url: string, token: string, engines: readonly GameEngineProvider[]): string {
  const claude = JSON.stringify({ type: 'http', url, headers: { Authorization: `Bearer ${token}` } })
  return [
    'Set up the WASD Engine MCP server, so you can use the game tools of WASD Engine, the game development app open on this computer: '
    + (engines.length === 0 ? '' : `${engines.map(({ title }) => title).join(' and ')} to run, test, and play my game, `)
    + 'Blender for 3D models, GIMP for textures and sprites, and SuperCollider for sound effects and music.',
    '',
    `Server name: ${SERVER_KEY}`,
    'Transport: Streamable HTTP',
    `URL: ${url}`,
    `Header: Authorization: Bearer ${token}`,
    '',
    'Add it to your own MCP configuration, for every project:',
    `- Claude Code: run claude mcp add-json ${SERVER_KEY} '${claude}' --scope user`,
    '- Codex: add to ~/.codex/config.toml:',
    `  [mcp_servers.${SERVER_KEY}]`,
    `  url = "${url}"`,
    `  http_headers = { "Authorization" = "Bearer ${token}" }`,
    `  tool_timeout_sec = ${String(CODEX_TOOL_TIMEOUT_SECONDS)}`,
    '- Another agent: add a Streamable HTTP MCP server with this URL and header.',
    '',
    'Then load the server; if you load MCP servers only when you start, tell me to restart you. Call search_game_tools to see the tools '
    + 'and whether each one is ready. '
    + (engines.length === 0 ? '' : `Games you start with ${engines.map(({ engine }) => engine.runTool).join(' or ')} play inside the WASD Engine window, `
      + `where I can watch and play them, so test them with ${engines.map(({ engine }) => engine.playTool).join(' or ')}, which shows you their shots. `)
    + 'WASD Engine must stay open while you use its tools.',
  ].join('\n')
}
